import type { Evidence } from '../../engine/companyMatch.js';
import { PLAN_CONFIG } from '../../config.js';
import { evaluateEligibility } from '../../engine/eligibility.js';
import { createShared, sharedScheduler } from '../../engine/schedule.js';
import type { Activity } from '../../engine/types.js';
import { compareOrder } from '../../headless/trip.js';
import { cesChoices } from './choices.js';
import { CES_COMPANY_CATALOG } from './companyCatalog.js';
import { CES_DATASET } from './program.js';
import { programRows } from './programFacts.js';
import type { CesRequest, Normalized } from './request.js';
import { buildingZone, shuttleCampus, visitChoices } from './visits.js';

export type CourseKind = 'business' | 'industry' | 'overview';

export interface CourseCandidate {
  activityId: string;
  companyId?: string;
  visitId?: string;
  reason: string;
  question: string;
  evidence?: Evidence;
  basis: 'role' | 'product' | 'category' | 'general' | 'session';
}

interface RankedCandidate {
  entry: CourseCandidate;
  activity: Activity;
  fields: string[];
  tier: number;
  openQuestions?: number;
  featured?: boolean;
  relevant?: boolean;
  shared: boolean;
}

const activities = new Map(CES_DATASET.activities.map(a => [a.id, a]));
const categories = new Map(Object.entries(cesChoices.exhibitorCategories));
const sectors = new Map(Object.entries(cesChoices.sectorBrowse));
const products = new Map(Object.entries(cesChoices.targets));
const program = new Map(programRows.map(row => [row.id, row]));
const topicLabels = new Map<string, string>(Object.entries(cesChoices.topics));
// Product families describe the main reason for a visit. A booth registered
// under many official tags must not count as a new industry on every pass.
const productGroups: [string, string[]][] = [
  ['mobility', ['vehicle-sensor','vehicle-software','automotive-testing','fleet','electrification']],
  ['energy', ['power','solar','battery','charging','battery-data']],
  ['digital-health', ['health','wearable','medical-device-testing','accessibility']],
  ['computing', ['computing','edge-ai','photonic-computing','quantum']],
  ['living', ['kitchen','smart-home','iot','monitoring']],
  ['food', ['food-analysis','fermentation','groceries','catering']],
];
const families = new Map(productGroups.flatMap(([family, keys]) => keys.map(k => [k, family] as const)));

const tradeGoals = new Set(['distribute', 'buy', 'supply', 'integrate', 'validate', 'co-develop', 'license', 'contract']);

// Coarse links identify industry context for talks. They do not establish
// that the talk covers the customer's specific product, use or role.
const topicByProduct = new Map<string, string>([
  ['food-analysis', 'Food Tech'], ['kitchen', 'Food Tech'], ['fermentation', 'Food Tech'],
  ['vehicle-sensor', 'Vehicle Tech & Advanced Mobility'],
  ['vehicle-software', 'Vehicle Tech & Advanced Mobility'],
  ['physical-ai', 'Robotics'], ['health', 'Health'], ['wearable', 'Wearables'],
  ['charging', 'Energy Future'], ['power', 'Energy Future'], ['battery', 'Energy Future'],
  ['smart-home', 'Smart Home & Appliances'], ['connectivity', 'Next G & Wireless'],
  ['iot', 'IoT/Sensors'], ['audio', 'Audio'], ['quantum', 'Quantum'],
  ['computing', 'Computing'], ['accessibility', 'Accessibility'],
]);

function boothCandidates(q: CesRequest, n: Normalized, kind: CourseKind) {
  const intents = [q.primary, ...(q.additional ?? [])];
  const requested = new Set([...intents.flatMap(intent => intent.products ?? []), ...n.goals.map(goal => goal.target)]);
  const topics = new Set(intents.flatMap(intent => intent.topics ?? []));
  const chosenCategories = new Set(intents.flatMap(intent => intent.categories ?? []));
  const businesses = intents.map(intent => intent.business ?? q.business).filter(business => !!business);
  const sectorCategories = new Set<string>(businesses.flatMap(business => sectors.get(business.sector)?.categoryIds ?? []));
  const relatedProducts = new Set([...products].filter(([, product]) =>
    businesses.some(business => (product.relatedProfileItems as readonly string[]).includes(business.item)),
  ).map(([key]) => key));
  const linkedTopics = new Set([...requested].flatMap(key => topicByProduct.get(key) ?? []));
  type Match = Normalized['goals'][number]['conditional'][number];
  const roleMatches = new Map<string, { match: Match; rank: number }>();
  if (kind === 'business') {
    for (const goal of n.goals.filter(g => tradeGoals.has(g.goal))) {
      for (const match of goal.conditional) {
        if (match.capability.goal !== (goal.goal === 'supply' ? 'buy' : goal.goal)) continue;
        const previous = roleMatches.get(match.company.id);
        if (!previous || goal.rank < previous.rank ||
            (goal.rank === previous.rank && match.missing.length < previous.match.missing.length))
          roleMatches.set(match.company.id, { match, rank: goal.rank });
      }
    }
  }
  const excluded = new Set(n.excluded);
  const selected = new Set([...n.selectedCompanies.values()].flatMap(ids => [...ids]));
  const result: RankedCandidate[] = [];
  for (const company of CES_COMPANY_CATALOG.registrations) {
    if (excluded.has(company.id) || selected.has(company.id)) continue;
    const fields = (company.categories ?? []).flatMap(id => categories.get(id)?.official ?? []);
    const verified = company.capabilities.filter(c =>
      c.goal === 'explore' && c.evidence.text.trim() && c.evidence.section.trim() && c.evidence.source.startsWith('https://'),
    ).flatMap(c => c.products).filter(p => products.has(p));
    const exact = verified.find(key => requested.has(key));
    const related = verified.find(key => relatedProducts.has(key));
    const official = company.categories?.find(id => {
      const label = categories.get(id)?.official;
      return chosenCategories.has(id) || (label && topics.has(label));
    });
    const linked = company.categories?.find(id => linkedTopics.has(categories.get(id)?.official ?? ''));
    const sector = company.categories?.find(id => sectorCategories.has(id));
    const product = exact ?? related ?? verified[0];
    const category = official ?? linked ?? sector ?? company.categories?.find(id => categories.has(id));
    const tag = categories.get(category ?? '');
    const tier = exact ? 0 : official ? 1 : related ? 2 : linked ? 3 : sector ? 4 : 5;
    const role = roleMatches.get(company.id);
    if (kind === 'business' && !role || kind === 'industry' && tier === 5 ||
        kind === 'overview' && !product && !tag) continue;

    let reason: string;
    let question: string;
    let basis: CourseCandidate['basis'];
    if (role) {
      reason = '사업 조건 확인 · ' + role.match.capability.evidence.text + ' ' + role.match.missing.join(' ');
      question = role.match.capability.question || '요청한 제품과 시장에서 해당 역할을 맡는지 확인할 수 있습니까?';
      basis = 'role';
    } else if (product && (kind === 'overview' || exact || related && !official)) {
      const label = products.get(product)!.label;
      reason = label + ' · ' + company.product.text;
      question = label + ' 관련 제품 중 현장에서 확인할 수 있는 기능과 적용 환경은 무엇입니까?';
      basis = 'product';
    } else {
      const label = tag?.label ?? '전시 분야';
      reason = 'CES 공식 명부의 ‘' + label + '’ 분야에 등록되어 있습니다.';
      question = label + ' 분야에서 이번 행사에 소개하는 제품과 적용 사례는 무엇입니까?';
      basis = kind === 'overview' ? 'general' : 'category';
    }
    for (const visit of visitChoices(company.id)) {
      const activity = visit.activityId ? activities.get(visit.activityId) : undefined;
      if (!activity || activity.type !== 'booth' || activity.facts.timing.kind !== 'flexible' ||
          !activity.facts.venue.booth) continue;
      result.push({
        entry: {
          activityId: activity.id, companyId: company.id, visitId: visit.id, basis, question,
          evidence: role?.match.capability.evidence ?? company.product,
          reason: visit.shared ? reason + ' 공동관의 기업별 위치와 담당자 참석은 현장에서 확인하십시오.' : reason,
        },
        activity, shared: !!visit.shared,
        fields: product ? [families.get(product) ?? product] : fields.slice(0,1),
        featured: !!company.participation && !!product,
        relevant: !!exact || !!official,
        tier: role?.rank ?? (kind === 'overview' ? (product ? 0 : 1) : tier),
        openQuestions: role?.match.missing.length,
      });
    }
  }
  return {
    result,
    topics: new Set([
      ...topics, ...linkedTopics,
      ...[...chosenCategories].flatMap(id => categories.get(id)?.official ?? []),
      ...businesses.flatMap(business => sectors.get(business.sector)?.topics ?? []),
    ]),
  };
}

function addSessions(pool: RankedCandidate[], kind: CourseKind, n: Normalized, topics: Set<string>) {
  if (kind === 'business') return;
  const excluded = new Set(n.excluded);
  const related = new Set(n.goals.flatMap(g => g.activityIds));
  for (const activity of CES_DATASET.activities) {
    const facts = activity.facts.program;
    const row = facts && program.get(facts.id);
    if (activity.type !== 'session' || !row || row.access !== '패스 포함' ||
        facts?.conditions.some(condition => condition !== '좌석 선착순') ||
        row.registrations.some(registration => excluded.has(registration.id))) continue;
    const matching = row.topics.find(key => topics.has(key));
    const topic = matching ?? (kind === 'overview' ? row.topics.find(key => topicLabels.has(key)) : undefined);
    const label = topic && topicLabels.get(topic);
    const broad = row.generalTrends?.summary;
    if (!label && !related.has(activity.id) && !((kind === 'overview' || topics.has('general')) && broad)) continue;
    const reason = (kind === 'overview' && broad ? broad : label ? '공식 프로그램에서 ‘' + label + '’ 분야를 다루는 발표입니다.' :
      broad ?? '관심 분야와 연결된 CES 공식 발표입니다.') +
      (activity.facts.seating === 'first-come' ? ' 좌석은 선착순입니다.' : '');
    pool.push({
      entry: {
        activityId: activity.id, reason, basis: 'session',
        question: label ? label + '에서 소개된 기술의 적용 조건과 공개 자료는 무엇입니까?' :
          '발표에서 소개된 주요 기술 중 후속으로 확인할 전시나 공개 자료는 무엇입니까?',
      },
      activity, fields: topic ? [topic] : ['행사 동향'], shared: false,
      featured: !!broad,
      relevant: !!matching,
      tier: kind === 'overview' || label || related.has(activity.id) ? 0 : 3,
    });
  }
}

export function courseCandidates(q: CesRequest, n: Normalized, kind: CourseKind): CourseCandidate[] {
  if (q.mode === 'manual') return [];
  const { result, topics } = boothCandidates(q, n, kind);
  addSessions(result, kind, n, topics);
  // A single potential counterparty is rarely a complete tour. Supplement an
  // existing lead only with relevant exhibits in its hall. Preserve the distinct
  // evidence and never advertise a product comparison as a trade opportunity.
  if (kind === 'business' && result.length) {
    const extras = boothCandidates(q, n, 'industry').result;
    const leads = new Set(result.map(c => c.entry.companyId));
    for (const c of extras) {
      if (leads.has(c.entry.companyId) || c.tier > 2) continue;
      c.entry.reason = '제품 비교용 방문 · ' + c.entry.reason;
      c.tier += 100;
      result.push(c);
    }
  }
  const selected = new Set(n.targets.map(t => t.refId));
  const seenCompanies = new Set<string>();
  const seenFields = new Set<string>();
  const shared = createShared();
  const dailyCap = q.density === 'highlights' ? 3 : q.density === 'variety' ? 5 : 4;
  const windows = (n.fixed ?? n.dates).map(n.brief);
  const required = n.targets.filter(t => t.priority === 'must').flatMap(t => activities.get(t.refId) ?? []);
  const eligible = (a: Activity, day: typeof windows[number]) => evaluateEligibility(a, day, PLAN_CONFIG).eligible;
  const days = windows.map(day => {
    const anchors = required.filter(a => eligible(a, day) && windows.filter(other => eligible(a, other)).length === 1);
    return {
      picks: [] as RankedCandidate[],
      anchors,
      pool: result.filter(c => !selected.has(c.activity.id) && c.activity.facts.access.kind === 'standard' && eligible(c.activity, day)),
      schedule: sharedScheduler(shared, day, PLAN_CONFIG, CES_DATASET.movement).schedule,
    };
  }).filter(day => day.pool.length);
  const bestTier = (day: typeof days[number]) => day.pool.reduce((best, c) => Math.min(best, c.tier), Infinity);
  if (!n.fixed) {
    days.sort((a, b) => bestTier(a) - bestTier(b) ||
      Number(b.pool.some(c => c.activity.type === 'session')) - Number(a.pool.some(c => c.activity.type === 'session')) ||
      b.pool.length - a.pool.length);
    days.splice(n.count);
  }
  const output: CourseCandidate[] = [];
  const cap = Math.min(10, dailyCap * n.count);

  // Round-robin selection keeps the shortlist useful on each requested day.
  // A temporary schedule checks capacity, overlap and required visits; the final
  // itinerary and purchase decision are made by the main planner.
  while (output.length < cap) {
    const before = output.length;
    for (const day of days) {
      if (output.length >= cap || day.picks.length >= dailyCap ||
          day.picks.length + day.anchors.length >= PLAN_CONFIG.maxStops) continue;
      const prior = [...day.anchors, ...day.picks.map(p => p.activity)];
      const sessions = day.picks.filter(p => p.activity.type === 'session').length;
      const preference = (c: RankedCandidate) => {
        if (q.preference === 'booth') return Number(c.activity.type === 'session');
        if (q.preference === 'session') return Number(c.activity.type === 'booth');
        return Number(sessions > 0 || (kind === 'overview' && !prior.length && !c.featured)
          ? c.activity.type === 'session' : c.activity.type === 'booth');
      };
      const nearby = (a: Activity, b: Activity) => {
        if (buildingZone(a.facts.venue.zone!) === buildingZone(b.facts.venue.zone!)) return 0;
        return shuttleCampus(a) && shuttleCampus(a) === shuttleCampus(b) ? 1 : 2;
      };
      const rank = (c: RankedCandidate) => kind === 'overview' ? [
        preference(c),
        Number(!c.fields.some(field => !seenFields.has(field))),
        Number(!c.featured),
        prior.length ? Math.min(...prior.map(a => nearby(c.activity, a))) : 0,
        Number(!c.relevant),
        Number(c.shared), c.tier,
      ] : [
        c.tier, c.openQuestions ?? 0, preference(c),
        prior.length ? Math.min(...prior.map(a => nearby(c.activity, a))) : 0,
        Number(!c.featured), Number(c.shared),
      ];
      const pick = day.pool
        .filter(c => !selected.has(c.activity.id) && (!c.entry.companyId || !seenCompanies.has(c.entry.companyId)))
        .filter(c => kind !== 'business' || c.entry.basis === 'role' ||
          day.picks.some(p => p.entry.basis === 'role' && nearby(c.activity, p.activity) === 0))
        .sort((a, b) => compareOrder(rank(a), rank(b)) ||
          a.entry.activityId.localeCompare(b.entry.activityId) ||
          (a.entry.companyId ?? '').localeCompare(b.entry.companyId ?? ''))
        .find(c => {
          const plan = day.schedule([...prior, c.activity]);
          return plan && (!plan.lunchRequired || !!plan.lunch);
        });
      if (!pick) continue;
      day.picks.push(pick);
      selected.add(pick.activity.id);
      if (pick.entry.companyId) seenCompanies.add(pick.entry.companyId);
      const field = pick.fields.find(key => !seenFields.has(key));
      if (field) seenFields.add(field);
      output.push(pick.entry);
    }
    if (before === output.length) break;
  }
  return output;
}

import type { Evidence } from '../../engine/companyMatch.js';
import { PLAN_CONFIG } from '../../config.js';
import { evaluateEligibility } from '../../engine/eligibility.js';
import { createShared, sharedScheduler } from '../../engine/schedule.js';
import type { Activity } from '../../engine/types.js';
import { compareOrder } from '../../headless/trip.js';
import { cesChoices } from './choices.js';
import { CES_COMPANY_CATALOG } from './companyCatalog.js';
import { generalTour } from './intent.js';
import { CES_DATASET } from './program.js';
import { programRows } from './programFacts.js';
import type { CesRequest, Normalized } from './request.js';
import { exhibitHours } from './visitFacts.js';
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
  sessionSubjects?: string[];
  tier: number;
  openQuestions?: number;
  featured?: boolean;
  relevant?: boolean;
  purposeFit?: number;
  categoryCount?: number;
  shared: boolean;
}

const activities = new Map(CES_DATASET.activities.map(a => [a.id, a]));
const boothNames = new Map(CES_COMPANY_CATALOG.registrations.map(c => [c.id, c.name]));
const categories = new Map(Object.entries(cesChoices.exhibitorCategories));
const sectors = new Map(Object.entries(cesChoices.sectorBrowse));
const products = new Map(Object.entries(cesChoices.targets));
const program = new Map(programRows.map(row => [row.id, row]));
const topicLabels = new Map<string, string>(Object.entries(cesChoices.topics));
const broadSessionTopics = new Set(['Artificial Intelligence', 'Enterprise', 'Research']);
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
const marketGoals = new Set(['distribute', 'buy', 'supply', 'compare']);

function researchQuestion(goal: CesRequest['primary']['goal'], field: string) {
  if (goal === 'distribute')
    return field + ' 분야의 타사 제품 취급 여부와 실제 판매 지역은 어디에서 확인할 수 있습니까?';
  if (goal === 'buy' || goal === 'supply')
    return field + ' 분야에서 외부 업체의 제품을 검토할 경우 담당 부서와 심사 기준은 무엇입니까?';
  if (goal === 'validate')
    return field + ' 분야의 적용 시험 규격과 공개 성능 자료를 확인할 수 있습니까?';
  if (goal === 'license')
    return field + ' 기술의 적용 범위와 사용권 제공 조건을 어디에서 확인할 수 있습니까?';
  if (goal === 'integrate' || goal === 'co-develop' || goal === 'contract')
    return field + ' 기술을 기존 제품에 적용할 때 공개된 인터페이스나 검증 사례는 무엇입니까?';
  if (goal === 'compare')
    return field + ' 제품의 용도, 성능 범위와 지원 환경은 어떻게 다릅니까?';
  return field + ' 분야의 어떤 기능과 적용 환경을 현장에서 확인할 수 있습니까?';
}

// Coarse links identify industry context for talks. They do not establish
// that the talk covers the customer's specific product, use or role.
const topicByProduct = new Map<string, string>([
  ['food-analysis', 'Food Tech'], ['kitchen', 'Food Tech'], ['fermentation', 'Food Tech'],
  ['vehicle-sensor', 'Vehicle Tech & Advanced Mobility'],
  ['vehicle-software', 'Vehicle Tech & Advanced Mobility'],
  ['automotive-testing', 'Vehicle Tech & Advanced Mobility'], ['fleet', 'Vehicle Tech & Advanced Mobility'],
  ['physical-ai', 'Robotics'], ['health', 'Health'], ['wearable', 'Wearables'],
  ['charging', 'Energy Future'], ['power', 'Energy Future'], ['battery', 'Energy Future'],
  ['battery-data', 'Energy Future'], ['solar', 'Energy Future'],
  ['content', 'Content & Entertainment'], ['edge-ai', 'Artificial Intelligence'],
  ['smart-home', 'Smart Home & Appliances'], ['connectivity', 'Next G & Wireless'],
  ['iot', 'IoT/Sensors'], ['audio', 'Audio'], ['quantum', 'Quantum'],
  ['computing', 'Computing'], ['accessibility', 'Accessibility'],
]);

// Only prioritise related wording in reviewed product descriptions for a
// research visit. It never certifies the use, changes coverage or grants access.
const useContexts = new Map<string, {label: string; related: RegExp}>([
  ['P161', { label: '창고', related: /물류|산업.{0,14}운반/ }],
  ['P107', { label: '병원', related: /진료|의료기관|환자|수술실|병동/ }],
  ['P053', { label: '공장', related: /제조 공정|생산 라인|제조 자동화|산업용 로봇/ }],
]);

function boothCandidates(q: CesRequest, n: Normalized, kind: CourseKind) {
  const intents = [q.primary, ...(q.additional ?? [])];
  const primaryProducts = new Set([...q.primary.products ?? [], ...n.goals.filter(g => g.rank === 1).map(g => g.target)]);
  const requested = new Set([...intents.flatMap(intent => intent.products ?? []), ...n.goals.map(goal => goal.target)]);
  const topics = new Set(intents.flatMap(intent => intent.topics ?? []));
  const chosenCategories = new Set([
    ...intents.flatMap(intent => intent.categories ?? []),
    ...n.goals.filter(goal => goal.categoryLabel).map(goal => goal.target),
  ]);
  // A visitor can be researching an industry outside their current business.
  // Use the company profile only when the visitor left the subject open or
  // when its sector actually covers the requested product family.
  const businesses = intents.flatMap(intent => {
    const business = intent.business ?? q.business;
    if (!business || intent.categories?.length || (intent.topics?.length && !generalTour(intent))) return [];
    if (!intent.products?.length) return [business];
    const sectorTopics: readonly string[] = sectors.get(business.sector)?.topics ?? [];
    return intent.products.some(key => {
      const topic = topicByProduct.get(key);
      return topic && sectorTopics.includes(topic);
    }) ? [business] : [];
  });
  const sectorCategories = new Set<string>(businesses.flatMap(business => sectors.get(business.sector)?.categoryIds ?? []));
  const relatedProducts = new Set([...products].filter(([, product]) =>
    businesses.some(business => (product.relatedProfileItems as readonly string[]).includes(business.item)),
  ).map(([key]) => key));
  const linkedTopics = new Set([...requested].flatMap(key => topicByProduct.get(key) ?? []));
  type Match = Normalized['goals'][number]['conditional'][number];
  const roleMatches = new Map<string, { match: Match; rank: number; questions: string[] }>();
  if (kind === 'business') {
    for (const goal of n.goals.filter(g => tradeGoals.has(g.goal))) {
      for (const match of goal.conditional) {
        if (match.capability.goal !== (goal.goal === 'supply' ? 'buy' : goal.goal)) continue;
        const markets = match.capability.markets;
        if (goal.market && markets?.length && !markets.includes(goal.market)) continue;
        const questions = goal.market && !markets?.length
          ? [...new Set([...match.missing, goal.market + ' 시장에서 해당 역할을 수행하는지 확인해야 합니다.'])]
          : match.missing;
        const previous = roleMatches.get(match.company.id);
        if (!previous || goal.rank < previous.rank ||
            (goal.rank === previous.rank && questions.length < previous.questions.length))
          roleMatches.set(match.company.id, { match, rank: goal.rank, questions });
      }
    }
  }
  const industryFit = new Map<string, number>();
  const environments = new Map<string, {label: string; related: RegExp}>();
  for (const g of n.goals) {
    if (kind !== 'industry' || g.rank !== 1 || !g.requiredUse || g.goal !== 'explore') continue;
    const use = useContexts.get(CES_COMPANY_CATALOG.useCodes?.[g.requiredUse] ?? g.requiredUse);
    if (use) environments.set(g.target, use);
  }
  if (kind === 'industry') {
    for (const goal of n.goals.filter(g => g.rank === 1 && (tradeGoals.has(g.goal) || g.goal === 'compare'))) {
      for (const match of goal.conditional)
        if (match.capability.products.includes(goal.target) && !match.capability.supportingRole &&
            (!goal.market || match.capability.markets?.includes(goal.market)) &&
            !industryFit.has(match.company.id))
          industryFit.set(match.company.id, 1);
      for (const match of goal.direct) industryFit.set(match.company.id, 0);
    }
  }
  const excluded = new Set(n.excluded);
  const selected = new Set([...n.selectedCompanies.values()].flatMap(ids => [...ids]));
  const result: RankedCandidate[] = [];
  for (const company of CES_COMPANY_CATALOG.registrations) {
    if (excluded.has(company.id) || selected.has(company.id)) continue;
    const fields = (company.categories ?? []).flatMap(id => categories.get(id)?.official ?? []);
    const verifiedRecords = company.capabilities.filter(c =>
      c.goal === 'explore' && c.evidence.text.trim() && c.evidence.section.trim() && c.evidence.source.startsWith('https://'),
    );
    const verified = verifiedRecords.flatMap(c => c.products).filter(p => products.has(p));
    const primary = verified.find(key => primaryProducts.has(key));
    const exact = primary ?? verified.find(key => requested.has(key));
    const related = verified.find(key => relatedProducts.has(key));
    const official = company.categories?.find(id => {
      const label = categories.get(id)?.official;
      return chosenCategories.has(id) || (label && topics.has(label));
    });
    const linked = company.categories?.find(id => linkedTopics.has(categories.get(id)?.official ?? ''));
    const sector = company.categories?.find(id => sectorCategories.has(id));
    const category = official ?? linked ?? sector ?? company.categories?.find(id => categories.has(id));
    const tag = categories.get(category ?? '');
    const productInField = verified.find(key => tag && topicByProduct.get(key) === tag.official);
    const product = exact ?? productInField ?? related ?? verified[0];
    let fit = industryFit.get(company.id);
    const tier = primary || fit === 0 ? 0 : exact ? 1 : official ? 2 : related ? 3 : linked ? 4 : sector ? 5 : 6;
    const role = roleMatches.get(company.id);
    if (kind === 'business' && !role || kind === 'industry' && tier === 6 ||
        kind === 'overview' && !product && !tag) continue;

    let reason: string;
    let question: string;
    let basis: CourseCandidate['basis'];
    let evidence = company.product;
    if (role) {
      reason = '사업 조건 확인 · ' + role.match.capability.evidence.text + ' ' + role.questions.join(' ');
      question = role.match.capability.question || '요청한 제품과 시장에서 해당 역할을 맡는지 확인할 수 있습니까?';
      basis = 'role';
      evidence = role.match.capability.evidence;
    } else if (product && (kind === 'overview' || exact || (related && !official && fit !== 0))) {
      const label = products.get(product)!.label;
      evidence = verifiedRecords.find(record => record.products.includes(product))?.evidence ?? evidence;
      reason = label + ' · ' + evidence.text;
      if (kind === 'overview' && primary) reason = '관심 제품과 같은 분야 · ' + reason;
      question = kind === 'industry' ? researchQuestion(q.primary.goal, label) : researchQuestion('explore', label);
      const environment = environments.get(product);
      if (environment) {
        if (n.goals.some(g => g.target === product && g.companyIds.includes(company.id)) ||
            evidence.text.includes(environment.label)) fit = 0;
        else if (environment.related.test(evidence.text) &&
            ![...useContexts.values()].some(other => other !== environment && evidence.text.includes(other.label))) fit = 1;
        else continue;
        question = environment.label + ' 환경에서 적용한 사례와 도입에 필요한 시설 조건은 무엇입니까?';
        reason += ' ' + environment.label + ' 적용 조건은 현장에서 확인하십시오.';
      }
      basis = 'product';
    } else if (kind === 'industry' && fit === 0) {
      // Some verified services have role-specific evidence but no separate product profile.
      const goal = n.goals.find(g => g.rank === 1 && g.direct.some(m => m.company.id === company.id))!;
      const match = goal.direct.find(m => m.company.id === company.id)!;
      const label = products.get(goal.target)?.label ?? goal.target;
      evidence = match.capability.evidence;
      reason = label + ' · ' + evidence.text;
      question = researchQuestion(q.primary.goal, label);
      basis = 'product';
    } else {
      const label = tag?.label ?? '전시 분야';
      reason = 'CES 공식 명부의 ‘' + label + '’ 분야에 등록되어 있습니다.' +
        (company.directoryOnly ? ' 구체적인 전시 제품과 상담 가능 여부는 별도 확인이 필요합니다.' : '');
      evidence = { text: reason, source: company.directory, section: 'CES 전시 등록 · Product Categories', checked: company.checked };
      question = kind === 'industry' ? researchQuestion(q.primary.goal, label)
        : label + ' 분야에서 이번 행사에 소개하는 제품과 적용 사례는 무엇입니까?';
      basis = kind === 'overview' ? 'general' : 'category';
    }
    // A category tag alone cannot fill a use-specific product shortlist.
    if (environments.size && basis === 'category' && !official) continue;
    if (kind === 'industry')
      reason = (marketGoals.has(q.primary.goal) ? '시장 조사 · ' : '기술 조사 · ') + reason;
    for (const visit of visitChoices(company.id)) {
      const activity = visit.activityId ? activities.get(visit.activityId) : undefined;
      if (!activity || activity.type !== 'booth' || activity.facts.timing.kind !== 'flexible' ||
          !activity.facts.venue.booth) continue;
      result.push({
        entry: {
          activityId: activity.id, companyId: company.id, visitId: visit.id, basis, question,
          evidence,
          reason: visit.shared ? reason + ' 공동관의 기업별 위치와 담당자 참석은 현장에서 확인하십시오.' : reason,
        },
        activity, shared: !!visit.shared,
        fields: product ? [families.get(product) ?? product] : fields.slice(0,1),
        featured: !!company.participation && basis === 'product',
        relevant: !!primary || !!official || (!primaryProducts.size && !!sector),
        purposeFit: fit ?? (official && productInField ? 1 : company.directoryOnly ? 3 : undefined),
        categoryCount: official ? fields.length : undefined,
        tier: role?.rank ?? (kind === 'overview' ? (product ? 0 : 1) : tier),
        openQuestions: role?.questions.length,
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
    const reason = (kind === 'overview' && broad ? broad : label ? 'CES 공식 프로그램에서 ‘' + label + '’ 분야를 다룹니다.' :
      broad ?? '관심 분야와 연결된 CES 공식 프로그램입니다.') +
      (activity.facts.seating === 'first-come' ? ' 좌석은 선착순입니다.' : '');
    const publishedTopics = row.topics.filter(key => topicLabels.has(key));
    const specificTopics = publishedTopics.filter(key => !broadSessionTopics.has(key));
    pool.push({
      entry: {
        activityId: activity.id, reason, basis: 'session',
        question: label ? '‘' + label + '’ 발표에서 소개한 사례의 적용 조건과 공개 자료는 무엇입니까?' :
          '발표에서 소개된 주요 기술 중 후속으로 확인할 전시나 공개 자료는 무엇입니까?',
      },
      activity, fields: topic ? [topic] : ['행사 동향'], shared: false,
      sessionSubjects: specificTopics.length ? specificTopics : publishedTopics,
      featured: !!broad,
      relevant: !!matching,
      tier: kind === 'overview' || label || related.has(activity.id) ? 0 : 3,
    });
  }
}

export function courseCandidates(q: CesRequest, n: Normalized, kind: CourseKind): CourseCandidate[] {
  if (q.mode === 'manual') return [];
  const { result, topics } = boothCandidates(q, n, kind);
  // A public talk can inform a fundraising visit. It does not establish an
  // investor meeting or a pitch slot, so never change the goals used for coverage.
  const fundraising = kind === 'industry' && ['investor','pitch'].includes(q.primary.goal);
  addSessions(result, kind, n, fundraising ? new Set(['Investment & Venture Capital']) : topics);
  if (fundraising) {
    for (const candidate of result) {
      if (candidate.entry.basis !== 'session' || !candidate.relevant) continue;
      candidate.tier = -1;
      candidate.entry.question = q.primary.goal === 'pitch'
        ? '기업 발표자를 모집하는 행사와 지원 요건은 어디에서 확인할 수 있습니까?'
        : '투자 검토 단계별로 준비할 자료와 공개 상담 절차는 무엇입니까?';
    }
  }
  // A single potential counterparty is rarely a complete tour. Supplement an
  // existing lead only with relevant exhibits in its hall. Preserve the distinct
  // evidence and never advertise a product comparison as a trade opportunity.
  if (kind === 'business' && result.length) {
    const extras = boothCandidates(q, n, 'industry').result;
    const leads = new Set(result.map(c => c.entry.companyId));
    for (const c of extras) {
      if (c.entry.basis !== 'product' || leads.has(c.entry.companyId) || c.tier > 3) continue;
      c.entry.reason = '제품 비교용 방문 · ' + c.entry.reason;
      c.entry.question = '이 제품의 주요 용도와 성능, 적용 사례는 어디에서 확인할 수 있습니까?';
      c.tier += 100;
      result.push(c);
    }
  }
  const selected = new Set(n.targets.map(t => t.refId));
  const seenCompanies = new Set<string>();
  const seenFields = new Set<string>();
  const shared = createShared();
  const dailyCap = q.density === 'highlights' ? 3 : q.density === 'variety' ? 5 : 4;
  const generalOverview = kind === 'overview' && generalTour(q.primary);
  const industryStudy = kind === 'industry' && q.primary.goal === 'trends' &&
    (!!q.primary.categories?.length || !!q.primary.useSector);
  const windows = (n.fixed ?? n.dates).map(n.brief);
  const required = n.targets.filter(t => t.priority === 'must').flatMap(t => activities.get(t.refId) ?? []);
  const eligible = (a: Activity, day: typeof windows[number]) => evaluateEligibility(a, day, PLAN_CONFIG).eligible;
  const days = windows.map(day => {
    const anchors = required.filter(a => eligible(a, day) && windows.filter(other => eligible(a, other)).length === 1);
    const longVisit = day.availStart <= '10:00' && day.availEnd >= '16:00' &&
      day.date >= exhibitHours[0]!.date && q.density !== 'highlights';
    return {
      longVisit,
      fullDay: generalOverview && longVisit,
      picks: [] as RankedCandidate[],
      anchors,
      beforeExhibits: day.date < exhibitHours[0]!.date,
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
  const cap = Math.min(10, days.reduce((sum, day) => sum + (day.fullDay ? 5 : dailyCap), 0));

  // Round-robin selection keeps the shortlist useful on each requested day.
  // A temporary schedule checks capacity, overlap and required visits; the final
  // itinerary and purchase decision are made by the main planner.
  while (output.length < cap) {
    const before = output.length;
    for (const day of days) {
      if (output.length >= cap || day.picks.length >= (day.fullDay ? 5 : dailyCap) ||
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
      const interestVisit = days.some(d => d.picks.some(p => p.relevant && p.activity.type === 'booth'));
      const proximity = (c: RankedCandidate) =>
        prior.length ? Math.min(...prior.map(a => nearby(c.activity, a))) : 0;
      const newField = (c: RankedCandidate) => Number(!c.fields.some(field => !seenFields.has(field)));
      const preOpeningOverview = kind === 'overview' && day.beforeExhibits;
      const fieldsOf = (c: RankedCandidate) => preOpeningOverview && c.sessionSubjects?.length
        ? c.sessionSubjects : c.fields;
      const roomOf = (c: RankedCandidate) =>
        c.activity.facts.program?.publishedVenue ?? c.activity.facts.venue.zone;
      const roomSubjects = new Map<string | null, Set<string>>();
      if (preOpeningOverview && !prior.length) {
        for (const candidate of day.pool) {
          if (selected.has(candidate.activity.id)) continue;
          const room = roomOf(candidate);
          const subjects = roomSubjects.get(room) ?? new Set<string>();
          for (const field of fieldsOf(candidate)) subjects.add(field);
          roomSubjects.set(room, subjects);
        }
      }
      const importance = (c: RankedCandidate) => kind === 'overview' && !interestVisit && c.activity.type === 'booth'
        ? Number(!c.relevant) : 0;
      const explicitType = q.preference === 'session' || q.preference === 'booth';
      const lacksBooth = !prior.some(a => a.type === 'booth');
      const lacksSession = !prior.some(a => a.type === 'session');
      const mixedType = lacksBooth ? 'booth' : lacksSession ? 'session' :
        sessions * 2 >= prior.length ? 'booth' : 'session';
      const publicOverviewType = generalOverview && !explicitType && !day.beforeExhibits
        ? mixedType
        : undefined;
      const canAnchorOnInterest = !prior.length && !interestVisit && day.pool.some(c =>
        c.relevant && c.activity.type === 'booth' && !selected.has(c.activity.id) &&
        (!c.entry.companyId || !seenCompanies.has(c.entry.companyId)));
      // Before the halls open, a broad talk mixes topics within one stop.
      // Start in a room with a broad program, then cover its specific subjects.
      const needsAfternoon = day.fullDay && prior.length >= 3 && !explicitType &&
        !prior.some(a => a.facts.timing.kind === 'fixed' && a.facts.timing.start >= '13:00');
      const needsOtherHalf = industryStudy && !explicitType && day.longVisit && sessions > 0 &&
        !prior.some(a => a.facts.timing.kind === 'fixed' && a.facts.timing.start >= '13:00');
      const rank = (c: RankedCandidate) => preOpeningOverview ? [
        proximity(c), Number(!c.featured), -(roomSubjects.get(roomOf(c))?.size ?? 0),
        -fieldsOf(c).filter(field => !seenFields.has(field)).length,
      ] : kind === 'overview' ? [
        Number(needsAfternoon && !(c.activity.facts.timing.kind === 'fixed' &&
          c.activity.facts.timing.start >= '13:00' && c.activity.facts.timing.start <= '16:00')),
        explicitType ? preference(c) : 0,
        Number(!!publicOverviewType && c.activity.type !== publicOverviewType),
        Number(canAnchorOnInterest && (!c.relevant || c.activity.type !== 'booth')),
        proximity(c),
        importance(c),
        explicitType ? 0 : preference(c),
        newField(c),
        Number(!c.featured),
        Number(c.shared), c.tier,
      ] : kind === 'industry' ? [
        // Even with a preference for talks, a named exhibition field needs
        // a matching booth. The remaining time follows the visitor's preference.
        Number(industryStudy && (!explicitType || (lacksBooth && !!q.primary.categories?.length)) &&
          (c.activity.type !== mixedType || c.tier > 2)),
        // An explicitly selected field is as relevant as a talk on that field.
        // Apply the requested format before breaking ties by evidence.
        explicitType && (c.entry.basis === 'session' || c.tier <= 2) ? preference(c) : (explicitType ? 2 : 0),
        c.tier, c.purposeFit ?? 2, preference(c), proximity(c),
        Number(needsOtherHalf && c.activity.facts.timing.kind === 'fixed' && c.activity.facts.timing.start < '13:00'),
        c.categoryCount ?? 0,
        newField(c), Number(!c.featured), Number(c.shared),
      ] : [
        c.tier, c.openQuestions ?? 0, preference(c), proximity(c),
        Number(!c.featured), Number(c.shared),
      ];
      const tieName = (c: RankedCandidate) => c.entry.companyId
        ? boothNames.get(c.entry.companyId) ?? c.activity.facts.title : c.activity.facts.title;
      const pick = day.pool
        .filter(c => !selected.has(c.activity.id) && (!c.entry.companyId || !seenCompanies.has(c.entry.companyId)))
        .filter(c => kind !== 'business' || c.entry.basis === 'role' ||
          day.picks.some(p => p.entry.basis === 'role' && nearby(c.activity, p.activity) === 0))
        .sort((a, b) => compareOrder(rank(a), rank(b)) ||
          tieName(a).localeCompare(tieName(b), 'ko') ||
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
      const fields = fieldsOf(pick);
      if (preOpeningOverview) {
        for (const field of fields) seenFields.add(field);
      } else {
        const field = fields.find(key => !seenFields.has(key));
        if (field) seenFields.add(field);
      }
      output.push(pick.entry);
    }
    if (before === output.length) break;
  }
  return output;
}

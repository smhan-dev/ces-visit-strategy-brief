import { PLAN_CONFIG, DATA_VERIFIED_AT, type PlanConfig } from '../config.js';
import { SAMPLE_DATASET } from '../data/sample.js';
import { PRICING } from '../data/pricing.js';
import { DATE_LABELS, OUTCOME_LABELS, ROLE_LABELS, TOPIC_LABELS, ZONE_SHORT } from '../data/labels.js';
import type {
  Activity,
  Brief,
  Conflict,
  Dataset,
  ExtraItem,
  MeetingRequest,
  NeedsCheckItem,
  PassAnalysis,
  Perspective,
  Pricing,
  ReasonPoint,
  Recommendation,
  RouteOption,
  SkippedItem,
  Stop,
  Target,
  ZoneId,
} from './types.js';
import { evaluateEligibility, type Eligibility } from './eligibility.js';
import { mergeTargets, questionFor, relevance, type Relevance } from './scoring.js';
import {memoMovement, movementSummary, type ResolveMovement} from './movement.js';
import { transfer, compatible, scheduleSet, type Placed, type ScheduleResult } from './schedule.js';
import { buildCost } from './pricing.js';
import { budgetPolicy, comparePurchases, definitelyCheaper } from './admission.js';
import { quoteCesActivities } from '../events/ces2027/passPricing.js';
import { activityLabel, typeNoun, usd, venueText } from './format.js';
import { rangeText, toMin } from './time.js';

export type QuoteAdmission = (activities: readonly Activity[], brief: Brief, ds: Dataset, pricing: Pricing) => PassAnalysis;

/**
 * 비교할 구매안 하나. 행사 쪽에서 상품 규칙을 담아 넘긴다.
 * admits: 이 구매안을 갖췄을 때 입장할 수 있는 활동(입장 범위)
 * coversTrack: 추가 결제 없이 들어갈 수 있는 트랙(보유분 또는 이 구매안에 포함)
 * quote: 이 구매안으로 해당 활동 묶음에 실제로 내야 하는 금액(보유 패스·트랙·티켓은 다시 청구하지 않음)
 */
export interface PurchasePlanSpec {
  id: string;
  label: string;
  /** 선택된 방문안이 실제로 쓰는 구성에 맞춰 구매안 표시 이름을 다듬을 때 쓴다. */
  labelFor?: (option: RouteOption | null) => string;
  admits: (a: Activity) => boolean;
  coversTrack: (trackId: string) => boolean;
  /** 이 구매안을 검토하는 고객이 직접 지정한 활동 중 추가 구매로 방문할 수 있는 것. */
  prefersActivity?: (activity: Activity) => boolean;
  quote: QuoteAdmission;
}

/** 같은 의뢰를 여러 구매안으로 계산할 때 일정 배치와 이동 판정 결과를 함께 쓴다. */
export interface RecommendShared {
  schedules: Map<string, ScheduleResult | null>;
  movementSource?: ResolveMovement;
  movement?: ResolveMovement;
  stats: { scheduleRuns: number; scheduleReuses: number };
}

export function createShared(): RecommendShared {
  return { schedules: new Map(), stats: { scheduleRuns: 0, scheduleReuses: 0 } };
}

/** 공유 기억 장치를 쓰는 일정 배치 함수. 같은 날·같은 가용 시간·같은 활동 묶음이면 결과를 다시 쓴다. */
export function sharedScheduler(shared: RecommendShared, brief: Brief, cfg: PlanConfig, resolve?: ResolveMovement) {
  if (shared.movementSource !== resolve || !shared.movement) {
    shared.movementSource = resolve;
    shared.movement = memoMovement(resolve);
  }
  const movement = shared.movement;
  const required = brief.targets.filter(t=>t.kind!=='meeting'&&t.priority==='must').map(t=>t.refId).sort();
  const prefix = JSON.stringify([brief.date,brief.availStart,brief.availEnd,brief.useExhibitHours,required])+'|';
  const schedule = (acts: readonly Activity[]) => {
    const key = prefix + acts.map((a) => a.id).sort().join('|');
    const cached = shared.schedules.get(key);
    if (cached !== undefined) {
      shared.stats.scheduleReuses++;
      return cached;
    }
    shared.stats.scheduleRuns++;
    const result = scheduleSet([...acts], brief, cfg, movement);
    shared.schedules.set(key, result);
    return result;
  };
  return { schedule, movement };
}

export interface RecommendOptions {
  dataset?: Dataset;
  pricing?: Pricing;
  config?: PlanConfig;
  suggestedSessions?: ReadonlySet<string>;
  quoteAdmission?: QuoteAdmission;
  /** 지정하면 이 구매안의 입장 범위에서 후보를 고르고, 예산은 걸러내지 않고 상태로만 보고한다. */
  purchasePlan?: PurchasePlanSpec;
  /** 구매안 비교에서도 절대 예산 안으로 확인된 조합만 남긴다(그 구매안의 예산 내 방문안을 찾을 때). */
  enforceBudgetLimit?: boolean;
  shared?: RecommendShared;
}

interface Evaluated {
  a: Activity;
  elig: Eligibility;
  rel: Relevance;
  target: Target | null;
}

interface Candidate {
  key: string;
  acts: Activity[];
  sched: ScheduleResult;
  mustIds: string[];
  requestedCount: number;
  objectiveRanks: number[];
  score: number;
  trackIds: string[];
  extraTracks: number;
  pass: PassAnalysis;
  price: ReturnType<typeof comparePurchases>;
  moves: number;
}

export const PERSPECTIVE_LABELS: Record<Exclude<Perspective, 'must-alt'>, string> = {
  purpose: '목적 우선',
  cost: '비용 절감',
  moves: '이동 최소',
};

const MAX_POOL_HARD = 12;

const cmpNum = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);
/**
 * 비용 전순서: 확인된 최저액 → 같은 최저액이면 미확인 추가금이 없는 쪽 → 미확인 항목이 적은 쪽 → 확정된 금액 → 최저액이 확정인 쪽.
 * 이전 비교는 구간이 겹치면 0을 돌려 전이성이 깨졌고, 확정 $1,750 안이 $349부터 가능한 안을 비용 관점에서 이길 수 있었다.
 * ‘확실히 더 싸다(definitelyCheaper)’면 이 순서에서도 항상 앞선다.
 */
/** 확인된 최저액을 내는 구매 방법에 붙은 미확인 금액 수(같은 최저액이면 적을수록 같거나 싸다). */
const openCount = (c: Candidate) => Math.min(Infinity, ...c.pass.options
  .filter((o) => !o.unavailable && o.spend.known === c.price.lower).map((o) => o.spend.unknown.length));
function compareCost(x: Candidate, y: Candidate): number {
  return cmpNum(x.price.lower, y.price.lower) || Number(x.price.openLower) - Number(y.price.openLower) ||
    cmpNum(openCount(x), openCount(y)) ||
    cmpNum(x.price.upper, y.price.upper) || Number(y.price.cheapestKnown) - Number(x.price.cheapestKnown) ||
    cmpNum(x.extraTracks, y.extraTracks);
}
type Cmp = (x: Candidate, y: Candidate) => number;
const byKey: Cmp = (x, y) => x.key.localeCompare(y.key);
/** 필수 목표 충족 → 역할·목적·주제 → 비용 → 이동 */
const compareRequests: Cmp = (x, y) => {
  const count = y.mustIds.length - x.mustIds.length;
  if (count) return count;
  // With multiple objectives, compare their explicit priorities in order.
  for (let i = 0; i < Math.max(x.objectiveRanks.length, y.objectiveRanks.length); i++) {
    const order = cmpNum(x.objectiveRanks[i] ?? Infinity, y.objectiveRanks[i] ?? Infinity);
    if (order) return order;
  }
  return 0;
};
const cmpPurpose: Cmp = (x, y) =>
  compareRequests(x, y) || y.score - x.score || compareCost(x, y) || x.moves - y.moves || byKey(x, y);
const cmpMoves: Cmp = (x, y) =>
  y.mustIds.length - x.mustIds.length || x.moves - y.moves || y.score - x.score || compareCost(x, y) || byKey(x, y);
/** 비용 우선. 필수 목표를 포기할 수 있으며, 그 경우 부분 충족 대안으로만 표시한다. */
const cmpCost: Cmp = (x, y) =>
  compareCost(x, y) || y.mustIds.length - x.mustIds.length || y.score - x.score || x.moves - y.moves || byKey(x, y);

function best(cands: Candidate[], cmp: Cmp): Candidate | null {
  let b: Candidate | null = null;
  for (const c of cands) if (!b || cmp(c, b) < 0) b = c;
  return b;
}

function trackOf(a: Activity): string | null {
  return a.facts.access.kind === 'track' ? a.facts.access.trackId : null;
}

export function recommend(input: Brief, opts: RecommendOptions = {}): Recommendation {
  const brief: Brief = { ...input, targets: mergeTargets(input.targets) };
  const quoteAdmission = opts.quoteAdmission ?? quoteCesActivities;
  const ds = opts.dataset ?? SAMPLE_DATASET;
  const pricing = opts.pricing ?? PRICING;
  const cfg = opts.config ?? PLAN_CONFIG;
  const plan = opts.purchasePlan;
  const shared = opts.shared ?? createShared();
  const { schedule: schedOf, movement } = sharedScheduler(shared, brief, cfg, ds.movement);

  // 제외한 부스는 목표·후보 어디에도 넣지 않는다(같은 회사의 세션 목표는 그대로).
  const excludedBooths = new Set(brief.excludedBooths ?? []);
  const evals: Evaluated[] = ds.activities.map((a) => {
    const rel = relevance(a, brief, ds);
    if (opts.suggestedSessions?.has(a.id)) {
      rel.autoCandidate = true;
      rel.score += 3;
      rel.reasons.push('우선 추천 기업과 공식 자료로 연결된 회차입니다.');
    }
    const target = a.type === 'booth' && excludedBooths.has(a.id) ? null : rel.target;
    return { a, elig: evaluateEligibility(a, brief, cfg), rel, target };
  });
  const byId = new Map(evals.map((e) => [e.a.id, e]));
  const isMust = (id: string) => byId.get(id)?.target?.priority === 'must';
  const isNice = (id: string) => byId.get(id)?.target?.priority === 'nice';
  const label = (a: Activity) => activityLabel(a, ds);

  const mustEvals = evals.filter((e) => e.target?.priority === 'must');
  const mustTotal = mustEvals.length;
  const pendingMust = brief.unlisted.filter((u) => u.priority === 'must').length;
  // 보유 패스·이미 산 트랙으로 들어갈 수 있는 트랙인가(후보 선별·포기 사유·추가 가능 목록이 같은 판단을 쓴다)
  // 구매안을 비교할 때는 그 구매안의 포함 범위를, 아니면 실제 보유 패스·트랙을 쓴다.
  const ownsTrack = plan ? plan.coversTrack
    : (trackId: string) => brief.heldPass === 'premium' || (brief.heldPass === 'standard' && !!brief.ownedTracks?.includes(trackId));
  const coveredWithoutTrack = (a: Activity) => trackOf(a) === null || ownsTrack(trackOf(a)!);
  const admits = (a: Activity) => !plan || plan.admits(a);

  // 1) 후보 풀: 자격을 통과한 활동 중 지정 목표 + 근거 있는 자동 후보
  //    (유료 트랙은 지정했을 때만, 부스는 부스 발견에서 담았을 때만 — 자동으로 끼워 넣지 않는다)
  //    구매안 비교에서는 그 구매안으로 입장할 수 있는 활동만 후보로 둔다.
  const rank = (e: Evaluated) => (e.target?.priority === 'must' ? 0 : e.target?.priority === 'nice' ? 1 : 2);
  const quote = (acts: Activity[]) => quoteAdmission(acts, brief, ds, pricing);
  const policy = budgetPolicy(brief.budgetPolicy);
  // 구매안 비교에서는 절대 예산으로 조합을 버리지 않는다(각 구매안의 예산 상태로 따로 보고한다).
  const hard = (!plan || !!opts.enforceBudgetLimit) && policy === 'limit' && brief.budgetUsd !== null;
  // 절대 예산에서 혼자서도 예산 안 금액을 확인할 수 없는 활동은 어떤 조합에서도 통과하지 못하므로(활동을 더하면 금액은 줄지 않는다)
  // 탐색 상한 안의 자리를 먼저 차지하지 않게 뒤로 보낸다.
  const soloBlocked = new Set(hard ? evals.filter((e) => e.target && e.elig.eligible)
    .filter((e) => comparePurchases(quote([e.a]).options, brief.budgetUsd, policy).state !== 'confirmed').map((e) => e.a.id) : []);
  const eligiblePool = evals
    .filter((e) => (e.target || !brief.excludedSessions?.includes(e.a.id)) && e.elig.eligible && admits(e.a) && (e.target !== null || (e.a.type !== 'booth' && e.rel.autoCandidate && coveredWithoutTrack(e.a))))
    .sort((x, y) => rank(x) - rank(y) || Number(soloBlocked.has(x.a.id)) - Number(soloBlocked.has(y.a.id)) || cmpNum(x.a.planner.objectiveRank ?? Infinity, y.a.planner.objectiveRank ?? Infinity)
      || y.rel.score - x.rel.score || x.a.id.localeCompare(y.a.id));
  // Keep distinct time slots represented when many choices overlap in one part of the day.
  if (eligiblePool.length > MAX_POOL_HARD) {
    const slots = new Set<string>();
    const firstAtTime = new Set(eligiblePool.filter(({a, target}) => {
      const t = a.facts.timing;
      if (t.kind !== 'fixed') return true;
      const slot = String(target?.priority) + '/' + t.start;
      if (slots.has(slot)) return false;
      slots.add(slot);
      return true;
    }));
    eligiblePool.sort((x,y) => rank(x) - rank(y) || Number(soloBlocked.has(x.a.id)) - Number(soloBlocked.has(y.a.id))
      || Number(firstAtTime.has(y)) - Number(firstAtTime.has(x)));
  }
  const pool = eligiblePool.filter((e, i) => (e.target !== null && i < MAX_POOL_HARD) || i < cfg.maxPool);
  const searchLimited = pool.length < eligiblePool.length;
  const poolIds = new Set(pool.map((e) => e.a.id));

  // 2) 조합 탐색: 같은 활동 집합은 한 번만(순서만 바꾼 복제안 없음). 구매안 비교 사이에도 배치 결과를 다시 쓴다.
  const cands: Candidate[] = [];
  const okWithLunch = (acts: Activity[], s: ScheduleResult | null): s is ScheduleResult =>
    !!s && (!s.lunchRequired || !!s.lunch || acts.every((a) => isMust(a.id)));

  let budgetBlocked = false;
  // 절대 예산 때문에 뺀 조합 중 필수를 가장 많이 담는 조합(충돌 설명은 실제로 배치할 수 있는 조합의 금액만 쓴다)
  let blocked: { mustCount: number; overLower: number | null; unconfirmed: boolean; openLabels: string[] } | null = null;
  for (let mask = 1; mask < 1 << pool.length; mask++) {
    const acts = pool.filter((_, i) => mask & (1 << i)).map((e) => e.a);
    if (acts.length > cfg.maxStops) continue;
    const sched = schedOf(acts);
    if (!okWithLunch(acts, sched)) continue;
    const trackIds = [...new Set(acts.map(trackOf).filter((t): t is string => t !== null))].sort();
    const pass = quote(acts);
    const price = comparePurchases(pass.options, brief.budgetUsd, policy);
    if (price.state === 'unavailable' && !hard) continue;
    if (hard && price.state !== 'confirmed') {
      budgetBlocked = true;
      const mustCount = acts.filter((a) => isMust(a.id)).length;
      if (!blocked || mustCount > blocked.mustCount) blocked = { mustCount, overLower: null, unconfirmed: false, openLabels: [] };
      if (mustCount === blocked.mustCount) {
        if (price.state === 'over-limit') {
          if (price.lower < (blocked.overLower ?? Infinity)) blocked.openLabels = [];
          blocked.overLower = Math.min(blocked.overLower ?? Infinity, price.lower);
          if (price.lower === blocked.overLower) for (const o of pass.options) if (o.spend.known === price.lower)
            for (const u of o.spend.unknown) if (u.positiveFee && !blocked.openLabels.includes(u.label)) blocked.openLabels.push(u.label);
        } else blocked.unconfirmed = true;
      }
      continue;
    }
    cands.push({
      key: acts.map((a) => a.id).sort().join('|'),
      acts,
      sched,
      mustIds: acts.filter((a) => isMust(a.id)).map((a) => a.id),
      requestedCount: acts.filter(a => isMust(a.id) || isNice(a.id)).length,
      objectiveRanks: acts.flatMap(a => a.planner.objectiveRank && (isMust(a.id) || isNice(a.id)) ? [a.planner.objectiveRank] : []).sort(cmpNum),
      score: acts.reduce((s, a) => s + (byId.get(a.id)?.rel.score ?? 0), 0),
      trackIds,
      extraTracks: trackIds.filter((t) => !ownsTrack(t)).length,
      pass, price,
      moves: sched.moves,
    });
  }

  // 3) 관점별 최선안. 같은 안이면 합친다.
  const picks: { c: Candidate; p: Perspective[] }[] = [];
  const add = (c: Candidate | null, p: Perspective) => {
    if (!c) return;
    const found = picks.find((x) => x.c.key === c.key);
    if (found) {
      if (!found.p.includes(p)) found.p.push(p);
    } else picks.push({ c, p: [p] });
  };
  let purpose = best(cands, cmpPurpose);
  const prefersActivity = plan?.prefersActivity;
  if (purpose && prefersActivity) {
    const prefCount = (c: Candidate) => c.acts.filter(prefersActivity).length;
    const cmpPreferred: Cmp = (x, y) => compareRequests(x,y) || y.requestedCount - x.requestedCount || prefCount(y) - prefCount(x) || cmpPurpose(x, y);
    // Equal numbers of conflicting mandatory sessions can represent different customer choices.
    purpose = best(cands, cmpPreferred) ?? purpose;
  }
  add(purpose, 'purpose');
  const lowestConfirmed = cands.reduce((lowest, c) => Math.min(lowest, c.price.upper), Infinity);
  const costChoices = cands.filter((c) => !definitelyCheaper({upper:lowestConfirmed}, c.price));
  add(best(costChoices, cmpCost), 'cost');
  add(best(cands, cmpMoves), 'moves');

  const primary = picks[0]?.c ?? null;
  const status: Recommendation['status'] = !primary ? 'empty' : mustTotal > 0 && primary.mustIds.length < mustTotal ? 'conflict' : 'ok';

  if (status === 'conflict') {
    // 서로 충돌하는 필수 목표마다 그것을 살린 대안을 하나씩 보인다.
    for (const m of mustEvals) {
      if (picks.length >= 3) break;
      if (!poolIds.has(m.a.id) || picks.some((x) => x.c.mustIds.includes(m.a.id))) continue;
      add(best(cands.filter((c) => c.mustIds.includes(m.a.id)), cmpPurpose), 'must-alt');
    }
  }
  while (picks.length > 3) picks.pop();

  // 4) 안별 상세(시간표·비용·지도가 같은 stops를 참조)
  const meetingCompanies = new Map(brief.targets.filter((t) => t.kind === 'meeting').map((t) => [t.refId, t.priority]));

  /** onlyMust: 필수 활동과의 충돌만 설명한다(어떤 순서로 다시 배치해도 함께 넣을 수 없을 때). */
  const blockingReason = (c: Candidate, a: Activity, onlyMust = false): string => {
    const t = a.facts.timing;
    if (t.kind === 'fixed' && a.facts.venue.zone) {
      const me: Placed = { activity: a, start: toMin(t.start), end: toMin(t.end), zone: a.facts.venue.zone, fixed: true };
      for (const p of c.sched.placed) {
        if (onlyMust && !isMust(p.activity.id)) continue;
        if (compatible(p, me, cfg, brief.date, movement)) continue;
        const overlap = p.start < me.end && me.start < p.end;
        const pl = `‘${label(p.activity)}’ ${rangeText(p.start, p.end)}`;
        const moved = onlyMust && !p.fixed ? ' 부스 방문 시각을 옮겨도 함께 넣을 수 없습니다.' : '';
        return overlap
          ? `${pl} 일정과 시간이 겹칩니다.${moved}`
          : `${pl} 일정과 함께 배치하기 어렵습니다. ${movementSummary(p.start <= me.start ? transfer(p,a,me.start,cfg,brief.date,movement) : transfer(me,p.activity,p.start,cfg,brief.date,movement))}.${moved}`;
      }
      return onlyMust ? '필수 일정과 앞뒤 이동 여유를 함께 확보할 수 없습니다.' : '부스 방문 시간과 함께 배치할 수 없습니다.';
    }
    return onlyMust ? `필수 일정 사이에 ${cfg.boothVisitMin}분 방문 시간과 이동 여유를 함께 낼 수 없습니다.`
      : `현재 일정 사이에 ${cfg.boothVisitMin}분 방문 시간을 낼 수 없습니다.`;
  };

  /**
   * 시간상 넣을 수 있는지를 구매 판단보다 먼저 본다. 한 가지 방문 순서가 아니라 다시 배치한 결과로 판정한다.
   * fits: 이 안의 활동과 함께 배치 가능 / lunch: 배치는 되지만 점심 여유가 사라짐
   * swap: 이 안의 선택 활동 일부를 빼면 가능 / must: 필수 활동과는 어떤 순서로도 함께 넣을 수 없음
   */
  type Fit = { kind: 'fits' | 'lunch'; sched: ScheduleResult } | { kind: 'swap'; blocker: Activity | null } | { kind: 'must' };
  const fitOf = (c: Candidate, a: Activity, findBlocker = false): Fit => {
    const acts2 = [...c.acts, a];
    const s2 = schedOf(acts2);
    if (s2) return { kind: okWithLunch(acts2, s2) ? 'fits' : 'lunch', sched: s2 };
    const musts = c.acts.filter((x) => isMust(x.id));
    if (musts.length < c.acts.length && schedOf([...musts, a])) {
      const blocker = findBlocker ? c.acts.find((x) => !isMust(x.id) && !!schedOf([...c.acts.filter((y) => y !== x), a])) ?? null : null;
      return { kind: 'swap', blocker };
    }
    return { kind: 'must' };
  };
  const swapText = (f: { blocker: Activity | null }) => f.blocker
    ? `이 안의 선택 활동 ‘${label(f.blocker)}’ 대신 넣는 일정은 가능합니다.`
    : '이 안의 다른 선택 활동 일부를 빼면 넣을 수 있습니다.';

  const buildOption = (c: Candidate, perspectives: Perspective[]): RouteOption => {
    const placed = c.sched.placed;
    const stops: Stop[] = placed.map((p, i) => {
      const prev = placed[i - 1];
      const a = p.activity;
      const e = byId.get(a.id)!;
      const wishes = a.facts.companyIds.filter((id) => meetingCompanies.has(id));
      let meetingNote: string | null = null;
      if (a.type === 'booth') {
        const comp = ds.companies.find((x) => x.id === a.facts.companyIds[0]);
        meetingNote = comp?.meetingFact ?? '미팅은 확정되지 않았습니다.';
      }
      if (wishes.length > 0) {
        meetingNote = `${meetingNote ? meetingNote + ' ' : ''}담당팀 미팅 희망: 해당 기업에 직접 문의할 수 있습니다(미확정).`;
      }
      const stepMove = prev ? transfer(prev,a,p.start,cfg,brief.date,movement) : undefined;
      return {
        number: i + 1,
        activityId: a.id,
        start: p.start,
        end: p.end,
        timeKind: p.fixed ? 'official' : 'proposed',
        transition: !prev ? 'start' : prev.zone === p.zone ? 'same-zone' : 'cross-zone',
        movement: stepMove,
        bufferBeforeMin: stepMove?.required ?? 0,
        isMust: isMust(a.id),
        isNice: isNice(a.id),
        reasons: e.rel.reasons,
        question: questionFor(a, brief),
        meetingNote,
      };
    });

    const pass = c.pass;
    const costs = pass.options.map((o) => buildCost(o, brief));
    const inSet = new Set(c.acts.map((a) => a.id));
    const mustMissed = mustEvals.map((e) => e.a.id).filter((id) => !inSet.has(id));

    // 포기하는 활동: 지정 목표 + 후보 풀에서 빠진 것
    const skipped: SkippedItem[] = [];
    for (const e of evals) {
      if (inSet.has(e.a.id)) continue;
      if (!e.target && !poolIds.has(e.a.id)) continue;
      let reason: string;
      const tr = trackOf(e.a);
      const trackName = tr ? ds.tracks.find((t) => t.id === tr)?.name ?? '상품 확인이 필요한' : '';
      if (!e.elig.eligible) reason = e.elig.reasons.join(' ');
      else if (!admits(e.a)) {
        // 이 구매안으로는 입장할 수 없는 활동. 시간상으로도 넣을 수 없으면 시간 사유를 먼저 쓴다.
        const fit = fitOf(c, e.a);
        reason = fit.kind === 'must' ? blockingReason(c, e.a, true)
          : `‘${plan!.label}’ 구매안에는 ${trackName ? `${trackName} 트랙이 포함되지 않아` : '이 활동의 입장이 포함되지 않아'} 넣을 수 없습니다.`;
      } else if (!poolIds.has(e.a.id) && soloBlocked.has(e.a.id))
        reason = '이 활동 하나만으로도 절대 예산 안의 입장비를 확인할 수 없어 일정 조합 검토에서 뒤로 미뤘습니다.';
      else if (!poolIds.has(e.a.id))
        reason = `지정한 활동이 많아 일정 조합에서 함께 검토한 ${MAX_POOL_HARD}개에 들지 못했습니다. 다른 지정 활동을 빼면 이 활동도 검토합니다.`;
      else {
        // 시간상 방문 가능성을 먼저 판정하고, 넣을 수 있을 때만 비용·상한·이동 사유를 붙인다.
        const fit = fitOf(c, e.a, true);
        const rs: string[] = [];
        if (fit.kind === 'must') rs.push(blockingReason(c, e.a, true));
        else if (fit.kind === 'swap') rs.push(swapText(fit));
        else if (fit.kind === 'lunch') rs.push(`넣으면 점심·휴식 여유(${cfg.lunchMin}분)가 사라집니다.`);
        else if (c.acts.length >= cfg.maxStops) rs.push(`하루 ${cfg.maxStops}곳 상한 때문에 뺐습니다.`);
        else {
          const acts2 = [...c.acts, e.a];
          const nextPrice = comparePurchases(quote(acts2).options, brief.budgetUsd, policy);
          if (nextPrice.state === 'unavailable') {
            rs.push(plan
              ? `이 활동까지 넣으면 ‘${plan.label}’ 구매안 범위를 넘어 상위 패스 전환이 필요하므로 이 구매안에서는 넣을 수 없습니다.`
              : '이 활동까지 넣으면 현재 등록 조건으로 구매할 수 있는 패스가 없습니다.');
          } else {
            if (tr && !ownsTrack(tr) && !c.trackIds.includes(tr)) rs.push(`${trackName} 트랙 비용을 피하려고 뺐습니다.`);
            if (hard && nextPrice.state !== 'confirmed')
              rs.push('추가하면 절대 예산 이내의 입장비를 확인할 수 없습니다.');
          }
          if (rs.length === 0) {
            if (fit.sched.moves > c.moves) rs.push('건물 이동을 줄이려고 뺐습니다.');
            else rs.push('이 안의 관점에서 우선순위가 낮아 뺐습니다.');
          }
        }
        reason = rs.join(' ');
      }
      const must = e.target?.priority === 'must';
      const nice = e.target?.priority === 'nice';
      skipped.push({
        activityId: e.a.id,
        label: must ? `필수 ${typeNoun(e.a)} 포기: ${label(e.a)}` : nice ? `선택 ${typeNoun(e.a)} 제외: ${label(e.a)}` : `추천 후보 제외: ${label(e.a)}`,
        isMust: must,
        isNice: nice,
        reason,
      });
    }
    skipped.sort((x, y) => Number(y.isMust) - Number(x.isMust) || Number(y.isNice) - Number(x.isNice));
    const skippedIds = new Set(skipped.map((s) => s.activityId));

    // 같은 날 다른 선택지
    const routeZones = new Set(placed.map((p) => p.zone));
    const extras: ExtraItem[] = [];
    for (const e of evals) {
      // 부스 선택은 부스 발견 단계에서만 한다(다른 목적의 부스를 여기서 다시 보이지 않음).
      if (brief.excludedSessions?.includes(e.a.id) || e.a.type === 'booth' || inSet.has(e.a.id) || skippedIds.has(e.a.id) || !e.elig.eligible) continue;
      const zone = e.a.facts.venue.zone as ZoneId;
      const relation = routeZones.has(zone) ? `같은 홀(${(ZONE_SHORT[zone] ?? zone)})` : `다른 건물(${(ZONE_SHORT[zone] ?? zone)})`;
      const tr = trackOf(e.a);
      const acts2 = [...c.acts, e.a];
      // 시간상 넣을 수 있는지 먼저 본다. 넣을 수 없는 회차에 트랙 구매를 권하지 않는다.
      const fit = fitOf(c, e.a);
      if (fit.kind === 'must') {
        extras.push({ activityId: e.a.id, label: label(e.a), relation, status: 'conflict', note: blockingReason(c, e.a, true) });
        continue;
      }
      if (fit.kind === 'swap') {
        const swapActs = fit.blocker ? [...c.acts.filter((y) => y !== fit.blocker), e.a] : [...c.acts.filter((x) => isMust(x.id)), e.a];
        const needs = tr && !ownsTrack(tr) && !c.trackIds.includes(tr)
          ? (quote(swapActs).mode === 'premium-only'
            ? ' 넣으려면 Premium(보유 Standard면 업그레이드)도 필요합니다.'
            : ` 넣으려면 ${ds.tracks.find((t) => t.id === tr)?.name ?? '상품 확인이 필요한'} 트랙 또는 Premium도 필요합니다.`)
          : '';
        extras.push({ activityId: e.a.id, label: label(e.a), relation, status: 'conflict', note: swapText(fit) + needs });
        continue;
      }
      if (fit.kind === 'lunch') {
        extras.push({ activityId: e.a.id, label: label(e.a), relation, status: 'conflict', note: '넣으면 점심·휴식 여유가 사라집니다.' });
        continue;
      }
      if (c.acts.length >= cfg.maxStops) {
        if (hard && comparePurchases(quote(acts2).options, brief.budgetUsd, policy).state !== 'confirmed') continue;
        extras.push({ activityId: e.a.id, label: label(e.a), relation, status: 'conflict',
          note: `하루 ${cfg.maxStops}곳 상한을 채운 일정이라 다른 활동을 뺄 때만 넣을 수 있습니다.` });
        continue;
      }
      if (tr && !ownsTrack(tr) && !c.trackIds.includes(tr)) {
        if (hard && comparePurchases(quote(acts2).options, brief.budgetUsd, policy).state !== 'confirmed') continue;
        const tn = ds.tracks.find((t) => t.id === tr)?.name ?? '상품 확인이 필요한';
        extras.push({
          activityId: e.a.id,
          label: label(e.a),
          relation,
          status: 'needs-track',
          // 트랙을 더하면 행사 규칙상 Premium으로 바뀌는 경우(예: 서로 다른 트랙 3개)에는 개별 트랙 구매를 안내하지 않는다.
          note: quote(acts2).mode === 'premium-only'
            ? '시간상 넣을 수 있지만 이 활동까지 넣으면 Premium(보유 Standard면 업그레이드)이 필요합니다. 넣으려면 방문 조건 3단계에서 ‘선택’이나 ‘필수’로 선택하십시오.'
            : `시간상 넣을 수 있지만 ${tn} 트랙 또는 Premium이 필요합니다. 넣으려면 방문 조건 3단계에서 ‘선택’이나 ‘필수’로 선택하십시오.`,
        });
        continue;
      }
      const s2 = fit.sched;
      if (hard && comparePurchases(quote(acts2).options, brief.budgetUsd, policy).state !== 'confirmed') continue;
      {
        const access = e.a.facts.access;
        const ticket = access.kind === 'separate-ticket' && !brief.ownedTickets?.includes(e.a.id) ? access.amount : null;
        const moved = c.sched.placed.some((p) => s2.placed.find((q) => q.activity.id === p.activity.id)?.start !== p.start);
        const overTarget = !hard && brief.budgetUsd !== null &&
          comparePurchases(quote(acts2).options, brief.budgetUsd, policy).state === 'over-target';
        const note = [
          `일정에 추가할 여유가 있습니다 · ${relation}.`,
          ticket !== null ? `패스와 별도로 교육 티켓(${usd(ticket)})을 구매해야 합니다.` : '',
          overTarget ? `넣으면 확인된 입장비가 입장 예산(${usd(brief.budgetUsd!)})을 넘습니다.` : '',
          moved ? '넣으면 이 안의 다른 방문 시각이 바뀝니다.' : '',
          '도착 여부는 구간별 이동 근거를 확인해야 합니다.',
        ].filter(Boolean).join(' ');
        extras.push({ activityId: e.a.id, label: label(e.a), relation, status: 'addable', note });
      }
    }

    const isPartial = mustMissed.length > 0;
    const title = perspectives
      .map((p) => {
        if (p !== 'must-alt') return PERSPECTIVE_LABELS[p];
        const m = c.mustIds.find((id) => !primary?.mustIds.includes(id));
        return m ? `‘${label(byId.get(m)!.a)}’ 우선` : '대안';
      })
      .join(' · ');

    const missedLabels = mustMissed.map((id) => `‘${label(byId.get(id)!.a)}’`).join(', ');
    const visit = `${stops.length}곳 방문, 건물 이동 ${c.moves}회, 필요 패스는 ${pass.phrase}입니다.`;
    // 목록 밖 필수 활동은 일정에 넣지 않으므로 ‘모두 담았다’고 쓰지 않는다.
    const pending = pendingMust > 0 ? ` 목록 밖 필수 ${pendingMust}개는 확인 대기입니다.` : '';
    const judgment = isPartial
      ? `부분 충족 대안입니다(포기: ${missedLabels}).${pending} ${visit}`
      : mustTotal > 0
        ? pendingMust > 0 ? `공개 일정의 필수 목표 ${mustTotal}개를 담았습니다.${pending} ${visit}` : `필수 목표 ${mustTotal}개를 모두 담았습니다. ${visit}`
        : pendingMust > 0 ? `공개 일정에는 필수 목표가 없습니다.${pending} ${visit}` : `지정한 필수 목표 없이 관심 주제로 구성했습니다. ${visit}`;

    const routeText = stops.map((s) => {
      const a = byId.get(s.activityId)!.a;
      const move = s.movement ? movementSummary(s.movement) : '출발';
      const kind = s.timeKind === 'official' ? '공식' : '방문 제안';
      return `${s.number}. ${move} · ${kind} ${rangeText(s.start, s.end)} · ${label(a)} · ${venueText(a)}`;
    });

    const unverified: string[] = [];
    if (stops.some((s) => s.movement?.status === 'unknown')) unverified.push('방문 순서는 계획안입니다. 장소 사이의 실제 이동시간과 다음 회차 도착 여부는 미확인입니다.');
    for (const o of pass.options) for (const u of o.spend.unknown) {
      const t = `${u.label}: ${u.reason}`;
      if (!unverified.includes(t)) unverified.push(t);
    }
    if (pass.options.some((o) => o.conditional)) unverified.push('대표단 조건부 금액: 초청 확보와 전용 경로 이용이 실제로 확인돼야 적용됩니다.');
    for (const s of stops) {
      const a = byId.get(s.activityId)!.a;
      if (a.facts.access.kind === 'separate-ticket' && !brief.ownedTickets?.includes(a.id)) unverified.push(label(a) + ' · 별도 티켓 구매 필요');
      if (a.facts.seating === 'first-come') unverified.push(`${label(a)}: 좌석 선착순. 패스가 좌석을 보장하지 않습니다.`);
      if (s.timeKind === 'proposed') unverified.push(`${label(a)}: 방문 시각은 계획용 제안이며 공식 부스 운영시간이 아닙니다.`);
      if (s.meetingNote) unverified.push(`${label(a)}: 미팅 미확정 — 해당 기업에 직접 문의할 수 있습니다.`);
    }

    return {
      id: c.key,
      perspectives,
      title,
      isPartial,
      mustMet: c.mustIds,
      mustMissed,
      mustTotal,
      stops,
      lunch: c.sched.lunch,
      lunchWarning:
        c.sched.lunchRequired && !c.sched.lunch ? `필수 일정만으로도 점심·휴식 여유(${cfg.lunchMin}분)를 남기지 못했습니다.` : null,
      moves: c.moves,
      sameZoneMoves: c.sched.sameZoneMoves,
      pass,
      costs,
      skipped,
      extras,
      judgment,
      routeText,
      unverified,
    };
  };

  const options = picks.map((x) => buildOption(x.c, x.p));

  // 5) 충돌 원인과 완화 조건
  const conflicts: Conflict[] = [];
  let budgetIssue: Recommendation['budgetIssue'];
  // 예산 때문에 뺀 조합이 지금 안보다 필수를 더 담을 수 있었을 때만 예산을 원인으로 설명한다.
  // 금액은 함께 배치할 수 있는 조합 중 최저액이다(동시에 갈 수 없는 필수를 합산하지 않는다).
  if (hard && budgetBlocked && blocked && status !== 'ok' && blocked.mustCount > (primary?.mustIds.length ?? -1)) {
    const budget = brief.budgetUsd!;
    const scope: 'must' | 'selected' = blocked.mustCount > 0 ? 'must' : 'selected';
    const lower = !blocked.unconfirmed ? blocked.overLower : null;
    const text = lower === null
      ? '절대 예산 안에서 구매할 수 있는 조합을 확인하지 못했습니다. 가격 또는 적용 조건을 확인해야 합니다.'
      : lower === budget ? `확인된 금액이 절대 예산과 같고, 미확인 추가 결제(${blocked.openLabels.join(', ') || '추가금'})가 더 필요합니다.`
        : scope === 'must'
          ? `필수 활동에 필요한 추가 입장비는 최소 ${usd(lower)}로, 절대 예산을 ${usd(lower - budget)} 초과합니다.`
          : `선택한 활동을 하나라도 넣으려면 입장비가 최소 ${usd(lower)} 필요해, 절대 예산을 ${usd(lower - budget)} 초과합니다.`;
    budgetIssue = {kind: lower === null ? 'unconfirmed' : 'over-limit', scope, text};
    conflicts.push({text, relax:'활동 선택이나 입장 예산을 변경할 수 있습니다.'});
  }
  if (status !== 'ok' && mustTotal > 0) {
    const availText = rangeText(toMin(brief.availStart), toMin(brief.availEnd));
    for (const m of mustEvals) {
      if (m.elig.eligible) continue;
      const relax: string[] = [];
      const t = m.a.facts.timing;
      for (const code of m.elig.codes) {
        if (code === 'other-day' && t.kind === 'fixed') relax.push(`방문일을 ${DATE_LABELS[t.date]}로 바꾸면 넣을 수 있습니다.`);
        if (code === 'outside-hours' && t.kind === 'fixed')
          relax.push(`방문 가능 시간에 ${rangeText(toMin(t.start), toMin(t.end))} 구간을 포함하면 배치할 수 있습니다(현재 ${availText}).`);
        if (code === 'conditional-access') relax.push(m.a.facts.access.kind === 'conditional' && m.a.facts.access.confirmed
          ? '확보했다고 입력한 자격 외에 남은 조건은 위 사유에 적었습니다. 해당 조건은 주최 측 안내에서 확인할 수 있습니다.'
          : '회차 원문에서 참가 자격과 신청 절차를 확인하십시오.');
        if (code === 'invite-only') relax.push('초청을 받은 경우 주최 측 안내를 확인하십시오. 이 도구는 초청 전용 행사를 확정 일정에 넣지 않습니다. 필수에서 빼면 나머지 루트를 계산합니다.');
        if (code === 'undisclosed-venue' && !m.elig.codes.includes('invite-only')) relax.push('장소가 공개되면 데이터를 확인한 뒤 다시 계산할 수 있습니다.');
        if (code === 'booth-no-slot')
          relax.push(`가용 시간을 부스 방문 제안 범위(${cfg.boothWindow.start}–${cfg.boothWindow.end}) 안에서 ${cfg.boothVisitMin}분 이상 확보하십시오(현재 ${availText}).`);
      }
      conflicts.push({ text: `‘${label(m.a)}’(필수): ${m.elig.reasons.join(' ')}`, relax: relax.join(' ') });
    }
    const eligibleMusts = mustEvals.filter((m) => m.elig.eligible);
    let pairFound = false;
    for (let i = 0; i < eligibleMusts.length; i++) {
      for (let j = i + 1; j < eligibleMusts.length; j++) {
        const x = eligibleMusts[i]!.a;
        const y = eligibleMusts[j]!.a;
        if (schedOf([x, y])) continue;
        pairFound = true;
        const tx = x.facts.timing;
        const ty = y.facts.timing;
        const when = (a: Activity, t: Activity['facts']['timing']) =>
          t.kind === 'fixed' ? `‘${label(a)}’(${rangeText(toMin(t.start), toMin(t.end))})` : `‘${label(a)}’`;
        let reason = '부스 방문 시간과 앞뒤 이동 여유를 함께 확보하기 어렵습니다.';
        if (tx.kind === 'fixed' && ty.kind === 'fixed') {
          const [before, after, earlier, later] = tx.start <= ty.start ? [x,y,tx,ty] as const : [y,x,ty,tx] as const;
          const move = transfer({activity:before, zone:before.facts.venue.zone!, start:toMin(earlier.start), end:toMin(earlier.end), fixed:true},
            after,toMin(later.start),cfg,brief.date,movement);
          reason = movementSummary(move);
        }
        conflicts.push({
          text: `두 일정은 한 사람이 모두 참석하기 어렵습니다. ${when(x, tx)} / ${when(y, ty)}. ${reason}`,
          relax: '둘 중 하나를 ‘선택’으로 낮추거나, 같은 회사의 다른 담당자 방문 조건을 따로 작성할 수 있습니다.',
        });
      }
    }
    if (eligibleMusts.length > cfg.maxStops) {
      conflicts.push({
        text: `필수 목표 ${eligibleMusts.length}개는 하루 방문 상한 ${cfg.maxStops}곳을 넘어 한 날에 모두 넣을 수 없습니다.`,
        relax: `필수 목표를 ${cfg.maxStops}개 이하로 줄이거나, 다른 방문일의 조건을 따로 작성할 수 있습니다.`,
      });
    } else if (!pairFound && !budgetBlocked && eligibleMusts.length > 1 && primary && primary.mustIds.length < eligibleMusts.length) {
      conflicts.push({
        text: `필수 목표 ${eligibleMusts.length}개를 계획용 여유를 지키며 한 날에 모두 넣을 수 없습니다.`,
        relax: '가용 시간을 늘리거나 필수 목표 수를 줄일 수 있습니다.',
      });
    }
  }

  // 6) 확인 필요·미팅
  const needsCheck: NeedsCheckItem[] = [];
  const kindText: Record<string, string> = { booth: '부스', session: '발표', meeting: '미팅 희망' };
  for (const u of brief.unlisted) {
    needsCheck.push({
      label: `${u.name} (${kindText[u.kind]}, ${u.priority === 'must' ? '필수' : '선택'})`,
      text: '검토한 자료에 없음. CES에 참가하지 않는다는 뜻이 아니며, CES 공식 일정·전시사 목록에서 확인이 필요합니다.',
    });
  }
  if (brief.interestOther) {
    needsCheck.push({
      label: `관심 분야 ‘${brief.interestOther}’`,
      text: '검토한 자료에 근거가 없어 추천에 쓰지 않았습니다. CES에 해당 분야가 없다는 뜻은 아닙니다.',
    });
  }
  for (const e of evals) {
    if (e.a.facts.access.kind === 'invite-only' && e.a.facts.timing.kind === 'fixed' && e.a.facts.timing.date === brief.date) {
      needsCheck.push({ label: label(e.a), text: e.elig.reasons.join(' ') });
    }
  }

  const meetings: MeetingRequest[] = [];
  for (const [cid, pr] of meetingCompanies) {
    const comp = ds.companies.find((x) => x.id === cid);
    if (!comp) continue;
    // 담당자 접점은 부스가 우선이고, 부스가 없으면 같은 기업의 다른 활동을 가리킨다.
    const related = options[0]?.stops.filter((s) => byId.get(s.activityId)!.a.facts.companyIds.includes(cid)) ?? [];
    const stop = related.find((s) => byId.get(s.activityId)!.a.type === 'booth') ?? related[0] ?? null;
    meetings.push({
      companyId: cid,
      companyName: comp.name,
      priority: pr,
      text: `일정에 넣지 않았습니다. 미팅 희망을 기록했습니다. 해당 기업에 직접 문의할 수 있습니다. ${comp.meetingFact}`,
      inRouteStopNumber: stop ? stop.number : null,
    });
  }

  const assumptions = [
    `같은 홀 ${cfg.bufferSameZoneMin}분, 다른 홀·장소 ${cfg.bufferCrossZoneMin}분은 계획용 최소 여유이며 실제 이동 시간이 아닙니다.`,
    `부스 방문 시각은 ${cfg.boothWindow.start}–${cfg.boothWindow.end} 안에서 ${cfg.boothVisitMin}분씩 제안한 값이며 공식 운영시간이 아닙니다.`,
    `방문 시간이 ${cfg.lunchRequiredWhenSpanMin / 60}시간 이상이고 일정 사이에 여유가 있으면 ${cfg.lunchWindow.start}–${cfg.lunchWindow.end} 사이에 점심·휴식 ${cfg.lunchMin}분을 배정합니다.`,
    `시각은 현지 PST 기준입니다. ${ds.label}(확인일 ${ds.verifiedAt || DATA_VERIFIED_AT})이며 전체 일정이나 실시간 정보가 아닙니다.`,
  ];

  const { headline, points } = buildHeadline(brief, ds, status, options, mustEvals, conflicts, evals, cfg);
  const reason = points.map((p) => p.text).join(' ');

  return { status, searchLimited, headline, reason, reasonPoints: points, ...(pendingMust ? { pendingMustCount: pendingMust } : {}), ...(budgetIssue ? {budgetIssue} : {}), options, conflicts, exclusions: buildExclusions(evals), needsCheck, meetings, assumptions };
}

function buildExclusions(evals: Evaluated[]): Recommendation['exclusions'] {
  return evals
    .filter((e) => !e.elig.eligible)
    .filter((e) => {
      // 다른 날의 비지정 활동과 담지 않은 부스는 소음이므로 뺀다.
      if (e.a.type === 'booth' && e.target === null) return false;
      const otherDay = e.elig.codes.includes('other-day');
      return !otherDay || e.target !== null;
    })
    .map((e) => ({
      activityId: e.a.id,
      codes: e.elig.codes,
      reasons: e.elig.reasons,
      isTarget: e.target !== null,
      priority: e.target?.priority ?? null,
    }));
}

function routePhrase(o: RouteOption, ds: Dataset): string {
  const zones: ZoneId[] = [];
  for (const s of o.stops) {
    const z = ds.activities.find((a) => a.id === s.activityId)?.facts.venue.zone;
    if (z && !zones.includes(z)) zones.push(z);
  }
  if (zones.length <= 1) return `${zones[0] ? (ZONE_SHORT[zones[0]] ?? zones[0]) : ''} 안에서 끝나는 루트`.trim();
  return `${zones.map((z) => ZONE_SHORT[z] ?? z).join('–')} 연결 루트(건물 이동 ${o.moves}회)`;
}

function goalLabel(a: Activity, ds: Dataset): string {
  if (a.type === 'booth') return `${activityLabel(a, ds)} 방문`;
  const t = a.facts.timing;
  if (a.facts.program && !a.facts.venue.room && !a.facts.venue.stage) return a.facts.title;
  const short = a.facts.title.split(':')[0]!.trim();
  const where = a.facts.venue.room ?? a.facts.venue.stage ?? '장소 미공개';
  return t.kind === 'fixed' ? `${short} 발표(${where}, ${t.start})` : `${short} 발표`;
}

function budgetSummary(pass: PassAnalysis, budget: number | null): string {
  if (budget === null) return '';
  const items = pass.options.map((o) => {
    const b = o.budget;
    const s =
      b.status === 'within'
        ? '예산 안'
        : b.status === 'over'
          ? (b.diff === null ? '초과액 미확인' : `확인된 금액만으로 ${usd(b.diff)} 초과`)
          : b.status === 'undetermined'
            ? '추가금 미확인으로 판단 보류'
            : '';
    return `${o.label}: ${s}`;
  });
  return `입장 예산 ${usd(budget)} 기준 — ${items.join('; ')}.`;
}

function buildHeadline(
  brief: Brief,
  ds: Dataset,
  status: Recommendation['status'],
  options: RouteOption[],
  mustEvals: Evaluated[],
  conflicts: Conflict[],
  evals: Evaluated[],
  cfg: PlanConfig,
): { headline: string; points: ReasonPoint[] } {
  const one = (headline: string, text: string) => ({ headline, points: text ? [{ kind: 'status' as const, text }] : [] });
  const role = ROLE_LABELS[brief.role];
  const subject = brief.companyName ? `${brief.companyName} ${role} 담당` : `${role} 담당`;

  if (status === 'empty') {
    if (conflicts.length > 0) {
      return one(mustEvals.length > 0 ? '필수 목표를 넣을 수 있는 루트가 없습니다.' : '입력한 조건 안에 넣을 수 있는 활동이 없습니다.',
        `${conflicts[0]!.text} ${conflicts[0]!.relax}`.trim());
    }
    if (brief.interests.length === 0 && brief.targets.length === 0) {
      if (brief.interestOther) {
        return one(
          `‘${brief.interestOther}’ 분야는 검토한 자료에 없습니다.`,
          '현재 자료는 모빌리티·차량 소프트웨어·피지컬 AI 분야를 중심으로 제공합니다. 관심 기술과 방문할 기업을 추가로 지정할 수 있습니다.',
        );
      }
      return one('추천할 활동을 고를 근거가 아직 없습니다.', '관심 기술이나 희망 부스·발표를 하나 이상 고르면 루트를 비교합니다.');
    }
    const sameDay = evals.filter((e) => !e.elig.codes.includes('other-day'));
    const timeBlocked = sameDay.some((e) => e.elig.codes.includes('outside-hours') || e.elig.codes.includes('booth-no-slot'));
    return one(
      '입력한 조건 안에 넣을 수 있는 활동이 없습니다.',
      timeBlocked
        ? `가용 시간(${brief.availStart}–${brief.availEnd})이 짧아 세션 공식 시각이나 부스 방문 ${cfg.boothVisitMin}분이 들어가지 않습니다. 방문 가능 시간이나 방문일을 수정할 수 있습니다.`
        : '관심 주제와 겹치는 활동이 선택한 날짜의 자료에 없습니다. 방문일이나 관심 주제를 수정할 수 있습니다.',
    );
  }

  const o = options[0]!;
  if (status === 'conflict') {
    const c = conflicts[0];
    return one('필수 목표를 모두 담는 루트가 없습니다.', `${c ? `${c.text} ${c.relax}` : ''} 아래 대안을 비교할 수 있습니다.`.trim());
  }

  const goal =
    mustEvals.length > 0
      ? `${subject}의 ${mustEvals
          .slice(0, 2)
          .map((e) => `‘${goalLabel(e.a, ds)}’`)
          .join(', ')}${mustEvals.length > 2 ? ` 외 ${mustEvals.length - 2}개` : ''} 필수 목표`
      : `${subject}의 ${OUTCOME_LABELS[brief.outcome]}${
          brief.interests.length ? `(${brief.interests.slice(0, 2).map((t) => TOPIC_LABELS[t]).join(', ')})` : ''
        } 목표`;
  const headline = o.pass.pendingTrackIds?.length
    ? '개별 구매 상품과 추가금을 확인한 뒤 패스를 선택하십시오. 해당 회차는 Premium에 포함됩니다.'
    : `${goal}에는 ${o.pass.phrase}로 ${routePhrase(o, ds)}를 권합니다.`;

  const parts: ReasonPoint[] = [];
  const add = (kind: ReasonPoint['kind'], text: string) => parts.push({ kind, text });
  const p = o.pass;
  const stopActs = o.stops.map((s) => ds.activities.find((a) => a.id === s.activityId)!);
  if(p.pendingTrackIds?.length){
    add('access','개별 구매 상품과 보유권 적용 여부를 확인해야 합니다. 해당 회차는 Premium에 포함됩니다.');
  } else if (p.options.some((opt) => opt.tickets?.length)) {
    add('access', '별도 구매가 필요한 교육입니다. 입장비에는 선택한 과정의 티켓 가격을 포함했습니다.');
    // 교육과 유료 트랙을 함께 담으면 트랙 설명과 미확인 추가금도 함께 보인다.
    if (p.mode === 'standard-or-premium') {
      add('access', `${p.trackNames.join(' + ')} 트랙 회차에는 해당 트랙 또는 Premium이 필요합니다.`);
      add('price', '트랙 추가금은 공개 단가를 확인하지 못해 총액과 최저가를 단정하지 않습니다.');
    } else if (p.mode === 'premium-only') add('access', `서로 다른 유료 트랙 ${p.trackIds.length}개가 필요해 Premium으로 계산합니다.`);
  } else if (p.mode === 'standard-only') {
    add(
      'access',
      mustEvals.length > 0
        ? '필수 목표가 Standard로 입장할 수 있는 활동이라 유료 트랙이 필요 없습니다.'
        : '루트의 활동이 모두 Standard로 입장할 수 있어 유료 트랙이 필요 없습니다.',
    );
  } else if (p.mode === 'held-covers') {
    add('access', p.alreadyPurchased?.length ? '이미 구매한 패스와 개별 상품으로 입장할 수 있습니다.' :
      '보유한 패스로 루트의 모든 활동에 입장할 수 있어 추가 입장비가 없습니다.');
  } else if (p.mode === 'standard-or-premium') {
    // 이미 산 트랙의 회차와 새로 사야 하는 트랙의 회차를 나눠 설명한다.
    const needed = new Set(p.trackIds);
    const trackActs = stopActs.filter((a) => a.facts.access.kind === 'track' && needed.has(a.facts.access.trackId));
    const ownedActs = stopActs.filter((a) => a.facts.access.kind === 'track' && !needed.has(a.facts.access.trackId));
    const notes = trackActs.map((a) => `‘${goalLabel(a, ds)}’${a.facts.companyNote ? `(${a.facts.companyNote})` : ''}`).join(', ');
    add('access', `${notes}에는 ${p.trackNames.join(' + ')} 트랙 또는 Premium이 필요합니다.`);
    if (ownedActs.length) add('access', `${ownedActs.map((a) => `‘${goalLabel(a, ds)}’`).join(', ')} 회차는 이미 구매한 트랙으로 추가 결제 없이 입장할 수 있습니다.`);
    if (trackActs.some((a) => a.facts.seating === 'first-come')) add('seat', '좌석은 선착순이라 패스가 좌석을 보장하지 않습니다.');
    add('price', '트랙 추가금은 공개 단가를 확인하지 못해 총액과 최저가를 단정하지 않습니다.');
    const prem = p.options.find((x) => x.id === 'premium');
    if (p.breakEvenAddonUsd !== null && prem) {
      add('breakeven', `추가금이 ${usd(p.breakEvenAddonUsd)} 이상이면 Premium(${usd(prem.spend.known)}) 쪽 입장비가 같거나 낮습니다.`);
    }
  } else if (p.mode === 'premium-only') {
    const owned = brief.heldPass === 'standard' ? p.trackIds.filter((id) => brief.ownedTracks?.includes(id)) : [];
    const trackName = (id: string) => ds.tracks.find((t) => t.id === id)?.name ?? id;
    add('access', owned.length
      ? `이미 구매한 유료 트랙 ${owned.length}개(${owned.map(trackName).join(', ')})에 이 일정의 ${p.trackIds.filter((id) => !owned.includes(id)).map(trackName).join(', ')} 트랙을 더하면 ${p.trackIds.length}개가 되어 Premium 업그레이드로 계산합니다.`
      : `서로 다른 유료 트랙 ${p.trackIds.length}개(${p.trackNames.join(', ')})가 필요해 Premium으로 계산합니다.`);
  }
  if (o.stops.some((s) => s.meetingNote)) add('meeting', '담당자 미팅은 확정되지 않았으며 해당 기업에 직접 문의할 수 있습니다.');
  const bs = budgetSummary(p, brief.budgetUsd);
  if (bs) add('budget', bs);
  return { headline, points: parts };
}

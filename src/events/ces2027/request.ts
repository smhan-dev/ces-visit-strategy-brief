import type { CourseKind } from './courseCandidates.js';
import { acceptedJobs } from '../../api/contracts.js';
import { EVENT, registrationToday } from '../../config.js';
import { isIsoDate, isValidHHMM, toMin } from '../../engine/time.js';
import { mergeTargets } from '../../engine/scoring.js';
import type { Brief, DateId, Target } from '../../engine/types.js';
import { profileVocabulary } from '../../headless/profile.js';
import { opportunities, type Business, type Intent } from './intent.js';
import { CES_DATASET, previousSummit, receiptTrackId } from './program.js';
import { CES_COMPANY_CATALOG } from './companyCatalog.js';
import { visitChoices } from './visits.js';
import { programRows } from './programFacts.js';
import { passFacts } from './passFacts.js';
import { surveyEdges } from './movementFacts.js';
import { visitFacts, shuttle } from './visitFacts.js';
import type { VisitDay } from './trip.js';

// Synchronous content marker for browser and server snapshots, not an authentication token.
// Compute once per loaded edition so even same-day corrections invalidate stale choices.
export function snapshotId(facts: unknown): string {
  const text = JSON.stringify(facts);
  let a = 2166136261,
    b = 5381;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619);
    b = Math.imul(b, 33) ^ code;
  }
  return [a, b].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
}

export const cesVersion = {
  editionId: 'ces-2027',
  ledger: '57b5f4301f7e321b32dc65b189ece13be97d6dd2',
  vocabulary: profileVocabulary.version,
  rules: '2026-12-22.1',
  snapshot: snapshotId([
    CES_COMPANY_CATALOG,
    CES_DATASET,
    programRows,
    passFacts,
    visitFacts,
    surveyEdges,
    shuttle,
  ]),
  timezone: 'America/Los_Angeles',
  currency: 'USD',
} as const;
export interface CesRequest {
  blockedTimes?: import('../../api/contracts.js').BlockedTime[];
  visitContext?: import('../../api/contracts.js').VisitContext;
  requestId: string;
  version?: { [K in Exclude<keyof typeof cesVersion, 'snapshot'>]: string } & { snapshot?: string };
  business?: Business;
  primary: Intent;
  additional?: Intent[];
  registrationDate?: string;
  visitDays?: { date: DateId; availStart?: string; availEnd?: string }[];
  desiredDays?: number;
  heldPass: Brief['heldPass'] | 'unknown';
  delegation?: Brief['delegation'];
  budgetUsd?: number | null;
  budgetPreference?: 'undecided' | 'basic' | 'flexible';
  budgetPolicy?: Brief['budgetPolicy'];
  ownedTracks?: string[];
  ownedTickets?: string[];
  externalWindows?: { activityId: string; start: string; end: string }[];
  confirmedAccess?: string[];
  deniedAccess?: string[];
  excludedCompanies?: string[];
  excludedActivities?: string[];
  targets?: Target[];
  mode?: 'auto' | 'manual';
  course?: CourseKind;
  role?: Brief['role'];
  density?: 'highlights' | 'variety';
  preference?: 'booth' | 'session' | 'balanced';
}

const activities = new Map(CES_DATASET.activities.map((a) => [a.id, a]));
const aliases = new Map(
  CES_DATASET.activities.flatMap((a) => (a.facts.program ? [[a.facts.program.id, a.id] as const] : [])),
);
const companyChoices = new Map(
  CES_COMPANY_CATALOG.registrations.flatMap((c) => visitChoices(c.id).map((v) => [v.id, v] as const)),
);
const canonical = (id: string) => aliases.get(id) ?? id;
function windowFor(date: DateId, availStart = '00:00', availEnd = '23:59'): VisitDay {
  if (
    !EVENT.supportedDates.includes(date) ||
    !isValidHHMM(availStart) ||
    !isValidHHMM(availEnd) ||
    availStart >= availEnd
  )
    throw new RangeError('visitDays · 방문일과 가능 시간을 확인하십시오. ' + date);
  return { date, availStart, availEnd };
}

function unavailableTimes(times: CesRequest['blockedTimes'], days: VisitDay[] | undefined) {
  const result = new Map<string, { start: number; end: number }[]>();
  if (times === undefined) return result;
  if (!Array.isArray(times) || times.length > 12)
    throw new RangeError('blockedTimes · 개인 일정은 최대 12개까지 입력할 수 있습니다.');
  const byDate = new Map((days ?? []).map(day => [day.date as string, day]));
  for (const time of times) {
    const day = time && byDate.get(time.date);
    if (!day || typeof time.start !== 'string' || typeof time.end !== 'string' ||
        !isValidHHMM(time.start) || !isValidHHMM(time.end) || time.start >= time.end ||
        time.start < day.availStart || time.end > day.availEnd)
      throw new RangeError('blockedTimes · 개인 일정은 확정 방문일의 방문 가능 시간 안에서 입력하십시오.');
    const list = result.get(day.date) ?? [];
    list.push({ start: toMin(time.start), end: toMin(time.end) });
    result.set(day.date, list);
  }
  for (const list of result.values()) list.sort((a, b) => a.start - b.start);
  return result;
}

function validateVisitContext(context: CesRequest['visitContext']) {
  if (context === undefined) return;
  if (!context || typeof context !== 'object' || Array.isArray(context) ||
      !Number.isInteger(context.partySize) || context.partySize < 1 || context.partySize > 100 ||
      !Array.isArray(context.attendeeRoles) ||
      context.attendeeRoles.some(role => !acceptedJobs.includes(role)) ||
      new Set(context.attendeeRoles).size !== context.attendeeRoles.length ||
      !['yes', 'no', 'unknown'].includes(context.firstVisit))
    throw new RangeError('visitContext · 방문 인원, 참가자 역할, 첫 방문 여부를 확인하십시오.');
  const amount = context.totalBudgetUsd;
  if (amount !== undefined && (!Number.isFinite(amount) || amount < 0 || amount > 100_000_000))
    throw new RangeError('visitContext.totalBudgetUsd · 출장 전체 예산은 0~1억 달러로 입력하십시오.');
  for (const [field, limit] of [['lodging', 120], ['support', 300], ['note', 600]] as const) {
    const value = context[field];
    if (value !== undefined && (typeof value !== 'string' || value.length > limit))
      throw new RangeError('visitContext.' + field + ' · 최대 ' + limit + '자까지 입력할 수 있습니다.');
  }
}

export function normalizeRequest(q: CesRequest) {
  if (!q || typeof q.requestId !== 'string' || !q.requestId.trim())
    throw new RangeError('requestId · 의뢰 번호가 필요합니다.');
  if (
    q.visitDays !== undefined &&
    (!Array.isArray(q.visitDays) || q.visitDays.some((d) => !d || typeof d.date !== 'string'))
  )
    throw new RangeError('visitDays · 방문일 목록을 확인하십시오.');
  if (
    q.targets !== undefined &&
    (!Array.isArray(q.targets) ||
      q.targets.some(
        (t) =>
          !t ||
          typeof t.refId !== 'string' ||
          !t.refId.trim() ||
          !['meeting', 'session', 'booth'].includes(t.kind),
      ))
  )
    throw new RangeError('targets · 방문 활동을 확인하십시오.');
  if (q.additional !== undefined && !Array.isArray(q.additional))
    throw new RangeError('additional · 추가 목적을 확인하십시오.');
  for (const field of [
    'ownedTracks',
    'ownedTickets',
    'confirmedAccess',
    'deniedAccess',
    'excludedCompanies',
    'excludedActivities',
  ] as const) {
    const values = q[field];
    if (
      values !== undefined &&
      (!Array.isArray(values) || values.some((id) => typeof id !== 'string' || !id.trim()))
    )
      throw new RangeError(field + ' · 선택한 항목을 확인하십시오.');
  }
  if (q.role !== undefined && !['tech', 'bizdev', 'exec', 'unspecified'].includes(q.role))
    throw new RangeError('role · 담당 업무를 확인하십시오.');
  if (q.preference !== undefined && !['balanced', 'booth', 'session'].includes(q.preference))
    throw new RangeError('preference · 활동 선호를 확인하십시오.');
  if (q.density !== undefined && !['variety', 'highlights'].includes(q.density))
    throw new RangeError('density · 일정 선호를 확인하십시오.');
  if (!q.primary?.goal) throw new RangeError('primary · 주목적을 선택하십시오.');
  if (q.course !== undefined && (q.mode === 'manual' || !['business', 'industry', 'overview'].includes(q.course)))
    throw new RangeError('course · 자동 관람 코스와 직접 지정 방식을 확인하십시오.');
  if (q.mode && !['manual', 'auto'].includes(q.mode))
    throw new RangeError('mode · 추천 방식을 확인하십시오.');
  if (
    q.version &&
    (Object.keys(cesVersion) as (keyof typeof cesVersion)[]).some(
      (key) => q.version![key] !== cesVersion[key],
    )
  )
    throw new RangeError(
      'version · 행사 자료가 변경되었습니다. 기존 저장안을 유지하고 새 조건으로 다시 선택하십시오.',
    );
  if (!['unknown', 'none', 'standard', 'premium'].includes(q.heldPass))
    throw new RangeError('heldPass · 보유 여부를 확인하십시오.');
  if (
    q.budgetUsd != null &&
    (!Number.isFinite(q.budgetUsd) ||
      q.budgetUsd < 0 ||
      q.budgetUsd > 1000000 ||
      Math.abs(q.budgetUsd * 100 - Math.round(q.budgetUsd * 100)) > 1e-7)
  )
    throw new RangeError('budgetUsd · 1인 금액을 센트 단위로 확인하십시오.');
  if (q.budgetPolicy === 'limit' && q.budgetUsd == null)
    throw new RangeError('budgetUsd · 절대 상한 금액을 입력하십시오.');
  if (q.budgetPreference !== undefined && !['undecided', 'basic', 'flexible'].includes(q.budgetPreference))
    throw new RangeError('budgetPreference · 지출 선호를 확인하십시오.');
  if (q.budgetPolicy && !['limit', 'target'].includes(q.budgetPolicy))
    throw new RangeError('budgetPolicy · 상한 여부를 확인하십시오.');
  if (q.delegation && !['none', 'reviewing', 'secured'].includes(q.delegation))
    throw new RangeError('delegation · 대표단 자격을 확인하십시오.');
  const registrationDate = q.registrationDate ?? registrationToday();
  if (!isIsoDate(registrationDate) || registrationDate > EVENT.supportedDates.at(-1)!)
    throw new RangeError('registrationDate · 구매 가능 기간을 확인하십시오.');
  // Compare with the effective sale window of the published snapshot.
  if (
    (q.heldPass === 'none' || q.heldPass === 'unknown') &&
    passFacts.tiers.some((t) => t.until < passFacts.checked && registrationDate <= t.until)
  )
    throw new RangeError('registrationDate · 종료된 등록 요금입니다. 구매 예정일을 다시 선택하십시오.');
  const dates = EVENT.supportedDates.filter((date) => date >= registrationDate);
  const fixed = q.visitDays
    ?.map((d) => windowFor(d.date, d.availStart, d.availEnd))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (
    fixed &&
    (!fixed.length ||
      new Set(fixed.map((d) => d.date)).size !== fixed.length ||
      fixed.some((d) => !dates.includes(d.date)))
  )
    throw new RangeError('visitDays · 중복 또는 구매일 이전의 방문일을 확인하십시오.');
  const count = fixed?.length ?? q.desiredDays ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > dates.length)
    throw new RangeError('desiredDays · 방문 일수를 확인하십시오.');
  const personalSchedule = unavailableTimes(q.blockedTimes, fixed);
  validateVisitContext(q.visitContext);
  const companyId = (id: string) =>
    id.startsWith(cesVersion.editionId + '/') ? id.slice(cesVersion.editionId.length + 1) : id;
  const excluded = [...new Set((q.excludedCompanies ?? []).map(companyId))];
  if (excluded.some((id) => !CES_COMPANY_CATALOG.registrations.some((c) => c.id === id)))
    throw new RangeError('excludedCompanies · 제외 기업의 등록 번호를 확인하십시오.');
  const blocked = (q.excludedActivities ?? []).map(canonical);
  const denied = (q.deniedAccess ?? []).map(canonical);
  const approved = (q.confirmedAccess ?? []).map(canonical);
  if (approved.some((id) => denied.includes(id)))
    throw new RangeError('confirmedAccess · 승인과 거절이 상충합니다.');
  if ([...approved, ...denied, ...blocked].some((id) => !activities.has(id)))
    throw new RangeError('activities · 현재 회차의 활동을 다시 확인하십시오.');
  const pending: { id: string; reason: string; required: boolean }[] = [];
  const review: string[] = [];
  const ownedTracks = [...new Set((q.ownedTracks ?? []).map(receiptTrackId))].filter((id) => {
    if (CES_DATASET.tracks.some((t) => t.id === id)) return true;
    // The previous product has no verified successor. Keep its warning off unrelated visits.
    if (id === previousSummit) {
      pending.push({
        id: 'track/legacy-smart-home',
        reason: '기존 CONNECTIONS Summit 보유권이 Smart Home 발표에 적용되는지 주최 측에 확인하십시오. 입장료 계산에서는 제외했습니다.',
        required: false,
      });
      return false;
    }
    if (
      CES_DATASET.activities.some(
        (a) =>
          a.facts.access.kind === 'track' &&
          a.facts.access.productUnverified &&
          a.facts.program?.track === id,
      )
    ) {
      review.push('저장한 트랙의 판매 상품과 보유권 적용 범위를 다시 확인해야 합니다.');
      return false;
    }
    throw new RangeError('ownedTracks · Standard 보유권과 트랙을 확인하십시오.');
  });
  if (new Set(ownedTracks).size >= 3)
    throw new RangeError('ownedTracks · 유료 트랙 3개 이상은 Premium 전환 여부를 확인하십시오.');
  if (q.ownedTracks?.length && q.heldPass !== 'standard')
    throw new RangeError('ownedTracks · Standard 보유권과 트랙을 확인하십시오.');
  const tickets = (q.ownedTickets ?? []).map(canonical);
  if (
    tickets.some((id) => {
      const facts = activities.get(id)?.facts;
      return facts?.access.kind !== 'separate-ticket' && facts?.program?.externalFee == null;
    })
  )
    throw new RangeError('ownedTickets · 구매한 회차를 확인하십시오.');
  const selectedCompanies = new Map<string, Set<string>>();
  const targets = mergeTargets(
    (q.targets ?? []).flatMap((t) => {
      if (!q.version && (t.refId.startsWith('ces27-exhibit-') || t.refId.startsWith('booth-')))
        throw new RangeError(
          'version · 장소 번호로 저장한 부스는 원장 버전 또는 기업별 방문 ID가 필요합니다.',
        );
      const choice = companyChoices.get(t.refId);
      const id = choice?.activityId ?? canonical(t.refId);
      const a = activities.get(id);
      const owner = choice?.companyId ?? (t.kind === 'meeting' ? companyId(t.refId) : undefined);
      if (!['nice', 'must'].includes(t.priority)) throw new RangeError('targets · 우선순위를 확인하십시오.');
      const required = t.priority === 'must' && !(t.kind === 'meeting' && q.primary.goal === 'trends');
      if (required && (blocked.includes(id) || denied.includes(id) || (owner && excluded.includes(owner))))
        throw new RangeError('targets · 필수 방문과 제외 또는 거절이 상충합니다. ' + id);
      if (owner && excluded.includes(owner)) return [];
      if (a?.type === 'booth' && !choice) {
        const occupants = [...companyChoices.values()].filter((v) => v.activityId === id);
        const eligible = occupants.filter((v) => !excluded.includes(v.companyId));
        if (occupants.length && !eligible.length) {
          if (required) throw new RangeError('targets · 제외 기업과 필수 부스가 상충합니다.');
          return [];
        }
        if (eligible.length) selectedCompanies.set(id, new Set(eligible.map((v) => v.companyId)));
      }
      if (t.kind === 'meeting' || !a) {
        pending.push({
          id: t.refId,
          required,
          reason:
            t.kind === 'meeting'
              ? '상대 수락과 일시·장소를 확인해야 합니다.'
              : (choice?.note ?? '현재 명부의 방문 위치와 회차를 다시 선택하십시오.'),
        });
        return [];
      }
      if ((a.type === 'booth' ? 'booth' : 'session') !== t.kind)
        throw new RangeError('targets · 활동 종류를 확인하십시오.');
      if (choice) {
        const companies = selectedCompanies.get(id) ?? new Set<string>();
        companies.add(choice.companyId);
        selectedCompanies.set(id, companies);
      }
      return [{ ...t, refId: id }];
    }),
  ).sort((a, b) => a.refId.localeCompare(b.refId));
  const externalWindows = new Map<string, { start: string; end: string }>();
  if (q.externalWindows !== undefined && !Array.isArray(q.externalWindows))
    throw new RangeError('externalWindows · 외부 행사 시간 목록을 확인하십시오.');
  for (const window of q.externalWindows ?? []) {
    const id = canonical(window?.activityId);
    const facts = activities.get(id)?.facts;
    const timing = facts?.timing;
    if (
      !window ||
      facts?.program?.externalFee == null ||
      timing?.kind !== 'fixed' ||
      !targets.some((t) => t.refId === id) ||
      !approved.includes(id) ||
      !tickets.includes(id) ||
      externalWindows.has(id) ||
      !isValidHHMM(window.start) ||
      !isValidHHMM(window.end) ||
      window.start >= window.end ||
      window.start < timing.start ||
      window.end > timing.end
    )
      throw new RangeError('externalWindows · 외부 행사 시간과 승인·구매 여부를 확인하십시오.');
    externalWindows.set(id, { start: window.start, end: window.end });
  }
  const goals = opportunities(
    q.primary,
    q.additional ?? [],
    q.business,
    excluded,
    targets.map((t) => t.refId),
  );
  // A stop is shared, but the selected occupants determine which goals it can satisfy.
  // A physical booth target already expanded to all non-excluded occupants above.
  if (q.mode === 'manual') {
    for (const goal of goals) {
      if (goal.goal === 'activities') continue;
      goal.activityIds = goal.activityIds.filter(id => {
        const occupants = selectedCompanies.get(id);
        return !occupants || goal.companyIds.some(company => occupants.has(company));
      });
    }
  }
  const ranks = new Map<string, number>();
  const reasons = new Map<string, string[]>();
  for (const g of goals)
    for (const id of g.activityIds) {
      if (q.mode !== 'manual') ranks.set(id, Math.min(g.rank, ranks.get(id) ?? Infinity));
      const why = reasons.get(id) ?? [];
      why.push(g.note);
      reasons.set(id, why);
    }
  // Automatic suggestions cannot authorize a separate training purchase.
  const optionalTickets = new Set<string>();
  for (const id of ranks.keys()) {
    if (
      activities.get(id)?.facts.access.kind === 'separate-ticket' &&
      !tickets.includes(id) &&
      !targets.some((t) => t.refId === id)
    ) {
      optionalTickets.add(id);
      ranks.delete(id);
    }
  }
  if (!fixed) review.push('방문 날짜를 선택해야 합니다.');
  if (q.heldPass === 'unknown') review.push('미구매를 가정했습니다. 보유권을 확인해야 합니다.');
  const brief = (day: VisitDay): Brief => ({
    ...day,
    ...(personalSchedule.has(day.date) ? { blockedTimes: personalSchedule.get(day.date) } : {}),
    registrationDate,
    companyName: '',
    industry: '',
    industryOther: '',
    productCategory: 'other',
    productName: '',
    counterpart: 'other',
    nextStep: 'other',
    role: q.role ?? 'unspecified',
    outcome: 'unspecified',
    interests: [],
    interestOther: '',
    interestCompanies: [],
    unlisted: [],
    heldPass: q.heldPass === 'unknown' ? 'none' : q.heldPass,
    delegation: q.delegation ?? 'none',
    ownedTracks,
    ownedTickets: tickets,
    confirmedAccess: approved,
    deniedAccess: denied,
    excludedBooths: blocked,
    excludedSessions: blocked,
    targets,
    budgetUsd: q.budgetUsd ?? null,
    budgetPolicy: q.budgetPolicy ?? 'target',
    transportUsd: null,
    mealsUsd: null,
    useExhibitHours: true,
  });
  return {
    goals,
    review,
    optionalTickets,
    ownedTracks,
    externalWindows,
    brief,
    targets,
    ranks,
    reasons,
    pending,
    selectedCompanies,
    excluded,
    dates: dates.map((d) => windowFor(d)),
    fixed,
    count,
  };
}

export type Normalized = ReturnType<typeof normalizeRequest>;

import { EVENT, registrationToday } from '../../config.js';
import { isIsoDate, isValidHHMM } from '../../engine/time.js';
import { mergeTargets } from '../../engine/scoring.js';
import type { Brief, DateId, Target } from '../../engine/types.js';
import { profileVocabulary } from '../../headless/profile.js';
import { opportunities, type Business, type Intent } from './intent.js';
import { CES_DATASET } from './program.js';
import { CES_COMPANY_CATALOG } from './companyCatalog.js';
import { visitChoices } from './visits.js';
import type { VisitDay } from './trip.js';

export const cesVersion = {
  editionId: 'ces-2027',
  ledger: '8481d237629e2ddcfd90a37a9d4c92b306a56bc2',
  vocabulary: profileVocabulary.version,
  rules: '2026-12-14.2',
  timezone: 'America/Los_Angeles',
  currency: 'USD',
} as const;
export interface CesRequest {
  requestId: string;
  version?: typeof cesVersion;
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
  confirmedAccess?: string[];
  deniedAccess?: string[];
  excludedCompanies?: string[];
  excludedActivities?: string[];
  targets?: Target[];
  mode?: 'auto' | 'manual';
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
export function normalizeRequest(q: CesRequest) {
  if (!q.requestId?.trim()) throw new RangeError('requestId · 의뢰 번호가 필요합니다.');
  if (!q.primary?.goal) throw new RangeError('primary · 주목적을 선택하십시오.');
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
  const excluded = q.excludedCompanies ?? [];
  const blocked = (q.excludedActivities ?? []).map(canonical);
  const denied = (q.deniedAccess ?? []).map(canonical);
  const approved = (q.confirmedAccess ?? []).map(canonical);
  if (approved.some((id) => denied.includes(id)))
    throw new RangeError('confirmedAccess · 승인과 거절이 상충합니다.');
  if ([...approved, ...denied, ...blocked].some((id) => !activities.has(id)))
    throw new RangeError('activities · 현재 회차의 활동을 다시 확인하십시오.');
  if (q.ownedTracks && new Set(q.ownedTracks).size >= 3)
    throw new RangeError('ownedTracks · 유료 트랙 3개 이상은 Premium 전환 여부를 확인하십시오.');
  if (
    q.ownedTracks?.length &&
    (q.heldPass !== 'standard' || q.ownedTracks.some((id) => !CES_DATASET.tracks.some((t) => t.id === id)))
  )
    throw new RangeError('ownedTracks · Standard 보유권과 트랙을 확인하십시오.');
  const tickets = (q.ownedTickets ?? []).map(canonical);
  if (tickets.some((id) => !activities.has(id)))
    throw new RangeError('ownedTickets · 구매한 회차를 확인하십시오.');
  const pending: { id: string; reason: string; required: boolean }[] = [];
  const selectedCompanies = new Map<string, Set<string>>();
  const targets = mergeTargets(
    (q.targets ?? []).flatMap((t) => {
      if (!q.version && t.refId.startsWith('ces27-exhibit-'))
        throw new RangeError(
          'version · 장소 번호로 저장한 부스는 원장 버전 또는 기업별 방문 ID가 필요합니다.',
        );
      const choice = companyChoices.get(t.refId);
      const id = choice?.activityId ?? canonical(t.refId);
      const a = activities.get(id);
      const required = t.priority === 'must';
      if (!['nice', 'must'].includes(t.priority)) throw new RangeError('targets · 우선순위를 확인하십시오.');
      if (
        required &&
        (blocked.includes(id) || denied.includes(id) || (choice && excluded.includes(choice.companyId)))
      )
        throw new RangeError('targets · 필수 방문과 제외 또는 거절이 상충합니다. ' + id);
      if (choice && excluded.includes(choice.companyId)) return [];
      if (
        a?.type === 'booth' &&
        !choice &&
        excluded.some((companyId) => visitChoices(companyId).some((v) => v.activityId === id)) &&
        !CES_COMPANY_CATALOG.registrations.some(
          (c) => !excluded.includes(c.id) && visitChoices(c.id).some((v) => v.activityId === id),
        )
      ) {
        if (required) throw new RangeError('targets · 제외 기업과 필수 부스가 상충합니다.');
        return [];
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
  const goals = opportunities(
    q.primary,
    q.additional ?? [],
    q.business,
    excluded,
    targets.map((t) => t.refId),
  );
  const ranks = new Map<string, number>();
  const reasons = new Map<string, string[]>();
  for (const g of goals)
    for (const id of g.activityIds) {
      if (q.mode !== 'manual') ranks.set(id, Math.min(g.rank, ranks.get(id) ?? Infinity));
      const why = reasons.get(id) ?? [];
      why.push(g.note);
      reasons.set(id, why);
    }
  const review: string[] = [];
  if (!fixed) review.push('방문 날짜를 선택해야 합니다.');
  if (q.heldPass === 'unknown') review.push('미구매를 가정했습니다. 보유권을 확인해야 합니다.');
  const brief = (day: VisitDay): Brief => ({
    ...day,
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
    ownedTracks: q.ownedTracks,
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

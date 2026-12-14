import { isIsoDate } from '../engine/time.js';
import { assertVisitTiming, assertVisitWindow } from './schedule.js';
import type { EventCatalog, EventRequest, EventPrice } from './catalog.js';

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function ids(values: readonly string[], field: string) {
  const unique = new Set(values);
  check(
    values.every((v) => typeof v === 'string' && v.trim() === v && v.length) && unique.size === values.length,
    `${field}에 비어 있거나 중복된 ID가 있습니다.`,
  );
  return unique;
}

function references(values: readonly string[], valid: Set<string>, field: string) {
  check(
    values.every((v) => valid.has(v)),
    `${field}에 이 회차의 자료에 없는 ID가 있습니다.`,
  );
}

export function validPrice(p: EventPrice) {
  if (p.amount !== null)
    return (
      Number.isFinite(p.amount) &&
      p.amount >= 0 &&
      (p.knownLower === undefined || p.knownLower === p.amount) &&
      !p.positiveFee
    );
  return (
    (p.knownLower === undefined || (Number.isFinite(p.knownLower) && p.knownLower >= 0)) &&
    (p.positiveFee === undefined || typeof p.positiveFee === 'boolean')
  );
}

export function validateCatalog(catalog: EventCatalog) {
  const { companies, dates, sources, places, activities, passes, legs } = catalog;
  check(companies.edition.trim() && companies.version.trim(), '개최 회차와 자료 버전이 필요합니다.');
  check(dates.length && dates.every(isIsoDate), '개최일을 확인하십시오.');
  check(catalog.timezone.trim(), '행사 시간대가 필요합니다.');
  new Intl.DateTimeFormat('en', { timeZone: catalog.timezone });
  check(/^[A-Z]{3}$/.test(catalog.currency), '세 글자 통화 코드가 필요합니다.');
  const days = ids(dates, '개최일');
  const sourceIds = ids(
    sources.map((s) => s.id),
    '출처',
  );
  const placeIds = ids(
    places.map((p) => p.id),
    '장소',
  );
  const activityIds = ids(
    activities.map((a) => a.id),
    '방문 활동',
  );
  const passIds = ids(
    passes.map((p) => p.id),
    '패스',
  );
  const registrations = ids(
    companies.registrations.map((c) => c.id),
    '기업 등록',
  );
  check(
    sources.every((s) => /^https?:\/\//.test(s.url) && s.section.trim() && isIsoDate(s.asOf)),
    '원문의 위치와 확인일이 필요합니다.',
  );
  references(
    places.map((p) => p.sourceId),
    sourceIds,
    '장소 출처',
  );
  for (const a of activities) {
    check(
      days.has(a.date) && a.name.trim() && typeof a.approvalRequired === 'boolean',
      '활동의 개최일·이름·승인 조건을 확인하십시오.',
    );
    references([a.sourceId], sourceIds, '활동 출처');
    references(a.companyIds, registrations, '활동의 기업 등록');
    if (a.placeId !== null) references([a.placeId], placeIds, '활동 장소');
    if (a.admission !== 'open') references(a.admission, passIds, '입장 패스');
    if (a.timing) assertVisitTiming(a.timing);
  }
  for (const p of passes) {
    check(p.name.trim(), '패스 이름이 필요합니다.');
    const sorted = [...p.sales].sort((a, b) => a.from.localeCompare(b.from));
    for (const [i, sale] of sorted.entries()) {
      check(
        isIsoDate(sale.from) &&
          isIsoDate(sale.through) &&
          sale.from <= sale.through &&
          (!i || sorted[i - 1]!.through < sale.from),
        '패스의 판매 기간이 잘못됐거나 겹칩니다.',
      );
      check(validPrice(sale), '패스 가격을 확인하십시오.');
      references([sale.sourceId], sourceIds, '가격 출처');
    }
  }
  const routes = new Set<string>();
  for (const leg of legs) {
    const key = JSON.stringify([leg.date, leg.from, leg.to]);
    check(
      !routes.has(key) && days.has(leg.date) && Number.isInteger(leg.minutes) && leg.minutes >= 0,
      '이동 구간의 날짜·시간·중복을 확인하십시오.',
    );
    routes.add(key);
    references([leg.from, leg.to], placeIds, '이동 장소');
    references([leg.source], sourceIds, '이동 출처');
  }
  return { activityIds, passIds, days };
}

export function validateRequest(c: EventCatalog, keys: ReturnType<typeof validateCatalog>, r: EventRequest) {
  check(
    r.editionId === c.companies.edition && r.version === c.companies.version,
    '의뢰의 개최 회차 또는 자료 버전이 다릅니다.',
  );
  check(keys.days.has(r.date) && isIsoDate(r.registrationDate), '방문일 또는 등록일을 확인하십시오.');
  check(r.registrationDate <= r.date, '등록일은 방문일 이하여야 합니다.');
  assertVisitWindow(r.window);
  check(
    r.budget === null ||
      (r.budget.currency === c.currency && Number.isFinite(r.budget.amount) && r.budget.amount >= 0),
    '예산 금액 또는 통화가 올바르지 않습니다.',
  );
  const targets = r.targets.map((t) => t.id);
  ids(targets, '방문 목표');
  check(
    r.targets.every((t) => t.priority === 'must' || t.priority === 'nice'),
    '방문의 필수·선택 여부를 확인하십시오.',
  );
  references(
    [
      ...targets,
      ...(r.excludedActivityIds ?? []),
      ...(r.approvedActivityIds ?? []),
      ...(r.deniedActivityIds ?? []),
    ],
    keys.activityIds,
    '의뢰 활동',
  );
  check(
    !r.approvedActivityIds?.some((id) => r.deniedActivityIds?.includes(id)),
    '같은 활동에 승인과 거절을 함께 입력했습니다.',
  );
  references(r.heldPassIds, keys.passIds, '보유 패스');
  const companyKeys = new Set(
    c.companies.registrations.map((company) => c.companies.edition + '/' + company.id),
  );
  references(r.company.excluded ?? [], companyKeys, '제외 기업');
}

import { randomUUID, createHash } from 'node:crypto';
import { current } from './applications.mjs';
import { courseLabels, profileChoices } from '../src/api/contracts.ts';
import { isValidHHMM } from '../src/engine/time.ts';
import { Problem, only, invalid, transaction } from './database.mjs';

export const goals = {
  explore: '제품·기술 도입',
  integrate: '기술 통합',
  supply: '기술 공급',
  'co-develop': '공동 개발',
  license: '사용권 협의',
  validate: '시험·검증·인증',
  buy: '구매 기업',
  distribute: '유통·판매 대행',
  contract: '생산 위탁',
  compare: '유사 제품 비교',
  trends: '산업 동향',
  investor: '투자자 접점',
  pitch: '피칭 기회',
  'funding-trends': '자금조달 동향',
  scout: '투자 대상 발굴',
};

function approved(db, user) {
  const app = current(db, user);
  if (app?.status !== 'approved') throw new Problem(403, 'not_approved', '이용 승인이 필요합니다.');
  return app;
}
function stale() {
  throw new Problem(409, 'stale_plan', '신청서 또는 방문 조건이 변경되었습니다. 다시 계산하십시오.');
}
function list(value, max) {
  if (value !== undefined && (!Array.isArray(value) || value.length > max)) invalid('request');
  return value ?? [];
}
function validateBlockedTimes(blockedTimes, days) {
  if (!Array.isArray(blockedTimes) || blockedTimes.length > 12)
    invalid('blockedTimes', '방문이 어려운 시간은 12개까지 입력할 수 있습니다.');
  for (const window of blockedTimes) {
    only(window, ['date', 'start', 'end']);
    const day = days.find(({ date }) => date === window.date);
    if (
      !day ||
      typeof window.start !== 'string' || !isValidHHMM(window.start) ||
      typeof window.end !== 'string' || !isValidHHMM(window.end) ||
      window.start >= window.end ||
      window.start < (day.availStart ?? '00:00') ||
      window.end > (day.availEnd ?? '23:59')
    )
      invalid('blockedTimes', '고정 방문일의 방문 가능 시간 안에서 시작·종료 시각을 확인하십시오.');
  }
}

function validateVisitContext(input) {
  only(input, ['partySize', 'attendeeRoles', 'firstVisit', 'totalBudgetUsd', 'lodging', 'support', 'note']);
  const { partySize, attendeeRoles, firstVisit, totalBudgetUsd } = input;
  if (
    !Number.isInteger(partySize) || partySize < 1 || partySize > 100 ||
    !Array.isArray(attendeeRoles) || new Set(attendeeRoles).size !== attendeeRoles.length ||
    attendeeRoles.some((role) => !profileChoices.jobs.includes(role)) ||
    !['yes', 'no', 'unknown'].includes(firstVisit)
  )
    invalid('visitContext', '참관 인원, 참가자 역할 및 첫 방문 여부를 확인하십시오.');
  if (totalBudgetUsd !== undefined &&
      (!Number.isFinite(totalBudgetUsd) || totalBudgetUsd < 0 || totalBudgetUsd > 100_000_000))
    invalid('visitContext', '출장 전체 예산은 0달러부터 1억 달러까지 입력할 수 있습니다.');
  const context = { partySize, attendeeRoles, firstVisit };
  if (totalBudgetUsd !== undefined) context.totalBudgetUsd = totalBudgetUsd;
  for (const [field, max] of Object.entries({ lodging: 120, support: 300, note: 600 })) {
    const value = input[field];
    if (value === undefined) continue;
    if (typeof value !== 'string' || value.length > max)
      invalid('visitContext', '숙소, 동행 지원 및 추가 요청의 입력 길이를 확인하십시오.');
    context[field] = value.trim();
  }
  return context;
}

function validate(q, profile) {
  only(q, [
    'requestId',
    'version',
    'primary',
    'additional',
    'visitDays',
    'blockedTimes',
    'visitContext',
    'desiredDays',
    'registrationDate',
    'heldPass',
    'ownedTracks',
    'ownedTickets',
    'externalWindows',
    'mode',
    'course',
    'delegation',
    'role',
    'budgetUsd',
    'budgetPolicy',
    'budgetPreference',
    'preference',
    'density',
    'targets',
    'excludedCompanies',
    'excludedActivities',
    'confirmedAccess',
    'deniedAccess',
  ]);
  if (
    !q.version ||
    typeof q.registrationDate !== 'string' ||
    typeof q.requestId !== 'string' ||
    q.requestId.length > 128
  )
    invalid('request');
  only(q.version, ['editionId', 'ledger', 'rules', 'snapshot', 'vocabulary', 'timezone', 'currency']);
  if (q.course !== undefined) {
    if (typeof q.course !== 'string' || !Object.hasOwn(courseLabels, q.course))
      invalid('course', '관람 코스를 확인하십시오.');
    if (q.mode === 'manual') invalid('course', '관람 코스는 자동 추천에서 선택할 수 있습니다.');
  }
  for (const goal of [q.primary, ...list(q.additional, 20)]) {
    only(goal, [
      'goal',
      'businessId',
      'business',
      'products',
      'topics',
      'categories',
      'markets',
      'standard',
      'requiredUse',
      'useSector',
      'rank',
    ]);
    const business = profile.businesses.find((b) => b.id === goal.businessId);
    const input = goal.business;
    only(input, ['sector', 'item', 'roles', 'rolePending']);
    if (
      !business ||
      typeof goal.goal !== 'string' ||
      !Object.hasOwn(goals, goal.goal) ||
      business.sector !== input.sector ||
      ![business.item, ...business.otherItems, 'undecided'].includes(input.item) ||
      !Array.isArray(input.roles) ||
      !input.roles.length ||
      input.roles.some((r) => !business.roles.includes(r))
    )
      invalid('business');
    for (const value of [goal.standard, goal.requiredUse]) {
      if (value !== undefined && (typeof value !== 'string' || value.length > 150)) invalid('request');
    }
    for (const field of ['products', 'categories', 'topics', 'markets']) {
      if (list(goal[field], 60).some((v) => typeof v !== 'string' || v.length > 120)) invalid(field);
    }
  }
  for (const window of list(q.externalWindows, 8)) only(window, ['activityId', 'start', 'end']);
  const days = list(q.visitDays, 6);
  for (const day of days) only(day, ['date', 'availStart', 'availEnd']);
  if (q.blockedTimes !== undefined) validateBlockedTimes(q.blockedTimes, days);
  for (const t of list(q.targets, 60)) {
    only(t, ['kind', 'priority', 'refId']);
    if (typeof t.refId !== 'string' || t.refId.length > 240) invalid('targets');
  }
  for (const field of [
    'ownedTracks',
    'ownedTickets',
    'confirmedAccess',
    'deniedAccess',
    'excludedCompanies',
    'excludedActivities',
  ]) {
    if (list(q[field], 500).some((v) => typeof v !== 'string' || v.length > 240)) invalid(field);
  }
  return q.visitContext === undefined ? undefined : validateVisitContext(q.visitContext);
}

// Materialize the selected itinerary once from the same compiled engine as the customer.
// Historical plans never depend on the current directory, prices or recommendation rules.
export async function saveVersion(db, user, body, calculate, recheck) {
  only(body, ['applicationId', 'version', 'request', 'optionId']);
  const app = approved(db, user);
  if (app.id !== body.applicationId || app.version !== body.version) stale();
  const profile = JSON.parse(app.profile);
  const q = body.request;
  const visitContext = validate(q, profile);
  const hash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  const existing = db
    .prepare('SELECT id FROM plan_versions WHERE application_id=? AND version=? AND fingerprint=?')
    .get(app.id, app.version, hash);
  if (existing) return { id: existing.id };
  // Keep consultation information, including the total travel budget, outside the itinerary engine.
  const { visitContext: _visitContext, ...planningRequest } = q;
  const result = await calculate({ request: planningRequest, optionId: body.optionId });
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const snapshot = {
    id,
    createdAt,
    applicationId: app.id,
    version: app.version,
    company: profile.company,
    ...result,
    ...(visitContext === undefined ? {} : { visitContext }),
    ...(q.blockedTimes === undefined ? {} : { blockedTimes: q.blockedTimes }),
  };
  return transaction(db, () => {
    recheck();
    const latest = approved(db, user);
    if (latest.id !== app.id || latest.revision !== app.revision) stale();
    const duplicate = db
      .prepare('SELECT id FROM plan_versions WHERE application_id=? AND version=? AND fingerprint=?')
      .get(app.id, app.version, hash);
    if (duplicate) return { id: duplicate.id };
    db.prepare('INSERT INTO plan_versions VALUES(?,?,?,?,?,?,?)').run(
      id,
      app.id,
      app.version,
      hash,
      JSON.stringify(planningRequest),
      JSON.stringify(snapshot),
      createdAt,
    );
    return { id };
  });
}

export function history(db, user) {
  const app = current(db, user);
  if (!app) return { email: user.email, currentVersion: null, plans: [] };
  const plans = db
    .prepare(
      `SELECT p.snapshot,c.id,c.request,c.created_at,
      (SELECT stage FROM case_events WHERE consultation_id=c.id ORDER BY revision DESC LIMIT 1) AS stage,
      i.requested_at,i.withdrawn_at
    FROM plan_versions p LEFT JOIN consultations c ON c.plan_id=p.id
    LEFT JOIN investment_requests i ON i.consultation_id=c.id
    WHERE p.application_id=? ORDER BY p.created_at DESC,p.rowid DESC`,
    )
    .all(app.id)
    .map((row) => ({
      ...JSON.parse(row.snapshot),
      consultation: row.id
        ? {
            id: row.id,
            createdAt: row.created_at,
            request: row.request,
            stage: row.stage ?? 'new',
            investmentRequested: !!row.requested_at && !row.withdrawn_at,
            investmentWithdrawn: !!row.withdrawn_at,
          }
        : null,
    }));
  return { email: user.email, currentVersion: app.status === 'approved' ? app.version : null, plans };
}

export function share(db, user, body) {
  only(body, ['planId', 'request', 'sharePlan', 'investment']);
  if (body.sharePlan !== true || typeof body.investment !== 'boolean')
    invalid('sharePlan', '공유할 내용을 확인하십시오.');
  if (
    typeof body.planId !== 'string' ||
    typeof body.request !== 'string' ||
    !body.request.trim() ||
    body.request.length > 650
  )
    invalid('request', '상담 요청을 650자 이내로 입력하십시오.');
  return transaction(db, () => {
    const app = approved(db, user);
    const plan = db
      .prepare('SELECT version FROM plan_versions WHERE id=? AND application_id=?')
      .get(body.planId, app.id);
    if (!plan) throw new Problem(404, 'missing', '방문안을 확인하십시오.');
    if (plan.version !== app.version) stale();
    const previous = db.prepare('SELECT * FROM consultations WHERE plan_id=?').get(body.planId);
    if (previous) {
      const investment = db
        .prepare('SELECT 1 FROM investment_requests WHERE consultation_id=?')
        .get(previous.id);
      if (previous.request !== body.request.trim() || !!investment !== body.investment)
        throw new Problem(409, 'duplicate', '이미 접수한 방문안입니다. 상담 내역을 확인하십시오.');
      return { id: previous.id };
    }
    const id = randomUUID(),
      now = new Date().toISOString();
    db.prepare('INSERT INTO consultations VALUES(?,?,?,?)').run(id, body.planId, body.request.trim(), now);
    if (body.investment) registerInterest(db, app.company_id, id, now);
    return { id };
  });
}

export function withdrawInvestment(db, user, caseId) {
  const changed = db
    .prepare(
      `UPDATE investment_requests SET withdrawn_at=? WHERE consultation_id=? AND withdrawn_at IS NULL
    AND company_id IN (SELECT id FROM companies WHERE owner_id=?)`,
    )
    .run(new Date().toISOString(), caseId, user.id);
  if (!changed.changes) throw new Problem(404, 'missing', '투자 검토 요청을 확인하십시오.');
  return { ok: true };
}

function registerInterest(db, companyId, caseId, now) {
  if (
    db.prepare('SELECT 1 FROM investment_requests WHERE company_id=? AND withdrawn_at IS NULL').get(companyId)
  )
    throw new Problem(
      409,
      'existing',
      '이미 투자 검토를 요청했습니다. 투자 검토 선택을 해제하고 상담을 제출하십시오.',
    );
  db.prepare('INSERT INTO investment_requests VALUES(?,?,?,?,NULL)').run(
    randomUUID(),
    companyId,
    caseId,
    now,
  );
}

export function requestInvestment(db, user, id, body) {
  only(body, ['investment']);
  if (body.investment !== true) invalid('investment');
  return transaction(db, () => {
    const app = approved(db, user);
    const owned = db
      .prepare(
        `SELECT 1 FROM consultations c JOIN plan_versions p ON p.id=c.plan_id
      WHERE c.id=? AND p.application_id=? AND p.version=?`,
      )
      .get(id, app.id, app.version);
    if (!owned) throw new Problem(404, 'missing', '상담 신청 내역을 확인하십시오.');
    const previous = db
      .prepare('SELECT withdrawn_at FROM investment_requests WHERE consultation_id=?')
      .get(id);
    if (previous?.withdrawn_at) throw new Problem(409, 'withdrawn', '이미 철회한 요청입니다.');
    if (!previous) registerInterest(db, app.company_id, id, new Date().toISOString());
    return { ok: true };
  });
}

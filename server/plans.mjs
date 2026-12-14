import { randomUUID, createHash } from 'node:crypto';
import { current } from './applications.mjs';
import { Problem, only, invalid, transaction } from './database.mjs';
import { reviewRequired } from '../src/api/contracts.ts';

const goals = {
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
function validate(q, profile) {
  only(q, [
    'requestId',
    'version',
    'primary',
    'additional',
    'visitDays',
    'desiredDays',
    'registrationDate',
    'heldPass',
    'ownedTracks',
    'ownedTickets',
    'externalWindows',
    'mode',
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
  if (!q.version || !q.registrationDate || typeof q.requestId !== 'string') invalid('request');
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
      !Object.hasOwn(goals, goal.goal) ||
      business.sector !== input.sector ||
      ![business.item, ...business.otherItems, 'undecided'].includes(input.item) ||
      !Array.isArray(input.roles) ||
      !input.roles.length ||
      input.roles.some((r) => !business.roles.includes(r))
    )
      invalid('business');
    for (const field of ['products', 'categories', 'topics', 'markets']) {
      if (list(goal[field], 60).some((v) => typeof v !== 'string' || v.length > 120)) invalid(field);
    }
  }
  for(const window of list(q.externalWindows,8)) only(window,['activityId','start','end']);
  list(q.visitDays, 6);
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
}

// Materialize the selected itinerary once from the same compiled engine as the customer.
// Historical plans never depend on the current directory, prices or recommendation rules.
export async function saveVersion(db, user, body) {
  only(body, ['applicationId', 'version', 'request', 'optionId']);
  const app = approved(db, user);
  if (app.id !== body.applicationId || app.version !== body.version) stale();
  const profile = JSON.parse(app.profile);
  const q = body.request;
  validate(q, profile);
  const { planCesRequest } = await import('../dist/assets/js/events/ces2027/firstPlan.js');
  const { toHHMM } = await import('../dist/assets/js/engine/time.js');
  const { CES_COMPANY_CATALOG } = await import('../dist/assets/js/events/ces2027/companyCatalog.js');
  const hash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  const existing = db
    .prepare('SELECT id FROM plan_versions WHERE application_id=? AND version=? AND fingerprint=?')
    .get(app.id, app.version, hash);
  if (existing) return { id: existing.id };
  let trip;
  try {
    trip = planCesRequest(q);
  } catch (err) {
    if (err instanceof RangeError || err instanceof TypeError)
      invalid('request', '현재 행사 자료와 방문 조건을 확인하십시오.');
    throw err;
  }
  const p = trip.plans.find((p) => p.id === body.optionId);
  if (!p?.pass) stale();
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const names = new Map(CES_COMPANY_CATALOG.registrations.map((c) => [c.id, c.name]));
  const snapshot = {
    id,
    createdAt,
    applicationId: app.id,
    version: app.version,
    company: profile.company,
    optionId: p.id,
    review: reviewRequired(trip, p),
    label: p.label,
    purpose: [q.primary, ...(q.additional ?? [])].map((g) => goals[g.goal]).join(' · '),
    requestId:q.requestId,
    release:trip.version,
    recommendedPlanId:trip.recommendedPlanId,
    recommendationState:trip.recommendationState,
    primaryStatus:trip.primaryStatus,
    pendingTrackIds:p.pass.pendingTrackIds??[],
    externalTickets:trip.externalTickets,
    externalConflicts:p.externalConflicts,
    withExternal:p.withExternal,
    ledger: trip.version.ledger,
    rules: trip.version.rules,
    registrationDate: trip.registrationDate,
    price: p.price,
    budget: trip.decision.budgetUsd,
    limit: trip.decision.limit,
    stops: p.days.flatMap((day) =>
      day.stops.map((s) => {
        const companies = s.companyIds
          .map((c) => names.get(c))
          .filter((name) => name && !s.title.includes(name));
        return {
          activityId: s.activityId,
          occurrenceId: s.occurrenceId,
          companyIds: s.companyIds,
          evidence:s.evidence,
          mismatch:s.mismatch,
          date: day.date,
          start: toHHMM(s.start),
          end: toHHMM(s.end),
          timeKind: s.timeKind,
          title: [...companies, s.title].join(' · '),
          admission: trip.checks.find((c) => c.id === s.activityId)?.program?.admission ?? '공개 전시 구역',
          place:
            s.place.official || [s.place.building, s.place.floor, s.place.booth].filter(Boolean).join(' · '),
          questions: s.evidence.length ? s.evidence.map((e) => e.question) : [s.question],
          travelUnknown: s.movement?.status === 'unknown',
          sources: s.sources,
        };
      }),
    ),
    warnings: [
      ...new Set([
        ...p.review,
        ...(p.pass.pendingTrackIds?.length?['유료 회차와 판매 상품의 연결을 확인해야 합니다.']:[]),
        ...p.externalConflicts.map(c=>(trip.externalTickets.find(t=>t.activityId===c.id)?.title??'외부 행사')+' · 선택 일정과 겹쳐 별도 금액 합계에서 제외했습니다.'),
        ...p.days.flatMap(d=>d.stops.flatMap(s=>s.mismatch?[s.mismatch]:[])),
        ...trip.pendingChecks.map((c) => c.reason),
        ...p.missedMust.map((m) => m.reason),
        ...p.days.flatMap((d) => d.stops.flatMap((s) => (s.meetingNote ? [s.meetingNote] : []))),
      ]),
    ],
  };
  return transaction(db, () => {
    if (approved(db, user).revision !== app.revision) stale();
    db.prepare('INSERT INTO plan_versions VALUES(?,?,?,?,?,?,?)').run(
      id,
      app.id,
      app.version,
      hash,
      JSON.stringify(q),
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

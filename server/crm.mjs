import { caseStages, dealStages, interestLevels } from '../src/api/contracts.ts';
import { requireRole, staffRoles } from './auth.mjs';
import { invalid, only, Problem, transaction } from './database.mjs';
import { share, withdrawInvestment, requestInvestment } from './plans.mjs';

function missing() {
  throw new Problem(404, 'not_found', '해당 업무를 조회할 수 없습니다.');
}
function assignmentList(db, role) {
  return db
    .prepare(
      `SELECT u.id,u.email FROM staff_roles r JOIN users u ON u.id=r.user_id
    WHERE r.role=? ORDER BY u.email`,
    )
    .all(role);
}

function queue(db, user, invest, id = null) {
  if (invest) requireRole(user, 'invest');
  else requireRole(user, 'assign', 'consult');
  const column = invest ? 'investment_id' : 'consultation_id';
  const key = invest ? 'i.id' : 'c.id';
  const all = invest || user.roles.includes('assign');
  return db
    .prepare(
      `SELECT ${key} AS id,a.company_id AS companyId,
      json_extract(s.profile,'$.company') AS company,
      ${invest ? '' : "json_extract(s.profile,'$.person') AS person,json_extract(s.profile,'$.email') AS email,"}
      ${invest ? 'i.requested_at' : 'c.created_at'} AS createdAt,
      COALESCE(e.stage,?) AS stage,active.user_id AS ownerId,u.email AS owner,
      COALESCE(e.next_date,'') AS date,COALESCE(e.action,'') AS action,
      COALESCE(e.revision,0) AS revision,COALESCE(e.interest,'unset') AS interest
    FROM consultations c JOIN plan_versions p ON p.id=c.plan_id
    JOIN applications a ON a.id=p.application_id
    JOIN submissions s ON s.application_id=p.application_id AND s.version=p.version
    ${invest ? 'JOIN investment_requests i ON i.consultation_id=c.id AND i.withdrawn_at IS NULL' : ''}
    LEFT JOIN case_events e ON e.rowid=(SELECT rowid FROM case_events WHERE ${column}=${key} ORDER BY revision DESC LIMIT 1)
    LEFT JOIN staff_roles active ON active.user_id=e.owner_id AND active.role=?
    LEFT JOIN users u ON u.id=active.user_id
    WHERE (? OR active.user_id=?) AND (? IS NULL OR ${key}=?)
    ORDER BY createdAt DESC,${key}`,
    )
    .all(invest ? 'lead' : 'new', invest ? 'invest' : 'consult', Number(all), user.id, id, id);
}

function detail(db, user, invest, id) {
  const entry = queue(db, user, invest, id)[0];
  if (!entry) missing();
  const history = db
    .prepare(
      `SELECT e.revision,e.created_at AS createdAt,actor.email AS actor,
      e.owner_id AS ownerId,owner.email AS owner,e.stage,e.interest,e.next_date AS date,e.action,e.note
    FROM case_events e JOIN users actor ON actor.id=e.actor_id LEFT JOIN users owner ON owner.id=e.owner_id
    WHERE ${invest ? 'investment_id' : 'consultation_id'}=? ORDER BY revision DESC`,
    )
    .all(id);
  if (invest) {
    const row = db
      .prepare(
        `SELECT s.profile FROM investment_requests i JOIN consultations c ON c.id=i.consultation_id
      JOIN plan_versions p ON p.id=c.plan_id JOIN submissions s ON s.application_id=p.application_id AND s.version=p.version
      WHERE i.id=? AND i.withdrawn_at IS NULL`,
      )
      .get(id);
    const { businesses, stage, website, overseas } = JSON.parse(row.profile);
    return {
      ...entry,
      history,
      investment: {
        businesses: businesses.map(({ id, sector, roles, item, otherItems, related, production }) => ({
          id, sector, roles, item, otherItems, related, production,
        })),
        stage,
        website,
        overseas,
        requestedAt: entry.createdAt,
      },
    };
  }
  const row = db
    .prepare(
      `SELECT s.profile,c.request,p.snapshot FROM consultations c
    JOIN plan_versions p ON p.id=c.plan_id JOIN submissions s ON s.application_id=p.application_id AND s.version=p.version
    WHERE c.id=?`,
    )
    .get(id);
  const { email, person } = JSON.parse(row.profile);
  return {
    ...entry,
    history,
    consultation: { email, person, request: row.request, plan: JSON.parse(row.snapshot) },
  };
}

function followUp(db, user, invest, id, body) {
  only(body, [
    'expectedRevision',
    'ownerId',
    'date',
    'action',
    'note',
    'stage',
    ...(invest ? ['interest'] : []),
  ]);
  const { ownerId, date, action, note, stage, expectedRevision } = body;
  if (!Object.hasOwn(invest ? dealStages : caseStages, stage) || typeof stage !== 'string') invalid('stage');
  if (invest && (!Object.hasOwn(interestLevels, body.interest) || typeof body.interest !== 'string'))
    invalid('interest');
  if (typeof action !== 'string' || action.length > 240 || typeof note !== 'string' || note.length > 2000)
    invalid('note');
  if (
    typeof date !== 'string' ||
    (date &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date))
  )
    invalid('date', '후속 날짜를 확인하십시오.');
  if (date && !action.trim()) invalid('action', '후속 일정을 입력하십시오.');
  if (ownerId !== null && typeof ownerId !== 'string') invalid('ownerId');
  return transaction(db, () => {
    const entry = queue(db, user, invest, id)[0];
    if (!entry) missing();
    if (entry.revision !== expectedRevision)
      throw new Problem(409, 'conflict', '처리 이력이 변경되었습니다. 최신 내용을 확인하십시오.');
    if (!invest && ownerId !== entry.ownerId) requireRole(user, 'assign');
    if (ownerId !== null && !staffRoles(db, ownerId).includes(invest ? 'invest' : 'consult'))
      invalid('ownerId', '해당 업무 권한이 있는 담당자를 선택하십시오.');
    if (!ownerId && stage !== (invest ? 'lead' : 'new')) invalid('ownerId', '진행할 담당자를 지정하십시오.');
    if (invest && !note.trim()) invalid('note', '투자 검토 근거를 입력하십시오.');
    db.prepare(
      `INSERT INTO case_events(consultation_id,investment_id,revision,actor_id,owner_id,stage,
      interest,next_date,action,note,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      invest ? null : id,
      invest ? id : null,
      entry.revision + 1,
      user.id,
      ownerId,
      stage,
      invest ? body.interest : 'unset',
      date,
      action.trim(),
      note.trim(),
      new Date().toISOString(),
    );
    return detail(db, user, invest, id);
  });
}

function companies(db, user) {
  requireRole(user, 'review', 'consult', 'assign');
  const cases = user.roles.some((r) => ['assign', 'consult'].includes(r)) ? queue(db, user, false) : [];
  const results = new Map();
  function company(id, name) {
    if (!results.has(id)) results.set(id, { id, name, applications: [], cases: [] });
    return results.get(id);
  }
  if (user.roles.includes('review')) {
    const history = db
      .prepare(
        `SELECT a.id,a.edition,a.company_id,c.name,e.status,e.created_at,e.version,s.profile
      FROM applications a JOIN companies c ON a.company_id=c.id JOIN events e ON a.id=e.application_id
      JOIN submissions s ON s.application_id=a.id AND s.version=e.version ORDER BY e.created_at DESC,e.revision DESC`,
      )
      .all();
    for (const row of history)
      company(row.company_id, row.name).applications.push({
        id: row.id,
        edition: row.edition,
        status: row.status,
        createdAt: row.created_at,
        version: row.version,
        stage: JSON.parse(row.profile).stage,
      });
  }
  for (const entry of cases) company(entry.companyId, entry.company).cases.push(entry);
  return [...results.values()];
}

export function crm(db, user, path, body) {
  if (path === '/consultations' && body) return share(db, user, body);
  const interest = path.match(/^\/consultations\/([a-f0-9-]{36})\/request-investment$/);
  if (interest && body) return requestInvestment(db, user, interest[1], body);
  const cancel = path.match(/^\/consultations\/([a-f0-9-]{36})\/withdraw-investment$/);
  if (cancel && body) return withdrawInvestment(db, user, cancel[1]);
  if (path === '/admin/companies' && !body) return companies(db, user);
  const match = path.match(/^\/admin\/(consultations|investments)(?:\/([a-f0-9-]{36}))?$/);
  if (!match) missing();
  const invest = match[1] === 'investments',
    id = match[2];
  if (id) return body ? followUp(db, user, invest, id, body) : detail(db, user, invest, id);
  if (body) missing();
  const items = queue(db, user, invest);
  const canAssign = invest || user.roles.includes('assign');
  return { items, canAssign, staff: canAssign ? assignmentList(db, invest ? 'invest' : 'consult') : [] };
}

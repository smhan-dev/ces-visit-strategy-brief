import { randomUUID, createHash } from 'node:crypto';
import { acceptedJobs, fieldNames, profileChoices } from '../src/api/contracts.ts';
import { profileVocabulary as vocabulary } from '../src/headless/profile.ts';
import { menus } from '../src/data/profileMenus.ts';
import { invalid, only, Problem, transaction } from './database.mjs';
import { emailOf } from './auth.mjs';

const edition = 'ces-2027';
const notFound = () => new Problem(404, 'not_found', '이 신청을 확인할 수 없습니다.');
const stale = () =>
  new Problem(409, 'conflict', '신청이 변경되었습니다. 최신 내역을 확인한 후 다시 시도하십시오.');
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function string(value, field, max, required = true) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) invalid(field);
  return value.trim();
}
function choice(value, options, field) {
  if (!options.includes(value)) invalid(field);
  return value;
}
function codes(items, options, field) {
  if (
    !Array.isArray(items) ||
    new Set(items).size !== items.length ||
    items.some((item) => typeof item !== 'string' || !Object.hasOwn(options, item))
  )
    invalid(field);
  return items;
}

function profileOf(input, email, previous) {
  only(input, ['email', ...Object.keys(fieldNames)]);
  if (emailOf(input.email) !== email) invalid('email', '본인 인증을 마친 주소로 신청하십시오.');
  const requireDetails = !previous ||
    Boolean(previous.position && previous.customerGroups?.length && previous.businesses.every((b) => b.description));
  const details = {};
  for (const [field, max] of Object.entries({ englishName: 120, position: 80, phone: 40, technology: 400, regions: 200 })) {
    const required = requireDetails && field === 'position';
    if (input[field] !== undefined || required)
      details[field] = string(input[field], field, max, required);
  }
  if (input.customerGroups !== undefined || requireDetails) {
    const groups = input.customerGroups;
    if (
      !Array.isArray(groups) ||
      (requireDetails && !groups.length) ||
      new Set(groups).size !== groups.length ||
      groups.some((group) => !profileChoices.customerGroups.includes(group))
    )
      invalid('customerGroups', '주요 고객군을 확인하십시오.');
    details.customerGroups = groups;
  }
  if (!Array.isArray(input.businesses) || !input.businesses.length || input.businesses.length > 30)
    invalid('businesses');
  const ids = new Set();
  const businesses = input.businesses.map((b) => {
    only(b, ['id', 'sector', 'roles', 'item', 'otherItems', 'related', 'production', 'description']);
    if (typeof b.id !== 'string' || !uuid.test(b.id) || ids.has(b.id)) invalid('businesses');
    ids.add(b.id);
    codes([b.sector], { ...vocabulary.sectors, ...vocabulary.exceptionOptions.sector }, 'businesses');
    codes([b.item], { ...vocabulary.items, ...vocabulary.exceptionOptions.item }, 'businesses');
    codes(b.roles, vocabulary.roles, 'businesses');
    codes(b.related, vocabulary.sectors, 'businesses');
    codes(b.otherItems, vocabulary.items, 'businesses');
    if (
      !b.roles.length ||
      b.related.includes(b.sector) ||
      b.otherItems.includes(b.item) ||
      (b.otherItems.length && !Object.hasOwn(vocabulary.items, b.item))
    )
      invalid('businesses');
    choice(
      b.production,
      b.roles.includes('R02') ? menus.detailWhenNeeded.manufactureFor : [''],
      'businesses',
    );
    return b.description === undefined && !requireDetails
      ? b
      : { ...b, description: string(b.description, 'businesses', 500, requireDetails) };
  });
  const website = string(input.website, 'website', 300, false);
  if (website) {
    const url = URL.parse(website);
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password)
      invalid('website', '로그인 정보가 없는 홈페이지 또는 소개서 주소를 입력하십시오.');
  }
  return {
    ...details,
    email,
    company: string(input.company, 'company', 60),
    person: string(input.person, 'person', 80),
    job: choice(input.job, acceptedJobs, 'job'),
    stage: choice(input.stage, profileChoices.stages, 'stage'),
    overseas: choice(input.overseas, ['', ...profileChoices.overseas], 'overseas'),
    businesses,
    website,
    memo: string(input.memo, 'memo', 400, false),
  };
}

export function current(db, account) {
  return db
    .prepare('SELECT * FROM current_applications WHERE owner_id=? AND edition=?')
    .get(account.id, edition);
}
function byId(db, id) {
  const app = db.prepare('SELECT * FROM current_applications WHERE id=? AND edition=?').get(id, edition);
  if (!app) throw notFound();
  return app;
}

export function application(db, account, id, admin = false) {
  const app = byId(db, id);
  if (!admin && app.owner_id !== account.id) throw notFound();
  const history = db
    .prepare(
      `SELECT e.*,u.email,o.delivery FROM events e
    JOIN users u ON u.id=e.actor_id JOIN outbox o USING(application_id,revision)
    WHERE e.application_id=? ORDER BY e.revision`,
    )
    .all(id)
    .map((row) => ({
      version: row.version,
      revision: row.revision,
      status: row.status,
      createdAt: row.created_at,
      customerMessage: row.message,
      fields: JSON.parse(row.fields),
      ...(admin ? { actor: row.email, delivery: row.delivery } : {}),
    }));
  const result = {
    id,
    companyId: app.company_id,
    editionId: app.edition,
    profile: JSON.parse(app.profile),
    ...history.at(-1),
    history,
  };
  if (admin)
    result.versions = db
      .prepare('SELECT * FROM submissions WHERE application_id=? ORDER BY version DESC')
      .all(id)
      .map((row) => ({
        version: row.version,
        submittedAt: row.submitted_at,
        profile: JSON.parse(row.profile),
      }));
  return result;
}

export function listApplications(db) {
  return db
    .prepare(
      `SELECT a.id,a.revision,a.version,a.status,a.created_at AS createdAt,o.delivery,
      json_extract(a.profile,'$.company') AS company,json_extract(a.profile,'$.person') AS person,
      json_extract(a.profile,'$.email') AS email
      FROM current_applications a JOIN outbox o ON o.application_id=a.id AND o.revision=a.revision
      WHERE a.edition=?
      ORDER BY CASE a.status WHEN 'pending' THEN 0 WHEN 'hold' THEN 1 ELSE 2 END,
        CASE WHEN a.status IN ('pending','hold') THEN a.created_at END, a.created_at DESC,a.id`,
    )
    .all(edition);
}

const transitions = {
  pending: ['revise', 'approved', 'hold', 'rejected'],
  hold: ['revise', 'approved', 'rejected'],
};

function decision(body, app) {
  only(body, ['expectedRevision', 'decision', 'fields', 'customerMessage']);
  if (!transitions[app.status]?.includes(body.decision)) throw stale();
  const fields = codes(body.fields, fieldNames, 'fields');
  if (body.decision === 'revise' && !fields.length) invalid('fields', '보완할 항목을 선택하십시오.');
  if (body.decision !== 'revise' && fields.length) invalid('fields');
  const message = string(body.customerMessage, 'customerMessage', 500, body.decision !== 'approved');
  return { status: body.decision, message, fields };
}

// The HTTP layer selects the command and verifies the session. No role, actor, status,
// version or company ID is copied from the submitted profile.
export function mutate(db, account, id, action, body, key, consent) {
  if (!uuid.test(key)) invalid('Idempotency-Key', '요청 번호를 확인하십시오.');
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([id, action, body]))
    .digest('hex');
  const admin = action === 'decisions';
  return transaction(db, () => {
    const previous = db
      .prepare('SELECT application_id,fingerprint FROM events WHERE actor_id=? AND request_key=?')
      .get(account.id, key);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw stale();
      return previous.application_id;
    }
    const old = id ? byId(db, id) : null;
    if (old && !admin && old.owner_id !== account.id) throw notFound();
    if (admin && old.owner_id === account.id)
      throw new Problem(403, 'independent_review', '본인 신청은 다른 담당자가 처리해야 합니다.');
    if (!old && current(db, account)) throw stale();
    if (body?.expectedRevision !== (old?.revision ?? 0)) throw stale();
    const now = new Date().toISOString();
    const applicationId = old?.id ?? randomUUID();
    const revision = body.expectedRevision + 1;
    let version = old?.version ?? 0;
    let change;
    if (admin) {
      change = decision(body, old);
    } else if (action === 'withdraw') {
      only(body, ['expectedRevision']);
      if (!['pending', 'revise', 'hold'].includes(old.status)) throw stale();
      change = { status: 'withdrawn' };
    } else {
      only(body, ['editionId', 'expectedRevision', 'profile', 'consent']);
      if (!consent?.retention || body.consent !== true)
        invalid('consent', '개인정보 수집·이용 안내를 확인하고 동의하십시오.');

      if (body.editionId !== edition) invalid('editionId');
      if (old?.status === 'rejected') throw stale();
      const previousProfile = old ? JSON.parse(old.profile) : null;
      const profile = profileOf(body.profile, account.email, previousProfile);
      if (!old) {
        const company = randomUUID();
        db.prepare('INSERT INTO companies VALUES(?,?,?)').run(company, account.id, profile.company);
        db.prepare('INSERT INTO applications(id,owner_id,edition,company_id) VALUES(?,?,?,?)').run(
          applicationId,
          account.id,
          edition,
          company,
        );
      } else {
        const renamed = profile.company !== previousProfile.company;
        if (
          renamed &&
          db.prepare("SELECT 1 FROM events WHERE application_id=? AND status='approved'").get(id)
        )
          invalid('company', '승인된 기업을 변경하려면 담당자에게 문의하십시오.');
        db.prepare('UPDATE companies SET name=? WHERE id=?').run(profile.company, old.company_id);
      }
      version++;
      db.prepare('INSERT INTO submissions VALUES(?,?,?,?)').run(
        applicationId,
        version,
        JSON.stringify(profile),
        now,
      );
      db.prepare('INSERT INTO submission_consents VALUES(?,?,?,?)').run(
        applicationId, version, now, JSON.stringify(consent),
      );
      change = { status: 'pending' };
    }
    db.prepare('INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?,?)').run(
      applicationId,
      version,
      revision,
      change.status,
      account.id,
      JSON.stringify(change.fields ?? []),
      change.message ?? '',
      now,
      key,
      fingerprint,
    );
    db.prepare('UPDATE applications SET revision=? WHERE id=?').run(revision, applicationId);
    db.prepare(
      "UPDATE outbox SET delivery='superseded' WHERE application_id=? AND delivery IN ('pending','failed')",
    ).run(applicationId);
    db.prepare('INSERT INTO outbox(application_id,revision,due) VALUES(?,?,?)').run(
      applicationId,
      revision,
      Date.now(),
    );
    return applicationId;
  });
}

export function retry(db, id, body) {
  only(body, ['expectedRevision']);
  transaction(db, () => {
    if (body.expectedRevision !== byId(db, id).revision) throw stale();
    const result = db
      .prepare(
        "UPDATE outbox SET delivery='pending',attempts=0,due=? WHERE application_id=? AND revision=? AND delivery='failed'",
      )
      .run(Date.now(), id, body.expectedRevision);
    if (!result.changes) throw stale();
  });
}

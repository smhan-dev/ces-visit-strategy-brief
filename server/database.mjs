import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync, lstatSync, writeFileSync, realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const local = fileURLToPath(new URL('../.local-operator/', import.meta.url));
export const dataPath = process.env.BNP_OPERATOR_DATA_DIR
  ? resolve(process.env.BNP_OPERATOR_DATA_DIR)
  : local;

function storageFailure() {
  throw new Error('신청 저장소를 열 수 없습니다. 원본을 보존하고 복구 절차를 확인하십시오.');
}

function verifyLocation(directory, create) {
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  const base = resolve(directory);
  if ((base + sep).startsWith(dist)) storageFailure();
  const dbFile = join(base, 'applications.sqlite');
  const initialized = join(base, '.initialized');
  if (existsSync(base) && (lstatSync(base).isSymbolicLink() || (realpathSync(base) + sep).startsWith(dist)))
    storageFailure();
  if (!existsSync(dbFile)) {
    if (existsSync(initialized) || (!create && directory === dataPath && process.env.BNP_OPERATOR_DATA_DIR))
      storageFailure();
  } else {
    const entry = lstatSync(dbFile);
    if (!entry.isFile() || !entry.size) storageFailure();
  }
  return { dbFile, initialized };
}

// Initial setup is explicit. A normal production restart must never create a blank database.
export function initializeDatabase(directory) {
  const parent = realpathSync(join(directory, '..'));
  const project = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
  if (parent === project || parent.startsWith(project + sep)) storageFailure();
  mkdirSync(directory, { mode: 0o700 });
  openDatabaseFile(directory, true).close();
}

export function openDatabase(directory = dataPath) {
  return openDatabaseFile(directory, false);
}

const noticeTable = `CREATE TABLE IF NOT EXISTS inbox_notices (
      kind TEXT NOT NULL CHECK(kind IN ('review','assign','assigned','invest','receipt')),
      event_key TEXT NOT NULL, recipient TEXT NOT NULL REFERENCES users,
      state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sent','failed','cancelled')),
      attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(kind,event_key,recipient)
    );`;

function openDatabaseFile(directory, create) {
  const { dbFile, initialized } = verifyLocation(directory, create);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const existing = existsSync(dbFile);
  const db = new DatabaseSync(dbFile);
  try {
    db.exec('PRAGMA busy_timeout = 250; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;');
    if (existing) {
      if (
        db.prepare('PRAGMA quick_check').get().quick_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get()
      )
        storageFailure();
      for (const name of ['users', 'applications', 'events', 'outbox', 'submissions']) {
        if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name))
          storageFailure();
      }
    }
    // Keep existing grants when extending the original four-role constraint.
    const roles = db.prepare("SELECT sql FROM sqlite_schema WHERE name='staff_roles'").get();
    if (roles && !roles.sql.includes("'data'")) {
      transaction(db, () =>
        db.exec(`
      ALTER TABLE staff_roles RENAME TO old_roles;
      CREATE TABLE staff_roles (
        user_id TEXT NOT NULL REFERENCES staff(user_id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('review','assign','consult','invest','data')),
        PRIMARY KEY(user_id,role)
      );
      INSERT INTO staff_roles SELECT * FROM old_roles;
      DROP TABLE old_roles;`),
      );
    }
    // Extend the allowed notice kinds. Triggers name the table, so drop them first; they are recreated below.
    const notices = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='inbox_notices'").get();
    if (notices && !notices.sql.includes("'assigned'")) {
      transaction(db, () =>
        db.exec(`
      DROP TRIGGER IF EXISTS notify_review_queue;
      DROP TRIGGER IF EXISTS notify_consultation;
      DROP TRIGGER IF EXISTS notify_investment;
      ALTER TABLE inbox_notices RENAME TO old_notices;
      ${noticeTable}
      INSERT INTO inbox_notices SELECT * FROM old_notices;
      DROP TABLE old_notices;`),
      );
    }
    db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA synchronous = FULL;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS staff (
      user_id TEXT PRIMARY KEY REFERENCES users, password_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS staff_roles (
      user_id TEXT NOT NULL REFERENCES staff(user_id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('review','assign','consult','invest','data')),
      PRIMARY KEY(user_id,role)
    );
    CREATE TABLE IF NOT EXISTS operator_audit (
      id INTEGER PRIMARY KEY, actor_id TEXT REFERENCES users, action TEXT NOT NULL,
      target TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS operator_audit_date ON operator_audit(created_at);
    CREATE TABLE IF NOT EXISTS sessions (
      digest TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users,
      portal TEXT NOT NULL CHECK(portal IN ('customer','operator')), expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
    CREATE TABLE IF NOT EXISTS companies (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users, name TEXT NOT NULL,
      UNIQUE(id,owner_id)
    );
    CREATE TABLE IF NOT EXISTS applications (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users, edition TEXT NOT NULL,
      company_id TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
      UNIQUE(owner_id,edition),
      FOREIGN KEY(company_id,owner_id) REFERENCES companies(id,owner_id)
    );
    CREATE TABLE IF NOT EXISTS submissions (
      application_id TEXT NOT NULL REFERENCES applications, version INTEGER NOT NULL,
      profile TEXT NOT NULL, submitted_at TEXT NOT NULL, PRIMARY KEY(application_id,version)
    );
    CREATE TABLE IF NOT EXISTS submission_consents (
      application_id TEXT NOT NULL, version INTEGER NOT NULL, accepted_at TEXT NOT NULL,
      notice TEXT NOT NULL, PRIMARY KEY(application_id,version),
      FOREIGN KEY(application_id,version) REFERENCES submissions(application_id,version)
    );
    CREATE TABLE IF NOT EXISTS events (
      application_id TEXT NOT NULL, version INTEGER NOT NULL, revision INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','revise','hold','approved','rejected','withdrawn')),
      actor_id TEXT NOT NULL REFERENCES users, fields TEXT NOT NULL, message TEXT NOT NULL,
      created_at TEXT NOT NULL, request_key TEXT NOT NULL, fingerprint TEXT NOT NULL,
      PRIMARY KEY(application_id,revision), UNIQUE(actor_id,request_key),
      FOREIGN KEY(application_id,version) REFERENCES submissions(application_id,version)
    );
    CREATE TABLE IF NOT EXISTS plan_versions (
      id TEXT PRIMARY KEY, application_id TEXT NOT NULL, version INTEGER NOT NULL,
      fingerprint TEXT NOT NULL, request TEXT NOT NULL, snapshot TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE(application_id,version,fingerprint),
      FOREIGN KEY(application_id,version) REFERENCES submissions(application_id,version)
    );
    CREATE TABLE IF NOT EXISTS consultations (
      id TEXT PRIMARY KEY, plan_id TEXT NOT NULL UNIQUE REFERENCES plan_versions,
      request TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS investment_requests (
      id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies,
      consultation_id TEXT NOT NULL UNIQUE REFERENCES consultations,
      requested_at TEXT NOT NULL, withdrawn_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS active_investment ON investment_requests(company_id) WHERE withdrawn_at IS NULL;
    CREATE TABLE IF NOT EXISTS case_events (
      consultation_id TEXT REFERENCES consultations, investment_id TEXT REFERENCES investment_requests,
      revision INTEGER NOT NULL, actor_id TEXT NOT NULL REFERENCES users, owner_id TEXT REFERENCES users,
      stage TEXT NOT NULL, interest TEXT NOT NULL, next_date TEXT NOT NULL, action TEXT NOT NULL,
      note TEXT NOT NULL, created_at TEXT NOT NULL,
      CHECK ((consultation_id IS NULL) <> (investment_id IS NULL)),
      UNIQUE(consultation_id,revision), UNIQUE(investment_id,revision)
    );
    CREATE INDEX IF NOT EXISTS case_owner ON case_events(owner_id);
    CREATE TABLE IF NOT EXISTS event_changes (
      id TEXT PRIMARY KEY, author TEXT NOT NULL REFERENCES users, created_at TEXT NOT NULL,
      target TEXT NOT NULL, proposal TEXT NOT NULL, comparison TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('pending','approved','returned','cancelled','verified')),
      reviewer TEXT REFERENCES users, reviewed_at TEXT, reason TEXT, verified_at TEXT, release TEXT,
      CHECK (reviewer IS NULL OR reviewer<>author)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS reviewing_target ON event_changes(target) WHERE state='pending';
    CREATE TABLE IF NOT EXISTS outbox (
      application_id TEXT NOT NULL, revision INTEGER NOT NULL,
      delivery TEXT NOT NULL DEFAULT 'pending' CHECK(delivery IN ('pending','sent','failed','superseded')),
      attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL, sent_at TEXT,
      PRIMARY KEY(application_id,revision),
      FOREIGN KEY(application_id,revision) REFERENCES events(application_id,revision)
    );
    CREATE INDEX IF NOT EXISTS mail_queue ON outbox(delivery,due);

    ${noticeTable}
    CREATE INDEX IF NOT EXISTS inbox_notices_due ON inbox_notices(state,due);
    CREATE TRIGGER IF NOT EXISTS notify_review_queue AFTER INSERT ON events WHEN NEW.status='pending'
    BEGIN
      INSERT INTO inbox_notices(kind,event_key,recipient)
        SELECT 'review',NEW.application_id||'-'||NEW.revision,user_id FROM staff_roles
        WHERE role='review' AND user_id<>NEW.actor_id;
    END;
    CREATE TRIGGER IF NOT EXISTS notify_consultation AFTER INSERT ON consultations
    BEGIN
      INSERT INTO inbox_notices(kind,event_key,recipient)
        SELECT 'assign', NEW.id, user_id FROM staff_roles WHERE role='assign';
      INSERT INTO inbox_notices(kind,event_key,recipient)
        SELECT 'receipt', NEW.id, a.owner_id FROM applications a JOIN plan_versions p
          ON a.id=p.application_id WHERE p.id=NEW.plan_id;
    END;
    CREATE TRIGGER IF NOT EXISTS notify_assignment AFTER INSERT ON case_events
      WHEN NEW.consultation_id IS NOT NULL AND NEW.owner_id IS NOT NULL AND NEW.owner_id<>NEW.actor_id
        AND NEW.owner_id IS NOT (SELECT owner_id FROM case_events
          WHERE consultation_id=NEW.consultation_id AND revision<NEW.revision ORDER BY revision DESC LIMIT 1)
    BEGIN
      INSERT INTO inbox_notices(kind,event_key,recipient)
        VALUES('assigned', NEW.consultation_id||'-'||NEW.revision, NEW.owner_id);
    END;
    CREATE TRIGGER IF NOT EXISTS notify_investment AFTER INSERT ON investment_requests
    BEGIN
      INSERT INTO inbox_notices(kind,event_key,recipient)
        SELECT 'invest', NEW.id, user_id FROM staff_roles WHERE role='invest';
    END;
    CREATE VIEW IF NOT EXISTS current_applications AS
      SELECT a.id,a.owner_id,a.edition,a.company_id,a.revision,e.version,e.status,e.created_at,s.profile
      FROM applications a JOIN events e ON e.application_id=a.id AND a.revision=e.revision
      JOIN submissions s ON s.application_id=a.id AND s.version=e.version;
  `);
    // Migrate the legacy implicit review grant once. Afterwards missing roles deny access.
    if (
      !db
        .prepare('PRAGMA table_info(staff)')
        .all()
        .some((c) => c.name === 'auth_revision')
    ) {
      transaction(db, () =>
        db.exec(`
      ALTER TABLE staff ADD COLUMN auth_revision INTEGER NOT NULL DEFAULT 1;
      INSERT INTO staff_roles(user_id,role)
        SELECT user_id,'review' FROM staff WHERE NOT EXISTS
          (SELECT 1 FROM staff_roles WHERE staff_roles.user_id=staff.user_id);
    `),
      );
    }
    if (!existsSync(initialized))
      writeFileSync(initialized, 'BNP CES local database v1\n', { flag: 'wx', mode: 0o600 });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// Keep the status check, submitted profile, audit event and notification in one local write.
export function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export function audit(db, actor, action, target = null) {
  db.prepare('INSERT INTO operator_audit(actor_id,action,target,created_at) VALUES(?,?,?,?)').run(
    actor,
    action,
    target,
    new Date().toISOString(),
  );
}

export class Problem extends Error {
  constructor(status, code, message, field) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

export function invalid(field, message = '입력 항목을 확인하십시오.') {
  throw new Problem(422, 'invalid_input', message, field);
}

export function only(body, fields) {
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    Object.keys(body).some((key) => !fields.includes(key))
  )
    invalid('body');
}

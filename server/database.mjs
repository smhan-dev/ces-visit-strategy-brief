import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const dataPath = fileURLToPath(new URL('../.local-operator/', import.meta.url));

export function openDatabase(directory = dataPath) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(directory, 'applications.sqlite'));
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
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;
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
    CREATE TABLE IF NOT EXISTS sessions (
      digest TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users,
      portal TEXT NOT NULL CHECK(portal IN ('customer','operator')), expires INTEGER NOT NULL
    );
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
    CREATE VIEW IF NOT EXISTS current_applications AS
      SELECT a.id,a.owner_id,a.edition,a.company_id,a.revision,e.version,e.status,e.created_at,s.profile
      FROM applications a JOIN events e ON e.application_id=a.id AND a.revision=e.revision
      JOIN submissions s ON s.application_id=a.id AND s.version=e.version;
  `);
  return db;
}

// Keep the status check, submitted profile, audit event and notification in one local write.
export function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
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

import { randomBytes, randomInt, randomUUID, createHash, timingSafeEqual, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { audit, invalid, only, Problem, transaction } from './database.mjs';

import { roleNames } from '../src/api/contracts.ts';

export function staffRoles(db, id) {
  if (!db.prepare('SELECT 1 FROM staff WHERE user_id=?').get(id)) return [];
  const permissions = db.prepare('SELECT role FROM staff_roles WHERE user_id=?').all(id);
  return permissions.map((row) => row.role);
}

export function requireRole(account, ...roles) {
  if (!roles.some((role) => account.roles?.includes(role)))
    throw new Problem(403, 'forbidden', '해당 업무에 대한 권한이 없습니다.');
}

const unseen = {
  review: "SELECT id||'-'||revision AS key FROM current_applications WHERE status='pending' AND owner_id<>?",
  assign: 'SELECT id AS key FROM consultations c WHERE ? IS NOT NULL AND NOT EXISTS (SELECT 1 FROM case_events WHERE consultation_id=c.id)',
  invest: 'SELECT id AS key FROM investment_requests i WHERE ? IS NOT NULL AND withdrawn_at IS NULL AND NOT EXISTS (SELECT 1 FROM case_events WHERE investment_id=i.id)',
};

// Work received while nobody held the role was announced to no one. Tell the person who receives the role.
function announceUnseen(db, userId, roles) {
  for (const role of roles) {
    if (!Object.hasOwn(unseen, role)) continue;
    const told = db.prepare(`SELECT 1 FROM inbox_notices n JOIN staff_roles r ON r.user_id=n.recipient AND r.role=n.kind
      WHERE n.kind=? AND n.event_key=? AND n.state IN ('pending','sent')`);
    const queue = db.prepare(`INSERT INTO inbox_notices(kind,event_key,recipient) VALUES(?,?,?)
      ON CONFLICT(kind,event_key,recipient) DO UPDATE SET state='pending',attempts=0,due=0`);
    for (const { key } of db.prepare(unseen[role]).all(userId)) if (!told.get(role, key)) queue.run(role, key, userId);
  }
}

// Customer-facing work that no current employee can open, with the number of records already waiting.
export function uncoveredWork(db) {
  const held = new Set(db.prepare('SELECT DISTINCT role FROM staff_roles').all().map((row) => row.role));
  const roles = ['review', 'assign', 'consult', 'invest'].filter((role) => !held.has(role));
  if (!roles.length) return null;
  const waiting = roles.reduce(
    (sum, role) => sum + (Object.hasOwn(unseen, role) ? db.prepare(unseen[role]).all('').length : 0), 0);
  return { roles, waiting };
}

export function setRoles(db, address, roles) {
  if (
    !Array.isArray(roles) ||
    !roles.length ||
    !roles.every((role) => typeof role === 'string' && Object.hasOwn(roleNames, role))
  )
    invalid('roles', '권한 이름을 확인하십시오.');
  transaction(db, () => {
    const staff = db
      .prepare('SELECT u.id FROM users u JOIN staff s ON u.id=s.user_id WHERE u.email=?')
      .get(emailOf(address));
    if (!staff) invalid('email', '먼저 운영자를 등록하십시오.');
    db.prepare('UPDATE staff SET auth_revision=auth_revision+1 WHERE user_id=?').run(staff.id);
    db.prepare('DELETE FROM staff_roles WHERE user_id=?').run(staff.id);
    for (const role of new Set(roles)) db.prepare('INSERT INTO staff_roles VALUES(?,?)').run(staff.id, role);
    db.prepare("DELETE FROM sessions WHERE user_id=? AND portal='operator'").run(staff.id);
    announceUnseen(db, staff.id, new Set(roles));
    audit(db, null, 'staff.roles:' + roles.join(','), staff.id);
  });
}

const derive = promisify(scrypt);
const digest = (value) => createHash('sha256').update(value).digest('hex');
const staffHash = (password, salt) =>
  derive(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 });

export function emailOf(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 180 || /[\x00-\x1f\x7f]/.test(email) || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email))
    invalid('email', '업무 이메일 주소를 확인하십시오.');
  return email;
}

function user(db, email) {
  db.prepare('INSERT INTO users(id,email,created_at) VALUES(?,?,?) ON CONFLICT(email) DO NOTHING').run(
    randomUUID(),
    email,
    new Date().toISOString(),
  );
  return db.prepare('SELECT id,email FROM users WHERE email=?').get(email);
}

// Staff access is provisioned from the local terminal only. Never accept a role from a sign-up form.
export async function changeStaff(db, address, password) {
  const email = emailOf(address);
  if (password !== null && (password.length < 12 || password.length > 128))
    invalid('password', '비밀번호는 12~128자로 입력하십시오.');
  const salt = randomBytes(16).toString('hex');
  const hash = password === null ? null : salt + ':' + (await staffHash(password, salt)).toString('hex');
  transaction(db, () => {
    const account = hash ? user(db, email) : db.prepare('SELECT id FROM users WHERE email=?').get(email);
    if (!account) return;
    db.prepare("DELETE FROM sessions WHERE user_id=? AND portal='operator'").run(account.id);
    audit(db, null, hash ? 'staff.provision' : 'staff.revoke', account.id);
    if (!hash) db.prepare('DELETE FROM staff WHERE user_id=?').run(account.id);
    else {
      const added = db
        .prepare('INSERT OR IGNORE INTO staff(user_id,password_hash) VALUES(?,?)')
        .run(account.id, hash);
      if (added.changes) {
        db.prepare("INSERT INTO staff_roles VALUES(?,'review')").run(account.id);
        announceUnseen(db, account.id, ['review']);
      } else
        db.prepare('UPDATE staff SET password_hash=?,auth_revision=auth_revision+1 WHERE user_id=?').run(
          hash,
          account.id,
        );
    }
  });
}

function portalOf(value) {
  if (!['customer', 'operator'].includes(value)) invalid('portal');
  return value;
}

function sessionDigest(req, portal) {
  const cookie = req.headers.cookie
    ?.split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith('bnp_' + portal + '='));
  return digest(cookie?.split('=')[1] ?? '');
}

function cookie(portal, token, seconds, secure) {
  return 'bnp_' + portal + '=' + token + '; HttpOnly; SameSite=Strict; Path=/api/v1; Max-Age=' + seconds + (secure ? '; Secure' : '');
}

function denied() {
  throw new Problem(401, 'auth_failed', '인증 정보가 일치하지 않거나 만료되었습니다. 다시 확인하십시오.');
}

export function authenticate(db, req, portal) {
  const account = db
    .prepare(
      `SELECT u.id,u.email FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.digest=? AND s.portal=? AND s.expires>? AND (s.portal='customer' OR EXISTS
    (SELECT 1 FROM staff WHERE user_id=s.user_id))`,
    )
    .get(sessionDigest(req, portal), portal, Date.now());
  if (!account) throw new Problem(401, 'login_required', '다시 로그인하십시오.');
  return account;
}

export function authService(db, mailbox, secure = false) {
  // Short-lived challenges are not persisted across a server restart.
  const pending = new Map();
  const sent = new Map();
  const minute = 60000;
  const lookup = db.prepare(
    'SELECT password_hash,auth_revision FROM staff JOIN users ON user_id=id WHERE email=?',
  );
  let checkingPasswords = 0;
  function remove(id) {
    pending.delete(id);
    mailbox.expire?.('login-' + id);
  }
  function cleanup() {
    const now = Date.now();
    for (const [id, c] of pending) if (c.expires <= now) remove(id);
    for (const [key, times] of sent) if (times.at(-1) <= now - 10 * minute) sent.delete(key);
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(now);
  }
  function limit(key, max, window) {
    const now = Date.now();
    const recent = (sent.get(key) ?? []).filter((t) => t > now - window);
    if (recent.length >= max)
      throw new Problem(429, 'rate_limited', '인증 요청이 많습니다. 잠시 후 다시 시도하십시오.');
    sent.set(key, [...recent, now]);
  }
  async function issue(body, address) {
    only(body, ['email', 'portal', 'replaceChallenge']);
    const portal = portalOf(body.portal);
    const email = emailOf(body.email);
    limit(portal + ':' + email + ':' + address, 5, 10 * minute);
    limit(portal + ':' + email, 15, 10 * minute);
    limit('address:' + address, 50, minute);
    limit('total', 500, minute);
    const challengeId = randomUUID();
    const staff = portal === 'operator' ? lookup.get(email) : null;
    if (portal === 'customer' || staff) {
      const previous = pending.get(body.replaceChallenge);
      const code = String(randomInt(100000000)).padStart(8, '0');
      const challenge = {
        email,
        portal,
        hash: digest(code),
        staffHash: staff?.password_hash,
        revision: staff?.auth_revision,
        expires: Date.now() + 5 * minute,
        attempts: 0,
        accepted: false,
      };
      pending.set(challengeId, challenge);
      try {
        await mailbox.send({
          id: 'login-' + challengeId,
          to: email,
          subject: '[BLT & Partners] CES 2027 ' + (staff ? '운영자' : '고객') + ' 로그인 인증',
          body: '인증번호 ' + code + '\n5분 이내에 한 번 사용할 수 있습니다.\n본인이 요청한 경우에만 로그인 화면에 입력하십시오.',
        });
        if (previous?.email === email && previous.portal === portal) remove(body.replaceChallenge);
        challenge.accepted = true;
      } catch {
        remove(challengeId);
        throw new Problem(503, 'mail_unavailable', '인증번호를 보내지 못했습니다. 잠시 후 다시 요청하십시오.');
      }
    }
    return { challengeId };
  }
  async function verify(req, res, body) {
    only(body, ['portal', 'challengeId', 'code', 'password']);
    const portal = portalOf(body.portal);
    const c = pending.get(body.challengeId);
    if (!c?.accepted || c.portal !== portal || c.expires <= Date.now()) denied();
    if (
      typeof body.code !== 'string' ||
      !/^\d{8}$/.test(body.code) ||
      !timingSafeEqual(Buffer.from(digest(body.code)), Buffer.from(c.hash))
    ) {
      if (++c.attempts >= 5) remove(body.challengeId);
      denied();
    }
    if (portal === 'operator' && checkingPasswords >= 2)
      throw new Problem(503, 'login_busy', '로그인 요청이 많습니다. 잠시 후 다시 시도하십시오.');
    remove(body.challengeId);
    if (portal === 'operator') {
      if (typeof body.password !== 'string' || body.password.length > 128) denied();
      const [salt, hash] = c.staffHash.split(':');
      checkingPasswords++;
      try {
        if (!timingSafeEqual(await staffHash(body.password, salt), Buffer.from(hash, 'hex'))) denied();
      } finally {
        checkingPasswords--;
      }
    }
    for (const [id, other] of pending)
      if (other.email === c.email && other.portal === portal) remove(id);
    const token = randomBytes(32).toString('hex');
    const seconds = portal === 'customer' ? 8 * 3600 : 3600;
    transaction(db, () => {
      if (portal === 'operator') {
        const current = lookup.get(c.email);
        if (
          current?.password_hash !== c.staffHash ||
          current?.auth_revision !== c.revision ||
          c.expires <= Date.now()
        )
          denied();
      }
      const account = user(db, c.email);
      if (portal === 'operator') audit(db, account.id, 'operator.login');
      db.prepare('DELETE FROM sessions WHERE digest=?').run(sessionDigest(req, portal));
      db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(
        digest(token),
        account.id,
        portal,
        Date.now() + seconds * 1000,
      );
    });
    res.setHeader('Set-Cookie', cookie(portal, token, seconds, secure));
    return { ok: true };
  }
  function logout(req, res, body) {
    only(body, ['portal']);
    const portal = portalOf(body.portal);
    db.prepare('DELETE FROM sessions WHERE digest=?').run(sessionDigest(req, portal));
    res.setHeader('Set-Cookie', cookie(portal, '', 0, secure));
    return { ok: true };
  }
  return {
    issue,
    verify,
    logout,
    cleanup,
    close: () => {
      for (const id of pending.keys()) remove(id);
    },
  };
}

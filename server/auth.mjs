import { randomBytes, randomInt, randomUUID, createHash, timingSafeEqual, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { invalid, only, Problem, transaction } from './database.mjs';

import { roleNames } from '../src/api/contracts.ts';

export function staffRoles(db, id) {
  if (!db.prepare('SELECT 1 FROM staff WHERE user_id=?').get(id)) return [];
  const permissions = db.prepare('SELECT role FROM staff_roles WHERE user_id=?').all(id);
  return permissions.length ? permissions.map((row) => row.role) : ['review'];
}

export function requireRole(account, ...roles) {
  if (!roles.some((role) => account.roles?.includes(role)))
    throw new Problem(403, 'forbidden', '해당 업무에 대한 권한이 없습니다.');
}

export function setRoles(db, address, roles) {
  if (!roles.length || !roles.every((role) => Object.hasOwn(roleNames, role)))
    invalid('roles', '권한 이름을 확인하십시오.');
  transaction(db, () => {
    const staff = db
      .prepare('SELECT u.id FROM users u JOIN staff s ON u.id=s.user_id WHERE u.email=?')
      .get(emailOf(address));
    if (!staff) invalid('email', '먼저 운영자를 등록하십시오.');
    db.prepare('DELETE FROM staff_roles WHERE user_id=?').run(staff.id);
    for (const role of new Set(roles)) db.prepare('INSERT INTO staff_roles VALUES(?,?)').run(staff.id, role);
    db.prepare("DELETE FROM sessions WHERE user_id=? AND portal='operator'").run(staff.id);
  });
}

const derive = promisify(scrypt);
const digest = (value) => createHash('sha256').update(value).digest('hex');
const staffHash = (password, salt) =>
  derive(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 });

export function emailOf(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 180 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email))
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
    if (!hash) db.prepare('DELETE FROM staff WHERE user_id=?').run(account.id);
    else
      db.prepare(
        'INSERT INTO staff VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET password_hash=excluded.password_hash',
      ).run(account.id, hash);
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

function cookie(portal, token, seconds) {
  return 'bnp_' + portal + '=' + token + '; HttpOnly; SameSite=Strict; Path=/api/v1; Max-Age=' + seconds;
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

export function authService(db, mailbox) {
  // Short-lived challenges are not persisted across a server restart.
  const pending = new Map();
  const sent = new Map();
  const minute = 60000;
  const lookup = db.prepare('SELECT password_hash FROM staff JOIN users ON user_id=id WHERE email=?');
  function remove(id) {
    pending.delete(id);
    mailbox.expire('login-' + id);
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
  function issue(body) {
    only(body, ['email', 'portal']);
    const portal = portalOf(body.portal);
    const email = emailOf(body.email);
    limit('local', 50, minute);
    limit(portal + ':' + email, 5, 10 * minute);
    const challengeId = randomUUID();
    const staff = portal === 'operator' ? lookup.get(email) : null;
    if (portal === 'customer' || staff) {
      for (const [id, c] of pending) if (c.email === email && c.portal === portal) remove(id);
      const code = String(randomInt(100000000)).padStart(8, '0');
      mailbox.send({
        id: 'login-' + challengeId,
        to: email,
        subject: 'CES 2027 ' + (staff ? '운영자' : '고객') + ' 인증',
        body: '인증번호 ' + code + '\n5분 이내에 한 번 사용할 수 있습니다.',
      });
      pending.set(challengeId, {
        email,
        portal,
        hash: digest(code),
        staffHash: staff?.password_hash,
        expires: Date.now() + 5 * minute,
        attempts: 0,
      });
    }
    return { challengeId };
  }
  async function verify(req, res, body) {
    only(body, ['portal', 'challengeId', 'code', 'password']);
    const portal = portalOf(body.portal);
    const c = pending.get(body.challengeId);
    if (!c || c.portal !== portal || c.expires <= Date.now()) denied();
    if (
      typeof body.code !== 'string' ||
      !/^\d{8}$/.test(body.code) ||
      !timingSafeEqual(Buffer.from(digest(body.code)), Buffer.from(c.hash))
    ) {
      if (++c.attempts >= 5) remove(body.challengeId);
      denied();
    }
    remove(body.challengeId);
    if (portal === 'operator') {
      if (typeof body.password !== 'string' || body.password.length > 128) denied();
      const [salt, hash] = c.staffHash.split(':');
      if (!timingSafeEqual(await staffHash(body.password, salt), Buffer.from(hash, 'hex'))) denied();
    }
    const token = randomBytes(32).toString('hex');
    const seconds = portal === 'customer' ? 8 * 3600 : 3600;
    transaction(db, () => {
      if (portal === 'operator' && lookup.get(c.email)?.password_hash !== c.staffHash) denied();
      const account = user(db, c.email);
      db.prepare('DELETE FROM sessions WHERE digest=?').run(sessionDigest(req, portal));
      db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(
        digest(token),
        account.id,
        portal,
        Date.now() + seconds * 1000,
      );
    });
    res.setHeader('Set-Cookie', cookie(portal, token, seconds));
    return { ok: true };
  }
  function logout(req, res, body) {
    only(body, ['portal']);
    const portal = portalOf(body.portal);
    db.prepare('DELETE FROM sessions WHERE digest=?').run(sessionDigest(req, portal));
    res.setHeader('Set-Cookie', cookie(portal, '', 0));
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

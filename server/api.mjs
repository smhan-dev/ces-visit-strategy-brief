import { websiteLookup } from './website.mjs';
import { isIP } from 'node:net';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { apiRoot } from '../src/api/contracts.ts';
import { audit, openDatabase, Problem, dataPath } from './database.mjs';
import { authenticate, authService, staffRoles, requireRole, uncoveredWork } from './auth.mjs';
import { application, current, listApplications, mutate, retry } from './applications.mjs';
import { eventReview } from './event-review.mjs';
import { createPlanPool } from './plan-pool.mjs';
import { saveVersion, history } from './plans.mjs';
import { crm } from './crm.mjs';
import { deliverPending, localMailbox } from './mail.mjs';

async function readBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    throw new Problem(415, 'json_required', 'JSON 요청이 필요합니다.');
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 65536) throw new Problem(413, 'large', '신청서의 입력 길이를 줄여 주십시오.');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {}
  throw new Problem(400, 'bad_json', '요청 내용을 확인하십시오.');
}

// HTTPS terminates at a same-host proxy. It must preserve Host and replace X-Real-IP.
export function createApi(directory = dataPath, mail, publicOrigin = '', privacyUrl = '', retention = '') {
  let privacy;
  if (privacyUrl) {
    const url = URL.parse(privacyUrl);
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.href.length > 500)
      throw new Error('공개 개인정보 처리방침의 HTTPS 주소를 확인하십시오.');
    privacy = url.href;
  }
  const consent = {
    version: 'ces-2027-v1',
    retention: retention.trim() || (publicOrigin ? '' : '가상 정보 검수 종료 시까지'),
    policy: privacy ?? '',
  };
  let publicHost;
  if (publicOrigin) {
    if (!mail || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(publicOrigin) ||
        new URL(publicOrigin).origin !== publicOrigin)
      throw new Error('운영 주소와 메일 설정을 확인하십시오.');
    publicHost = new URL(publicOrigin).host;
  }
  function acceptsHost(req) {
    return req.headers.host === (publicHost ?? '127.0.0.1:' + req.socket.localPort);
  }

  const db = openDatabase(directory);
  try {
    mail ??= localMailbox(directory);
  } catch (error) {
    db.close();
    throw error;
  }
  const databaseFile = join(directory, 'applications.sqlite');
  const original = statSync(databaseFile);
  function requireStorage() {
    try {
      const actual = statSync(databaseFile);
      if (actual.ino === original.ino && actual.dev === original.dev && actual.size > 0) return;
    } catch {}
    throw new Problem(503, 'storage_unavailable', '저장소를 확인하고 있습니다. 잠시 후 다시 시도하십시오.');
  }
  const auth = authService(db, mail, !!publicHost);
  const pool = createPlanPool();
  const lookupWebsite = websiteLookup();
  let sending;
  function flush() {
    if (sending) return sending;
    sending = Promise.resolve().then(() => {
      requireStorage();
      return deliverPending(db, mail, Date.now(), publicOrigin);
    }).catch(() => {
      console.error('메일 처리 보류 · 저장소 상태를 확인하십시오.');
    }).finally(() => {
      sending = undefined;
    });
    return sending;
  }
  const timer = setInterval(() => {
    flush();
    try {
      auth.cleanup();
    } catch {
      console.error('만료된 인증 정보 정리 실패');
    }
  }, 5000);
  timer.unref();
  async function route(req, res) {
    if (!req.url.startsWith(apiRoot + '/')) throw new Problem(404, 'unknown', '요청 경로를 확인하십시오.');
    const path = req.url.split('?')[0].slice(apiRoot.length);
    const post = req.method === 'POST';
    if (post && req.headers.origin !== (publicOrigin || 'http://' + req.headers.host))
      throw new Problem(403, 'origin', '현재 사이트에서 다시 요청하십시오.');
    if (!post && req.method !== 'GET') throw new Problem(405, 'method', '지원하지 않는 요청입니다.');
    const body = post ? await readBody(req) : null;
    requireStorage();
    let address;
    if ((!post && path === '/health') || (post && path === '/auth/otp')) {
      address = publicHost ? req.headers['x-real-ip'] : req.socket.remoteAddress;
      if (typeof address !== 'string' || !isIP(address) || (publicHost && req.socket.remoteAddress !== '127.0.0.1'))
        throw new Problem(403, 'proxy', '접속 경로 설정을 확인할 수 없습니다.');
    }
    if (!post && path === '/health') {
      db.prepare('SELECT id FROM applications LIMIT 1').get();
      return { ready: true };
    }
    if (post && path === '/auth/otp') {
      return auth.issue(body, address);
    }
    if (post && path === '/auth/verify') return auth.verify(req, res, body);
    if (post && path === '/auth/logout') return auth.logout(req, res, body);

    const admin = path.startsWith('/admin/');
    const user = authenticate(db, req, admin ? 'operator' : 'customer');
    const recheck = () => {
      requireStorage();
      return authenticate(db, req, admin ? 'operator' : 'customer');
    };
    if (post && path === '/profile/website') return lookupWebsite(user,body);
    if (path === '/plans')
      return post ? saveVersion(db, user, body, pool.calculate, recheck) : history(db, user);
    if (admin) {
      user.roles = staffRoles(db, user.id);
      if (!user.roles.length) throw new Problem(403, 'forbidden', '운영 권한을 확인하십시오.');
      // Log access attempts by account and opaque record ID, never free text or auth material.
      const route = path.match(
        /^\/admin\/(applications|consultations|investments|companies|event-changes)(?:\/([a-f0-9-]{36}))?(?:\/(handoff|retry|decisions|preview|verify|decision))?$/,
      );
      if (route)
        audit(
          db,
          user.id,
          (post ? 'submit.' : 'read.') + route[1] + (route[3] ? '.' + route[3] : ''),
          route[2] ?? null,
        );
      if (path === '/admin/event-changes' || path.startsWith('/admin/event-changes/')) {
        requireRole(user, 'data');
        return eventReview(db, user, path, body, recheck);
      }
      if (!post && path === '/admin/session') {
        const failedNotices = db.prepare("SELECT count(*) AS n FROM inbox_notices WHERE recipient=? AND state='failed'").get(user.id).n;
        return { ...user, uncovered: uncoveredWork(db), failedNotices };
      }
      if (post && path === '/admin/notices/retry') {
        const queued = db.prepare(
          "UPDATE inbox_notices SET state='pending', attempts=0, due=0 WHERE recipient=? AND state='failed'",
        ).run(user.id).changes;
        audit(db, user.id, 'retry.own-notices', null);
        if (queued) void flush();
        return { queued };
      }
      if (path.startsWith('/admin/applications')) requireRole(user, 'review');
    }
    if (/^\/(admin\/)?(plans|consultations|companies|investments)(\/|$)/.test(path)) {
      return crm(db, user, path, body);
    }
    if (!post && path === '/me') {
      const app = current(db, user);
      const hasSavedPlans = !!app && !!db.prepare('SELECT 1 FROM plan_versions WHERE application_id=? LIMIT 1').get(app.id);
      return { ...user, consent, hasSavedPlans, application: app ? application(db, user, app.id) : null };
    }
    if (!post && path === '/access') {
      const app = current(db, user);
      if (app?.status !== 'approved')
        throw new Problem(403, 'approval_required', '신청 상태를 확인하십시오.');
      return { applicationId: app.id, version: app.version, profile: JSON.parse(app.profile) };
    }
    if (!post && path === '/admin/applications') {
      const result = { email: user.email, items: listApplications(db) };
      if (user.roles.includes('assign') || user.roles.includes('consult')) {
        result.newConsultations = db.prepare(
          `SELECT COUNT(*) AS n FROM consultations c
           LEFT JOIN case_events e ON e.rowid=(SELECT rowid FROM case_events
             WHERE consultation_id=c.id ORDER BY revision DESC LIMIT 1)
           WHERE (e.stage IS NULL OR e.stage='new') AND (? OR e.owner_id=?)`,
        ).get(Number(user.roles.includes('assign')), user.id).n;
      }
      return result;
    }
    const key = req.headers['idempotency-key'];
    const customer = path.match(/^\/applications\/([a-f0-9-]{36})\/(versions|withdraw)$/);
    const review = path.match(/^\/admin\/applications\/([a-f0-9-]{36})(?:\/(decisions|retry))?$/);
    if (!post && review && !review[2]) return application(db, user, review[1], true);
    if (post && (path === '/applications' || customer || review?.[2])) {
      let id;
      if (review?.[2] === 'retry') {
        id = review[1];
        retry(db, id, body);
      } else {
        id = mutate(
          db,
          user,
          customer?.[1] ?? review?.[1] ?? null,
          customer?.[2] ?? review?.[2] ?? 'create',
          body,
          key,
          consent,
        );
      }
      if (publicHost) void flush();
      else await flush();
      return application(db, user, id, admin);
    }
    throw new Problem(404, 'unknown', '요청 경로를 확인하십시오.');
  }

  async function handle(req, res) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (!acceptsHost(req)) throw new Problem(403, 'host', '접속 주소를 확인하십시오.');
      const payload = await route(req, res);
      res.end(JSON.stringify(payload));
    } catch (err) {
      const sqlite = err?.code === 'ERR_SQLITE_ERROR';
      const problem = sqlite
        ? new Problem(503, 'storage_unavailable', '저장소가 응답하지 않습니다. 잠시 후 다시 시도하십시오.')
        : err instanceof Problem
          ? err
          : new Problem(500, 'internal', '요청을 처리하지 못했습니다. 잠시 후 다시 확인하십시오.');
      if (problem.status === 503) res.setHeader('Retry-After', '2');
      if (problem.status >= 500) console.error('운영 API 처리 실패', problem.status, problem.code);
      res.writeHead(problem.status);
      res.end(JSON.stringify({ code: problem.code, message: problem.message, field: problem.field }));
    }
  }
  return {
    handle,
    acceptsHost,
    privacy,
    uncovered: () => uncoveredWork(db),
    async close() {
      clearInterval(timer);
      pool.close();
      if (sending) await sending;
      try {
        auth.close();
      } finally {
        db.close();
      }
    },
  };
}

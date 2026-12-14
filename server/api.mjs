import { apiRoot } from '../src/api/contracts.ts';
import { openDatabase, Problem, dataPath } from './database.mjs';
import { authenticate, authService, staffRoles, requireRole } from './auth.mjs';
import { application, current, listApplications, mutate, retry } from './applications.mjs';
import { eventReview } from './event-review.mjs';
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

export function createApi(directory = dataPath, mail = localMailbox(directory)) {
  const db = openDatabase(directory);
  const auth = authService(db, mail);
  function flush() {
    try {
      deliverPending(db, mail);
    } catch {
      console.error('메일 처리 보류 · 저장소 상태를 확인하십시오.');
    }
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
    if (post && req.headers.origin !== 'http://' + req.headers.host)
      throw new Problem(403, 'origin', '현재 사이트에서 다시 요청하십시오.');
    if (!post && req.method !== 'GET') throw new Problem(405, 'method', '지원하지 않는 요청입니다.');
    const body = post ? await readBody(req) : null;
    if (post && path === '/auth/otp') return auth.issue(body);
    if (post && path === '/auth/verify') return auth.verify(req, res, body);
    if (post && path === '/auth/logout') return auth.logout(req, res, body);

    const admin = path.startsWith('/admin/');
    const user = authenticate(db, req, admin ? 'operator' : 'customer');
    if (admin) {
      user.roles = staffRoles(db, user.id);
      if (path === '/admin/event-changes' || path.startsWith('/admin/event-changes/')) {
        requireRole(user, 'data');
        return eventReview(db, user, path, body);
      }
      if (!post && path === '/admin/session') return user;
      if (path.startsWith('/admin/applications')) requireRole(user, 'review');
    }
    if (/^\/(admin\/)?(plans|consultations|companies|investments)(\/|$)/.test(path)) {
      return crm(db, user, path, body);
    }
    if (!post && path === '/me') {
      const app = current(db, user);
      return { ...user, application: app ? application(db, user, app.id) : null };
    }
    if (!post && path === '/access') {
      const app = current(db, user);
      if (app?.status !== 'approved')
        throw new Problem(403, 'approval_required', '신청 상태를 확인하십시오.');
      return { applicationId: app.id, version: app.version, profile: JSON.parse(app.profile) };
    }
    if (!post && path === '/admin/applications') return { email: user.email, items: listApplications(db) };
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
        );
      }
      flush();
      return application(db, user, id, admin);
    }
    throw new Problem(404, 'unknown', '요청 경로를 확인하십시오.');
  }

  async function handle(req, res) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (req.headers.host !== '127.0.0.1:' + req.socket.localPort)
        throw new Problem(403, 'host', '로컬 주소를 확인하십시오.');
      const payload = await route(req, res);
      res.end(JSON.stringify(payload));
    } catch (err) {
      const problem =
        err instanceof Problem
          ? err
          : new Problem(500, 'internal', '요청을 처리하지 못했습니다. 잠시 후 다시 확인하십시오.');
      res.writeHead(problem.status);
      res.end(JSON.stringify({ code: problem.code, message: problem.message, field: problem.field }));
    }
  }
  return {
    handle,
    close() {
      clearInterval(timer);
      auth.close();
      db.close();
    },
  };
}

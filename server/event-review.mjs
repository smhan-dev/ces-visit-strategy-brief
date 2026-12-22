import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { catalog, hash, proposedChange } from './event-catalog.mjs';
import { invalid, only, Problem, transaction } from './database.mjs';
import { staffRoles } from './auth.mjs';

const previewPath = fileURLToPath(new URL('./event-preview.mjs', import.meta.url));
let running = false;
function conflict() {
  throw new Problem(
    409,
    'conflict',
    '기준 자료나 검토 상태가 바뀌었습니다. 최신 목록에서 다시 확인하십시오.',
  );
}

async function preview(change) {
  if (running) throw new Problem(429, 'busy', '다른 변경을 대조하는 중입니다. 잠시 후 다시 시도하십시오.');
  running = true;
  try {
    const task = promisify(execFile)(process.execPath, [previewPath], {
      timeout: 30000,
      env: {},
      maxBuffer: 1024 * 1024,
    });
    task.child.stdin.on('error', () => {});
    task.child.stdin.end(JSON.stringify(change));
    const { stdout } = await task;
    return JSON.parse(stdout);
  } catch (error) {
    if (error.killed || error.code === 75)
      throw new Problem(503, 'preview_timeout', '행사 자료 대조가 지연되고 있습니다. 잠시 후 다시 시도하십시오.');
    throw new Problem(
      422,
      'inconsistent',
      '자료 생성 또는 일정 대조에 실패했습니다. 관련 장소·이동·회차 근거를 데이터 담당자와 함께 확인하십시오.',
    );
  } finally {
    running = false;
  }
}

function impact(db, proposal) {
  const { target, version } = proposal;
  // Count potential matches only. Never return a person's identity, brief, plan or case ID.
  const stored = db.prepare('SELECT snapshot FROM plan_versions').iterate();
  let count = 0,
    earlier = 0;
  for (const entry of stored) {
    const record = JSON.parse(entry.snapshot);
    if (!Object.entries(version).every(([key, value]) => record.release?.[key] === value)) {
      earlier++;
      continue;
    }
    const hit =
      target.kind === 'price'
        ? record.registrationDate <= target.id && (!proposal.from || record.registrationDate >= proposal.from)
        : record.stops.some((s) =>
            ['session', 'track'].includes(target.kind)
              ? s.occurrenceId === target.id
              : s.companyIds?.includes(target.id),
          );
    if (hit) count++;
  }
  return { count, earlier };
}

export function matchesRelease(state, proposal, comparison, version, reflects) {
  return (
    state === 'approved' &&
    version.editionId === proposal.version.editionId &&
    version.ledger !== proposal.version.ledger &&
    version.snapshot !== proposal.version.snapshot &&
    (reflects && (proposal.target?.kind !== 'role' || proposal.roleScope)
      ? reflects(proposal)
      : version.snapshot === comparison.after.snapshot)
  );
}

function report(db, user, version, reflects) {
  return db
    .prepare(
      `SELECT e.*,u.email AS creator,r.email AS examiner FROM event_changes e
    JOIN users u ON u.id=e.author LEFT JOIN users r ON r.id=e.reviewer ORDER BY e.rowid DESC`,
    )
    .all()
    .map((entry) => {
      const proposal = JSON.parse(entry.proposal);
      const comparison = JSON.parse(entry.comparison);
      return {
        id: entry.id,
        author: entry.creator,
        own: entry.author === user.id,
        createdAt: entry.created_at,
        proposal,
        comparison,
        state: entry.state,
        reason: entry.reason,
        reviewer: entry.examiner,
        reviewedAt: entry.reviewed_at,
        verifiedAt: entry.verified_at,
        release: entry.release ? JSON.parse(entry.release) : null,
        stale: hash(proposal.version) !== hash(version),
        canVerify: matchesRelease(entry.state, proposal, comparison, version, reflects),
        impact: impact(db, proposal),
      };
    });
}

function authorized(db, user) {
  if (!staffRoles(db, user.id).includes('data'))
    throw new Problem(403, 'forbidden', '행사 검토 권한을 확인하십시오.');
}

export async function eventReview(db, user, path, body, recheck) {
  const prefix = '/admin/event-changes';
  const { rows, version, trackNames, reflects } = await catalog();
  recheck();
  authorized(db, user);
  if (!body && path === prefix) {
    return {
      version,
      trackNames,
      rows: rows.map(({ example, ...row }) => row),
      changes: report(db, user, version, reflects),
    };
  }
  if (body && (path === prefix || path === prefix + '/preview')) {
    only(body, ['key', 'version', 'after', 'action', 'source', 'section', 'checked', 'reason', 'previewId']);
    const row = rows.find((r) => r.key === body.key);
    if (!row || !body.version || hash(body.version) !== hash(version)) conflict();
    const proposal = { ...proposedChange(row, body, version), example: row.example, from: row.from };
    const comparison = await preview(proposal);
    recheck();
    authorized(db, user);
    const previewId = hash([proposal, comparison]);
    if (path.endsWith('/preview')) return { comparison, previewId, impact: impact(db, proposal) };
    if (body.previewId !== previewId) conflict();
    return transaction(db, () => {
      const previous = db
        .prepare("SELECT * FROM event_changes WHERE target=? AND state IN ('pending','approved')")
        .all(row.key);
      for (const record of previous) {
        const old = JSON.parse(record.proposal);
        if (hash(old.version) !== hash(version)) continue;
        if (record.author === user.id && record.proposal === JSON.stringify(proposal))
          return { id: record.id };
        conflict();
      }
      if (previous.some((r) => r.state === 'pending')) conflict();
      const id = randomUUID();
      db.prepare(
        "INSERT INTO event_changes(id,author,created_at,target,proposal,comparison,state) VALUES(?,?,?,?,?,?,'pending')",
      ).run(
        id,
        user.id,
        new Date().toISOString(),
        row.key,
        JSON.stringify(proposal),
        JSON.stringify(comparison),
      );
      return { id };
    });
  }
  const match = path.match(/^\/admin\/event-changes\/([a-f0-9-]{36})\/(decision|handoff|verify)$/);
  if (!match) throw new Problem(404, 'not_found', '검토 요청을 확인하십시오.');
  return transaction(db, () => {
    const row = db.prepare('SELECT * FROM event_changes WHERE id=?').get(match[1]);
    if (!row) conflict();
    const proposal = JSON.parse(row.proposal);
    const comparison = JSON.parse(row.comparison);
    const same = hash(proposal.version) === hash(version);
    const now = new Date().toISOString();
    if (!body && match[2] === 'handoff') {
      if (row.state !== 'approved' || !same) conflict();
      return { changeId: row.id, approvedAt: row.reviewed_at, proposal, comparison };
    }
    if (!body) invalid('body');
    if (match[2] === 'verify') {
      only(body, []);
      if (!matchesRelease(row.state, proposal, comparison, version, reflects)) conflict();
      db.prepare("UPDATE event_changes SET state='verified',verified_at=?,release=? WHERE id=?").run(
        now,
        JSON.stringify(version),
        row.id,
      );
      return { ok: true };
    }
    if (match[2] !== 'decision' || row.state !== 'pending') conflict();
    only(body, ['decision', 'reason']);
    const { decision, reason } = body;
    if (!['approved', 'returned', 'cancelled'].includes(decision)) invalid('decision');
    if ((row.author === user.id) !== (decision === 'cancelled'))
      throw new Problem(403, 'forbidden', '작성자와 승인자를 분리하십시오.');
    if (decision === 'approved' && !same) conflict();
    if (typeof reason !== 'string' || !reason.trim() || reason.length > 500)
      invalid('reason', '처리 사유를 입력하십시오.');
    db.prepare('UPDATE event_changes SET state=?,reviewer=?,reviewed_at=?,reason=? WHERE id=?').run(
      decision,
      decision === 'cancelled' ? null : user.id,
      now,
      reason.trim(),
      row.id,
    );
    return { ok: true };
  });
}

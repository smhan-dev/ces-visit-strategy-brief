import { readdirSync, statSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { statusNames } from '../src/api/contracts.ts';
import { transaction } from './database.mjs';

// This local transport has no HTTP reader. Only the owner of the computer can open the mailbox.
export function localMailbox(directory) {
  const path = join(directory, 'mail');
  mkdirSync(path, { recursive: true, mode: 0o700 });
  for (const filename of readdirSync(path)) {
    if (
      /^login-[0-9a-f-]{36}\.txt$/.test(filename) &&
      Date.now() - statSync(join(path, filename)).mtimeMs > 300000
    )
      rmSync(join(path, filename), { force: true });
  }
  return {
    send({ id, to, subject, body }) {
      const temporary = join(path, randomUUID() + '.tmp');
      try {
        writeFileSync(temporary, ['받는 사람  ' + to, '제목  ' + subject, '', body].join('\n'), {
          flag: 'wx',
          mode: 0o600,
        });
        renameSync(temporary, join(path, id + '.txt'));
      } finally {
        rmSync(temporary, { force: true });
      }
    },
    expire(id) {
      rmSync(join(path, id + '.txt'), { force: true });
    },
  };
}

// Opt-in delivery. Do not fall back to the development mailbox on a public host.
export function resendMailbox(from, key, sendRequest = fetch) {
  if (!from || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(from) || !key || /\s/.test(key))
    throw new Error('발신 주소와 메일 인증 설정을 확인하십시오.');
  return {
    async send({ id, to, subject, body }) {
      const response = await sendRequest('https://api.resend.com/emails', {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + key,
          'Idempotency-Key': id,
        },
        body: JSON.stringify({ from, to: [to], subject, text: body }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok || !(await response.json()).id) throw new Error('메일 발송 접수를 확인하지 못했습니다.');
    },
  };
}

export async function deliverPending(db, mailbox, now = Date.now()) {
  const pending = db.prepare(
    "SELECT application_id,revision FROM outbox WHERE delivery='pending' AND due<=? ORDER BY due LIMIT 50",
  ).all(now);
  for (const { application_id: id, revision } of pending) {
    // Reuse due as a short lease. An interrupted send becomes eligible again with the same message ID.
    const lease = Math.max(now, Date.now()) + 60000;
    const row = transaction(db, () => {
      const job = db.prepare(
        `SELECT o.attempts,u.email,e.status,a.revision FROM outbox o
        JOIN applications a ON a.id=o.application_id JOIN users u ON u.id=a.owner_id
        JOIN events e ON e.application_id=o.application_id AND e.revision=o.revision
        WHERE o.application_id=? AND o.revision=? AND o.delivery='pending' AND o.due<=?`,
      ).get(id, revision, now);
      if (!job) return;
      if (job.revision !== revision) {
        db.prepare("UPDATE outbox SET delivery='superseded' WHERE application_id=? AND revision=?").run(id, revision);
        return;
      }
      db.prepare('UPDATE outbox SET due=? WHERE application_id=? AND revision=?').run(lease, id, revision);
      return job;
    });
    if (!row) continue;
    let delivery = 'sent';
    const attempt = row.attempts + 1;
    try {
      await mailbox.send({
        id: 'decision-' + id + '-' + revision,
        to: row.email,
        subject: '[BLT & Partners] CES 2027 · ' + statusNames[row.status],
        body:
          '이용 신청 상태가 변경되었습니다.\n' +
          (row.status === 'approved' ? '방문 계획을 작성할 수 있습니다.\n' : '') +
          '신청한 업무 이메일로 다시 로그인하여 내용을 확인하십시오.\nBNP CES 방문 계획 → 이용 신청',
      });
    } catch {
      delivery = attempt >= 3 ? 'failed' : 'pending';
    }
    // A new decision can supersede this revision while the network request is in flight.
    const finished = Math.max(now, Date.now());
    db.prepare(
      `UPDATE outbox SET attempts=?,delivery=?,due=?,sent_at=?
       WHERE application_id=? AND revision=? AND delivery='pending' AND due=?`,
    ).run(attempt, delivery, finished + 30000 * attempt,
      delivery === 'sent' ? new Date(finished).toISOString() : null, id, revision, lease);
  }
}

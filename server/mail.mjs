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

const guidance = {
  pending: '신청서를 접수했습니다. BNP 담당자가 검토한 뒤 이 이메일로 결과를 안내합니다.',
  revise: '신청서에 보완할 내용이 있습니다. 요청 항목과 안내를 확인한 뒤 수정한 신청서를 제출하십시오.',
  hold: '신청서를 추가로 검토하고 있습니다. 현재 안내를 신청 내역에서 확인할 수 있습니다.',
  approved: '이용 신청이 승인되었습니다. 신청 내역에서 방문 목적을 입력하고 CES 방문 계획을 작성할 수 있습니다.',
  rejected: '이번 이용 신청에 대한 검토가 끝났습니다. 신청 내역에서 거절 사유를 확인할 수 있습니다.',
  withdrawn: '이용 신청을 철회했습니다. 다시 이용하려면 신청 내역에서 재신청할 수 있습니다.',
};

export async function deliverPending(db, mailbox, now = Date.now(), publicOrigin = '') {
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
        body: [
          guidance[row.status],
          '신청한 업무 이메일로 로그인하면 최신 상태를 확인할 수 있습니다.',
          publicOrigin ? publicOrigin + '/apply' : 'BNP CES 방문 계획 → 이용 신청',
        ].join('\n\n'),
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

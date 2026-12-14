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

export function deliverPending(db, mailbox, now = Date.now()) {
  // Local file writes are synchronous and repeat-safe by event ID. Network delivery must
  // claim jobs first and acknowledge them after sending, outside a DB transaction.
  const pending = db
    .prepare(
      "SELECT application_id,revision FROM outbox WHERE delivery='pending' AND due<=? ORDER BY due LIMIT 50",
    )
    .all(now);
  for (const { application_id: id, revision } of pending) {
    transaction(db, () => {
      const row = db
        .prepare(
          `SELECT o.attempts,u.email,e.status,a.revision FROM outbox o
        JOIN applications a ON a.id=o.application_id JOIN users u ON u.id=a.owner_id
        JOIN events e ON e.application_id=o.application_id AND e.revision=o.revision
        WHERE o.application_id=? AND o.revision=? AND o.delivery='pending' AND o.due<=?`,
        )
        .get(id, revision, now);
      if (!row) return;
      if (row.revision !== revision) {
        db.prepare("UPDATE outbox SET delivery='superseded' WHERE application_id=? AND revision=?").run(
          id,
          revision,
        );
        return;
      }
      try {
        mailbox.send({
          id: 'decision-' + id + '-' + revision,
          to: row.email,
          subject: '[BLT & Partners] CES 2027 · ' + statusNames[row.status],
          body:
            '이용 신청 상태가 변경되었습니다.\n' +
            (row.status === 'approved' ? '방문 계획을 작성할 수 있습니다.\n' : '') +
            '신청한 업무 이메일로 다시 로그인하여 내용을 확인하십시오.\nBNP CES 방문 계획 → 이용 신청',
        });
      } catch {
        const attempt = row.attempts + 1;
        db.prepare('UPDATE outbox SET attempts=?,delivery=?,due=? WHERE application_id=? AND revision=?').run(
          attempt,
          attempt >= 3 ? 'failed' : 'pending',
          now + 30000 * attempt,
          id,
          revision,
        );
        return;
      }
      db.prepare(
        "UPDATE outbox SET attempts=attempts+1,delivery='sent',sent_at=? WHERE application_id=? AND revision=?",
      ).run(new Date(now).toISOString(), id, revision);
    });
  }
}

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataPath, openDatabase, transaction } from './database.mjs';

// Offline maintenance only. Re-confirm if the record or a follow-up changed after inspection.
export function eraseCustomer(db, id, confirmation) {
  return transaction(db, () => {
    const app = db.prepare('SELECT * FROM applications WHERE id=?').get(id);
    if (!app || app.edition !== 'ces-2027') throw Error('unknown');
    const owner = app.owner_id;
    if (db.prepare('SELECT 1 FROM staff WHERE user_id=?').get(owner) ||
        db.prepare('SELECT 1 FROM companies WHERE owner_id=? AND id<>?').get(owner, app.company_id))
      throw Error('shared account');
    const plans = 'SELECT id FROM plan_versions WHERE application_id=?';
    const cases = 'SELECT id FROM consultations WHERE plan_id IN (' + plans + ')';
    const deals = 'SELECT id FROM investment_requests WHERE consultation_id IN (' + cases + ')';
    const followups = 'consultation_id IN (' + cases + ') OR investment_id IN (' + deals + ')';
    const count = (sql,...args) => db.prepare('SELECT count(*) AS n FROM ' + sql).get(...args).n;
    const counts = {
      submissions: count('submissions WHERE application_id=?',id),
      plans: count('plan_versions WHERE application_id=?',id),
      consultations: count('consultations WHERE plan_id IN (' + plans + ')',id),
      investments: count('investment_requests WHERE consultation_id IN (' + cases + ')',id),
      notes: count('case_events WHERE ' + followups,id,id),
      withdrawn: count('investment_requests WHERE withdrawn_at IS NOT NULL AND consultation_id IN (' + cases + ')',id),
    };
    const check = createHash('sha256').update(JSON.stringify([app,counts])).digest('hex').slice(0,16);
    if (!confirmation) return {counts, check};
    if (confirmation !== check) throw Error('changed');
    const remove = (condition,...args) => db.prepare('DELETE FROM ' + condition).run(...args);
    remove('sessions WHERE user_id=?',owner);
    remove('inbox_notices WHERE recipient=? OR substr(event_key,1,36)=? ' +
      'OR substr(event_key,1,36) IN (' + cases + ') OR event_key IN (' + deals + ')',owner,id,id,id);
    remove('case_events WHERE ' + followups,id,id);
    remove('investment_requests WHERE consultation_id IN (' + cases + ')',id);
    remove('consultations WHERE plan_id IN (' + plans + ')',id);
    for (const table of ['plan_versions','outbox','events','submission_consents','submissions'])
      remove(table+' WHERE application_id=?',id);
    remove('applications WHERE id=?',id);
    remove('companies WHERE id=?',app.company_id);
    remove('users WHERE id=?',owner);
    return {deleted:true, counts};
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [id, flag, confirmation, ...extra] = process.argv.slice(2);
  let db;
  try {
    if (!process.env.BNP_OPERATOR_DATA_DIR || !existsSync(join(dataPath,'applications.sqlite')) ||
        !id || extra.length || (flag !== undefined && (flag !== '--confirm' || !confirmation))) throw Error();
    db = openDatabase();
    db.exec('PRAGMA secure_delete=ON');
    console.log(eraseCustomer(db,id,confirmation));
    if (confirmation) db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {
    console.error('처리할 수 없습니다. 신청 ID, 확인값, 전용 저장소와 겸임 계정 여부를 확인하십시오.');
    process.exitCode=1;
  } finally { db?.close(); }
}

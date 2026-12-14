import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { changeStaff, setRoles } from './auth.mjs';
import { openDatabase, Problem } from './database.mjs';

process.umask(0o077);
const [address, action] = process.argv.slice(2);
const roles = action?.startsWith('--roles=') ? action.slice(8).split(',') : null;
if (!address || !process.stdin.isTTY || (action && action !== '--revoke' && !roles)) {
  console.error(
    '터미널에서 npm run operator:staff -- 이메일 [--revoke 또는 --roles=review,assign,consult,invest,data] 형식으로 실행하십시오.',
  );
  process.exit(1);
}
const db = openDatabase();
const reader = createInterface({
  input: process.stdin,
  terminal: true,
  output: new Writable({
    write(_, encoding, done) {
      done();
    },
  }),
});
async function ask(label) {
  process.stdout.write(label);
  const value = await reader.question('');
  process.stdout.write('\n');
  return value;
}
try {
  let password = null;
  if (!action) {
    password = await ask('운영자 비밀번호 설정 (12~128자)  ');
    if (password !== (await ask('비밀번호 다시 입력  ')))
      throw new Problem(422, 'password', '비밀번호가 일치하지 않습니다.');
  }
  if (roles) {
    setRoles(db, address, roles);
    console.log('업무 권한을 변경했습니다. 다시 로그인하십시오.');
  } else {
    await changeStaff(db, address, password);
    console.log(action ? '운영 권한을 해제했습니다.' : '운영 권한과 비밀번호를 설정했습니다.');
  }
} catch (error) {
  console.error(error instanceof Problem ? error.message : '운영 권한을 변경하지 못했습니다.');
  process.exitCode = 1;
} finally {
  reader.close();
  db.close();
}

import { startServer } from '../scripts/serve.mjs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { resendMailbox } from './mail.mjs';
import { createApi } from './api.mjs';
import { roleNames } from '../src/api/contracts.ts';

process.umask(0o077);
const { BNP_BACKUP_KEY_FILE: key, BNP_BACKUP_DIRECTORY: folder } = process.env;
if ((key || process.env.BNP_PUBLIC_ORIGIN) && typeof process.getuid !== 'function')
  throw new Error('법인 운영 및 자동 백업은 Linux 또는 macOS에서 실행하십시오.');
if (Boolean(key) !== Boolean(folder)) throw new Error('백업 키와 저장 폴더를 모두 지정하십시오.');
const { BNP_PUBLIC_ORIGIN: origin, BNP_MAIL_FROM: from, BNP_RESEND_KEY_FILE: keyFile } = process.env;
if ((origin || from || keyFile) && !(origin && from && keyFile && process.env.BNP_OPERATOR_DATA_DIR))
  throw new Error('법인 서비스의 공개 주소, 전용 데이터 폴더, 발신 주소와 메일 인증 파일을 지정하십시오.');
if (origin && (!process.env.BNP_PRIVACY_URL || !process.env.BNP_RETENTION_NOTICE?.trim()))
  throw new Error('공개 서비스의 개인정보 처리방침 주소와 보유 기간을 설정하십시오.');
const mailbox = origin ? resendMailbox(from, readFileSync(keyFile, 'utf8').trim()) : undefined;
const api = createApi(undefined, mailbox, origin, process.env.BNP_PRIVACY_URL, process.env.BNP_RETENTION_NOTICE);
const server = await startServer(Number(process.env.PORT) || 47827, '127.0.0.1', api);
console.log('신청 및 검토 서버 · ' + (origin || 'http://127.0.0.1:' + server.address().port) + '/apply');
if (!origin) console.log('운영자 · /operator  |  검수용 메일함은 데이터 폴더의 mail에 있습니다.');
const uncovered = api.uncovered();
if (uncovered)
  console.warn('담당 직원 없음 · ' + uncovered.roles.map((role) => roleNames[role]).join(', ') +
    ' · 권한을 등록하기 전에는 해당 접수를 확인할 수 없습니다. 대기 ' + uncovered.waiting + '건');
if (key && folder) {
  let running = false,
    lastDay = '';
  const check = () => {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
    if (running || lastDay === day) return;
    running = true;
    execFile(
      process.execPath,
      [fileURLToPath(new URL('./recovery-cli.mjs', import.meta.url)), 'daily', key, folder],
      { timeout: 10 * 60 * 1000, env: { BNP_OPERATOR_DATA_DIR: process.env.BNP_OPERATOR_DATA_DIR ?? '' } },
      (error) => {
        running = false;
        if (error) console.error('일일 백업 실패 · 저장 경로·키와 디스크 잔여 공간을 확인하십시오.');
        else {
          lastDay = day;
          console.log('일일 백업 검증 완료 · ' + day);
        }
      },
    );
  };
  check();
  const timer = setInterval(check, 15 * 60 * 1000);
  timer.unref();
  server.once('close', () => clearInterval(timer));
} else console.log('일일 백업 미설정');
server.on('close', () => api.close());
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());

import { startServer } from '../scripts/serve.mjs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApi } from './api.mjs';

process.umask(0o077);
const { BNP_BACKUP_KEY_FILE: key, BNP_BACKUP_DIRECTORY: folder } = process.env;
if (Boolean(key) !== Boolean(folder)) throw new Error('백업 키와 저장 폴더를 모두 지정하십시오.');
const api = createApi();
const server = await startServer(Number(process.env.PORT) || 47827, '127.0.0.1', api);
console.log('신청 및 검토 서버 · http://127.0.0.1:' + server.address().port + '/apply');
console.log('운영자 · /operator  |  검수용 메일함은 데이터 폴더의 mail에 있습니다.');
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
} else console.log('일일 백업 미설정 · 검수용 서버입니다.');
server.on('close', () => api.close());
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());

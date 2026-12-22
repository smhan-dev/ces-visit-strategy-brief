import { createKey, createBackup, restoreBackup, dailyBackup } from './recovery.mjs';
import { dataPath, initializeDatabase } from './database.mjs';
process.umask(0o077);
const [command, key, file, target, ...extra] = process.argv.slice(2);
try {
  if (command === 'init' && process.env.BNP_OPERATOR_DATA_DIR && !key) {
    initializeDatabase(dataPath);
    console.log('전용 데이터 폴더와 신청 저장소를 만들었습니다.');
  } else if (command === 'daily' && key && file && !target) {
    await dailyBackup(dataPath, file, key);
    console.log('일일 백업을 확인했습니다.');
  } else if (command === 'key' && key && !file) {
    await createKey(key);
    console.log('소유자 전용 암호화 키를 만들었습니다. 백업과 분리하여 보관하십시오.');
  } else if (command === 'backup' && key && file && !target) {
    await createBackup(dataPath, file, key);
    console.log('암호화와 복원 검증을 완료했습니다.');
  } else if (command === 'restore' && key && file && target && !extra.length) {
    await restoreBackup(file, key, target);
    console.log('새 폴더에서 복구를 검증했습니다. 권한과 철회·미발송 이력을 대조한 뒤 전환하십시오.');
  } else {
    console.error(
      'init (BNP_OPERATOR_DATA_DIR 필요) | key <새 키 경로> | backup <키 경로> <새 백업 경로> | restore <키 경로> <백업 경로> <새 폴더>',
    );
    process.exitCode = 2;
  }
} catch {
  console.error(
    '작업을 완료하지 못했습니다. 저장 위치·접근 권한·키·파일 무결성을 확인하십시오. 기존 파일은 보존했습니다.',
  );
  process.exitCode = 1;
}

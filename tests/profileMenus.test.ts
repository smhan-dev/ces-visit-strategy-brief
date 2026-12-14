import { it } from 'node:test';
import assert from 'node:assert/strict';
import { suggestions, items, roles, sectors } from '../src/ui/applicant.js';
import { profileVocabulary } from '../src/headless/profile.js';

it('업종과 역할의 모든 조합에서 첫 제안은 최대 다섯 가지이고 전체 품목을 한 번씩 찾습니다', () => {
  const codes = Object.keys(profileVocabulary.items).sort();
  assert.equal(codes.length, 300);
  for (const sector of Object.keys(sectors))
    for (const role of Object.keys(roles)) {
      const front = suggestions(sector, [role], '', true);
      const full = suggestions(sector, [role]);
      assert.ok(front.length <= 5);
      assert.deepEqual(front, full.slice(0, front.length));
      assert.deepEqual(full.sort(), codes);
    }
});
it('복수 역할을 교대로 표시하고 다른 역할의 품목으로 빈칸을 채우지 않습니다', () => {
  const front = (s: string, rs: string[]) => suggestions(s, rs, '', true).map((k) => items[k]);
  assert.deepEqual(front('S12', ['R08', 'R02']), [
    '결제 단말기',
    '결제망 운영',
    '현금자동입출금기',
    '금융 업무 대행',
    '인증 단말기',
  ]);
  assert.deepEqual(front('S06', ['R08']), ['진료·병원 운영', '재활·돌봄', '건강 관리 서비스']);
  assert.deepEqual(front('S08', ['R03']), ['무선 환경 센서', '식품 원료', '포장재', '농업용 소재']);
  assert.equal(front('S04', ['R03'])[0], '차량용 센서');
});
it('품목 검색은 띄어쓰기와 동의어를 지원하고 하나로 단정하지 않습니다', () => {
  assert.ok(suggestions('S01', ['R01'], '차량용센서').includes('P028'));
  assert.ok(suggestions('S02', ['R15'], '카드 단말기').includes('P201'));
  assert.ok(suggestions('S08', ['R14'], 'ip').length >= 2);
});

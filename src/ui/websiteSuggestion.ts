import { api, serverMode } from '../api/client.js';
import { h } from './dom.js';
import { button, note } from './input.js';

export function websiteSuggestion(url: () => string, onSummary: (summary: string) => void): HTMLElement {
  const status = h('p', { class: 'ux-hint', role: 'status' });
  const text = h('textarea', {
    id: 'website-extract',
    rows: 4,
    maxLength: 500,
    placeholder: '회사 소개 문구를 여기에 붙여 넣으십시오.',
    oninput: () => {
      status.textContent = '';
      onSummary('');
    },
  });
  const apply = button('설명으로 분야 찾기', () => {
    if (!text.value.trim()) {
      status.textContent = '분류에 사용할 회사 소개 문구를 입력하십시오.';
      text.focus();
      return;
    }
    onSummary(text.value.trim());
  });
  const read = button('홈페이지에서 소개 문구 가져오기', async () => {
    const address = url().trim();
    if (!/^https:\/\//i.test(address)) {
      status.textContent = '위 주소란에 https://로 시작하는 공개 홈페이지 주소를 입력하십시오.';
      return;
    }
    read.disabled = true;
    status.textContent = '홈페이지의 공개 소개 문구를 확인하고 있습니다.';
    const before = text.value;
    try {
      const response = await api<{ summary: string }>('/profile/website', { url: address });
      if (url().trim() !== address || before !== text.value) {
        status.textContent = '주소나 문구가 변경되었습니다. 다시 시도하십시오.';
        return;
      }
      text.value = response.summary;
      onSummary('');
      status.textContent = '불러온 내용을 확인하고 필요한 부분을 수정한 뒤 분야를 찾을 수 있습니다.';
    } catch {
      status.textContent = '소개 문구를 불러오지 못했습니다. 브라우저에서 열린 최종 홈페이지 주소를 입력하거나, 회사 소개 페이지의 문구를 아래에 붙여 넣으십시오.';
    } finally {
      read.disabled = false;
    }
  });
  return h(
    'details',
    { class: 'ux-expand website-helper' },
    h('summary', null, serverMode ? '홈페이지 조회 또는 회사 소개 문구 붙여넣기' : '회사 소개 문구 붙여넣기'),
    serverMode ? note('공개 홈페이지의 첫 화면이나 회사 소개 페이지에서 문구를 가져옵니다. 소개서는 본문을 복사해 아래에 붙여 넣으십시오.') : null,
    serverMode ? read : null,
    h('label', { class: 'ux-field' }, '회사 소개 문구', text),
    apply,
    status,
  );
}

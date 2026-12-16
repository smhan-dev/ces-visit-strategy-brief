import { api, serverMode } from '../api/client.js';
import { h } from './dom.js';
import { button, note } from './input.js';

// Public text is an editable draft. Never insert markup or send the application to the website.
export function websiteSuggestion(url: () => string, onSummary: (summary:string) => void): HTMLElement {
  const status = h('p', {class:'ux-hint',role:'status'});
  const text = h('textarea',{id:'website-extract',rows:4,maxLength:500,placeholder:'홈페이지나 회사 소개서의 제품 설명을 붙여 넣을 수 있습니다.'});
  const apply = button('설명으로 분야 찾기', () => {
    if (!text.value.trim()) {status.textContent='먼저 회사 소개 문구를 입력하십시오.'; text.focus(); return;}
    onSummary(text.value.trim());
  });
  const read = button('공개 홈페이지에서 가져오기', async () => {
    const address = url().trim();
    if (!address) {status.textContent='홈페이지 주소를 먼저 입력하십시오.'; return;}
    read.disabled = true;
    status.textContent='홈페이지의 공개 소개 문구를 확인하고 있습니다.';
    const before = text.value;
    try {
      const response = await api<{summary:string}>('/profile/website',{url:address});
      if (url().trim() !== address || before !== text.value) {
        status.textContent = '주소나 설명이 변경되어 가져온 내용을 적용하지 않았습니다.';
        return;
      }
      text.value = response.summary;
      status.textContent = '해당 기업의 설명이 맞는지 확인하고 필요하면 수정하십시오.';
    } catch {
      status.textContent = '소개 문구를 불러오지 못했습니다. 공개 HTTPS 주소를 확인하거나 설명을 직접 붙여 넣으십시오.';
    } finally {read.disabled=false;}
  });
  return h('details',{class:'ux-expand website-helper'},h('summary',null,'홈페이지·소개서에서 사업 설명 가져오기'),
    note(serverMode ? '직접 요청할 때만 공개 HTTPS 홈페이지의 첫 화면을 조회합니다. 로그인 주소, 비공개 링크, 파일 주소는 지원하지 않습니다.'
      : '체험판에서는 회사 소개 문구를 직접 붙여 넣으면 이 기기에서 관련 분야를 찾습니다.'),
    serverMode ? read : null, h('label',{class:'ux-field'},'회사 소개 문구',text),apply,status);
}

import { appHref } from '../base.js';
import { h } from './dom.js';
import { sourceLink } from './links.js';

export function directorySearch() {
  const input = h('input', { type: 'search', id: 'directory-query', oninput: render });
  const status = h('p', { class: 'small', role: 'status' });
  const list = h('ul');
  let data: { checked: string; rows: [string, string][] } | undefined;
  let loading = false;
  function render() {
    if (!data) return;
    const term = input.value.trim().toLowerCase();
    const matches = term ? data.rows.filter(([id, name]) => id.toLowerCase() === term || name.toLowerCase().includes(term)) : [];
    status.textContent = term ? `검색 결과 ${matches.length}건${matches.length > 40 ? ' · 처음 40건을 표시합니다.' : ''}`
      : `${data.checked} 기준 전시 등록 ${data.rows.length.toLocaleString('ko-KR')}건입니다.`;
    list.replaceChildren(...matches.slice(0, 40).map(([id, name]) => h('li', null, sourceLink(name,
      'https://exhibitors.ces.tech/8_0/exhibitor/exhibitor-details.cfm?exhid=' + encodeURIComponent(id)))));
  }
  const panel = h('details', { class: 'program-evidence' }, h('summary', null, '전시사 명부 검색'),
    h('label', { for: 'directory-query' }, '전시사명 또는 등록 번호'), input, status, list);
  panel.addEventListener('toggle', async () => {
    if (!panel.open || data || loading) return;
    loading = true;
    try {
      const response = await fetch(appHref('/assets/ces-directory.json'));
      if (!response.ok) throw new Error();
      data = await response.json();
      render();
    } catch {
      status.textContent = '명부를 불러올 수 없습니다. 닫았다가 다시 열면 재시도합니다.';
    } finally { loading = false; }
  });
  return panel;
}

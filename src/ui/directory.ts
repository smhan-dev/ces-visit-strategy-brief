import { appHref } from '../base.js';
import { h } from './dom.js';
import { sourceLink } from './links.js';
import { listPages } from './listPages.js';

export function directorySearch() {
  const input = h('input', { type: 'search', id: 'directory-query', oninput: render });
  const edition = h('p', { class: 'small' });
  const list = h('ul');
  const pages = listPages(list, 40, ([id, name]: [string, string]) => h('li', null, sourceLink(name,
    'https://exhibitors.ces.tech/8_0/exhibitor/exhibitor-details.cfm?exhid=' + encodeURIComponent(id))));
  let data: { checked: string; rows: [string, string][] } | undefined;
  let loading = false;
  function render() {
    if (!data) return;
    const term = input.value.trim().toLowerCase();
    const matches = term ? data.rows.filter(([id, name]) => id.toLowerCase() === term || name.toLowerCase().includes(term)) : [];
    pages.show(matches, term ? '일치하는 전시사가 없습니다. 기업 이름이나 등록 번호를 확인하십시오.'
      : '기업 이름의 일부 또는 등록 번호를 입력하십시오.');
  }
  const panel = h('details', { class: 'program-evidence' }, h('summary', null, '전시사 명부 검색'),
    h('label', { for: 'directory-query' }, '전시사명 또는 등록 번호'), input, edition, pages.status, list, pages.controls);
  panel.addEventListener('toggle', async () => {
    if (!panel.open || data || loading) return;
    loading = true;
    pages.show([], '명부를 불러오고 있습니다.');
    try {
      const response = await fetch(appHref('/assets/ces-directory.json'));
      if (!response.ok) throw new Error();
      data = await response.json();
      if (data) edition.textContent = `${data.checked} 기준 전시 등록 ${data.rows.length.toLocaleString('ko-KR')}건입니다.`;
      render();
    } catch {
      data = undefined;
      pages.show([], '명부를 불러올 수 없습니다. 닫았다가 다시 열면 재시도합니다.');
    } finally { loading = false; }
  });
  return panel;
}

import { CES_COMPANY_CATALOG } from '../events/ces2027/companyCatalog.js';
import { appHref } from '../base.js';
import { h } from './dom.js';
import { sourceLink } from './links.js';
import { listPages } from './listPages.js';

export function directorySearch() {
  const input = h('input', { type: 'search', id: 'directory-query', placeholder: '기업명 일부 또는 CES 등록 번호', oninput: render });
  const edition = h('span', { class: 'program-meta' });
  const list = h('ul', { class: 'directory-list' });
  const pages = listPages(list, 40, ([id, name]: [string, string]) => h('li', null, sourceLink(name,
    'https://exhibitors.ces.tech/8_0/exhibitor/exhibitor-details.cfm?exhid=' + encodeURIComponent(id))));
  let data: { checked: string; rows: [string, string][] } | undefined;
  let loading = false;
  function render() {
    if (!data) return;
    const term = input.value.trim().toLowerCase();
    const matches = term ? data.rows.filter(([id, name]) => id.toLowerCase() === term || name.toLowerCase().includes(term)) : data.rows;
    pages.show(matches, '일치하는 전시사가 없습니다. 기업명이나 등록 번호를 확인하십시오.');
  }
  const retry = h('button', { type: 'button', class: 'text-action', hidden: true, onclick: load }, '다시 시도');
  const panel = h('section', { id: 'exhibitors', hidden: true, 'aria-label': '전시사 명부' },
    h('div', { class: 'program-filters' },
      h('div', { class: 'program-field' },
        h('label', { for: 'directory-query' }, '전시사 검색'), input)),
    h('div', { class: 'program-status' }, pages.status, edition),
    retry, list, pages.controls);
  async function load() {
    if (data || loading) return;
    retry.hidden = true;
    loading = true;
    pages.show([], '명부를 불러오고 있습니다.');
    try {
      const embedded = document.getElementById('ces-directory');
      if (embedded) {
        const packed: {checked: string; rows: (number | [string, string])[]} = JSON.parse(embedded.textContent!);
        data = { checked: packed.checked, rows: packed.rows.map(row => {
          if (typeof row !== 'number') return row;
          const {id, name} = CES_COMPANY_CATALOG.registrations[row]!;
          return [id, name];
        }) };
      } else {
        const response = await fetch(appHref('/assets/ces-directory.json'));
        if (!response.ok) throw new Error();
        data = await response.json();
      }
      if (data) edition.textContent = `${data.checked} 기준 · CES 공식 전시사 명부`;
      render();
    } catch {
      data = undefined;
      pages.show([], '전시사 명부를 불러오지 못했습니다.');
      retry.hidden = false;
    } finally { loading = false; }
  }
  return { panel, load };
}

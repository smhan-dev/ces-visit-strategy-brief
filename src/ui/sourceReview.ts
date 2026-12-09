import { companies } from '../events/ces2027/companyFacts.js';
import { passFacts } from '../events/ces2027/passFacts.js';
import { programRows } from '../events/ces2027/programFacts.js';
import { h } from './dom.js';
import { sourceLink } from './links.js';

interface Evidence {
  id: string;
  category: string;
  name: string;
  detail: string;
  checked: string;
  source: string;
}

const sources: Evidence[] = [
  ...passFacts.tiers.map(t => ({
    id:'price/' + t.until, category:'입장 상품', name:'Standard · Premium 등록비',
    detail:(t.from ? t.from + '부터 ' : '') + t.until + '까지 · Standard $' + t.standard + ' · Premium $' + t.premium,
    checked:passFacts.checked, source:passFacts.passSource,
  })),
  ...companies.map(c => ({id:'company/' + c.id, category:'기업·부스', name:c.name,
    detail:c.locations.join(' · ') || '장소 미확인', checked:c.checked, source:c.directory})),
  ...programRows.map(r => ({id:'session/' + r.id, category:'발표·행사', name:r.title,
    detail:[r.date, r.start + '–' + r.end, r.location || '장소 미확인', r.locationHold, r.access].filter(Boolean).join(' · '),
    checked:r.checked, source:r.sources[0] ?? ''})),
];

export function sourceReview(marked: Set<string>, save: (ids: string[]) => void) {
  const search = h('input', {type:'search', id:'ops-search', placeholder:'기업명, 발표명, 장소', oninput:() => render(true)});
  const category = h('select', {id:'ops-category', onchange:() => render(true)},
    ['전체','기업·부스','발표·행사','입장 상품'].map(item => h('option', {value:item}, item)));
  const flagged = h('input', {id:'ops-only-marked', type:'checkbox', onchange:() => render(true)});
  const results = h('div', {class:'ops-sources'});
  const count = h('p', {role:'status', class:'small'});
  let limit = 12;
  const more = h('button', {class:'btn btn-secondary',type:'button', onclick:() => { limit += 12; render(false); }}, '자료 더 보기');
  function render(reset: boolean) {
    if (reset) limit = 12;
    const term = search.value.trim().toLowerCase();
    const matches = sources.filter(s => (category.value === '전체' || s.category === category.value)
      && (!flagged.checked || marked.has(s.id)) && (s.name + ' ' + s.detail).toLowerCase().includes(term));
    count.textContent = '검색 결과 ' + matches.length + '건 · 재확인 표시 ' + marked.size + '건';
    results.replaceChildren(...matches.slice(0, limit).map(s => {
      const button = h('button', {class:'btn btn-secondary', type:'button', 'aria-pressed':String(marked.has(s.id)),
        onclick:() => {
          if (marked.has(s.id)) marked.delete(s.id); else marked.add(s.id);
          save([...marked]);
          if (flagged.checked) { render(false); flagged.focus(); }
          else {
            button.setAttribute('aria-pressed', String(marked.has(s.id)));
            button.textContent = marked.has(s.id) ? '재확인 표시 해제' : '재확인 표시';
            count.textContent = '검색 결과 ' + matches.length + '건 · 재확인 표시 ' + marked.size + '건';
          }
        }}, marked.has(s.id) ? '재확인 표시 해제' : '재확인 표시');
      return h('article', {class:'ops-source'}, h('div', null,
        h('small', null, s.category + ' · 원문 확인 ' + s.checked.slice(0, 10)), h('h3', null, s.name), h('p', null, s.detail),
        s.source ? sourceLink('공개 원문 열기', s.source) : h('span', null, '원문 주소 미확인')), button);
    }));
    if (!matches.length) results.append(h('p', null, '조건에 맞는 자료가 없습니다.'));
    more.hidden = limit >= matches.length;
  }
  render(true);
  return h('section', {class:'ops-box'}, h('h2', null, '행사 자료 검토'),
    h('p', {class:'small'}, '기업·부스, 회차, 등록비의 원문과 확인일을 조회합니다. 재확인 표시는 이 탭의 검토 목록에 저장됩니다.'),
    h('div', {class:'ops-filter'}, h('div', {class:'ops-form'}, h('label', {for:'ops-search'}, '자료 검색'), search),
      h('div', {class:'ops-form'}, h('label', {for:'ops-category'}, '자료 종류'), category),
      h('label', {class:'ops-checkbox'}, flagged, '재확인 항목만 보기')),
    count, results, more);
}

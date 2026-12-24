import { suggestVisit } from '../data/visitSuggestions.js';
import { items, suggestions, type Profile } from '../ui/applicant.js';
import { h } from '../ui/dom.js';

type Business = Profile['businesses'][number];
const compact = (value: string) => value.trim().replace(/\s+/g, '').toLowerCase();
const pageSize = 5;

// Free text can suggest categories, but only a confirmed item is used as a product code.
function matches(b: Business, term: string) {
  const literal = suggestions(b.sector, [], term);
  const related = suggestVisit(term).items;
  // LiDAR has several uses. Offer sensor families for confirmation, never assume automotive.
  const sensor = /^(?:라이다|lidar)(?:센서|sensors?)?$/.test(compact(term)) ? ['P028', 'P046', 'P154'] : [];
  const preferred = new Set(suggestions(b.sector, [], '', true));
  const rank = (id: string) => compact(items[id]!) === compact(term) ? 0 : preferred.has(id) ? 1 : 2;
  return [...new Set([...literal, ...related, ...sensor])].sort((a, b) => rank(a) - rank(b));
}

export function productPicker(b: Business) {
  const input = h('input', {
    id: 'item-query', type: 'search', maxLength: 80, autocomplete: 'off',
    placeholder: '제품·서비스 검색 또는 직접 입력', 'aria-label': '주요 제품·서비스',
    'aria-describedby': 'item-status',
  });
  const status = h('p', { id: 'item-status', role: 'status' });
  const choices = h('div', { class: 'item-options' });
  const actions = h('div', { class: 'item-actions' });
  const box = h('div', { class: 'item-picker' }, input, status, choices, actions);
  let selected = b.item !== 'undecided';
  let page = 0;
  let reconfirm = false;
  const action = (label: string, fn: () => void) => h('button', { type: 'button', onclick: fn }, label);
  function choose(id: string) {
    if (id === 'unlisted') b.description = input.value.trim();
    else delete b.description;
    b.item = id;
    selected = true;
    reconfirm = false;
    render();
    input.focus({preventScroll:true});
  }
  function edit() {
    selected = false;
    input.value = '';
    b.item = 'undecided';
    delete b.description;
    page = 0;
    render();
    input.focus({preventScroll:true});
  }
  function exact() {
    const term = compact(input.value);
    return Object.keys(items).find(id => id !== 'unlisted' && id !== 'undecided' && compact(items[id]!) === term);
  }
  function render() {
    input.setCustomValidity('');
    input.classList.toggle('is-selected', selected);
    choices.replaceChildren();
    actions.replaceChildren();
    if (selected) {
      input.value = b.description || items[b.item] || '';
      status.textContent = b.item === 'unlisted'
        ? '직접 입력한 품목입니다. 다음 단계에서 선택한 관련 분야를 추천에 반영합니다.'
        : b.item === 'undecided' ? '방문 목적에서 관심 분야를 선택할 수 있습니다.' : '대표 품목으로 선택했습니다.';
      actions.append(action('다른 품목 선택', edit));
      return;
    }
    const term = input.value.trim();
    const sectorItems = suggestions(b.sector, [], '', true);
    const ids = term ? matches(b, term) : sectorItems.length ? sectorItems : ['P005', 'P028', 'P041', 'P078', 'P094'];
    const start = page * pageSize;
    status.textContent = term
      ? ids.length ? '관련 품목 ' + ids.length + '개' + (ids.length > pageSize ? ' · ' + (start + 1) + '–' + Math.min(start + pageSize, ids.length) : '')
        : '일치하는 품목이 없습니다. 입력한 이름을 그대로 사용할 수 있습니다.'
      : reconfirm ? '사업 분야가 변경되었습니다. 대표 품목을 다시 선택하십시오.'
      : sectorItems.length ? '사업 분야에 맞는 품목' : '주요 품목 예시';
    for (const id of ids.slice(start, start + pageSize)) {
      const option = action(items[id]!, () => choose(id));
      option.dataset.item = id;
      choices.append(option);
    }
    if (ids.length > pageSize) {
      const next = (step: number) => {
        page += step;
        render();
        choices.querySelector('button')?.focus();
      };
      if (page) actions.append(action('이전 품목', () => next(-1)));
      if (start + pageSize < ids.length) actions.append(action('다음 품목', () => next(1)));
    }
    if (!exact()) actions.append(action(term ? '입력한 이름 사용' : '기타 제품·서비스 직접 입력', () => {
      if (term) return choose('unlisted');
      input.focus();
      status.textContent = '제품·서비스 이름을 입력한 뒤 ‘입력한 이름 사용’을 선택하십시오.';
    }));
    actions.append(action(items.undecided!, () => choose('undecided')));
  }
  function confirmInput() {
    if (selected) return true;
    if (!input.value.trim()) {
      if (!reconfirm) return true;
      input.setCustomValidity('대표 품목이나 ‘아직 정해지지 않음’을 선택하십시오.');
      input.reportValidity();
      return false;
    }
    const id = exact();
    if (id) {
      choose(id);
      return true;
    }
    input.setCustomValidity('관련 품목을 선택하거나 ‘입력한 이름 사용’을 누르십시오.');
    input.reportValidity();
    return false;
  }
  input.addEventListener('input', () => {
    if (selected) {
      selected = false;
      b.item = 'undecided';
      delete b.description;
    }
    page = 0;
    render();
  });
  input.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      if (selected || (!input.value.trim() && !reconfirm)) return;
      e.preventDefault();
      confirmInput();
    } else if (e.key === 'ArrowDown' && choices.firstChild) {
      e.preventDefault();
      choices.querySelector('button')?.focus();
    } else if (e.key === 'Escape' && selected) edit();
  });
  render();
  return { box, confirmInput, changeSector() {
    const hadItem = selected && b.item !== 'undecided';
    if (hadItem) {
      reconfirm = true;
      edit();
    } else { page = 0; render(); }
  }};
}

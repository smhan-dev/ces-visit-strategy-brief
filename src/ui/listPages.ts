import { h } from './dom.js';

export function listPages<T>(list: HTMLUListElement, pageSize: number, row: (value: T) => HTMLElement) {
  let matches: T[] = [];
  let offset = 0;
  const status = h('p', { class: 'small result-range', role: 'status', tabindex: -1 });
  const move = (amount: number) => {
    offset += amount;
    render();
    status.focus();
  };
  const previous = h('button', {
    type: 'button', class: 'btn btn-secondary', onclick: () => move(-pageSize),
  }, '이전 결과');
  const next = h('button', {
    type: 'button', class: 'btn btn-secondary', onclick: () => move(pageSize),
  }, '다음 결과');
  const controls = h('div', { class: 'result-pages' }, previous, next);
  function render(empty = '') {
    const end = Math.min(offset + pageSize, matches.length);
    status.textContent = matches.length > pageSize
      ? `${matches.length.toLocaleString('ko-KR')}건 중 ${offset + 1}–${end}건 표시`
      : matches.length ? `검색 결과 ${matches.length}건` : empty;
    previous.disabled = offset === 0;
    next.disabled = end >= matches.length;
    controls.hidden = matches.length <= pageSize;
    list.replaceChildren(...matches.slice(offset, end).map(row));
  }
  function show(values: T[], empty: string) {
    matches = values;
    offset = 0;
    render(empty);
  }
  return { status, controls, show };
}

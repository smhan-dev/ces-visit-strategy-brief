import { getDraft, read, resetCurrentPlan, saveDraft, write } from '../store.js';
import { cesVersion } from '../events/ces2027/request.js';
import type { View } from '../router.js';
import { blank, items, roles, sectors, suggestions, type Profile } from '../ui/applicant.js';
import { button, choice, group, picks, textInput, restoreFocus } from '../ui/input.js';
import { plannerHeading, questionRow } from '../ui/plannerForm.js';
import { h } from '../ui/dom.js';

const key = 'businessProfile';

// The Imweb membership check belongs to the hosting page. No account or
// approval record is inferred from this optional, tab-local business context.
export function widgetProfile(): Profile {
  const saved = read<Profile>(key);
  if (saved?.businesses?.[0]?.id === 'imweb') return saved;
  const p = blank();
  Object.assign(p.businesses[0]!, {id:'imweb', sector:'other', roles:['R15'], item:'undecided'});
  return p;
}

export const businessView: View = ctx => {
  const p = widgetProfile();
  const beforeCompany = p.company;
  const b = p.businesses[0]!;
  const businessKey = (item: typeof b) => JSON.stringify({ ...item, roles: [...item.roles].sort() });
  const beforeBusiness = businessKey(b);
  const fields = h('div', {class:'ux-form'});
  let query = '';
  const itemSelect = h('select', {
    id: 'item',
    required: true,
    onchange: () => { b.item = itemSelect.value; },
  });
  const searchInput = h('input', {
    id: 'item-query',
    type: 'search',
    placeholder: '품목명 검색 (예: 센서, 로봇, 배터리)',
    'aria-label': '대표 품목 검색',
    autocomplete: 'off',
    oninput: () => {
      query = searchInput.value;
      refreshItems();
    },
  });
  const itemField = h('div', { class: 'ux-form' },
    h('label', { class: 'ux-field' }, '품목 검색', searchInput),
    h('label', { class: 'ux-field' }, '제품·서비스', itemSelect),
  );
  function optionNode(id: string) {
    return h('option', { value: id, selected: id === b.item }, items[id]!);
  }
  function refreshItems() {
    const term = query.trim();
    const allIds = suggestions(b.sector, b.roles);
    if (term) {
      const matched = suggestions(b.sector, b.roles, term);
      const shown = [...new Set(['undecided', ...matched, ...(b.item ? [b.item] : []), 'unlisted'])];
      itemSelect.replaceChildren(h('option', { value: '' }, '선택'), ...shown.map(optionNode));
      return;
    }
    const recommended = suggestions(b.sector, b.roles, '', true);
    const recSet = new Set(recommended);
    const others = allIds.filter(id => !recSet.has(id));
    itemSelect.replaceChildren(
      h('option', { value: '' }, '선택'),
      optionNode('undecided'),
      ...(recommended.length
        ? [h('optgroup', { label: '분야·역할 추천 품목' }, ...recommended.map(optionNode))]
        : []),
      h('optgroup', { label: '전체 품목' }, ...others.map(optionNode)),
      optionNode('unlisted'),
    );
  }
  function draw() {
    refreshItems();
    restoreFocus(() => fields.replaceChildren(
      questionRow('기업 정보', '기업명은 방문안과 인쇄물에 표시합니다. 대표 품목을 정하지 않았다면 미정을 선택할 수 있습니다.',
        textInput('company', '기업명', p.company, value => p.company = value, {pattern:'.*\\S.*', maxLength:60}),
        choice('sector', '사업 분야', sectors, b.sector, value => { b.sector = value; draw(); })),
      questionRow('사업 역할', '대표 품목과 관련해 귀사가 맡는 역할을 선택합니다.',
        group('복수 선택', picks('business-role', roles, b.roles, values => {
          b.roles = values.at(-1) === 'R15' ? ['R15'] : values.filter(v => v !== 'R15');
          draw();
        }))),
      questionRow('대표 품목', '사업 분야와 역할에 맞는 품목을 먼저 표시합니다.', itemField),
    ));
  }
  draw();
  const back = () => ctx.navigate(beforeCompany ? '/purpose' : '/');
  function submit(event: Event) {
    event.preventDefault();
    p.company = p.company.trim();
    if (!b.roles.length) b.roles = ['R15'];
    const businessChanged = beforeBusiness !== businessKey(b);
    if (businessChanged && read('ces2027.answers')) {
      if (!confirm('사업 분야·역할·대표 품목을 변경하면 기존 설문과 방문안을 초기화합니다. 변경하시겠습니까?')) return;
      resetCurrentPlan(cesVersion.editionId);
      write(key, p);
    } else if (businessChanged || beforeCompany !== p.company) {
      write(key, p);
      if (read('draft.own')) saveDraft({ ...getDraft('own'), companyName: p.company }, 'own');
    }
    ctx.navigate('/purpose');
  }
  return {
    title: '기업 정보 설정',
    node: h('section', {class:'planner-form survey-wrap'},
      plannerHeading(h('h1',{class:'step-title'},'기업 정보 설정'), 'CES 2027',
        h('p',{class:'step-q'},'선택한 사업 분야와 품목을 방문 목적에 반영합니다.')),
      h('div',{class:'wrap survey-body'},h('form',{onsubmit:submit}, fields,
        h('div',{class:'ux-form-actions'}, button(beforeCompany ? '취소' : '행사 소개', back),
          h('button',{class:'btn btn-primary',type:'submit'},'방문 목적 입력'))))),
  };
};

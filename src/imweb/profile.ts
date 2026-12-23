import { read, write, resetCurrentPlan } from '../store.js';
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
  const before = JSON.stringify(p);
  const b = p.businesses[0]!;
  const fields = h('div', {class:'ux-form'});
  function draw() {
    const ids = suggestions(b.sector, b.roles);
    const options = Object.fromEntries(['undecided', ...ids, 'unlisted'].map(id => [id, items[id]!]));
    restoreFocus(() => fields.replaceChildren(
      questionRow('기업 정보', '선택 사항입니다. 기업명은 방문안과 인쇄물에 표시합니다.',
        textInput('company', '기업명', p.company, value => p.company = value, {required:false, maxLength:60}),
        choice('sector', '사업 분야', sectors, b.sector, value => { b.sector = value; draw(); })),
      questionRow('사업 역할', '대표 품목과 관련해 귀사가 맡는 역할을 선택합니다.',
        group('복수 선택', picks('business-role', roles, b.roles, values => {
          b.roles = values.at(-1) === 'R15' ? ['R15'] : values.filter(v => v !== 'R15');
          draw();
        }))),
      questionRow('대표 품목', '사업 분야와 역할에 맞는 품목을 먼저 표시합니다.',
        choice('item', '제품·서비스', options, b.item, value => b.item = value)),
    ));
  }
  draw();
  const back = () => ctx.navigate('/purpose');
  function submit(event: Event) {
    event.preventDefault();
    p.company = p.company.trim();
    if (!b.roles.length) b.roles = ['R15'];
    if (before !== JSON.stringify(p)) {
      if (read('ces2027.answers') && !confirm('기업 정보를 변경하면 기존 설문과 방문안을 초기화합니다. 변경하시겠습니까?')) return;
      resetCurrentPlan(cesVersion.editionId);
      write(key, p);
    }
    back();
  }
  return {
    title: '기업 정보 설정',
    node: h('section', {class:'planner-form survey-wrap'},
      plannerHeading(h('h1',{class:'step-title'},'기업 정보 설정'), 'CES 2027',
        h('p',{class:'step-q'},'선택한 사업 분야와 품목을 방문 목적에 반영합니다.')),
      h('div',{class:'wrap survey-body'},h('form',{onsubmit:submit}, fields,
        h('div',{class:'ux-form-actions'}, button('취소', back),
          h('button',{class:'btn btn-primary',type:'submit'},'방문 목적 입력'))))),
  };
};

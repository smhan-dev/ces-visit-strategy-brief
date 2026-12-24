import { getDraft, read, resetCurrentPlan, saveDraft, write } from '../store.js';
import { cesVersion } from '../events/ces2027/request.js';
import type { View } from '../router.js';
import { blank, roles, sectors, type Profile } from '../ui/applicant.js';
import { button, choice, group, picks, textInput, restoreFocus } from '../ui/input.js';
import { plannerHeading, questionRow } from '../ui/plannerForm.js';
import { productPicker } from './productPicker.js';
import { h } from '../ui/dom.js';

const key = 'businessProfile';
const sectorOptions = Object.fromEntries(Object.entries(sectors).filter(([id]) => id !== 'cross-sector'));

// The Imweb membership check belongs to the hosting page. No account or
// approval record is inferred from this optional, tab-local business context.
export function widgetProfile(): Profile {
  const saved = read<Profile>(key);
  if (saved?.businesses?.[0]?.id === 'imweb') {
    // Keep the original saved itinerary and its calculation inputs intact.
    if (saved.businesses[0].sector === 'cross-sector') saved.businesses[0].sector = 'other';
    return saved;
  }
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
  const picker = productPicker(b);
  function draw() {
    restoreFocus(() => fields.replaceChildren(
      questionRow('기업 정보', '기업명은 방문안과 인쇄물에 표시합니다.',
        textInput('company', '기업명', p.company, value => p.company = value, {pattern:'.*\\S.*', maxLength:60}),
        choice('sector', '사업 분야', sectorOptions, b.sector, value => { b.sector = value; picker.changeSector(); })),
      questionRow('주요 제품·서비스', '이번 방문에서 중점적으로 다룰 품목 하나를 선택합니다. 비워 두면 미정으로 진행합니다.', picker.box),
      questionRow('사업 역할', '대표 품목과 관련해 귀사가 맡는 역할을 선택합니다.',
        group('복수 선택', picks('business-role', roles, b.roles, values => {
          b.roles = values.at(-1) === 'R15' ? ['R15'] : values.filter(v => v !== 'R15');
          draw();
        }))),
    ));
  }
  draw();
  const back = () => ctx.navigate(beforeCompany ? '/purpose' : '/');
  function submit(event: Event) {
    event.preventDefault();
    if (!picker.confirmInput()) return;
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

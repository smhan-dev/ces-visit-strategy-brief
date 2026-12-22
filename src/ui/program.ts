import { serverMode } from '../api/client.js';
import { demo } from './consultation.js';
import { directorySearch } from './directory.js';
import { EVENT } from '../config.js';
import { DATE_LABELS } from '../data/labels.js';
import { venueText } from '../engine/format.js';
import { CES_DATASET } from '../events/ces2027/program.js';
import type { View } from '../router.js';
import { getDraft, saveDraft, setActiveSlot, setStep } from '../store.js';
import { h } from './dom.js';
import { sourceLink } from './links.js';

// Only commit the selected public session after the portal has resolved the customer's draft.
let selection: { id: string; date: typeof EVENT.supportedDates[number] } | undefined;
export function addSelectedSession() {
  if (!selection) return;
  const { id, date } = selection;
  selection = undefined;
  const draft = getDraft('own');
  if (!draft.targets.some(t => t.kind === 'session' && t.refId === id))
    draft.targets.push({kind: 'session', refId: id, priority: 'nice'});
  if (!draft.date) draft.date = date;
  saveDraft(draft, 'own');
  setStep(2);
}

export const programView: View = (ctx) => {
  const sessions = CES_DATASET.activities.flatMap((activity) => {
    const { program, timing } = activity.facts;
    if (!program || timing.kind !== 'fixed') return [];
    const search = [activity.facts.title, program.track, activity.facts.companyNote, venueText(activity), program.admission].join(' ').toLowerCase();
    return [{ activity, program, timing, search }];
  }).sort((a, b) => a.timing.date.localeCompare(b.timing.date) || a.timing.start.localeCompare(b.timing.start) ||
    a.activity.facts.title.localeCompare(b.activity.facts.title));
  const day = h('select', { id: 'program-date', onchange: render },
    h('option', {value: ''}, '전체 날짜'),
    EVENT.supportedDates.map((date) => h('option', {value: date}, DATE_LABELS[date])));
  const query = h('input', {id: 'program-query', type: 'search', oninput: render});
  const result = h('div', {class: 'program-results'});
  const count = h('p', {role: 'status', class: 'small'});
  function render() {
    const term = query.value.trim().toLowerCase();
    const matches = sessions.filter((s) => (!day.value || s.timing.date === day.value) && s.search.includes(term));
    count.textContent = `발표·행사 ${matches.length}회 · 라스베이거스 현지 시각 · ${CES_DATASET.verifiedAt} 확인`;
    result.replaceChildren();
    for (const date of EVENT.supportedDates) {
      const rows = matches.filter((s) => s.timing.date === date);
      if (!rows.length) continue;
      result.append(h('h2', {class: 'col-label'}, DATE_LABELS[date]), ...rows.map(({activity, program, timing}) =>
        h('article', {class: 'pick-row', 'data-id': activity.id},
          h('p', {class:'num program-time'}, timing.start + '–' + timing.end),
          h('div', {class: 'pick-main'},
            h('h3', {class: 'pick-title'}, activity.facts.title),
            h('p', {class: 'pick-meta'}, venueText(activity), ' · ', program.admission),
            activity.facts.companyNote ? h('p', {class:'small'}, activity.facts.companyNote) : null,
            program.conditions.length ? h('p', {class: 'small'}, program.conditions.join(' · ')) : null,
            h('details', {class:'program-evidence'},
              h('summary', null, '일정·입장 근거'),
              sourceLink('회차 원문', activity.facts.sources[0]!.url),
              activity.facts.sources.slice(1).map(s => sourceLink(s.label, s.url)))),
          serverMode || demo() ? h('button', {type: 'button', class: 'btn btn-secondary', onclick: () => {
            selection = { id: activity.id, date: timing.date };
            setActiveSlot('own');
            ctx.navigate('/brief');
          }}, '방문 계획에 담기') : null)
      ));
    }
    if (!matches.length) result.append(h('p', null, '조건에 맞는 회차가 없습니다. 날짜나 검색어를 변경할 수 있습니다.'));
  }
  render();
  return {title: 'CES 2027 전체 일정', node: h('section', {class:'page band-paper program-page'},
    h('div', {class:'wrap'}, h('h1', {class:'page-title'}, 'CES 2027 전체 일정'),
      directorySearch(),
      h('div', {class:'inline-fields'}, h('div', {class:'field'}, h('label', {for:'program-date'}, '행사일'), day),
        h('div', {class:'field grow'}, h('label', {for:'program-query'}, '발표·행사명, 트랙, 장소 검색'), query)),
      count, result))};
};

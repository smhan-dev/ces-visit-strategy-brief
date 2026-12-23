import { imweb } from '../base.js';
import { serverMode } from '../api/client.js';
import { demo } from './consultation.js';
import { directorySearch } from './directory.js';
import { EVENT } from '../config.js';
import { DATE_LABELS } from '../data/labels.js';
import { venueText } from '../engine/format.js';
import { CES_DATASET } from '../events/ces2027/program.js';
import type { View } from '../router.js';
import { getDraft, read, saveDraft, setActiveSlot, setStep, write } from '../store.js';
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
  const answers = read<{ unknown?: boolean; windows?: { date: string; range: string; start: string; end: string }[] }>('ces2027.answers');
  if (answers && !answers.unknown && Array.isArray(answers.windows) && !answers.windows.length) {
    write('ces2027.answers', { ...answers, windows: [{ date, range: 'full', start: '09:00', end: '17:00' }] });
  }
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
  const query = h('input', {id: 'program-query', type: 'search', placeholder: '발표·행사명, 트랙 또는 장소', oninput: render});
  const result = h('div', {class: 'program-results'});
  const count = h('p', {role: 'status', class: 'program-count'});
  function render() {
    const term = query.value.trim().toLowerCase();
    const matches = sessions.filter((s) => (!day.value || s.timing.date === day.value) && s.search.includes(term));
    count.textContent = `발표·행사 ${matches.length}회`;
    result.replaceChildren();
    for (const date of EVENT.supportedDates) {
      const rows = matches.filter((s) => s.timing.date === date);
      if (!rows.length) continue;
      result.append(h('h2', {class: 'col-label'}, DATE_LABELS[date]), ...rows.map(({activity, program, timing}) =>
        h('article', {class: 'pick-row', 'data-id': activity.id},
          h('p', {class:'num program-time'}, timing.start + '–' + timing.end),
          h('div', {class: 'pick-main'},
            h('h3', {class: 'pick-title'}, activity.facts.title),
            h('p', {class: 'pick-meta'}, venueText(activity)),
            h('p', {class: 'program-admission'}, program.admission),
            activity.facts.companyNote ? h('p', {class:'small'}, activity.facts.companyNote) : null,
            program.conditions.length ? h('p', {class: 'program-count'}, program.conditions.join(' · ')) : null,
            h('details', {class:'program-evidence'},
              h('summary', null, '공식 일정 및 입장 안내'),
              sourceLink('회차 원문', activity.facts.sources[0]!.url),
              activity.facts.sources.slice(1).map(s => sourceLink(s.label, s.url)))),
          imweb || serverMode || demo() ? h('button', {type: 'button', class: 'btn btn-secondary', onclick: () => {
            selection = { id: activity.id, date: timing.date };
            setActiveSlot('own');
            ctx.navigate('/brief');
          }}, '방문 계획에 담기') : null)
      ));
    }
    if (!matches.length) result.append(h('p', null, '조건에 맞는 회차가 없습니다. 날짜나 검색어를 변경할 수 있습니다.'));
  }
  render();
  const directory = directorySearch();
  const schedule = h('section', { id: 'sessions', 'aria-label': '발표·행사 일정' },
    h('div', { class: 'program-filters schedule-filters' },
      h('div', { class: 'program-field' }, h('label', { for: day.id }, '행사일'), day),
      h('div', { class: 'program-field' }, h('label', { for: query.id }, '일정 검색'), query)),
    h('div', { class: 'program-status' }, count,
      h('span', { class: 'program-meta' }, '라스베이거스 현지 시각 · ', CES_DATASET.verifiedAt, ' 확인')),
    result);
  function selectDirectory(show: boolean) {
    schedule.hidden = show;
    directory.panel.hidden = !show;
    scheduleButton.setAttribute('aria-pressed', String(!show));
    directoryButton.setAttribute('aria-pressed', String(show));
    if (show) void directory.load();
  }
  const scheduleButton = h('button', {
    type: 'button', 'aria-controls': schedule.id, 'aria-pressed': 'true', onclick: () => selectDirectory(false),
  }, '발표·행사 일정');
  const directoryButton = h('button', {
    type: 'button', 'aria-controls': directory.panel.id, 'aria-pressed': 'false', onclick: () => selectDirectory(true),
  }, '전시사 명부 검색');
  return {
    title: 'CES 2027 전체 일정',
    node: h('section', { class: 'page band-paper program-page' },
      h('div', { class: 'wrap' },
        h('h1', { class: 'page-title' }, 'CES 2027 전체 일정'),
        h('div', { class: 'program-switch', role: 'group', 'aria-label': '검색 대상' },
          scheduleButton, directoryButton),
        schedule, directory.panel)),
  };
};

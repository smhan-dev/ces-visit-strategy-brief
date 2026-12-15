import {DATE_SHORT} from '../data/labels.js';
import type {Activity} from '../engine/types.js';
import {venueText} from '../engine/format.js';
import {visitFacts} from '../events/ces2027/visitFacts.js';
import {visitChoices} from '../events/ces2027/visits.js';
import {CES_DATASET} from '../events/ces2027/program.js';
import {h} from './dom.js';
import {sourceLink} from './links.js';

export type VisitKind = 'company' | 'session';
export function visitPanel(companyId: string, dates: readonly string[],
  selected: (kind: VisitKind, id: string) => boolean, toggle: (kind: VisitKind, id: string) => void,
  existingBooth?: string) {
  const sessions = CES_DATASET.activities.filter((a) => a.facts.program?.registrations.some((r) => r.id === companyId));
  const choices = visitChoices(companyId).filter((c) => !existingBooth || c.activityId !== existingBooth);
  if (!sessions.length && !choices.length) return null;
  const button = (kind: VisitKind, id: string, pending = false) => {
    const btn = h('button', {type:'button', class:'btn btn-secondary', 'data-visit-kind':kind, 'data-visit-id':id,
      'aria-pressed':String(selected(kind,id)), onclick: () => toggle(kind,id), 'data-idle-label':pending ? '확인 목록에 담기' : '방문 계획에 담기'},
      selected(kind,id) ? '선택 취소' : pending ? '확인 목록에 담기' : '방문 계획에 담기');
    return btn;
  };
  function sessionRow(a: Activity) {
    const t = a.facts.timing;
    if (t.kind !== 'fixed' || !a.facts.program) return null;
    const program = a.facts.program;
    const conditions = program.conditions.join(' · ');
    return h('li', null,
      h('strong', null, a.facts.title),
      visitFacts.find((r) => r.id === companyId)?.demoOccurrences.some((id) => id === program.id)
        ? h('p', {class:'small'}, '기업이 시연을 예고한 회차입니다.') : null,
      h('p', {class:'small'}, `${DATE_SHORT[t.date]} ${t.start}–${t.end} · ${venueText(a)} · ${program.admission}`),
      conditions ? h('p', {class:'small'}, conditions) : null,
      !dates.includes(t.date) ? h('p', {class:'small'}, '현재 방문일과 다른 날짜입니다.') : null,
      sourceLink('회차 원문', a.facts.sources[0]!.url), ' ', button('session', a.id));
  }
  return h('details', {class:'company-visits'}, h('summary', null, '방문 활동 선택'),
    !sessions.length ? h('p', {class:'small'}, '이 기업과 연결된 시간 지정 행사는 아직 확인되지 않았습니다.') : null,
    h('ul', {class:'visit-choices'}, choices.map((v) => h('li', null,
      h('strong', null, v.id.endsWith('/meeting') ? '미팅 문의' : v.label),
      h('p', {class:'small'}, v.note),
      v.id.endsWith('/meeting')
        ? h('p', {class:'small'}, '확인 목록에 보관합니다. 문의는 공식 경로에서 별도로 진행하고, 상대 기업이 일시와 장소를 수락하면 확정됩니다.')
        : !v.activityId ? h('p', {class:'small'}, '시간·비용 미정 · 확인 목록에 보관합니다.') : null,
      h('div', {class:'small'}, v.sources.map((s) => [sourceLink(s.label,s.url),' '])),
      button('company', v.id, !v.activityId))),
    sessions.map(sessionRow)));
}

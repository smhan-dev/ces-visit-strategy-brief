import { useLabel } from './useLabels.js';
import { sessionTopics } from '../events/ces2027/introduction.js';
import { concise, switcher, phoneWidth } from './phone.js';
import { EVENT } from '../config.js';
import { activityLabel, venueText } from '../engine/format.js';
import { movementSummary } from '../engine/movement.js';
import { rangeText } from '../engine/time.js';
import type { Stop } from '../engine/types.js';
import { CES_DATASET } from '../events/ces2027/program.js';
import { h } from './dom.js';
import { sourceLink } from './links.js';
import type { Trip } from './refine.js';
import { button } from './input.js';
import { CES_COMPANY_CATALOG } from '../events/ces2027/companyCatalog.js';
type Day = Trip['plans'][number]['days'][number];
type Visit = Day['stops'][number];
export function visitName(s: Visit, full = false) {
  const title = activityTitle(s.activityId);
  if (!s.place.booth) return title;
  const names = CES_COMPANY_CATALOG.registrations
    .filter((c) => s.companyIds.includes(c.id) && !title.includes(c.name))
    .map((c) => c.name);
  if (!full && names.length > 2) {
    const lead = s.evidence.find((e) => e.goal !== 'activities') ?? s.evidence[0];
    const company =
      CES_COMPANY_CATALOG.registrations.find((c) => c.id === lead?.companyId)?.name ?? names[0]!;
    return company + ' 외 ' + (names.length - 1) + '곳 · ' + title;
  }
  return [...names, title].join(' · ');
}
function displayTitle(st: Visit) {
  const title = sessionTopics[st.activityId];
  return title ? concise(visitName(st), title) : visitName(st);
}
function directions(s: Visit) {
  const leg = s.leg;
  return leg?.shuttle
    ? h('p', { class: 'pc-leg' }, leg.shuttle.text, ' ', sourceLink('셔틀 안내', leg.shuttle.url))
    : null;
}
function floor(st: Visit) {
  return sourceLink(
    st.place.level === 'floor-link' ? '공식 도면 열기 ↗' : '공식 행사장 지도 ↗',
    st.place.map || EVENT.officialMapUrl,
  );
}
function locationLine(st: Visit) {
  const v = st.place;
  if (v.official) return v.official;
  return [...new Set([v.building, v.floor, v.room, v.booth].filter(Boolean))].join(' · ');
}

const activities = new Map(CES_DATASET.activities.map((a) => [a.id, a]));

export function activityTitle(id: string) {
  const a = activities.get(id);
  if (!a) return '활동명 확인 필요';
  return a.type === 'booth' ? activityLabel(a, CES_DATASET) : a.facts.title;
}

export function stopZone(st: Stop) {
  return activities.get(st.activityId)?.facts.venue.zone;
}

export function stopPlace(st: Stop) {
  return venueText(activities.get(st.activityId)!);
}

export function stopTimeLabel(kind: string) {
  if (kind === 'official') return '공식 시각';
  if (kind === 'proposed') return '방문 제안';
  return '시각 확인 필요';
}

export function stopNotes(st: Visit) {
  const program = activities.get(st.activityId)?.facts.program;
  const admission = program && [
    program.admission,
    ...program.conditions.filter((condition) => !program.admission.includes(condition)),
  ].filter(Boolean).join(' · ');
  return [st.courseReason, st.mismatch, admission && '입장 조건 · ' + admission]
    .filter((text): text is string => !!text);
}

export function stopSummary(st: Visit) {
  return [
    `${st.number}. ${rangeText(st.start, st.end)}`,
    stopTimeLabel(st.timeKind),
    visitName(st, true),
    stopPlace(st),
    ...stopNotes(st),
  ].join(' · ');
}

export function stopQuestions(st: Visit): string[] {
  if (!st.evidence.length) return [st.question];
  return [
    ...new Set(
      st.evidence.map((e) =>
        [CES_COMPANY_CATALOG.registrations.find((c) => c.id === e.companyId)?.name, e.market, e.question]
          .filter(Boolean)
          .join(' · '),
      ),
    ),
  ];
}

export function itinerary(
  option: Pick<Day, 'stops' | 'lunch'> & { moves: number },
  fieldMode = false,
  selectedId?: string,
  onChange?: (id: string) => void,
  proposal = false,
) {
  const timeline = h('ol', { class: 'pc-timeline' });
  const caption = h('div', { class: 'pc-caption map-selection', 'aria-live': 'polite' });
  const fieldStop = h('section', { class: 'pc-field-stop no-print', 'aria-label': '현장 방문 순서' });
  const modes: Record<string, string> = fieldMode
    ? { field: '현재 방문지', agenda: '시간표', places: '위치' }
    : { agenda: '시간표', places: '위치' };
  const tabs = proposal
    ? null
    : switcher('일정 보기', modes, fieldMode ? 'field' : 'agenda', (key) => (section.dataset.mode = key));
  function selectStop(n: number) {
    const st = option.stops.find((s) => s.number === n);
    if (!st) return;
    for (const el of [
      ...timeline.querySelectorAll('button[data-stop]'),
      ...(map?.querySelectorAll('.pin') ?? []),
    ]) {
      const selected = el.getAttribute('data-stop') === String(n);
      el.classList.toggle('is-selected', selected);
      el.setAttribute('aria-pressed', String(selected));
    }
    onChange?.(st.activityId);
    const location = locationLine(st);
    const copied = h('span', { role: 'status' });
    caption.replaceChildren(
      proposal
        ? h('h3', null, h('span', null, String(st.number).padStart(2, '0')), displayTitle(st))
        : h('strong', null, st.number + '번 · ', displayTitle(st)),
      h('span', { class: 'location-detail' }, location),
      proposal
        ? h(
            'div',
            { class: 'visit-prompt' },
            h('strong', null, '현장 질문'),
            h(
              'p',
              { class: 'visit-question' },
              st.evidence.length > 1 ? stopQuestions(st)[0] : (st.evidence[0]?.question ?? st.question),
            ),
            st.evidence.length > 1
              ? h(
                  'details',
                  null,
                  h('summary', null, '다른 현장 질문'),
                  stopQuestions(st)
                    .slice(1)
                    .map((q) => h('p', null, q)),
                )
              : '',
          )
        : '',
      h(
        'span',
        { class: 'ux-inline-links' },
        floor(st),
        button('위치 복사', async () => {
          try {
            await navigator.clipboard.writeText(location);
            copied.textContent = '복사했습니다.';
          } catch {
            copied.textContent = '위치를 직접 선택해 복사할 수 있습니다.';
          }
        }),
        copied,
      ),
      proposal && st.meetingNote
        ? h('p', { class: 'visit-meeting' }, '기업 담당자와의 미팅은 별도 확인이 필요합니다.')
        : '',
      directions(st) ?? '',
    );
    if (fieldMode) {
      const index = option.stops.indexOf(st);
      const prev = option.stops[index - 1];
      const next = option.stops[index + 1];
      const a = activities.get(st.activityId)!;
      const status = h('span', { role: 'status' });
      fieldStop.replaceChildren(
        h('span', { class: 'pc-caption' }, '방문 순서 ' + st.number + ' / ' + option.stops.length),
        h('h2', null, displayTitle(st)),
        h(
          'p',
          { class: 'field-when' },
          h('strong', null, rangeText(st.start, st.end)),
          h('span', null, stopTimeLabel(st.timeKind)),
          h('span', { class: 'field-location' }, venueText(a)),
        ),
        h(
          'div',
          { class: 'phone-only phone-place' },
          floor(st),
          button('위치 복사', async () => {
            try {
              await navigator.clipboard.writeText(location);
              status.textContent = '복사했습니다.';
            } catch {
              status.textContent = location;
            }
          }),
          status,
        ),
        floor(st),
        st.number > 1 && st.movement?.minutes == null
          ? h(
              'p',
              { class: 'pc-leg' },
              '이동시간 확인 필요',
              st.movement
                ? h('span', { class: 'phone-only' }, ' · 일정 간격 ' + st.movement.gap + '분')
                : null,
            )
          : '',
        directions(st) ??
          h(
            'div',
            null,
            st.movement?.steps.map((step) => h('p', { class: 'pc-leg' }, step.text)),
          ),
        h(
          'details',
          { class: 'phone-only phone-question' },
          h('summary', null, '현장 질문과 확인 사항'),
          sessionTopics[st.activityId] ? h('p', null, '공식 명칭 · ', visitName(st)) : null,
          st.place.booth && st.companyIds.length > 2 ? h('p', null, visitName(st, true)) : null,
          stopQuestions(st).map((q) => h('p', null, q)),
          st.meetingNote ? h('p', null, '기업 담당자와의 미팅은 별도 확인이 필요합니다.') : null,
          stopNotes(st).map((text) => h('p', null, text)),
        ),
        h(
          'div',
          { class: 'pc-field-actions' },
          prev
            ? h(
                'button',
                { type: 'button', class: 'btn btn-secondary', onclick: () => selectStop(prev.number) },
                '이전 방문지',
              )
            : null,
          next
            ? h(
                'button',
                {
                  type: 'button',
                  class: 'btn btn-secondary',
                  'data-next': true,
                  onclick: () => selectStop(next.number),
                },
                '다음 방문지',
              )
            : null,
        ),
      );
    }
  }
  const map = proposal
    ? null
    : h(
        'ol',
        { class: 'place-list', 'aria-label': '방문 순서와 장소' },
        option.stops.map((st) =>
          h(
            'li',
            null,
            h(
              'button',
              { type: 'button', class: 'pin', 'data-stop': st.number, onclick: () => selectStop(st.number) },
              h('span', null, st.number),
              h('strong', null, stopPlace(st)),
              h('time', null, rangeText(st.start, st.end).slice(0, 5)),
            ),
          ),
        ),
      );
  function viewStop(n: number) {
    selectStop(n);
    if (!proposal && window.matchMedia(phoneWidth).matches) {
      tabs?.querySelector<HTMLButtonElement>(fieldMode ? '[data-mode=field]' : '[data-mode=places]')?.click();
      tabs?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
      section.scrollIntoView({ block: 'start' });
    }
    if (proposal && window.matchMedia('(max-width:760px)').matches) {
      caption.scrollIntoView({ block: 'nearest' });
    }
  }
  const first = option.stops.find((s) => s.activityId === selectedId) ?? option.stops[0];
  for (const st of option.stops) {
    const a = activities.get(st.activityId)!;
    const previous = option.stops[option.stops.indexOf(st) - 1];
    const linked = new Set([st.place.map || EVENT.officialMapUrl, ...st.evidence.map(e => e.source.source)]);
    function newLink(source: {label: string; url: string}) {
      if (linked.has(source.url)) return null;
      linked.add(source.url);
      return sourceLink(source.label, source.url);
    }

    timeline.append(
      h(
        'li',
        { class: 'pc-stop', 'data-activity-id': st.activityId },
        h(
          'button',
          {
            type: 'button',
            class: 'pc-number' + (st === first ? ' is-selected' : ''),
            'data-stop': st.number,
            'aria-label': proposal
              ? `${st.number}번 위치와 현장 질문 보기`
              : `${st.number}번 방문지 지도에서 확인`,
            'aria-pressed': String(st === first),
            onclick: () => viewStop(st.number),
          },
          st.number,
        ),
        h(
          'div',
          { class: 'pc-stop-copy' },
          h(
            'p',
            { class: 'pc-time' },
            rangeText(st.start, st.end),
            h('span', null, stopTimeLabel(st.timeKind)),
          ),
          h(
            'h3',
            null,
            proposal
              ? h(
                  'button',
                  {
                    type: 'button',
                    class: 'visit-focus',
                    onclick: () => viewStop(st.number),
                    'aria-label': visitName(st) + ' 현장 확인 사항 보기',
                  },
                  displayTitle(st),
                )
              : displayTitle(st),
          ),
          h(
            'p',
            { class: 'pc-venue' },
            venueText(a),
            proposal && !st.isMust
              ? null
              : [' · ', st.origin === 'auto' ? '자동 제안' : st.isMust ? '필수 방문' : '선택 방문'],
          ),
          st.courseReason ? h('p', { class: 'pc-reason course-reason' }, st.courseReason) : null,
          st.mismatch ? h('p', { class: 'pc-reason wide-copy' }, st.mismatch) : null,

          previous && st.movement?.minutes == null
            ? h(
                'div',
                { class: 'pc-leg' },
                h('strong', null, '이동시간 확인 필요'),
                st.movement
                  ? h(
                      'small',
                      null,
                      `일정 간격 ${st.movement.gap}분`,
                      st.movement.gap < st.movement.required ? ' · 여유 부족' : '',
                    )
                  : null,
              )
            : st.movement
              ? h('p', { class: 'pc-leg' }, movementSummary(st.movement))
              : null,
          h(
            'details',
            null,
            h('summary', null, proposal ? '방문 이유와 출처' : concise('방문 이유와 현장 정보', '방문 정보')),
            previous && st.movement?.minutes == null
              ? h(
                  'p',
                  null,
                  stopPlace(previous),
                  ' → ',
                  stopPlace(st),
                  st.movement ? h('small', { class: 'block' }, movementSummary(st.movement)) : null,
                )
              : null,
            sessionTopics[st.activityId]
              ? h('p', { class: 'phone-only official-title' }, '공식 명칭 · ', visitName(st))
              : null,
            stopNotes(st)
              .filter((text) => text !== st.courseReason)
              .map((text) => h('p', { class: text === st.mismatch ? 'phone-only' : '' }, text)),
            st.reasons.filter(text => text !== st.courseReason).map((text) => h('p', null, text)),
            st.evidence.map((e) =>
              h(
                'p',
                null,
                CES_COMPANY_CATALOG.registrations.find((c) => c.id === e.companyId)?.name,
                ' · ',
                [e.market, e.standard, useLabel(e.requiredUse), st.courseReason?.includes(e.source.text) ? null : e.source.text].filter(Boolean).join(' · '),
                ' ',
                sourceLink(e.source.section, e.source.source),
                e.source.checked ? ' · 확인일 ' + e.source.checked : '',
                h('br'),
                e.question,
              ),
            ),
            floor(st),
            st.evidence.length
              ? null
              : stopQuestions(st).map((q) => h('p', null, h('strong', null, '현장 질문 '), q)),
            st.meetingNote ? h('p', null, '기업 담당자와의 미팅은 사전 확인이 필요합니다.') : null,
            st.movement?.steps.map((step) =>
              h(
                'p',
                null,
                step.text,
                ' ',
                step.sources.map(newLink),
              ),
            ),
            h(
              'p',
              { class: 'stop-sources' },
              st.sources.map(newLink),
              h('small', null, '확인일 ', a.facts.verifiedAt),
            ),
          ),
        ),
      ),
    );
  }
  if (first) selectStop(first.number);
  const section = h(
    'section',
    { class: 'pc-itinerary', 'data-mode': proposal ? 'proposal' : fieldMode ? 'field' : 'agenda' },
    tabs,
    fieldMode ? fieldStop : null,
    h(
      'div',
      { class: 'pc-agenda' },
      h('h2', null, '방문 시간표'),

      timeline,
      option.lunch
        ? h('p', { class: 'pc-caption' }, '점심·휴식 ', rangeText(option.lunch.start, option.lunch.end))
        : null,
    ),
    h('div', { class: 'pc-venue-map' }, proposal ? null : h('h2', null, '방문 위치'), map, caption),
  );
  return section;
}

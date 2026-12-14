import { h } from './dom.js';
import { button } from './input.js';
import { DATE_SHORT } from '../data/labels.js';
import { rangeText } from '../engine/time.js';
import { movementSummary } from '../engine/movement.js';
import { stopPlace, visitName, activityTitle } from './visitItinerary.js';
import type { ComparisonPlan } from './passDifferences.js';
import { EVENT } from '../config.js';

// Keep the export separate from the survey, contact information and session data.
export function itineraryText(
  plan: ComparisonPlan,
  heading: string,
  amount: string,
  registration: string,
  checks: string[],
) {
  const lines = [
    EVENT.name + ' · ' + heading,
    plan.label,
    '1인 추가 입장비 · ' + amount,
    registration + ' 등록 기준 · 라스베이거스 현지 시각',
    '입장권 구매, 좌석 예약과 미팅은 별도 확인이 필요합니다.',
    ...new Set([
      ...plan.review,
      ...plan.missedMust.map((m) => activityTitle(m.id) + ' · ' + m.reason),
      ...checks,
    ]),
  ];
  for (const day of plan.days) {
    lines.push('', DATE_SHORT[day.date] + '  ' + day.availStart + '–' + day.availEnd);
    if (!day.stops.length) lines.push('배정된 방문이 없습니다.');
    for (const [i, s] of day.stops.entries()) {
      if (i > 0) {
        if (s.movement?.minutes == null) lines.push('이동시간 확인 필요');
        if (s.leg?.shuttle) lines.push(s.leg.shuttle.text);
        else if (s.movement)
          lines.push(movementSummary(s.movement), ...s.movement.steps.map((step) => step.text));
      }
      lines.push(
        '',
        s.number + '. ' + visitName(s),
        rangeText(s.start, s.end) + ' · ' + (s.timeKind === 'official' ? '공식 시각' : '방문 제안'),
        stopPlace(s),
      );
      if (s.mismatch) lines.push(s.mismatch);
      for (const e of s.evidence)
        lines.push(
          [e.market, e.standard, e.requiredUse, e.source.text, e.source.source, e.source.checked]
            .filter(Boolean)
            .join(' · '),
        );
      lines.push(
        ...(s.evidence.length ? s.evidence.map((e) => e.question) : [s.question]).map(
          (q) => '현장 질문 · ' + q,
        ),
      );
      if (s.meetingNote) lines.push('기업 미팅은 사전 확인이 필요합니다.');
      lines.push('공식 지도 · ' + (s.place.map || EVENT.officialMapUrl));
      if (s.sources[0]) lines.push('근거 · ' + s.sources[0].url + ' · 확인일 ' + s.checked);
    }
    if (day.lunch) lines.push('점심·휴식 ' + rangeText(day.lunch.start, day.lunch.end));
    if (day.lunchWarning) lines.push(day.lunchWarning);
  }
  return lines.join('\n');
}
export function phoneExport(text: string) {
  const message = h('p', { role: 'status' });
  const preview = h('pre', { tabindex: 0 }, text);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      message.textContent = '일정을 복사했습니다.';
    } catch {
      message.textContent = '아래 일정에서 필요한 내용을 길게 눌러 복사할 수 있습니다.';
      preview.focus();
    }
  };
  const share = async () => {
    try {
      await navigator.share({ title: EVENT.name + ' 방문 일정', text });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError'))
        message.textContent = '공유를 열 수 없습니다. 일정 복사를 이용하십시오.';
    }
  };
  function save() {
    const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/plain;charset=utf-8' }));
    const link = h('a', { href: url, download: EVENT.name + ' 방문 일정.txt' });
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  return h(
    'details',
    { class: 'phone-only phone-export no-print' },
    h('summary', null, '일정 저장·공유'),
    h('p', null, '저장한 텍스트 파일은 인터넷 없이도 열 수 있습니다. 공식 지도는 연결이 필요합니다.'),
    h(
      'div',
      null,
      button('파일 저장', save),
      button('일정 복사', copy),
      typeof navigator.share === 'function' ? button('공유하기', share) : null,
    ),
    message,
    preview,
  );
}

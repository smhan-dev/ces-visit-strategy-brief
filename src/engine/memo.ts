import {movementSummary} from './movement.js';
import { BRAND } from '../config.js';
import { COUNTERPART_LABELS, DATE_LABELS, INDUSTRY_LABELS, NEXT_STEP_LABELS, OUTCOME_LABELS, PRODUCT_LABELS, ROLE_LABELS } from '../data/labels.js';
import type { Brief, Dataset, Recommendation, RouteOption } from './types.js';
import { activityLabel, companyNames, venueText } from './format.js';
import { rangeText } from './time.js';

/**
 * 미팅 준비 메모(평문). 대상·목적·질문·다음 요청만 담는다.
 * 담당자 이름·연락처를 만들지 않고, 요청이 접수·확정된 것처럼 쓰지 않는다.
 */
export function buildMemo(brief: Brief, rec: Recommendation, option: RouteOption, ds: Dataset): string {
  const lines: string[] = [];
  const meetings = rec.meetings.map((meeting) => {
    const related = option.stops.filter((stop) => ds.activities.find((activity) => activity.id === stop.activityId)?.facts.companyIds.includes(meeting.companyId));
    const stop = related.find((stop) => ds.activities.find((activity) => activity.id === stop.activityId)?.type === 'booth') ?? related[0];
    return { ...meeting, inRouteStopNumber: stop?.number ?? null };
  });
  const who = brief.companyName || '우리 회사';
  const industry = brief.industry ? ` · ${brief.industry === 'other' ? brief.industryOther || '기타' : INDUSTRY_LABELS[brief.industry]}` : '';
  lines.push(`[CES 2027 미팅 준비 메모] ${who}${industry} · ${ROLE_LABELS[brief.role]} 담당 · ${DATE_LABELS[brief.date]}`);
  lines.push(`우리 제품: ${PRODUCT_LABELS[brief.productCategory]}${brief.productName ? ` · ${brief.productName}` : ''} · 만날 상대: ${COUNTERPART_LABELS[brief.counterpart]} · 방문 목표: ${NEXT_STEP_LABELS[brief.nextStep]}`);
  lines.push(`최우선 성과: ${OUTCOME_LABELS[brief.outcome]} · 선택한 안: ${option.title}${option.mustMissed.length ? ` (필수 일정 ${option.mustMissed.length}개 제외)` : ''}`);
  lines.push(`기준: ${ds.label}, 확인일 ${ds.verifiedAt}, 시각은 현지 PST`);
  lines.push('이 메모는 사전 준비용입니다. 미팅 요청이 접수되거나 확정된 것이 아닙니다.');
  lines.push('');

  if (option.stops.some((s) => s.movement?.status === 'unknown')) lines.push('방문 순서는 계획안입니다. 장소 사이의 실제 이동시간과 도착 여부는 미확인입니다.');
  for (const s of option.stops) {
    const a = ds.activities.find((x) => x.id === s.activityId)!;
    const names = companyNames(a, ds);
    const timeKind = s.timeKind === 'official' ? '공식' : '방문 제안(공식 운영시간 아님)';
    lines.push(`${s.number}) 대상: ${names.length ? names.join('·') + ' — ' : ''}${activityLabel(a, ds)}`);
    lines.push(`   시각·장소: ${timeKind} ${rangeText(s.start, s.end)} · ${venueText(a)}`);
    if (s.movement) {
      lines.push('   이동: ' + movementSummary(s.movement));
      for (const step of s.movement.steps) lines.push('   ' + step.text + ' ' + step.sources.map((r) => r.url).join(' '));
    }
    lines.push(`   목적: ${OUTCOME_LABELS[brief.outcome]} — ${s.reasons.join(' ')}`);
    lines.push(`   질문: ${s.question}`);
    const next =
      a.type === 'booth'
        ? meetings.some((meeting) => a.facts.companyIds.includes(meeting.companyId))
          ? '부스에서 공식 문의 경로를 확인하고 담당팀 미팅을 직접 문의할 수 있습니다(현재 미확정).'
          : '부스에서 공식 문의 경로와 공개 자료 위치를 확인할 수 있습니다.'
        : '발표 후 공개 Q&A에 참여하거나 공식 경로로 후속 자료를 요청할 수 있습니다.';
    lines.push(`   다음 요청: ${next}`);
    lines.push(`   출처: ${a.facts.sources.map((x) => x.url).join(' , ')} (확인일 ${a.facts.verifiedAt})`);
    lines.push('');
  }

  const offRoute = meetings.filter((m) => m.inRouteStopNumber === null);
  if (meetings.length > 0) {
    lines.push('미팅 희망(일정 아님):');
    for (const m of meetings) {
      const where = m.inRouteStopNumber !== null ? `방문 순서 ${m.inRouteStopNumber}번에서 공식 경로 확인` : '선택한 일정에 해당 기업 활동 없음';
      lines.push(`- ${m.companyName}(${m.priority === 'must' ? '필수' : '선택'}): 해당 기업에 직접 문의, 미확정 · ${where}`);
    }
    if (offRoute.length > 0) lines.push('  일정에 없는 기업은 공식 웹사이트·CES 전시사 페이지의 문의 경로를 먼저 확인하십시오.');
    lines.push('');
  }
  if (rec.needsCheck.length > 0) {
    lines.push('확인 필요:');
    for (const n of rec.needsCheck) lines.push(`- ${n.label}: ${n.text}`);
    lines.push('');
  }
  lines.push(`${BRAND.operatorName} · ${BRAND.productName}${BRAND.productNameNote ? `(${BRAND.productNameNote})` : ''}`);
  return lines.join('\n');
}

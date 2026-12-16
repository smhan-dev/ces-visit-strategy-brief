import type { PlanConfig } from '../config.js';
import { DATE_SHORT } from '../data/labels.js';
import type { Activity, Brief, ExclusionCode } from './types.js';
import { freeTimeWindows, overlappingTime, rangeText, toMin } from './time.js';

export interface Eligibility {
  eligible: boolean;
  codes: ExclusionCode[];
  reasons: string[];
}

/** 부스 방문 제안이 가능한 시간 범위(가용 시간 ∩ 부스 제안 범위) */
export function boothWindow(brief: Brief, cfg: PlanConfig, activity?: Activity): { start: number; end: number } {
  const timing = activity?.facts.timing;
  const opening = timing?.kind === 'flexible' ? timing.hours?.find((h) => h.date === brief.date) : undefined;
  if (brief.useExhibitHours && opening) {
    return {start: Math.max(toMin(brief.availStart),toMin(opening.start)), end: Math.min(toMin(brief.availEnd),toMin(opening.end))};
  }
  return {
    start: Math.max(toMin(brief.availStart), toMin(cfg.boothWindow.start), opening ? toMin(opening.start) : 0),
    end: Math.min(toMin(brief.availEnd), toMin(cfg.boothWindow.end), opening ? toMin(opening.end) : 1440),
  };
}

export function availableBoothWindows(brief: Brief, cfg: PlanConfig, activity: Activity) {
  const { start, end } = boothWindow(brief, cfg, activity);
  return freeTimeWindows(start, end, brief.blockedTimes).filter(window => window.end - window.start >= cfg.boothVisitMin);
}

export const blockedTimeNotice = '이미 잡힌 개인 일정과 겹칩니다.';

/**
 * 날짜·가용 시간·접근 자격·장소 공개 여부를 먼저 거른다.
 * 패스(트랙) 필요 여부는 여기서 거르지 않는다. 비용 비교에서 다룬다.
 */
export function evaluateEligibility(a: Activity, brief: Brief, cfg: PlanConfig): Eligibility {
  const codes: ExclusionCode[] = [];
  const reasons: string[] = [];
  const f = a.facts;

  if (brief.deniedAccess?.includes(a.id)) {
    codes.push('denied');
    reasons.push('입장 자격을 확보하지 못했다고 입력했습니다.');
  }
  if (brief.excludedSessions?.includes(a.id) || brief.excludedBooths?.includes(a.id)) {
    codes.push('excluded');
    reasons.push('고객이 제외한 활동입니다.');
  }
  if (f.access.kind === 'invite-only') {
    codes.push('invite-only');
    reasons.push(
      (f.access.listedUnderStandardFilter
        ? 'Standard 필터에도 보이지만 초청 전용 행사라 확정 일정에서 제외합니다.'
        : '초청 전용 행사라 확정 일정에서 제외합니다.') +
        (brief.heldPass === 'premium' ? ' Premium 패스로도 초청을 대신할 수 없습니다.' : ' 어떤 패스로도 초청을 대신할 수 없습니다.'),
    );
  }
  if (f.access.kind === 'conditional') {
    codes.push('conditional-access');
    reasons.push(f.access.reason);
  }
  if (!f.venue.disclosed || f.venue.zone === null) {
    codes.push('undisclosed-venue');
    reasons.push(f.program?.locationHold === '층 표기 상충' ? '공개 자료의 층 표기가 달라 방문 위치를 확인해야 합니다.' : '장소가 공개되지 않아 동선에 넣을 수 없습니다.');
  }

  const availS = toMin(brief.availStart);
  const availE = toMin(brief.availEnd);
  if (f.timing.kind === 'fixed') {
    if (f.timing.date !== brief.date) {
      codes.push('other-day');
      reasons.push(`${DATE_SHORT[f.timing.date]} 일정이라 선택한 방문일(${DATE_SHORT[brief.date]})과 다릅니다.`);
    } else {
      const s = toMin(f.timing.start);
      const e = toMin(f.timing.end);
      if (s < availS || e > availE) {
        codes.push('outside-hours');
        reasons.push(`공식 시각 ${rangeText(s, e)}이 가용 시간 ${rangeText(availS, availE)} 밖에 걸칩니다.`);
      }
      if (overlappingTime(brief.blockedTimes, s, e)) {
        codes.push('blocked-time');
        reasons.push(blockedTimeNotice);
      }
    }
  } else {
    if (!f.timing.dates.includes(brief.date)) {
      codes.push('other-day');
      reasons.push('선택한 방문일에 부스 정보가 없습니다.');
    } else {
      const w = boothWindow(brief, cfg, a);
      if (w.end - w.start < cfg.boothVisitMin) {
        codes.push('booth-no-slot');
        reasons.push(
          `가용 시간과 부스 방문 제안 범위(${brief.useExhibitHours ? '공식 운영시간 기준' : cfg.boothWindow.start + '–' + cfg.boothWindow.end + ', 공식 운영시간 아님'})가 겹치는 시간이 ${cfg.boothVisitMin}분보다 짧습니다.`,
        );
      } else if (brief.blockedTimes?.length && !availableBoothWindows(brief, cfg, a).length) {
        codes.push('blocked-time');
        reasons.push('개인 일정을 제외하면 부스 방문에 필요한 ' + cfg.boothVisitMin + '분을 확보할 수 없습니다.');
      }
    }
  }
  return { eligible: codes.length === 0, codes, reasons };
}

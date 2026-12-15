import type { Activity, Dataset } from './types.js';
import { DATE_SHORT, ZONE_SHORT } from '../data/labels.js';
import { rangeText, toMin } from './time.js';

export function usd(n: number): string {
  const isInt = Math.abs(n - Math.round(n)) < 1e-9;
  return (
    '$' +
    n.toLocaleString('en-US', {
      minimumFractionDigits: isInt ? 0 : 2,
      maximumFractionDigits: 2,
    })
  );
}

export function companyNames(a: Activity, ds: Dataset): string[] {
  return a.facts.companyIds.map((id) => ds.companies.find((c) => c.id === id)?.name ?? id);
}

/** 위치 한 줄: West Hall 2층 W218 / West Hall 부스 #5925 */
export function venueText(a: Activity): string {
  const v = a.facts.venue;
  if (a.facts.program?.locationHold) return a.facts.program.locationHold === '층 표기 상충' ? '행사장 층 확인 필요' : '장소 미공개';
  if (a.type === 'booth' && !a.facts.companyIds.length && v.booth) return v.building + ' · ' + v.booth;
  if (a.facts.program?.publishedVenue) return a.facts.program.publishedVenue;
  if (!v.disclosed || !v.zone) return '장소 미공개';
  const parts: string[] = [ZONE_SHORT[v.zone] ?? v.zone];
  if (v.floor) parts.push(v.floor);
  if (v.booth) parts.push(`부스 ${v.booth}`);
  if (v.room) parts.push(v.room);
  if (v.stage) parts.push(v.stage);
  return parts.join(' ');
}

/** 지도 핀 라벨: #5925 / 2F W218 */
export function pinLabel(a: Activity): string {
  const v = a.facts.venue;
  if (v.booth) return v.booth;
  const floor = v.floor ? v.floor.replace('층', 'F') + ' ' : '';
  if (v.room && v.stage) return `${floor}${v.room}`;
  return `${floor}${v.room ?? v.stage ?? ''}`.trim();
}

/** 표·목록용 짧은 이름 */
export function activityLabel(a: Activity, ds: Dataset): string {
  if (a.type === 'booth') {
    if (!a.facts.companyIds.length) return a.facts.title;
    return `${companyNames(a, ds).join('·')} 부스 ${a.facts.venue.booth ?? ''}`.trim();
  }
  if (a.facts.program && !a.facts.venue.room && !a.facts.venue.stage && a.type !== 'invite') return a.facts.title;
  const short = a.facts.title.split(':')[0]!.trim();
  if (a.type === 'invite') return `${short} — 초청 전용`;
  const where = a.facts.venue.room ?? a.facts.venue.stage ?? '장소 미공개';
  return `${short} 발표(${where})`;
}

export function officialTimeText(a: Activity): string {
  const t = a.facts.timing;
  if (t.kind === 'fixed') return `${DATE_SHORT[t.date]} ${rangeText(toMin(t.start), toMin(t.end))}`;
  return '고정 시각 없음(부스)';
}

export function typeNoun(a: Activity): string {
  if (a.type === 'booth') return '부스';
  if (a.facts.program?.kind === 'Training') return '교육';
  if (a.facts.program?.kind === 'Foundry Demo') return '시연';
  return a.type === 'invite' || ['Event', '외부 행사', 'Media Days'].includes(a.facts.program?.kind ?? '') ? '행사' : '발표';
}

import type { Activity, Company, Dataset, DateId, Track } from './types.js';
import { boothActivity, productsText, type VerifiedExhibitor } from './exhibitors.js';

export interface DatasetBase {
  label: string;
  verifiedAt: string;
  companies: Company[];
  tracks: Track[];
  /** 세션·초청 행사(부스 제외) */
  sessions: Activity[];
  dates: readonly DateId[];
}

/** 세션 목록 + 검증된 전시사에서 만든 부스 활동 = 루트 계산용 데이터셋 */
export function buildDataset(base: DatasetBase, exhibitors: readonly VerifiedExhibitor[]): Dataset {
  const companies = [...base.companies];
  for (const ex of exhibitors) {
    if (!companies.some((c) => c.id === ex.companyId)) {
      companies.push({
        id: ex.companyId,
        name: ex.name,
        intro: `${productsText(ex)} 전시사.`,
        meetingFact: '미팅은 확정되지 않았습니다. 해당 기업에 직접 문의할 수 있습니다.',
        sources: ex.sources.map((s) => ({ label: s.label, url: s.url })),
      });
    }
  }
  return {
    label: base.label,
    verifiedAt: base.verifiedAt,
    companies,
    tracks: base.tracks,
    activities: [...base.sessions.filter((a) => a.type !== 'booth'), ...exhibitors.map((ex) => boothActivity(ex, base.dates))],
  };
}

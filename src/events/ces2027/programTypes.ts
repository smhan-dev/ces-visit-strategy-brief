import type { DateId } from '../../engine/types.js';

export interface ProgramRow {
  id: string;
  title: string;
  date: DateId;
  start: string;
  end: string;
  location: string | null;
  locationHold: string | null;
  access: '패스 포함' | '유료 트랙' | '패스 등재·추가 조건' | '미디어 전용' | '주최자 별도 조건' | '별도 교육' | '별도 유료 행사';
  conditions: string[];
  track: string | null;
  /** Verified sales name, null for a pending link. Legacy rows allow exact catalogue matches only. */
  trackProduct?: string | null;
  trackEvidence?: { source:string; section:string; checked:string };
  topics: string[];
  generalTrends?: { section: string; summary: string; checked: string; source: string };
  eventType: string;
  registrations: {id: string; name: string}[];
  standardExtra: number | null;
  premiumExtra: number | null;
  sources: string[];
  checked: string;
}

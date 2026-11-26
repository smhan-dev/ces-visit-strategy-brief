import type { ZoneId } from '../engine/types.js';

/*
 * 비축척 SVG 개략도 좌표(viewBox 0 0 640 400). 구역 배치와 핀 위치는 도식용이며
 * 실제 거리·방향·실내 통로를 나타내지 않는다.
 */

export interface ZoneShape {
  id: ZoneId;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  sub: string;
}

export const MAP_VIEWBOX = { w: 640, h: 400 };

export const MAP_ZONES: ZoneShape[] = [
  { id: 'fontainebleau', x: 16, y: 16, w: 250, h: 120, label: 'Fontainebleau Las Vegas', sub: '호텔 회의장' },
  { id: 'lvcc-north', x: 374, y: 16, w: 250, h: 120, label: 'LVCC North Hall', sub: '컨벤션센터 북쪽 홀' },
  { id: 'lvcc-west', x: 16, y: 176, w: 608, h: 208, label: 'LVCC West Hall', sub: '1층 전시장 · 2층 회의실' },
];

/** West Hall 내부 층 구분선(도식용) */
export const WEST_FLOOR_SPLIT_X = 360;

export const PIN_POSITIONS: Record<string, { x: number; y: number }> = {
  'booth-sonatus': { x: 92, y: 262 },
  'booth-dspace': { x: 200, y: 330 },
  'session-aptiv-beyond-prompt': { x: 290, y: 262 },
  'session-sdv-scale': { x: 430, y: 250 },
  'session-ey-disposable-car': { x: 560, y: 250 },
  'session-vehicle-data-value': { x: 495, y: 330 },
  'session-simulating-road': { x: 495, y: 330 },
  'session-ai-factory': { x: 500, y: 86 },
  'session-aptiv-trusting-ai': { x: 140, y: 86 },
};

/** 좌표가 없는 활동을 위한 구역 중심(도식용) */
export const ZONE_FALLBACK: Record<ZoneId, { x: number; y: number }> = {
  fontainebleau: { x: 140, y: 86 },
  'lvcc-north': { x: 500, y: 86 },
  'lvcc-west': { x: 320, y: 290 },
};

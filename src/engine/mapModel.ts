import { MAP_ZONES, PIN_POSITIONS, ZONE_FALLBACK, type ZoneShape } from '../data/map.js';
import type { Dataset, RouteOption, Transition, ZoneId } from './types.js';
import { activityLabel, pinLabel } from './format.js';

export interface MapPin {
  number: number;
  activityId: string;
  zone: ZoneId;
  x: number;
  y: number;
  pinText: string;
  title: string;
  isMust: boolean;
}

export interface MapSegment {
  from: number;
  to: number;
  kind: Exclude<Transition, 'start'>;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface MapModel {
  zones: ZoneShape[];
  pins: MapPin[];
  segments: MapSegment[];
  usedZones: ZoneId[];
  orderOnly: boolean;
}

/** 선택한 안의 stops만으로 지도 모델을 만든다. 시간표와 같은 번호를 쓴다. */
export function buildMapModel(option: Pick<RouteOption, 'stops'>, ds: Dataset): MapModel {
  const routeZones = option.stops.map((s) => ds.activities.find((a) => a.id === s.activityId)?.facts.venue.zone);
  const orderOnly = routeZones.some((zone) => zone && !ZONE_FALLBACK[zone]) ||
    option.stops.some((s) => !PIN_POSITIONS[s.activityId] && ds.activities.find((a) => a.id === s.activityId)?.type === 'booth');
  const used = new Map<string, number>();
  const pins: MapPin[] = [];
  for (const s of option.stops) {
    const a = ds.activities.find((x) => x.id === s.activityId);
    if (!a || !a.facts.venue.zone) continue;
    const zone = a.facts.venue.zone;
    // Zones without schematic coverage use an ordered list of stops, never invented map positions.
    const base = orderOnly ? { x: 46, y: 34 + pins.length * 72 } : (PIN_POSITIONS[a.id] ?? ZONE_FALLBACK[zone]!);
    const k = `${base.x},${base.y}`;
    const dup = used.get(k) ?? 0;
    used.set(k, dup + 1);
    pins.push({
      number: s.number,
      activityId: a.id,
      zone,
      x: base.x + dup * 30,
      y: base.y,
      pinText: pinLabel(a),
      title: activityLabel(a, ds),
      isMust: s.isMust,
    });
  }
  const segments: MapSegment[] = [];
  for (let i = 1; i < pins.length; i++) {
    const p = pins[i - 1]!;
    const q = pins[i]!;
    segments.push({ from: p.number, to: q.number, kind: p.zone === q.zone ? 'same-zone' : 'cross-zone', x1: p.x, y1: p.y, x2: q.x, y2: q.y });
  }
  const usedZones = [...new Set(pins.map((p) => p.zone))];
  return { zones: orderOnly ? [] : MAP_ZONES, pins, segments, usedZones, orderOnly };
}

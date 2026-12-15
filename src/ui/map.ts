import { MAP_VIEWBOX, WEST_FLOOR_SPLIT_X } from '../data/map.js';
import { CES_DATASET } from '../events/ces2027/program.js';
import { buildMapModel } from '../engine/mapModel.js';
import type { RouteOption } from '../engine/types.js';
import { venueText } from '../engine/format.js';
import { rangeText } from '../engine/time.js';
import { h, s, nextId } from './dom.js';

/**
 * 비축척 SVG 개략도. 핀 번호 = 시간표 번호. 실제 거리·통로·도보 시간을 그리지 않는다.
 * onSelect는 핀을 눌렀을 때 시간표와 선택 상태를 맞추는 데 쓴다.
 */
export function renderMap(option: Pick<RouteOption, 'stops' | 'moves'>, onSelect: (n: number) => void, focusVenues = false): SVGSVGElement {
  const uid=nextId('route-map');
  const model = buildMapModel(option, CES_DATASET);
  const used = new Set(model.usedZones);
  const zones = focusVenues ? model.zones.filter(z => used.has(z.id)) : model.zones;
  const single = focusVenues && zones.length === 1 ? zones[0] : null;
  const viewBox = single ? `${single.x - 12} ${single.y - 12} ${single.w + 24} ${single.h + 24}`
    : `0 0 ${MAP_VIEWBOX.w} ${model.orderOnly ? Math.max(72, model.pins.length * 72) : MAP_VIEWBOX.h}`;
  const svg = s('svg', {
    class: 'route-map',
    viewBox,
    'data-map-mode': model.orderOnly ? 'order' : 'schematic',
    role: 'group',
    'aria-labelledby': `${uid}-title ${uid}-desc`,
  });
  svg.append(
    s('title', { id: `${uid}-title` }, model.orderOnly ? '방문 순서도' : '동선 개략도(비축척)'),
    s(
      'desc',
      { id: `${uid}-desc` },
      `핀 번호는 시간표 번호와 같습니다. 구역 배치와 핀 위치는 도식용이며 실제 거리나 통로가 아닙니다. 정차지 ${model.pins.length}곳, 건물 간 이동 ${option.moves}회.`,
    ),
    s(
      'defs',
      null,
      s(
        'marker',
        { id: `${uid}-cross`, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' },
        s('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#171717' }),
      ),
      s(
        'marker',
        { id: `${uid}-same`, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '6', markerHeight: '6', orient: 'auto-start-reverse' },
        s('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#555853' }),
      ),
    ),
  );

  for (const z of zones) {
    const g = s('g', { class: `zone${used.has(z.id) ? ' in-route' : ''}` });
    g.append(
      s('rect', { x: z.x, y: z.y, width: z.w, height: z.h, rx: 2 }),
      s('text', { x: z.x + 12, y: z.y + 22, class: 'zone-label' }, z.label),
      s('text', { x: z.x + 12, y: z.y + 40, class: 'zone-sub' }, z.sub),
    );
    if (z.id === 'lvcc-west') {
      g.append(
        s('line', { x1: WEST_FLOOR_SPLIT_X, y1: z.y + 52, x2: WEST_FLOOR_SPLIT_X, y2: z.y + z.h - 10, class: 'floor-split' }),
        s('text', { x: z.x + 12, y: z.y + z.h - 14, class: 'zone-sub' }, '1층 · 전시장·Mobility Stage'),
        s('text', { x: WEST_FLOOR_SPLIT_X + 12, y: z.y + z.h - 14, class: 'zone-sub' }, '2층 · 회의실'),
      );
    }
    if (focusVenues && z.id === 'lvcc-west') {
      for (const [x, label] of [[WEST_FLOOR_SPLIT_X - 12,'1F'],[z.x + z.w - 12,'2F']] as const)
        g.append(s('text',{x,y:z.y + z.h - 10, class:'map-floor-number','text-anchor':'end'},label));
    }
    svg.append(g);
  }

  for (const seg of model.segments) {
    const cross = seg.kind === 'cross-zone';
    // 핀 원과 겹치지 않도록 양끝을 줄인다.
    const dx = seg.x2 - seg.x1;
    const dy = seg.y2 - seg.y1;
    const len = Math.max(1, Math.hypot(dx, dy));
    const pad = 18;
    const x1 = seg.x1 + (dx / len) * pad;
    const y1 = seg.y1 + (dy / len) * pad;
    const x2 = seg.x2 - (dx / len) * pad;
    const y2 = seg.y2 - (dy / len) * pad;
    if (len <= pad * 2) continue;
    svg.append(
      s('line', {
        x1,
        y1,
        x2,
        y2,
        class: cross ? 'seg seg-cross' : 'seg seg-same',
        'marker-end': cross ? `url(#${uid}-cross)` : `url(#${uid}-same)`,
      }),
    );
  }

  for (const p of model.pins) {
    const stop = option.stops.find((x) => x.number === p.number)!;
    const kind = stop.timeKind === 'official' ? '공식' : '방문 제안';
    const g = s('g', {
      class: 'pin',
      'data-stop': p.number,
      role: 'button',
      tabindex: '0',
      'aria-pressed': 'false',
      'aria-label': `${p.number}번 ${p.title}, ${kind} ${rangeText(stop.start, stop.end)}`,
    });
    const labelW = Math.max(44, p.pinText.length * 7.4 + 12);
    g.append(
      s('circle', { cx: p.x, cy: p.y, r: 22, class: 'pin-hit' }),
      s('circle', { cx: p.x, cy: p.y, r: 20, class: 'pin-ring' }),
      s('circle', { cx: p.x, cy: p.y, r: 14, class: 'pin-dot' }),
      s('text', { x: p.x, y: p.y + 5, class: 'pin-num', 'text-anchor': 'middle' }, String(p.number)),
      s('rect', { x: p.x - labelW / 2, y: p.y + 20, width: labelW, height: 18, rx: 2, class: 'pin-label-bg' }),
      s('text', { x: p.x, y: p.y + 33, class: 'pin-label', 'text-anchor': 'middle' }, p.pinText),
    );
    const activate = () => onSelect(p.number);
    g.addEventListener('click', activate);
    g.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activate();
      }
    });
    if (model.orderOnly) {
      g.querySelectorAll('.pin-label,.pin-label-bg').forEach((el) => el.remove());
      const a = CES_DATASET.activities.find((activity) => activity.id === p.activityId)!;
      g.append(s('text', {x: p.x + 30, y: p.y + 5, class: 'zone-label'}, venueText(a)));
    }
    svg.append(g);
  }
  return svg;
}

export function mapLegend(map?: SVGSVGElement): HTMLElement {
  const sample = (cls: string) =>
    s('svg', { width: 34, height: 10, viewBox: '0 0 34 10', 'aria-hidden': 'true' }, s('line', { x1: 1, y1: 5, x2: 33, y2: 5, class: `seg ${cls}` }));
  return h(
    'ul',
    { class: 'map-legend' },
    h('li', null, h('span', { class: 'legend-pin', 'aria-hidden': 'true' }, '1'), '방문 순서'),
    !map || map.querySelector('.seg-same') ? h('li', null, sample('seg-same'), '같은 홀 안 이동') : null,
    !map || map.querySelector('.seg-cross') ? h('li', null, sample('seg-cross'), '건물 간 이동') : null,
  );
}

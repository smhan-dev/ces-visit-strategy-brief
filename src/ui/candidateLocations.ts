import { EVENT } from '../config.js';
import { ZONE_LABELS } from '../data/labels.js';
import { MAP_VIEWBOX, MAP_ZONES, PIN_POSITIONS } from '../data/map.js';
import { venueText } from '../engine/format.js';
import type { RequestedItem } from '../events/ces2027/requestedPasses.js';
import { h, s } from './dom.js';
import { sourceLink } from './links.js';

/** This map groups requested activities by their published venue, before a pass or itinerary is chosen. */
export function candidateLocations(items: RequestedItem[]) {
  const zones = new Map<string, RequestedItem[]>();
  const pending: RequestedItem[] = [];
  for (const item of items) {
    const facts = item.activity?.facts;
    const zone = facts?.venue.zone;
    if (!zone || !facts.venue.disclosed || facts.program?.locationHold) {
      pending.push(item);
      continue;
    }
    const group = zones.get(zone);
    if (group) group.push(item);
    else zones.set(zone, [item]);
  }
  const showSchematic = items.length === 0 || MAP_ZONES.some(zone => zones.has(zone.id));
  const points = new Map<string, {x: number; y: number; labels: string[]; mark: string}>();
  const markFor = new Map<RequestedItem, string>();
  for (const members of zones.values()) {
    for (const item of members) {
      const position = item.activity && PIN_POSITIONS[item.activity.id];
      if (!position) continue;
      const key = position.x + '/' + position.y;
      const point = points.get(key) ?? {...position, labels:[], mark:String.fromCharCode(65 + points.size)};
      point.labels.push(item.title);
      points.set(key,point);
      markFor.set(item,point.mark);
    }
  }
  const schematic = showSchematic ? s('svg', {
    class:'candidate-map', viewBox:`0 0 ${MAP_VIEWBOX.w} ${MAP_VIEWBOX.h}`,
    role:'img', 'aria-label':'일부 전시 구역의 비축척 개략도. 선택한 구역은 강조 표시합니다.',
  }, MAP_ZONES.map(zone => {
    const count = zones.get(zone.id)?.length ?? 0;
    return s('g', {class: count ? 'map-area selected-area' : 'map-area'},
      s('rect', {x:zone.x, y:zone.y, width:zone.w, height:zone.h, rx:4}),
      s('text', {x:zone.x + 14, y:zone.y + 35, class:'map-area-name'}, zone.label),
      s('text', {x:zone.x + 14, y:zone.y + 75, class:'map-area-count'}, count ? `담은 활동 ${count}개` : '선택 전'));
  }), [...points.values()].map(point => s('g', {class:'candidate-point'},
    s('title',null,point.labels.join(' · ')),
    s('circle',{cx:point.x,cy:point.y,r:16}),
    s('text',{x:point.x,y:point.y+6,'text-anchor':'middle'},point.mark)))) : null;
  return h('section',{class:'candidate-locations','aria-labelledby':'candidate-map-heading'},
    h('div',{class:'loc-header'},h('h2',{id:'candidate-map-heading'},'담은 활동의 위치'),
      h('span',{class:'loc-count'},`활동 ${items.length}개`)),
    schematic,
    !items.length ? h('p',{class:'loc-help'},'기업이나 발표를 담으면 확인된 방문 장소가 표시됩니다.') : null,
    zones.size ? h('dl',{class:'loc-zones'}, [...zones].map(([zone, members]) =>
      h('div',{class:'loc-zone'},
        h('dt',null,h('span',{class:'zone-dot','aria-hidden':'true'}), ZONE_LABELS[zone] ?? zone),
        members.map(item => h('dd',null, markFor.has(item) ? h('span',{class:'candidate-key'},markFor.get(item)) : null, h('strong',null,item.title),
          h('small',null,venueText(item.activity!)))),
      ))) : null,
    pending.length ? h('details',{class:'loc-pending',open:true},h('summary',null,`별도 확인 ${pending.length}개`),
      h('ul',null,pending.map(item => h('li',null,item.title,
        h('small',null, item.check ?? (item.activity ? venueText(item.activity) : '장소 확인 필요')))))) : null,
    h('p',{class:'loc-foot'}, showSchematic ? '구역별 개략도 · 실제 위치는 ' : '실제 위치는 ',
      sourceLink('CES 공식 지도',EVENT.officialMapUrl), '에서 확인할 수 있습니다.'),
  );
}

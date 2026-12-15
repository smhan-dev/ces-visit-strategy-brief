import { EVENT } from '../config.js';
import { ZONE_LABELS } from '../data/labels.js';
import { visitChoices } from '../events/ces2027/visits.js';
import { visitFacts } from '../events/ces2027/visitFacts.js';
import { venueText } from '../engine/format.js';
import type { RequestedItem } from '../events/ces2027/requestedPasses.js';
import { h } from './dom.js';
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
  const locations = visitFacts.flatMap((v) => visitChoices(v.id));
  function floorLink(item: RequestedItem) {
    const source = locations
      .find((v) => v.activityId === item.activity?.id)
      ?.sources.find((s) => s.label.includes('도면'));
    return source ? sourceLink('공식 도면', source.url) : null;
  }
  return h(
    'section',
    { class: 'candidate-locations', 'aria-labelledby': 'candidate-map-heading' },
    h(
      'div',
      { class: 'loc-header' },
      h('h2', { id: 'candidate-map-heading' }, '방문 위치'),
      h('span', { class: 'loc-count' }, `활동 ${items.length}개`),
    ),

    !items.length
      ? h('p', { class: 'loc-help' }, '기업이나 발표를 담으면 확인된 방문 장소가 표시됩니다.')
      : null,
    zones.size
      ? h(
          'dl',
          { class: 'loc-zones' },
          [...zones].map(([zone, members]) =>
            h(
              'div',
              { class: 'loc-zone' },
              h(
                'dt',
                null,
                h('span', { class: 'zone-dot', 'aria-hidden': 'true' }),
                ZONE_LABELS[zone] ?? zone,
              ),
              members.map((item) =>
                h(
                  'dd',
                  null,
                  h('strong', null, item.title),
                  h('small', null, venueText(item.activity!)),
                  floorLink(item),
                ),
              ),
            ),
          ),
        )
      : null,
    pending.length
      ? h(
          'details',
          { class: 'loc-pending', open: true },
          h('summary', null, `별도 확인 ${pending.length}개`),
          h(
            'ul',
            null,
            pending.map((item) =>
              h(
                'li',
                null,
                item.title,
                h('small', null, item.check ?? (item.activity ? venueText(item.activity) : '장소 확인 필요')),
              ),
            ),
          ),
        )
      : null,
    h('p', { class: 'loc-foot' }, sourceLink('CES 공식 지도', EVENT.officialMapUrl)),
  );
}

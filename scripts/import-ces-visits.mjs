import {activeCompanies} from './current-ces-directory.mjs';
// Project CES location, event and transport evidence into a client-side catalogue.
import {readFileSync, writeFileSync} from 'node:fs';

const read = (file) => JSON.parse(readFileSync(new URL('../outputs/' + file, import.meta.url), 'utf8'));
const companies = read('CES2027-기업근거-20261207/기업근거.json');
const maps = read('CES2027-동선-20261207/목적지-대조.json');
const hours = read('CES2027-방문활동-20261207/운영시간과배지.json');
const transport = read('CES2027-동선-20261207/교통-좌표-출처.json');
if (![companies.edition, maps.event, transport.event].every((e) => e === 'CES 2027') ||
    hours.timezone !== 'America/Los_Angeles') throw new Error('행사 회차와 시간대를 확인하십시오.');
const exhibitHours = hours.dates_and_hours.filter((r) => r.program === 'EXHIBITS' && r.start && r.end)
  .map(({date, start, end, source}) => ({date, start, end, source}));
const destinations = new Map();
for (const a of maps.assignments) {
  const key = JSON.stringify([a.map_area, a.map_url, a.location]);
  if (!destinations.has(key)) destinations.set(key, new Set());
  destinations.get(key).add(a.exhibitor_id);
}
const visits = activeCompanies(companies).map((c) => {
  const places = maps.assignments.filter((a) => a.exhibitor_id === c.exhibitor_id).map((a) => {
    if (a.detail_url !== c.directory_url) throw new Error('서로 다른 전시 등록의 장소입니다.');
    const shared = destinations.get(JSON.stringify([a.map_area, a.map_url, a.location])).size > 1;
    const map = a.map_url ? new URL(a.map_url) : null;
    const floor = map?.searchParams.get('hallID') ?? null;
    const level = map?.searchParams.get('level') ?? null;
    // These maps cover the public exhibition floors. Rooms and suites on mixed-use floors remain unconfirmed.
    const booths = { NN: 'lvcc-west', M: 'Venetian Expo Hall G', X: 'Venetian Expo Halls A–D' };
    const zone = /^LVCC, North Hall/.test(a.map_area) ? 'lvcc-north' :
      /^LVCC, South Halls/.test(a.map_area) ? 'LVCC South Hall' : booths[floor];
    const booth = Boolean(floor && zone && /^\d+[a-z]?$/i.test(a.location) && a.status === '배정 및 같은 도면에서 동일 번호 확인');
    const roster = companies.pavilion_rosters.find((r) => r.exhibitor_id === c.exhibitor_id);
    const pavilion = shared && floor === 'M' && (
      (a.location === '62100' && roster?.origin === 'NL Platform' && '네덜란드 공동관') ||
      (a.location === '60215' && roster?.origin === 'JETRO' && '일본 공동관'));
    return { number: a.location, site: a.map_area, map: a.map_url,
      floor, level, zone: booth ? zone : null, shared, pavilion: pavilion || null,
      pavilionSource: pavilion ? roster.url : null };
  });
  const demo = c.activity_status === '시연 예고';
  const demoOccurrences = demo ? c.occurrence_refs.filter((r) => r.source === c.ces_2027_activity?.source).map((r) => r.id) : [];
  const meetingUrl = c.channel === '행사 면담 요청' ? c.meeting_request?.linked_from_official_page ?? c.meeting_request?.source : null;
  if (meetingUrl) {
    const u = new URL(meetingUrl);
    if (u.protocol !== 'https:' || u.username || u.password) throw new Error('미팅 안내 주소를 확인하십시오.');
  }
  return { id: c.exhibitor_id, places, demo, demoOccurrences, meetingChannel: c.channel, meetingUrl };
});
const sh = transport.shuttle;
const shuttle = { name: sh.name, number: sh.route_number, stops: sh.ends.map((r) => r.official_boarding),
  windows: sh.regular_hours, headway: sh.headway_minutes,
  source: transport.sources.find((s) => s.id === 'flyer').url };
const contents = [['exhibitHours', exhibitHours], ['visitFacts', visits], ['shuttle', shuttle]]
  .map(([name, value]) => 'export const ' + name + ' = ' + JSON.stringify(value, null, 2) + ';\n').join('');
writeFileSync(new URL('../src/events/ces2027/visitFacts.ts', import.meta.url),
  '// 전시장 운영시간·기업 근거·목적지·교통 원장에서 생성합니다.\n' + contents);

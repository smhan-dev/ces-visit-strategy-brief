// Project the checked endpoint pairs. A headway, a partial distance or a typical ride duration cannot become a total duration.
import {readFileSync, writeFileSync} from 'node:fs';

const read = (path) => JSON.parse(readFileSync(new URL('../outputs/' + path, import.meta.url), 'utf8'));
const routes = read('CES2027-동선-20261207/검증-세경로.json');
const places = read('CES2027-동선-20261207/목적지-대조.json');
const program = read('CES2027-방문활동-20261207/방문활동.json');
if (routes.event !== 'CES 2027' || routes.event !== places.event) throw new Error('동선 자료의 행사 회차를 확인하십시오.');
const booths = new Map();
function endpoint(point) {
  if (point.id) {
    const session = program.activities.find((row) => row.id === point.id);
    if (!session || ['date','start','end','location','url'].some((key) => point[key] !== session[key]))
      throw new Error('목적지 회차가 변경되었습니다.');
    return point.id;
  }
  const matches = places.assignments.filter((a) => a.exhibitor_id === point.exhibitor_id && a.location === point.location &&
    a.map_url === point.map_url && a.detail_url === point.detail_url);
  if (matches.length !== 1 || matches[0].status !== '배정 및 같은 도면에서 동일 번호 확인')
    throw new Error('부스의 등록·위치·도면을 확인하십시오.');
  const map = new URL(point.map_url);
  const hall = map.searchParams.get('hallID'), level = map.searchParams.get('level');
  const id = ['ces27-booth',point.exhibitor_id,hall,level,point.location].join('-');
  const zone = {NN:'lvcc-west',B:'LVCC Central Hall'}[hall];
  if (!zone || !level) throw new Error('행사장 구역을 확인하십시오.');
  booths.set(id,{id,name:matches[0].name,number:point.location,site:matches[0].site,zone,map:point.map_url,source:point.detail_url});
  return id;
}

const edges = routes.routes.map((r) => {
  const steps = r.legs.map((leg) => {
    const sources = [leg.source,leg.secondary_source,leg.room_plan].filter(Boolean);
    const distance = leg.drawing_estimated_crossing_m == null ? '' :
      `도면상 두 부스 경계 사이 약 ${leg.drawing_estimated_crossing_m}m. 실제 출입면과 보행시간은 미확인입니다.`;
    const ride = leg.typical_reference_min == null ? '' : `일반 탑승 구간 참고값 약 ${leg.typical_reference_min}분.`;
    const note = [distance,ride,leg.waypoint,leg.note,leg.scope,leg.drawing_check].filter(Boolean).join(' ');
    return {mode:leg.mode,text:leg.segment ?? [leg.from_point,leg.to_point].join(' → '),note,sources};
  });
  if (r.total_minutes !== null && !(Number.isFinite(r.total_minutes) && r.total_minutes >= 0 && r.total_duration_source))
    throw new Error('전 구간 소요시간과 원문을 확인하십시오.');
  if (r.total_duration_source) steps.push({text:'전체 경로 소요시간 근거',note:'',sources:[r.total_duration_source]});
  if (r.walk_alternative) steps.push({
    mode:'도보 대안',text:'도보 대안 · ' + r.walk_alternative.segments.join(' → '),
    note:r.walk_alternative.note, sources:r.walk_alternative.sources,
  });
  return {from:endpoint(r.start),to:endpoint(r.end),date:r.end.date ?? null,steps,
    minutes:r.total_minutes, durationSource:r.total_duration_source ?? null, checked:routes.checked_kst.slice(0,10)};
});
const contents = [['surveyBooths',[...booths.values()]],['surveyEdges',edges]].map(([key,value]) =>
  'export const ' + key + ' = ' + JSON.stringify(value,null,2) + ';').join('\n');
writeFileSync(new URL('../src/events/ces2027/movementFacts.ts',import.meta.url),'// 검증 경로 및 목적지 원장에서 생성합니다.\n'+contents+'\n');

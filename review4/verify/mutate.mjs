// 격리 복사본(work)에서 계산 오류를 하나씩 주입하고, 기존 테스트와 검증 스크립트의 반응을 기록한 뒤 원상 복구한다.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { execSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';

const W = '/projects/sandbox/review4/work';
const OUT = join(W, 'verify/out/mut');
mkdirSync(OUT, { recursive: true });
const M = [
  ['M01', 'src/engine/movement.ts', "gap < required ? 'insufficient'", "gap <= required ? 'insufficient'", '이동 여유 경계: 같으면 부족으로'],
  ['M02', 'src/engine/movement.ts', "gap < 0 ? 'overlap'", "gap <= 0 ? 'overlap'", '맞닿은 일정을 겹침으로'],
  ['M03', 'src/engine/schedule.ts', '(!fixedStop && start + dur > window!.end)) return;', '(!fixedStop && start + dur >= window!.end)) return;', '부스 창 끝 경계 뒤집기'],
  ['M04', 'src/engine/schedule.ts', 'if (fixed[i]!.start < fixed[j]!.end && fixed[j]!.start < fixed[i]!.end) return null;', 'if (fixed[i]!.start <= fixed[j]!.end && fixed[j]!.start <= fixed[i]!.end) return null;', '고정 일정 겹침 경계(맞닿음=겹침)'],
  ['M05', 'src/engine/schedule.ts', 'if (e <= Math.min(gapEnd, lwE)) return', 'if (e < Math.min(gapEnd, lwE)) return', '점심 40분 끝 경계'],
  ['M06', 'src/engine/schedule.ts', 'prev.end + (next ? transfer(prev,next.activity,next.start,cfg,brief.date,resolve).required : 0)', 'prev.end + (next ? 0 * transfer(prev,next.activity,next.start,cfg,brief.date,resolve).required : 0)', '점심 계산에서 이동 여유 무시'],
  ['M07', 'src/engine/schedule.ts', 'return availE - availS >= cfg.lunchRequiredWhenSpanMin', 'return availE - availS > cfg.lunchRequiredWhenSpanMin', '점심 필요 조건 300분 경계'],
  ['M08', 'src/engine/schedule.ts', '        tryAt(lunchEnd, true);', '        void lunchEnd;', '점심 뒤로 부스 미루기 탐색 제거'],
  ['M09', 'src/engine/schedule.ts', "if (placed[i]!.zone !== placed[i - 1]!.zone) moves++;", "if (placed[i]!.zone !== placed[i - 1]!.zone || true) moves++;", '같은 홀 이동도 건물 이동으로 셈'],
  ['M10', 'src/engine/schedule.ts', 'return a === b ? cfg.bufferSameZoneMin : cfg.bufferCrossZoneMin;', 'return a === b ? cfg.bufferSameZoneMin : cfg.bufferSameZoneMin;', '다른 건물 여유 30분→10분'],
  ['M11', 'src/engine/eligibility.ts', 'if (w.end - w.start < cfg.boothVisitMin) {', 'if (w.end - w.start <= cfg.boothVisitMin) {', '부스 25분 창 경계'],
  ['M12', 'src/engine/eligibility.ts', 'if (s < availS || e > availE) {', 'if (s < availS || e >= availE) {', '발표 종료=가용 종료 경계'],
  ['M13', 'src/engine/eligibility.ts', 'opening ? toMin(opening.end) : 1440', '1440', '전시장 폐장 시각 무시'],
  ['M14', 'src/events/ces2027/passPricing.ts', 'const requested = [...new Set(trackIdsRaw)].sort();', 'const requested = [...trackIdsRaw].sort();', '트랙 중복 제거 끄기(분석 단계)'],
  ['M14b', 'src/events/ces2027/passPricing.ts', 'const result = analyzePass([...tracks], brief, ds, pricing, [...tickets.values()]);', "const result = analyzePass(activities.flatMap((x) => x.facts.access.kind === 'track' ? [x.facts.access.trackId] : []), brief, ds, pricing, [...tickets.values()]);", '견적 단계 트랙 중복 제거 끄기(M14와 함께)', 'M14'],
  ['M15', 'src/events/ces2027/passPricing.ts', 'positiveFee: true,', 'positiveFee: false,', '트랙 추가금을 양수로 보지 않음'],
  ['M16', 'src/engine/admission.ts', '(lower > budget || (lower === budget && openLower))', '(lower > budget)', '상한=확인액+미확인 추가금 초과 판정 제거'],
  ['M17', 'src/engine/admission.ts', '!o.conditional && o.spend.unknown.length === 0', '!o.conditional', '미확인 금액을 0으로 처리(확정 취급)'],
  ['M18', 'src/engine/admission.ts', '(budget !== null && upper > budget)', '(budget !== null && upper >= budget)', '확정액=상한 경계'],
  ['M19', 'src/engine/costs.ts', 'if (spend.known > budget) {', 'if (spend.known >= budget) {', '안별 예산 초과 경계'],
  ['M20', 'src/engine/costs.ts', 'if (spend.known === budget && spend.unknown.some((u) => u.positiveFee)) {', 'if (Math.random() < 0 && spend.known === budget && spend.unknown.some((u) => u.positiveFee)) {', '안별 같음+양수 추가금 분기 제거'],
  ['M21', 'src/engine/costs.ts', '&& date <= t.until)', '&& date < t.until)', '가격 적용일 마지막 날 경계'],
  ['M22', 'src/events/ces2027/passPricing.ts', "if (access.kind === 'separate-ticket' && !brief.ownedTickets?.includes(a.id))", "if (access.kind === 'separate-ticket' && (Math.random() >= 0 || !brief.ownedTickets?.includes(a.id)))", '이미 산 교육 티켓 재청구'],
  ['M23', 'src/events/ces2027/passPricing.ts', "(brief.ownedTracks ?? []).filter((id) => ds.tracks.some((t) => t.id === id))", "(brief.ownedTracks ?? []).filter((id) => ds.tracks.some((t) => t.id === id) && Math.random() < 0)", '보유 트랙 무시(재청구)'],
  ['M24', 'src/events/ces2027/passPricing.ts', 'if (n >= passFacts.premiumFromTracks) {', 'if (n > passFacts.premiumFromTracks) {', '3트랙 Premium 전환 경계'],
  ['M25', 'src/events/ces2027/passPricing.ts', 'round2(tier.premium * (1 - pricing.delegation.premiumDiscountRate))', 'tier.premium', '대표단 Premium 할인 누락'],
  ['M26', 'src/events/ces2027/passPricing.ts', 'deleg && pricing.delegation.standardFree ? 0 : tier.standard', 'tier.standard', '대표단 Standard 무료 누락'],
  ['M27', 'src/events/ces2027/passPricing.ts', "if (brief.budgetPolicy === 'limit' && brief.heldPass === 'none' && brief.delegation === 'secured' &&", "if (Math.random() < 0 && brief.budgetPolicy === 'limit' && brief.heldPass === 'none' && brief.delegation === 'secured' &&", '절대 상한에서 일반 등록 비교 제거'],
  ['M28', 'src/events/ces2027/passPricing.ts', 'known: round2(option.spend.known + total)', 'known: round2(option.spend.known + 2 * total)', '교육 티켓 이중 합산'],
  ['M29', 'src/engine/costs.ts', 'amount: round2(option.spend.known - (option.tickets ?? []).reduce((sum, t) => sum + t.amount, 0)),', 'amount: round2(option.spend.known - 0 * (option.tickets ?? []).reduce((sum, t) => sum + t.amount, 0)),', '비용표 입장비 행에 티켓 중복'],
  ['M30', 'src/engine/recommend.ts', '!!s && (!s.lunchRequired || !!s.lunch || acts.every((a) => isMust(a.id)));', '!!s && (!s.lunchRequired || !!s.lunch || (Math.random() < 0 && acts.every((a) => isMust(a.id))));', '필수만 있는 날 점심 면제 제거'],
  ['M31', 'src/engine/recommend.ts', 'const MAX_POOL_HARD = 12;', 'const MAX_POOL_HARD = 7;', '지정 목표 후보 상한 12→7'],
  ['M32', 'src/engine/recommend.ts', 'if (acts.length > cfg.maxStops) continue;', 'if (acts.length > cfg.maxStops + 1) continue;', '하루 5곳 상한 1 늘리기'],
  ['M33', 'src/engine/recommend.ts', 'const cmpPurpose: Cmp = (x, y) =>\n  y.mustIds.length - x.mustIds.length || ', 'const cmpPurpose: Cmp = (x, y) =>\n  ', '목적 우선에서 필수 충족 수 비교 제거'],
  ['M34', 'src/engine/recommend.ts', "if (hard && price.state !== 'confirmed') { budgetBlocked = true; continue; }", "if (hard && price.state === 'over-limit') { budgetBlocked = true; continue; }", '절대 상한에서 미확인 금액 허용'],
  ['M35', 'src/engine/recommend.ts', "(brief.heldPass === 'standard' && !!brief.ownedTracks?.includes(trackOf(a)!))", "(Math.random() < 0 && !!brief.ownedTracks?.includes(trackOf(a)!))", '자동 후보에서 보유 트랙 무시'],
  ['M36', 'src/engine/recommend.ts', "const target = a.type === 'booth' && excludedBooths.has(a.id) ? null : rel.target;", "const target = a.type === 'booth' && excludedBooths.has(a.id) && Math.random() < 0 ? null : rel.target;", '제외 부스 다시 목표로'],
  ['M37', 'src/engine/plan.ts', "priority: brief.targets.some((t) => t.kind === 'booth' && t.refId === refId && t.priority === 'must') ? 'must' : 'nice'", "priority: brief.targets.some((t) => t.kind === 'booth' && t.refId === refId && t.priority === 'must') && Math.random() < 0 ? 'must' : 'nice'", '부스 필수를 선택으로 낮춤'],
  ['M38', 'src/events/ces2027/plan.ts', "priority:optional.has(v.id) ? 'nice' as const : 'must' as const", "priority:optional.has(v.id) && Math.random() < 0 ? 'nice' as const : 'must' as const", '선택 기업 방문을 필수로'],
  ['M39', 'src/events/ces2027/requestedPasses.ts', 'if (groups.has(slot)) exclusive = true;', 'if (groups.has(slot) && Math.random() < 0) exclusive = true;', '동시간 교육 배타 판정 제거'],
  ['M40', 'src/events/ces2027/requestedPasses.ts', 'if (activity && price != null && !brief.ownedTickets?.includes(activity.id))', 'if (activity && price != null && (Math.random() >= 0 || !brief.ownedTickets?.includes(activity.id)))', '외부 티켓 구매 이력 무시'],
  ['M41', 'src/events/ces2027/requestedPasses.ts', ": pending.length ? 'check-access'", ": pending.length && Math.random() < 0 ? 'check-access'", '입장 확인 필요 상태 제거'],
  ['M42', 'src/events/ces2027/visits.ts', 'toHHMM(depart) >= window.end', 'toHHMM(depart) > window.end', '마지막 셔틀 경계'],
  ['M43', 'src/events/ces2027/movement.ts', 'e.from === key(from) && e.to === key(to)', '((e.from === key(from) && e.to === key(to)) || (e.from === key(to) && e.to === key(from)))', '이동 근거 방향 무시'],
  ['M44', 'src/engine/movement.ts', '&& evidence?.durationSource?.url', '', '출처 없는 이동시간을 실제 근거로'],
  ['M46', 'src/engine/admission.ts', 'a.upper < b.lower || (Number.isFinite(a.upper) && a.upper === b.lower && b.openLower)', 'a.upper < b.lower', '같은 확인액+양수 추가금 비교 제거'],
  ['M47', 'src/engine/recommend.ts', "if (hard && s2 && comparePurchases(quote(acts2).options, brief.budgetUsd, policy).state !== 'confirmed') continue;", "if (Math.random() < 0 && hard && s2 && comparePurchases(quote(acts2).options, brief.budgetUsd, policy).state !== 'confirmed') continue;", '추가 가능 목록에서 절대 상한 무시'],
  ['M49', 'src/engine/recommend.ts', "primary.mustIds.length < mustTotal ? 'conflict' : 'ok'", "primary.mustIds.length < mustTotal - 1 ? 'conflict' : 'ok'", '필수 1개 포기를 충족으로'],
  ['M50', 'src/engine/eligibility.ts', "if (f.access.kind === 'invite-only') {", "if (f.access.kind === 'invite-only' && Math.random() < 0) {", '초청 전용 제외 제거'],
  ['M51', 'src/engine/eligibility.ts', "if (f.access.kind === 'conditional') {", "if (f.access.kind === 'conditional' && Math.random() < 0) {", '조건부 입장 제외 제거'],
  ['M52', 'src/engine/companyMatch.ts', 'if (request.requiredMarket && !capability.markets?.includes(request.requiredMarket)) {', 'if (request.requiredMarket && !capability.markets?.includes(request.requiredMarket) && Math.random() < 0) {', '판매 시장 확인 조건 제거'],
  ['M53', 'src/engine/companyMatch.ts', 'if (capability.supportingRole) {', 'if (capability.supportingRole && Math.random() < 0) {', '보조 역할 확인 조건 제거'],
  ['M54', 'src/engine/companyMatch.ts', 'if (request.excluded?.includes(key)) continue;', 'if (request.excluded?.includes(key) && Math.random() < 0) continue;', '고객 제외 기업 무시'],
  ['M58', 'src/engine/schedule.ts', 'earliest < lunchEnd && lunchEnd <= toMin(cfg.lunchWindow.end))', 'earliest < lunchEnd && lunchEnd < toMin(cfg.lunchWindow.end))', '점심 뒤 미루기 창 끝 경계'],
  ['M59', 'src/engine/eligibility.ts', 'Math.max(toMin(brief.availStart), toMin(cfg.boothWindow.start), opening', 'Math.max(toMin(brief.availStart), 0 * toMin(cfg.boothWindow.start), opening', '부스 제안 시작 10:30 무시'],
  ['M60', 'src/engine/recommend.ts', 'if (tr && brief.heldPass !== \'premium\' && !c.trackIds.includes(tr)) {', 'if (tr && brief.heldPass !== \'premium\' && !c.trackIds.includes(tr) && Math.random() < 0) {', '추가 가능 목록의 트랙 필요 표시 제거'],
  ['M61', 'src/engine/recommend.ts', "const costChoices = cands.filter((c) => !definitelyCheaper({upper:lowestConfirmed}, c.price));", "const costChoices = cands.filter((c) => !definitelyCheaper({upper:lowestConfirmed}, c.price) || Math.random() >= 0);", '비용 관점 후보 필터 제거'],
  ['M62', 'src/events/ces2027/plan.ts', 'if (a.facts.program?.includedAfterApproval) return {...a, facts:{...a.facts, access:{kind:\'standard\' as const}}};', 'if (a.facts.program?.includedAfterApproval && Math.random() < 0) return {...a, facts:{...a.facts, access:{kind:\'standard\' as const}}};', '승인 후 포함 행사 확보 반영 제거'],
  ['M68', 'src/engine/schedule.ts', 'const key = [needLunch && !lunch ? 1 : 0, moves,', 'const key = [needLunch && !lunch ? 1 : 0, 0 * moves,', '배치 선택에서 건물 이동 최소화 제거'],
  ['M69', 'src/engine/schedule.ts', 'const key = [needLunch && !lunch ? 1 : 0, moves,', 'const key = [0 * (needLunch && !lunch ? 1 : 0), moves,', '배치 선택에서 점심 확보 우선 제거'],
  ['M70', 'src/engine/movement.ts', "minutes === null ? 'unknown' : 'fits'", "minutes === null ? (Math.random() < 0 ? 'unknown' : 'fits') : 'fits'", '근거 없는 이동을 확보로 표시'],
  ['M71', 'src/events/ces2027/requestedPasses.ts', 'const over = brief.budgetUsd !== null && lower > brief.budgetUsd;', 'const over = brief.budgetUsd !== null && lower >= brief.budgetUsd;', '견적 상한 같음 경계'],
  ['M74', 'src/events/ces2027/visits.ts', "if (zone === 'Venetian' || /^Venetian Expo\\b/.test(zone)) return 'venetian';", "if (zone === '__none__' || /^Venetian Expo\\b/.test(zone)) return 'venetian';", 'Venetian 리조트 구역 셔틀 인식 제거'],
];

const scripts = [
  ['p1', 'node .verify-build/verify/p1.js'], ['p2', 'node .verify-build/verify/p2.js'], ['p3', 'node .verify-build/verify/p3.js'],
  ['p4', 'node .verify-build/verify/p4.js'], ['p5', 'node .verify-build/verify/p5.js'],
  ['oracle', 'node .verify-build/verify/oracle.js 11 1500 5'], ['inv', 'node .verify-build/verify/invariants.js 4242 300'],
];
const sh = (cmd) => spawnSync('bash', ['-lc', cmd], { cwd: W, encoding: 'utf8', maxBuffer: 1 << 28 });
const failing = (tap) => [...tap.matchAll(/^(\s*)not ok \d+ - (.*)$/gm)].map((m) => ({ depth: m[1].length, name: m[2].trim() }));

function runAll(tag) {
  const t = sh('npm test 2>&1');
  const compileError = /error TS\d+/.test(t.stdout);
  const fails = failing(t.stdout);
  const leaf = fails.filter((f, i) => !(fails[i - 1] && fails[i - 1].depth > f.depth)).map((f) => f.name);
  const vb = sh('tsc -p tsconfig.verify.json 2>&1');
  const outs = {};
  for (const [k, cmd] of scripts) outs[k] = sh(cmd + ' 2>&1').stdout;
  return { tag, compileError, testExit: t.status, fails: fails.map((f) => f.name), leaf, verifyBuildErr: /error TS\d+/.test(vb.stdout), outs };
}

const only = process.argv.slice(2);
const baseline = runAll('baseline');
writeFileSync(join(OUT, 'baseline.json'), JSON.stringify({ ...baseline, outs: undefined }, null, 1));
for (const [k, v] of Object.entries(baseline.outs)) writeFileSync(join(OUT, 'baseline-' + k + '.txt'), v);
const results = [];
const groups = new Map();
for (const m of M) { const g = m[5] ?? m[0]; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(m); }
for (const [g, ms] of groups) {
  if (only.length && !only.includes(g)) continue;
  const originals = new Map();
  let ok = true;
  for (const [id, file, from, to] of ms) {
    const p = join(W, file);
    const src = originals.get(p) ?? readFileSync(p, 'utf8');
    if (!originals.has(p)) originals.set(p, src);
    const cur = readFileSync(p, 'utf8');
    const count = cur.split(from).length - 1;
    if (count !== 1) { results.push({ id, error: `패턴 ${count}회 일치` }); ok = false; break; }
    writeFileSync(p, cur.replace(from, to));
  }
  if (ok) {
    const r = runAll(g);
    const changed = Object.entries(r.outs).filter(([k, v]) => v !== baseline.outs[k]).map(([k]) => k);
    results.push({ id: g, desc: ms.map((m) => m[4]).join(' + '), compileError: r.compileError, failedTests: r.leaf, failedCount: r.leaf.length, allFails: r.fails, verifyChanged: changed });
    for (const k of changed) writeFileSync(join(OUT, `${g}-${k}.txt`), r.outs[k]);
  }
  for (const [p, src] of originals) writeFileSync(p, src);
  const dirty = execSync('git status --porcelain -- src', { cwd: W, encoding: 'utf8' }).trim();
  if (dirty) { results.push({ id: g, error: '복구 실패: ' + dirty }); break; }
  console.log(JSON.stringify(results.at(-1)));
}
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));

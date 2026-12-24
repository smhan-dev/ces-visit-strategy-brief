// Reproduce a consented recommendation from the matching local edition.
// This checks calculation consistency, not the writer's identity or the fact of consent.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
let engine;
async function load() {
  if (engine) return engine;
  const { build } = createRequire(import.meta.url)('esbuild');
  const result = await build({
    stdin: {
      contents: `
      export { planCesCourses, coursePreview } from './src/events/ces2027/courses.ts';
      export { cesVersion } from './src/events/ces2027/request.ts';
      export { outcome } from './src/imweb/outcome.ts';`,
      resolveDir: repoRoot,
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'es2022',
    logLevel: 'error',
  });
  return (engine = await import(
    'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64')
  ));
}
const plain = (value) => JSON.parse(JSON.stringify(value));
const invalid = ['단계별 필수 기록이 누락되었거나 형식이 올바르지 않습니다.'];

export async function verifyRecord(record) {
  const { planCesCourses, coursePreview, cesVersion, outcome } = await load();
  if (!record || record.schema !== 2 || record.omitted) return invalid;
  const { scope, stage, first, final } = record;
  if (!equal(record.version, plain(cesVersion)))
    return ['기록을 작성한 시점과 같은 행사 자료 및 추천 규칙이 필요합니다.'];
  if (
    !['survey', 'choice'].includes(scope) ||
    (scope === 'survey' ? !first : first !== undefined) ||
    (stage === '추천 확인' ? !first || final !== undefined : !final)
  )
    return invalid;

  function replay(request) {
    if (!request?.primary?.goal || !equal(request.version, record.version)) throw Error();
    return planCesCourses(request);
  }
  try {
    if (first) {
      const options = replay(first.request);
      if (!Array.isArray(first.shown) || first.shown.length !== options.length || !options.length)
        return invalid;
      const expected = options.map(({ id, trip }) => ({
        course: id,
        result: outcome(trip, coursePreview(trip)),
      }));
      // The first displayed course may be an explicitly retained preference.
      const active = first.shown[0]?.course;
      expected.sort((a, b) => Number(b.course === active) - Number(a.course === active));
      if (!equal(plain(expected), first.shown))
        return ['최초 추천의 코스, 일정 또는 입장비가 일치하지 않습니다.'];
    }
    if (final) {
      if (scope === 'choice' && final.request?.visitContext !== undefined) return invalid;
      const trip = replay(final.request).find((o) => o.id === final.course)?.trip;
      const plan = trip?.plans.find((p) => p.id === final.result?.plan);
      if (!plan?.pass || !plan.days.some((d) => d.stops.length)) return invalid;
      const expected = outcome(trip, plan);
      if (
        !equal(plain(expected), final.result) ||
        stage !== (expected.review ? '방문안 선택 · 검토안' : '방문안 선택 · 최종안')
      )
        return ['선택한 방문안의 검토 상태, 일정 또는 입장비가 일치하지 않습니다.'];
    }
    return [];
  } catch {
    return invalid;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const record = JSON.parse(readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, ''));
    const differences = await verifyRecord(record);
    console.log(
      differences.length
        ? differences.join('\n')
        : '기록된 계산 결과가 일치합니다. 작성자와 동의 여부는 별도로 확인하십시오.',
    );
    process.exitCode = differences.length ? 1 : 0;
  } catch {
    console.error('검증 파일과 실행 환경을 확인하십시오.');
    process.exitCode = 2;
  }
}

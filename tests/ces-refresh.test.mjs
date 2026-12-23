// Run in an isolated checkout. Exercise the actual generators and runtime entry point together.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {it} from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';

const source = fileURLToPath(new URL('../', import.meta.url));
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const write = (path, obj) => writeFileSync(path, JSON.stringify(obj));

it('명부의 신규·제외·표시명 변경을 일괄 적용하며 검증 실패 시 기존 자료를 보존합니다', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'ces-refresh-'));
  t.after(() => rmSync(cwd, { recursive:true, force:true }));
  const copy = relative => cpSync(join(source, relative), join(cwd, relative), {recursive:true});
  for (const file of ['package.json', 'tsconfig.json', 'scripts', 'src', 'outputs/CES-데이터-색인.json']) copy(file);
  const indexFile = join(cwd, 'outputs/CES-데이터-색인.json');
  const index = read(indexFile);
  const datasets = new Map(index.datasets.map(row => [row.id, row]));
  const ledgerPath = id => join(cwd, 'outputs', datasets.get(id).file);
  for (const id of ['directory','assignments','company_evidence_2027','occurrences','mapped_booths','hours','tech_express','movement','pass_prices']) {
    mkdirSync(dirname(ledgerPath(id)), {recursive:true});
    copy(join('outputs', datasets.get(id).file));
  }
  const run = () => execFileSync(process.execPath, ['scripts/refresh-ces.mjs'], {cwd, stdio:'pipe'});
  const facts = () => ['company','visit','program','movement','pass'].map(name =>
    readFileSync(join(cwd, 'src/events/ces2027', name+'Facts.ts'), 'utf8'));
  const original = facts();
  run();
  assert.deepEqual(facts(), original);
  const directory = read(ledgerPath('directory'));
  const evidence = read(ledgerPath('company_evidence_2027'));
  const removed = new Set(['0013A00001eXqrVQAS', '0013000001NBPgYAAX']);
  directory.exhibitors = directory.exhibitors.filter(row => !removed.has(row.exhibitor_id));
  const id = 'TEST-ONLY-2027';
  const url = 'https://exhibitors.ces.tech/8_0/exhibitor/exhibitor-details.cfm?exhid=' + id;
  directory.exhibitors.push({ exhibitor_id:id, official_name:'Current fixture', categories:[] });
  datasets.get('directory').count = directory.exhibitors.length;
  write(indexFile,index);
  write(ledgerPath('directory'),directory);
  const newCompany = {exhibitor_id:id, name:'Old fixture', directory_url:url, checked_at:'2026-12-09',
    product_or_role:{text:'Fixture', section:'Test facts', source:'https://example.org/fixture'},
    occurrence_refs:[], reviewed_products:['vehicle-sensor']};
  evidence.companies.push(newCompany);
  write(ledgerPath('company_evidence_2027'),evidence);

  // If a role is rejected no partially updated facts may escape into the site.
  const capability = {
    goal:'license', products:['vehicle-sensor'], question:'What is licensed?',
    evidence:{...newCompany.product_or_role, checked_at:'2026-12-14T10:30:00+09:00'},
    privateMemo:'fixture-internal',
  };
  for (const invalid of [
    {...capability, goal:'compare'},
    {...capability, goal:'compare', profileItems:[]},
    {...capability, occurrenceIds:['CES27-8e2bc83576d41861']},
    {...capability, markets:['']},
    {...capability, evidence:{...capability.evidence,checked_at:'2026-02-30'}},
    {...capability, evidence:{...capability.evidence,section:''}},
    {...capability, supportingRole:'false'},
  ]) {
    newCompany.reviewed_capabilities=[invalid];
    write(ledgerPath('company_evidence_2027'),evidence);
    assert.throws(run);
    assert.deepEqual(facts(), original);
  }
  newCompany.reviewed_capabilities=[capability, {...capability,goal:'compare',profileItems:['P028']}];
  const withdrawn = evidence.companies.find(c=>c.exhibitor_id==='001Pp00002UPafVIAT');
  withdrawn.reviewed_capabilities=[];
  withdrawn.reviewed_products=[];
  write(ledgerPath('company_evidence_2027'),evidence);

  // A failure in a later stage must not publish an earlier stage's unverified batch.
  const prices = read(ledgerPath('pass_prices'));
  for (const tracks of [[], [...prices.tracks,prices.tracks[0]], [{name:' Health '}]]) {
    write(ledgerPath('pass_prices'), {...prices, tracks});
    assert.throws(run);
    assert.deepEqual(facts(),original);
  }
  write(ledgerPath('pass_prices'),{...prices,currency:'INVALID'});
  assert.throws(run);
  assert.deepEqual(facts(),original);
  write(ledgerPath('pass_prices'),prices);
  const program = read(ledgerPath('occurrences'));
  const smart = program.activities.filter(r => r.track === 'Smart Home');
  assert.equal(smart.length,4);
  assert.ok(smart.every(r => r.track_product === null));
  const paid = program.activities.find(r => r.access === '유료 트랙' && r.track !== 'Smart Home');
  const included = program.activities.find(r => r.access === '패스 포함');
  const proof = {source:'https://example.org/track', section:'Test table',checked_at:'2026-12-14T10:30:00+09:00'};
  const product = 'Test-only sales name';
  prices.tracks.push({name:product});
  write(ledgerPath('pass_prices'),prices);
  function setTrack(row, fields) {
    write(ledgerPath('occurrences'), {...program,activities:program.activities.map(
      item => item.id === row.id ? {...item,...fields} : item
    )});
  }
  for (const [row,fields] of [
    [included,{track_product:product,track_evidence:proof}],
    [smart[0],{track_product:'Unknown',track_evidence:proof}],
    [smart[0],{track_product:product}],
    [smart[0],{track_product:product,track_evidence:{...proof,section:' '}}],
    [smart[0],{track_product:product,track_evidence:{...proof,checked_at:'2026-02-30'}}],
    [smart[0],{track_product:product,track_evidence:{...proof,source:'http://example.org/track'}}],
  ]) {
    setTrack(row,fields);
    assert.throws(run);
    assert.deepEqual(facts(),original);
  }
  paid.track_product=paid.track;
  setTrack(smart[0],{track_product:product,track_evidence:proof});
  write(ledgerPath('company_evidence_2027'),{...evidence,companies:[{...newCompany,directory_url:url+'x'}]});
  assert.throws(run);
  write(ledgerPath('company_evidence_2027'),evidence);
  run();
  const refreshed = facts();
  run();
  assert.deepEqual(facts(),refreshed);

  if (process.platform === 'win32') {
    const { createRequire } = await import('node:module');
    const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
    execFileSync(process.execPath, [tsc, '-p', 'tsconfig.json'], {cwd,stdio:'pipe'});
  } else execFileSync('tsc', ['-p','tsconfig.json'], {cwd,stdio:'pipe'});
  const load = file => import(pathToFileURL(join(cwd,'dist/assets/js',file)));
  const {companies, reviewedProducts} = await load('events/ces2027/companyFacts.js');
  const {visitChoices} = await load('events/ces2027/visits.js');
  const added = companies.find(c => c.id === id);
  assert.equal(added.name,'Current fixture');
  assert.equal(added.reviewedCapabilities.length,2);
  assert.deepEqual(added.reviewedCapabilities[0],{
    goal:'license',products:['vehicle-sensor'],question:'What is licensed?',
    evidence:{...newCompany.product_or_role,checked:'2026-12-14'},
  });
  assert.deepEqual(added.reviewedCapabilities[1].profileItems,['P028']);
  assert.deepEqual(reviewedProducts[withdrawn.exhibitor_id],[]);
  const {passFacts} = await load('events/ces2027/passFacts.js');
  assert.deepEqual(passFacts.trackNames,prices.tracks.map(t => t.name));
  const {programRows} = await load('events/ces2027/programFacts.js');
  const generated = row => programRows.find(r => r.id === row.id);
  assert.equal(generated(paid).trackProduct,paid.track);
  assert.equal(generated(smart[1]).trackProduct,null);
  assert.equal(generated(smart[0]).trackProduct,product);
  assert.deepEqual(generated(smart[0]).trackEvidence,{
    source:proof.source,section:proof.section,checked:'2026-12-14',
  });
  assert.deepEqual(companies.find(c=>c.id===withdrawn.exhibitor_id).reviewedCapabilities,[]);
  assert.ok(!JSON.stringify(companies).includes('fixture-internal'));
  assert.ok(companies.some(c=>!Object.hasOwn(c,'reviewedCapabilities')));
  const lau=companies.find(c=>c.id==='0013A00001YWENkQAP');
  assert.deepEqual(lau.reviewedCapabilities[0].markets,['싱가포르','Singapore']);
  assert.equal(lau.reviewedCapabilities[0].goal,'distribute');
  const oshkosh=companies.find(c=>c.id==='001Pp00000JA6z5IAD');
  assert.equal(oshkosh.reviewedCapabilities[0].supportingRole,true);
  assert.deepEqual(added.locations,[]);
  assert.deepEqual(reviewedProducts[id], ['vehicle-sensor']);
  assert.deepEqual(visitChoices(id),[]);
  const {CES_DATASET} = await load('events/ces2027/program.js');
  const {SAMPLE_EXHIBITORS} = await load('data/sample.js');
  const {surveyEdges} = await load('events/ces2027/movementFacts.js');
  assert.ok(!SAMPLE_EXHIBITORS.some(e => e.activityId === 'booth-dspace'));
  assert.ok(!CES_DATASET.activities.some(a => a.id === 'booth-dspace' || a.id.includes('0013000001NBPgYAAX')));
  assert.ok(!surveyEdges.some(e => e.from.includes('0013000001NBPgYAAX') || e.to.includes('0013000001NBPgYAAX')));
});

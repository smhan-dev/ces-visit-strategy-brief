// One disposable copy of only the indexed event files and the compiled engine.
// No access to application records, sessions, staff messages or investment notes.
import { readFileSync, writeFileSync, cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readLedger, ledgerPath } from '../scripts/current-ces-directory.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const change = JSON.parse(readFileSync(0, 'utf8'));
const draft = mkdtempSync(join(tmpdir(), 'ces-change-'));
const outputs = join(draft, 'outputs');
const code = join(draft, 'engine');
const generated = join(draft, 'src/events/ces2027');
const eventDir = join(code, 'events/ces2027');
const unique = (array, match) => {
  const rows = array.filter(match);
  if (rows.length !== 1) throw new Error('ambiguous');
  return rows[0];
};
const write = (key, value) =>
  writeFileSync(join(draft, ledgerPath(key).slice(root.length)), JSON.stringify(value));
function modify() {
  const { target, after, action, source, section, checked } = change;
  const proof = { source, section, checked_at: checked, text: after };
  if (target.kind === 'price') {
    const ledger = readLedger('pass_prices');
    const row = unique(ledger.public_prices, (r) => r.through === target.id);
    row[target.field] = Number(after);
    Object.assign(row, { source, section, checked });
    write('pass_prices', ledger);
  } else if (target.kind === 'company' || target.kind === 'role') {
    const ledger = readLedger('company_evidence_2027');
    const c = unique(ledger.companies, (r) => r.exhibitor_id === target.id);
    if (target.kind === 'company') c.product_or_role = proof;
    else if (action === 'withdraw') c.reviewed_capabilities.splice(target.index, 1);
    else c.reviewed_capabilities[target.index].evidence = proof;
    write('company_evidence_2027', ledger);
  } else if (target.kind === 'booth') {
    const places = readLedger('mapped_booths');
    const row = unique(
      places.assignments,
      (r) =>
        r.exhibitor_id === target.id &&
        r.location === target.location &&
        r.map_url === target.map &&
        r.map_area === target.area,
    );
    row.status = '재확인 보류';
    write('mapped_booths', places);
  } else {
    const ledger = readLedger('occurrences');
    const row = unique(ledger.activities, (r) => r.id === target.id);
    if (target.kind === 'track') {
      row.track_product = action === 'withdraw' ? null : after;
      if (action === 'withdraw') delete row.track_evidence;
      else row.track_evidence = { source, section, checked_at: checked };
      write('occurrences', ledger);
      return;
    }
    row.location = after;
    row.detail_checked = checked;
    row.sources = [...row.sources, source];
    const mapped = readLedger('mapped_activities');
    const place = unique(mapped.activities, (r) => r.id === target.id);
    place.place_as_published = after;
    place.hold_location = true;
    place.lookup = '새 장소 확인 필요';
    const companies = readLedger('company_evidence_2027');
    for (const c of companies.companies)
      for (const ref of c.occurrence_refs ?? []) if (ref.id === target.id) ref.location = after;
    write('company_evidence_2027', companies);
    write('occurrences', ledger);
    write('mapped_activities', mapped);
  }
}
async function run(base) {
  const load = (part) => import(pathToFileURL(join(base, 'events/ces2027', part + '.js')).href);
  const { planCesRequest } = await load('firstPlan');
  const { cesVersion } = await load('request');
  const q = {
    requestId: 'public-review',
    registrationDate: '2026-12-14',
    heldPass: 'none',
    visitDays: [{ date: '2027-01-07' }],
    ...change.example,
  };
  const result = planCesRequest({ ...q, version: cesVersion });
  const highlighted = change.target.kind === 'price' ? change.target.field : null;
  const plan =
    result.plans.find((p) => p.id === highlighted) ??
    result.plans.find((p) => p.id === result.decision.previewPlanId);
  return {
    snapshot: cesVersion.snapshot,
    recommended: result.recommendedPlanId,
    preview: plan?.id ?? null,
    status: result.recommendationState,
    price: plan?.price ?? null,
    saleHold: result.plans.some((p) => p.pass?.pendingTrackIds?.length),
    companies: [...new Set(result.goals.flatMap((g) => g.direct.map((m) => m.company.name)))],
    activities: plan?.days.flatMap((d) => d.activityIds) ?? [],
    reason: result.nextAction,
  };
}
try {
  const original = join(root, 'dist/assets/js');
  const before = await run(original);
  if (before.snapshot !== change.version.snapshot) throw new Error('version');
  mkdirSync(generated, { recursive: true });
  mkdirSync(outputs);
  writeFileSync(join(draft, 'package.json'), '{"type":"module"}');
  cpSync(join(root, 'scripts'), join(draft, 'scripts'), { recursive: true });
  cpSync(join(root, 'outputs/CES-데이터-색인.json'), join(outputs, 'CES-데이터-색인.json'));
  for (const key of [
    'directory',
    'assignments',
    'company_evidence_2027',
    'occurrences',
    'mapped_activities',
    'mapped_booths',
    'hours',
    'tech_express',
    'movement',
    'pass_prices',
  ]) {
    const originalPath = ledgerPath(key);
    const to = join(draft, originalPath.slice(root.length));
    mkdirSync(dirname(to), { recursive: true });
    cpSync(originalPath, to);
  }
  cpSync(original, code, { recursive: true });
  const generate = () =>
    execFileSync(process.execPath, ['scripts/refresh-ces.mjs'], { cwd: draft, stdio: 'pipe', timeout: 12000 });
  // A stale generator or an incomplete upstream refresh must not be attributed to the proposed edit.
  generate();
  for (const category of ['pass', 'program', 'visit', 'company', 'movement']) {
    const filename = category + 'Facts.ts';
    if (
      !readFileSync(join(generated, filename)).equals(
        readFileSync(join(root, 'src/events/ces2027', filename)),
      )
    )
      throw new Error('stale ledger');
  }
  modify();
  generate();
  for (const category of ['pass', 'program', 'visit', 'company', 'movement']) {
    const name = category + 'Facts';
    const text = readFileSync(join(generated, name + '.ts'), 'utf8');
    writeFileSync(join(eventDir, name + '.js'), stripTypeScriptTypes(text));
  }
  const after = await run(code);
  if (before.snapshot === after.snapshot) throw new Error('unchanged');
  process.stdout.write(JSON.stringify({ before, after }));
} catch (error) {
  // Communicate only a temporary failure or a validation failure to the parent.
  process.exitCode = error.code === 'ETIMEDOUT' ? 75 : 1;
} finally {
  rmSync(draft, { recursive: true, force: true });
}

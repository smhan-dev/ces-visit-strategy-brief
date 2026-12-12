// A standalone import updates one file. A full refresh validates all five inputs before publishing.
import {existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const output = fileURLToPath(new URL('../src/events/ces2027/', import.meta.url));
let pending;

export function emitFacts(filename, text) {
  if (pending) pending.set(filename, text);
  else writeFileSync(join(output, filename), text);
}

export async function refreshFacts() {
  pending = new Map();
  await import('./import-ces-companies.mjs');
  await import('./import-ces-program.mjs');
  await import('./import-ces-visits.mjs');
  await import('./import-ces-prices.mjs');
  await import('./import-ces-movement.mjs');

  // Stage on the same volume. If a file cannot be installed, undo the preceding replacements.
  const staging = mkdtempSync(join(output, '.refresh-'));
  const changes = [];
  const installed = [];
  try {
    for (const [name, text] of pending) {
      const file = join(output, name);
      const original = existsSync(file) ? readFileSync(file, 'utf8') : null;
      if (text === original) continue;
      const staged = join(staging, name);
      writeFileSync(staged, text);
      changes.push({file, original, staged});
    }
    for (const change of changes) {
      renameSync(change.staged, change.file);
      installed.push(change);
    }
  } catch (error) {
    for (const {file, original} of installed) {
      if (original === null) rmSync(file);
      else writeFileSync(file, original);
    }
    throw error;
  } finally {
    pending = undefined;
    rmSync(staging, {recursive:true, force:true});
  }
}

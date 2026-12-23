import { DatabaseSync, backup } from 'node:sqlite';
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';
import { createReadStream, createWriteStream, constants, existsSync, lstatSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, open, link, rm, rmdir, stat, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { dataPath, transaction } from './database.mjs';

const magic = Buffer.from('BNPCES01');
const headerBytes = magic.length + 12;
const tagBytes = 16;
const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const tables = [
  'users',
  'companies',
  'applications',
  'submissions',
  'submission_consents',
  'inbox_notices',
  'events',
  'outbox',
  'plan_versions',
  'consultations',
  'investment_requests',
  'case_events',
  'event_changes',
  'operator_audit',
];

function external(file) {
  const path = resolve(file);
  const parent = realpathSync(dirname(path));
  const storage = existsSync(dataPath) ? realpathSync(dataPath) : resolve(dataPath);
  if (
    parent === root ||
    parent.startsWith(root + sep) ||
    parent === storage ||
    parent.startsWith(storage + sep)
  )
    throw new Error('outside_required');
  if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new Error('symlink');
  return path;
}

export async function createKey(file) {
  await writeFile(external(file), randomBytes(32), { flag: 'wx', mode: 0o600, flush: true });
}
async function readKey(path) {
  const file = external(path);
  const info = await stat(file);
  if (typeof process.getuid !== 'function') throw new Error('backup_requires_posix');
  if (!info.isFile() || info.size !== 32 || info.mode & 0o077 || info.uid !== process.getuid())
    throw new Error('key_permissions');
  return readFile(file);
}
function validate(db) {
  if (
    db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
    db.prepare('PRAGMA foreign_key_check').get()
  )
    throw new Error('integrity');
  const counts = Object.fromEntries(
    tables.map((t) => {
      // Earlier snapshots predate auditing, consent or notice tables. All business tables remain mandatory.
      if (
        ['operator_audit', 'submission_consents', 'inbox_notices'].includes(t) &&
        !db.prepare("SELECT 1 FROM sqlite_schema WHERE name=?").get(t)
      )
        return [t, 0];
      return [t, db.prepare('SELECT count(*) AS n FROM ' + t).get().n];
    }),
  );
  if (
    counts.events !== counts.outbox ||
    counts.applications !== db.prepare('SELECT count(*) AS n FROM current_applications').get().n ||
    db.prepare('SELECT 1 FROM submissions WHERE NOT json_valid(profile)').get() ||
    db.prepare('SELECT 1 FROM plan_versions WHERE NOT json_valid(snapshot) OR NOT json_valid(request)').get()
  )
    throw new Error('inconsistent');
  return counts;
}
function inspect(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const result = validate(db);
    for (const t of ['sessions', 'staff', 'staff_roles']) {
      if (db.prepare('SELECT 1 FROM ' + t).get()) throw new Error('credentials');
    }
    return result;
  } finally {
    db.close();
  }
}
async function snapshot(source, path) {
  const db = new DatabaseSync(join(source, 'applications.sqlite'), { readOnly: true });
  try {
    await backup(db, path, { rate: 256 });
  } finally {
    db.close();
  }
  const copy = new DatabaseSync(path);
  try {
    copy.exec('PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; PRAGMA foreign_keys=ON');
    validate(copy);
    // Passwords, sessions and staff grants must never be reactivated by restoring a past backup.
    transaction(copy, () => copy.exec('DELETE FROM sessions; DELETE FROM staff_roles; DELETE FROM staff;'));
    copy.exec('VACUUM');
  } finally {
    copy.close();
  }
  return inspect(path);
}

async function encrypt(source, target, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const header = Buffer.concat([magic, iv]);
  cipher.setAAD(header);
  const out = createWriteStream(target, { flags: 'wx', mode: 0o600, flush: true });
  async function* content() {
    yield header;
    for await (const block of createReadStream(source)) yield cipher.update(block);
    yield cipher.final();
    yield cipher.getAuthTag();
  }
  await pipeline(content(), out);
}
async function decrypt(source, target, key) {
  const file = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const { size } = await file.stat();
    const header = Buffer.alloc(headerBytes),
      tag = Buffer.alloc(tagBytes);
    if (size <= headerBytes + tagBytes) throw new Error('invalid_backup');
    await file.read(header, 0, header.length, 0);
    await file.read(tag, 0, tag.length, size - tagBytes);
    if (!header.subarray(0, magic.length).equals(magic)) throw new Error('invalid_backup');
    const cipher = createDecipheriv('aes-256-gcm', key, header.subarray(magic.length));
    cipher.setAAD(header);
    cipher.setAuthTag(tag);
    await pipeline(
      file.createReadStream({ start: headerBytes, end: size - tagBytes - 1, autoClose: false }),
      cipher,
      createWriteStream(target, { flags: 'wx', mode: 0o600, flush: true }),
    );
  } finally {
    await file.close();
  }
  return inspect(target);
}

async function staging(parent, run) {
  const dir = await mkdtemp(join(parent, '.bnp-check-'));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function createBackup(source, output, keyFile) {
  const destination = external(output);
  for (const item of [destination, keyFile]) {
    const src = realpathSync(source);
    const parent = realpathSync(dirname(item));
    if (parent === src || parent.startsWith(src + sep)) throw new Error('separate_storage');
  }
  const key = await readKey(keyFile);
  if (realpathSync(dirname(destination)) === realpathSync(dirname(keyFile))) throw new Error('separate_key');
  if (existsSync(destination)) throw new Error('existing_output');
  return staging(source, async (work) => {
    const raw = join(work, 'snapshot.sqlite');
    const counts = await snapshot(source, raw);
    return staging(dirname(destination), async (out) => {
      const sealed = join(out, 'data.enc');
      await encrypt(raw, sealed, key);
      const checked = await decrypt(sealed, join(work, 'checked.sqlite'), key);
      if (JSON.stringify(checked) !== JSON.stringify(counts)) throw new Error('verification');
      // Exclusive publish after authentication and a full database integrity check.
      await link(sealed, destination);
      return counts;
    });
  });
}

export async function restoreBackup(input, keyFile, destination) {
  const key = await readKey(keyFile);
  const source = external(input);
  const target = external(destination);
  // Never overwrite a database, even when it appears to be empty or damaged.
  await mkdir(target, { mode: 0o700 });
  try {
    return await staging(target, async (work) => {
      const raw = join(work, 'restored.sqlite');
      const result = await decrypt(source, raw, key);
      const db = new DatabaseSync(raw);
      try {
        // Delivery or withdrawal after the backup cannot be inferred from the copy.
        db.exec("UPDATE outbox SET delivery='failed' WHERE delivery='pending'");
        if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='inbox_notices'").get())
          db.exec("UPDATE inbox_notices SET state='cancelled' WHERE state='pending'");
      } finally {
        db.close();
      }
      inspect(raw);
      await link(raw, join(target, 'applications.sqlite'));
      return result;
    });
  } catch (error) {
    // Only remove the empty directory created by this call.
    await rmdir(target).catch(() => {});
    throw error;
  }
}

// Only archives owned by this key and the opt-in rotation use this namespace.
// Retain seven successful daily snapshots even after days with no service.
export async function dailyBackup(source, folder, keyFile, now = new Date()) {
  const key = await readKey(keyFile);
  const prefix = 'bnp-auto-' + createHash('sha256').update(key).digest('hex').slice(0, 16) + '-';
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(now);
  const filename = prefix + day + '.enc';
  const destination = external(join(realpathSync(folder), filename));
  if (existsSync(destination)) {
    // Verify an existing file after a restart or key change. A damaged file does not count as success.
    await staging(source, (work) => decrypt(destination, join(work, 'daily.sqlite'), key));
    return;
  }
  await createBackup(source, destination, keyFile);
  const files = (await readdir(folder))
    .filter((name) => name.startsWith(prefix) && /^\d{4}-\d{2}-\d{2}\.enc$/.test(name.slice(prefix.length)))
    .sort();
  if (files.at(-1) !== filename) return;
  for (const old of files.slice(0, -7)) await rm(join(folder, old));
}

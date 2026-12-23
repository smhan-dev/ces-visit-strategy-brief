// Unsaved operator input. It stays in this browser tab, separated by staff account and record,
// and is removed after saving or signing out. It is never sent to the server.
const prefix = 'bnp-operator-draft.';
export type DraftKind = 'review' | 'consult' | 'invest';
const memory = new Map<string, string>();
const name = (account: string, kind: DraftKind, id: string) => prefix + [account, kind, id].join('.');

export function readDraft<T extends { revision: number }>(account: string, kind: DraftKind, id: string): T | null {
  const key = name(account, kind, id);
  try {
    const raw = window.sessionStorage.getItem(key) ?? memory.get(key);
    const value = raw ? (JSON.parse(raw) as T) : null;
    return value && typeof value === 'object' && Number.isInteger(value.revision) ? value : null;
  } catch {
    return null;
  }
}

export function writeDraft(account: string, kind: DraftKind, id: string, value: { revision: number }) {
  const key = name(account, kind, id);
  const raw = JSON.stringify(value);
  try {
    window.sessionStorage.setItem(key, raw);
  } catch {
    memory.set(key, raw);
  }
}

export function clearDraft(account: string, kind: DraftKind, id: string) {
  const key = name(account, kind, id);
  memory.delete(key);
  try {
    window.sessionStorage.removeItem(key);
  } catch {}
}

export function clearDrafts() {
  memory.clear();
  try {
    for (const key of Object.keys(window.sessionStorage)) if (key.startsWith(prefix)) window.sessionStorage.removeItem(key);
  } catch {}
}

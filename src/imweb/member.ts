import { snapshotId } from '../events/ces2027/request.js';
import { forgetWidgetCustomer, read, scopeDraft, write } from '../store.js';
import { h } from '../ui/dom.js';

export const attribute = (name: string) => window.frameElement?.getAttribute('data-' + name)?.trim() ?? '';
export const configured = () => /^\/[\w-]+$/.test(attribute('record')) && !!attribute('retention');

function memberId(value: unknown) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : undefined;
}
export function member(host = window.parent) {
  try {
    if (Reflect.get(host, 'IS_GUEST') === true) return '';
    return memberId(Reflect.get(host, 'MEMBER_UID'));
  } catch {
    return undefined;
  }
}

const marker = (id: string) => snapshotId(['scoped-member', id]);
let owner: string | undefined;
let locked = false;
export function recording() {
  return configured() && !locked && !!owner && owner === member() && read('member') === marker(owner);
}

// A member marker only separates drafts. Imweb must enforce page and form permissions.
export function separateMembers() {
  const current = member();
  const previous = read<string>('member');
  // The file preview is local only, with delivery disabled and no member.
  if (window.parent.location.protocol === 'file:') return true;
  const id = current ? marker(current) : null;
  if (!id || previous !== id) forgetWidgetCustomer();
  write('member', id);
  if (id) scopeDraft(id, 1);
  owner = current;
  return !!owner;
}

async function signedInMember(signal: AbortSignal) {
  // Membership checks must not open the recording form for visitors who declined.
  const host = window.parent.location;
  const response = await fetch(new URL(host.pathname + host.search, host.origin), {
    cache: 'no-store',
    signal,
    redirect: 'manual',
  });
  if (response.type === 'opaqueredirect' || response.status === 401 || response.status === 403) return '';
  if (!response.ok) return undefined;
  // Never attach the response to the active page. Text, comments, data-id and
  // script strings are not the planner container, even on a signed-in HTTP 200.
  const page = new DOMParser().parseFromString(await response.text(), 'text/html');
  const present = page.querySelector('div#bnp-ces-2027') !== null;
  for (const script of page.scripts) {
    for (const [, encoded] of script.textContent.matchAll(/atob\(\s*['"]([\w+/=]+)['"]\s*\)/g)) {
      try {
        const decoded = atob(encoded!);
        if (!decoded.includes('"MEMBER_UID"')) continue;
        const values = JSON.parse(decoded);
        if (values.IS_GUEST === true || !present) return '';
        return memberId(values.MEMBER_UID);
      } catch {
        /* Other encoded blocks are unrelated to membership. */
      }
    }
  }
  return undefined;
}

export function watchMember(pause: () => void, resume?: () => void) {
  if (!owner) return;
  const ownerKey = marker(owner);
  const host = window.parent;
  const root = document.getElementById('app')!;
  const message = h('div', { class: 'wrap', role: 'status', hidden: true });
  document.body.append(message);
  const listeners = new AbortController();
  const opts = { signal: listeners.signal };
  let check: AbortController | undefined;
  function lock() {
    check?.abort();
    check = undefined;
    locked = true;
    root.hidden = true;
    root.inert = true;
    message.hidden = false;
    message.textContent = '회원 정보를 확인하고 있습니다.';
    pause();
  }
  function leave() {
    lock();
    // An older page restored from history must not clear a newer member's draft.
    if (read('member') === ownerKey) forgetWidgetCustomer();
    root.replaceChildren();
    host.location.reload();
  }
  async function verify() {
    lock();
    if (host.document.visibilityState !== 'visible') return;
    if (member() !== owner || /(?:^|; )_imweb_login_state=N(?:;|$)/.test(host.document.cookie))
      return leave();
    const current = (check = new AbortController());
    const timer = setTimeout(() => current.abort(), 10000);
    const now = await signedInMember(current.signal).catch(() => undefined);
    clearTimeout(timer);
    if (current !== check) return;
    check = undefined;
    if (host.document.visibilityState !== 'visible') return;
    if (now === undefined) {
      message.replaceChildren(
        '회원 정보를 확인할 수 없습니다. ',
        h('button', { type: 'button', class: 'text-action', onclick: () => { if (!check) void verify(); } }, '다시 확인'),
      );
      return;
    }
    if (now !== owner || member() !== owner || read('member') !== ownerKey || !root.hasChildNodes())
      return leave();
    locked = false;
    root.hidden = root.inert = false;
    message.hidden = true;
    resume?.();
  }
  const recover = () => {
    if (locked && !check) void verify();
  };
  const wake = () => {
    if (locked && !check && !message.querySelector('button')) void verify();
  };
  host.addEventListener('pagehide', lock, opts);
  host.addEventListener('pageshow', (e) => {
    if (e.persisted) recover();
  }, opts);
  host.document.addEventListener('visibilitychange', () => {
    if (host.document.visibilityState !== 'visible') lock();
    else if (!check) void verify();
  }, opts);
  // Switching between side-by-side browser windows may not change visibility.
  host.addEventListener('blur', () => {
    if (!host.document.hasFocus()) lock();
  }, opts);
  host.addEventListener('focus', recover, opts);
  // Clicking directly back into the widget iframe may focus only this frame.
  window.addEventListener('focus', recover, opts);
  document.addEventListener('pointerdown', wake, opts);
  document.addEventListener('keydown', wake, opts);
  host.document.addEventListener(
    'click',
    (e) => {
      if ((e.target as Element | null)?.closest?.('a[href*="/logout.cm"]')) {
        lock();
        forgetWidgetCustomer();
        root.replaceChildren();
      }
    },
    { capture: true, signal: listeners.signal },
  );
  window.addEventListener('pagehide', (event) => {
    // A cached iframe keeps this document. The parent still needs its restore listeners.
    if (event.persisted) return;
    check?.abort();
    listeners.abort();
  }, opts);
}

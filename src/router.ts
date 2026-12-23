/** afterMount가 true를 돌려주면 화면이 초점을 직접 옮긴 것이므로 제목 초점을 건너뛴다. */
export type View = (ctx: ViewContext) => {
  title: string;
  node: Node;
  navigation?: HTMLElement;
  afterMount?: () => boolean | void;
};

export interface ViewContext {
  navigate: (path: string, replace?: boolean) => void;
  rerender: (opts?: { focusMain?: boolean }) => void;
}

/** 경로 정규화: /routes/ → /routes, /index.html → / */
export function normalizePath(p: string): string {
  let path = p.replace(/\/index\.html$/, '/');
  if (path.length > 1) path = path.replace(/\/+$/, '');
  return path || '/';
}

import { appHref, imweb, toAppPath } from './base.js';

export function createRouter(
  root: HTMLElement,
  routes: Record<string, View>,
  notFound: View,
  wrap: (path: string, node: Node, navigation?: HTMLElement) => Node,
  before?: (path: string, view: View) => Promise<View | undefined>,
) {
  let memoryHash = '';
  const currentPath = () => normalizePath(imweb ? (memoryHash || location.hash).slice(1) : toAppPath(window.location.pathname));
  const currentRoute = () => currentPath() + window.location.search;
  let lastRoute = '';
  let generation = 0;
  const render = async (opts: { focusMain?: boolean } = {}) => {
    const path = currentPath();
    const current = ++generation;
    if (before) {
      lastRoute = currentRoute();
      const loading = document.createElement('p');
      loading.className = 'sr-only';
      loading.setAttribute('role', 'status');
      loading.textContent = '신청 정보를 확인하고 있습니다.';
      root.replaceChildren(loading);
    }
    const override = before ? await before(path, routes[path] ?? notFound) : undefined;
    if (current !== generation) return;
    const view = override ?? routes[path] ?? notFound;
    const out = view(ctx);
    document.title = out.title;
    lastRoute = currentRoute();
    root.replaceChildren(wrap(currentPath(), out.node, out.navigation));
    const handled = out.afterMount?.() === true;
    if (opts.focusMain && !handled) {
      const h1 = root.querySelector<HTMLElement>('main h1');
      if (h1) {
        h1.setAttribute('tabindex', '-1');
        h1.focus({ preventScroll: true });
      }
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
    }
  };
  const navigate = (path: string, replace = false) => {
    if (imweb) {
      const nextHash = appHref(path);
      if (path !== currentPath()) {
        memoryHash = '';
        try {
          history[replace ? 'replaceState' : 'pushState']({}, '', location.href.split('#')[0] + nextHash);
        } catch {
          // A srcdoc frame can resolve a relative hash against the host page.
          // Stay inside this app even when its browser blocks History writes.
          memoryHash = nextHash;
        }
      }
      render({ focusMain: true });
      return;
    }
    const target = new URL(appHref(path), window.location.origin);
    if (normalizePath(toAppPath(target.pathname)) + target.search !== currentRoute()) {
      window.history[replace ? 'replaceState' : 'pushState']({}, '', appHref(path));
    }
    render({ focusMain: true });
  };
  const ctx: ViewContext = { navigate, rerender: render };

  // 같은 화면 안의 위치 이동(#)은 다시 그리지 않는다. 화면 경로가 바뀐 경우만 새로 그린다.
  window.addEventListener('popstate', () => {
    memoryHash = '';
    if (currentRoute() === lastRoute) return;
    render({ focusMain: true });
  });
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a[data-link]') as HTMLAnchorElement | null;
    if (imweb && a?.hash.startsWith('#/')) {
      e.preventDefault();
      navigate(a.hash.slice(1));
      return;
    }
    if (!a || a.origin !== window.location.origin) return;
    e.preventDefault();
    navigate(toAppPath(a.pathname) + a.search);
  });
  return { render, navigate };
}

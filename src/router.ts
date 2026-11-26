export type View = (ctx: ViewContext) => { title: string; node: Node; afterMount?: () => void };

export interface ViewContext {
  navigate: (path: string) => void;
  rerender: (opts?: { focusMain?: boolean }) => void;
}

/** 경로 정규화: /routes/ → /routes, /index.html → / */
export function normalizePath(p: string): string {
  let path = p.replace(/\/index\.html$/, '/');
  if (path.length > 1) path = path.replace(/\/+$/, '');
  return path || '/';
}

import { appHref, toAppPath } from './base.js';

export function createRouter(root: HTMLElement, routes: Record<string, View>, notFound: View, wrap: (path: string, node: Node) => Node) {
  const render = (opts: { focusMain?: boolean } = {}) => {
    const path = normalizePath(toAppPath(window.location.pathname));
    const view = routes[path] ?? notFound;
    const out = view(ctx);
    document.title = out.title;
    root.replaceChildren(wrap(path, out.node));
    out.afterMount?.();
    if (opts.focusMain) {
      const h1 = root.querySelector<HTMLElement>('main h1');
      if (h1) {
        h1.setAttribute('tabindex', '-1');
        h1.focus({ preventScroll: true });
      }
      window.scrollTo(0, 0);
    }
  };
  const navigate = (path: string) => {
    if (normalizePath(path) !== normalizePath(toAppPath(window.location.pathname))) {
      window.history.pushState({}, '', appHref(path));
    }
    render({ focusMain: true });
  };
  const ctx: ViewContext = { navigate, rerender: render };

  window.addEventListener('popstate', () => render({ focusMain: true }));
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a[data-link]') as HTMLAnchorElement | null;
    if (!a || a.origin !== window.location.origin) return;
    e.preventDefault();
    navigate(toAppPath(a.pathname));
  });
  return { render, navigate };
}

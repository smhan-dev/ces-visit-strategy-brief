import type { View } from '../router.js';
import { getActiveSlot, scopeDraft } from '../store.js';
import { api, RequestError, setApprovedProfile, errorText } from './client.js';
import type { Account, ApplicationRow, Application } from './contracts.js';
import { board } from '../operator/board.js';
import { customerPortal } from '../ui/applicationPortal.js';
import { failure, login } from '../ui/session.js';
import { h } from '../ui/dom.js';

const privatePaths = ['/brief', '/purpose', '/recommend', '/booths', '/routes', '/compare', '/plan'];
export async function beforePortalView(path: string, view: View): Promise<View | undefined> {
  setApprovedProfile(null);
  const operator = path === '/operator';
  if (!operator && path !== '/apply' && (!privatePaths.includes(path) || getActiveSlot() !== 'own')) return;
  try {
    if (operator) return board(await api<{ email: string; items: ApplicationRow[] }>('/admin/applications'));
    if (path === '/apply') return customerPortal(await api<Account>('/me'));
    const access = await api<{ profile: Application['profile']; applicationId: string; version: number }>(
      '/access',
    );
    return (ctx) => {
      scopeDraft(access.applicationId, access.version);
      setApprovedProfile(access.profile);
      return view(ctx);
    };
  } catch (error) {
    if (error instanceof RequestError) {
      if (error.status === 401) return login(operator ? 'operator' : 'customer');
      if (error.status === 403 && privatePaths.includes(path)) {
        return (ctx) => ({
          title: '신청 상태 확인',
          node: h('div'),
          afterMount: () => ctx.navigate('/apply'),
        });
      }
    }
    return (ctx) => {
      const node = h('section', { class: 'wrap portal-login' });
      failure(ctx, node, errorText(error));
      return { title: '연결 확인', node };
    };
  }
}

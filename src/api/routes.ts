import type { View } from '../router.js';
import { getActiveSlot, isSubmitted, scopeDraft, setActiveSlot } from '../store.js';
import { api, RequestError, setApprovedProfile, errorText } from './client.js';
import type { Account, CustomerHistory, Application } from './contracts.js';
import { workspace } from '../operator/workspace.js';
import { customerHistory } from '../ui/customerHistory.js';
import { customerPortal } from '../ui/applicationPortal.js';
import { failure, login } from '../ui/session.js';
import { h } from '../ui/dom.js';

const privatePaths = ['/brief', '/purpose', '/review', '/recommend', '/booths', '/routes', '/compare', '/plan'];
export async function beforePortalView(path: string, view: View): Promise<View | undefined> {
  setApprovedProfile(null);
  const operator = path === '/operator' || path.startsWith('/operator/');
  // A public example can be viewed, but starting or editing a customer's plan requires approval.
  if (['/purpose', '/brief', '/review', '/booths'].includes(path)) setActiveSlot('own');
  if (
    !operator &&
    path !== '/consult' &&
    path !== '/apply' &&
    (!privatePaths.includes(path) || getActiveSlot() !== 'own')
  )
    return;
  try {
    if (operator) return await workspace(path);
    if (path === '/consult') return customerHistory(await api<CustomerHistory>('/plans'));
    if (path === '/apply') return customerPortal(await api<Account>('/me'));
    const saved = path === '/plan' ? await api<CustomerHistory>('/plans') : null;
    const latest = saved?.plans.find(plan => !plan.review) ?? saved?.plans[0];
    if (saved && latest && !saved.currentVersion) return customerHistory(saved, latest.id);
    const access = await api<{ profile: Application['profile']; applicationId: string; version: number }>(
      '/access',
    );
    return (ctx) => {
      scopeDraft(access.applicationId, access.version);
      setApprovedProfile(access);
      if (saved && latest && !isSubmitted()) return customerHistory(saved, latest.id)(ctx);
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

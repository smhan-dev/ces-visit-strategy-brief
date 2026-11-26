import { safeHttpsUrl } from '../engine/exhibitors.js';
import { h } from './dom.js';

/**
 * 공식 출처 링크. 확인된 HTTPS 주소만 링크로 만들고, 고객 입력을 주소에 덧붙이지 않는다.
 * 주소가 잘못됐으면 글자로만 보이고 ‘주소 확인 필요’를 붙인다.
 */
export function sourceLink(label: string, url: string): HTMLElement {
  const safe = safeHttpsUrl(url);
  if (!safe) return h('span', { class: 'src-invalid' }, `${label} (주소 확인 필요 · 링크 비활성)`);
  return h('a', { href: safe, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer', class: 'src-link' }, label);
}

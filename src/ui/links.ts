import { safeHttpsUrl } from '../engine/exhibitors.js';
import { h } from './dom.js';

const sourceNames: Record<string, string> = {
  schedule: 'CES 행사 일정',
  'registration-information': '등록 자격 및 패스',
  'media-days': '미디어 데이',
  'cta-announces-expanded-official-ces-2027-media-days-schedule': '미디어 데이 일정 공지',
  'conference-program': '콘퍼런스 프로그램',
  'ces-foundry': 'CES Foundry 안내',
  'your-guide-to-ces-stages': '발표 무대 안내',
  'lenovo-keynote': '레노버 기조연설',
  'showstoppers-announces-4-power-session-briefings-before-press-event-at-ces-2027': 'ShowStoppers 브리핑 안내',
  'hardware-festival': '하드웨어 페스티벌',
  'investor-program': '투자자 프로그램',
  'startup-world-cup-las-vegas-regional-2027-tickets-2002566288677': '스타트업 월드컵 참가 안내',
  'cta-member-benefits-at-ces': 'CTA 회원 혜택',
  'lv-register': '행사 등록 안내',
  'ces-ai-trainings': 'CES AI 교육 안내',
};

/**
 * 공식 출처 링크. 확인된 HTTPS 주소만 링크로 만들고, 고객 입력을 주소에 덧붙이지 않는다.
 * 주소가 잘못됐으면 글자로만 보이고 ‘주소 확인 필요’를 붙인다.
 */
export function sourceLink(label: string, url: string): HTMLElement {
  const generated = label.match(/^(.+) · 근거 (\d+)$/);
  if (generated) label = sourceNames[generated[1]!] ?? '관련 자료 ' + generated[2];
  const safe = safeHttpsUrl(url);
  if (!safe) return h('span', { class: 'src-invalid' }, `${label} (주소 확인 필요 · 링크 비활성)`);
  return h('a', { href: safe, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer', class: 'src-link' }, label);
}

import { safeHttpsUrl } from '../engine/exhibitors.js';
import { h } from '../ui/dom.js';

export function contactLink() {
  const url = safeHttpsUrl(window.frameElement?.getAttribute('data-contact')?.trim());
  if (!url) return null;
  return h('a', {class:'btn btn-primary', href:url, target:'_blank', rel:'noopener noreferrer'}, 'BNP 상담 신청');
}

// Print only the selected itinerary, never the surrounding Imweb page.
export function printWidgetPlan() {
  const plan = document.querySelector('.print-plan');
  if (!plan) return;
  const preview = window.open('', '_blank');
  if (!preview) {
    window.print();
    return;
  }
  try {
    preview.opener = null;
    const doc = preview.document;
    doc.documentElement.lang = 'ko';
    doc.title = 'CES 2027 방문안';
    doc.head.append(h('meta',{name:'viewport',content:'width=device-width, initial-scale=1'}));
    for (const style of document.querySelectorAll('style')) doc.head.append(style.cloneNode(true));
    doc.head.append(h('style', null, `
      @media print {
        .print-plan .brief-entry {padding-block:2mm}
        .print-plan .brief-entry p {margin-block:.5mm}
        .print-plan .brief-appendix h3 {margin-top:3mm}
      }
      @media screen {
        body {max-width: 800px; padding:24px; margin:auto}
        .print-plan {display:block; overflow-wrap:anywhere}
        .print-plan :is(h2,h3,h4,section,aside) {margin:1.2em 0 .6em}
        .print-plan :is(small,strong,a) {margin-right: .6em}
        .brief-row,.brief-entry {border-top:1px solid #ddd; padding:12px 0}
      }`));
    const action = doc.createElement('button');
    action.className = 'btn btn-primary no-print';
    action.textContent = '인쇄 / PDF 저장';
    action.onclick = () => preview.print();
    doc.body.append(action, plan.cloneNode(true));
    preview.focus();
    preview.print();
  } catch {
    window.print();
  }
}

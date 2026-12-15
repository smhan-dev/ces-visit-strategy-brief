import { DATE_SHORT } from '../data/labels.js';
import { usd } from '../engine/format.js';
import { CES_COMPANY_CATALOG } from '../events/ces2027/companyCatalog.js';
import { exhibitHours } from '../events/ces2027/visitFacts.js';
import type { ViewContext } from '../router.js';
import { getDraft, saveDraft } from '../store.js';
import { h } from './dom.js';
import { button } from './input.js';
import { sourceLink } from './links.js';
import type { Trip } from './refine.js';

const reasons = ['관심 제품', '선택한 분야', '사업 품목 관련', '사업 분야 관련', '전시 분야'];
const directoryOnly = new Set(CES_COMPANY_CATALOG.registrations.filter((company) => company.directoryOnly).map((company) => company.id));
export function discoveryPanel(trip: Trip, ctx: ViewContext, editable: boolean) {
  const d = trip.discovery;
  if (!d) return null;
  const price = d.price;
  const held = d.heldPass === 'standard' || d.heldPass === 'premium';
  const cost = price.confirmedUpper === null ? '등록 요금 확인 필요'
    : held ? '보유 패스로 전시 입장 가능'
    : (d.heldPass === 'unknown' ? '미보유 가정 · ' : '') +
      'Standard 일반 등록 ' + usd(price.confirmedUpper) + ' / 1인' +
      (price.conditional ? ' · 대표단 전용 요금은 조건 확인 필요' : '');
  const canAdd = editable && !d.outside && d.datesFixed && price.state !== 'over-limit' &&
    price.state !== 'unavailable';
  const selected = new Set<string>();
  const add = button('방문 후보 선택 후 다시 계산', () => {
    const draft = getDraft();
    for (const refId of selected) {
      if (!draft.targets.some(t => t.refId === refId))
        draft.targets.push({ kind: 'booth', refId, priority: 'nice' });
    }
    saveDraft(draft);
    ctx.navigate('/recommend');
  }, true);
  add.disabled = true;
  const first = d.picks[0]!;
  const commonSlots = d.picks.every(c => JSON.stringify(c.slots) === JSON.stringify(first.slots));
  const times = (c: typeof first) => c.slots.map(s => DATE_SHORT[s.date] + ' ' + s.start + '–' + s.end).join(' · ');
  const message = d.outside ? '선택하신 시간에는 부스를 방문하기 어렵습니다. 아래 전시 시간을 참고해 방문 조건을 조정할 수 있습니다.'
    : !d.datesFixed ? '희망 방문일을 정하면 부스를 일정에 담을 수 있습니다.'
    : price.state === 'over-limit' ? '전시 입장비가 예산 상한을 초과합니다. 패스 보유 여부와 예산을 확인하십시오.'
    : price.state === 'unavailable' ? '등록 가능 여부를 먼저 확인하십시오.' : '';
  return h('section', { class: 'discovery no-print', 'aria-label': '둘러볼 만한 부스' },
    h('h2', null, d.general ? 'CES 전시 둘러보기' : '둘러볼 만한 부스'),
    h('p', null, d.general ? '관심 조건과 직접 연결되는 부스가 부족해 서로 다른 분야의 전시를 소개합니다.'
      : '관련 제품과 사업 분야를 기준으로 골랐습니다. 거래 의향과 현장 시연, 미팅 가능 여부는 별도 확인이 필요합니다.'),
    message ? h('p', { class: 'discovery-note' }, message) : null,
    h('div', { class: 'discovery-meta' },
      h('span', null, cost, ' · ', sourceLink('등록 요금', trip.priceEvidence.passSource)),
      commonSlots ? h('span', null, times(first), ' · 현지 시각 · ', sourceLink('전시 시간', exhibitHours[0]!.source)) : null),
    h('div', { class: 'discovery-list' }, d.picks.map(c => {
      const toggle = h('input', { type: 'checkbox', 'aria-label': c.name + ' 선택', onchange: () => {
        if (toggle.checked) selected.add(c.visitId);
        else selected.delete(c.visitId);
        add.disabled = !selected.size;
        add.textContent = selected.size ? '부스 ' + selected.size + '곳 담고 다시 계산' : '방문 후보 선택 후 다시 계산';
      } });
      const registrationOnly = directoryOnly.has(c.companyId);
      return h('article', { 'data-visit': c.visitId },
        h('span', { class: 'discovery-field' }, reasons[c.tier], ' · ', c.field),
        h('h3', null, c.name),
        h('p', null, registrationOnly ? '공식 명부의 참가 분야와 부스를 확인했습니다. 구체적인 전시 제품은 별도 확인이 필요합니다.' : c.product.text),
        h('p', { class: 'discovery-place' }, c.location),
        c.shared ? h('small', null, '공동 배정 부스입니다. 기업별 위치는 현장에서 확인하십시오.') : null,
        commonSlots ? null : h('small', null, times(c), ' · 현지 시각'),
        h('div', { class: 'discovery-links' },
          sourceLink(c.floorMap ? '부스 도면' : '공식 지도', c.map),
          sourceLink('기업 등록', c.directory),
          !registrationOnly && c.product.source !== c.directory ? sourceLink('제품 자료', c.product.source) : null),
        c.product.checked ? h('small', null, registrationOnly ? '행사 등록 확인일 ' : '제품 자료 확인일 ', c.product.checked) : null,
        canAdd ? h('label', null, toggle, '방문 후보로 선택') : null,
      );
    })),
    h('p', { class: 'discovery-question' }, h('strong', null, '현장에서 물어볼 질문'), ' ', d.question),
    canAdd ? h('div', { class: 'discovery-action' }, add,
      h('span', null, '선택한 부스는 가능한 시간에만 배정합니다. 필수 방문과 이동 조건도 다시 확인합니다.'))
      : editable ? button('날짜·예산 확인', () => ctx.navigate('/brief')) : null,
  );
}

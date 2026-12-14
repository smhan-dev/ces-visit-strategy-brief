import type {Brief, Priority} from '../engine/types.js';
import {usd} from '../engine/format.js';
import type {RequestedItem, RequestedPasses} from '../events/ces2027/requestedPasses.js';
import {passFacts} from '../events/ces2027/passFacts.js';
import {sourceLink} from './links.js';
import {h} from './dom.js';

interface EditPriority {
  (item: RequestedItem, value: Priority): void;
}

function conclusion(group: RequestedPasses['groups'][number], brief: Brief) {
  const d = group.decision;
  if (group.state === 'ineligible') return '입장할 수 없다고 입력한 활동이 있습니다. 패스를 구매해도 이 조합은 충족되지 않습니다.';
  if (group.state === 'must-conflict') return '필수 방문끼리 시간이 겹쳐 한 사람이 모두 참석할 수 없습니다. 참석할 회차를 정하면 필요한 구매가 정해집니다. 아래 금액은 모두 담았을 때의 참고값입니다.';
  if (group.state === 'not-on-visit') return '선택한 활동이 이 방문일·가용 시간에 들어가지 않아 계산할 구매가 없습니다. 방문일이나 가용 시간을 바꾸면 다시 견적합니다.';
  if (group.state === 'follow-up-only') return '입장비를 계산할 방문 활동이 없습니다. 미팅·시연은 해당 기업에 따로 확인할 수 있습니다.';
  if (group.state === 'exclusive') return '주최 측이 같은 시간의 두 교육 중 한 과정만 허용합니다. 수강할 과정을 먼저 선택하십시오.';
  const cap = brief.budgetUsd;
  if (group.state === 'unavailable') return '등록 예정일에 구매할 수 있는 패스를 확인하지 못했습니다.';
  if (cap !== null && group.state === 'over-target' && d?.best &&
      (group.lower < cap || (group.lower === cap && !d.openLower)))
    return `${d.best.label} 기준으로 희망 예산을 ${usd(d.upper - cap)} 초과합니다. 다른 구매 방법은 추가금 또는 자격을 확인해야 합니다.`;
  if (cap !== null && cap === group.lower && (group.state === 'over-limit' || group.state === 'over-target'))
    return '확인된 금액이 예산과 같고 미확인 추가 결제가 더 필요합니다. 정확한 초과액은 금액 확인 후 알 수 있습니다.';
  if (cap !== null && group.state === 'over-limit') return `절대 예산 ${usd(cap)}으로 충족할 수 없습니다. 확인된 추가 입장비만으로 ${usd(group.lower - cap)} 초과합니다.`;
  if (cap !== null && group.state === 'over-target') return `희망 예산 ${usd(cap)}을 최소 ${usd(group.lower - cap)} 초과합니다. 이 활동은 선택안으로 유지할 수 있습니다.`;
  if (group.state === 'confirmed' && !d) return `주최자 별도 입장권의 추가 결제액은 ${usd(group.externalSubtotal)}입니다.`;
  if (!d || group.state === 'check-access') return '전체 활동의 입장 가능 여부는 추가 확인이 필요합니다.';
  if (d.state === 'unconfirmed') return '구매를 결정하기 전에 미확인 금액 또는 할인 자격을 확인해야 합니다.';
  const best = d.best!;
  if (best.spend.known === 0 && group.pass?.mode === 'held-covers')
    return '이미 보유한 입장 상품으로 추가 결제 없이 방문할 수 있습니다.';
  const title = best.spend.known === 0 ? '추가 결제가 필요하지 않습니다.' :
    `${best.label} 기준 추가 결제액은 ${usd(best.spend.known)}입니다.`;
  return title + (!d.cheapestKnown ? ' 다른 구매 방법의 단가가 미확인이므로 최저가는 아직 판단할 수 없습니다.' : '');
}

export function purchasePanel(data: RequestedPasses, brief: Brief, edit?: EditPriority,
  accessChange?: (id:string, value:string) => void, multiDay = false) {
  const itemRow = (item: RequestedItem, i: number) => {
    const a = item.activity;
    const t = a?.facts.timing;
    const name = [t?.kind === 'fixed' ? t.date.slice(5) + ' ' + t.start + '–' + t.end : '',
      a?.facts.program?.admission].filter(Boolean).join(' · ');
    const ac = a?.facts.access;
    const receipt = (ac?.kind === 'track' && brief.heldPass === 'standard' && brief.ownedTracks?.includes(ac.trackId)) ||
      ((ac?.kind === 'separate-ticket' || a?.facts.program?.externalFee != null) && a && brief.ownedTickets?.includes(a.id));
    return h('li', {class:'admission-selection'}, h('span', null, item.title,
      receipt ? h('small',{class:'block'}, '이미 구매한 입장 상품 · 추가금 $0') : null,
      name ? h('small', {class:'block'}, receipt ? '공개 입장 조건 · ' + name : name) : null,
      item.restricted && accessChange ? h('label',{class:'block small'}, '개별 자격·초청·예약 ',
        h('select',{id:'admission-access-'+i, 'aria-label':item.title+' 입장 확인',onchange:(e:Event) =>
          accessChange(item.activity!.id,(e.target as HTMLSelectElement).value)},
          h('option',{value:'',selected:!item.accessAnswer},'확인 전'),
          h('option',{value:'confirmed',selected:item.accessAnswer==='confirmed'},'해당 조건 확보'),
          h('option',{value:'denied',selected:item.accessAnswer==='denied'},'입장 불가'))) :
        item.accessAnswer ? h('small',{class:'block'},'고객 입력 · '+(item.accessAnswer === 'confirmed' ? '해당 조건 확보' : '입장 불가')) : null),
      edit ? h('select', {id:'visit-priority-'+i, 'aria-label':item.title+' 방문 우선순위', onchange:(e:Event) =>
        edit(item, (e.target as HTMLSelectElement).value as Priority)},
        h('option',{value:'must',selected:item.priority==='must'},'필수 방문'),
        h('option',{value:'nice',selected:item.priority==='nice'},'선택 방문'))
        : h('span', {class:'small'}, item.priority === 'must' ? '필수 방문' : '선택 방문'));
  };
  const breakdown = data.items.length ? [
      data.groups.map((g) => h('section',{class:'purchase-group','data-scope':g.title, 'data-state':g.state},
        h('h3',null,g.title), g.pending.length && g.pass ? h('p',{class:'small'},'아래 금액은 입장 조건을 확인한 활동의 소계입니다.') : null,
        h('p',{class:'purchase-conclusion'},conclusion(g,brief)),
        g.pass?.alreadyPurchased?.length ? h('p',{class:'small'},'구매 내역 반영 · '+g.pass.alreadyPurchased.join(', ')) : null,
        g.pass ? h('ul',{class:'plain-list'}, g.pass.options.map((o) =>
          h('li',null,h('strong',null,o.label), ' · ',o.unavailable ?? (usd(o.spend.known) +
            (o.spend.unknown.length ? ' + ' + o.spend.unknown.map((u) => u.label).join(', ') + ' 미확인' : '')),
            o.conditional ? h('small',{class:'block'},o.conditional) : null,
            o.tickets?.length ? h('small',{class:'block'},o.tickets.map((t) => t.label+' '+usd(t.amount)).join(' · ')) : null))) : null,
        g.externalSubtotal > 0 ? h('p',{class:'small'},`주최자 별도 티켓 ${usd(g.externalSubtotal)} · 패스 가격과 별도로 계산합니다.`) : null,
        g.timeBlocked.length ? h('details',{open:true},h('summary',null,'시간이 맞지 않아 구매 판단에서 뺀 활동'),
          h('ul',{class:'plain-list'},g.timeBlocked.map((b) => h('li',null,h('strong',null,b.item.title),' · ',b.reason)))) : null,
        g.followUps.length ? h('details',null,h('summary',null,'기업에 따로 확인할 미팅·시연'),
          h('ul',{class:'plain-list'},g.followUps.map((i) => h('li',null,h('strong',null,i.title),' · ',i.check ?? '')))) : null,
        g.pending.length ? h('details',{open:true},h('summary',null,'별도 확인이 필요한 활동'),
          h('ul',{class:'plain-list'},g.pending.map((i) => h('li',null,
            h('strong',null,i.title), ' · ',i.check, ' ', i.sources[0] ? sourceLink('근거',i.sources[0].url) : null)))) : null)),
      h('details',null,h('summary',null,'입장·가격 근거'),
        h('ul',{class:'plain-list'},[...new Map(data.items.flatMap((i) => i.sources).map((s) => [s.url,s])).values()].map((s) => h('li',null,sourceLink(s.label,s.url)))),
        h('p',{class:'small'}, passFacts.eligibility, ' ', passFacts.trackRule),
        h('p',{class:'small'},'일반 등록 및 한국 대표단 전용 경로 기준입니다. 회원·전시사 초청 코드의 적용가는 등록처 확인이 필요합니다. 확인일 ',passFacts.checked),
        sourceLink('등록 및 패스 가격',passFacts.passSource), ' · ',sourceLink('트랙 포함 범위',passFacts.trackSource),
        ' · ',sourceLink('대표단 조건',passFacts.delegationSource)),
      data.groups.some((g) => g.pass && g.state !== 'ineligible' && g.state !== 'over-limit' && g.state !== 'exclusive' && g.state !== 'must-conflict' &&
        g.pass.options.some((o) => !o.unavailable && (brief.heldPass === 'none' || o.spend.known > 0 || o.spend.unknown.length)))
        ? sourceLink('CES 공식 등록처',passFacts.purchase) : null
    ] : [];
  const heading = edit ? '선택한 활동' : '선택한 활동의 패스 비교';
  return h('section',{class:'purchase-review exhibit','aria-label':heading},
    h('h2',{class:'col-label'},heading),
    data.items.length ? [
      h('p',{class:'small'},edit ? '시간이 겹치면 필수 방문을 우선합니다.' :
        '방문일·가용 시간에 넣을 수 있는 활동의 입장 조건과 1인 추가 결제액을 비교합니다.'),
      h('ul',{class:'plain-list'},data.items.map(itemRow)),
      multiDay ? h('p',{class:'small'},'출장 전체의 입장비와 날짜별 일정은 패스 비교에서 확인할 수 있습니다.') : edit ? h('details',null,h('summary',null,'선택한 활동의 입장·견적 근거'),breakdown) : breakdown,
    ] : h('p',{class:'small'},'기업의 방문 활동을 담거나 전체 발표에서 원하는 회차를 추가할 수 있습니다.'));
}

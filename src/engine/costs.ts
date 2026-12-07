import type {
  BudgetCheck,
  Brief,
  CostBreakdown,
  CostRow,
  Money,
  PassOption,
  PriceTierInfo,
  Pricing,
} from './types.js';
import { usd } from './format.js';

export function priceTier(date: string, pricing: Pricing): PriceTierInfo | null {
  for (const t of pricing.tiers) {
    if ((t.from === null || date >= t.from) && date <= t.until) {
      const label = t.from === null ? `${t.until}까지 등록 정가` : `${t.from}~${t.until} 등록 정가`;
      return { label, standard: t.standard, premium: t.premium };
    }
  }
  return null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function checkBudget(spend: Money, budget: number | null, conditional: string | null): BudgetCheck {
  const condTail = conditional ? ' 대표단 조건이 실제로 충족될 때만 해당하는 판단입니다.' : '';
  if (budget === null) {
    return { status: 'no-budget', budget, diff: null, text: '입장 예산 미정이라 예산과 비교하지 않습니다.' };
  }
  if (spend.known > budget) {
    const diff = round2(spend.known - budget);
    const extra = spend.unknown.length > 0 ? ' 미확인 추가금은 빼고 계산한 값입니다.' : '';
    return {
      status: 'over',
      budget,
      diff,
      text: `확인된 입장비 ${usd(spend.known)}만으로 입장 예산(${usd(budget)})을 ${usd(diff)} 넘습니다.${extra}${condTail}`,
    };
  }
  if (spend.known === budget && spend.unknown.some((u) => u.positiveFee)) {
    return {status:'over', budget, diff:null, text:`확인된 금액이 ${usd(budget)}이고 유료 추가금이 더 필요합니다. 초과액은 단가 확인 후 알 수 있습니다.`};
  }
  if (spend.unknown.length > 0) {
    return {
      status: 'undetermined',
      budget,
      diff: null,
      text: `${spend.unknown.map((u) => u.label).join(', ')} 미확인이라 입장 예산(${usd(budget)}) 안인지 판단하지 않습니다. 확인된 금액은 ${usd(spend.known)}입니다.`,
    };
  }
  const diff = round2(budget - spend.known);
  return { status: 'within', budget, diff, text: `입장 예산(${usd(budget)}) 안입니다. 남는 금액은 ${usd(diff)}입니다.${condTail}` };
}


/** 비용 행: 입장비 / 사용자가 입력한 교통·식비 / 미산정·미포함 항목 */
export function buildCost(option: PassOption, brief: Brief): CostBreakdown {
  const rows: CostRow[] = [];
  const entryNote = option.unavailable
    ? option.unavailable
    : option.listPrice
      ? `패스 정가 ${usd(option.listPrice.known)}` + (option.conditional ? ` · ${option.conditional}` : '')
      : '보유 패스는 다시 청구하지 않습니다.';
  if (!option.unavailable) {
    rows.push({
      kind: 'entry',
      label: `입장비 · ${option.label}`,
      amount: round2(option.spend.known - (option.tickets ?? []).reduce((sum, t) => sum + t.amount, 0)),
      status: option.conditional ? 'conditional' : 'known',
      note: entryNote,
    });
  }
  for (const ticket of option.tickets ?? []) rows.push({ kind: 'addon', label: ticket.label, amount: ticket.amount, status: 'known', note: '패스와 별도로 구매해야 합니다.' });
  for (const u of option.spend.unknown) rows.push({ kind: 'addon', label: u.label, amount: null, status: 'unknown', note: u.reason });
  rows.push(
    brief.transportUsd === null
      ? { kind: 'transport', label: '현지 교통비', amount: null, status: 'unestimated', note: '입력하지 않아 미산정입니다($0이 아님).' }
      : { kind: 'transport', label: '현지 교통비(직접 입력)', amount: brief.transportUsd, status: 'known', note: '사용자가 입력한 추산액' },
  );
  rows.push(
    brief.mealsUsd === null
      ? { kind: 'meals', label: '식비', amount: null, status: 'unestimated', note: '입력하지 않아 미산정입니다($0이 아님).' }
      : { kind: 'meals', label: '식비(직접 입력)', amount: brief.mealsUsd, status: 'known', note: '사용자가 입력한 추산액' },
  );
  rows.push({ kind: 'excluded', label: '항공·숙박·서비스 수수료', amount: null, status: 'excluded', note: '이 도구의 계산 범위에 포함하지 않습니다.' });

  const knownSubtotal = round2(rows.reduce((s, r) => s + (r.amount ?? 0), 0));
  const openItems = rows.filter((r) => r.status === 'unknown' || r.status === 'unestimated').length;
  const condTail = option.conditional ? ' 대표단 조건부 금액이 들어 있습니다.' : '';
  const subtotalLabel =
    openItems > 0
      ? `확인된 항목 소계 ${usd(knownSubtotal)} — 미확인·미산정 ${openItems}개가 빠져 있어 총액이 아닙니다.${condTail}`
      : `산정 범위 합계 ${usd(knownSubtotal)} — 항공·숙박·서비스 수수료는 제외했습니다.${condTail}`;
  return { passOptionId: option.id, passLabel: option.label, rows, knownSubtotal, openItems, subtotalLabel };
}

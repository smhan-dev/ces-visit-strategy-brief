import type {
  BudgetCheck,
  Brief,
  CostBreakdown,
  CostRow,
  Dataset,
  Money,
  PassAnalysis,
  PassOption,
  PriceTierInfo,
  Pricing,
  UnknownItem,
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

/**
 * 루트에 필요한 서로 다른 유료 트랙 수로 패스 선택지를 만든다(세션 수가 아니다).
 * 0개: Standard / 1~2개: Standard + 트랙 vs Premium / 3개 이상: Premium.
 * 트랙 단가는 확인되지 않았으므로 금액 대신 미확인 항목으로 남긴다.
 */
export function analyzePass(trackIdsRaw: string[], brief: Brief, ds: Dataset, pricing: Pricing, tickets: NonNullable<PassOption['tickets']> = []): PassAnalysis {
  const pass = analyzeBasePass(trackIdsRaw, brief, ds, pricing);
  if (!tickets.length) return pass;
  const total = tickets.reduce((sum, ticket) => sum + ticket.amount, 0);
  const options = pass.options.map((option) => {
    if (option.unavailable) return option;
    const spend = { ...option.spend, known: round2(option.spend.known + total) };
    return { ...option, tickets, spend, budget: checkBudget(spend, brief.budgetUsd, option.conditional),
      notes: ['별도 티켓을 구매해야 합니다.', ...option.notes.filter((n) => !n.includes('추가 입장비'))] };
  });
  return { ...pass, options, phrase: pass.shortLabel + ' 및 별도 티켓 ' + usd(total) };
}

function analyzeBasePass(trackIdsRaw: string[], brief: Brief, ds: Dataset, pricing: Pricing): PassAnalysis {
  const trackIds = [...new Set(trackIdsRaw)].sort();
  const trackNames = trackIds.map((id) => ds.tracks.find((t) => t.id === id)?.name ?? id);
  const n = trackIds.length;
  const namesText = trackNames.join(' + ');
  const trackUnknowns: UnknownItem[] = trackNames.map((name) => ({
    label: `${name} 트랙 추가금`,
    reason: '공식 단가를 확인하지 못했습니다. 0이나 추정값으로 넣지 않습니다.',
  }));
  const budget = brief.budgetUsd;
  const mk = (o: Omit<PassOption, 'budget'>): PassOption => ({ ...o, budget: checkBudget(o.spend, budget, o.conditional) });

  if (brief.heldPass === 'premium') {
    const notes = ['이미 보유한 Premium에 포함된 활동이라 추가 입장비는 $0입니다.'];
    if (brief.delegation === 'secured') notes.push('이미 등록한 패스에는 대표단 할인을 소급하거나 중복 적용하지 않습니다.');
    return {
      mode: 'held-covers',
      trackIds,
      trackNames,
      options: [
        mk({ id: 'held-premium', label: '보유 Premium', shortLabel: 'Premium 보유', listPrice: null, spend: { known: 0, unknown: [] }, conditional: null, notes, unavailable: null }),
      ],
      breakEvenAddonUsd: null,
      phrase: '보유한 Premium 패스(추가 입장비 $0)',
      shortLabel: 'Premium 보유',
      tier: null,
    };
  }

  if (brief.heldPass === 'standard') {
    const retro = brief.delegation === 'secured' ? ['이미 일반 등록한 Standard에는 대표단 혜택을 소급 적용하지 않습니다.'] : [];
    if (n === 0) {
      return {
        mode: 'held-covers',
        trackIds,
        trackNames,
        options: [
          mk({
            id: 'held-standard',
            label: '보유 Standard',
            shortLabel: 'Standard 보유',
            listPrice: null,
            spend: { known: 0, unknown: [] },
            conditional: null,
            notes: ['이미 보유한 Standard로 입장할 수 있어 추가 입장비는 $0입니다.', ...retro],
            unavailable: null,
          }),
        ],
        breakEvenAddonUsd: null,
        phrase: '보유한 Standard 패스(추가 입장비 $0)',
        shortLabel: 'Standard 보유',
        tier: null,
      };
    }
    const upgrade = mk({
      id: 'held-standard-upgrade',
      label: '보유 Standard → Premium 업그레이드',
      shortLabel: 'Premium 업그레이드',
      listPrice: null,
      spend: { known: 0, unknown: [{ label: 'Premium 업그레이드 정산 금액', reason: '기존 Standard 결제분을 어떻게 정산하는지 공식 금액을 확인하지 못했습니다.' }] },
      conditional: null,
      notes: ['보유 Standard 금액은 다시 청구하지 않습니다. 업그레이드 정산 금액은 확인이 필요합니다.', ...retro],
      unavailable: null,
    });
    if (n >= 3) {
      return {
        mode: 'premium-only',
        trackIds,
        trackNames,
        options: [upgrade],
        breakEvenAddonUsd: null,
        phrase: `Premium 업그레이드(유료 트랙 ${n}개)`,
        shortLabel: 'Premium 업그레이드',
        tier: null,
      };
    }
    return {
      mode: 'standard-or-premium',
      trackIds,
      trackNames,
      options: [
        mk({
          id: 'held-standard-tracks',
          label: `보유 Standard + ${namesText}`,
          shortLabel: '트랙 추가',
          listPrice: null,
          spend: { known: 0, unknown: trackUnknowns },
          conditional: null,
          notes: ['보유 Standard 금액은 다시 청구하지 않습니다.', ...retro],
          unavailable: null,
        }),
        upgrade,
      ],
      breakEvenAddonUsd: null,
      phrase: `보유 Standard에 ${namesText} 트랙 추가 또는 Premium 업그레이드`,
      shortLabel: '트랙 추가',
      tier: null,
    };
  }

  // 보유 패스 없음
  const tier = priceTier(brief.registrationDate, pricing);
  const lastUntil = pricing.tiers[pricing.tiers.length - 1]?.until ?? '';
  if (!tier) {
    const reason = `등록 예정일(${brief.registrationDate})은 판매 기간(${lastUntil}까지) 밖입니다. 행사 후 구매는 계산하지 않습니다.`;
    const none: Money = { known: 0, unknown: [{ label: '패스 가격', reason }] };
    const ids = n === 0 ? (['standard'] as const) : n >= 3 ? (['premium'] as const) : (['standard-tracks', 'premium'] as const);
    return {
      mode: n === 0 ? 'standard-only' : n >= 3 ? 'premium-only' : 'standard-or-premium',
      trackIds,
      trackNames,
      options: ids.map((id) =>
        mk({ id, label: id === 'premium' ? 'Premium' : id === 'standard' ? 'Standard' : `Standard + ${namesText}`, shortLabel: '구매 불가', listPrice: null, spend: none, conditional: null, notes: [reason], unavailable: reason }),
      ),
      breakEvenAddonUsd: null,
      phrase: '구매할 수 없는 패스(판매 기간 밖)',
      shortLabel: '구매 불가',
      tier: null,
    };
  }

  const deleg = brief.delegation === 'secured';
  const condText = deleg ? '한국 대표단 전용 초청 확보 및 전용 경로 이용을 가정한 조건부 금액' : null;
  const reviewingNote = brief.delegation === 'reviewing' ? ['대표단 초청은 검토 중이라 할인을 반영하지 않았습니다.'] : [];
  const stdSpend = deleg && pricing.delegation.standardFree ? 0 : tier.standard;
  const premSpend = deleg ? round2(tier.premium * (1 - pricing.delegation.premiumDiscountRate)) : tier.premium;
  const pct = Math.round(pricing.delegation.premiumDiscountRate * 100);

  const standard = mk({
    id: 'standard',
    label: 'Standard',
    shortLabel: 'Standard',
    listPrice: { known: tier.standard, unknown: [] },
    spend: { known: stdSpend, unknown: [] },
    conditional: condText,
    notes: [...(deleg ? [`대표단 전용 경로 이용 시 Standard 조건부 무료(정가 ${usd(tier.standard)}).`] : []), ...reviewingNote],
    unavailable: null,
  });
  const premium = mk({
    id: 'premium',
    label: 'Premium',
    shortLabel: 'Premium',
    listPrice: { known: tier.premium, unknown: [] },
    spend: { known: premSpend, unknown: [] },
    conditional: condText,
    notes: [
      ...(deleg ? [`대표단 전용 경로 이용 시 Premium 조건부 ${pct}% 할인(정가 ${usd(tier.premium)}).`] : []),
      'Premium은 트랙 세션 입장을 포함합니다. 좌석·개별 초청은 보장하지 않습니다.',
      ...reviewingNote,
    ],
    unavailable: null,
  });

  if (n === 0) {
    return {
      mode: 'standard-only',
      trackIds,
      trackNames,
      options: [standard],
      breakEvenAddonUsd: null,
      phrase: deleg ? `Standard 패스(대표단 경로 이용 시 조건부 무료, 정가 ${usd(tier.standard)})` : `Standard 패스(${usd(tier.standard)})`,
      shortLabel: 'Standard',
      tier,
    };
  }
  if (n >= 3) {
    return {
      mode: 'premium-only',
      trackIds,
      trackNames,
      options: [premium],
      breakEvenAddonUsd: null,
      phrase: `Premium 패스(${usd(premSpend)}${deleg ? ' 조건부' : ''})`,
      shortLabel: 'Premium',
      tier,
    };
  }
  const stdTracks = mk({
    id: 'standard-tracks',
    label: `Standard + ${namesText}`,
    shortLabel: '트랙 추가',
    listPrice: { known: tier.standard, unknown: trackUnknowns },
    spend: { known: stdSpend, unknown: trackUnknowns },
    conditional: condText,
    notes: [`기본 ${usd(tier.standard)} + ${trackNames.map((t) => `${t} 추가금 미확인`).join(', ')}.`, ...standard.notes],
    unavailable: null,
  });
  return {
    mode: 'standard-or-premium',
    trackIds,
    trackNames,
    options: [stdTracks, premium],
    breakEvenAddonUsd: round2(premSpend - stdSpend),
    phrase: `Standard + ${namesText} 트랙 또는 Premium 패스`,
    shortLabel: '트랙 추가',
    tier,
  };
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

import type { Activity, Brief, Dataset, PassAnalysis, PassOption, Pricing, Money, UnknownItem } from '../../engine/types.js';
import { priceTier, checkBudget } from '../../engine/costs.js';
import { passFacts } from './passFacts.js';
import { usd } from '../../engine/format.js';

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * 공개 가격표만으로 Standard→Premium 업그레이드에 추가 결제가 반드시 생기는가(Premium 최저가 > Standard 최고가).
 * 이미 구매한 유료 트랙이 있으면 그 결제액(단가 미확인)까지 공제될 수 있으므로 가격표만으로 양수를 단정하지 않는다.
 */
export function upgradeAlwaysCosts(pricing: Pricing, ownedTracksCount = 0): boolean {
  if (!pricing.tiers.length || ownedTracksCount > 0) return false;
  const premiumFloor = Math.min(...pricing.tiers.map((t) => t.premium * (1 - pricing.delegation.premiumDiscountRate)));
  const standardCeiling = Math.max(...pricing.tiers.map((t) => t.standard));
  return premiumFloor > standardCeiling;
}

export interface CesQuoteOptions {
  /** 트랙 수와 상관없이 Premium(보유 Standard면 업그레이드)으로 견적한다. 패스별 비교에서 Premium 구매안을 계산할 때 쓴다. */
  forcePremium?: boolean;
}

export function quoteCesActivities(activities: readonly Activity[], brief: Brief, ds: Dataset, pricing: Pricing, quoteOptions: CesQuoteOptions = {}): PassAnalysis {
  const tracks = new Set<string>();
  const alreadyPurchased = new Set<string>();
  const pending = new Set<string>();
  const tickets = new Map<string, {label:string; amount:number}>();
  for (const a of activities) {
    const access = a.facts.access;
    if (access.kind === 'track') {
      if (access.productUnverified) {
        pending.add(a.id);
        continue;
      }
      tracks.add(access.trackId);
      if (brief.heldPass === 'standard' && brief.ownedTracks?.includes(access.trackId))
        alreadyPurchased.add(ds.tracks.find((t) => t.id === access.trackId)?.name ?? access.trackId);
    }
    if (access.kind === 'separate-ticket' && brief.ownedTickets?.includes(a.id)) alreadyPurchased.add(a.facts.title);
    if (access.kind === 'separate-ticket' && !brief.ownedTickets?.includes(a.id))
      tickets.set(a.id, {label:a.facts.title, amount:access.amount});
  }
  const force = !!quoteOptions.forcePremium;
  const estimate = (b: Brief) => {
    const result = analyzePass([...tracks], b, ds, pricing, [...tickets.values()], force);
    if (!pending.size || force || b.heldPass === 'premium' || result.mode === 'premium-only') return result;
    // The activity is paid, but no sale item has been established. Do not count it
    // toward upgrade thresholds, presume a separate item per session, or credit ownership.
    const label = '개별 구매 상품과 추가금 확인 필요';
    const reason = b.ownedTracks?.includes('Smart Home') && [...pending].some(id =>
      ds.activities.some(a => a.id === id && a.facts.program?.track === 'Smart Home'))
      ? '보유한 Smart Home 트랙에 이 발표가 포함되는지 확인되지 않아 추가 입장비를 확정할 수 없습니다.'
      : '회차와 판매 상품의 연결이 미확인입니다. 보유권 적용과 개별 구매 가능 여부를 확인해야 합니다.';
    const unknown: UnknownItem = { label, reason, positiveFee: !b.ownedTracks?.length };
    const options = result.options.map((o): PassOption => {
      if (o.id === 'premium' || o.id === 'held-standard-upgrade' || o.unavailable) return o;
      const add = (m: Money) => ({ ...m, unknown: [...m.unknown, unknown] });
      const spend = add(o.spend);
      return {
        ...o,
        spend,
        listPrice: o.listPrice ? add(o.listPrice) : null,
        label: o.label + ' · ' + label,
        shortLabel: label,
        budget: checkBudget(spend, b.budgetUsd, o.conditional),
        notes: [reason, ...o.notes.filter((note) => !note.includes('추가 입장비'))],
      };
    });
    if (!options.some((o) => o.id === 'premium' || o.id === 'held-standard-upgrade'))
      options.push(...analyzePass([...tracks], b, ds, pricing, [...tickets.values()], true).options);
    return {
      ...result,
      mode: 'standard-or-premium' as const,
      pendingTrackIds: [...pending].sort(),
      phrase: label + ' · Premium 포함',
      shortLabel: label,
      options,
      breakEvenAddonUsd: null,
    };
  };
  const result = estimate(brief);
  if (brief.heldPass === 'none' && brief.delegation === 'secured' &&
      result.options.some((o) => o.conditional)) {
    const regular = estimate({...brief,delegation:'none'});
    const publicIds = {standard:'public-standard','standard-tracks':'public-standard-tracks',premium:'public-premium'} as const;
    for (const o of regular.options) {
      if (o.id === 'standard' || o.id === 'standard-tracks' || o.id === 'premium')
        result.options.push({...o,id:publicIds[o.id],label:'일반 등록 · '+o.label,shortLabel:'일반 '+o.shortLabel});
    }
  }
  if (!alreadyPurchased.size) return result;
  const paid = [...alreadyPurchased];
  return {...result, alreadyPurchased:paid,
    phrase: result.mode === 'held-covers' && !tickets.size ? '보유 패스와 이미 구매한 입장 상품' : result.phrase,
    options:result.options.map((o) => ({...o, notes:[`이미 구매한 상품: ${paid.join(', ')}. 해당 비용은 다시 청구하지 않습니다.`,
      ...o.notes.filter((n) => !n.startsWith('이미 보유한'))]}))};
}

/**
 * 루트에 필요한 서로 다른 유료 트랙 수로 패스 선택지를 만든다(세션 수가 아니다).
 * 0개: Standard / 1~2개: Standard + 트랙 vs Premium / 3개 이상: Premium.
 * 트랙 단가는 확인되지 않았으므로 금액 대신 미확인 항목으로 남긴다.
 */
export function analyzePass(trackIdsRaw: string[], brief: Brief, ds: Dataset, pricing: Pricing, tickets: NonNullable<PassOption['tickets']> = [], forcePremium = false): PassAnalysis {
  if (trackIdsRaw.some(id => !ds.tracks.some(t => t.id === id)))
    throw new RangeError('trackIds · 판매 목록에서 확인된 상품만 견적할 수 있습니다.');
  const pass = analyzeBasePass(trackIdsRaw, brief, ds, pricing, forcePremium);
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

function analyzeBasePass(trackIdsRaw: string[], brief: Brief, ds: Dataset, pricing: Pricing, forcePremium = false): PassAnalysis {
  const requested = [...new Set(trackIdsRaw)].sort();
  const owned = new Set(brief.heldPass === 'standard' ? (brief.ownedTracks ?? []).filter((id) => ds.tracks.some((t) => t.id === id)) : []);
  const trackIds = requested.filter((id) => !owned.has(id));
  const trackNames = trackIds.map((id) => ds.tracks.find((t) => t.id === id)?.name ?? id);
  const n = trackIds.length;
  const namesText = trackNames.join(' + ');
  const trackUnknowns: UnknownItem[] = trackNames.map((name) => ({
    label: `${name} 트랙 추가금`,
    positiveFee: true,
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
    if (n === 0 && !forcePremium) {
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
      // 정산 방식(기존 결제분 공제 여부)은 원장에서 확인되지 않았다. 다만 공개 가격표의 어느 등록 시기·대표단 할인으로도
      // Premium 최저가가 Standard 최고가보다 높으면, 기존 결제분을 전액 공제해도 추가 결제액은 0보다 크다.
      // 이 판단은 일반 등록·대표단 경로 가격에만 근거하며, 전시사·회원 코드 적용가는 포함하지 않는다.
      // 이미 산 트랙이 있으면 기존 결제분에 트랙 결제액이 더해지는데 트랙 단가가 가격표에 없어, 전액 공제 후에도 양수인지 보일 수 없다.
      spend: { known: 0, unknown: [{ label: 'Premium 업그레이드 정산 금액', positiveFee: upgradeAlwaysCosts(pricing, owned.size),
        reason: owned.size ? '기존 Standard와 이미 구매한 트랙 결제분을 어떻게 정산하는지 공식 금액을 확인하지 못했습니다.'
          : '기존 Standard 결제분을 어떻게 정산하는지 공식 금액을 확인하지 못했습니다.' }] },
      conditional: null,
      notes: ['보유 Standard 금액은 다시 청구하지 않습니다. 업그레이드 정산 금액은 확인이 필요합니다.', ...retro],
      unavailable: null,
    });
    const upgradeTracks = [...new Set([...owned, ...requested])];
    if (upgradeTracks.length >= passFacts.premiumFromTracks || forcePremium) {
      return {
        mode: 'premium-only',
        trackIds:upgradeTracks,
        trackNames:upgradeTracks.map((id) => ds.tracks.find((t) => t.id === id)?.name ?? id),
        options: [upgrade],
        breakEvenAddonUsd: null,
        phrase: owned.size
          ? `Premium 업그레이드(이미 구매한 ${owned.size}개 포함 유료 트랙 ${upgradeTracks.length}개)`
          : upgradeTracks.length ? `Premium 업그레이드(유료 트랙 ${upgradeTracks.length}개)` : 'Premium 업그레이드',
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
    const premiumOnly = forcePremium || n >= passFacts.premiumFromTracks;
    const ids = premiumOnly ? (['premium'] as const) : n === 0 ? (['standard'] as const) : (['standard-tracks', 'premium'] as const);
    return {
      mode: premiumOnly ? 'premium-only' : n === 0 ? 'standard-only' : 'standard-or-premium',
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

  if (n === 0 && !forcePremium) {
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
  if (n >= passFacts.premiumFromTracks || forcePremium) {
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

// CES 2027 구매안 정의: Standard만 사용 / 필요한 트랙 추가 / Premium 구매 또는 업그레이드.
// 검토하는 구매안은 입장 범위(admits)에, 실제 보유 패스·트랙·티켓은 결제액(quote)에 반영한다.
import type { PurchasePlanSpec } from '../../engine/recommend.js';
import type { Activity, Brief, Dataset, PassAnalysis } from '../../engine/types.js';
import { usd } from '../../engine/format.js';
import { quoteCesActivities } from './passPricing.js';
import { passFacts } from './passFacts.js';

const trackOf = (a: Activity) => (a.facts.access.kind === 'track' ? a.facts.access.trackId : null);

/** 견적에서 이 구매안에 해당하는 구매 방법만 남긴다. 남는 방법이 없으면 이 구매안으로는 살 수 없는 조합이다. */
function keep(pass: PassAnalysis, ids: readonly string[]): PassAnalysis {
  const options = pass.options.filter((o) => ids.includes(o.id));
  const main = options.find((o) => !o.id.startsWith('public-')) ?? options[0];
  const tickets = main?.tickets ?? [];
  const ticketText = tickets.length ? ` 및 별도 티켓 ${usd(tickets.reduce((s, t) => s + t.amount, 0))}` : '';
  return { ...pass, options, breakEvenAddonUsd: null, phrase: main ? main.label + ticketText : pass.phrase };
}

const STANDARD = ['standard', 'held-standard', 'public-standard'] as const;
const TRACKS = ['standard-tracks', 'held-standard-tracks', 'public-standard-tracks'] as const;
const PREMIUM = ['premium', 'held-standard-upgrade', 'public-premium'] as const;

/**
 * candidates: 구매안 비교가 검토하는 후보 활동(지정 목표 + 엔진이 근거를 들어 자동 추천한 활동).
 * 넘기지 않으면 희망 목록의 지정 목표만으로 필요한 트랙을 정한다.
 */
export function cesPurchasePlans(brief: Brief, ds: Dataset, candidates?: readonly Activity[]): PurchasePlanSpec[] {
  if (brief.heldPass === 'premium') {
    return [{ id: 'held-premium', label: '보유 Premium', admits: () => true, coversTrack: () => true,
      quote: (acts, b, d, p) => keep(quoteCesActivities(acts, b, d, p), ['held-premium']) }];
  }
  const held = brief.heldPass === 'standard';
  const owned = new Set(held ? brief.ownedTracks ?? [] : []);
  const name = (id: string) => ds.tracks.find((t) => t.id === id)?.name ?? '상품 확인 필요';
  // ‘트랙 추가’ 대상: 희망 목록이 요구하는 유료 트랙 + 엔진이 자동 추천해 Premium 안에 들어가는 회차의 트랙.
  // Premium 안만 자동 추천 회차를 담으면 같은 회차에 더 싼 구매 방법(Standard + 트랙)이 비교에서 빠진다.
  // 기본(보유 패스) 추천은 이전과 같이 지정하지 않은 트랙 회차를 자동으로 넣지 않는다.
  const targetIds = new Set(brief.targets.filter((t) => t.kind !== 'meeting').map((t) => t.refId));
  const relevant = candidates ?? ds.activities.filter((a) => targetIds.has(a.id));
  const needed = new Set(relevant.map(trackOf)
    .filter((t): t is string => !!t && !owned.has(t)));
  // 새 상품으로 방문할 수 있는 회차 중 고객이 직접 담은 회차를 교체안에서 우선한다.
  const prefersActivity = (a: Activity) => targetIds.has(a.id) && a.facts.access.kind === 'track' && needed.has(a.facts.access.trackId);
  const tracksLabel = (ids: readonly string[]) => {
    const text = ids.length <= 2 ? ids.map(name).join(' + ') + ' 트랙'
      : `유료 트랙(${passFacts.premiumFromTracks - 1}개까지, ${passFacts.premiumFromTracks}개부터 Premium 전환)`;
    return held ? `보유 Standard + ${text} 추가` : `Standard + ${text} 구매`;
  };
  const neededList = [...needed].filter(id=>ds.tracks.some(t=>t.id===id));
  const standardLabel = held ? '보유 Standard만 사용' : 'Standard 구매';
  const plans: PurchasePlanSpec[] = [
    { id: 'standard', label: standardLabel,
      admits: (a) => !trackOf(a) || owned.has(trackOf(a)!), coversTrack: (id) => owned.has(id),
      quote: (acts, b, d, p) => keep(quoteCesActivities(acts, b, d, p), STANDARD) },
  ];
  if (needed.size) plans.push({
    id: 'tracks', label: neededList.length ? tracksLabel(neededList) : '개별 구매 상품과 추가금 확인 필요',
    labelFor: (option) => {
      if (option?.pass.pendingTrackIds?.length) return option.pass.phrase;
      const used = option?.pass.trackIds.filter((t) => !owned.has(t)) ?? [];
      return used.length ? tracksLabel(used) : standardLabel;
    },
    admits: (a) => !trackOf(a) || owned.has(trackOf(a)!) || needed.has(trackOf(a)!),
    coversTrack: (id) => owned.has(id) || needed.has(id),
    prefersActivity,
    // 서로 다른 트랙이 3개 이상이면 CES 규칙상 Premium으로 전환되므로 이 구매안에서는 살 수 없는 조합이 된다.
    quote: (acts, b, d, p) => keep(quoteCesActivities(acts, b, d, p), [...STANDARD, ...TRACKS]),
  });
  plans.push({
    id: 'premium', label: held ? 'Premium 업그레이드' : 'Premium 구매', admits: () => true, coversTrack: () => true,
    prefersActivity,
    quote: (acts, b, d, p) => keep(quoteCesActivities(acts, b, d, p, { forcePremium: true }), PREMIUM),
  });
  return plans.map((plan) => ({
    ...plan,
    exclusionReason: (a: Activity) => {
      const track = trackOf(a);
      const item = track ? name(track) + ' 트랙' : '이 활동의 입장';
      return `‘${plan.label}’ 구매안에는 ${item}이 포함되지 않아 넣을 수 없습니다.`;
    },
  }));
}

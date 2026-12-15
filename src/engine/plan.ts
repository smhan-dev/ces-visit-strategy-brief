import type { PlanConfig } from '../config.js';
import { SAMPLE_BASE, SAMPLE_DATASET, SAMPLE_EXHIBITORS } from '../data/sample.js';
import type { Brief, Dataset, Pricing, Recommendation, Target } from './types.js';
import { buildDataset } from './dataset.js';
import { discoverBooths, type DiscoveryResult } from './discover.js';
import type { VerifiedExhibitor } from './exhibitors.js';
import { recommend, type RecommendOptions } from './recommend.js';
import { mergeTargets } from './scoring.js';
import { withOptionTitles } from './verdict.js';

export interface DroppedPick {
  activityId: string;
  name: string;
  reason: string;
}

export interface BoothSelection {
  /** 루트 계산에 넣는 부스(중복 없음, 현재 목적의 검증 후보만) */
  picked: string[];
  excluded: string[];
  dropped: DroppedPick[];
  brief: Brief;
}

/**
 * 고객이 담은 부스를 현재 목적의 검증 후보와 맞춘다.
 * - 같은 부스를 여러 번 담아도 한 번만 반영
 * - 제외한 부스·현재 목적의 후보가 아닌 부스·위치 미확인 부스는 루트에 넣지 않음
 * - 세션 목표(필수 발표)는 그대로 둔다(같은 회사 부스를 제외해도 발표는 유지)
 */
export function applyBoothSelection(brief: Brief, discovery: DiscoveryResult, exhibitors: readonly VerifiedExhibitor[], additionalBooths?: ReadonlySet<string>): BoothSelection {
  const excluded = [...new Set(brief.excludedBooths)];
  const wanted = [...new Set(brief.targets.filter((t) => t.kind === 'booth').map((t) => t.refId))];
  const picked: string[] = [];
  const dropped: DroppedPick[] = [];
  for (const id of wanted) {
    if (excluded.includes(id)) continue;
    if (additionalBooths?.has(id)) { picked.push(id); continue; }
    const cand = discovery.candidates.find((c) => c.activityId === id);
    const name = exhibitors.find((e) => e.activityId === id)?.name ?? id;
    if (!cand) {
      dropped.push({ activityId: id, name, reason: '현재 입력(제품·상대 유형)에서는 공식 근거가 확인되지 않아 이번 일정 계산에서 뺐습니다. 조건을 되돌리면 다시 반영합니다.' });
      continue;
    }
    if (!cand.pickable) {
      dropped.push({ activityId: id, name, reason: cand.pickBlockReason ?? '부스 위치가 확인되지 않았습니다.' });
      continue;
    }
    picked.push(id);
  }
  const targets: Target[] = [
    ...mergeTargets(brief.targets.filter((t) => t.kind !== 'booth')),
    ...picked.map((refId): Target => ({kind:'booth', refId, priority: brief.targets.some((t) => t.kind === 'booth' && t.refId === refId && t.priority === 'must') ? 'must' : 'nice'})),
  ];
  return { picked, excluded, dropped, brief: { ...brief, targets, excludedBooths: excluded } };
}

export interface PlanOptions {
  exhibitors?: readonly VerifiedExhibitor[];
  dataset?: Dataset;
  pricing?: Pricing;
  config?: PlanConfig;
  quoteAdmission?: RecommendOptions['quoteAdmission'];
  additionalBooths?: ReadonlySet<string>;
  suggestedSessions?: ReadonlySet<string>;
  /** 구매안 비교와 일정 배치 결과를 함께 쓰려면 같은 값을 넘긴다. */
  shared?: RecommendOptions['shared'];
}

export interface PlanResult {
  discovery: DiscoveryResult;
  selection: BoothSelection;
  dataset: Dataset;
  rec: Recommendation;
}

/** 랜딩 예시·부스 발견·루트 비교·메모·인쇄가 모두 쓰는 하나의 계산 경로 */
export function planFromBrief(brief: Brief, opts: PlanOptions = {}): PlanResult {
  const exhibitors = opts.exhibitors ?? SAMPLE_EXHIBITORS;
  const dataset = opts.dataset ?? (opts.exhibitors ? buildDataset(SAMPLE_BASE, exhibitors) : SAMPLE_DATASET);
  const discovery = discoverBooths(brief, exhibitors);
  const selection = applyBoothSelection(brief, discovery, exhibitors, opts.additionalBooths);
  return planFromSelection({ discovery, selection, dataset }, opts);
}

/** Use the identical selected visits for the day view and the whole-trip search. */
export function planFromSelection(
  { discovery, selection, dataset }: Pick<PlanResult, 'discovery' | 'selection' | 'dataset'>,
  opts: Pick<PlanOptions, 'pricing' | 'config' | 'suggestedSessions' | 'quoteAdmission' | 'shared'>,
): PlanResult {
  const rec = withOptionTitles(recommend(selection.brief, { dataset, pricing: opts.pricing, config: opts.config, suggestedSessions: opts.suggestedSessions, quoteAdmission: opts.quoteAdmission, shared: opts.shared }), dataset);
  return { discovery, selection, dataset, rec };
}

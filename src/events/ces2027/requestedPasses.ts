import type {Activity, Brief, Dataset, PassAnalysis, Priority, SourceRef, TargetKind} from '../../engine/types.js';
import {budgetPolicy, comparePurchases, requestedGroups} from '../../engine/admission.js';
import {PRICING} from '../../data/pricing.js';
import {PLAN_CONFIG} from '../../config.js';
import {evaluateEligibility} from '../../engine/eligibility.js';
import {createShared, sharedScheduler} from '../../engine/recommend.js';
import type {ScheduleResult} from '../../engine/schedule.js';
import {quoteCesActivities} from './passPricing.js';
import {checkBudget} from '../../engine/costs.js';
import type {VisitChoice} from './visits.js';

export interface RequestedItem {
  kind: TargetKind | 'company' | 'unlisted';
  key: string;
  title: string;
  priority: Priority;
  activity?: Activity;
  check?: string;
  restricted?: boolean;
  accessAnswer?: 'confirmed' | 'denied';
  /** 미팅 신청·현장 시연 확인처럼 입장 판단과 별도로 기업에 확인할 항목(신청 접수나 수락을 뜻하지 않는다) */
  followUp?: 'meeting' | 'demo';
  sources: SourceRef[];
}

export interface TimeBlocked {
  item: RequestedItem;
  reason: string;
}

export interface RequestedPassOptions {
  /** 일정 계산과 같은 배치 결과를 쓰려면 공유 배치 함수를 넘긴다. */
  schedule?: (acts: readonly Activity[]) => ScheduleResult | null;
  /** 고객이 부스 목표로 직접 필수 지정한 활동(기업 방문에서 자동으로 만든 목표는 제외) */
  customerMustBooths?: ReadonlySet<string>;
  /**
   * 고객에게 제시한 방문안이 담은 활동 ID. 선택 활동끼리 함께 넣을 수 없을 때 이 활동을 먼저 남겨
   * 시간표·지도·견적이 같은 활동 목록을 쓰게 한다(없으면 시작 시각·ID 순).
   */
  preferredActivityIds?: readonly string[];
}

export function requestedPasses(brief: Brief, ds: Dataset, visits: VisitChoice[], opts: RequestedPassOptions = {}) {
  const schedule = opts.schedule ?? sharedScheduler(createShared(), brief, PLAN_CONFIG, ds.movement).schedule;
  const items: RequestedItem[] = [];
  const byId = new Map(ds.activities.map((a) => [a.id, a]));
  const selectedBooths = new Set(visits.map((v) => v.activityId));
  for (const t of brief.targets) {
    if (t.kind === 'booth' && selectedBooths.has(t.refId)) continue;
    const a = t.kind !== 'meeting' ? byId.get(t.refId) : undefined;
    const company = t.kind === 'meeting' ? ds.companies.find((c) => c.id === t.refId) : undefined;
    items.push({kind:t.kind, key:t.refId, title:a?.facts.title ?? company?.name ?? t.refId, priority:t.priority,
      activity:a, check:a ? undefined : company ? '미팅 희망을 기록했습니다. 신청 접수와 기업의 수락은 확인되지 않았습니다.' : '해당 회차의 입장 정보를 확인해야 합니다.',
      ...(company ? {followUp:'meeting' as const} : {}),
      sources:a?.facts.sources ?? company?.sources ?? []});
  }
  visits.forEach((v) => items.push({
    kind:'company', key:v.id, title:v.companyName + ' · ' + v.label,
    // 같은 장소를 부스 목표로 필수 지정했으면 일정 계산과 같이 필수로 본다.
    priority:brief.optionalCompanyVisits?.includes(v.id) && !(v.activityId && opts.customerMustBooths?.has(v.activityId)) ? 'nice' : 'must',
    activity:v.activityId ? byId.get(v.activityId) : undefined,
    check:v.activityId ? undefined : v.note, sources:v.sources,
    ...(v.activityId ? {} : {followUp: v.id.endsWith('/demo') ? 'demo' as const : 'meeting' as const}),
  }));
  brief.unlisted.forEach((t, index) => items.push({kind:'unlisted', key:String(index), title:t.name,
    priority:t.priority, check:'등록·입장 조건을 별도로 확인해야 합니다.', sources:[]}));

  for (const item of items) {
    const access = item.activity?.facts.access;
    if (item.activity && (brief.excludedSessions?.includes(item.activity.id) || brief.deniedAccess?.includes(item.activity.id))) {
      item.check = '제외했거나 입장할 수 없는 활동입니다.';
      if (brief.deniedAccess?.includes(item.activity.id)) item.accessAnswer = 'denied';
    }
    if (access?.kind === 'invite-only') item.check = '주최자의 초청이 필요합니다. 패스만으로 입장이 확정되지 않습니다.';
    if (access?.kind === 'conditional') item.check = access.reason;
    if (item.activity && (access?.kind === 'invite-only' || access?.kind === 'conditional')) {
      item.restricted = true;
      const a = item.activity;
      if (brief.deniedAccess?.includes(a.id)) {
        item.accessAnswer = 'denied';
        item.check = '입장 자격 또는 승인을 확보할 수 없다고 입력했습니다.';
      } else if (brief.confirmedAccess?.includes(a.id)) {
        item.accessAnswer = 'confirmed';
        item.check = a.facts.program?.includedAfterApproval || a.facts.program?.externalFee != null
          ? undefined : '개별 입장 조건은 확보했다고 입력했습니다. 패스 적용 여부 또는 추가 요금은 미확인입니다.';
      }
    }
  }
  const placeable = (a: Activity) => !!a.facts.venue.zone && a.facts.venue.disclosed;
  const DAY_CODES = ['other-day', 'outside-hours', 'booth-no-slot'];
  const startOf = (a: Activity) => a.facts.timing.kind === 'fixed' ? a.facts.timing.start : '99:99';
  // 자격 확보를 입력해 패스에 포함되는 승인 행사(includedAfterApproval)는 일정 계산과 같이 유효 입장 상태로 판정한다.
  const effectiveActivity = (item: RequestedItem): Activity => {
    const a = item.activity!;
    return item.accessAnswer === 'confirmed' && a.facts.program?.includedAfterApproval
      ? { ...a, facts: { ...a.facts, access: { kind: 'standard' } } }
      : a;
  };
  /**
   * 이 방문일의 시간표에 넣을 수 없는 활동은 구매 판단에서 뺀다(시간 판정이 구매보다 먼저).
   * 날짜·시간 자격은 장소 공개 여부와 독립적으로 확인한다. 외부 주최 티켓은 가용 시간과 겹치는 경우에만 검토한다.
   * 필수 활동을 먼저 배치한 뒤 추천 일정에 포함된 선택 활동을 우선한다.
   * 나머지는 시작 시각·ID 순으로 시도하고 이동, 점심 여유, 하루 방문 수를 확인한다.
   */
  function timeBlocked(selection: readonly RequestedItem[]): {blocked: TimeBlocked[]; mustConflict: boolean} {
    const out: TimeBlocked[] = [];
    const usable = selection.filter((item) => item.activity && !item.check && !item.followUp &&
      item.activity.facts.program?.externalFee == null && placeable(item.activity));
    const kept = [...new Map(usable.filter((i) => i.priority === 'must').map((i) => [i.activity!.id, effectiveActivity(i)])).values()];
    // 필수끼리 함께 배치할 수 없으면 고객이 들을 회차를 정해야 하므로 전체 구매를 확정하지 않는다.
    if (kept.length > PLAN_CONFIG.maxStops || (kept.length && !schedule(kept))) return {blocked: out, mustConflict: true};
    // 필수만으로 하루 상한을 채워도 남은 선택 활동을 판정한다(여기서 바로 돌아가면 선택 활동이 견적에 그대로 남았다).
    const preferred = new Set(opts.preferredActivityIds ?? []);
    const ownedTracks = new Set(brief.heldPass === 'standard' ? brief.ownedTracks ?? [] : []);
    const ownedTickets = new Set(brief.ownedTickets ?? []);
    const extraRank = (a: Activity) => {
      const acc = a.facts.access;
      if (acc.kind === 'separate-ticket') return ownedTickets.has(a.id) ? 0 : 2;
      if (acc.kind === 'track') return brief.heldPass === 'premium' || ownedTracks.has(acc.trackId) ? 0 : 1;
      return 0;
    };
    const orderOf = new Map(usable.map((item, idx) => [item.activity!.id, idx]));
    const nices = usable.filter((i) => i.priority === 'nice' && !kept.some((k) => k.id === i.activity!.id))
      .sort((x, y) => Number(preferred.has(y.activity!.id)) - Number(preferred.has(x.activity!.id)) ||
        extraRank(x.activity!) - extraRank(y.activity!) ||
        startOf(x.activity!).localeCompare(startOf(y.activity!)) || x.activity!.id.localeCompare(y.activity!.id));
    for (const item of nices) {
      const a = effectiveActivity(item);
      if (kept.some((k) => k.id === a.id)) continue;
      const next = kept.length < PLAN_CONFIG.maxStops ? schedule([...kept, a]) : null;
      if (next && (!next.lunchRequired || next.lunch)) {
        kept.push(a);
        continue;
      }
      if (next) {
        out.push({item, reason: `넣으면 점심·휴식 여유(${PLAN_CONFIG.lunchMin}분)가 사라져 구매 판단에서 뺐습니다.`});
        continue;
      }
      // 현재 필수 일정을 지킬 때, 시간 충돌이 있으면 하루 상한보다 먼저 설명한다.
      const blocker = kept.find((m) => !schedule([m, a]));
      let reason = '다른 방문 일정과 계획용 이동 여유를 지키며 함께 넣을 수 없어 구매 판단에서 뺐습니다.';
      if (blocker) {
        const must = usable.some((i) => i.activity!.id === blocker.id && i.priority === 'must');
        const earlier = (orderOf.get(blocker.id) ?? 0) <= (orderOf.get(a.id) ?? 0);
        const nicePrefix = earlier ? '먼저 담은 선택 방문' : preferred.has(blocker.id) ? '추천 일정에 포함된 선택 방문' : '선택 방문';
        reason = `${must ? '필수 방문' : nicePrefix} ‘${blocker.facts.title}’ 일정과 계획용 이동 여유를 지키며 함께 넣을 수 없어 구매 판단에서 뺐습니다.`;
      } else if (kept.length >= PLAN_CONFIG.maxStops) {
        reason = `하루 방문 상한 ${PLAN_CONFIG.maxStops}곳을 넘어 구매 판단에서 뺐습니다.`;
      }
      out.push({item, reason});
    }
    return {blocked: out, mustConflict: false};
  }
  function quote(title: string, selection: readonly RequestedItem[]) {
    const activities = new Map<string, Activity>();
    const today: RequestedItem[] = [];
    const outsideVisit: TimeBlocked[] = [];
    for (const item of selection) {
      if (item.activity) {
        const a = effectiveActivity(item);
        const eligibility = evaluateEligibility(a, brief, PLAN_CONFIG);
        // 자유 입장 외부 행사는 참여 가능한 시간이 일부라도 겹쳐야 한다.
        const external = a.facts.program?.externalFee != null;
        const timing = a.facts.timing;
        const overlaps = timing.kind === 'fixed' && timing.date === brief.date &&
          timing.start < brief.availEnd && brief.availStart < timing.end;
        const reasons = eligibility.codes.flatMap((code, index) =>
          (external ? code === 'other-day' || (code === 'outside-hours' && !overlaps) : DAY_CODES.includes(code)) ? [eligibility.reasons[index]!] : []);
        if (reasons.length) {
          outsideVisit.push({item, reason: reasons.join(' ') + ' 이 방문일의 구매 판단에서 뺐습니다.'});
          continue;
        }
      }
      today.push(item);
    }
    // 미팅 신청·시연 확인은 입장 판단과 별도로 기업에 확인할 항목이다.
    const pending = today.filter((item) => !!item.check && !item.followUp);
    const followUps = today.filter((item) => !!item.followUp);
    for (const {activity, check, followUp} of today) if (activity && !check && !followUp && activity.facts.program?.externalFee == null) activities.set(activity.id, activity);
    const groups = new Set<string>();
    let exclusive = false;
    for (const a of activities.values()) {
      const t = a.facts.timing;
      if (t.kind === 'fixed' && a.facts.program?.conditions.includes('동시간대 두 과정 중 하나 선택')) {
        const slot = [t.date,t.start,t.end].join('/');
        if (groups.has(slot)) exclusive = true;
        groups.add(slot);
      }
    }
    const timing = exclusive ? {blocked: [], mustConflict: false} : timeBlocked(today);
    const blocked = [...outsideVisit, ...timing.blocked];
    for (const b of blocked) activities.delete(b.item.activity!.id);
    const externalFees = new Map<string, number>();
    for (const {activity, accessAnswer} of today) {
      const price = activity?.facts.program?.externalFee;
      // 입장 불가로 입력한 외부 행사, 방문일과 다른 날 열리는 외부 행사는 이 방문일에 티켓을 살 이유가 없으므로 합산하지 않는다.
      if (activity && price != null && !brief.excludedSessions?.includes(activity.id) && accessAnswer !== 'denied' && !brief.ownedTickets?.includes(activity.id)) externalFees.set(activity.id,price);
    }
    const externalSubtotal = [...externalFees.values()].reduce((sum, n) => sum + n, 0);
    const pass: PassAnalysis | null = activities.size && !exclusive ? quoteCesActivities([...activities.values()], brief, ds, PRICING) : null;
    const standalone = today.length > 0 && today.every((i) => i.activity?.facts.program?.externalFee != null);
    const options = pass?.options ?? [];
    // 외부 티켓을 더한 금액으로 각 구매 방법의 예산 판정도 다시 한다(금액·잔여액·초과액의 기준 총액을 맞춘다).
    const combined = options.map((o) => {
      const spend = {...o.spend, known:Math.round((o.spend.known+externalSubtotal)*100)/100};
      return {...o, spend, budget:checkBudget(spend, brief.budgetUsd, o.conditional)};
    });
    const decision = combined.length ? comparePurchases(combined, brief.budgetUsd, budgetPolicy(brief.budgetPolicy)) : null;
    const lower = decision && Number.isFinite(decision.lower) ? decision.lower : externalSubtotal;
    const over = brief.budgetUsd !== null && lower > brief.budgetUsd;
    const state = today.some((i) => i.accessAnswer === 'denied') ? 'ineligible' : exclusive ? 'exclusive' : timing.mustConflict ? 'must-conflict' : over ? (brief.budgetPolicy === 'limit' ? 'over-limit' : 'over-target')
      : pending.length || pass?.pendingTrackIds?.length ? 'check-access' : decision?.state ?? (standalone ? 'confirmed'
        : !activities.size && !externalFees.size && blocked.length ? 'not-on-visit'
        : !activities.size && !externalFees.size && followUps.length ? 'follow-up-only' : 'unconfirmed');
    return {title, selection, pending, followUps, timeBlocked:blocked, pass, decision, state, lower, externalSubtotal};
  }
  return {items, groups:requestedGroups(items).map((g) => quote(g.title,g.items))};
}
export type RequestedPasses = ReturnType<typeof requestedPasses>;

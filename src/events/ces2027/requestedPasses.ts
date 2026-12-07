import type {Activity, Brief, Dataset, PassAnalysis, Priority, SourceRef, TargetKind} from '../../engine/types.js';
import {budgetPolicy, comparePurchases, requestedGroups} from '../../engine/admission.js';
import {PRICING} from '../../data/pricing.js';
import {quoteCesActivities} from './passPricing.js';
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
  sources: SourceRef[];
}

export function requestedPasses(brief: Brief, ds: Dataset, visits: VisitChoice[]) {
  const items: RequestedItem[] = [];
  const byId = new Map(ds.activities.map((a) => [a.id, a]));
  const selectedBooths = new Set(visits.map((v) => v.activityId));
  for (const t of brief.targets) {
    if (t.kind === 'booth' && selectedBooths.has(t.refId)) continue;
    const a = t.kind !== 'meeting' ? byId.get(t.refId) : undefined;
    const company = t.kind === 'meeting' ? ds.companies.find((c) => c.id === t.refId) : undefined;
    items.push({kind:t.kind, key:t.refId, title:a?.facts.title ?? company?.name ?? t.refId, priority:t.priority,
      activity:a, check:a ? undefined : company ? '기업의 미팅 수락과 별도 입장 조건을 확인해야 합니다.' : '해당 회차의 입장 정보를 확인해야 합니다.',
      sources:a?.facts.sources ?? company?.sources ?? []});
  }
  visits.forEach((v) => items.push({
    kind:'company', key:v.id, title:v.companyName + ' · ' + v.label,
    priority:brief.optionalCompanyVisits?.includes(v.id) ? 'nice' : 'must',
    activity:v.activityId ? byId.get(v.activityId) : undefined,
    check:v.activityId ? undefined : v.note, sources:v.sources,
  }));
  brief.unlisted.forEach((t, index) => items.push({kind:'unlisted', key:String(index), title:t.name,
    priority:t.priority, check:'등록·입장 조건을 별도로 확인해야 합니다.', sources:[]}));

  for (const item of items) {
    const access = item.activity?.facts.access;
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
  function quote(title: string, selection: readonly RequestedItem[]) {
    const activities = new Map<string, Activity>();
    const pending = selection.filter((item) => !!item.check);
    for (const {activity, check} of selection) if (activity && !check && activity.facts.program?.externalFee == null) activities.set(activity.id, activity);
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
    const externalFees = new Map<string, number>();
    for (const {activity} of selection) {
      const price = activity?.facts.program?.externalFee;
      if (activity && price != null && !brief.ownedTickets?.includes(activity.id)) externalFees.set(activity.id,price);
    }
    const externalSubtotal = [...externalFees.values()].reduce((sum, n) => sum + n, 0);
    const pass: PassAnalysis | null = activities.size && !exclusive ? quoteCesActivities([...activities.values()], brief, ds, PRICING) : null;
    const standalone = selection.every((i) => i.activity?.facts.program?.externalFee != null);
    const options = pass?.options ?? [];
    const combined = options.map((o) => ({...o, spend:{...o.spend, known:Math.round((o.spend.known+externalSubtotal)*100)/100}}));
    const decision = combined.length ? comparePurchases(combined, brief.budgetUsd, budgetPolicy(brief.budgetPolicy)) : null;
    const lower = decision && Number.isFinite(decision.lower) ? decision.lower : externalSubtotal;
    const over = brief.budgetUsd !== null && lower > brief.budgetUsd;
    const state = selection.some((i) => i.accessAnswer === 'denied') ? 'ineligible' : exclusive ? 'exclusive' : over ? (brief.budgetPolicy === 'limit' ? 'over-limit' : 'over-target')
      : pending.length ? 'check-access' : decision?.state ?? (standalone ? 'confirmed' : 'unconfirmed');
    return {title, selection, pending, pass, decision, state, lower, externalSubtotal};
  }
  return {items, groups:requestedGroups(items).map((g) => quote(g.title,g.items))};
}
export type RequestedPasses = ReturnType<typeof requestedPasses>;

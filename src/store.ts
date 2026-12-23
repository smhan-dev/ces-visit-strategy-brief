import { imweb } from './base.js';
import { passFacts } from './events/ces2027/passFacts.js';
import { registrationToday } from './config.js';
import { TOPIC_LABELS } from './data/labels.js';
import { EXAMPLE_HANBIT, EXAMPLE_PASS_COMPARE, EXAMPLE_VENUE_VISITS } from './data/examples.js';
import { briefToDraft, emptyDraft, type BriefDraft } from './engine/validate.js';
import type { Target, UnlistedTarget } from './engine/types.js';

/*
 * 작성 중인 초안은 현재 탭에 둔다. 서버 모드에서 제출한 신청서와 선택한 방문안은 별도 저장한다.
 * sessionStorage를 쓸 수 없는 환경에서는 메모리에만 둔다(새로고침 시 사라짐).
 */

const examples = {
  'visit-example': null,
  example: EXAMPLE_HANBIT,
  'sensor-example': EXAMPLE_PASS_COMPARE,
  'tour-example': EXAMPLE_VENUE_VISITS,
};
export type ExampleSlot = keyof typeof examples;
export type Slot = 'own' | ExampleSlot;

export interface UiState {
  optionId: string | null;
  stopNumber: number | null;
}

const PREFIX = imweb ? 'bnp.imweb.ces27.' : 'cesbrief.v1.';
let scope = '';
export function scopeDraft(applicationId: string, version: number) {
  scope = applicationId + '.' + version + '.';
}

function storageKey(key: string) {
  // Survey and editor keys predate the editable public example. Keep customer keys intact.
  if (/^(ces2027\.(answers|manual|externalWindows)|excluded\.)/.test(key) && getActiveSlot() === 'visit-example')
    return PREFIX + 'visit-example.' + key;
  const shared = (imweb && key === 'member') || key === 'active' || /\.(example|sensor-example|tour-example|visit-example)(\.|$)/.test(key);
  return PREFIX + (shared ? '' : scope) + key;
}

export function forgetCustomer() {
  // A sign-out can originate in the archive view, before the active draft scope is set.
  const owned = /^cesbrief\.v1\.[a-f0-9-]{36}\.\d+\./;
  for (const key of st.keys()) if (owned.test(key)) st.removeItem(key);
  scope = '';
  setActiveSlot('own');
}
const memory = new Map<string, string>();

function storage() {
  try {
    const t = '__cesbrief_test__';
    window.sessionStorage.setItem(t, '1');
    window.sessionStorage.removeItem(t);
    const saved = window.sessionStorage;
    return {
      getItem: (key: string) => saved.getItem(key),
      setItem: (key: string, value: string) => saved.setItem(key, value),
      removeItem: (key: string) => saved.removeItem(key),
      keys: () => Object.keys(saved),
    };
  } catch {
    return {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => void memory.set(key, value),
      removeItem: (key: string) => void memory.delete(key),
      keys: () => [...memory.keys()],
    };
  }
}

const st = storage();

export function read<T>(key: string): T | null {
  const raw = st.getItem(storageKey(key));
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function remove(key: string) {
  st.removeItem(storageKey(key));
}

export function write(key: string, value: unknown): void {
  st.setItem(storageKey(key), JSON.stringify(value));
}

const TARGET_KINDS = ['booth', 'session', 'meeting'];
const PRIORITIES = ['must', 'nice'];
const isTarget = (t: unknown): t is Target => {
  const o = t as Record<string, unknown> | null;
  return !!o && typeof o === 'object' && TARGET_KINDS.includes(o.kind as string) && typeof o.refId === 'string' && o.refId.length <= 80 && PRIORITIES.includes(o.priority as string);
};
const isUnlisted = (u: unknown): u is UnlistedTarget => {
  const o = u as Record<string, unknown> | null;
  return !!o && typeof o === 'object' && typeof o.name === 'string' && TARGET_KINDS.includes(o.kind as string) && PRIORITIES.includes(o.priority as string);
};

/**
 * 저장값이 손상됐거나 이전 형식(구버전 탭)이면 기본값과 병합해 쓴다.
 * 형식이 맞지 않는 항목은 버리고, 빠진 새 항목은 빈 값으로 둔다(이후 입력 검증이 다시 묻는다).
 */
export function sanitizeDraft(raw: unknown): BriefDraft {
  const base = emptyDraft();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const r = raw as Record<string, unknown>;
  const out: Record<string, unknown> = { ...base };
  for (const k of Object.keys(base) as (keyof BriefDraft)[]) {
    const bv = base[k];
    const rv = r[k];
    if (rv === undefined) continue;
    if (Array.isArray(bv)) {
      if (!Array.isArray(rv)) continue;
      if (k === 'targets') out[k] = rv.filter(isTarget).slice(0, 60);
      else if (k === 'interests') out[k] = [...new Set(rv.filter(id => typeof id === 'string' && Object.hasOwn(TOPIC_LABELS,id)))];
      else if (['companyVisits','optionalCompanyVisits','excludedSessions','ownedTracks','ownedTickets','confirmedAccess','deniedAccess'].includes(k)) out[k] = [...new Set(rv.filter((s) => typeof s === 'string' && s.length <= 240))].slice(0, 400);
      else if (k === 'unlisted') out[k] = rv.filter(isUnlisted).slice(0, 20);
      else out[k] = rv.filter((x) => typeof x === 'string' && x.length <= 80).slice(0, k === 'excludedBooths' ? 100 : 40);
    } else if (typeof rv === typeof bv) {
      out[k] = typeof rv === 'string' ? rv.slice(0, 2000) : rv;
    }
  }
  // Preserve incomplete day rows for form validation. A malformed trip must not silently become a one-day trip.
  if (typeof r.primaryNote === 'string') out.primaryNote=r.primaryNote.slice(0,400);
  if (typeof r.companyContext === 'string') out.companyContext = r.companyContext.slice(0,400);
  if (Array.isArray(r.additionalObjectives)) out.additionalObjectives = r.additionalObjectives.filter(g =>
    g && ['productCategory','counterpart','productName','salesMarket','nextStep','note'].every(k => typeof g[k] === 'string'));
  if ('visitDays' in r) {
    out.visitDays = Array.isArray(r.visitDays) ? r.visitDays.map(day => ({
      date: typeof day?.date === 'string' ? day.date : '',
      availStart: typeof day?.availStart === 'string' ? day.availStart : '',
      availEnd: typeof day?.availEnd === 'string' ? day.availEnd : '',
    })) : [];
  }
  return out as unknown as BriefDraft;
}

export function getActiveSlot(): Slot {
  const slot = read<Slot | 'pass-example'>('active');
  if (slot === 'pass-example') return 'sensor-example';
  return typeof slot === 'string' && Object.hasOwn(examples, slot) ? slot : 'own';
}

export function setActiveSlot(slot: Slot): void {
  write('active', slot);
}

function refreshExamplePrice(slot: Slot, draft: BriefDraft) {
  if (slot === 'example' && draft.registrationDate === EXAMPLE_HANBIT.registrationDate &&
      registrationToday() > passFacts.tiers[0]!.until)
    draft.registrationDate = passFacts.checked;
  return draft;
}

function exampleDraft(slot: ExampleSlot): BriefDraft {
  const example = examples[slot];
  if (!example) return {
    ...emptyDraft(), companyName: '한빛로보틱스 (가상)', date: '2027-01-07', registrationDate: registrationToday(),
  };
  return refreshExamplePrice(slot, briefToDraft(example));
}

export function getDraft(slot: Slot = getActiveSlot()): BriefDraft {
  const raw = read<unknown>(`draft.${slot}`);
  if (raw === null) return slot === 'own' ? emptyDraft() : exampleDraft(slot);
  return refreshExamplePrice(slot, sanitizeDraft(raw));
}

export function saveDraft(draft: BriefDraft, slot: Slot = getActiveSlot()): void {
  write(`draft.${slot}`, draft);
}

export function isSubmitted(slot: Slot = getActiveSlot()): boolean {
  return slot !== 'own' || read<boolean>(`submitted.${slot}`) === true;
}

export function markSubmitted(slot: Slot = getActiveSlot()): void {
  write(`submitted.${slot}`, true);
}

export function getStep(): 1 | 2 | 3 {
  const n = read<number>(`step.${getActiveSlot()}`);
  return n === 1 || n === 3 ? n : 2;
}

export function setStep(step: 1 | 2 | 3): void {
  write(`step.${getActiveSlot()}`, step);
}

export function getUi(): UiState {
  const u = read<UiState>(`ui.${getActiveSlot()}`);
  return { optionId: typeof u?.optionId === 'string' ? u.optionId : null, stopNumber: typeof u?.stopNumber === 'number' ? u.stopNumber : null };
}

export function setUi(ui: UiState): void {
  write(`ui.${getActiveSlot()}`, ui);
}

/** 결과 비교에서 고른 구매안과 최종 방문안을 현재 의뢰에만 연결한다. */
export function getPassChoice(): { key: string; confirmedFor: string | null; viewedFor:string|null; previewFor:string|null } | null {
  const value = read<{ key?: unknown; confirmedFor?: unknown; viewedFor?:unknown; previewFor?:unknown }>(`passChoice.${getActiveSlot()}`);
  return typeof value?.key === 'string'
    ? { key: value.key, previewFor:typeof value.previewFor==='string'?value.previewFor:null, viewedFor:typeof value.viewedFor === 'string' ? value.viewedFor : null, confirmedFor: typeof value.confirmedFor === 'string' ? value.confirmedFor : null }
    : null;
}

export function setPassChoice(key: string, confirmedFor: string | null = null, viewedFor = confirmedFor): void {
  write(`passChoice.${getActiveSlot()}`, { key, confirmedFor, viewedFor });
}

export function openPlanDetail(key:string, signature:string, preview:boolean) {
  write(`passChoice.${getActiveSlot()}`,{key, viewedFor:signature, confirmedFor:preview?null:signature, previewFor:preview?signature:null});
}

/**
 * 예시 보기: 예시 칸을 활성화한다. 이 탭에서 예시를 이미 고쳤다면 그 값을 보존한다
 * (예시 ↔ 내 입력을 오가도 양쪽 값이 남는다). 처음 값이 필요하면 resetExample을 쓴다.
 */
export function loadExample(slot: ExampleSlot = 'example'): void {
  setActiveSlot(slot);
  if (read<unknown>(`draft.${slot}`) === null) resetExample();
}

/** 예시를 가상 프로필 처음 값으로 되돌린다. */
export function resetExample(): void {
  const active = getActiveSlot();
  const slot = active === 'own' ? 'example' : active;
  saveDraft(exampleDraft(slot), slot);
  write(`step.${slot}`, 2);
  st.removeItem(PREFIX + 'passChoice.' + slot);
  st.removeItem(PREFIX + 'ces2027.course.' + slot);
  write(`ui.${slot}`, { optionId: null, stopNumber: null });
}

/** 결과·부스 화면의 ‘수정’ 링크가 가리킬 질문. 화면 상태일 뿐 고객 입력 값은 아니다. */
export interface PendingFocus {
  step: 1 | 2 | 3;
  id: string;
}

export function setPendingFocus(f: PendingFocus): void {
  write('focus', f);
}

export function takePendingFocus(): PendingFocus | null {
  const f = read<PendingFocus>('focus');
  st.removeItem(storageKey('focus'));
  if (!f || (f.step !== 1 && f.step !== 2 && f.step !== 3) || typeof f.id !== 'string' || !/^[a-zA-Z0-9-]{1,40}$/.test(f.id)) return null;
  return f;
}

/** 아임웹 위젯의 입력, 저장한 방문안과 전달 대기 기록을 모두 지운다. 회원 구분값은 유지한다. */
export function forgetWidgetCustomer(): void {
  for (const key of st.keys())
    if (key.startsWith('bnp.imweb.ces27.') && key !== storageKey('member')) st.removeItem(key);
  setActiveSlot('own');
}

/** 신청·승인 정보와 다른 예시는 그대로 두고 현재 작성 중인 계획만 초기화한다. */
export function resetCurrentPlan(editionId: string): void {
  if (imweb) window.dispatchEvent(new Event('ces-plan-reset'));
  const slot = getActiveSlot();
  const keys = ['draft', 'submitted', 'step', 'ui', 'passChoice', 'itinerary'].map(k => k + '.' + slot);
  keys.push('ces2027.course.' + slot, 'focus', 'edition.'+slot, 'itinerary.' + slot + '.position', 'itinerary.' + slot + '.previous', 'itinerary.' + slot + '.review');
  if (slot === 'own') keys.push('lastPlan');
  if (slot === 'own' || slot === 'visit-example') keys.push('ces2027.answers', 'ces2027.answers.submitted', 'ces2027.externalWindows', 'ces2027.manual', 'excluded.' + editionId);
  for (const key of keys) st.removeItem(storageKey(key));
  if (slot !== 'own') resetExample();
}

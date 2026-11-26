import { EXAMPLE_HANBIT } from './data/examples.js';
import { briefToDraft, emptyDraft, type BriefDraft } from './engine/validate.js';
import type { Target, UnlistedTarget } from './engine/types.js';

/*
 * 고객 입력은 현재 탭의 sessionStorage에만 둔다. 서버 전송·분석 로그·URL 파라미터를 쓰지 않는다.
 * sessionStorage를 쓸 수 없는 환경에서는 메모리에만 둔다(새로고침 시 사라짐).
 */

export type Slot = 'own' | 'example';

export interface UiState {
  optionId: string | null;
  stopNumber: number | null;
}

const PREFIX = 'cesbrief.v1.';
const memory = new Map<string, string>();

function storage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  try {
    const t = '__cesbrief_test__';
    window.sessionStorage.setItem(t, '1');
    window.sessionStorage.removeItem(t);
    return window.sessionStorage;
  } catch {
    return {
      getItem: (k) => memory.get(k) ?? null,
      setItem: (k, v) => void memory.set(k, v),
      removeItem: (k) => void memory.delete(k),
    };
  }
}

const st = storage();

function read<T>(key: string): T | null {
  const raw = st.getItem(PREFIX + key);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  st.setItem(PREFIX + key, JSON.stringify(value));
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
      else if (k === 'unlisted') out[k] = rv.filter(isUnlisted).slice(0, 20);
      else out[k] = rv.filter((x) => typeof x === 'string' && x.length <= 80).slice(0, 40);
    } else if (typeof rv === typeof bv) {
      out[k] = typeof rv === 'string' ? rv.slice(0, 2000) : rv;
    }
  }
  return out as unknown as BriefDraft;
}

export function getActiveSlot(): Slot {
  return read<Slot>('active') === 'example' ? 'example' : 'own';
}

export function setActiveSlot(slot: Slot): void {
  write('active', slot);
}

export function getDraft(slot: Slot = getActiveSlot()): BriefDraft {
  const raw = read<unknown>(`draft.${slot}`);
  if (raw === null) return slot === 'example' ? briefToDraft(EXAMPLE_HANBIT) : emptyDraft();
  return sanitizeDraft(raw);
}

export function saveDraft(draft: BriefDraft, slot: Slot = getActiveSlot()): void {
  write(`draft.${slot}`, draft);
}

export function isSubmitted(slot: Slot = getActiveSlot()): boolean {
  return slot === 'example' ? true : read<boolean>(`submitted.${slot}`) === true;
}

export function markSubmitted(slot: Slot = getActiveSlot()): void {
  write(`submitted.${slot}`, true);
}

export function getStep(): 1 | 2 | 3 {
  const n = read<number>(`step.${getActiveSlot()}`);
  return n === 2 || n === 3 ? n : 1;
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

/** 예시 보기: 예시 칸을 가상 프로필로 되돌리고 활성화한다. */
export function loadExample(): void {
  write('draft.example', briefToDraft(EXAMPLE_HANBIT));
  write('step.example', 1);
  write('ui.example', { optionId: null, stopNumber: null });
  setActiveSlot('example');
}

/** 입력 지우기: 이 탭에 저장한 브리프·예시 수정값·화면 상태를 모두 지운다. */
export function clearAll(): void {
  for (const slot of ['own', 'example'] as const) {
    for (const k of ['draft', 'submitted', 'step', 'ui']) st.removeItem(`${PREFIX}${k}.${slot}`);
  }
  setActiveSlot('own');
}

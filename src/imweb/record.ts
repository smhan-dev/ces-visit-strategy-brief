import { h } from '../ui/dom.js';
import { button } from '../ui/input.js';
import { DATE_SHORT } from '../data/labels.js';
import { snapshotId, cesVersion, type CesRequest } from '../events/ces2027/request.js';
import { courseNames, coursePreview, type CourseId } from '../events/ces2027/courses.js';
import { stopSummary } from '../ui/visitItinerary.js';
import type { Trip } from '../ui/refine.js';
import { getDraft, isSubmitted, read, remove, write } from '../store.js';
import { attribute, member, recording } from './member.js';
import { outcome } from './outcome.js';

type Plan = Trip['plans'][number];
type Stage = '추천 확인' | '방문안 선택 · 검토안' | '방문안 선택 · 최종안';
type Fields = Record<(typeof recordFields)[number], string>;
type Item = { fields: Fields; hash: string };
type First = {
  request: CesRequest;
  shown: { course: CourseId; result: ReturnType<typeof outcome> }[];
};
type Choice = { request: CesRequest; course: CourseId; result: ReturnType<typeof outcome> };
type Failure = 'member' | 'form' | 'network' | 'captcha' | 'length';
interface RecordState {
  id: string;
  binding: string;
  noticeVersion?: string;
  at: string;
  scope: 'survey' | 'choice';
  survey?: string;
  first?: { text: string; raw: First };
  current?: string;
  sent?: string;
  pending?: Item;
  failed?: Failure;
}
const recordFields = [
  '기록 번호',
  '진행 단계',
  '기업명',
  '회원 참고값',
  '활용 동의',
  '설문 내용',
  '최초 추천 결과',
  '최종 방문안',
  '원본 자료',
] as const;
// The purposes and collection scope are unchanged. Keep existing consent and receipt IDs.
const consentVersion = '2026-12-23.4';
const noticeVersion = '2026-12-24.1';
const key = 'record';
const binding = () =>
  snapshotId([consentVersion, cesVersion, attribute('record'), attribute('retention'), member()]);
// Optional delivery must never stop local planning when the tab runs out of storage.
let storageFailed = false;
function persist(s: RecordState) {
  try {
    write(key, s);
    storageFailed = false;
    return true;
  } catch {
    stopFrame();
    remove(key);
    storageFailed = true;
    refreshStatus();
    return false;
  }
}
function state() {
  const saved = read<RecordState>(key);
  if (!saved) return null;
  if (
    !saved.id ||
    saved.binding !== binding() ||
    (saved.scope !== 'survey' && saved.scope !== 'choice') ||
    !saved.at
  ) {
    remove(key);
    return null;
  }
  return saved;
}
function start(scope: RecordState['scope']): RecordState {
  return { id: 'CES27-' + crypto.randomUUID(), binding: binding(), noticeVersion, at: new Date().toISOString(), scope };
}
export function resetRecord() {
  stopFrame();
  remove(key);
  storageFailed = false;
  const checkbox = document.querySelector<HTMLInputElement>('#record-consent');
  if (checkbox) checkbox.checked = false;
  document.getElementById('record-scope')?.remove();
  refreshStatus();
}

// The survey is recorded only after a valid review submission. Never send draft fields.
export function recordSurvey(allowed: boolean, summary: string) {
  if (!recording()) return;
  const previous = state();
  if (!allowed) {
    // Preserve choice-only consent unless the customer explicitly revokes it.
    if (previous?.scope === 'survey') resetRecord();
    return;
  }
  const s = previous?.scope === 'survey' ? previous : start('survey');
  if (s !== previous) stopFrame();
  persist({ ...s, survey: s.first ? s.survey : summary, current: summary });
}

function planText(trip: Trip, plan: Plan, amount?: string) {
  const { knownLower, unknown, conditional, state: priceState } = plan.price;
  const estimate =
    knownLower === null || (knownLower === 0 && unknown.length)
      ? priceState === 'no-route'
        ? '일정 없음'
        : '금액 확인 필요'
      : '1인 추가 입장비 $' +
        knownLower.toLocaleString('en-US') +
        (unknown.length ? ' + 추가금 미확인' : '') +
        (conditional ? ' (조건부)' : '');
  return [
    plan.label + ' · ' + (amount ?? estimate),
    trip.registrationDate + ' 등록 기준',
    ...plan.days.flatMap((day) => [DATE_SHORT[day.date], ...day.stops.map(stopSummary)]),
    ...plan.missedMust.map((m) => '빠진 필수 방문 · ' + m.reason),
  ].join('\n');
}

export function recordRecommendation(
  request: CesRequest,
  options: { id: CourseId; trip: Trip }[],
  active: CourseId,
) {
  const s = state();
  if (!recording() || s?.scope !== 'survey' || !s.survey || s.first) return;
  const rows = options.map(({ id, trip }) => {
    const plan = coursePreview(trip);
    return {
      id,
      text:
        (id === active ? '[먼저 표시한 안] ' : '[다른 안] ') +
        courseNames[id] +
        '\n' +
        (plan ? planText(trip, plan) : (trip.nextAction ?? '배정할 수 있는 일정이 없습니다.')),
      result: outcome(trip, plan),
    };
  });
  rows.sort((a, b) => Number(b.id === active) - Number(a.id === active));
  s.first = {
    text: rows.map((r) => r.text).join('\n\n'),
    raw: { request, shown: rows.map((r) => ({ course: r.id, result: r.result })) },
  };
  submit(s, '추천 확인');
}

export function recordPlan(request: CesRequest | null, trip: Trip, plan: Plan, amount: string) {
  const s = state();
  if (!recording() || !s || !request) return;
  // Late consent applies to the next selection only. No earlier answers, notes or recommendations.
  const result = outcome(trip, plan)!;
  const effective = s.scope === 'choice' ? { ...request, visitContext: undefined, requestId: s.id } : request;
  const final: Choice = { request: effective, course: trip.course ?? 'direct', result };
  const text = courseNames[final.course] + '\n' + planText(trip, plan, amount);
  submit(s, result.review ? '방문안 선택 · 검토안' : '방문안 선택 · 최종안', final, text);
}

const cell = (v: string) => (/^\s*[=+@-]/.test(v) ? "'" + v : v);
function submit(s: RecordState, stage: Stage, final?: Choice, text?: string) {
  const fields: Fields = {
    '기록 번호': s.id,
    '진행 단계': stage,
    기업명: s.scope === 'survey' ? cell(getDraft().companyName || '미입력') : '미전달',
    '회원 참고값': cell(member() ?? ''),
    '활용 동의': [
      s.scope === 'survey' ? '설문 및 방문안 전달 동의' : '이후 선택한 방문안 및 계산 조건 전달 동의',
      s.at,
      '안내문 ' + (s.noticeVersion ?? consentVersion),
      '보유 기간 ' + attribute('retention'),
    ].join(' · '),
    '설문 내용': s.survey
      ? '[최초 입력]\n' +
        s.survey +
        (s.current && s.current !== s.survey ? '\n\n[변경한 조건]\n' + s.current : '')
      : '미전달',
    '최초 추천 결과': s.first?.text ?? '미전달',
    '최종 방문안': text ?? '방문안 선택 전',
    '원본 자료': JSON.stringify({
      schema: 2,
      version: cesVersion,
      scope: s.scope,
      stage,
      first: s.first?.raw,
      final,
    }),
  };
  const hash = snapshotId(fields);
  if (s.pending?.hash === hash) {
    if (!active) resumeDelivery(true);
    return;
  }
  if (s.sent === hash) {
    // Re-selecting a previously sent plan supersedes a different, unsent retry.
    stopFrame();
    persist({ ...s, pending: undefined, failed: undefined });
    refreshStatus();
    return;
  }
  // A new selection repeats the first recommendation. Do not leave an old retry behind.
  stopFrame();
  const encoder = new TextEncoder();
  if (
    Object.values(fields).some((v) => v.length > 32000 || encoder.encode(v).length > 60000) ||
    (s.scope === 'survey' && !s.first)
  ) {
    persist({ ...s, failed: 'length', pending: undefined });
    refreshStatus();
    return;
  }
  persist({ ...s, pending: { fields, hash }, failed: undefined });
  resumeDelivery();
}

type FormReply = { msg?: string; captcha_required?: boolean };
type FormWindow = Window & {
  jQuery?: (target: Document) => {
    ajaxComplete: (
      fn: (
        event: unknown,
        xhr: { responseJSON?: FormReply; responseText?: string },
        settings: { url?: string },
      ) => void,
    ) => void;
  };
  SITE_FORM?: { submit: (code: string) => void };
};
let active: HTMLIFrameElement | undefined;
let timer: number | undefined;
let dispatched = false;
function stopFrame() {
  clearTimeout(timer);
  const previous = active;
  active = undefined;
  dispatched = false;
  previous?.remove();
}
export function pauseDelivery() {
  if (!active) return;
  const inFlight = dispatched;
  stopFrame();
  const s = state();
  // Only mark failed if the form POST already started; pre-POST loads can resume safely after member verification.
  if (inFlight && s?.pending) persist({ ...s, failed: 'network' });
  refreshStatus();
}

export function resumeDelivery(retry = false) {
  const s = state();
  if (!s || !recording() || active) return;
  if (s.failed && !retry) return;
  const item = s.pending;
  if (!item) return;
  const id = s.id;
  const hash = item.hash;
  const path = attribute('record');
  const frame = (active = h('iframe', {
    title: 'BNP 기록 전달',
    class: 'record-frame no-print',
    tabindex: -1,
    'aria-hidden': 'true',
  }));
  if (!persist({ ...s, failed: undefined })) return;
  refreshStatus();
  function current() {
    const now = state();
    return active === frame && now?.id === id && now.pending?.hash === hash ? now : null;
  }
  function finish(result: 'sent' | Failure) {
    const now = current();
    if (!now) return;
    stopFrame();
    persist(
      result === 'sent'
        ? { ...now, sent: hash, pending: undefined, failed: undefined }
        : { ...now, failed: result },
    );
    refreshStatus();
  }
  timer = window.setTimeout(() => finish('network'), 30000);
  frame.addEventListener(
    'load',
    () => {
      if (!current()) return;
      try {
        const win = frame.contentWindow as FormWindow;
        const doc = win.document;
        const sameOwner = () =>
          recording() && member(win) === member() && cell(member() ?? '') === item.fields['회원 참고값'];
        if (win.location.pathname.replace(/\/+$/, '').toLowerCase() !== path.toLowerCase() || !sameOwner()) return finish('member');
        const target = findForm(doc);
        if (!target || !win.jQuery || !win.SITE_FORM?.submit) return finish('form');
        for (const name of recordFields) target.inputs[name].value = item.fields[name];
        win.jQuery(doc).ajaxComplete((_event, xhr, settings) => {
          const now = current();
          if (!now || !settings.url?.includes('/ajax/form_add.cm')) return;
          let reply = xhr.responseJSON;
          if (!reply && typeof xhr.responseText === 'string') {
            try {
              reply = JSON.parse(xhr.responseText) as FormReply;
            } catch {
              /* Non-JSON response is treated as a failed delivery. */
            }
          }
          if (reply?.captcha_required === true) {
            clearTimeout(timer);
            frame.classList.add('record-captcha');
            frame.removeAttribute('aria-hidden');
            frame.removeAttribute('tabindex');
            if (!persist({ ...now, failed: 'captcha' })) return;
            refreshStatus();
            target.form.scrollIntoView();
            frame.scrollIntoView({ block: 'center' });
          } else finish(reply?.msg === 'SUCCESS' ? 'sent' : 'network');
        });
        // Loading the form is asynchronous. Consent, plan and account must still match at submission.
        if (!current() || !sameOwner()) return finish('member');
        dispatched = true;
        win.SITE_FORM.submit(target.form.id.slice('addForm'.length));
      } catch (err) {
        finish(err instanceof DOMException && err.name === 'SecurityError' ? 'member' : 'network');
      }
    },
    { once: true },
  );
  frame.src = new URL(path, window.parent.location.origin).href;
  document.body.append(frame);
}
function findForm(doc: Document) {
  for (const form of doc.querySelectorAll<HTMLFormElement>('form[id^=addForm]')) {
    const inputs: Partial<Record<string, HTMLInputElement | HTMLTextAreaElement>> = {};
    for (const group of form.querySelectorAll('.form-group')) {
      const label = group.querySelector('label')?.textContent?.trim() ?? '';
      const input = group.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        'textarea, input[type=text], input:not([type])',
      );
      if (input) inputs[label] = input;
    }
    if (recordFields.every((name) => inputs[name]))
      return { form, inputs: inputs as Record<(typeof recordFields)[number], HTMLTextAreaElement> };
  }
  return null;
}

const failures: Record<Failure, string> = {
  member: '로그인과 이용 승인 상태를 확인한 뒤 다시 전달하십시오.',
  form: '기록 양식을 확인할 수 없습니다. BNP에 문의하십시오.',
  network: '전달 여부를 확인하지 못했습니다. 연결 상태를 확인하십시오.',
  captcha: '아래에서 자동입력 방지 문자를 입력한 뒤 제출하십시오.',
  length: '기록을 온전히 전달할 수 없습니다. 방문안을 PDF로 저장할 수 있습니다.',
};
function terms(late: boolean) {
  const legacy = read<{businesses?: {roles?: string[]}[]}>('businessProfile')?.businesses?.[0]?.roles?.some(role => role !== 'R15');
  return h('div', { class: 'record-terms' },
    h('p', null, h('strong', null, '이용 목적'), 'BLT & Partners의 방문 계획 검토와 상담 준비'),
    h('p', null, h('strong', null, '수집 항목'),
      late
        ? '회원 식별값, 이후 선택한 방문안과 계산 조건(사업 분야·품목, 적용 환경, 목적, 일정·제외 시간, 패스·예산, 선택 기업·발표). 이전 설문 원문과 최초 추천은 보내지 않습니다.'
        : '회원 식별값, 기업명·사업 분야·품목, 적용 환경, 참관 인원·업무·경험, 방문 목적과 직접 작성한 문장, 일정·제외 시간, 패스·예산, 선택 기업·발표를 수집합니다. 추천 확인 시 설문과 최초 추천을, 방문안 선택 시 변경한 조건과 선택안을 회원 계정에 기록합니다.',
      legacy ? ' 이전 방문안에는 당시 입력한 사업 역할이 포함될 수 있습니다.' : ''),
    h('p', null, h('strong', null, '보유·이용 기간'), h('b', null, attribute('retention'))),
    h('p', null, h('strong', null, '동의 거부·철회'),
      '동의하지 않아도 모든 추천을 이용할 수 있습니다. 하단 이용 안내에서 이 탭의 이후 전달을 중단할 수 있습니다. 이미 전달한 기록의 이용 중단이나 삭제는 BNP에 요청하십시오.'),
  );
}

export function reviewConsent() {
  if (!recording()) return null;
  const scope = state()?.scope;
  const input = h('input', {
    id: 'record-consent',
    type: 'checkbox',
    autocomplete: 'off',
    checked: scope === 'survey',
  });
  const notice = h('p', { id: 'record-scope', role: 'status', class: 'ux-hint' });
  const explain = () => {
    const current = state()?.scope;
    notice.hidden = input.checked || !current;
    notice.textContent = current === 'choice'
      ? '앞서 동의한 대로 선택한 방문안과 계산 조건만 전달합니다. 하단 이용 안내에서 동의를 철회할 수 있습니다.'
      : '다시 계산하면 이후 기록 전달이 중단됩니다. 즉시 중단하려면 하단 이용 안내에서 동의를 철회하십시오.';
  };
  if (scope) {
    input.addEventListener('change', explain);
    explain();
  }
  return {
    input,
    node: h(
      'div',
      { class: 'record-opt no-print' },
      h(
        'label',
        null,
        input,
        h(
          'span',
          null,
          '[선택] 맞춤 상담을 위해 설문과 방문안을 BNP와 공유합니다.',
        ),
      ),
      scope ? notice : null,
      h('details', null, h('summary', null, '개인정보 수집·이용 안내'), terms(false)),
    ),
  };
}

let controls: HTMLElement | undefined;
let warning: HTMLElement | undefined;
let allowLate = false;
function refreshStatus() {
  if (!controls || !warning) return;
  const s = state();
  warning.replaceChildren();
  if (storageFailed) {
    warning.append(
      h(
        'p',
        { role: 'alert' },
        '저장 공간이 부족해 기록 전달을 중단했습니다. 방문안은 PDF로 저장할 수 있습니다.',
      ),
    );
  } else if (s?.failed) {
    const message = s.failed === 'captcha' && !active ? failures.network : failures[s.failed];
    warning.append(
      h('p', { role: 'alert' }, message),
      s.pending && !active ? button('다시 전달', () => resumeDelivery(true)) : '',
    );
  }
  controls.replaceChildren();
  if (s) {
    controls.append(
      h(
        'p',
        null,
        s.scope === 'choice' ? '선택한 방문안 전달에 동의했습니다.' : '설문과 방문안 전달에 동의했습니다.',
      ),
      button('기록 전달 동의 철회', () => {
        if (
          !confirm(
            '이 탭의 기록 전달을 중단하시겠습니까? 이미 전송한 기록은 BNP에 이용 중단이나 삭제를 요청할 수 있습니다.',
          )
        )
          return;
        resetRecord();
      }),
    );
  } else if (allowLate) {
    controls.append(
      h(
        'details',
        null,
        h('summary', null, '방문안 전달 설정'),
        terms(true),
        button('이후 선택하는 방문안 전달에 동의', () => {
          if (!recording()) return;
          persist(start('choice'));
          refreshStatus();
        }),
      ),
    );
  }
}

// Keep routine activity out of the survey and results. Errors remain visible outside the footer disclosure.
export function recordControls(path: string) {
  if (!recording()) {
    controls = warning = undefined;
    return null;
  }
  controls = h('div', { class: 'record-controls' });
  warning = h('div', { class: 'wrap record-status no-print' });
  allowLate = isSubmitted() && ['/recommend', '/routes', '/compare', '/booths', '/plan'].includes(path);
  refreshStatus();
  return { controls, alert: warning };
}

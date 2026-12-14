import { appHref, BASE_PATH } from '../base.js';
import { COUNTERPART_LABELS } from '../data/labels.js';
import { facts, profileForm, blank, draftProfile, profileKey, type Profile } from './applicant.js';
import { button, note } from './input.js';
import type { ViewContext } from '../router.js';
import {
  setStep,
  write as saveProfile,
  isSubmitted,
  getActiveSlot,
  getDraft,
  saveDraft,
  setActiveSlot,
} from '../store.js';
import type { View } from '../router.js';
import { h } from './dom.js';
import { sourceReview } from './sourceReview.js';

export interface ConsultPlan {
  title: string;
  purchase: string;
  cost: string;
  stops: string[];
  notes?: string[];
}

interface ConsultDraft {
  id: string;
  plan: ConsultPlan;
  company: string;
  visit: string;
  purpose: string;
}

const stages = ['신규 접수', '검토 중', '회신 대기', '상담 완료'] as const;
interface Inquiry extends ConsultDraft {
  email: string;
  request: string;
  created: string;
  assignee: string;
  stage: string;
  memo: string;
}

export function isLocalDemo(): boolean {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname);
}

const memory = new Map<string, string>();
let usingMemory = false;
const storageKey = (key: string) => 'ces-consult.v1.' + BASE_PATH + key;
function read(key: string): unknown {
  try {
    const name = storageKey(key);
    const raw = usingMemory ? memory.get(name) : window.sessionStorage.getItem(name);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  const name = storageKey(key);
  const raw = JSON.stringify(value);
  memory.set(name, raw);
  try {
    window.sessionStorage.setItem(name, raw);
  } catch {
    usingMemory = true;
  }
}

function validDraft(v: unknown): v is ConsultDraft {
  if (!v || typeof v !== 'object') return false;
  const draft = v as ConsultDraft;
  const p = draft.plan;
  return (
    ['id', 'company', 'visit', 'purpose'].every(
      (k) => typeof (v as Record<string, unknown>)[k] === 'string',
    ) &&
    !!p &&
    typeof p.title === 'string' &&
    typeof p.purchase === 'string' &&
    typeof p.cost === 'string' &&
    Array.isArray(p.stops) &&
    p.stops.every((s) => typeof s === 'string') &&
    (p.notes === undefined || (Array.isArray(p.notes) && p.notes.every((s) => typeof s === 'string')))
  );
}

function inquiries(): Inquiry[] {
  const saved = read('inquiries');
  return Array.isArray(saved)
    ? saved.filter(
        (v): v is Inquiry =>
          validDraft(v) &&
          ['email', 'request', 'created', 'assignee', 'stage', 'memo'].every(
            (k) => typeof (v as unknown as Record<string, unknown>)[k] === 'string',
          ),
      )
    : [];
}

export function setConsultPlan(plan: ConsultPlan) {
  if (!demo()) return;
  const b = getDraft();
  write('selection', {
    id: crypto.randomUUID(),
    plan,
    company: b.companyName || '',
    visit: (b.visitDays ?? [b]).map((w) => w.date + ' ' + w.availStart + '–' + w.availEnd).join(' / '),
    purpose: [
      b.productName,
      b.counterpart && COUNTERPART_LABELS[b.counterpart],
      b.salesMarket,
      b.primaryNote,
      b.companyContext,
      ...(b.additionalObjectives ?? []).map((g) =>
        [g.productName, COUNTERPART_LABELS[g.counterpart], g.salesMarket, g.note].filter(Boolean).join(' · '),
      ),
    ]
      .filter(Boolean)
      .join(' · '),
  });
}

const link = (path: string, label: string, primary = false) =>
  h(
    'a',
    {
      href: appHref(path),
      'data-link': true,
      class: 'btn ' + (primary ? 'btn-primary' : 'btn-secondary'),
    },
    label,
  );

function frame(title: string, lead: string, ...children: HTMLElement[]) {
  return {
    title: title + ' · BLT & Partners',
    node: h(
      'section',
      { class: 'page band-paper ops-page' },
      h(
        'div',
        { class: 'wrap' },
        h('h1', { class: 'page-title' }, title),
        h('p', { class: 'lead-sm ops-lead' }, lead),
        children,
      ),
    ),
  };
}

function planSummary(draft: ConsultDraft) {
  const { plan } = draft;
  return h(
    'section',
    { class: 'ops-box ops-plan' },
    h('h2', null, '신청 방문안'),
    h('h3', null, plan.title),
    h(
      'dl',
      { class: 'ops-facts' },
      h('dt', null, '방문 일정'),
      h('dd', null, draft.visit || '미지정'),
      draft.purpose ? [h('dt', null, '방문 목적'), h('dd', null, draft.purpose)] : null,
      h('dt', null, '구매 항목'),
      h('dd', null, plan.purchase),
      h('dt', null, '입장비'),
      h('dd', null, plan.cost),
    ),
    plan.stops.length
      ? h(
          'ul',
          { class: 'ops-stops' },
          plan.stops.map((s) => h('li', null, s)),
        )
      : null,
    plan.notes?.length
      ? h(
          'details',
          null,
          h('summary', null, '현장 확인 사항'),
          h(
            'ul',
            null,
            plan.notes.map((s) => h('li', null, s)),
          ),
        )
      : null,
  );
}

export const consultView: View = (ctx) => {
  if (!demo())
    return frame(
      '상담 안내',
      '상담 접수는 로컬 미리보기에서 체험할 수 있습니다.',
      link('/plan', '최종 방문안'),
    );
  const chosen = read('selection');
  if (!validDraft(chosen))
    return frame(
      '방문 상담',
      '패스별 방문안을 비교하고 상담할 방문안을 선택하십시오.',
      link('/compare', '방문안 비교', true),
    );
  if (inquiries().some((i) => i.id === chosen.id)) {
    return frame(
      '예시 접수를 마쳤습니다.',
      '신청 당시 방문안과 요청 사항을 이 탭에 저장했습니다. BLT에 전송된 내용은 없습니다.',
      h(
        'div',
        { class: 'ops-actions' },
        link('/operator', '운영자 접수함 보기', true),
        link('/plan', '방문안으로 돌아가기'),
      ),
    );
  }

  const company = h('input', {
    id: 'consult-company',
    required: true,
    maxLength: 80,
    value: chosen.company || '예시 고객사',
    autocomplete: 'off',
  });
  const email = h('input', {
    id: 'consult-email',
    value: approvedProfile()?.email ?? 'contact@example.com',
    readOnly: true,
    type: 'email',
  });
  const request = h('textarea', {
    id: 'consult-request',
    required: true,
    maxLength: 650,
    rows: 4,
    placeholder: '예: 방문할 기업에 제품 검증 절차를 문의하고 싶습니다.',
  });
  const form = h(
    'form',
    {
      class: 'ops-box ops-form',
      onsubmit: (e: SubmitEvent) => {
        e.preventDefault();
        if (!company.value.trim() || !request.value.trim()) {
          const empty = !company.value.trim() ? company : request;
          empty.setCustomValidity('내용을 입력하십시오.');
          empty.reportValidity();
          empty.addEventListener('input', () => empty.setCustomValidity(''), { once: true });
          return;
        }
        const saved = inquiries();
        if (!saved.some((i) => i.id === chosen.id))
          write('inquiries', [
            {
              ...chosen,
              company: company.value.trim(),
              email: email.value,
              request: request.value.trim(),
              created: new Date().toISOString(),
              assignee: '',
              stage: stages[0],
              memo: '',
            },
            ...saved,
          ]);
        ctx.rerender({ focusMain: true });
      },
    },
    h('h2', null, '상담 요청'),
    h('label', { for: 'consult-company' }, '기업명'),
    company,
    h('label', { for: 'consult-email' }, '예시 회신 이메일'),
    email,
    h('label', { for: 'consult-request' }, '요청 사항'),
    request,
    h('button', { class: 'btn btn-primary', type: 'submit' }, '예시 상담 접수'),
  );
  return frame(
    '방문 상담',
    '체험용 상담입니다. 요청은 현재 탭에만 저장되며 BNP에 전송되지 않습니다.',
    h('div', { class: 'ops-grid' }, planSummary(chosen), form),
    h('div', { class: 'ops-actions' }, link('/plan', '방문안으로 돌아가기')),
  );
};

function localTime(iso: string) {
  const time = new Date(iso);
  return Number.isNaN(time.valueOf())
    ? '접수일 미상'
    : time.toLocaleString('ko-KR', {
        timeZone: 'Asia/Seoul',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
}

interface AccessRequest {
  company: string;
  email: string;
  purpose: string;
  status: 'pending' | 'approved' | 'revise' | 'hold' | 'withdrawn';
  profile?: Profile;
  reason?: string;
  revision?: number;
  history?: string[];
}
const accessKey = 'ces2027-access';
export function isSharedPreview() {
  return window.location.origin === 'https://bnp-ces-2027-visit-preview.smhan225.chatgpt.site';
}
export function demo() {
  return isLocalDemo() || isSharedPreview();
}
function accessRequest() {
  const a = read(accessKey) as AccessRequest | null;
  return a &&
    typeof a.company === 'string' &&
    typeof a.email === 'string' &&
    typeof a.purpose === 'string' &&
    ['pending', 'approved', 'revise', 'hold', 'withdrawn'].includes(a.status)
    ? a
    : null;
}
export function approvedProfile() {
  const r = accessRequest();
  return getActiveSlot() === 'own' && r?.status === 'approved' && r.profile?.businesses?.length
    ? r.profile
    : null;
}
export function withApprovedRequest(view: View): View {
  return (ctx) => {
    if (getActiveSlot() !== 'own' || (demo() && accessRequest()?.status === 'approved')) return view(ctx);
    window.history.replaceState({}, '', appHref('/apply'));
    return applicationView(ctx);
  };
}
function applicationScreen(step: number, title: string, description: string, ...content: HTMLElement[]) {
  const progress = ['기업 및 신청자', '기업 특성', '신청 내용 확인', 'BNP 검토', '방문 계획 작성'];
  return {
    title: title + ' · BLT & Partners',
    node: h(
      'section',
      { class: 'application-page' },
      h(
        'div',
        { class: 'wrap application-wrap split-page' },
        h(
          'div',
          { class: 'section-heading' },
          h('p', { class: 'section-label' }, 'CES 2027'),
          h('h1', null, title),
          h('p', { class: 'application-lead' }, description),
          h(
            'ol',
            { class: 'application-progress', 'aria-label': '이용 신청 진행 단계' },
            progress.map((name, i) =>
              h(
                'li',
                { 'aria-current': i === step ? 'step' : null, class: i < step ? 'completed' : '' },
                h('span', null, '0' + (i + 1)),
                name,
              ),
            ),
          ),
        ),
        h('div', { class: 'application-body' }, content),
      ),
    ),
  };
}
function receipt(a: AccessRequest) {
  return a.profile ? facts(a.profile) : h('p', null, [a.company, a.email, a.purpose].join(' · '));
}
const statusNames = {
  pending: '검토 중',
  approved: '승인',
  revise: '보완 요청',
  hold: '이용 보류',
  withdrawn: '신청 철회',
};
function change(a: AccessRequest, status: AccessRequest['status'], reason = '', actor = '고객') {
  const history = [
    ...(a.history ?? []),
    localTime(new Date().toISOString()) +
      ' · ' +
      actor +
      ' · ' +
      statusNames[status] +
      (reason ? ' · ' + reason : ''),
  ];
  write(accessKey, { ...a, status, reason, history });
}
export const applicationView: View = (ctx) => {
  if (!demo())
    return frame(
      '방문 계획 신청',
      '현재 기업 신청은 운영 준비 중입니다.',
      link('/example', '방문안 예시 보기'),
    );
  const a = accessRequest();
  const reload = () => ctx.rerender({ focusMain: true });
  function page(view: string, focus = '') {
    write('applicationPage', view);
    write('applicationFocus', focus);
    reload();
  }
  const state = read('applicationPage');
  const edit = (id = '') => page(id && !id.startsWith('apply-') ? 'business' : 'edit', id);
  const cancel = () => page('status');
  const p =
    draftProfile() ?? a?.profile ?? blank(a?.company ?? getDraft('own').companyName, a?.email, a?.purpose);
  if (state === 'review' && draftProfile())
    return applicationScreen(
      2,
      '신청 내용 확인',
      '입력한 내용은 이 탭에서만 사용하며 BNP에 전송되지 않습니다.',
      facts(p, edit),
      h(
        'div',
        { class: 'apply-actions' },
        button(
          '이용 신청 제출',
          () => {
            if (read('applicationPage') !== 'review') return;
            if (a?.status === 'approved') {
              saveProfile('submitted.own', false);
              saveProfile('ces2027.answers.submitted', null);
              saveProfile('ces2027.answers', null);
            }
            saveDraft({ ...getDraft('own'), companyName: p.company }, 'own');
            setActiveSlot('own');
            change(
              {
                company: p.company,
                email: p.email,
                purpose: '',
                profile: p,
                status: 'pending',
                revision: (a?.revision ?? 0) + 1,
                history: a?.history,
              },
              'pending',
            );
            page('status');
          },
          true,
        ),
        button('다시 작성', () => edit()),
      ),
    );
  if (!a || state === 'edit' || state === 'business') {
    const companyStep = state === 'business' && !!(p.person && p.company && p.email && p.job);
    const focus = read('applicationFocus');
    write('applicationFocus', '');
    return applicationScreen(
      companyStep ? 1 : 0,
      '방문 계획 신청',
      a?.status === 'approved'
        ? '제출하면 승인을 다시 거칩니다. 저장한 방문안은 유지됩니다.'
        : '예시 정보로 신청 과정을 체험할 수 있습니다. 입력 내용은 BNP에 전송되지 않습니다.',
      ...(a?.reason ? [note(a.reason)] : []),
      profileForm(
        p,
        companyStep,
        (company) => page(company ? 'business' : 'edit'),
        () => page('review'),
        typeof focus === 'string' ? focus : '',
      ),
      ...(a ? [button('신청 내역으로 돌아가기', cancel)] : []),
    );
  }
  const actions = h('div', { class: 'apply-actions' });
  if (a.status === 'approved') {
    actions.append(
      button(
        '방문 조건 입력',
        () => {
          setActiveSlot('own');
          setStep(2);
          ctx.navigate('/brief');
        },
        true,
      ),
    );
    actions.append(
      button('기업 정보 수정', () => {
        saveProfile(profileKey, a.profile ?? p);
        edit();
      }),
    );
    if (isSubmitted('own'))
      actions.append(
        button('방문안 다시 보기', () => {
          setActiveSlot('own');
          ctx.navigate(a.profile ? '/recommend' : '/compare');
        }),
      );
  } else {
    if (a.status === 'pending')
      actions.append(
        button(
          '승인 후 화면 체험',
          () => {
            change(a, 'approved', '', '승인 체험');
            reload();
          },
          true,
        ),
      );
    actions.append(
      button(
        a.status === 'revise' ? '보완하기' : a.status === 'withdrawn' ? '다시 신청' : '신청 수정',
        () => {
          saveProfile(profileKey, a.profile ?? p);
          edit();
        },
        a.status !== 'pending',
      ),
    );
    if (a.status === 'pending')
      actions.append(
        button('신청 철회', () => {
          change(a, 'withdrawn');
          reload();
        }),
      );
  }
  const headings = {
    pending: '신청 내용을 검토 중입니다.',
    approved: '방문 계획을 작성할 수 있습니다.',
    revise: '신청 내용 보완이 필요합니다.',
    hold: '이용이 보류되었습니다.',
    withdrawn: '신청을 철회했습니다.',
  };
  return applicationScreen(
    a.status === 'approved' ? 4 : 3,
    headings[a.status],
    a.reason || '체험용 신청 내역입니다. 실제 접수와 메일 발송은 진행되지 않습니다.',
    actions,
    h('details', { class: 'ux-expand' }, h('summary', null, '신청 내역'), receipt(a)),
    h(
      'div',
      { class: 'application-demo' },
      link('/vehicles', '공개 방문안 예시'),
      link('/operator', '운영자 승인 미리보기'),
    ),
  );
};
function reviewPanel(ctx: ViewContext, a: AccessRequest) {
  const internal = read('review-notes') as { owner: string; note: string } | null;
  const owner = h('input', { id: 'assignee', value: internal?.owner ?? '', maxLength: 60 });
  const memo = h('textarea', { id: 'note', rows: 2, maxLength: 600 }, internal?.note ?? '');
  const reason = h('input', {
    id: 'reason',
    maxLength: 180,
    value: a.reason ?? '',
    placeholder: '예) 대표 품목을 확인해 주십시오.',
  });
  const feedback = h('p', { role: 'status' });
  function keep() {
    write('review-notes', { owner: owner.value, note: memo.value });
    feedback.textContent = '담당자와 메모를 저장했습니다.';
  }
  function act(s: AccessRequest['status']) {
    if (s !== 'approved' && !reason.value.trim()) {
      feedback.textContent = '고객에게 전달할 항목과 사유를 입력하십시오.';
      reason.focus();
      return;
    }
    if (JSON.stringify(a) !== JSON.stringify(accessRequest())) {
      feedback.textContent = '신청 상태가 변경되었습니다. 새로고침 후 다시 확인하십시오.';
      return;
    }
    keep();
    change(a, s, s === 'approved' ? '' : reason.value.trim(), owner.value.trim() || 'BNP');
    write('applicationPage', 'status');
    ctx.rerender({ focusMain: true });
  }
  return h(
    'section',
    { class: 'ops-box access-review' },
    h(
      'header',
      { class: 'ops-review-title' },
      h('h2', null, a.company),
      h('span', null, statusNames[a.status]),
    ),
    h(
      'div',
      { class: 'ux-pair' },
      h(
        'div',
        null,
        h('h3', null, '신청 정보'),
        receipt(a),
        h(
          'details',
          null,
          h('summary', null, '처리 이력 · 제출 ' + (a.revision ?? 1) + '회'),
          a.history?.map((row) => note(row)),
        ),
      ),
      h(
        'div',
        { class: 'ux-form' },
        h('h3', null, '신청 검토'),
        h('label', { class: 'ux-field' }, '신청 담당자', owner),
        h('label', { class: 'ux-field' }, '기업 검토 메모 · 내부용', memo),
        button('검토 메모 저장', keep),
        feedback,
        a.status === 'approved'
          ? link('/apply', '승인된 고객 화면 열기', true)
          : a.status === 'withdrawn'
            ? null
            : [
                h('label', { class: 'ux-field' }, '고객 안내', reason),
                h(
                  'div',
                  { class: 'apply-actions' },
                  button('이용 승인', () => act('approved'), true),
                  button('보완 요청', () => act('revise')),
                  button('이용 보류', () => act('hold')),
                ),
                link('/apply', '신청 내역 확인'),
              ],
      ),
    ),
  );
}
export const operatorView: View = (ctx) => {
  if (!demo())
    return frame('운영 안내', '운영자 시연은 로컬 미리보기에서 이용할 수 있습니다.', link('/', '처음 화면'));
  const section = h('div', { class: 'ops-content' });
  const request = accessRequest();
  const review = request ? reviewPanel(ctx, request) : null;
  const reviewButton = h(
    'button',
    { type: 'button', onclick: () => showSection('application') },
    '이용 신청',
  );
  const inboxButton = h('button', { type: 'button', onclick: () => showSection('inbox') }, '상담 접수함');
  const dataButton = h('button', { type: 'button', onclick: () => showSection('data') }, '행사 자료 검토');
  function showSection(tab: 'application' | 'inbox' | 'data') {
    reviewButton.setAttribute('aria-pressed', String(tab === 'application'));
    inboxButton.setAttribute('aria-pressed', String(tab === 'inbox'));
    dataButton.setAttribute('aria-pressed', String(tab === 'data'));
    if (tab === 'application') {
      section.replaceChildren(
        review ??
          h(
            'div',
            { class: 'ops-empty' },
            h('h2', null, '검토할 이용 신청이 없습니다.'),
            link('/apply', '신청 화면 열기'),
          ),
      );
    } else if (tab === 'data') {
      const ids = read('marked-sources');
      const marked = new Set<string>(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []);
      section.replaceChildren(sourceReview(marked, (updated) => write('marked-sources', updated)));
    } else showInbox();
  }
  function showInbox(selected?: string, focus = false) {
    const entries = inquiries();
    const selectedEntry = entries.find((i) => i.id === selected) ?? entries[0];
    if (!selectedEntry) {
      section.replaceChildren(
        h(
          'section',
          { class: 'ops-empty ops-box' },
          h('h2', null, '접수된 상담이 없습니다.'),
          link('/compare', '방문안 비교로 이동'),
        ),
      );
      return;
    }
    const heading = h('h2', { tabindex: '-1' }, selectedEntry.company);
    const stage = h(
      'select',
      { id: 'ops-stage' },
      stages.map((s) => h('option', { value: s, selected: s === selectedEntry.stage }, s)),
    );
    const assignee = h('input', {
      id: 'ops-owner',
      maxLength: 60,
      value: selectedEntry.assignee,
      placeholder: '담당자 이름',
    });
    const memo = h('textarea', { id: 'ops-memo', rows: 3, maxLength: 1200 }, selectedEntry.memo);
    const message = h('p', { role: 'status', class: 'small' });
    const list = h(
      'section',
      { class: 'ops-box ops-list' },
      h('h2', null, '접수 목록 · ' + entries.length),
      entries.map((i) =>
        h(
          'button',
          {
            type: 'button',
            'aria-pressed': String(i.id === selectedEntry.id),
            onclick: () => showInbox(i.id, true),
          },
          h('strong', null, i.company),
          h('span', null, i.stage + ' · ' + (i.assignee || '미배정')),
          h('small', null, localTime(i.created)),
        ),
      ),
    );
    const detail = h(
      'section',
      { class: 'ops-detail' },
      h(
        'div',
        { class: 'ops-box' },
        heading,
        h('p', { class: 'small' }, localTime(selectedEntry.created) + ' 접수 · 한국 시각'),
        h(
          'dl',
          { class: 'ops-facts' },
          h('dt', null, '예시 연락처'),
          h('dd', null, selectedEntry.email),
          h('dt', null, '고객 요청'),
          h('dd', { class: 'ops-verbatim' }, selectedEntry.request),
        ),
      ),
      planSummary(selectedEntry),
      h(
        'form',
        {
          class: 'ops-box ops-form',
          onsubmit: (e: SubmitEvent) => {
            e.preventDefault();
            write(
              'inquiries',
              inquiries().map((i) =>
                i.id === selectedEntry.id
                  ? { ...i, stage: stage.value, assignee: assignee.value.trim(), memo: memo.value.trim() }
                  : i,
              ),
            );
            const row = list.querySelector('button[aria-pressed="true"] span');
            if (row) row.textContent = stage.value + ' · ' + (assignee.value.trim() || '미배정');
            message.textContent = '처리 내용을 저장했습니다.';
          },
        },
        h('h2', null, '처리 기록'),
        h('label', { for: 'ops-owner' }, '담당자'),
        assignee,
        h('label', { for: 'ops-stage' }, '진행 상태'),
        stage,
        h('label', { for: 'ops-memo' }, '내부 메모'),
        memo,
        h('button', { class: 'btn btn-primary', type: 'submit' }, '처리 내용 저장'),
        message,
      ),
    );
    section.replaceChildren(h('div', { class: 'ops-inbox' }, list, detail));
    if (focus) heading.focus();
  }
  showSection(
    request && request.status !== 'approved' ? 'application' : inquiries().length ? 'inbox' : 'application',
  );
  return frame(
    '방문 계획 관리',
    '현재 탭에서 작성한 체험용 신청과 상담 기록만 표시합니다.',
    h('nav', { class: 'ops-tabs', 'aria-label': '운영 업무' }, reviewButton, inboxButton, dataButton),
    section,
  );
};

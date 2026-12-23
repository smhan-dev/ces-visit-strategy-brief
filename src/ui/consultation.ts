import { widgetProfile } from '../imweb/profile.js';
import { imweb, appHref, BASE_PATH } from '../base.js';
import { COUNTERPART_LABELS } from '../data/labels.js';
import { facts, profileForm, blank, draftProfile, profileKey, type Profile } from './applicant.js';
import { button, note } from './input.js';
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
import { serverMode, getApprovedProfile } from '../api/client.js';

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

export const stages = ['신규 접수', '검토 중', '회신 대기', '상담 완료'] as const;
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
export function read(key: string): unknown {
  try {
    const name = storageKey(key);
    const raw = usingMemory ? memory.get(name) : window.sessionStorage.getItem(name);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function write(key: string, value: unknown) {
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

export function inquiries(): Inquiry[] {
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

export const link = (path: string, label: string, primary = false) =>
  h(
    'a',
    {
      href: appHref(path),
      'data-link': true,
      class: 'btn ' + (primary ? 'btn-primary' : 'btn-secondary'),
    },
    label,
  );

export function frame(title: string, lead: string, ...children: HTMLElement[]) {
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

export function planSummary(draft: ConsultDraft) {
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
      '현재 온라인 상담 신청을 받을 수 없습니다.',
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

export function localTime(iso: string) {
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

export interface AccessRequest {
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
// Only the local browser tests opt into simulated applications and consultations.
export function demo() {
  return !serverMode && isLocalDemo() && Reflect.get(window, '__CES_TEST_FORMS__') === true;
}
export function accessRequest() {
  const a = read(accessKey) as AccessRequest | null;
  return a &&
    typeof a.company === 'string' &&
    typeof a.email === 'string' &&
    typeof a.purpose === 'string' &&
    ['pending', 'approved', 'revise', 'hold', 'withdrawn'].includes(a.status)
    ? a
    : null;
}
export function plannerProfile(): Profile | null {
  if (imweb) return widgetProfile();
  if (getActiveSlot() !== 'visit-example') return approvedProfile();
  return {
    ...blank('한빛로보틱스 (가상)'),
    job: '사업개발',
    businesses: [{
      id: 'visit-example', sector: 'S03', item: 'P041', roles: ['R01'],
      description: '물류센터에서 사용하는 운반 로봇을 개발합니다.',
      otherItems: [], related: [], production: '',
    }],
  };
}

export function approvedProfile() {
  if (serverMode) return getActiveSlot()==='own' ? getApprovedProfile() : null;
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
export function applicationScreen(step: number, title: string, description: string, ...content: HTMLElement[]) {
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
export function receipt(a: AccessRequest) {
  return a.profile ? facts(a.profile) : h('p', null, [a.company, a.email, a.purpose].join(' · '));
}
export const statusNames = {
  pending: '검토 중',
  approved: '승인',
  revise: '보완 요청',
  hold: '이용 보류',
  withdrawn: '신청 철회',
};
export function change(a: AccessRequest, status: AccessRequest['status'], reason = '', actor = '고객') {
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
  setActiveSlot('own');
  if (!demo())
    return frame(
      '방문 계획 신청',
      '현재 온라인 신청을 받을 수 없습니다. 방문안 예시에서 일정과 패스별 입장비를 확인할 수 있습니다.',
      link('/visit-example', '방문안 예시 보기'),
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
        a.profile ? '방문 목적 입력' : '방문 조건 입력',
        () => {
          setActiveSlot('own');
          setStep(a.profile ? 1 : 2);
          ctx.navigate(a.profile ? '/purpose' : '/brief');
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
      link('/visit-example', '공개 방문안 예시'),
      link('/operator', '운영자 승인 미리보기'),
    ),
  );
};

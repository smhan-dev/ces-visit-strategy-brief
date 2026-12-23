import type { Account, Application, Submission } from '../api/contracts.js';
import { fieldNames, statusNames } from '../api/contracts.js';
import { api, errorText, RequestError } from '../api/client.js';
import { read, write, setActiveSlot, setStep, scopeDraft, isSubmitted } from '../store.js';
import type { View } from '../router.js';
import { applicationScreen, localTime } from './consultation.js';
import { blank, facts, profileForm, type Profile } from './applicant.js';
import { button, note } from './input.js';
import { h } from './dom.js';
import { failure, privacyNotice, signOut } from './session.js';

type Step = 'person' | 'business' | 'review';
interface Draft {
  profile: Profile;
  step: Step;
  key: string;
  revision: number;
}

export function customerPortal(account: Account): View {
  return (ctx) => {
    const app = account.application;
    setActiveSlot('own');
    scopeDraft(app?.id ?? account.id, app?.version ?? 0);
    const key = 'applicationDraft';
    const previous = read<Draft>(key);
    const revision = app?.revision ?? 0;
    const restoring =
      previous?.revision === revision &&
      previous.profile?.email === account.email &&
      ['person', 'business', 'review'].includes(previous.step) &&
      Array.isArray(previous.profile.businesses) &&
      previous.profile.businesses.length > 0 &&
      previous.profile.businesses.every(
        (b) => b && Array.isArray(b.roles) && Array.isArray(b.related) && Array.isArray(b.otherItems),
      );
    const draft: Draft = restoring
      ? previous
      : {
          profile: app ? structuredClone(app.profile) : blank('', account.email),
          revision,
          step: 'person',
          key: crypto.randomUUID(),
        };
    draft.profile.email = account.email;
    const edits = app?.status !== 'rejected';
    const host = h('div');
    const feedback = h('div', { role: 'status', class: 'portal-feedback' });
    const refresh = () => ctx.rerender({ focusMain: true });
    let busy = false;
    const consent = h('input', { type: 'checkbox', id: 'privacy-consent' });
    function show(...content: Parameters<typeof applicationScreen>) {
      host.replaceChildren(applicationScreen(...content).node);
      host.querySelector('h1')?.setAttribute('tabindex', '-1');
      host.querySelector('h1')?.focus();
    }
    async function send(withdraw = false) {
      if (busy) return;
      if (!withdraw && !consent.checked) {
        feedback.textContent = '신청하려면 개인정보 수집·이용 안내에 동의하십시오.';
        consent.focus();
        return;
      }
      busy = true;
      const buttons = host.querySelectorAll('button');
      buttons.forEach((b) => (b.disabled = true));
      const expectedRevision = app?.revision ?? 0;
      const path = app ? '/applications/' + app.id + (withdraw ? '/withdraw' : '/versions') : '/applications';
      const body: Submission = { consent: consent.checked, profile: draft.profile, editionId: 'ces-2027', expectedRevision };
      try {
        await api<Application>(path, withdraw ? { expectedRevision } : body, draft.key);
        if (host.isConnected) {
          write(key, null);
          refresh();
        }
      } catch (error) {
        buttons.forEach((b) => (b.disabled = false));
        busy = false;
        if (error instanceof RequestError && error.status === 422) feedback.textContent = error.message;
        else failure(ctx, feedback, errorText(error));
      }
    }
    function status() {
      if (!app) return;
      const actions = h('div', { class: 'apply-actions' });
      const latestSubmission = app.history.find((event) => event.version === app.version);
      const firstField = app.fields[0];
      const personal = ['company', 'person', 'job', 'phone', 'position', 'englishName'];
      const focusFields: Partial<Record<keyof typeof fieldNames, string>> = {
        company: 'apply-company', person: 'apply-person', job: 'apply-job', phone: 'apply-phone',
        position: 'apply-position', englishName: 'apply-english-name', businesses: 'description-0',
        customerGroups: 'customer-groups',
      };
      if (app.status === 'approved') {
        actions.append(
          button(
            '방문 목적 입력',
            () => {
              setStep(1);
              ctx.navigate('/purpose');
            },
            true,
          ),
        );
        if (!isSubmitted() && account.hasSavedPlans) actions.append(button('저장한 방문안 보기', () => ctx.navigate('/plan')));
        if (isSubmitted()) actions.append(button('방문안 다시 보기', () => ctx.navigate('/recommend')));
      }
      if (edits)
        actions.append(
          button(
            app.status === 'revise'
              ? '보완하기'
              : app.status === 'withdrawn'
                ? '다시 신청'
                : '신청 정보 수정',
            () => edit(
              firstField && !personal.includes(firstField) ? 'business' : 'person',
              firstField ? focusFields[firstField] ?? firstField : '',
            ),
            app.status === 'revise',
          ),
        );
      if (['pending', 'revise', 'hold'].includes(app.status))
        actions.append(
          button('신청 철회', () => {
            if (confirm(app.history.some(e => e.status === 'approved')
              ? '수정 신청을 철회해도 이전 승인 상태로 돌아가지 않습니다. 새 방문안 작성과 상담 신청에는 다시 승인이 필요합니다. 철회하시겠습니까?'
              : '현재 신청을 철회하시겠습니까?')) void send(true);
          }),
        );
      const help = {
        pending: '신청서가 접수되었습니다. BNP 담당자가 검토한 뒤 신청하신 이메일로 결과를 안내합니다.',
        revise: '아래 보완 요청을 확인하고 신청서를 수정해 다시 제출하십시오. 담당자가 보완한 내용을 검토합니다.',
        approved: '승인된 기업 정보를 바탕으로 방문 목적과 일정을 입력하면 맞춤 방문안을 확인할 수 있습니다.',
        withdrawn: '신청을 철회했습니다.',
        rejected: '검토 결과 이번 신청이 거절되었습니다.',
        hold: '담당자가 추가로 확인하고 있습니다. 검토가 끝나면 이메일로 결과를 안내합니다.',
      };
      show(
        app.status === 'approved' ? 4 : 3,
        statusNames[app.status],
        help[app.status],
        h(
          'section',
          { class: 'portal-status' },
          h('h2', null, app.profile.company),
          note(app.profile.person + ' · ' + account.email),
          note(app.version + '차 제출 · ' + localTime(latestSubmission?.createdAt ?? app.createdAt)),
          app.status === 'pending'
            ? note('나중에 같은 업무 이메일로 로그인하거나 신청 상태를 새로고침해 결과를 확인할 수 있습니다.')
            : null,
          app.fields.length
            ? h('strong', null, '보완 항목 · ' + app.fields.map((f) => fieldNames[f]).join(', '))
            : null,
          app.customerMessage ? h('p', { class: 'ops-verbatim' }, app.customerMessage) : null,
          actions,
          feedback,
        ),
        h('details', { class: 'ux-expand' }, h('summary', null, '제출한 신청서'), facts(app.profile)),
        h(
          'details',
          { class: 'ux-expand' },
          h('summary', null, '처리 이력'),
          app.history.map((e) =>
            h('p', null, localTime(e.createdAt), ' · ', statusNames[e.status], ' ', e.customerMessage),
          ),
        ),
        h('div', { class: 'account-actions' },
          app.history.some((entry) => entry.status === 'approved')
            ? button('방문안 및 상담 내역', () => ctx.navigate('/consult')) : null,
          button('신청 상태 새로고침', refresh),
        ),
        signOut('customer'),
      );
    }
    function edit(step: Step, focus = '', restore = false) {
      draft.step = step;
      if (!restore) draft.key = crypto.randomUUID();
      write(key, draft);
      feedback.replaceChildren();
      const cancel = button('신청 내역으로 돌아가기', () => {
        write(key, null);
        refresh();
      });
      if (step === 'review') {
        consent.checked = false;
        show(
          2,
          '신청 내용 확인',
          '제출할 기업 정보와 인증된 이메일을 확인하십시오.',
          facts(draft.profile, (id) => edit(id.startsWith('apply-') ? 'person' : 'business', id)),
          h('div', { class: 'portal-policy' },
            note('BLT & Partners는 제출한 기업·신청자 정보를 이용 심사와 결과 안내, 승인 후 방문 계획 작성에 사용합니다.'),
            app?.status === 'approved'
              ? note('수정본을 제출하면 재승인이 완료될 때까지 새 방문안 작성이 중단됩니다.')
              : null,
            note('수집 항목 · 기업명, 성명, 업무 이메일, 부서·직책, 담당 업무, 사업 정보와 직접 입력한 선택 항목'),
            note('보유·이용 기간 · ' + account.consent.retention),
            note('동의를 거부할 수 있으며, 거부 시 맞춤 방문 계획을 신청할 수 없습니다.'),
            privacyNotice(),
            h('label', {class:'record-consent'}, consent, '[필수] 개인정보 수집·이용에 동의합니다.'),
          ),
          h(
            'div',
            { class: 'apply-actions' },
            button(app ? '수정 내용 제출' : '이용 신청 제출', () => void send(), true),
            button('다시 작성', () => edit('person')),
          ),
          feedback,
          ...(app ? [cancel] : []),
          signOut('customer'),
        );
        return;
      }
      const businessStep = step === 'business';
      show(
        businessStep ? 1 : 0,
        '방문 계획 신청',
        app?.status === 'approved'
          ? '수정한 신청서를 제출하면 다시 승인을 받습니다.'
          : '제출한 기업 정보는 BNP의 이용 신청 검토와 참관 계획 작성에 사용됩니다.',
        ...(app?.status === 'revise'
          ? [h('aside', { class: 'review-reminder' },
              h('strong', null, '보완 항목 · ' + app.fields.map((field) => fieldNames[field]).join(', ')),
              h('p', { class: 'ops-verbatim' }, app.customerMessage),
            )] : []),
        profileForm(
          draft.profile,
          businessStep,
          (company) => edit(company ? 'business' : 'person'),
          () => edit('review'),
          focus,
          () => write(key, draft),
        ),
        ...(app ? [cancel] : []),
        signOut('customer'),
      );
    }
    if (app && (!edits || !restoring)) status();
    else edit(draft.step, '', restoring);
    return { title: '방문 계획 신청 및 조회', node: host };
  };
}

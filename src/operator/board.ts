import type { View } from '../router.js';
import { appHref } from '../base.js';
import { api, errorText, RequestError } from '../api/client.js';
import {
  statusNames,
  fieldNames,
  type Field,
  type Profile,
  type ReviewFile,
  type Review,
  type ApplicationRow,
} from '../api/contracts.js';
import { facts, items as products, roles, sectors } from '../ui/applicant.js';
import { button, note } from '../ui/input.js';
import { h } from '../ui/dom.js';
import { localTime } from '../ui/consultation.js';
import { failure, signOut } from '../ui/session.js';
import { sourceLink } from '../ui/links.js';
import { clearDraft, readDraft, writeDraft } from './drafts.js';

const deliveries = {
  pending: '발송 대기',
  sent: '발송 접수 완료',
  failed: '발송 실패',
  superseded: '이전 안내 취소',
};
const actions: Review['decision'][] = ['approved', 'revise', 'hold', 'rejected'];
const filters = {
  pending: '검토 대기',
  hold: '추가 검토',
  revise: '보완 요청',
  approved: '승인',
  failed: '메일 실패',
};
const statusLabel = (row: Pick<ApplicationRow, 'status' | 'version'>) =>
  row.status === 'pending' ? (row.version === 1 ? '신규 신청' : '재제출') : statusNames[row.status];
const matchesStatus = (row: ApplicationRow, value: string) =>
  !value || (value === 'failed' ? row.delivery === 'failed' : row.status === value);

function companyProfile(profile: Profile) {
  const row = (label: string, value?: string | HTMLElement) =>
    value ? [h('dt', null, label), h('dd', null, value)] : [];
  const website = profile.website;
  return h(
    'div',
    { class: 'review-profile' },
    h('h3', null, '사업 정보'),
    profile.businesses.map((business, index) =>
      h('div', { class: 'review-business' },
        h('strong', null, index ? '추가 사업 ' + index : '주력 사업'),
        business.description ? h('p', { class: 'ops-verbatim' }, business.description) : null,
        note([business.sector, ...business.related].map((id) => sectors[id]).join(' · ')),
        note([business.item, ...business.otherItems].map((id) => products[id]).join(' · ')),
        note([...business.roles.map((id) => roles[id]), business.production].filter(Boolean).join(' · ')),
      ),
    ),
    h('dl', { class: 'application-receipt profile-facts' },
      row('사업화 단계', profile.stage),
      row('주요 고객군', profile.customerGroups?.join(' · ')),
      row('핵심 기술과 경쟁력', profile.technology),
      row('주요 사업 지역', profile.regions),
      row('해외 진출 현황', profile.overseas),
      row('홈페이지·소개서', website.startsWith('https://') ? sourceLink(website, website) : website),
      row('추가 설명', profile.memo),
    ),
    h('h3', null, '신청자 정보'),
    h('dl', { class: 'application-receipt profile-facts' },
      row('신청자', profile.person),
      row('부서·직책', profile.position),
      row('담당 업무', profile.job),
      row('업무 이메일', profile.email),
      row('연락처', profile.phone),
    ),
  );
}

type Inbox = { email: string; items: ApplicationRow[]; newConsultations?: number };
interface ReviewDraft {
  revision: number;
  decision: string;
  fields: string[];
  message: string;
}
const reviewable = (row: Pick<ApplicationRow, 'status'>) => row.status === 'pending' || row.status === 'hold';

export function board(inbox: Inbox): View {
  return (ctx) => {
    let items = inbox.items;
    const list = h('div', { class: 'queue-list', 'aria-label': '신청 목록' });
    const panel = h('section', { class: 'queue-detail', 'aria-label': '신청 상세' });
    const container = h('div', { class: 'queue-layout' }, list, panel);
    const search = h('input', { type: 'search', placeholder: '기업명, 신청자 또는 이메일', oninput: () => filter() });
    const select = h(
      'select',
      { onchange: () => filter() },
      h('option', { value: '' }, '전체 상태'),
      Object.entries(statusNames).map(([k, v]) => h('option', { value: k }, k === 'pending' ? '검토 대기' : v)),
      h('option', { value: 'failed' }, '메일 발송 실패'),
    );
    const counts = h('div', { class: 'queue-counts' });
    const warning = h('div', { role: 'status', class: 'board-result' });
    const refreshed = h('span');
    const consultationLink = h('a', {
      href: appHref('/operator/consultations'), 'data-link': true, class: 'new-consultations',
    });
    function updateConsultations(count = 0) {
      consultationLink.hidden = !count;
      consultationLink.textContent = '새 상담 ' + count + '건 확인';
    }
    let selected = '';
    let busy = false;
    let generation = 0;
    let refreshVersion = 0;
    const waiting = () => items.filter((row) => row.status === 'pending' && row.id !== selected);
    const matches = () => {
      const text = search.value.trim().toLowerCase();
      return items.filter((i) =>
        matchesStatus(i, select.value) && [i.company, i.person, i.email].some((value) => value.toLowerCase().includes(text)),
      );
    };
    function showList() {
      const rows = matches();
      const newCount = items.filter((r) => r.status === 'pending' && r.version === 1).length;
      counts.replaceChildren(
        ...Object.entries(filters)
          .filter(([value]) => value !== 'failed' || select.value === value || items.some((row) => row.delivery === 'failed'))
          .map(([value, label]) => {
          const count = items.filter((i) => matchesStatus(i, value)).length;
          return h(
            'button',
            {
              type: 'button',
              'aria-pressed': String(select.value === value),
              class: value === 'failed' && count ? 'delivery-failed' : '',
              onclick: () => {
                if (busy) return;
                select.value = select.value === value ? '' : value;
                search.value = '';
                filter();
              },
            },
            label,
            h('strong', null, count),
            value === 'pending' ? h('small', null, '신규 ' + newCount + ' · 재제출 ' + (count - newCount)) : null,
          );
        }),
      );
      list.replaceChildren(
        h('p', { class: 'queue-total' }, '신청 ' + rows.length + '건'),
        ...rows.map((row) =>
          h('button', {
            type: 'button',
            'aria-pressed': String(row.id === selected),
            onclick: () => {
              if (!busy) void open(row.id, true);
            },
          },
          h('span', { class: 'queue-line' },
            h('strong', null, row.company),
            h('small', { class: 'state-' + row.status }, statusLabel(row)),
          ),
          h('span', null, row.person, ' · ', row.email),
          h('span', null, localTime(row.createdAt),
            row.delivery === 'failed' ? h('b', { class: 'delivery-failed' }, ' · 메일 발송 실패') : null),
          ),
        ),
      );
    }
    function filter() {
      if (busy) return;
      const rows = matches();
      if (!rows.some((r) => r.id === selected)) {
        selected = '';
        generation++;
        panel.replaceChildren(note(items.length ? '조건에 맞는 신청이 없습니다.' : '아직 접수된 신청이 없습니다.'));
        container.classList.remove('show-detail');
        if (rows[0]) void open(rows[0].id, false);
      }
      showList();
    }
    async function open(id: string, focus: boolean) {
      const token = ++generation;
      refreshVersion++;
      selected = id;
      showList();
      panel.replaceChildren(note('신청서를 불러오고 있습니다.'));
      if (focus) container.classList.add('show-detail');
      try {
        const detail = await api<ReviewFile>('/admin/applications/' + id);
        if (token !== generation) return;
        syncDetail(detail);
        render(detail);
        if (focus) panel.querySelector('h2')?.focus();
      } catch (err) {
        if (token === generation) failure(ctx, panel, errorText(err));
      }
    }
    function syncDetail(detail: ReviewFile) {
      const row = items.find((item) => item.id === detail.id);
      if (row) Object.assign(row, {
        company: detail.profile.company, person: detail.profile.person, email: detail.profile.email,
        version: detail.version, revision: detail.revision, status: detail.status, createdAt: detail.createdAt,
        delivery: detail.history.at(-1)!.delivery,
      });
      showList();
    }
    function markUpdated() {
      refreshed.textContent = '최근 조회 ' + localTime(new Date().toISOString()) + ' (한국 시각)';
    }
    async function refresh() {
      if (busy || !container.isConnected) return;
      const ticket = ++refreshVersion;
      try {
        const next = await api<Inbox>('/admin/applications');
        if (ticket !== refreshVersion || !container.isConnected || busy) return;
        if (next.email !== inbox.email) return ctx.rerender();
        const before = items.find((row) => row.id === selected);
        const current = next.items.find((row) => row.id === selected);
        if (before && current && current.revision < before.revision) return;
        items = next.items;
        updateConsultations(next.newConsultations);
        markUpdated();
        if (current && before && current.revision !== before.revision) {
          warning.textContent = current.company + '의 신청이 변경되어 최신 제출본을 불러왔습니다.';
          await open(current.id, false);
        } else if (current && before && current.delivery !== before.delivery) {
          // Preserve any review in progress while the mail queue completes.
          const delivery = panel.querySelector<HTMLElement>('.mail-state');
          if (delivery) delivery.textContent = deliveries[current.delivery];
          const retry = panel.querySelector<HTMLButtonElement>('.retry-mail');
          if (retry) retry.hidden = current.delivery !== 'failed';
          showList();
        } else if (current && before) showList();
        else filter();
      } catch (err) {
        if (!container.isConnected || ticket !== refreshVersion) return;
        if (err instanceof RequestError && [401, 403].includes(err.status)) return ctx.rerender();
        warning.textContent = '목록을 갱신하지 못했습니다. ' + errorText(err);
      }
    }
    function render(detail: ReviewFile) {
      const feedback = h('div', { role: 'status', class: 'portal-feedback' });
      const draft = readDraft<ReviewDraft>(inbox.email, 'review', detail.id);
      // A new submission needs a new decision. Only the written guidance is carried over to it.
      const current = draft?.revision === detail.revision;
      if (draft && !reviewable(detail)) clearDraft(inbox.email, 'review', detail.id);
      const fields = h(
        'fieldset',
        { class: 'review-fields' },
        h('legend', null, '보완할 항목'),
        Object.entries(fieldNames).map(([key, label]) =>
          h('label', null, h('input', { type: 'checkbox', value: key, checked: current && draft!.fields.includes(key) }), label),
        ),
      );
      const message = h('textarea', { rows: 3, maxLength: 500, value: draft?.message ?? '', placeholder: '신청 내역에서 고객에게 표시됩니다.' });
      const syncDecision = () => {
        fields.hidden = action.value !== 'revise';
        message.required = !!action.value && action.value !== 'approved';
      };
      const action = h(
        'select',
        { required: true, onchange: syncDecision },
        h('option', { value: '' }, '처리 결과 선택'),
        actions.filter((s) => s !== detail.status).map((s) =>
          h('option', { value: s, selected: current && draft!.decision === s }, statusNames[s])),
      );
      syncDecision();
      const chosenFields = () =>
        Array.from(fields.querySelectorAll<HTMLInputElement>('input:checked'), (el) => el.value as Field);
      function keepDraft() {
        const input: ReviewDraft = {
          revision: detail.revision, decision: action.value, fields: chosenFields(), message: message.value,
        };
        if (input.decision || input.fields.length || input.message) writeDraft(inbox.email, 'review', detail.id, input);
        else clearDraft(inbox.email, 'review', detail.id);
      }
      const save = h('button', { class: 'btn btn-primary', type: 'submit' }, '처리 결과 저장');
      const latest = detail.history.at(-1)!;
      const retryButton = button('메일 다시 보내기', () => void processReview(true));
      retryButton.classList.add('retry-mail');
      retryButton.hidden = latest.delivery !== 'failed';
      const identity = detail.profile.company + ' · ' + detail.profile.person + ' (' + detail.profile.email + ')';
      let previousRequest = '';
      let requestKey = '';
      async function processReview(retry: boolean) {
        if (busy || selected !== detail.id) return;
        const decision = action.value as Review['decision'];
        const chosen = chosenFields();
        const body: Review = {
          expectedRevision: detail.revision, decision,
          fields: decision === 'revise' ? chosen : [],
          customerMessage: message.value.trim(),
        };
        if (!retry) {
          if (decision === 'revise' && !chosen.length) {
            feedback.textContent = '보완 항목을 선택하십시오.';
            return;
          }
          if (decision !== 'approved' && !body.customerMessage) {
            feedback.textContent = '고객 안내를 입력하십시오.';
            message.focus();
            return;
          }
          if (!confirm(identity + '\n' + detail.version + '차 신청을 ‘' + statusNames[decision] +
            '’으로 처리하고 안내 메일을 보내시겠습니까?')) return;
        }
        const signature = JSON.stringify(body);
        if (signature !== previousRequest) {
          previousRequest = signature;
          requestKey = crypto.randomUUID();
        }
        refreshVersion++;
        busy = search.disabled = select.disabled = save.disabled = retryButton.disabled = true;
        try {
          const result = await api<ReviewFile>(
            '/admin/applications/' + detail.id + (retry ? '/retry' : '/decisions'),
            retry ? { expectedRevision: detail.revision } : body,
            requestKey,
          );
          if (!retry) clearDraft(inbox.email, 'review', detail.id);
          if (!panel.isConnected) return;
          syncDetail(result);
          render(result);
          panel.scrollIntoView({ block: 'start' });
          warning.textContent = result.profile.company + ' · ' + result.profile.person + ' · ' +
            statusNames[result.status] + ' · ' + deliveries[result.history.at(-1)!.delivery];
        } catch (err) {
          if (err instanceof RequestError && err.status === 422) feedback.textContent = err.message;
          else failure(ctx, feedback, errorText(err));
        } finally {
          busy = search.disabled = select.disabled = save.disabled = retryButton.disabled = false;
        }
      }
      const review = h(
        'form',
        { class: 'ops-form', oninput: keepDraft, onsubmit: (e: Event) => {
          e.preventDefault();
          void processReview(false);
        } },
        h('h3', null, '검토 결과'),
        note(identity),
        draft && (current || draft.message)
          ? h('aside', { class: 'review-reminder', role: 'status' },
              h('p', null, current
                ? '저장하지 않은 입력을 불러왔습니다. 확인한 뒤 저장하십시오.'
                : '고객이 신청서를 다시 제출했거나 처리 상태가 바뀌어 작성 중이던 고객 안내만 불러왔습니다. 최신 신청서와 맞는지 확인하십시오.'),
              button('불러온 입력 지우기', () => {
                clearDraft(inbox.email, 'review', detail.id);
                render(detail);
              }))
          : null,
        h('label', null, '처리 상태', action),
        fields,
        h('label', null, '고객 안내', message),
        save,
      );
      const back = button('목록으로', () => {
        container.classList.remove('show-detail');
        filter();
        list.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
      });
      back.classList.add('queue-back');
      const next = button('다음 검토 대기 신청', () => {
        if (busy) return;
        const row = waiting()[0];
        if (!row) return filter();
        search.value = select.value = '';
        void open(row.id, true);
      });
      const prior = detail.history.at(-2);
      const recheck = detail.status === 'pending' && prior?.status === 'revise';
      panel.replaceChildren(
        back,
        h('div', { class: 'queue-line' },
          h('h2', { tabindex: -1 }, detail.profile.company),
          h('strong', { class: 'state-' + detail.status }, statusLabel(detail)),
        ),
        ...(['pending', 'hold'].includes(detail.status)
          ? [button('검토 결과 입력으로 이동', () => action.focus())]
          : waiting().length ? [next] : []),
        ...(detail.profile.englishName ? [note(detail.profile.englishName)] : []),
        note(detail.profile.person + ' · ' + detail.profile.email),
        h('p', { class: 'review-meta' },
          detail.version + '차 신청 · ' + localTime(detail.createdAt) + ' · ',
          h('span', { class: 'mail-state' }, deliveries[latest.delivery]), retryButton,
        ),
        ...(recheck ? [h('aside', { class: 'review-reminder' },
          h('strong', null, '지난 보완 요청 · ' + prior.fields.map((f) => fieldNames[f]).join(', ')),
          h('p', { class: 'ops-verbatim' }, prior.customerMessage),
        )] : []),
        ...(latest.customerMessage ? [note('고객 안내 · ' + latest.customerMessage)] : []),
        companyProfile(detail.profile),
        ...detail.versions.slice(1).map((v) =>
          h('details', { class: 'ux-expand' }, h('summary', null, '이전 신청서 · ' + v.version + '차'), facts(v.profile)),
        ),
        h('details', { class: 'ux-expand' }, h('summary', null, '처리 이력 · ' + detail.history.length + '건'),
          h('p', {class:'ops-verbatim'}, '신청 ID · ', detail.id),
          detail.history.map((e) =>
            h('p', { class: 'ops-verbatim' }, localTime(e.createdAt), ' · ', statusNames[e.status],
              ' · ', e.actor, ' · ', deliveries[e.delivery],
              e.fields.length ? ' · ' + e.fields.map((f) => fieldNames[f]).join(', ') : '',
              e.customerMessage ? '\n' + e.customerMessage : ''),
          ),
        ),
        ...(draft?.message && !reviewable(detail)
          ? [h('aside', { class: 'review-reminder', role: 'status' },
              h('strong', null, '다른 담당자가 먼저 처리해 저장하지 않은 고객 안내'),
              h('p', { class: 'ops-verbatim' }, draft.message))]
          : []),
        ...(['pending', 'hold'].includes(detail.status)
          ? [review]
          : [note(detail.status === 'revise'
              ? '고객이 보완 내용을 다시 제출하면 검토할 수 있습니다.'
              : '처리가 완료되었습니다.')]),
        feedback,
      );
    }
    markUpdated();
    updateConsultations(inbox.newConsultations);
    const unfinished = items.find((row) => reviewable(row) && readDraft(inbox.email, 'review', row.id));
    if (unfinished) void open(unfinished.id, true);
    else filter();
    const timer = setInterval(() => {
      if (!container.isConnected) clearInterval(timer);
      else if (!document.hidden) void refresh();
    }, 60000);
    return {
      title: '이용 신청 관리',
      node: h('section', { class: 'wrap ops-page review-board application-queue' },
        h('div', { class: 'queue-line' },
          h('div', null, h('p', { class: 'section-label' }, 'CES 2027'), h('h1', { class: 'page-title' }, '이용 신청 관리')),
          h('div', { class: 'account-actions' }, inbox.email, signOut('operator')),
        ),
        counts,
        h('div', { class: 'queue-filters ops-form' },
          h('label', null, '신청 검색', search),
          h('label', null, '진행 상태', select),
          button('새로고침', () => void refresh()),
        ),
        h('div', { class: 'board-meta' }, refreshed, warning, consultationLink),
        container,
      ),
    };
  };
}

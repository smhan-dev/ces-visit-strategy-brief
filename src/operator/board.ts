import type { View } from '../router.js';
import { api, errorText, RequestError } from '../api/client.js';
import {
  statusNames,
  fieldNames,
  type Field,
  type ReviewFile,
  type Review,
  type ApplicationRow,
} from '../api/contracts.js';
import { facts } from '../ui/applicant.js';
import { button, note } from '../ui/input.js';
import { h } from '../ui/dom.js';
import { localTime } from '../ui/consultation.js';
import { failure, signOut } from '../ui/session.js';

const deliveries = {
  pending: '발송 대기',
  sent: '로컬 메일함 전달',
  failed: '발송 실패',
  superseded: '이전 안내 취소',
};
const actions: Review['decision'][] = ['approved', 'revise', 'hold', 'rejected'];

export function board({ email, items }: { email: string; items: ApplicationRow[] }): View {
  return (ctx) => {
    const list = h('div', { class: 'queue-list' });
    const panel = h('section', { class: 'queue-detail', 'aria-label': '신청 상세' });
    const container = h('div', { class: 'queue-layout' }, list, panel);
    const search = h('input', { type: 'search', placeholder: '기업명 또는 신청자', oninput: () => filter() });
    const select = h(
      'select',
      { onchange: () => filter() },
      h('option', { value: '' }, '전체 상태'),
      Object.entries(statusNames).map(([k, v]) => h('option', { value: k }, v)),
    );
    const counts = h('div', { class: 'queue-counts' });
    const warning = h('div', { role: 'status' });
    let selected = '';
    let busy = false;
    let generation = 0;
    const matches = () =>
      items.filter(
        (i) =>
          (!select.value || select.value === i.status) &&
          (i.company + ' ' + i.person).toLowerCase().includes(search.value.trim().toLowerCase()),
      );
    function showList() {
      const rows = matches();
      counts.replaceChildren(
        ...(['pending', 'revise', 'hold', 'approved'] as const).map((s) =>
          h(
            'button',
            {
              type: 'button',
              'aria-pressed': String(select.value === s),
              onclick: () => {
                if (busy) return;
                select.value = select.value === s ? '' : s;
                filter();
              },
            },
            statusNames[s],
            h('strong', null, items.filter((i) => i.status === s).length),
          ),
        ),
      );
      list.replaceChildren(
        h('p', { class: 'queue-total' }, '신청 ' + rows.length + '건'),
        ...rows.map((row) =>
          h(
            'button',
            {
              type: 'button',
              'aria-pressed': String(row.id === selected),
              onclick: () => {
                if (!busy) void open(row.id, true);
              },
            },
            h(
              'span',
              { class: 'queue-line' },
              h('strong', null, row.company),
              h('small', null, statusNames[row.status]),
            ),
            h('span', null, row.person + ' · ' + localTime(row.createdAt)),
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
        panel.replaceChildren(note('조건에 맞는 신청이 없습니다.'));
        container.classList.remove('show-detail');
        if (rows[0]) void open(rows[0].id, false);
      }
      showList();
    }
    async function open(id: string, focus: boolean) {
      const token = ++generation;
      selected = id;
      showList();
      panel.replaceChildren(note('신청서를 불러오고 있습니다.'));
      if (focus) container.classList.add('show-detail');
      try {
        const detail = await api<ReviewFile>('/admin/applications/' + id);
        if (token !== generation) return;
        render(detail);
        if (focus) panel.querySelector('h2')?.focus({ preventScroll: true });
      } catch (err) {
        if (token === generation) failure(ctx, panel, errorText(err));
      }
    }
    function render(detail: ReviewFile) {
      const feedback = h('div', { role: 'status', class: 'portal-feedback' });
      const fields = h(
        'fieldset',
        { class: 'review-fields' },
        h('legend', null, '보완할 항목'),
        Object.entries(fieldNames).map(([key, label]) =>
          h('label', null, h('input', { type: 'checkbox', value: key }), label),
        ),
      );
      const message = h('textarea', {
        rows: 3,
        maxLength: 500,
        placeholder: '고객에게 전달할 사유를 입력하십시오.',
      });
      const action = h(
        'select',
        {
          required: true,
          onchange: () => {
            fields.hidden = action.value !== 'revise';
          },
        },
        h('option', { value: '' }, '처리 결과 선택'),
        actions.filter((s) => s !== detail.status).map((s) => h('option', { value: s }, statusNames[s])),
      );
      fields.hidden = true;
      const save = h('button', { class: 'btn btn-primary', type: 'submit' }, '처리 결과 저장');
      const latest = detail.history.at(-1)!;
      async function processReview(retry: boolean) {
        if (busy) return;
        const decision = action.value as Review['decision'];
        const chosen = Array.from(
          fields.querySelectorAll<HTMLInputElement>('input:checked'),
          (el) => el.value as Field,
        );
        const body: Review = {
          expectedRevision: detail.revision,
          decision,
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
          if (
            !confirm(
              detail.profile.company +
                ' · ' +
                statusNames[decision] +
                ' 처리 후 안내를 보냅니다. 계속하시겠습니까?',
            )
          )
            return;
        }
        busy = search.disabled = select.disabled = save.disabled = true;
        try {
          const result = await api<ReviewFile>(
            '/admin/applications/' + detail.id + (retry ? '/retry' : '/decisions'),
            retry ? { expectedRevision: detail.revision } : body,
            crypto.randomUUID(),
          );
          const row = items.find((i) => i.id === detail.id)!;
          row.revision = result.revision;
          row.status = result.status;
          row.createdAt = result.createdAt;
          showList();
          render(result);
          panel.scrollIntoView({ block: 'start' });
          warning.textContent =
            result.profile.company +
            ' · ' +
            statusNames[result.status] +
            ' · ' +
            deliveries[result.history.at(-1)!.delivery];
        } catch (err) {
          if (err instanceof RequestError && err.status === 422) feedback.textContent = err.message;
          else failure(ctx, feedback, errorText(err));
        } finally {
          busy = search.disabled = select.disabled = save.disabled = false;
        }
      }
      const review = h(
        'form',
        {
          class: 'ops-form',
          onsubmit: (e: Event) => {
            e.preventDefault();
            void processReview(false);
          },
        },
        h('h3', null, '검토 결과'),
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
      panel.replaceChildren(
        back,
        h(
          'div',
          { class: 'queue-line' },
          h('h2', { tabindex: -1 }, detail.profile.company),
          h('strong', null, statusNames[detail.status]),
        ),
        note(
          '제출 ' +
            detail.version +
            '회 · ' +
            localTime(detail.createdAt) +
            ' · ' +
            deliveries[latest.delivery],
        ),
        ...(latest.delivery === 'failed' ? [button('메일 다시 보내기', () => void processReview(true))] : []),
        facts(detail.profile),
        ...detail.versions
          .slice(1)
          .map((v) =>
            h(
              'details',
              { class: 'ux-expand' },
              h('summary', null, '이전 신청서 · ' + v.version + '차'),
              facts(v.profile),
            ),
          ),
        h(
          'details',
          { class: 'ux-expand' },
          h('summary', null, '처리 이력 · ' + detail.history.length + '건'),
          detail.history.map((e) =>
            h(
              'p',
              { class: 'ops-verbatim' },
              localTime(e.createdAt),
              ' · ',
              statusNames[e.status],
              ' · ',
              e.actor,
              ' · ',
              deliveries[e.delivery],
              e.fields.length ? ' · ' + e.fields.map((f) => fieldNames[f]).join(', ') : '',
              e.customerMessage ? '\n' + e.customerMessage : '',
            ),
          ),
        ),
        ...(['pending', 'hold'].includes(detail.status)
          ? [review]
          : [
              note(
                detail.status === 'revise'
                  ? '고객이 보완 내용을 다시 제출하면 검토할 수 있습니다.'
                  : '처리가 완료되었습니다.',
              ),
            ]),
        feedback,
      );
    }
    filter();
    return {
      title: '이용 신청 관리',
      node: h(
        'section',
        { class: 'wrap ops-page review-board' },
        h(
          'div',
          { class: 'queue-line' },
          h(
            'div',
            null,
            h('p', { class: 'section-label' }, 'CES 2027'),
            h('h1', { class: 'page-title' }, '이용 신청 관리'),
          ),
          h('div', { class: 'account-actions' }, email, signOut('operator')),
        ),
        counts,
        h(
          'div',
          { class: 'queue-filters ops-form' },
          h('label', null, '신청 검색', search),
          h('label', null, '진행 상태', select),
          button('새로고침', () => ctx.rerender()),
        ),
        warning,
        container,
      ),
    };
  };
}

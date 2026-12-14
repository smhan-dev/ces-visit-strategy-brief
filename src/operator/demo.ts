// Existing static preview. Never used as the live operator portal.
import type { View, ViewContext } from '../router.js';
import { h } from '../ui/dom.js';
import { button, note } from '../ui/input.js';
import { sourceReview } from '../ui/sourceReview.js';
import {
  type AccessRequest,
  demo,
  read,
  write,
  statusNames,
  accessRequest,
  receipt,
  change,
  link,
  frame,
  localTime,
  planSummary,
  inquiries,
  stages,
} from '../ui/consultation.js';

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
export const demoOperatorView: View = (ctx) => {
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

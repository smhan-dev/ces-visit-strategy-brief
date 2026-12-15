import { api, errorText } from '../api/client.js';
import type { EventReview, Material, ImpactReport, SampleResult, ChangeRequest } from '../api/contracts.js';
import type { ViewContext } from '../router.js';
import { localTime } from '../ui/consultation.js';
import { button, note } from '../ui/input.js';
import { h } from '../ui/dom.js';
import { sourceLink } from '../ui/links.js';
import { usd } from '../engine/format.js';

export const eventApi = '/admin/event-changes';
const states = {
  pending: '검토 대기',
  approved: '승인 · 원장 반영 대기',
  returned: '반려',
  cancelled: '요청 취소',
  verified: '반영 확인',
};
const passes: Record<string, string> = {
  standard: 'Standard',
  tracks: '트랙 추가',
  premium: 'Premium',
  'held-premium': '보유 Premium',
  'held-external': '보유 외부 티켓',
};

function sample(title: string, s: SampleResult) {
  const price = s.price?.knownLower;
  return h(
    'div',
    null,
    h('h4', null, title),
    h('strong', null, s.recommended ? (passes[s.recommended.split('/')[0]!] ?? '권고 있음') : '권고 보류'),
    s.preview ? note('비교 상품 · ' + (passes[s.preview.split('/')[0]!] ?? '개별 방문안')) : null,
    s.saleHold ? note('판매 상품 연결 확인 필요') : null,
    h(
      'p',
      null,
      price == null
        ? '배정 가능한 일정 없음'
        : usd(price) + (s.price?.unknown.length ? ' + 추가금 확인 필요' : ''),
    ),
    h('p', null, s.companies.join(', ') || '직접 추천 기업 없음'),
    note('방문 ' + s.activities.length + '건'),
    s.reason ? note(s.reason) : null,
    s.activities.length ? h('details', null, h('summary', null, '활동 ID'), s.activities.map(note)) : null,
  );
}
function comparison(report: ImpactReport) {
  return h(
    'section',
    { class: 'event-impact' },
    h('h3', null, '동일 조건의 예시 의뢰 비교'),
    h(
      'div',
      { class: 'ux-pair' },
      sample('현재', report.comparison.before),
      sample('변경 가정', report.comparison.after),
    ),
    note(
      '비교 기준판을 사용한 저장안 중 관련 항목이 있는 후보 ' +
        report.impact.count +
        '건 · 다른 판의 저장안 ' +
        report.impact.earlier +
        '건',
    ),
    note('예시 의뢰 한 건을 대조했습니다. 관련 건수는 고객별 재계산 전의 추정 범위입니다.'),
  );
}
function reference(proof: Pick<Material, 'source' | 'checked' | 'section'>) {
  return h(
    'p',
    { class: 'event-ref' },
    sourceLink('원문 열기', proof.source),
    ' · ',
    proof.section,
    ' · ',
    proof.checked,
  );
}
function editor(ctx: ViewContext, row: Material, data: EventReview) {
  const kind = row.target.kind;
  const action = h(
    'select',
    null,
    kind === 'booth'
      ? null
      : h(
          'option',
          { value: 'edit' },
          kind === 'price'
            ? '가격 정정'
            : kind === 'track'
              ? '판매 상품 연결'
              : kind === 'session'
                ? '장소 정정 및 동선 보류'
                : '근거 문구 정정',
        ),
    kind === 'role' || kind === 'booth' || (kind === 'track' && row.before !== '연결 미확인')
      ? h(
          'option',
          { value: 'withdraw' },
          kind === 'role' ? '해당 역할 철회' : kind === 'track' ? '상품 연결 철회' : '부스 배정 보류',
        )
      : null,
  );
  const field = (label: string, node: HTMLElement) => h('label', null, label, node);
  const after =
    kind === 'price'
      ? h('input', { type: 'number', step: '0.01', min: '0', required: true, value: row.before })
      : kind === 'track'
        ? h(
            'select',
            { required: true },
            h('option', { value: '' }, '판매 상품 선택'),
            data.trackNames.map((name) => h('option', { value: name }, name)),
          )
        : h('textarea', { rows: 3, maxLength: 700, required: true, value: row.before });
  const afterField = field(kind === 'price' ? '변경할 금액 · USD' : '변경할 내용', after);
  const source = h('input', { type: 'url', required: true, maxLength: 500, value: row.source });
  const section = h('input', { required: true, maxLength: 220, value: row.section });
  const checked = h('input', { type: 'date', required: true });
  const reason = h('textarea', {
    required: true,
    rows: 2,
    maxLength: 500,
    placeholder: '데이터 담당자에게 전달할 공개 사실만 작성합니다.',
  });
  const output = h('div', { role: 'status' });
  const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, '변경 전후 비교');
  let previewId: string | undefined;
  function reset() {
    after.disabled = afterField.hidden = action.value === 'withdraw';
    previewId = undefined;
    submit.textContent = '변경 전후 비교';
    output.replaceChildren();
  }
  reset();
  const form = h(
    'form',
    {
      class: 'ops-form',
      oninput: reset,
      onsubmit: async (e: Event) => {
        e.preventDefault();
        if (submit.disabled) return;
        const payload = {
          version: data.version,
          key: row.key,
          action: action.value,
          after: after.value,
          source: source.value,
          section: section.value,
          checked: checked.value,
          reason: reason.value,
          previewId,
        };
        const posting = !!previewId;
        const inputs = [source, section, checked, reason, action, after, submit];
        inputs.forEach((node) => (node.disabled = true));
        output.replaceChildren(
          note(posting ? '제출 중입니다.' : '임시 원장에서 추천안을 다시 계산하고 있습니다.'),
        );
        try {
          if (posting) {
            await api(eventApi, payload);
            if (form.isConnected) ctx.navigate('/operator/events?tab=pending');
          } else {
            const report = await api<ImpactReport & { previewId: string }>(eventApi + '/preview', payload);
            previewId = report.previewId;
            output.replaceChildren(comparison(report));
            submit.textContent = '검토 요청 제출';
          }
        } catch (err) {
          output.replaceChildren(note(errorText(err)));
        } finally {
          inputs.forEach((node) => (node.disabled = false));
          after.disabled = action.value === 'withdraw';
        }
      },
    },
    field('변경 종류', action),
    afterField,
    field('공식 출처 주소', source),
    field('원문 표·쪽·문단', section),
    field('확인일', checked),
    field('변경 사유', reason),
    output,
    submit,
  );
  return h(
    'div',
    null,
    h('h2', null, row.name),
    note(row.category + ' · ' + row.target.id),
    h('p', null, row.detail),
    h('strong', null, '현재 값'),
    h('p', null, row.before),
    reference(row),
    kind === 'session'
      ? note('장소가 바뀌면 도면과 이동 구간을 검증할 때까지 해당 회차를 일정에서 보류합니다.')
      : null,
    kind === 'role'
      ? note('제품·시장·역할 범위를 바꾸려면 기존 근거를 철회하고 새 근거를 데이터 담당자에게 전달하십시오.')
      : null,
    form,
  );
}

function record(ctx: ViewContext, c: ChangeRequest) {
  const p = c.proposal;
  const path = eventApi + '/' + c.id;
  const feedback = h('p', { role: 'alert' });
  const reason = h('textarea', { maxLength: 500, rows: 3, placeholder: '처리 사유를 입력하십시오.' });
  const controls = h('div', { class: 'ops-form' });
  const actions = h('div', { class: 'apply-actions' });
  async function act(decision: string) {
    if (decision !== 'verify' && !reason.value.trim()) {
      reason.focus();
      feedback.textContent = '처리 사유가 필요합니다.';
      return;
    }
    const buttons = actions.querySelectorAll('button');
    buttons.forEach((b) => (b.disabled = true));
    try {
      await api(
        path + (decision === 'verify' ? '/verify' : '/decision'),
        decision === 'verify' ? {} : { decision, reason: reason.value },
      );
      if (actions.isConnected) ctx.navigate('/operator/events?tab=history');
    } catch (err) {
      feedback.textContent = errorText(err);
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  }
  if (c.state === 'pending') {
    controls.append(h('label', null, '처리 사유', reason));
    if (c.own) actions.append(button('요청 취소', () => void act('cancelled')));
    else {
      if (!c.stale) actions.append(button('변경안 승인', () => void act('approved'), true));
      actions.append(button('반려', () => void act('returned')));
    }
  }
  if (c.canVerify) actions.append(button('새 원장 반영 확인', () => void act('verify'), true));
  if (c.state === 'approved' && !c.stale)
    actions.append(
      button(
        '데이터 담당자용 파일 저장',
        async () => {
          try {
            const packet = await api(path + '/handoff');
            const a = h('a', {
              download: 'ces-review-' + c.id + '.json',
              href: URL.createObjectURL(
                new Blob([JSON.stringify(packet, null, 2)], { type: 'application/json' }),
              ),
            });
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
          } catch (err) {
            feedback.textContent = errorText(err);
          }
        },
        true,
      ),
    );
  return h(
    'div',
    null,
    h('h2', null, p.name),
    note(p.category + ' · ' + p.target.id + ' · ' + states[c.state]),
    note(localTime(c.createdAt) + ' · ' + c.author + ' · 기준 ' + p.version.ledger?.slice(0, 7)),
    h('p', null, p.detail),
    h('h3', null, '변경 전'),
    h('p', null, p.before),
    reference(p.previousEvidence),
    h('h3', null, '변경 요청'),
    h('p', null, p.after),
    reference(p),
    h('p', null, p.reason),
    comparison(c),
    c.reviewedAt ? note(localTime(c.reviewedAt) + ' · ' + (c.reviewer ?? c.author) + ' · ' + c.reason) : null,
    c.verifiedAt ? note(localTime(c.verifiedAt) + ' · 새 자료 일치 확인') : null,
    c.stale && !c.canVerify && c.state !== 'verified'
      ? note('기준 자료가 바뀌었습니다. 최신 원장과 다시 대조하십시오.')
      : null,
    c.state === 'pending' && c.own ? note('다른 자료 담당자가 승인할 수 있습니다.') : null,
    c.state === 'approved'
      ? note('데이터 담당자가 기존 원장에 반영하고 검증한 뒤 새 자료와 대조합니다.')
      : null,
    controls,
    actions,
    feedback,
  );
}

export function eventPanel(ctx: ViewContext, data: EventReview) {
  const tab = new URLSearchParams(location.search).get('tab') ?? 'catalog';
  const list = h('div', { class: 'queue-list' });
  const panel = h('section', { class: 'queue-detail' });
  const layout = h('div', { class: 'queue-layout' }, list, panel);
  const search = h('input', { type: 'search', oninput: filter, placeholder: '기업명, 등록 ID, 발표, 장소' });
  const category = h(
    'select',
    { onchange: filter },
    h('option', { value: '' }, '전체 자료'),
    [...new Set(data.rows.map((r) => r.category))].map((c) => h('option', { value: c }, c)),
  );
  const pending = data.changes.filter((c) => c.state === 'pending');
  const nav = h(
    'div',
    { class: 'ops-tabs' },
    [
      ['catalog', '현재 자료'],
      ['pending', '검토 대기 ' + pending.length + '건'],
      ['history', '처리 이력'],
    ].map(([key, label]) =>
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(tab === key),
          onclick: () => ctx.navigate('/operator/events?tab=' + key),
        },
        label,
      ),
    ),
  );
  function filter() {
    const source =
      tab === 'catalog'
        ? data.rows
        : tab === 'pending'
          ? pending
          : data.changes.filter((c) => c.state !== 'pending');
    const entries = source.filter((item) => {
      const r = 'proposal' in item ? item.proposal : item;
      return (
        (!category.value || category.value === r.category) &&
        [r.name, r.detail, r.before, r.target.id]
          .join(' ')
          .toLowerCase()
          .includes(search.value.trim().toLowerCase())
      );
    });
    layout.classList.remove('show-detail');
    list.replaceChildren(h('p', { class: 'queue-total' }, entries.length + '건'));
    panel.replaceChildren(
      note(entries.length ? '목록에서 검토할 항목을 선택하십시오.' : '해당하는 항목이 없습니다.'),
    );
    const back = button('목록으로', () => layout.classList.remove('show-detail'));
    back.classList.add('queue-back');
    function show(item: Material | ChangeRequest, el: HTMLButtonElement) {
      list.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
      el.setAttribute('aria-pressed', 'true');
      panel.replaceChildren(back, 'proposal' in item ? record(ctx, item) : editor(ctx, item, data));
    }
    let limit = 0;
    const more = button('자료 더 보기', () => {
      more.remove();
      for (const item of entries.slice(limit, limit + 24)) {
        const r = 'proposal' in item ? item.proposal : item;
        const el = h(
          'button',
          {
            type: 'button',
            'aria-pressed': 'false',
            onclick: () => {
              show(item, el);
              layout.classList.add('show-detail');
            },
          },
          h('span', { class: 'queue-line' }, h('strong', null, r.name), h('small', null, r.category)),
          h('span', null, 'proposal' in item ? states[item.state] + ' · ' + item.author : r.detail),
        );
        list.append(el);
        if (!limit && item === entries[0]) show(item, el);
      }
      limit += 24;
      if (limit < entries.length) list.append(more);
    });
    more.click();
  }
  filter();
  return h(
    'section',
    { class: 'cases event-panel' },
    note(
      'CES 2027 · 기준 원장 ' + data.version.ledger?.slice(0, 7) + ' · 자료 버전 ' + data.version.snapshot,
    ),
    nav,
    h(
      'div',
      { class: 'ops-form case-filters' },
      h('label', null, '자료 검색', search),
      h('label', null, '자료 종류', category),
      button('새로고침', () => ctx.rerender()),
    ),
    layout,
  );
}

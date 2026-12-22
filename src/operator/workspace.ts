import { appHref } from '../base.js';
import { api, errorText, RequestError } from '../api/client.js';
import {
  caseStages,
  dealStages,
  interestLevels,
  statusNames,
  type StaffSession,
  type StaffMember,
  type ApplicationRow,
  type CompanyHistory,
  type CaseFile,
  type CaseDetail,
} from '../api/contracts.js';
import { h } from '../ui/dom.js';
import { note, button } from '../ui/input.js';
import { items, sectors } from '../ui/applicant.js';
import { localTime } from '../ui/consultation.js';
import { planRecord } from '../ui/customerHistory.js';
import { failure, signOut } from '../ui/session.js';
import type { View, ViewContext } from '../router.js';
import { eventPanel, eventApi } from './eventPanel.js';
import type { EventReview } from '../api/contracts.js';
import { board } from './board.js';

const inbox = '/operator/consultations';
const companies = '/operator/companies';
const investments = '/operator/investments';
type Queue = { items: CaseFile[]; canAssign: boolean; staff: StaffMember[] };

function link(path: string, label: string, current = false) {
  return h('a', { href: appHref(path), 'data-link': true, 'aria-current': current ? 'page' : null }, label);
}
export async function workspace(path: string): Promise<View> {
  const session = await api<StaffSession>('/admin/session');
  const tabs = new Map<string, string>();
  if (session.roles.includes('review')) tabs.set('/operator', '이용 신청');
  if (session.roles.some((r) => r === 'assign' || r === 'consult')) tabs.set(inbox, '상담 접수함');
  if (tabs.size) tabs.set(companies, '기업 이력');
  if (session.roles.includes('invest')) tabs.set(investments, '투자 검토');
  if (session.roles.includes('data')) tabs.set('/operator/events', '행사 자료 검토');
  const active = tabs.has(path) ? path : [...tabs.keys()][0]!;
  const title = tabs.get(active)!;
  const nav = h(
    'nav',
    { class: 'work-nav', hidden: tabs.size === 1, 'aria-label': '담당 업무' },
    [...tabs].map(([href, name]) => link(href, name, href === active)),
  );
  if (active === '/operator') {
    const render = board(await api<{ email: string; items: ApplicationRow[] }>('/admin/applications'));
    return (ctx) => {
      const out = render(ctx);
      (out.node as HTMLElement).querySelector('.queue-line')!.after(nav);
      return out;
    };
  }
  const data =
    active === '/operator/events'
      ? await api<EventReview>(eventApi)
      : active === companies
        ? await api<CompanyHistory[]>('/admin/companies')
        : await api<Queue>('/admin' + active.slice('/operator'.length));
  return (ctx) => ({
    title,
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
          h('h1', { class: 'page-title' }, title),
        ),
        h('div', { class: 'account-actions' }, session.email, signOut('operator')),
      ),
      nav,
      Array.isArray(data)
        ? companyList(data)
        : 'changes' in data
          ? eventPanel(ctx, data)
          : caseList(ctx, session, data, active === investments),
    ),
  });
}

function companyList(companies: CompanyHistory[]) {
  const list = h('div', { class: 'company-ledger' });
  const search = h('input', { type: 'search', placeholder: '기업명 검색', oninput: render });
  function render() {
    const rows = companies.filter((c) => c.name.toLowerCase().includes(search.value.trim().toLowerCase()));
    list.replaceChildren(
      note('기업 ' + rows.length + '곳'),
      ...rows.map((c) =>
        h(
          'details',
          { class: 'ux-expand' },
          h('summary', null, c.name + ' · ' + c.id.slice(0, 8)),
          c.applications.map((a) =>
            h(
              'p',
              null,
              localTime(a.createdAt),
              ' · ',
              a.version,
              '차 신청 · ',
              statusNames[a.status],
              ' · ',
              a.stage,
            ),
          ),
          c.cases.map((item) =>
            h(
              'p',
              null,
              link(
                inbox + '?id=' + item.id,
                localTime(item.createdAt) +
                  ' 상담 · ' +
                  caseStages[item.stage as keyof typeof caseStages] +
                  ' · ' +
                  (item.owner ?? '미배정'),
              ),
            ),
          ),
        ),
      ),
    );
  }
  render();
  return h('section', { class: 'ops-form' }, h('label', null, '기업 찾기', search), list);
}

function caseList(ctx: ViewContext, session: StaffSession, data: Queue, invest: boolean) {
  const path = invest ? '/admin/investments' : '/admin/consultations';
  const labels: Record<string, string> = invest ? dealStages : caseStages;
  const list = h('div', { class: 'queue-list' });
  const panel = h('section', { class: 'queue-detail', 'aria-label': '처리 내역' });
  const layout = h('div', { class: 'queue-layout' }, list, panel);
  const search = h('input', { type: 'search', placeholder: invest ? '기업명 검색' : '기업명, 신청자 또는 이메일', oninput: filter });
  const stage = h(
    'select',
    { onchange: filter },
    h('option', { value: '' }, '전체 단계'),
    Object.entries(labels).map(([id, label]) => h('option', { value: id }, label)),
  );
  const owner = h(
    'select',
    { onchange: filter },
    h('option', { value: '' }, '담당자 전체'),
    h('option', { value: 'mine' }, '내 담당'),
    h('option', { value: 'unassigned' }, '미배정'),
    data.staff.filter((s) => s.id !== session.id).map((s) => h('option', { value: s.id }, s.email)),
  );
  const due = h('input', { type: 'checkbox', onchange: filter });
  const koreanDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' });
  let today = koreanDate.format(new Date());
  const dueNow = (c: CaseFile) => c.date && c.date <= today && !['hold', 'closed', 'done'].includes(c.stage);
  let selected = '',
    generation = 0;
  const nextWork = (entry: CaseFile) => {
    if (dueNow(entry)) return 0;
    if (!entry.ownerId && !['done', 'closed'].includes(entry.stage)) return 1;
    return ['new', 'lead'].includes(entry.stage) ? 2 : 3;
  };
  const counts = h('div', { class: 'case-summary' });
  const rows = () =>
    data.items.filter(
      (c) =>
        [c.company, c.person, c.email].some((value) => value?.toLowerCase().includes(search.value.trim().toLowerCase())) &&
        (!stage.value || stage.value === c.stage) &&
        (!due.checked || dueNow(c)) &&
        (!owner.value || (owner.value === 'mine' ? session.id : owner.value) === (c.ownerId ?? 'unassigned')),
    ).sort((a, b) => nextWork(a) - nextWork(b) ||
      (dueNow(a) && dueNow(b) ? a.date.localeCompare(b.date) : 0));
  function showList() {
    const matches = rows();
    const newCount = data.items.filter((entry) => ['new', 'lead'].includes(entry.stage)).length;
    counts.replaceChildren(
      h('span', null, '신규 ', h('strong', null, newCount + '건')),
      h('span', null, '미배정 ', h('strong', null, data.items.filter((entry) => !entry.ownerId).length + '건')),
      h('span', null, '오늘까지 후속 업무 ', h('strong', null, data.items.filter(dueNow).length + '건')),
    );
    list.replaceChildren(
      h('p', { class: 'queue-total' }, '검색 결과 ' + matches.length + '건'),
      ...matches.map((c) =>
        h(
          'button',
          { type: 'button', 'aria-pressed': String(c.id === selected), onclick: () => open(c.id, true) },
          h('span', { class: 'queue-line' }, h('strong', null, c.company), h('small', null, labels[c.stage])),
          h('span', null, localTime(c.createdAt), ' · ', c.owner ?? '미배정'),
          !invest && c.person ? h('span', null, c.person, ' · ', c.email) : null,
          invest ? h('small', null, '관심도 · ', interestLevels[c.interest]) : null,
          c.date ? h('span', { class: dueNow(c) ? 'due-now' : '' }, c.date, ' · ', c.action) : null,
        ),
      ),
    );
  }
  function filter() {
    const matches = rows();
    if (!matches.some((c) => c.id === selected)) {
      generation++;
      selected = '';
      layout.classList.remove('show-detail');
      panel.replaceChildren(
        note(invest ? '검토 요청이 있는 기업이 없습니다.' : '조건에 맞는 상담이 없습니다.'),
      );
      if (matches.length) void open(matches[0]!.id, false);
    }
    showList();
  }
  async function open(id: string, focus: boolean) {
    selected = id;
    updated.textContent = '';
    const ticket = ++generation;
    if (focus) layout.classList.add('show-detail');
    showList();
    panel.replaceChildren(note('불러오고 있습니다.'));
    try {
      const detail = await api<CaseDetail>(path + '/' + id);
      if (ticket === generation) render(detail);
    } catch (e) {
      if (ticket === generation) failure(ctx, panel, errorText(e));
    }
  }
  function render(c: CaseDetail, saved = false) {
    const back = button('목록으로', () => {
      layout.classList.remove('show-detail');
      filter();
      list.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
    });
    back.classList.add('queue-back');
    const field = (label: string, node: HTMLElement) => h('label', null, label, node);
    const assignee = h(
      'select',
      { disabled: !data.canAssign },
      h('option', { value: '' }, '미배정'),
      data.staff.map((s) => h('option', { value: s.id, selected: c.ownerId === s.id }, s.email)),
    );
    const status = h(
      'select',
      null,
      Object.entries(labels).map(([id, label]) =>
        h('option', { value: id, selected: c.stage === id }, label),
      ),
    );
    const interest = h(
      'select',
      null,
      Object.entries(interestLevels).map(([id, label]) =>
        h('option', { value: id, selected: c.interest === id }, label),
      ),
    );
    const action = h('input', { value: c.action, maxLength: 240, placeholder: '다음에 진행할 업무' });
    const date = h('input', { type: 'date', value: c.date });
    const memo = h('textarea', {
      rows: 3,
      maxLength: 2000,
      required: invest,
      placeholder: invest ? '검토 근거와 다음 확인 사항' : '상담 내용 및 회신 기록',
    });
    const save = h('button', { type: 'submit', class: 'btn btn-primary' }, '처리 내용 저장');
    const feedback = h('div', { role: 'status' }, saved ? '처리 이력을 저장했습니다.' : '');
    const form = h(
      'form',
      {
        class: 'ops-form',
        onsubmit: async (ev: Event) => {
          ev.preventDefault();
          if (save.disabled) return;
          save.disabled = true;
          const ticket = generation;
          try {
            const result = await api<CaseDetail>(path + '/' + c.id, {
              expectedRevision: c.revision,
              stage: status.value,
              ownerId: data.canAssign ? assignee.value || null : c.ownerId,
              ...(invest ? { interest: interest.value } : {}),
              date: date.value,
              action: action.value,
              note: memo.value,
            });
            if (ticket !== generation || !panel.isConnected) return;
            generation++;
            data.items[data.items.findIndex((row) => row.id === c.id)] = result;
            showList();
            render(result, true);
          } catch (err) {
            failure(ctx, feedback, errorText(err));
            save.disabled = false;
          }
        },
      },
      h('h3', null, invest ? '투자팀 전용 기록' : '상담 처리'),
      invest ? null : note('업무 이메일로 직접 연락한 뒤 진행 단계와 후속 업무를 기록하십시오. 고객에게는 진행 단계가 표시됩니다.'),
      h(
        'div',
        { class: 'ux-pair' },
        data.canAssign ? field('담당자', assignee) : note('담당자 · ' + session.email),
        field('진행 단계', status),
      ),
      invest ? field('관심도', interest) : null,
      h('div', { class: 'ux-pair' }, field('후속 업무', action), field('예정일 · 한국 시각', date)),
      field(invest ? '투자 검토 메모' : '상담 내부 메모', memo),
      save,
      feedback,
    );
    panel.replaceChildren(
      back,
      h('div', { class: 'queue-line' }, h('h2', null, c.company), h('strong', null, labels[c.stage])),
      note(localTime(c.createdAt) + ' 접수 · ' + (c.owner ?? '미배정')),
      ...(c.consultation
        ? [
            h(
              'div',
              null,
              h('p', null, c.consultation.person, ' · ',
                h('a', { href: 'mailto:' + encodeURIComponent(c.consultation.email).replace('%40', '@') },
                  c.consultation.email)),
              h('h3', null, '고객 요청'),
              h('p', { class: 'ops-verbatim' }, c.consultation.request),
              h(
                'details',
                { class: 'ux-expand' },
                h('summary', null, '접수 당시 공유한 방문안'),
                planRecord(c.consultation.plan),
              ),
            ),
          ]
        : []),
      ...(c.investment
        ? [
            h(
              'div',
              null,
              h('p', null, c.investment.stage, ' · ', c.investment.overseas || '해외 진출 현황 미입력'),
              c.investment.businesses.map((b) =>
                h(
                  'p',
                  null,
                  sectors[b.sector],
                  ' · ',
                  [b.item, ...b.otherItems].map((id) => items[id]).join(', '),
                ),
              ),
              c.investment.website ? h('p', null, c.investment.website) : null,
            ),
          ]
        : []),
      h(
        'details',
        { class: 'ux-expand', open: saved },
        h('summary', null, '처리 이력 · ' + c.history.length + '건'),
        c.history.map((e) =>
          h(
            'article',
            { class: 'case-event' },
            h(
              'strong',
              null,
              labels[e.stage],
              ' · ',
              e.owner ?? '미배정',
              invest ? ' · ' + interestLevels[e.interest] : '',
            ),
            note(localTime(e.createdAt) + ' · 작성 ' + e.actor),
            e.note ? h('p', { class: 'ops-verbatim' }, e.note) : null,
            e.action ? h('p', null, e.date, ' ', e.action) : null,
          ),
        ),
      ),
      form,
    );
  }
  const updated = h('p', { class: 'small', role: 'status' });
  function unavailable(message: string) {
    generation++;
    selected = '';
    const back = button('목록으로', () => {
      layout.classList.remove('show-detail');
      filter();
    });
    panel.replaceChildren(note(message), back);
  }
  let refreshing = false;
  async function refreshQueue() {
    if (refreshing || !layout.isConnected) return;
    refreshing = true;
    const before = generation;
    try {
      const next = await api<Queue>(path);
      if (!layout.isConnected || before !== generation) return;
      const current = next.items.find(item => item.id === selected);
      const previous = data.items.find(item => item.id === selected);
      if (data.canAssign !== next.canAssign) return ctx.rerender();
      data = next;
      today = koreanDate.format(new Date());
      if (selected && !current) {
        unavailable('이 기록의 조회 권한이나 접수 상태가 변경되었습니다.');
      } else if (current && previous && current.revision !== previous.revision) {
        updated.textContent = '선택한 기록이 변경되었습니다. 다시 열어 최신 처리 내용을 확인하십시오.';
      } else if (!selected && !requested) {
        filter();
      }
      showList();
    } catch (err) {
      if (!layout.isConnected) return;
      if (err instanceof RequestError && [401, 403].includes(err.status)) {
        void ctx.rerender();
      } else updated.textContent = errorText(err);
    } finally {
      refreshing = false;
    }
  }
  function refreshVisible() {
    if (!layout.isConnected) {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisible);
    } else if (!document.hidden) void refreshQueue();
  }
  const timer = setInterval(refreshVisible, 60000);
  document.addEventListener('visibilitychange', refreshVisible);
  const requested = new URLSearchParams(location.search).get('id');
  if (requested === null) filter();
  else if (data.items.some((c) => c.id === requested)) void open(requested, true);
  else {
    showList();
    layout.classList.add('show-detail');
    unavailable('요청한 기록을 찾을 수 없습니다.');
  }
  return h(
    'section',
    { class: 'cases' },
    counts,
    updated,
    h(
      'div',
      { class: 'ops-form case-filters' },
      h('label', null, '기업 검색', search),
      h('label', null, '진행 단계 필터', stage),
      h('label', null, '담당자 필터', owner),
      h('label', { class: 'record-consent' }, due, '오늘까지 후속 업무'),
      button('새로고침', () => ctx.rerender()),
    ),
    layout,
  );
}

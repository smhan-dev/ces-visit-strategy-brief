import { imweb } from '../base.js';
import { recordSurvey, reviewConsent } from '../imweb/record.js';
import { menus } from '../data/profileMenus.js';
import { suggestVisit } from '../data/visitSuggestions.js';
import { contextRows, freshVisit, preparation, travelFields, validatedContext } from './visitContext.js';
import { mustVisits, destinationLabel } from './visitIntake.js';
import { useCode, useLabel } from './useLabels.js';
import { plannerHeading, questionRow } from './plannerForm.js';
import { planTools, takeFlash } from './shared.js';
import { EVENT, registrationToday } from '../config.js';
import { DATE_SHORT } from '../data/labels.js';
import type { DateId, RoleId } from '../engine/types.js';
import { parseUsd } from '../engine/validate.js';
import { visitChoices } from '../events/ces2027/visits.js';
import { CES_COMPANY_CATALOG } from '../events/ces2027/companyCatalog.js';
import { cesChoices as c } from '../events/ces2027/choices.js';
import { cesVersion, normalizeRequest, type CesRequest } from '../events/ces2027/request.js';
import { opportunities, type Intent } from '../events/ces2027/intent.js';
import { CES_DATASET as ds, previousSummit, receiptTracks } from '../events/ces2027/program.js';
import { exhibitHours } from '../events/ces2027/visitFacts.js';
import type { View } from '../router.js';
import { getActiveSlot, read, write, markSubmitted, getDraft, saveDraft, setStep, isSubmitted } from '../store.js';
import { h } from './dom.js';
import { plannerProfile } from './consultation.js';
import { items, roles, sectors, type Profile } from './applicant.js';
import { button, choice, fieldLabel, group, labels, note, picks, restoreFocus, textInput, type Labels } from './input.js';

const dates = EVENT.supportedDates;
const publicDays = exhibitHours.map((e) => e.date);
const dateNames = Object.fromEntries(dates.map((d) => [d, DATE_SHORT[d]]));
// Only the perspectives with a dedicated on-site question have a planner role.
const questionRoles: Partial<Record<string, RoleId>> = {
  '대표·경영': 'exec',
  '연구개발·기술': 'tech',
  '사업개발': 'bizdev',
  '사업개발·영업': 'bizdev',
};
const journeys: Record<string, [string, Partial<Record<Intent['goal'], string>>]> = {
  general: ['CES 전반 참관', { trends: 'CES 전반 참관' }],
  trends: ['산업 동향 파악', { trends: '산업 동향 파악' }],
  innovation: ['신사업·신기술 발굴', { trends: '신사업·신기술 발굴' }],
  source: ['제품·기술 도입', { explore: '도입할 제품 탐색' }],
  partner: [
    '기술 협력·공동 개발',
    {
      integrate: '자사 제품에 기술 통합',
      supply: '자사 기술 공급',
      'co-develop': '공동 개발',
      license: '사용권 협의',
    },
  ],
  verify: ['시험·검증·인증', { validate: '시험·검증·인증' }],
  sales: [
    '신규 고객·판로 개척',
    {
      buy: '직접 구매 기업',
      distribute: '유통·판매 대행사',
      supply: '기술 도입사',
      contract: '생산 위탁 고객',
    },
  ],
  compare: ['시장·경쟁사 조사', { compare: '유사 제품 비교', trends: '시장 동향' }],
  fund: ['투자 유치', { investor: '투자자 접점', pitch: '피칭 기회', 'funding-trends': '자금조달 동향' }],
  scout: ['투자 대상 발굴', { scout: '투자 대상 발굴' }],
  custom: ['기타 방문 목적', { trends:'기타 방문 목적' }],
};
const purposeScope: Readonly<Partial<Record<string, string>>> = {
  buy: '구매 의향을 확인하기 어려우면 관련 업종의 관람 일정을 제안합니다. 실제 구매 의향은 기업에 확인해야 합니다.',
  contract: '위탁 수요를 확인하기 어려우면 관련 업종의 관람 일정을 제안합니다. 실제 위탁 수요는 기업에 확인해야 합니다.',
  compare: '공개 자료로 제품과 적용 사례를 비교합니다. 비교할 근거가 부족하면 관련 전시나 발표를 제안합니다.',
  investor: '관련 분야의 관람 일정을 제안합니다. 투자자 미팅은 상대의 수락이 필요합니다.',
  pitch: '관련 분야의 관람 일정을 제안합니다. 피칭 참가 자격과 신청 절차는 주최 측에 확인해야 합니다.',
};
const purposes = Object.fromEntries(Object.entries(journeys).map(([k, v]) => [k, v[0]]));
const products: Labels = Object.fromEntries(Object.entries(c.targets).map(([k, v]) => [k, v.label]));
const categories: Labels = Object.fromEntries(
  Object.entries(c.exhibitorCategories).map(([k, v]) => [k, v.label]),
);
const capabilities = CES_COMPANY_CATALOG.registrations.flatMap((r) => r.capabilities);
const tests = [
  ...new Set([
    ...Object.values(c.testTargets),
    ...c.testTargetsRequireChoice,
    ...capabilities
      .filter((r) => r.goal === 'validate')
      .flatMap((r) => r.products)
      .filter((id) => Object.hasOwn(products, id)),
  ]),
];
const testOptions = Object.fromEntries(tests.map((k) => [k, products[k]!]));
const topicLabels: Labels = { ...c.topics, Audio: '오디오 · 미디어 한정', general: '산업 전반' };
const knownTests: Labels = c.testTargets;
const markets = [
  '미국',
  '캐나다',
  '멕시코',
  '브라질',
  '독일',
  '영국',
  '프랑스',
  '스페인',
  '이탈리아',
  '한국',
  '일본',
  '중국',
  '인도',
  '베트남',
  '싱가포르',
  '인도네시아',
  '아랍에미리트',
  '사우디아라비아',
  '남아프리카공화국',
  '호주',
  '뉴질랜드',
  '북미',
  '중남미',
  '유럽',
  '아시아',
  '중동',
  '아프리카',
  '오세아니아',
];
function aim(businessId: string, kind = '') {
  const options = Object.keys(journeys[kind]?.[1] ?? {});
  return {
    kind,
    standard: '',
    requiredUse: '',
    explicitUse: imweb,
    businessId,
    item: '',
    role: '',
    goal: options.length === 1 ? options[0]! : '',
    products: [] as string[],
    topics: (kind==='general'?['general']:[]) as string[],
    categories: [] as string[],
    markets: [] as string[],
    custom: false,
    marketFree: false,
    undecided: false,
  };
}
type Aim = ReturnType<typeof aim>;
const presets: Record<string, [string, string]> = {
  full: ['00:00', '23:59'],
  am: ['00:00', '12:00'],
  pm: ['12:00', '23:59'],
};
function windowOf(date: DateId) {
  return { date, range: 'full', start: '09:00', end: '17:00' };
}
function initial(p: Profile) {
  const d = getDraft();
  return {
    travel:freshVisit(),
    windows: d.date ? [windowOf(d.date)] : [],
    unknown: false,
    count: '',
    pass: '',
    tracks: [] as string[],
    tickets: [] as string[],
    fee: 'undecided',
    amount: '',
    policy: 'target',
    date: registrationToday(),
    delegation: 'none',
    preference: '',
    density: '',
    goals: [aim(p.businesses[0]!.id)],
  };
}
type Answers = ReturnType<typeof initial>;
const key = 'ces2027.answers';
export function surveyRequest() {
  const profile = plannerProfile(),
    record = read<{ request: CesRequest; summary: string }>(key + '.submitted');
  if (
    !record?.request?.primary?.goal ||
    !profile ||
    !profile.businesses.some((b) => b.id === record.request.primary.businessId)
  )
    return null;
  const draft = getDraft();
  const windows = read<CesRequest['externalWindows']>('ces2027.externalWindows');
  return {
    ...record.request,
    mode: draft.targets.length && read<boolean>('ces2027.manual') ? ('manual' as const) : record.request.mode,
    externalWindows: Array.isArray(windows)
      ? windows.filter(
          (w) =>
            draft.targets.some((t) => t.refId === w.activityId) &&
            draft.confirmedAccess.includes(w.activityId) &&
            record.request.ownedTickets?.includes(w.activityId),
        )
      : undefined,
    targets: draft.targets,
    excludedCompanies: read<string[]>('excluded.' + cesVersion.editionId) ?? [],
    excludedActivities: draft.excludedSessions,
    confirmedAccess: draft.confirmedAccess,
    deniedAccess: draft.deniedAccess,
  };
}
export function surveySummary() {
  return read<{ summary: string }>(key + '.submitted')?.summary ?? '';
}
function businessOf(p: Profile, g: Aim) {
  const b = p.businesses.find((b) => b.id === g.businessId) ?? p.businesses[0]!;
  // Older drafts omit explicitUse. Keep their original role until the product or use changes.
  return { ...b, item: b.otherItems.includes(g.item) ? g.item : b.item,
    roles: imweb && g.explicitUse ? ['R15'] : b.roles };
}

function fieldSetting(goal: string, products: string[]) {
  return ['explore', 'integrate', 'buy'].includes(goal) && products.some(id => c.fieldUseProducts.some(k => k === id));
}

function previousUse(b: Profile['businesses'][number], g: Aim) {
  if (!imweb || g.explicitUse || g.requiredUse || !b.roles.some(r => r === 'R08' || r === 'R10') ||
      !fieldSetting(g.goal, g.products) ||
      ['undecided','unlisted'].includes(b.item)) return '';
  return b.item;
}
function automatic(p: Profile, g: Aim) {
  const b = businessOf(p, g);
  if (g.goal === 'validate') return knownTests[b.item];
  if (!['compare', 'distribute', 'buy', 'supply'].includes(g.goal)) return undefined;
  const target = opportunities({ goal: g.goal as Intent['goal'] }, [], b, [], [])[0]?.target;
  return target && Object.hasOwn(products, target) ? target : undefined;
}
function intent(p: Profile, g: Aim): Intent {
  const b = businessOf(p, g);
  const match = automatic(p, g);
  const broad = ['general','custom','innovation'].includes(g.kind) && !g.topics.length && !g.categories.length;
  const useSector = !broad &&
    g.goal === 'trends' &&
    !g.topics.length &&
    !g.categories.length &&
    Object.hasOwn(c.sectorBrowse, b.sector);
  return {
    goal: g.goal as Intent['goal'],
    businessId: b.id,
    business: {
      sector: b.sector,
      item: g.undecided ? 'undecided' : b.item,
      roles: b.roles.includes(g.role) ? [g.role] : b.roles,
      rolePending: b.roles.length > 1 && b.otherItems.length > 0 && !b.roles.includes(g.role),
    },
    products: match && !g.custom ? [match] : g.products,
    topics: broad ? ['general'] : g.topics,
    categories: g.categories,
    markets: g.markets,
    useSector,
    standard: g.standard || undefined,
    requiredUse: g.requiredUse ? useCode(g.requiredUse) : undefined,
  };
}
export function commitDates(days: DateId[]) {
  const form = read<Answers>(key),
    data = read<{ request: CesRequest; summary: string }>(key + '.submitted');
  if (!form || !data) return;
  form.unknown = false;
  form.windows = days.map(windowOf);
  write(key, form);
  saveDraft({
    ...getDraft(),
    date: days[0]!,
    visitDays: days.map((date) => ({ date, availStart: '00:00', availEnd: '23:59' })),
  });
  data.request.visitDays = days.map((date) => ({ date }));
  data.request.requestId = crypto.randomUUID();
  write(key + '.submitted', data);
}
function daysFor(a:Answers){
  return a.unknown ? [] : a.windows.map(w=>{
    const [availStart,availEnd] = presets[w.range] ?? [w.start,w.end];
    return {date:w.date,availStart,availEnd};
  });
}
function submit(a: Answers, p: Profile) {
  const intents = a.goals.map((g) => intent(p, g));
  const visitDays=a.unknown ? undefined : daysFor(a);
  const summary = a.goals
    .map((g) =>
      [
        journeys[g.kind]![0],
        Object.keys(journeys[g.kind]![1]).length > 1 ? journeys[g.kind]![1][g.goal as Intent['goal']] : null,
      ]
        .filter(Boolean)
        .join(' · '),
    )
    .join(' / ');
  const amount = a.fee === 'amount' ? parseUsd(a.amount).value : null;
  const attendeeRoles = [...new Set(a.travel.attendeeRoles.map((r) => questionRoles[r]).filter((r): r is RoleId => !!r))];
  const q: CesRequest = {
    requestId: crypto.randomUUID(),
    version: cesVersion,
    ...validatedContext(a.travel,visitDays??[]),
    primary: intents[0]!,
    additional: intents.slice(1),
    visitDays,
    desiredDays: a.unknown ? Number(a.count) || 1 : undefined,
    registrationDate: a.date,
    heldPass: a.pass as CesRequest['heldPass'],
    ownedTracks: a.pass === 'standard' ? a.tracks : [],
    ownedTickets: a.tickets,
    delegation: a.delegation as CesRequest['delegation'],
    role: questionRoles[p.job] ?? (attendeeRoles.length === 1 ? attendeeRoles[0]! : 'unspecified'),
    budgetUsd: amount,
    budgetPolicy: amount === null ? undefined : (a.policy as CesRequest['budgetPolicy']),
    budgetPreference: a.fee === 'amount' ? 'undecided' : (a.fee as CesRequest['budgetPreference']),
    preference: (a.preference || undefined) as CesRequest['preference'],
    density: (a.density || undefined) as CesRequest['density'],
  };
  // Validate the same effective targets and constraints that the result screen will read.
  const d=getDraft();
  normalizeRequest({...q, targets:d.targets, excludedActivities:d.excludedSessions,
    excludedCompanies:read<string[]>('excluded.'+cesVersion.editionId)??[],
    confirmedAccess:d.confirmedAccess,deniedAccess:d.deniedAccess});
  // Reopening the same survey must not invalidate a confirmed plan.
  const previous = read<{ request: CesRequest }>(key + '.submitted')?.request;
  if (previous?.requestId && JSON.stringify({ ...previous, requestId: q.requestId }) === JSON.stringify(q))
    q.requestId = previous.requestId;
  write(key + '.submitted', { request: q, summary });
  saveDraft({
    ...getDraft(),
    companyName: p.company,
    productName: items[q.primary.business!.item] ?? '',
    primaryNote: summary,
    visitDays: visitDays?.map((d) => ({ ...d, availStart: d.availStart!, availEnd: d.availEnd! })),
    date: visitDays?.[0]?.date ?? '',
    registrationDate: a.date,
    heldPass: q.heldPass === 'unknown' ? 'none' : q.heldPass,
  });
  markSubmitted();
}
export function prepareVisitExample() {
  if (surveyRequest()) return;
  const profile = plannerProfile()!;
  const answers = initial(profile);
  answers.goals = [{ ...aim(profile.businesses[0]!.id, 'trends'), categories: ['1|215'] }];
  answers.pass = 'none';
  // Keep the worked example reproducible outside the sales period.
  if (answers.date < ds.verifiedAt || answers.date > answers.windows[0]!.date) answers.date = ds.verifiedAt;
  write(key, answers);
  submit(answers, profile);
}

function picker(
  id: string,
  label: string,
  options: Labels,
  selected: string[],
  change: (s: string[]) => void,
  front: string[] = [],
) {
  const values = Object.keys(options);
  const ordered = [...new Set([...front.filter((k) => options[k]), ...values])];
  const subset = (ids: string[]) => Object.fromEntries(ids.map((k) => [k, options[k]!]));
  // Checked items keep their place while the full list is open, including after a search.
  const previous = document.getElementById(id + '-search') as HTMLInputElement | null;
  const expanded = !!previous?.closest('details')?.open;
  const visibleInputs = previous?.closest('fieldset')?.querySelectorAll<HTMLInputElement>(':scope > .ux-picks input');
  const visible = expanded && visibleInputs
    ? Array.from(visibleInputs, (input) => input.value).filter((value) => options[value])
    : selected;
  const shown = [...new Set([...ordered.slice(0, 5), ...visible])];
  const moreSelected = selected.filter((id) => !shown.includes(id)).map((id) => options[id]);
  const box = h('div', { class: 'ux-results' });
  const search = h('input', {
    type: 'search',
    placeholder: label + ' 검색',
    value: expanded ? previous?.value : '',
    id: id + '-search',
    'aria-label': label + ' 검색',
    oninput: render,
  });
  function render() {
    const query = search.value.toLowerCase().replace(/\s/g, '');
    const matches = ordered.filter(
      (k) => !shown.includes(k) && [options[k], k].join('').toLowerCase().replace(/\s/g, '').includes(query),
    );
    box.replaceChildren(
      matches.length
        ? picks(id, subset(matches), selected, change)
        : note('다른 검색어를 입력할 수 있습니다.'),
    );
  }
  const all = h(
    'details',
    {
      class: 'ux-expand',
      open: expanded,
      ontoggle: () => {
        if (all.open && !box.hasChildNodes()) render();
      },
    },
    h('summary', null, label + ' 전체 보기 · 검색'),
    search,
    box,
  );
  if (expanded) render();
  return group(
    fieldLabel(label, '복수 선택'),
    picks(id, subset(shown), selected, change),
    ordered.length > shown.length ? all : null,
    moreSelected.length ? note('추가 선택 · ' + moreSelected.join(', ')) : null,
  );
}
export const surveyView =
  (purpose: boolean, review=false): View =>
  (ctx) => {
    const p = plannerProfile()!;
    const primaryBusiness = p.businesses[0]!;
    const primaryItem = (imweb && primaryBusiness.description) || items[primaryBusiness.item]!;
    const cached = read<Answers>(key);
    const a =
      cached?.goals?.length &&
      Array.isArray(cached.windows) &&
      cached.goals.every((g) => p.businesses.some((b) => b.id === g.businessId))
        ? cached
        : initial(p);
    a.travel = {...freshVisit(), ...a.travel};
    a.tracks = receiptTracks(a.tracks);
    // Only roll a draft forward while registration is open. Never rewrite a saved plan.
    const passPurchased = () => a.pass === 'standard' || a.pass === 'premium';
    function refreshDate() {
      const today = registrationToday();
      if (passPurchased() || today > dates.at(-1)! || a.date >= today) return false;
      a.date = today;
      write(key, a);
      return true;
    }
    const dateChanged = refreshDate();
    if (!purpose && !a.goals[0]?.goal) return {title:'방문 목적',node:h('div'),afterMount:()=>ctx.navigate('/purpose', true)};
    if (review && (!a.pass || (!a.windows.length && !a.unknown)))
      return {title:'방문 조건',node:h('div'),afterMount:()=>ctx.navigate('/brief', true)};
    const error = h('p', { class: 'ux-error', role: 'alert', tabindex: -1 });
    const body = h('div', { class: 'ux-form' });
    const save = () => write(key, a);
    const ideaRefreshers=new Set<()=>void>();
    function update(partial: Partial<Answers>) {
      Object.assign(a, partial);
      save();
      draw();
    }
    function fail(msg: string) {
      error.textContent = msg;
      error.focus();
    }
    function retainDates(selected:readonly string[]) {
      const kept=a.travel.blockedTimes.filter(w=>selected.includes(w.date));
      if (kept.length!==a.travel.blockedTimes.length &&
          !window.confirm('해제한 날짜에 비워 둔 시간도 삭제됩니다. 계속하시겠습니까?')) {draw();return false;}
      a.travel.blockedTimes=kept;
      return true;
    }
    function conditions() {
      const dayGroup = (values: string[]) =>
        picks(
          'days',
          Object.fromEntries(values.map((d) => [d, dateNames[d]!])),
          a.windows.map((w) => w.date),
          (values) => {
            const dropped = a.windows.filter((w) => !values.includes(w.date));
            if (
              dropped.length &&
              getDraft().targets.some((t) => t.priority === 'must') &&
              !window.confirm('필수 방문이 일정에서 빠질 수 있습니다. 날짜를 해제하시겠습니까?')
            ) {
              draw();
              return;
            }
            const sorted = dates.filter((d) => values.includes(d));
            if (!retainDates(sorted)) return;
            update({
              unknown: false,
              windows: sorted.map((d) => a.windows.find((w) => w.date === d) ?? windowOf(d)),
            });
          },
        );
      const receipts = ds.activities.filter(
        (v) => v.facts.access.kind === 'separate-ticket' || v.facts.program?.externalFee != null,
      );
      const travel=travelFields(a.travel, daysFor(a), save, ()=>{save();draw();});
      return [
        questionRow(
          '방문 날짜',
          '여러 날짜를 선택할 수 있습니다. 시간은 라스베이거스 현지 기준입니다.',
          h('div', { class: 'ux-days' }, dayGroup(publicDays)),
          h(
            'div',
            { class: 'day-other' },
            picks('unknown', { unknown: '방문일 미정' }, a.unknown ? ['unknown'] : [], (v) =>
              retainDates([]) && update({ unknown: !!v.length, windows: [] }),
            ),
            h(
              'details',
              { class: 'ux-expand', open: a.windows.some((w) => !publicDays.includes(w.date)) },
              h('summary', null, '사전 행사 · 미디어 데이'),
              dayGroup(dates.filter((d) => !publicDays.includes(d))),
            ),
          ),
          a.unknown
            ? choice(
                'duration',
                '예상 방문 일수',
                labels(publicDays.map((_, i) => String(i + 1))),
                a.count,
                (s) => {
                  a.count = s;
                  save();
                },
                '미정 · 하루부터 추천',
                false,
              )
            : null,
          a.windows.map((w) => {
            const duration = presets[w.range] ?? [w.start, w.end];
            const change = (data: Partial<typeof w>) => {
              Object.assign(w, data);
              save();
              draw();
            };
            return h(
              'div',
              { class: 'ux-time' },
              choice(
                'hours-' + w.date,
                dateNames[w.date]!,
                { full: '종일', am: '오전', pm: '오후', custom: '직접 설정' },
                w.range,
                (v) => change({ range: v }),
              ),
              w.range === 'custom'
                ? h(
                    'div',
                    { class: 'ux-pair' },
                    textInput(
                      'start-' + w.date,
                      '시작',
                      w.start,
                      (s) => {
                        w.start = s;
                        save();
                      },
                      { type: 'time' },
                    ),
                    textInput(
                      'end-' + w.date,
                      '종료',
                      w.end,
                      (s) => {
                        w.end = s;
                        save();
                      },
                      { type: 'time' },
                    ),
                  )
                : w.range === 'full'
                  ? null
                  : note(duration.join(' – ')),
            );
          }),
        ),
        ...travel.slice(0,2),
        questionRow(
          '보유한 입장권',
          '이미 구매한 패스가 있으면 추가 비용만 계산합니다.',
          picks(
            'held',
            { none: '미구매', standard: 'Standard', premium: 'Premium', unknown: '확인 필요' },
            [a.pass],
            (v) => update({ pass: v[0]! }),
            true,
          ),
          a.pass === 'standard'
            ? h(
                'details',
                { class: 'ux-expand', open: !!a.tracks.length },
                h('summary', null, '보유한 유료 트랙'),
                note('영수증의 상품명과 같은 항목을 선택하십시오. CONNECTIONS Summit은 이전 등록명으로 따로 표시됩니다.'),
                picks('tracks', {
                  ...Object.fromEntries(ds.tracks.map(t => [t.id, t.name])),
                  [previousSummit]: previousSummit + ' (이전 등록명 · 적용 여부 확인 필요)',
                }, a.tracks, (v) => {
                  a.tracks = v;
                  save();
                }),
              )
            : null,
        ),
        questionRow(
          '1인 추가 입장 예산',
          '미국 달러 기준 · 항공료와 숙박비 제외',
          picks(
            'fee',
            {
              undecided: '추천을 보고 결정',
              basic: ['premium', 'standard'].includes(a.pass) ? '보유권 우선' : '기본권 수준 우선',
              flexible: '추가 지출 가능',
              amount: '금액 지정',
            },
            [a.fee],
            (v) => update({ fee: v[0]! }),
            true,
          ),
          a.fee === 'amount'
            ? h(
                'div',
                { class: 'ux-pair' },
                textInput(
                  'limit',
                  '금액 (USD)',
                  a.amount,
                  (s) => {
                    a.amount = s;
                    save();
                  },
                  { inputmode: 'decimal', placeholder: '0' },
                ),
                choice('policy', '적용 방식', { target: '희망액', limit: '절대 상한' }, a.policy, (s) => {
                  a.policy = s;
                  save();
                }),
              )
            : null,
        ),
        h(
          'details',
          {
            class: 'ux-expand',
            open: !!a.tickets.length || a.delegation !== 'none' || a.date !== registrationToday(),
          },
          h('summary', null, (passPurchased() ? '등록일' : '등록 예정일') + ' · 대표단 초청 · 별도 티켓'),
          h(
            'div',
            { class: 'ux-pair' },
            textInput(
              'registration',
              passPurchased() ? '입장권 등록일' : '등록 예정일',
              a.date,
              (s) => {
                a.date = s;
                save();
              },
              { type: 'date', min: passPurchased() ? undefined : registrationToday(), max: dates.at(-1), disabled: registrationToday() > dates.at(-1)! },
            ),
            choice(
              'delegation',
              '한국 대표단 초청',
              { none: '없음', reviewing: '검토 중', secured: '확보' },
              a.delegation,
              (s) => {
                a.delegation = s;
                save();
              },
            ),
          ),
          group(
            '구매한 별도 티켓',
            picks('tickets', Object.fromEntries(receipts.map((t) => [t.id, t.facts.title])), a.tickets, (v) => {
              a.tickets = v;
              save();
            }),
          ),
        ),
        note(a.date + ' 등록 기준'),
        mustVisits(),
        ...travel.slice(2),
      ];
    }
    function goal(g: Aim, i: number) {
      const b = businessOf(p, g);
      const origin = p.businesses.find((b) => b.id === g.businessId)!;
      const set = (partial: Partial<Aim>) => {
        if (imweb && ('products' in partial || 'custom' in partial || 'requiredUse' in partial)) g.explicitUse = true;
        if ('products' in partial || 'custom' in partial) {
          g.requiredUse = '';
          g.standard = '';
        }
        Object.assign(g, partial);
        save();
        draw();
      };
      const family = journeys[g.kind];
      const scope = purposeScope[g.goal];
      const targets = Object.entries(c.targets)
        .filter(([, v]) => (v.relatedProfileItems as readonly string[]).includes(b.item))
        .map(([k]) => k);
      const browse = c.sectorBrowse[b.sector as keyof typeof c.sectorBrowse];
      const auto = automatic(p, g);
      const topics = g.goal === 'trends' && g.kind!=='general',
        scout = g.goal === 'scout';
      const needsProduct = [
        'explore',
        'integrate',
        'validate',
        'buy',
        'supply',
        'compare',
        'distribute',
        'contract',
        'license',
        'co-develop',
      ].includes(g.goal);
      const sales = g.kind === 'sales';
      const chosen = auto && !g.custom ? [auto] : g.products;
      const standards = [
        ...new Set(
          capabilities
            .filter((cap) => cap.goal === g.goal && cap.products.some((id) => chosen.includes(id)))
            .flatMap((cap) => cap.standards ?? []),
        ),
      ];
      const uses = [
        ...new Set(
          capabilities
            .filter((cap) => cap.goal === g.goal && cap.products.some((id) => chosen.includes(id)))
            .flatMap((cap) => cap.uses ?? []),
        ),
      ];
      const showSettings = fieldSetting(g.goal, chosen);
      const currentUse = useCode(g.requiredUse || previousUse(b, g));
      const settings = imweb
        ? [
            ...uses,
            ...(showSettings ? ['P161', 'P053', 'P107'] : []),
            ...(showSettings && (b.sector === 'S08' || menus.byFamily['생산물'].some(id => id === b.item))
              ? menus.byFamily['생산물'] : []),
            ...(showSettings && Object.values(menus.bySector).some(s => s['운영'].some(id => id === b.item))
              ? [b.item] : []),
            ...(currentUse ? [currentUse] : []),
          ]
        : [...uses, ...p.businesses.flatMap(b => [b.item, ...b.otherItems]).filter(id => Object.hasOwn(items, id))];
      const environments = Object.fromEntries(settings.map(value => [useCode(value), useLabel(value)]));
      const canSpecifyUse = imweb ? settings.length > 0 : uses.length || chosen.some(id => c.fieldUseProducts.some(k => k === id));

      const ideas=h('div',{class:'visit-ideas'});
      const refreshIdeas=()=>{
        const suggestions=suggestVisit([a.travel.note,b.description,i===0?p.technology:''].filter(Boolean).join('\n'));
        const visitMarkets=suggestVisit(a.travel.note).markets;
        const suggest=(label:string, ids:string[], options:Labels, active:string[], apply:(k:string)=>void)=>{
          const valid=ids.filter(k=>Object.hasOwn(options,k)).slice(0,5);
          if(!valid.length)return null;
          return h('div',null,h('strong',null,label),h('div',{class:'idea-list'},
            valid.map(k=>h('button',{type:'button',id:'idea-'+i+'-'+label.replaceAll(' ', '-')+'-'+k,'aria-pressed':String(active.includes(k)),
              title:suggestions.reasons[k],onclick:()=>apply(k)}, options[k]))));
        };
        const toggle=(list:string[],key:string)=>list.includes(key)?list.filter(v=>v!==key):[...list,key];
        const matchedTopic=(id:string)=>c.exhibitorCategories[id as keyof typeof c.exhibitorCategories]?.official;
        const paired=suggestions.categories.filter(id=>suggestions.topics.includes(matchedTopic(id)) && !Object.hasOwn(c.filters,matchedTopic(id)));
        const both = paired.filter(id=>g.categories.includes(id) && g.topics.includes(matchedTopic(id)));
        const others=suggestions.topics.filter(k=>!paired.some(id=>matchedTopic(id)===k));
        const groups=[
          topics && suggest('전시와 발표 함께',paired,categories,both,id=>{
            const remove=both.includes(id);
            const next=(keys:string[],value:string)=>remove?keys.filter(k=>k!==value):[...new Set([...keys,value])];
            set({topics:next(g.topics,matchedTopic(id)),categories:next(g.categories,id)});
          }),
          needsProduct && suggest('관련 제품',suggestions.products,g.goal==='validate'?testOptions:products,chosen,
            k=>set({custom:true,products:toggle(chosen,k),undecided:false})),
          topics && suggest('발표 주제',others,topicLabels,g.topics,k=>set({topics:toggle(g.topics,k)})),
          (topics||scout) && suggest('전시 분야',suggestions.categories.filter(id=>!topics||!paired.includes(id)),categories,g.categories,k=>set({categories:toggle(g.categories,k)})),
          sales && suggest('목표 시장',visitMarkets,labels(markets),g.markets,k=>set({marketFree:false,markets:toggle(g.markets,k)})),
        ].filter((v):v is HTMLDivElement=>!!v);
        ideas.hidden=groups.length===0;
        ideas.replaceChildren(h('h3',null,'추천 분야'),note('선택한 항목을 방문안에 반영합니다.'),...groups);
      };
      const narrative=h('textarea',{id:'visit-note',rows:3,maxLength:600,value:a.travel.note,required:a.goals.some((goal) => goal.kind === 'custom'),
        placeholder:'예) 미국 물류센터에서 사용하는 운반 로봇과 휴머노이드의 작업 범위를 비교하고 싶습니다.',
        oninput:()=>{a.travel.note=narrative.value;save();ideaRefreshers.forEach(refresh=>refresh());}});
      ideaRefreshers.add(refreshIdeas);
      refreshIdeas();
      return h(
        'section',
        { class: 'ux-section' },
        i
          ? h(
              'div',
              { class: 'ux-goal-title' },
              h('h2', null, '추가 목적 ' + i),
              button('주목적으로 변경', () => update({ goals: [g, ...a.goals.filter((v) => v !== g)] })),
              button('삭제', () => update({ goals: a.goals.filter((v) => v !== g) })),
            )
          : null,
        p.businesses.length > 1
          ? choice(
              'biz-' + i,
              '대상 사업',
              Object.fromEntries(
                p.businesses.map((b, j) => [b.id, j + 1 + '. ' + sectors[b.sector] + ' · ' + items[b.item]]),
              ),
              g.businessId,
              (v) => set(aim(v, g.kind)),
            )
          : null,
        questionRow(
          i ? '목적 선택' : '주요 목적',
          i ? '' : '가장 중요한 목적을 먼저 선택하십시오. 다른 목적은 아래에서 추가할 수 있습니다.',
          picks('goal-' + i, purposes, [g.kind], (v) => set(aim(g.businessId, v[0])), true),
        ),
        family && Object.keys(family[1]).length > 1
          ? choice('sub-' + i, sales ? '만나고 싶은 상대' : '세부 목적', family[1] as Labels, g.goal, (k) =>
              set({ ...aim(g.businessId, g.kind), goal: k }),
            )
          : null,
        !i ? questionRow('방문 목표', '기업 정보와 작성하신 내용을 바탕으로 관련 분야를 제안합니다.',
          h('label', { class: 'ux-field' }, fieldLabel('현장에서 확인할 내용', a.goals.some((goal) => goal.kind === 'custom') ? '필수' : '선택'), narrative)) : null,
        scope ? note(scope) : null,
        g.kind==='general'?note('주요 전시와 발표를 폭넓게 둘러보는 일정을 제안합니다. 관심 분야가 있다면 방문 목적을 추가할 수 있습니다.'):null,
        ideas,
        needsProduct && origin.otherItems.length
          ? choice(
              'which-' + i,
              '이번 목적에 해당하는 자사 품목',
              Object.fromEntries([origin.item, ...origin.otherItems].map((k) => [k, items[k]!])),
              b.item,
              (id) => set({ item: id, products: [], custom: false, undecided: false, role: '' }),
            )
          : null,
        !imweb && needsProduct && origin.otherItems.length && b.roles.length > 1
          ? choice(
              'role-' + i,
              '이 품목에서 맡는 역할',
              Object.fromEntries(b.roles.map((k) => [k, roles[k]!])),
              g.role,
              (v) => set({ role: v }),
              '미정',
              false,
            )
          : null,
        needsProduct
          ? auto && !g.custom
            ? h(
                'div',
                { class: 'ux-summary' },
                (g.goal === 'validate' ? '시험 대상 · ' : imweb ? '대표 품목 · ' : '신청 품목 · ') + products[auto],
                button('대상 변경', () => set({ custom: true })),
              )
            : [
                picker(
                  'target-' + i,
                  g.goal === 'validate'
                    ? '시험 대상'
                    : g.goal === 'integrate'
                      ? '통합할 기술'
                      : sales
                        ? '판매할 품목'
                        : '탐색할 제품·기술',
                  g.goal === 'validate' ? testOptions : products,
                  g.products,
                  (x) => set({ products: x, undecided: false }),
                  targets,
                ),
                i && a.goals[0]!.products.length && g.goal !== 'validate'
                  ? button('앞의 품목 사용', () =>
                      set({ products: [...a.goals[0]!.products], undecided: false }),
                    )
                  : null,
                picks(
                  'undecided-' + i,
                  { unknown: '목록에 없음 · 미정' },
                  g.undecided ? ['unknown'] : [],
                  (v) => set({ undecided: !!v.length, products: [] }),
                ),
                g.undecided
                  ? note('제품에 맞는 기업을 확인하기 어렵습니다. 산업 동향을 추가로 살펴볼 수 있습니다.')
                  : null,
              ]
          : null,
        standards.length
          ? choice(
              'standard-' + i,
              fieldLabel('기술 규격 제한', '선택'),
              labels(standards),
              g.standard,
              (v) => set({ standard: v }),
              '규격 제한 없음',
              false,
            )
          : null,
        canSpecifyUse
          ? choice(
              'use-' + i,
              fieldLabel(imweb ? '적용 환경' : '제품 사용 환경', '선택'),
              environments,
              currentUse,
              (v) => set({ requiredUse: v }),
              imweb ? '환경 제한 없음' : '신청 정보 기준',
              false,
            )
          : null,
        sales
          ? [
              picker('market-' + i, '목표 시장', labels(markets), g.markets, (v) =>
                set({ markets: v, marketFree: false }),
              ),
              picks('marketFree-' + i, { free: '지역 제한 없음' }, g.marketFree ? ['free'] : [], (v) =>
                set({ marketFree: !!v.length, markets: [] }),
              ),
            ]
          : null,
        topics
          ? picker('topic-' + i, '발표 주제', topicLabels, g.topics, (v) => set({ topics: v }), [
              ...(browse?.topics ?? []),
            ])
          : null,
        topics || scout
          ? picker('category-' + i, '전시 분야', categories, g.categories, (v) => set({ categories: v }), [
              ...(browse?.categoryIds ?? []),
            ])
          : null,
        topics && !g.topics.length && !g.categories.length && ['custom','innovation'].includes(g.kind)
          ? note('선택한 주제나 분야가 없으면 산업 전반을 살펴봅니다.')
          : topics && !g.topics.length && !g.categories.length && browse
          ? note('선택하지 않으면 ' + sectors[b.sector] + ' 분야를 기준으로 추천합니다.')
          : scout
            ? note('선택하지 않으면 분야 제한 없이 스타트업을 찾습니다.')
            : null,
      );
    }
    function summaryPanel() {
      const rows=(lines:[string,string][])=>h('dl',{class:'intake-review'},lines.filter(([,value])=>value).map(([label,value])=>[
        h('dt',null,label),h('dd',null,value)]));
      const goalLines=a.goals.map((g,index):[string,string]=>{
        const v=intent(p,g);
        const fields=v.useSector?c.sectorBrowse[v.business!.sector as keyof typeof c.sectorBrowse]:undefined;
        return [index?'추가 목적 '+index:'주요 목적',[
          purposes[g.kind],journeys[g.kind]![1][v.goal]!==purposes[g.kind]?journeys[g.kind]![1][v.goal]:null,
          p.businesses.length>1?items[businessOf(p,g).item]:null,
          ...(v.products??[]).map(k=>products[k]), g.undecided?'제품 미정':'',
          ...(fields?.topics??v.topics??[]).filter(k=>!fields||!Object.hasOwn(c.filters,k)).map(k=>'발표 · '+topicLabels[k]),
          ...(fields?.categoryIds??v.categories??[]).map(k=>'전시 · '+categories[k]),
          ...(v.markets??[]),g.marketFree?'지역 제한 없음':'',v.standard,useLabel(v.requiredUse || previousUse(businessOf(p,g),g))
        ].filter(Boolean).join(' · ')];
      });
      const days=daysFor(a);
      const ctxInfo=validatedContext(a.travel,days);
      const travelSummary = contextRows(ctxInfo.visitContext,ctxInfo.blockedTimes);
      const tickets=a.tickets.map(id=>receiptsName(id)).join(' · ');
      return [
        questionRow('추천 방향','선택한 목적과 분야를 기준으로 부스와 프로그램을 찾습니다.',
          rows([['기업',p.company],['대표 품목', imweb ? primaryItem : ''],...goalLines,...travelSummary.filter(([label])=>label==='방문 목표')]),
          button('방문 목적·분야 수정',()=>ctx.navigate('/purpose'))),
        questionRow('방문 조건','라스베이거스 현지 시각 기준입니다.',rows([
          ['방문일',a.unknown?'미정 · '+(a.count||'1')+'일 제안':a.windows.map(w=>dateNames[w.date]+' '+({full:'종일',am:'오전',pm:'오후'}[w.range]??w.start+'–'+w.end)).join(' / ')],
          ...travelSummary.filter(([label])=>label!=='방문 목표'),
          ['입장권',({standard:'Standard 보유',premium:'Premium 보유',unknown:'보유 여부 확인 필요',none:'미구매'} as Labels)[a.pass]!],
          ['추가 티켓',tickets],['유료 트랙',a.pass==='standard'?a.tracks.join(' · '):''],
          ['대표단 초청',({none:'없음',reviewing:'검토 중',secured:'확보'} as Labels)[a.delegation]!],
          ['1인 입장 예산',a.fee==='amount'?a.amount+' USD · '+(a.policy==='limit'?'절대 상한':'희망액'):a.fee==='basic'?'기본권·보유권 우선':a.fee==='flexible'?'추가 지출 가능':'추천 후 결정'],
          ['방문 방식',[({booth:'부스 위주',session:'발표 위주',balanced:'균형 있게'} as Labels)[a.preference],({highlights:'주요 방문 위주',variety:'다양한 방문 위주'} as Labels)[a.density]].filter(Boolean).join(' · ')||'추천에 맡기기'],
          ['직접 선택',getDraft().targets.map(t=>destinationLabel(t)+(t.priority==='must'?' (필수)':'')).join(' / ')],
        ]),button('일정·예산 수정',()=>ctx.navigate('/brief'))),
        preparation(a.date,days),
      ];
    }
    const consent = imweb && review ? reviewConsent() : null;
    function record() {
      if (!consent) return;
      const b = p.businesses[0]!;
      const rows = Array.from(body.querySelectorAll('dl.intake-review dt'),
        dt => dt.textContent + ' · ' + dt.nextElementSibling?.textContent);
      recordSurvey(consent.input.checked, [
        '사업 분야 · ' + sectors[b.sector],
        ...rows,
      ].join('\n'));
    }
    function receiptsName(id:string) {return ds.activities.find(t=>t.id===id)?.facts.title??'행사 정보 확인 필요';}
    function draw() {
      refreshDate();
      ideaRefreshers.clear();
      body.dataset.questions = purpose ? 'purpose' : 'conditions';
      error.textContent = '';
      restoreFocus(() =>
        body.replaceChildren(
          ...(review ? summaryPanel() : purpose
            ? [
                ...a.goals.map(goal),
                button('방문 목적 추가', () => {
                  update({ goals: [...a.goals, aim(p.businesses[0]!.id)] });
                  body
                    .querySelector<HTMLInputElement>('input[name="goal-' + (a.goals.length - 1) + '"]')
                    ?.focus();
                }),
                h(
                  'details',
                  { class: 'ux-expand', open: !!(a.preference || a.density) },
                  h('summary', null, '방문 방식 조정'),
                  h(
                    'div',
                    { class: 'ux-pair' },
                    choice(
                      'preference',
                      '선호 활동',
                      { booth: '부스 위주', session: '발표 위주', balanced: '균형 있게' },
                      a.preference,
                      (s) => {
                        a.preference = s;
                        save();
                      },
                      '추천에 맡기기',
                      false,
                    ),
                    choice(
                      'density',
                      '방문 밀도',
                      { highlights: '주요 방문 위주', variety: '다양한 방문 위주' },
                      a.density,
                      (s) => {
                        a.density = s;
                        save();
                      },
                      '추천에 맡기기',
                      false,
                    ),
                  ),
                ),
              ]
            : conditions()),
        ),
      );
    }
    if (review) {
      try{validatedContext(a.travel,daysFor(a));}
      catch{return {title:'방문 조건',node:h('div'),afterMount:()=>ctx.navigate('/brief', true)};}
    }
    draw();
    const title = review ? '참관 계획 확인' : purpose ? '방문 목적' : '방문 조건';
    const example = getActiveSlot() !== 'own';
    const savedAppointments = getDraft().targets;
    const companyTargets = new Map(
      CES_COMPANY_CATALOG.registrations
        .flatMap((c) => visitChoices(c.id))
        .map((v) => [v.id, v.companyName + ' · ' + v.label]),
    );
    const summary = savedAppointments.length
      ? h(
          'details',
          { class: 'ux-expand' },
          h('summary', null, '직접 선택한 활동 ' + savedAppointments.length + '건'),
          savedAppointments.map((t) =>
            note(
              (companyTargets.get(t.refId) ??
                ds.activities.find((a) => a.id === t.refId)?.facts.title ??
                '방문 전 확인') + (t.priority === 'must' ? ' · 필수' : ''),
            ),
          ),
          button('직접 선택 해제', () => {
            saveDraft({ ...getDraft(), targets: [] });
            write('ces2027.manual', false);
            write('ces2027.externalWindows', []);
            ctx.rerender();
          }),
        )
      : null;
    function proceed() {
      if (registrationToday() > dates.at(-1)!) return fail('CES 2027 등록 기간이 종료되었습니다.');
      if (refreshDate() && review) {
        draw();
        return fail('현지 날짜가 바뀌어 등록 예정일을 갱신했습니다. 등록 조건을 다시 확인하십시오.');
      }
      for (const g of a.goals) {
        if (!g.goal) return fail('방문 목적과 세부 목적을 선택하십시오.');
        if (
          [
            'explore',
            'integrate',
            'validate',
            'buy',
            'supply',
            'compare',
            'distribute',
            'contract',
            'license',
            'co-develop',
          ].includes(g.goal) &&
          !g.undecided &&
          !intent(p, g).products?.length
        )
          return fail('제품·기술 또는 미정을 선택하십시오.');
        if (g.kind === 'sales' && !g.marketFree && !g.markets.length)
          return fail('목표 시장 또는 지역 제한 없음을 선택하십시오.');
        if (g.goal === 'trends' && !intent(p, g).useSector && !intent(p,g).topics?.length && !g.categories.length)
          return fail('관심 주제나 전시 분야를 선택하십시오.');
      }
      if (a.goals.some(g=>g.kind==='custom') && !a.travel.note.trim()) return fail('기타 방문 목적을 입력하십시오.');
      if (purpose) {
        save();
        setStep(2);
        ctx.navigate('/brief');
        return;
      }
      if (a.unknown && !a.count) a.count='1';
      if (!a.windows.length && !a.unknown) return fail('방문일이나 방문일 미정을 선택하십시오.');
      if (!a.pass) return fail('보유한 입장권을 선택하십시오.');
      if (a.pass === 'standard' && ds.tracks.filter(t => a.tracks.includes(t.id)).length >= 3)
        return fail('유료 트랙이 3개 이상이면 Premium 전환 여부를 확인하십시오.');
      if (a.windows.some((w) => w.date < a.date)) return fail('입장권 등록일과 방문일의 순서를 확인하십시오.');
      if (a.windows.some((w) => w.range === 'custom' && w.start >= w.end))
        return fail('종료 시각은 시작 시각보다 늦어야 합니다.');
      if (a.fee === 'amount' && parseUsd(a.amount).value === null)
        return fail('1인 입장 예산을 0 이상의 금액으로 입력하십시오.');
      try {
        validatedContext(a.travel,daysFor(a));
        save();
        if (!review) {ctx.navigate('/review');return;}
        submit(a,p);
        if (imweb) record();
      } catch (err) {
        return fail(
          err instanceof Error
            ? err.message.replace(/^[A-Za-z]+ · /, '').replace(/ (?:CES27-|ces27-|session-|booth-)\S+$/, '')
            : '입력 내용을 다시 확인하십시오.',
        );
      }
      ctx.navigate('/recommend');
    }
    const message = takeFlash();
    return {
      title,
      node: h(
        'section',
        { class: 'planner-form survey-wrap' },
        plannerHeading(
          h('h1', { class: 'step-title' }, title),
          p.company || 'CES 2027',
          h(
            'p',
            { class: 'step-q' },
            review ? '추천을 받기 전에 목적과 일정을 확인하십시오.' : purpose ? 'CES에서 어떤 성과를 원하십니까?' : '방문일과 입장 예산을 설정합니다.',
          ),
          imweb && purpose ? h('div', {class:'profile-edit'},
            primaryBusiness.item !== 'undecided' && h('span', null, primaryItem),
            button('기업 정보 설정', () => ctx.navigate('/apply'))) :
          imweb && p.businesses[0]!.item === 'undecided' && p.businesses[0]!.sector === 'other' ? null :
          h(
            'span',
            { class: 'applicant-product' },
            p.businesses.length > 1
              ? '신청 사업 ' + p.businesses.length + '개'
              : [sectors[primaryBusiness.sector], primaryItem].join(' · '),
          ),
        ),
        h(
          'div',
          { class: 'wrap survey-body' },
          dateChanged ? h('p', { role: 'status' }, '지난 등록 예정일을 라스베이거스 현지의 오늘 날짜로 변경했습니다.') : null,
          message ? h('p', { role: 'status' }, message) : null,
          !review && (!purpose || imweb) && savedAppointments.some(t=>t.priority!=='must') ? summary : null,
          h(
            'form',
            {
              class: 'ux-form',
              onsubmit: (e: Event) => {
                e.preventDefault();
                proceed();
              },
            },
            body,
            consent?.node,
            error,
            h(
              'div',
              { class: 'ux-form-actions' },
              imweb && purpose ? null : button(review ? '이전 단계' : purpose ? (example ? '행사 소개' : '신청 내역') : '방문 목적 수정', () =>
                ctx.navigate(review ? '/brief' : purpose ? (example ? '/' : '/apply') : '/purpose'),
              ),
              h(
                'button',
                { class: 'btn btn-primary', type: 'submit' },
                review ? (isSubmitted() ? '방문안 다시 계산' : '추천 방문안 보기') : purpose ? '다음 단계 · 방문 조건' : '입력 내용 확인',
              ),
            ),
          ),
          planTools(ctx),
        ),
      ),
    };
  };

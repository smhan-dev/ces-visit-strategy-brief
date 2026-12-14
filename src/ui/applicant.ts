import { menus } from '../data/profileMenus.js';
import { profileVocabulary as v } from '../headless/profile.js';
import { read, write } from '../store.js';
import { button, choice, group, labels, note, picks, restoreFocus, textInput, type Labels } from './input.js';
import { h } from './dom.js';
export const items: Labels = { ...v.items, ...v.exceptionOptions.item },
  sectors: Labels = { ...v.sectors, ...v.exceptionOptions.sector },
  roles: Labels = v.roles;
const questions: Record<string, { question: string; family: string }> = menus.roles;
const families: Record<string, string[]> = menus.byFamily;
const branches: Record<string, Record<string, string[]>> = menus.bySector;
const refine: Record<string, string[]> = menus.refine;
const roleList = Object.keys(roles);
const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, '');
const mapItems = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, items[id]!]));
export function suggestions(sector: string, roles: string[], query = '', firstPage = false) {
  const key = normalize(query);
  if (key)
    return [
      ...new Set([
        ...Object.keys(v.items).filter((k) => normalize(items[k]!).includes(key)),
        ...Object.entries(menus.search)
          .filter(([name]) => normalize(name).includes(key))
          .flatMap(([, ids]) => ids),
      ]),
    ];
  const sectorMenu = branches[sector];
  const selected = roleList.filter((k) => roles.includes(k) && k !== 'R15');
  const groups = selected.length
    ? [...new Set(selected.map((k) => questions[k]!.family))].map(
        (f) => families[f] ?? sectorMenu?.[f] ?? Object.values(branches).flatMap((s) => s[f] ?? []),
      )
    : Object.values(sectorMenu ?? {});
  const ids = Array.from({ length: Math.max(0, ...groups.map((g) => g.length)) }, (_, i) =>
    groups.flatMap((g) => (g[i] ? [g[i]!] : [])),
  ).flat();
  if (firstPage) return [...new Set(ids)].slice(0, menus.maxInitial);
  return [
    ...new Set([
      ...ids,
      ...menus.extra.filter(([s, r]) => s === sector && roles.includes(r!)).map((row) => row[2]!),
      ...Object.values(sectorMenu ?? {}).flat(),
      ...Object.keys(v.items),
    ]),
  ];
}
export function business(sector = '', roles: string[] = []) {
  return {
    id: crypto.randomUUID(),
    sector,
    roles,
    item: '',
    otherItems: [] as string[],
    production: '',
    related: [] as string[],
  };
}
export function blank(company = '', email = '', memo = '') {
  return {
    company,
    email,
    memo,
    person: '',
    job: '',
    businesses: [business()],
    stage: '',
    website: '',
    overseas: '',
  };
}
export type Profile = ReturnType<typeof blank>;
export const profileKey = 'ces2027.applicationDraft';
export function draftProfile() {
  const p = read<Profile>(profileKey);
  return p?.businesses?.length &&
    Array.isArray(p.businesses) &&
    p.businesses.every(
      (b) => b && Array.isArray(b.roles) && Array.isArray(b.otherItems) && Array.isArray(b.related),
    )
    ? p
    : null;
}
export function facts(p: Profile, edit?: (id: string) => void) {
  const row = (key: string, value: string, id: string) => [
    h('dt', null, key),
    h('dd', null, value, edit ? button('수정', () => edit(id)) : null),
  ];
  return h(
    'dl',
    { class: 'application-receipt profile-facts' },
    row('기업명', p.company, 'apply-company'),
    row('신청자', p.person, 'apply-person'),
    row('업무 이메일', p.email, 'apply-email'),
    row('담당 업무', p.job, 'apply-job'),
    p.businesses.map((b, i) =>
      row(
        i ? '추가 사업 ' + i : '주력 사업',
        [
          [b.sector, ...b.related].map((k) => sectors[k]).join(' · '),
          b.roles.map((r) => roles[r]).join(' · '),
          [b.item, ...b.otherItems].map((k) => items[k]).join(' · '),
          b.production,
        ]
          .filter(Boolean)
          .join('\n'),
        'sector-' + i,
      ),
    ),
    row('사업화 단계', p.stage, 'stage'),
    [p.website, p.overseas, p.memo].some(Boolean)
      ? row('추가 자료', [p.website, p.overseas, p.memo].filter(Boolean).join('\n'), 'website')
      : null,
  );
}
export function profileForm(
  p: Profile,
  companyStep: boolean,
  changeStep: (company: boolean) => void,
  review: () => void,
  focus?: string,
) {
  const save = () => write(profileKey, p);
  const businesses = h('div', { class: 'ux-businesses' });
  const error = h('p', { role: 'alert', class: 'ux-error', tabindex: -1 });
  function draw() {
    save();
    restoreFocus(() =>
      businesses.replaceChildren(
        ...p.businesses.map((b, i) => {
          const set = (partial: Partial<typeof b>) => {
            Object.assign(b, partial);
            draw();
          };
          const first = suggestions(b.sector, b.roles);
          const visible = suggestions(b.sector, b.roles, '', true);
          const coreRoles = ['R01', 'R02', 'R03', 'R04', 'R06', 'R08'];
          const initialRoles = [...new Set([...coreRoles, ...b.roles])];
          const roleOptions = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, roles[id]!]));
          const onRoles = (x: string[]) =>
            set({ roles: x, production: x.includes('R02') ? b.production : '' });
          const detail = refine[b.item] ?? [];
          const list = h('div', { class: 'ux-results' });
          const search = h('input', {
            id: 'search-' + i,
            type: 'search',
            placeholder: '품목명 검색',
            'aria-label': '전체 품목 검색',
            oninput: () => refresh(),
          });
          function refresh() {
            const ids = search.value.trim() ? suggestions(b.sector, b.roles, search.value) : first;
            list.replaceChildren(
              ...ids.map((k) =>
                button(items[k]!, () => {
                  set({ item: k, otherItems: b.otherItems.filter((id) => id !== k) });
                  document.getElementById('offering-' + i)?.focus();
                }),
              ),
            );
            if (!ids.length) list.append(note('일치하는 품목이 없습니다. 목록에 없음을 선택할 수 있습니다.'));
          }
          const multi = b.roles.length > 1;
          const extra = h(
            'details',
            {
              class: 'ux-expand',
              ontoggle: () => {
                if (extra.open) refresh();
              },
            },
            h('summary', null, '다른 품목 찾기'),
            search,
            list,
          );
          const single = b.roles[0] ?? '';
          const offer = h(
            'section',
            { id: 'offering-' + i, tabindex: -1 },
            group(
              !multi && questions[single]
                ? questions[single]!.question
                : '대표 제품이나 서비스는 무엇입니까?',
              picks(
                'item-' + i,
                {
                  ...mapItems(
                    [
                      ...new Set([...(b.item && Object.hasOwn(v.items, b.item) ? [b.item] : []), ...visible]),
                    ].slice(0, menus.maxInitial),
                  ),
                  ...v.exceptionOptions.item,
                },
                [b.item],
                ([id]) => set({ item: id!, otherItems: [] }),
                true,
              ),
              extra,
              detail.length
                ? choice(
                    'refine-' + i,
                    '세부 품목',
                    mapItems(detail),
                    '',
                    (id) => id && set({ item: id }),
                    '선택 사항',
                    false,
                  )
                : null,
              Object.hasOwn(v.items, b.item)
                ? [
                    ...b.otherItems.map((x, j) =>
                      h(
                        'div',
                        { class: 'ux-inline' },
                        choice(
                          'other-' + i + '-' + j,
                          '추가 품목',
                          mapItems(
                            first.filter((k) => k !== b.item && (k === x || !b.otherItems.includes(k))),
                          ),
                          x,
                          (k) => {
                            b.otherItems[j] = k;
                            save();
                          },
                        ),
                        button('삭제', () => set({ otherItems: b.otherItems.filter((_, idx) => idx !== j) })),
                      ),
                    ),
                    button('품목 추가', () => set({ otherItems: [...b.otherItems, ''] })),
                  ]
                : null,
            ),
          );
          return h(
            'section',
            { class: 'ux-section' },
            h(
              'h2',
              null,
              i ? '추가 사업 ' + i : '기업 특성',
              i
                ? button('사업 삭제', () => {
                    p.businesses.splice(i, 1);
                    draw();
                  })
                : null,
            ),
            choice('sector-' + i, '주력 사업 분야', sectors, b.sector, (k) =>
              set({ sector: k, item: '', otherItems: [], related: b.related.filter((s) => s !== k) }),
            ),
            b.sector
              ? h(
                  'details',
                  { class: 'ux-expand', open: b.related.length > 0 },
                  h('summary', null, '관련 분야 추가'),
                  picks(
                    'related-' + i,
                    Object.fromEntries(Object.entries(v.sectors).filter(([s]) => s !== b.sector)),
                    b.related,
                    (x) => set({ related: x }),
                  ),
                )
              : null,
            group(
              '사업 역할 · 복수 선택',
              picks('roles-' + i, roleOptions(initialRoles), b.roles, onRoles),
              h(
                'details',
                { class: 'ux-expand' },
                h('summary', null, '그 밖의 역할 · 유통, 투자, 연구 등'),
                picks(
                  'roles-' + i,
                  roleOptions(roleList.filter((k) => !initialRoles.includes(k))),
                  b.roles,
                  onRoles,
                ),
              ),
            ),
            b.roles.includes('R02')
              ? choice(
                  'production-' + i,
                  '생산 대상',
                  labels(menus.detailWhenNeeded.manufactureFor),
                  b.production,
                  (k) => {
                    b.production = k;
                    save();
                  },
                )
              : null,
            b.sector && b.roles.length
              ? offer
              : note('분야와 역할을 선택하면 관련 제품·서비스가 표시됩니다.'),
          );
        }),
      ),
    );
  }
  if (companyStep) draw();
  const form = h(
    'form',
    {
      class: 'ux-form',
      onsubmit: (e: SubmitEvent) => {
        e.preventDefault();
        p.company = p.company.trim();
        p.person = p.person.trim();
        if (!p.company || !p.person) {
          error.textContent = '기업명과 신청자 성명을 입력하십시오.';
          document.getElementById(p.company ? 'apply-person' : 'apply-company')?.focus();
          return;
        }
        if (!companyStep) {
          save();
          changeStep(true);
          return;
        }
        const bad = p.businesses.findIndex((b) => !b.roles.length || !b.item);
        if (bad >= 0) {
          error.textContent = '사업별로 역할과 대표 품목을 선택하십시오.';
          businesses.children[bad]
            ?.querySelector<HTMLInputElement>(
              p.businesses[bad]!.roles.length ? '[name^=item-]' : '[name^=roles-]',
            )
            ?.focus();
          return;
        }
        save();
        review();
      },
    },
    !companyStep
      ? h(
          'section',
          { class: 'ux-section personal-section' },
          h('h2', null, '기업 및 신청자'),
          h(
            'div',
            { class: 'ux-pair' },
            textInput(
              'apply-company',
              '기업명',
              p.company,
              (s) => {
                p.company = s;
                save();
              },
              { maxLength: 60 },
            ),
            textInput('apply-person', '신청자 성명', p.person, (s) => {
              p.person = s;
              save();
            }),
            textInput(
              'apply-email',
              '업무 이메일',
              p.email,
              (s) => {
                p.email = s;
                save();
              },
              { type: 'email', maxLength: 180, placeholder: 'name@example.com' },
            ),
            choice(
              'apply-job',
              '담당 업무',
              labels([
                '대표·경영',
                '사업개발·영업',
                '연구개발·기술',
                '전략·기획',
                '구매·조달',
                '투자',
                '기타',
              ]),
              p.job,
              (k) => {
                p.job = k;
                save();
              },
            ),
          ),
        )
      : [
          businesses,
          button('다른 사업 추가', () => {
            const b = p.businesses[0]!;
            p.businesses.push(business(b.sector, [...b.roles]));
            draw();
            document.getElementById('sector-' + (p.businesses.length - 1))?.focus();
          }),
          choice(
            'stage',
            '주력 사업의 사업화 단계',
            labels(['연구개발', '시제품 완성', '고객 실증', '출시·매출 발생', '사업 확장', '해당 없음']),
            p.stage,
            (k) => {
              p.stage = k;
              save();
            },
          ),
          h(
            'details',
            { class: 'ux-expand', open: focus === 'website' || !!(p.website || p.overseas || p.memo) },
            h('summary', null, '추가 자료 · 선택'),
            textInput(
              'website',
              '홈페이지 또는 소개서 주소',
              p.website,
              (k) => {
                p.website = k;
                save();
              },
              { type: 'url', maxLength: 300, required: false },
            ),
            choice(
              'overseas',
              '해외 진출 현황',
              labels(['국내 중심', '해외 진출 준비', '해외 실증·협의', '해외 매출', '해외 거점 운영 중']),
              p.overseas,
              (k) => {
                p.overseas = k;
                save();
              },
              '선택 사항',
              false,
            ),
            textInput(
              'memo',
              '기타 설명',
              p.memo,
              (k) => {
                p.memo = k;
                save();
              },
              { maxLength: 400, required: false },
            ),
          ),
        ],
    error,
    h(
      'div',
      { class: 'ux-form-actions' },
      companyStep ? button('이전 단계', () => changeStep(false)) : null,
      h(
        'button',
        { type: 'submit', class: 'btn btn-primary' },
        companyStep ? '신청 내용 확인' : '기업 특성 입력',
      ),
    ),
  );
  if (focus) queueMicrotask(() => document.getElementById(focus)?.focus());
  return form;
}

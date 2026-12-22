import { serverMode } from '../api/client.js';
import { jobOptions, profileChoices, type Profile } from '../api/contracts.js';
import { suggestVisit } from '../data/visitSuggestions.js';
import { menus } from '../data/profileMenus.js';
import { profileVocabulary as v } from '../headless/profile.js';
import { read, write } from '../store.js';
import { button, choice, fieldLabel, group, labels, note, picks, restoreFocus, textInput, type Labels } from './input.js';
import { h, type Child } from './dom.js';
import { websiteSuggestion } from './websiteSuggestion.js';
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
export function blank(company = '', email = '', memo = ''):Profile {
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
export type { Profile } from '../api/contracts.js';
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
    h('dd', null, value, edit && !(serverMode && id === 'apply-email') ? h('button', { type: 'button', class: 'text-action', 'aria-label': key + ' 수정', onclick: () => edit(id) }, '수정') : null),
  ];
  return h(
    'dl',
    { class: 'application-receipt profile-facts' },
    row('기업명', p.company, 'apply-company'),
    p.englishName ? row('영문 기업명', p.englishName, 'apply-english-name') : null,
    row('신청자', p.person, 'apply-person'),
    row('업무 이메일', p.email, 'apply-email'),
    row('담당 업무', p.job, 'apply-job'),
    p.position ? row('소속 부서·직책', p.position, 'apply-position') : null,
    p.phone ? row('연락처', p.phone, 'apply-phone') : null,
    p.businesses.map((b, i) =>
      row(
        i ? '추가 사업 ' + i : '주력 사업',
        [
          b.description,
          [b.sector, ...b.related].map((k) => sectors[k]).join(' · '),
          b.roles.map((r) => roles[r]).join(' · '),
          [b.item, ...b.otherItems].map((k) => items[k]).join(' · '),
          b.production,
        ]
          .filter(Boolean)
          .join('\n'),
        'description-' + i,
      ),
    ),
    row('사업화 단계', p.stage, 'stage'),
    p.customerGroups?.length ? row('주요 고객군', p.customerGroups.join(' · '), 'customer-groups') : null,
    p.website ? row('홈페이지 또는 소개서 링크', p.website, 'website') : null,
    p.technology ? row('핵심 기술과 경쟁력', p.technology, 'technology') : null,
    p.regions ? row('주요 사업 지역', p.regions, 'regions') : null,
    p.overseas ? row('해외 진출 현황', p.overseas, 'overseas') : null,
    p.memo ? row('기타 참고 사항', p.memo, 'memo') : null,
  );
}
function descriptionField(
  id: string,
  label: Child,
  value: string | undefined,
  update: (value: string) => void,
  maxLength: number,
  required: boolean,
) {
  const field = h('textarea', {
    id, value: value ?? '', rows: 3, maxLength, required,
    placeholder: required ? '어떤 고객에게 어떤 제품이나 서비스를 제공하는지 간략히 작성하십시오.' : undefined,
    oninput: () => update(field.value),
  });
  return h('label', { class: 'ux-field' }, label, field);
}

export function profileForm(
  p: Profile,
  companyStep: boolean,
  changeStep: (company: boolean) => void,
  review: () => void,
  focus?: string,
  verifiedSave?: () => void,
) {
  const save = verifiedSave ?? (() => write(profileKey, p));
  const businesses = h('div', { class: 'ux-businesses' });
  const error = h('p', { role: 'alert', class: 'ux-error', tabindex: -1 });
  let websiteText = '';
  let refreshMainSuggestions = () => {};
  const websiteResult = h('div', { class: 'application-website-result' });
  const websiteHelp = h('p', { class: 'ux-hint', role: 'status' });
  const websitePanel = companyStep ? h(
    'div',
    { class: 'application-website' },
    textInput('website', fieldLabel('홈페이지 또는 소개서 링크', '선택'), p.website, (value) => {
      p.website = value;
      websiteText = '';
      websiteResult.replaceChildren();
      websiteHelp.textContent = '';
      save();
      refreshMainSuggestions();
    }, { type: 'url', autocomplete: 'url', maxLength: 300, required: false, placeholder: 'https://example.com', pattern: 'https?://.+' }),
    websiteSuggestion(() => p.website, (summary) => {
      websiteText = summary.trim();
      refreshMainSuggestions();
      if (!websiteText) {
        websiteHelp.textContent = '';
        websiteResult.replaceChildren();
        return;
      }
      websiteHelp.textContent = '회사 소개 문구를 분류 제안에 반영했습니다.';
      websiteResult.replaceChildren(button('주력 사업 설명에 추가', () => {
        const main = p.businesses[0]!;
        const current = main.description?.trim();
        const text = current?.endsWith(websiteText)
          ? current
          : [current, websiteText].filter(Boolean).join('\n\n');
        if (text.length > 500) {
          websiteHelp.textContent = '사업 설명은 500자까지 입력할 수 있습니다. 필요한 부분을 직접 옮겨 적을 수 있습니다.';
          return;
        }
        main.description = text;
        draw();
        document.getElementById('description-0')?.focus();
      }));
    }),
    websiteResult,
    websiteHelp,
  ) : null;

  const expandedRoles = new Map<string, boolean>();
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
          if (Object.hasOwn(v.items, b.item) && !visible.includes(b.item)) visible.push(b.item);
          const coreRoles = ['R01', 'R02', 'R03', 'R04', 'R06', 'R08'];
          const otherRoles = roleList.filter((id) => !coreRoles.includes(id));
          const roleOptions = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, roles[id]!]));
          const onRoles = (x: string[]) =>
            set({ roles: x, production: x.includes('R02') ? b.production : '' });
          const onSector = (sector: string) => set({ sector, related: b.related.filter((id) => id !== sector) });
          const onItem = (item: string) => set({
            item,
            otherItems: Object.hasOwn(v.items, item) ? b.otherItems.filter((id) => id !== item) : [],
          });
          const suggestionPanel = h('section', { class: 'application-suggestions', id: 'suggestions-' + i, tabindex: -1 });
          function refreshSuggestions() {
            const context = [i === 0 ? websiteText : '', b.description].filter(Boolean).join('\n').trim();
            suggestionPanel.hidden = !context;
            if (!context) { suggestionPanel.replaceChildren(); return; }
            const suggested = suggestVisit(context);
            const options = (
              label: string,
              ids: string[],
              vocabulary: Labels,
              selected: string[],
              select: (id: string) => void,
            ) => {
              const matches = [...new Set(ids)].filter((id) => Object.hasOwn(vocabulary, id));
              if (!matches.length) return null;
              const list = (codes: string[]) => h('ul', null, codes.map((id) => h('li', null,
                  h('button', {
                    id: `suggest-${i}-${id}`,
                    type: 'button', class: 'text-action',
                    'aria-pressed': String(selected.includes(id)), onclick: () => select(id),
                    title: suggested.reasons[id],
                  }, vocabulary[id]),
              )));
              return h('div', { role: 'group', 'aria-label': label },
                h('strong', null, label),
                list(matches.slice(0, 3)),
                matches.length > 3 ? h('details', {
                  class: 'ux-expand', open: matches.slice(3).some((id) => selected.includes(id)),
                }, h('summary', null, '제안 더 보기 · ' + label), list(matches.slice(3))) : null,
              );
            };
            const groups = [
              options('사업 분야', suggested.sectors, sectors, [b.sector], onSector),
              options('사업 역할', suggested.roles, roles, b.roles, (id) => onRoles(
                b.roles.includes(id) ? b.roles.filter((role) => role !== id) : [...b.roles, id],
              )),
              options('대표 품목', suggested.items, items, [b.item], onItem),
            ].filter((group): group is HTMLDivElement => group !== null);
            suggestionPanel.replaceChildren(
              h('h3', null, '입력하신 설명에 맞는 분류'),
              note(groups.length
                ? '맞는 항목을 선택하거나 아래에서 직접 분류할 수 있습니다.'
                : '제안할 분류를 찾지 못했습니다. 아래에서 직접 선택하십시오.'),
              ...groups,
              ...(groups.length ? [h('details', { class: 'suggestion-reasons', open: suggestionPanel.querySelector('details.suggestion-reasons')?.hasAttribute('open') },
                h('summary', null, '제안 근거'),
                [...suggested.sectors, ...suggested.roles, ...suggested.items]
                  .filter((id) => suggested.reasons[id])
                  .map((id) => h('p', null, h('strong', null, sectors[id] ?? roles[id] ?? items[id]), ' ', suggested.reasons[id])),
              )] : []),
            );
          }
          if (i === 0) refreshMainSuggestions = refreshSuggestions;
          refreshSuggestions();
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
                  onItem(k);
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
              fieldLabel('대표 품목', '필수'),
              !multi && questions[single] ? note(questions[single]!.question) : null,
              picks(
                'item-' + i,
                {
                  ...mapItems(visible),
                  ...v.exceptionOptions.item,
                },
                [b.item],
                ([id]) => onItem(id!),
                true,
              ),
              extra,
              detail.length
                ? choice(
                    'refine-' + i,
                    '세부 품목',
                    mapItems(detail),
                    '',
                    (id) => id && onItem(id),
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
                            draw();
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
            descriptionField('description-' + i, fieldLabel('주요 제품·서비스', '필수'), b.description, (value) => {
              b.description = value;
              save();
              refreshSuggestions();
            }, 500, true),
            i === 0 ? websitePanel : null,
            suggestionPanel,
            choice('sector-' + i, fieldLabel(i ? '사업 분야' : '주력 사업 분야', '필수'), sectors, b.sector, onSector),
            b.sector
              ? h(
                  'details',
                  { class: 'ux-expand', open: b.related.length > 0 },
                  h('summary', null, '관련 분야 추가'),
                  picks(
                    'related-' + i,
                    Object.fromEntries(Object.entries(v.sectors).filter(([s]) => s !== b.sector)),
                    b.related,
                    (x) => { b.related = x; save(); },
                  ),
                )
              : null,
            group(
              fieldLabel('사업 역할', '필수', '복수 선택'),
              picks('roles-' + i, roleOptions(coreRoles), b.roles, onRoles),
              h(
                'details',
                {
                  class: 'ux-expand',
                  open: expandedRoles.get(b.id) ?? otherRoles.some((id) => b.roles.includes(id)),
                  ontoggle: (event: Event) => {
                    const panel = event.currentTarget as HTMLDetailsElement;
                    if (panel.isConnected) expandedRoles.set(b.id, panel.open);
                  },
                },
                h('summary', null, '유통·투자·연구 등 다른 역할 보기'),
                picks(
                  'roles-' + i,
                  roleOptions(otherRoles),
                  b.roles,
                  onRoles,
                ),
              ),
            ),
            b.roles.includes('R02')
              ? choice(
                  'production-' + i,
                  fieldLabel('생산 대상', '필수'),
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
  const customerOptions = picks('customerGroups', labels(profileChoices.customerGroups), p.customerGroups ?? [], (values) => {
    p.customerGroups = values;
    save();
  });
  const customerGroups = h('fieldset', { id: 'customer-groups', class: 'ux-group', tabindex: -1 },
    h('legend', null, fieldLabel('주요 고객군', '필수', '복수 선택')), customerOptions,
  );
  function report(message: string, target: HTMLElement | null | undefined) {
    if (target) {
      const field = target.closest('.ux-field, fieldset') ?? target;
      field.after(error);
      target.focus({ preventScroll: true });
      field.scrollIntoView({ block: 'center' });
    }
    error.textContent = message;
  }
  const form = h(
    'form',
    {
      class: 'ux-form application-form-fields',
      oninput: () => { error.textContent = ''; },
      onsubmit: (e: SubmitEvent) => {
        e.preventDefault();
        p.company = p.company.trim();
        p.person = p.person.trim();
        if (!p.company || !p.person) {
          report('기업명과 신청자 성명을 입력하십시오.', document.getElementById(p.company ? 'apply-person' : 'apply-company'));
          return;
        }
        if (!p.position?.trim()) {
          if (companyStep) changeStep(false);
          else {
            report('소속 부서·직책을 입력하십시오.', document.getElementById('apply-position'));
          }
          return;
        }
        p.position = p.position.trim();
        if (!companyStep) {
          save();
          changeStep(true);
          return;
        }
        const missingDescription = p.businesses.findIndex((business) => !business.description?.trim());
        if (missingDescription >= 0) {
          report('주요 제품·서비스를 입력하십시오.', document.getElementById('description-' + missingDescription));
          return;
        }
        const bad = p.businesses.findIndex((b) => !b.roles.length || !b.item);
        if (bad >= 0) {
          const needsRole = !p.businesses[bad]!.roles.length;
          report(
            needsRole ? '사업 역할을 하나 이상 선택하십시오.' : '대표 품목을 선택하십시오.',
            businesses.children[bad]?.querySelector<HTMLInputElement>(needsRole ? '[name^=roles-]' : '[name^=item-]'),
          );
          return;
        }
        if (!p.customerGroups?.some((group) => profileChoices.customerGroups.includes(group))) {
          report('주요 고객군을 하나 이상 선택하십시오.', customerGroups.querySelector('input'));
          return;
        }
        for (const business of p.businesses) business.description = business.description!.trim();
        save();
        review();
      },
    },
    !companyStep
      ? h(
          'section',
          { class: 'ux-section personal-section' },
          h('h2', null, '기업 정보'),
          h(
            'div',
            { class: 'ux-pair' },
            textInput(
              'apply-company',
              fieldLabel('기업명', '필수'),
              p.company,
              (s) => {
                p.company = s;
                save();
              },
              { maxLength: 60, autocomplete: 'organization', 'aria-label': '기업명' },
            ),
            textInput('apply-english-name', fieldLabel('영문 기업명', '선택'), p.englishName ?? '', (value) => {
              p.englishName = value;
              save();
            }, { maxLength: 120, required: false }),
          ),
          h('h2', { class: 'applicant-contact' }, '신청자 정보'),
          h(
            'div',
            { class: 'ux-pair' },
            textInput('apply-person', fieldLabel('신청자 성명', '필수'), p.person, (s) => {
              p.person = s;
              save();
            }, { autocomplete: 'name' }),
            textInput(
              'apply-email',
              fieldLabel('업무 이메일', verifiedSave ? '인증 완료' : '필수'),
              p.email,
              (s) => {
                p.email = s;
                save();
              },
              { type: 'email', autocomplete: 'email', 'aria-label': '업무 이메일', readOnly: !!verifiedSave, maxLength: 180, placeholder: 'name@example.com' },
            ),
            choice(
              'apply-job',
              fieldLabel('담당 업무', '필수'),
              labels(jobOptions([p.job])),
              p.job,
              (k) => {
                p.job = k;
                save();
              },
            ),
            textInput('apply-position', fieldLabel('소속 부서·직책', '필수'), p.position ?? '', (value) => {
              p.position = value;
              save();
            }, { maxLength: 80, autocomplete: 'organization-title', placeholder: '예) 사업개발팀 매니저' }),
            textInput('apply-phone', fieldLabel('연락처', '선택'), p.phone ?? '', (value) => {
              p.phone = value;
              save();
            }, { type: 'tel', autocomplete: 'tel', maxLength: 40, required: false }),
          ),
        )
      : [
          businesses,
          button('다른 사업 추가', () => {
            p.businesses.push(business());
            draw();
            document.getElementById('description-' + (p.businesses.length - 1))?.focus();
          }),
          choice(
            'stage',
            fieldLabel('주력 사업의 사업화 단계', '필수'),
            labels(profileChoices.stages),
            p.stage,
            (k) => {
              p.stage = k;
              save();
            },
          ),
          customerGroups,
          h(
            'details',
            { class: 'ux-expand', open: ['technology', 'regions', 'overseas', 'memo'].includes(focus ?? '') || !!(p.technology || p.regions || p.overseas || p.memo) },
            h('summary', null, fieldLabel('추가 설명', '선택')),
            descriptionField('technology', '핵심 기술과 경쟁력', p.technology, (value) => {
              p.technology = value;
              save();
            }, 400, false),
            textInput('regions', '주요 사업 지역', p.regions ?? '', (value) => {
              p.regions = value;
              save();
            }, { maxLength: 200, required: false }),
            choice(
              'overseas',
              '해외 진출 현황',
              labels(profileChoices.overseas),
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
              '기타 참고 사항',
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

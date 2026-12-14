import type { CompanyGoal, CompanyMatch, Evidence } from '../engine/companyMatch.js';
import { h, nextId } from './dom.js';
import { listPages } from './listPages.js';
import { sourceLink } from './links.js';

const roleNames: Record<CompanyGoal, string> = {
  explore: '제품 탐색',
  compare: '동종 제품 비교',
  integrate: '기술 통합',
  validate: '시험·검증',
  distribute: '판매 대행',
  buy: '구매·도입',
  'co-develop': '공동 개발',
  license: '사용권 협의',
  contract: '생산 위탁',
  other: '제품·사업 정보',
};

function evidenceLabel({ capability, missing }: CompanyMatch) {
  const role = roleNames[capability.goal];
  if (missing.length) return '추가 확인 필요 · ' + role;
  return role + ' 근거 확인';
}

function cited(label: string, fact: Evidence) {
  return h('p', { class: 'small' },
    h('strong', null, label), ' · ', fact.text, ' ',
    sourceLink(fact.section, fact.source),
    fact.checked ? ' · 확인일 ' + fact.checked : ' · 개별 확인일 미기록');
}

function citations({ company, capability, missing }: CompanyMatch) {
  return [
    cited('제품 자료', company.product),
    capability.evidence !== company.product
      ? cited(missing.length ? '관련 자료' : roleNames[capability.goal] + ' 근거', capability.evidence)
      : null,
  ];
}

export function companyRationale(match: CompanyMatch, questionLabel = '현장 질문') {
  return h('div', { class: 'company-rationale' },
    h('p', { class: 'company-evidence-label' }, evidenceLabel(match)),
    citations(match),
    match.missing.length ? h('ul', { class: 'plain-list' }, match.missing.map((s) => h('li', null, s))) : null,
    h('p', { class: 'ask-line' }, h('strong', null, questionLabel + ' '), match.capability.question));
}

function companyCard(match: CompanyMatch, exclude?: (key: string) => void, visits?: (id: string) => HTMLElement | null) {
  const { company, capability, key, missing } = match;
  const location = company.locations.join(' / ') || '세부 장소 미확인';
  return h('li', { class: 'exhibit company-card', 'data-registration': company.id },
    h('h3', { class: 'cand-name' }, company.name),
    h('p', { class: 'company-evidence-label' }, evidenceLabel(match)),
    h('p', { class: 'cand-fit' }, company.product.text),
    h('p', { class: 'cand-loc' }, location),
    missing.length ? h('ul', { class: 'plain-list' }, missing.map((reason) => h('li', null, reason))) : null,
    h('details', null,
      h('summary', null, '제품·거래·방문 근거'),
      h('p', { class: 'ask-line' }, h('strong', null, '현장 질문 '), capability.question),
      citations(match),
      h('p', { class: 'small' }, location, ' ', sourceLink('행사 등록', company.directory),
        ' · 기업 자료 확인일 ', company.checked),
      company.participation ? cited('행사 참여 근거', company.participation) : null,
      company.meeting
        ? [
            cited('미팅 문의 경로', company.meeting),
            h('p', { class: 'small' }, '미팅 확정 여부는 상대 기업의 회신으로 확인하십시오.'),
          ]
        : h('p', { class: 'small' }, '행사 전용 미팅 문의 경로는 미확인입니다.'),
    ),
    visits?.(company.id),
    exclude ? h('button', { type: 'button', class: 'btn btn-text', onclick: () => exclude(key) }, '이 기업 제외') : null,
  );
}

export function companyCards(title: string, matches: CompanyMatch[], exclude?: (key: string) => void, visits?: (id: string) => HTMLElement | null) {
  if (!matches.length) return null;
  const list = h('ul', { class: 'cand-list' });
  const section = h('section', { class: 'company-section' }, h('h2', { class: 'col-label' }, title));
  const pageSize = 12;
  if (matches.length <= pageSize) {
    list.append(...matches.map((match) => companyCard(match, exclude, visits)));
    section.append(list);
    return section;
  }

  // A card keeps its open details and visit controls as the customer pages through matches.
  const rendered = new Map<CompanyMatch, HTMLElement>();
  const pages = listPages(list, pageSize, (match: CompanyMatch) => {
    const cached = rendered.get(match);
    if (cached) return cached;
    const node = companyCard(match, exclude, visits);
    rendered.set(match, node);
    return node;
  });
  const id = nextId('company-search-');
  const normalize = (s: string) => s.normalize('NFKC').toLowerCase().trim();
  const index = matches.map((match) => ({
    match, search: normalize([match.company.name, match.company.id, ...match.company.locations].join(' ')),
  }));
  const input = h('input', {
    id, type: 'search', oninput: () => pages.show(
      index.filter((row) => row.search.includes(normalize(input.value))).map((row) => row.match),
      '일치하는 기업이 없습니다. 기업 이름이나 부스 번호를 확인하십시오.',
    ),
  });
  const field = h('div', { class: 'field' }, h('label', { for: id }, '기업 이름 또는 부스 번호'), input);
  section.append(field, pages.status, list, pages.controls);
  pages.show(matches, '');
  return section;
}

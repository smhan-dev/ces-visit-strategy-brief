import type { CompanyMatch, Evidence } from '../engine/companyMatch.js';
import { h } from './dom.js';
import { sourceLink } from './links.js';

function cited(fact: Evidence) {
  return h('p', { class: 'small' }, fact.text, ' ', sourceLink(fact.section, fact.source), fact.checked ? ' · 확인일 ' + fact.checked : null);
}

export function companyRationale({company, capability, missing}: CompanyMatch, questionLabel = '현장 질문') {
  return h('div', {class:'company-rationale'},
    cited(company.product),
    capability.evidence !== company.product ? cited(capability.evidence) : null,
    missing.length ? h('ul', {class:'plain-list'}, missing.map((s) => h('li',null,s))) : null,
    h('p', {class:'ask-line'},h('strong',null,questionLabel+' '),capability.question));
}

export function companyCards(title: string, matches: CompanyMatch[], exclude?: (key: string) => void, visits?: (id: string) => HTMLElement | null) {
  if (!matches.length) return null;
  return h(
    'section',
    { class: 'company-section' },
    h('h2', { class: 'col-label' }, title),
    h(
      'ul',
      { class: 'cand-list' },
      matches.map((match) => {
        const {company,key} = match;
        return h(
          'li',
          { class: 'exhibit company-card', 'data-registration': company.id },
          h('h3', { class: 'cand-name' }, company.name),
          h('p', {class:'cand-fit'},company.product.text),
          h('p', {class:'cand-loc'},company.locations.join(' / ') || '세부 장소 미확인'),
          match.missing.length ? h('ul',{class:'plain-list'},match.missing.map(reason=>h('li',null,reason))) : null,
          h(
            'details',
            null,
            h('summary', null, '위치·참여·미팅 근거'),
            h('p',{class:'ask-line'},h('strong',null,'현장 질문 '),match.capability.question),
            cited(company.product),
            match.capability.evidence !== company.product ? cited(match.capability.evidence) : null,
            h(
              'p',
              null,
              company.locations.join(' / ') || '세부 장소 미확인',
              ' ',
              sourceLink('행사 등록', company.directory),
            ),
            company.participation ? cited(company.participation) : null,
            company.meeting
              ? cited(company.meeting)
              : h('p', { class: 'small' }, '행사 전용 미팅 신청 경로는 미확인입니다.'),
            h('p', { class: 'small muted' }, '행사 자료 확인일 ', company.checked),
          ),
          visits?.(company.id),
          exclude
            ? h('button', { type: 'button', class: 'btn btn-text', onclick: () => exclude(key) }, '이 기업 제외')
            : null,
        );
      }),
    ),
  );
}

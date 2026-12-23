import { contextRows } from './visitContext.js';
import { api, errorText, RequestError } from '../api/client.js';
import { caseStages, type PlanRecord, type CustomerHistory } from '../api/contracts.js';
import { usd } from '../engine/format.js';
import { cesVersion } from '../events/ces2027/request.js';
import type { View } from '../router.js';
import { h } from './dom.js';
import { button, note } from './input.js';
import { localTime } from './consultation.js';
import { failure, privacyNotice, signOut } from './session.js';
import { sourceLink } from './links.js';
import { stopTimeLabel } from './visitItinerary.js';

function storedAmount(price: PlanRecord['price']) {
  if (price.knownLower === null) return '금액 확인 필요';
  if (price.knownLower === 0 && price.unknown.length) return '추가금 확인 필요';
  return (
    usd(price.knownLower) +
    (price.conditional ? ' (조건부)' : '') +
    (price.unknown.length ? ' + 미확인 추가금' : '')
  );
}

function priceNotes(price: PlanRecord['price']) {
  return [
    price.unknown.length ? note(price.unknown.join(' · ')) : null,
    price.conditional && price.confirmedUpper !== null
      ? note('일반 등록 ' + usd(price.confirmedUpper))
      : null,
  ];
}

function checkedDate(checked?: string) {
  return checked ? h('span', null, '확인일 ', h('time', { datetime: checked }, checked)) : null;
}

function sourceList(sources: NonNullable<PlanRecord['stops'][number]['sources']>) {
  return sources.map(({ label, url }) => sourceLink(label, url));
}

function stopReferences(stop: PlanRecord['stops'][number]) {
  const evidence = stop.evidence ?? [];
  const sources = stop.sources ?? [];
  if (!evidence.length && !sources.length && !stop.checked) return null;
  return h(
    'details',
    { class: 'shared-evidence' },
    h('summary', null, '방문 근거 및 출처'),
    evidence.map(({ market, source }) =>
      h(
        'div',
        { class: 'shared-proof' },
        h('p', null, market ? market + ' · ' : '', source.text),
        h(
          'div',
          { class: 'shared-source-links' },
          sourceLink(source.section, source.source ?? ''),
          checkedDate(source.checked),
        ),
      ),
    ),
    sources.length || stop.checked
      ? h('div', { class: 'shared-source-links' }, sourceList(sources), checkedDate(stop.checked))
      : null,
  );
}

function externalCosts(plan: PlanRecord) {
  const tickets = plan.externalTickets ?? [];
  if (!tickets.length && !plan.withExternal) return null;
  const conflicts = new Map((plan.externalConflicts ?? []).map((conflict) => [conflict.id, conflict.overlaps]));
  const stops = new Map(plan.stops.flatMap((stop) =>
    stop.occurrenceId ? [[stop.activityId, stop], [stop.occurrenceId, stop]] : [[stop.activityId, stop]],
  ));
  const total = plan.withExternal;
  return h(
    'section',
    { class: 'shared-external' },
    h('h4', null, '외부 행사 별도 입장권'),
    tickets.map((ticket) => {
      const overlaps = conflicts.get(ticket.activityId);
      const titles = [...new Set((overlaps ?? []).flatMap((id) => {
        const stop = stops.get(id);
        return stop ? [stop.title] : [];
      }))];
      const placement = overlaps
        ? '일정 충돌로 합산 제외' + (titles.length ? ' · ' + titles.join(', ') : '')
        : stops.has(ticket.activityId)
          ? '저장 일정에 포함'
          : total && ticket.additional > 0 && plan.externalConflicts
            ? '저장 일정 밖의 요청 · 외부 행사 합산에 포함'
            : '저장 일정 밖의 외부 행사 요청';
      return h(
        'div',
        { class: 'shared-external-ticket' },
        h('strong', null, ticket.title),
        note(ticket.date + ' · ' + ticket.start + '–' + ticket.end),
        note(ticket.owned ? '기구매 · 추가 입장비 $0' : '별도 티켓 ' + usd(ticket.additional)),
        note(ticket.approved ? '주최자 승인 확보로 입력' : '주최자 승인 확인 필요'),
        note(placement),
        ticket.sources?.length || ticket.checked
          ? h('div', { class: 'shared-source-links' }, sourceList(ticket.sources ?? []), checkedDate(ticket.checked))
          : null,
      );
    }),
    total
      ? h(
          'div',
          { class: 'shared-external-total' },
          h('strong', null, '겹치지 않는 외부 행사 포함 시 1인 입장비 · ', storedAmount(total)),
          priceNotes(total),
          total.state === 'over-limit' ? note('예산 상한 초과') : null,
          total.state === 'over-target' ? note(total.conditional ? '일반 등록 시 희망 예산 초과' : '희망 예산 초과') : null,
        )
      : null,
  );
}

export function planRecord(plan: PlanRecord) {
  return h(
    'section',
    { class: 'shared-record' },
    h('h3', null, plan.review ? '검토 방문안' : '최종 방문안', ' · ', plan.label),
    note(plan.company + ' · ' + plan.purpose),
    plan.visitContext || plan.blockedTimes?.length ? h('details',{class:'ux-expand'},h('summary',null,'참관 요청 및 기존 일정'),
      contextRows(plan.visitContext,plan.blockedTimes).map(([name,value])=>note(name+' · '+value))) : null,
    plan.courseLabel ? note('목적별 방문안 · ' + plan.courseLabel) : null,
    h('strong', null, '저장 일정의 1인 추가 입장비 · ', storedAmount(plan.price)),
    priceNotes(plan.price),
    externalCosts(plan),
    note(plan.registrationDate + ' 등록 기준 · 신청서 ' + plan.version + '차'),
    !plan.release || Object.entries(cesVersion).some(([key, value]) => plan.release?.[key] !== value)
      ? note('저장 이후 행사 자료 또는 추천 기준이 변경되었습니다. 현재 가격과 장소를 다시 확인하십시오.')
      : null,
    h(
      'ol',
      { class: 'shared-stops' },
      plan.stops.map((s) =>
        h(
          'li',
          null,
          h('time', null, s.date + ' · ' + s.start + '–' + s.end, ' · ' + stopTimeLabel(s.timeKind)),
          h('strong', null, s.title),
          h('span', null, s.place),
          h('span', null, s.admission),
          s.courseReason ? note('일정에 포함한 이유 · ' + s.courseReason) : null,
          s.travelUnknown ? note('이동시간 확인 필요') : null,
          stopReferences(s),
          s.questions.length
            ? h(
                'details',
                null,
                h('summary', null, '현장 질문'),
                s.questions.map((q) => h('p', null, q)),
              )
            : null,
        ),
      ),
    ),
    plan.warnings.map(note),
  );
}

const consultationTopics = ['방문 기업 선정', '동선·패스 검토', '미팅 준비', '사업 협력 가능성'];
const investmentShare = 'BNP 투자팀에 기업명, 사업 분야·역할·품목, 사업화 단계, 홈페이지 또는 소개서 주소와 해외 진출 현황을 공유합니다.';
const caseGuide = {
  new: 'BNP에서 요청을 확인하고 담당자를 배정합니다.',
  reviewing: '담당자가 방문안과 요청 사항을 검토하고 있습니다.',
  waiting: '담당자가 답변을 기다리고 있습니다. 신청한 이메일의 받은편지함과 스팸함을 확인하십시오.',
  done: '상담이 완료되었습니다. 문의하신 내용과 공유한 방문안을 이곳에서 다시 확인할 수 있습니다.',
};

export function customerHistory(data: CustomerHistory, savedId?: string): View {
  return (ctx) => {
    const focus = savedId ?? new URLSearchParams(location.search).get('plan');
    const hasInvestment = data.plans.some((p) => p.consultation?.investmentRequested);
    const missing = !!focus && !data.plans.some((plan) => plan.id === focus);
    const ordered = focus && !missing
      ? [...data.plans].sort((a, b) => Number(b.id === focus) - Number(a.id === focus))
      : data.plans;
    const selected = data.plans.find(plan => plan.id === (savedId ?? new URLSearchParams(location.search).get('saved')));
    if (selected) {
      const dates = [...new Set(selected.stops.map(stop => stop.date))];
      const body = h('div');
      const day = h('select', { 'aria-label':'방문일', onchange: renderDay },
        dates.map(date => h('option',{value:date}, date)));
      function renderDay() {
        if (!selected) return;
        body.replaceChildren(planRecord({ ...selected, stops:selected.stops.filter(stop => stop.date === day.value) }));
      }
      renderDay();
      return { title:'저장한 방문안', node:h('section',{class:'wrap ops-page record-page'},
        h('h1',{class:'page-title'},'저장한 방문안'), note('저장 당시 일정 · 라스베이거스 현지 시각 · 비용은 전체 방문 기준입니다.'),
        dates.length > 1 ? day : null, body,
        button('방문안 및 상담 내역',()=>ctx.navigate('/consult?plan=' + selected.id)),
        button('신청 내역으로 돌아가기',()=>ctx.navigate('/apply')), signOut('customer')) };
    }
    const records = ordered.map((p, index) => {
      const c = p.consultation;
      const feedback = h('div', { role: 'status' });
      const request = h('textarea', {
        rows: 4,
        maxLength: 650,
        placeholder: '예) 방문 기업과 논의할 검증 조건을 정리하고 싶습니다.',
      });
      const topics = consultationTopics.map((topic) => {
        const input = h('input', { type: 'checkbox', value: topic });
        return { input, label: h('label', null, input, topic) };
      });
      const share = h('input', { type: 'checkbox', required: true });
      const invest = h('input', { type: 'checkbox' });
      const send = h('button', { class: 'btn btn-primary', type: 'submit' }, '상담 신청 제출');
      const form = h(
        'form',
        {
          class: 'ops-form consultation-form',
          onsubmit: async (e: Event) => {
            e.preventDefault();
            const selected = topics.filter(({ input }) => input.checked).map(({ input }) => input.value);
            const content = [selected.join(' · '), request.value.trim()].filter(Boolean).join('\n');
            if (!content || content.length > 650) {
              feedback.textContent = content.length > 650
                ? '선택한 상담 주제를 포함해 650자 이내로 입력하십시오.'
                : '상담 주제를 선택하거나 요청 사항을 입력하십시오.';
              return;
            }
            if (send.disabled) return;
            send.disabled = true;
            try {
              await api('/consultations', {
                planId: p.id,
                request: content,
                sharePlan: share.checked,
                investment: invest.checked,
              });
              if (form.isConnected) ctx.navigate('/consult?plan=' + p.id);
            } catch (err) {
              if (err instanceof RequestError && [401, 403, 409].includes(err.status)) {
                failure(ctx, feedback, errorText(err));
              } else feedback.textContent = errorText(err);
              send.disabled = false;
            }
          },
        },
        h('h3', null, 'BNP 방문 상담'),
        note('담당자가 선택하신 방문안을 검토하고 업무 이메일로 회신합니다. 기업 미팅은 상대 기업이 수락한 뒤 확정됩니다.'),
        h('fieldset', { class: 'consultation-topics' },
          h('legend', null, '어떤 도움이 필요하십니까? · 복수 선택 가능'),
          topics.map(({ label }) => label),
        ),
        h('label', null, '요청 사항', request),
        note('상담 주제 선택 또는 직접 입력 · 합계 650자 이내'),
        note('회신 주소 · ' + data.email),
        h('label', { class: 'record-consent' }, share,
          '[필수] 상담을 위해 이 방문안과 참관 요청·기존 일정, 신청자 성명, 이메일, 요청 사항을 BNP 상담 담당자와 공유합니다.'),
        hasInvestment ? null : h('div', { class: 'investment-choice' },
          h('label', { class: 'record-consent' }, invest, '[선택] BNP 투자팀에 투자 검토를 요청합니다.'),
          note(investmentShare),
          note('선택하지 않아도 방문 상담을 신청할 수 있습니다. 투자 검토는 접수 후에도 요청하거나 철회할 수 있습니다.'),
        ),
        privacyNotice(),
        send,
      );
      return h(
        'details',
        { class: 'ux-expand history-entry', open: focus ? focus === p.id : index === 0 },
        h(
          'summary',
          null,
          localTime(p.createdAt) + ' · ' + p.label + ' · ' + (c ? caseStages[c.stage] : '개인 저장'),
        ),
        button('저장 일정 열기', () => ctx.navigate('/consult?saved=' + p.id)),
        h('div', { class: 'consultation-summary' },
          h('strong', null, p.company, ' · ', p.purpose),
          note([...new Set(p.stops.map((stop) => stop.date))].join(', ') + ' · 방문 ' + p.stops.length + '건'),
          note(p.stops.slice(0, 2).map((stop) => stop.title).join(' · ') +
            (p.stops.length > 2 ? ' 외 ' + (p.stops.length - 2) + '곳' : '')),
          p.review ? note('확인이 필요한 항목이 있는 검토 방문안입니다.') : null,
        ),
        h('details', { class: 'ux-expand shared-preview' },
          h('summary', null, c ? '공유한 방문안 보기' : 'BNP와 공유할 방문안 확인'),
          planRecord(p),
        ),
        c
          ? h(
              'section',
              { class: 'case-receipt' },
              h('h3', null, '상담 내역 · ' + caseStages[c.stage]),
              note(localTime(c.createdAt) + ' 접수 · ' + data.email),
              note(caseGuide[c.stage]),
              h('strong', null, '상담 요청 내용'),
              h('p', { class: 'ops-verbatim' }, c.request),
              c.investmentRequested ? h('strong', null, '투자 검토 요청 접수') : null,
              c.investmentRequested
                ? button('투자 검토 요청 철회', async () => {
                    if (!confirm('투자팀의 조회를 중단합니다. 상담은 계속 진행됩니다. 철회하시겠습니까?'))
                      return;
                    try {
                      await api('/consultations/' + c.id + '/withdraw-investment', {});
                      ctx.rerender();
                    } catch (err) {
                      feedback.textContent = errorText(err);
                    }
                  })
                : c.investmentWithdrawn
                  ? note('투자 검토 요청을 철회했습니다.')
                  : !hasInvestment && p.version === data.currentVersion
                    ? button('투자 검토 요청', async () => {
                        if (
                          !confirm(
                            investmentShare + '\n투자 검토를 요청하시겠습니까?',
                          )
                        )
                          return;
                        try {
                          await api('/consultations/' + c.id + '/request-investment', { investment: true });
                          ctx.rerender();
                        } catch (err) {
                          feedback.textContent = errorText(err);
                        }
                      })
                    : null,
            )
          : data.currentVersion === p.version
            ? form
            : note('현재 승인된 신청서에서 작성한 방문안으로 상담을 요청할 수 있습니다.'),
        feedback,
      );
    });
    return {
      title: '방문안 및 상담 내역',
      node: h(
        'section',
        { class: 'wrap ops-page record-page' },
        h('h1', { class: 'page-title' }, '방문안 및 상담 내역'),
        data.plans.length
          ? note('저장한 방문안 중 상담을 원하는 안을 선택하십시오. 문의하신 내용과 진행 상황은 이곳에서 확인할 수 있습니다.')
          : null,
        missing ? h('p', { role: 'alert' }, '선택한 방문안을 찾을 수 없습니다. 신청 계정과 저장 내역을 확인하십시오.') : null,
        records.length ? records : note(data.currentVersion
          ? '방문 계획을 작성한 후 방문안을 선택하면 상담을 요청할 수 있습니다.'
          : '이용 신청이 승인되면 방문 계획을 작성하고 상담을 요청할 수 있습니다.'),
        button('신청 내역으로 돌아가기', () => ctx.navigate('/apply')),
        signOut('customer'),
      ),
    };
  };
}

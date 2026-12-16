import { contextRows } from './visitContext.js';
import { api, errorText } from '../api/client.js';
import { caseStages, type PlanRecord, type CustomerHistory } from '../api/contracts.js';
import { usd } from '../engine/format.js';
import { cesVersion } from '../events/ces2027/request.js';
import type { View } from '../router.js';
import { h } from './dom.js';
import { button, note } from './input.js';
import { localTime } from './consultation.js';
import { signOut } from './session.js';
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

export function customerHistory(data: CustomerHistory): View {
  return (ctx) => {
    const focus = new URLSearchParams(location.search).get('plan');
    const hasInvestment = data.plans.some((p) => p.consultation?.investmentRequested);
    const records = data.plans.map((p, index) => {
      const c = p.consultation;
      const feedback = h('div', { role: 'status' });
      const request = h('textarea', {
        rows: 4,
        required: true,
        maxLength: 650,
        placeholder: '예) 방문 기업과 논의할 검증 조건을 정리하고 싶습니다.',
      });
      const share = h('input', { type: 'checkbox', required: true });
      const invest = h('input', { type: 'checkbox' });
      const send = h('button', { class: 'btn btn-primary', type: 'submit' }, '상담 신청 제출');
      const form = h(
        'form',
        {
          class: 'ops-form',
          onsubmit: async (e: Event) => {
            e.preventDefault();
            if (!request.value.trim()) {
              feedback.textContent = '요청 내용을 입력하십시오.';
              return;
            }
            if (send.disabled) return;
            send.disabled = true;
            try {
              await api('/consultations', {
                planId: p.id,
                request: request.value.trim(),
                sharePlan: share.checked,
                investment: invest.checked,
              });
              if (form.isConnected) ctx.navigate('/consult?plan=' + p.id);
            } catch (err) {
              feedback.textContent = errorText(err);
              send.disabled = false;
            }
          },
        },
        h('h3', null, '방문 상담 신청'),
        note('회신 주소 · ' + data.email),
        h('label', null, '요청 사항', request),
        h(
          'label',
          { class: 'record-consent' },
          share,
          '상담을 위해 위 방문안, 참관 요청 및 기존 일정, 신청자 성명, 이메일, 요청 사항을 BNP 상담 담당자와 공유합니다.',
        ),
        hasInvestment
          ? null
          : h(
              'label',
              { class: 'record-consent' },
              invest,
              '[선택] BNP 투자팀에 기업명, 사업·품목, 사업화 단계, 홈페이지, 해외 진출 현황을 공유하고 투자 검토를 요청합니다.',
            ),
        note('로컬 검수용입니다. 상담 접수와 상대 기업의 미팅 확정은 별개입니다.'),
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
        planRecord(p),
        c
          ? h(
              'section',
              { class: 'case-receipt' },
              h('h3', null, '상담 내역 · ' + caseStages[c.stage]),
              note(localTime(c.createdAt) + ' 접수'),
              h('p', { class: 'ops-verbatim' }, c.request),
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
                            '기업명, 사업·품목, 사업화 단계, 홈페이지 및 해외 진출 현황을 BNP 투자팀에 공유하고 투자 검토를 요청하시겠습니까?',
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
        note('상담을 신청하면 해당 시점의 방문안만 담당자에게 전달됩니다.'),
        button('신청 내역으로 돌아가기', () => ctx.navigate('/apply')),
        records.length ? records : note('저장한 방문안이 없습니다.'),
        signOut('customer'),
      ),
    };
  };
}

import { appHref, BASE_PATH } from '../base.js';
import { COUNTERPART_LABELS } from '../data/labels.js';
import { getActiveSlot, getDraft, saveDraft, setActiveSlot } from '../store.js';
import type { View } from '../router.js';
import { h } from './dom.js';
import { sourceReview } from './sourceReview.js';

export interface ConsultPlan {
  title: string;
  purchase: string;
  cost: string;
  stops: string[];
  notes?: string[];
}

interface ConsultDraft {
  id: string;
  plan: ConsultPlan;
  company: string;
  visit: string;
  purpose: string;
}

const stages = ['신규 접수', '검토 중', '회신 대기', '상담 완료'] as const;
interface Inquiry extends ConsultDraft {
  email: string;
  request: string;
  created: string;
  assignee: string;
  stage: string;
  memo: string;
}

export function isLocalDemo(): boolean {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname);
}

const memory = new Map<string, string>();
let usingMemory = false;
const storageKey = (key: string) => 'ces-consult.v1.' + BASE_PATH + key;
function read(key: string): unknown {
  try {
    const name = storageKey(key);
    const raw = usingMemory ? memory.get(name) : window.sessionStorage.getItem(name);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function write(key: string, value: unknown) {
  const name = storageKey(key);
  const raw = JSON.stringify(value);
  memory.set(name, raw);
  try { window.sessionStorage.setItem(name, raw); }
  catch { usingMemory = true; }
}

function validDraft(v: unknown): v is ConsultDraft {
  if (!v || typeof v !== 'object') return false;
  const draft = v as ConsultDraft;
  const p = draft.plan;
  return ['id','company','visit','purpose'].every(k => typeof (v as Record<string, unknown>)[k] === 'string')
    && !!p && typeof p.title === 'string' && typeof p.purchase === 'string' && typeof p.cost === 'string'
    && Array.isArray(p.stops) && p.stops.every(s => typeof s === 'string')
    && (p.notes === undefined || (Array.isArray(p.notes) && p.notes.every(s => typeof s === 'string')));
}

function inquiries(): Inquiry[] {
  const saved = read('inquiries');
  return Array.isArray(saved) ? saved.filter((v): v is Inquiry => validDraft(v) &&
    ['email','request','created','assignee','stage','memo'].every(k => typeof (v as unknown as Record<string, unknown>)[k] === 'string')) : [];
}

export function setConsultPlan(plan: ConsultPlan) {
  if (!isLocalDemo()) return;
  const b = getDraft();
  write('selection', {
    id: crypto.randomUUID(), plan, company: b.companyName || '', visit: (b.visitDays??[b]).map(w=>w.date+' '+w.availStart+'–'+w.availEnd).join(' / '),
    purpose: [b.productName, b.counterpart && COUNTERPART_LABELS[b.counterpart], b.salesMarket,b.primaryNote,b.companyContext,...(b.additionalObjectives??[]).map(g=>[g.productName,COUNTERPART_LABELS[g.counterpart],g.salesMarket,g.note].filter(Boolean).join(' · '))].filter(Boolean).join(' · '),
  });
}

const link = (path: string, label: string, primary = false) => h('a', {
  href: appHref(path), 'data-link': true, class: 'btn ' + (primary ? 'btn-primary' : 'btn-secondary'),
}, label);

function frame(title: string, lead: string, ...children: HTMLElement[]) {
  return { title: title + ' · BLT & Partners', node: h('section', {class:'page band-paper ops-page'},
    h('div', {class:'wrap'}, h('h1', {class:'page-title'}, title), h('p', {class:'lead-sm ops-lead'}, lead), children)) };
}

function planSummary(draft: ConsultDraft) {
  const {plan} = draft;
  return h('section', {class:'ops-box ops-plan'}, h('h2', null, '신청 방문안'), h('h3', null, plan.title),
    h('dl', {class:'ops-facts'},
      h('dt', null, '방문 일정'), h('dd', null, draft.visit || '미지정'),
      draft.purpose ? [h('dt', null, '방문 목적'), h('dd', null, draft.purpose)] : null,
      h('dt', null, '구매 항목'), h('dd', null, plan.purchase),
      h('dt', null, '입장비'), h('dd', null, plan.cost)),
    plan.stops.length ? h('ol', {class:'ops-stops'}, plan.stops.map(s => h('li', null, s))) : null,
    plan.notes?.length ? h('details', null, h('summary', null, '현장 확인 사항'), h('ul', null, plan.notes.map(s => h('li', null, s)))) : null);
}

export const consultView: View = (ctx) => {
  if (!isLocalDemo()) return frame('상담 안내', '상담 접수는 로컬 미리보기에서 체험할 수 있습니다.', link('/plan', '최종 방문안'));
  const chosen = read('selection');
  if (!validDraft(chosen)) return frame('방문 상담', '패스별 방문안을 비교하고 상담할 방문안을 선택하십시오.', link('/compare', '방문안 비교', true));
  if (inquiries().some(i => i.id === chosen.id)) {
    return frame('예시 접수를 마쳤습니다.', '신청 당시 방문안과 요청 사항을 이 탭에 저장했습니다. BLT에 전송된 내용은 없습니다.',
      h('div', {class:'ops-actions'}, link('/operator', '운영자 접수함 보기', true), link('/plan', '방문안으로 돌아가기')));
  }

  const company = h('input', {id:'consult-company', required:true, maxLength:80, value: chosen.company || '예시 고객사', autocomplete:'off'});
  const email = h('input', {id:'consult-email', value:'contact@example.com', readOnly:true, type:'email'});
  const request = h('textarea', {id:'consult-request', required:true, maxLength:650, rows:4, placeholder:'예: 방문할 기업에 제품 검증 절차를 문의하고 싶습니다.'});
  const form = h('form', {class:'ops-box ops-form', onsubmit:(e:SubmitEvent) => {
    e.preventDefault();
    if (!company.value.trim() || !request.value.trim()) {
      const empty = !company.value.trim() ? company : request;
      empty.setCustomValidity('내용을 입력하십시오.'); empty.reportValidity();
      empty.addEventListener('input', () => empty.setCustomValidity(''), {once:true});
      return;
    }
    const saved = inquiries();
    if (!saved.some(i => i.id === chosen.id)) write('inquiries', [{
      ...chosen, company:company.value.trim(), email:email.value, request:request.value.trim(), created:new Date().toISOString(),
      assignee:'', stage:stages[0], memo:'',
    }, ...saved]);
    ctx.rerender({focusMain:true});
  }}, h('h2', null, '상담 요청'),
    h('label', {for:'consult-company'}, '기업명'), company,
    h('label', {for:'consult-email'}, '예시 회신 이메일'), email,
    h('label', {for:'consult-request'}, '요청 사항'), request,
    h('button', {class:'btn btn-primary', type:'submit'}, '예시 상담 접수'));
  return frame('방문 상담', '로컬 시연입니다. 예시 연락처를 사용하며, 요청은 현재 탭에만 저장됩니다.',
    h('div', {class:'ops-grid'}, planSummary(chosen), form), h('div', {class:'ops-actions'}, link('/plan','방문안으로 돌아가기')));
};

function localTime(iso: string) {
  const time = new Date(iso);
  return Number.isNaN(time.valueOf()) ? '접수일 미상' : time.toLocaleString('ko-KR', {
    timeZone:'Asia/Seoul', month:'long', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false,
  });
}

interface AccessRequest {
  company: string;
  email: string;
  purpose: string;
  status: 'pending' | 'approved';
}

const accessKey = 'ces2027-access';
function isSharedPreview(): boolean {
  return window.location.origin === 'https://bnp-ces-2027-visit-preview.smhan225.chatgpt.site';
}
function accessRequest(): AccessRequest | null {
  const value = read(accessKey) as Partial<AccessRequest> | null;
  return value && typeof value.company === 'string' && typeof value.email === 'string' &&
    typeof value.purpose === 'string' && (value.status === 'pending' || value.status === 'approved')
    ? value as AccessRequest : null;
}

/** 로컬 시연에서 공개 예시와 고객의 신청 상태를 연결한다. 운영 인증은 서버에서 처리해야 한다. */
export function withApprovedRequest(view: View): View {
  return ctx => {
    if (getActiveSlot() !== 'own' || ((isLocalDemo() || isSharedPreview()) && accessRequest()?.status === 'approved')) return view(ctx);
    window.history.replaceState({}, '', appHref('/apply'));
    return applicationView(ctx);
  };
}

function applicationScreen(step: number, title: string, description: string, ...content: HTMLElement[]) {
  const stages = ['이용 신청', 'BNP 검토', '방문 계획 작성'];
  return {title:title+' · BLT & Partners', node:h('section',{class:'application-page'},
    h('div',{class:'application-wrap'},
      h('ol',{class:'application-progress','aria-label':'이용 신청 진행 단계'},stages.map((stage,i)=>
        h('li',{'aria-current':step === i ? 'step' : null},stage))),
      h('h1',null,title), h('p',{class:'application-lead'},description), ...content))};
}

function submittedInformation(request: AccessRequest) {
  return h('dl',{class:'application-receipt'},
    h('dt',null,'신청 기업'),h('dd',null,request.company),
    h('dt',null,'업무 이메일'),h('dd',null,request.email),
    h('dt',null,'방문 목적'),h('dd',null,request.purpose));
}

export const applicationView: View = ctx => {
  const shared = isSharedPreview();
  if (!isLocalDemo() && !shared) return frame('방문 계획 신청', '현재 기업 신청은 운영 준비 중입니다. 차량용 센서 기업의 방문안 예시를 살펴볼 수 있습니다.',link('/vehicles','방문안 예시 보기'));
  const request = accessRequest();
  if (request?.status === 'approved') return applicationScreen(2, '방문 계획을 작성할 수 있습니다.',
    '방문일과 보유 패스를 입력하면 추천 기업과 패스별 방문안을 확인할 수 있습니다.',
    submittedInformation(request),
    h('div',{class:'apply-actions'},h('button',{class:'btn btn-primary',type:'button',onclick:()=>{
      setActiveSlot('own');ctx.navigate('/brief');
    }},'방문 조건 입력')));
  if (request) return applicationScreen(1, shared ? '신청 내용을 확인했습니다.' : '신청 내용을 검토 중입니다.',
    shared ? '이 탭에서 승인 후의 맞춤 방문 계획을 체험할 수 있습니다.' : 'BNP 검토를 거쳐 승인되면 맞춤 방문 계획을 작성할 수 있습니다.',
    submittedInformation(request),
    h('div',{class:'apply-actions'},
      shared ? h('button',{class:'btn btn-primary',type:'button',onclick:()=>{
        write(accessKey,{...request,status:'approved'});ctx.rerender({focusMain:true});
      }},'승인 후 화면 체험') : null,
      link('/vehicles','공개 방문안 예시')),
    ...(shared ? [] : [h('div',{class:'application-demo'},h('span',null,'로컬 시연'),link('/operator','운영자 승인 미리보기'))]));
  const company = h('input',{id:'apply-company',required:true,maxLength:60,value:getDraft('own').companyName,placeholder:'기업명',autocomplete:'off'});
  const email = h('input',{id:'apply-email',type:'email',required:true,maxLength:180,placeholder:'name@example.com',autocomplete:'off'});
  const purpose = h('textarea',{id:'apply-purpose',required:true,maxLength:400,rows:3,placeholder:'예: 차량용 센서를 시험할 수 있는 파트너를 찾습니다.'});
  return applicationScreen(0,'CES 2027 방문 계획 신청',shared ? '공유용 신청 체험입니다. 예시 정보를 입력하면 이 탭에서 다음 단계로 이어집니다.' : '어떤 기업을 만나 무엇을 확인하고 싶은지 알려주십시오. BNP 승인 후 방문일과 예산에 맞는 기업·패스 추천을 이용할 수 있습니다.',
    h('form',{class:'ops-form application-form',onsubmit:(event:SubmitEvent)=>{
      event.preventDefault();
      for (const input of [company,purpose]) {
        if (!input.value.trim()) {
          input.setCustomValidity('내용을 입력하십시오.'); input.reportValidity();
          input.addEventListener('input',()=>input.setCustomValidity(''),{once:true});
          return;
        }
      }
      write(accessKey,{company:company.value.trim(),email:email.value.trim(),purpose:purpose.value.trim(),status:'pending'});
      saveDraft({...getDraft('own'),companyName:company.value.trim(),companyContext:purpose.value.trim()},'own');
      setActiveSlot('own');
      ctx.rerender({focusMain:true});
    }},
      h('div',{class:'apply-field'},h('label',{for:'apply-company'},'기업명'),company),
      h('div',{class:'apply-field'},h('label',{for:'apply-email'},'업무 이메일'),email),
      h('div',{class:'apply-field'},h('label',{for:'apply-purpose'},'방문 목적'),purpose),
      h('div',{class:'apply-actions'},h('button',{class:'btn btn-primary',type:'submit'},'방문 계획 신청'),link('/','행사 소개로 돌아가기'))));
};

export const operatorView: View = ctx => {
  if (!isLocalDemo()) return frame('운영 안내', '운영자 시연은 로컬 미리보기에서 이용할 수 있습니다.', link('/', '처음 화면'));
  const section = h('div', {class:'ops-content'});
  const inboxButton = h('button', {type:'button', onclick:() => showSection(false)}, '상담 접수함');
  const dataButton = h('button', {type:'button', onclick:() => showSection(true)}, '행사 자료 검토');
  function showSection(data: boolean) {
    inboxButton.setAttribute('aria-pressed', String(!data));
    dataButton.setAttribute('aria-pressed', String(data));
    if (data) {
      const ids = read('marked-sources');
      const marked = new Set<string>(Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []);
      section.replaceChildren(sourceReview(marked, updated => write('marked-sources', updated)));
    } else showInbox();
  }
  function showInbox(selected?: string, focus = false) {
    const entries = inquiries();
    const selectedEntry = entries.find(i => i.id === selected) ?? entries[0];
    if (!selectedEntry) {
      section.replaceChildren(h('section', {class:'ops-empty ops-box'}, h('h2', null, '접수된 상담이 없습니다.'),
        h('p', null, '최종 방문안에서 예시 상담을 접수하면 고객 요청과 방문안을 이곳에서 확인할 수 있습니다.'),
        link('/compare', '방문안 비교로 이동')));
      return;
    }
    const heading = h('h2', {tabindex:'-1'}, selectedEntry.company);
    const stage = h('select', {id:'ops-stage'}, stages.map(s => h('option', {value:s, selected:s===selectedEntry.stage}, s)));
    const assignee = h('input', {id:'ops-owner', maxLength:60, value:selectedEntry.assignee, placeholder:'담당자 이름'});
    const memo = h('textarea', {id:'ops-memo', rows:3, maxLength:1200}, selectedEntry.memo);
    const message = h('p', {role:'status', class:'small'});
    const list = h('section', {class:'ops-box ops-list'}, h('h2', null, '접수 목록 · ' + entries.length),
      entries.map(i => h('button', {type:'button','aria-pressed': String(i.id === selectedEntry.id), onclick:() => showInbox(i.id, true)},
        h('strong', null, i.company), h('span', null, i.stage + ' · ' + (i.assignee || '미배정')), h('small', null, localTime(i.created)))) );
    const detail = h('section', {class:'ops-detail'},
      h('div', {class:'ops-box'}, heading, h('p', {class:'small'}, localTime(selectedEntry.created) + ' 접수 · 한국 시각'),
        h('dl', {class:'ops-facts'}, h('dt', null, '예시 연락처'), h('dd', null, selectedEntry.email),
          h('dt', null, '고객 요청'), h('dd', {class:'ops-verbatim'}, selectedEntry.request))),
      planSummary(selectedEntry), h('form', {class:'ops-box ops-form', onsubmit:(e:SubmitEvent) => {
        e.preventDefault();
        write('inquiries', inquiries().map(i => i.id === selectedEntry.id
          ? {...i, stage:stage.value, assignee:assignee.value.trim(), memo:memo.value.trim()} : i));
        const row = list.querySelector('button[aria-pressed="true"] span');
        if (row) row.textContent = stage.value + ' · ' + (assignee.value.trim() || '미배정');
        message.textContent = '처리 내용을 저장했습니다.';
      }}, h('h2', null, '처리 기록'), h('label', {for:'ops-owner'}, '담당자'), assignee,
        h('label', {for:'ops-stage'}, '진행 상태'), stage, h('label', {for:'ops-memo'}, '내부 메모'), memo,
        h('button', {class:'btn btn-primary', type:'submit'}, '처리 내용 저장'), message));
    section.replaceChildren(h('div', {class:'ops-inbox'}, list, detail));
    if (focus) heading.focus();
  }
  const request = accessRequest();
  const review = request ? h('section',{class:'ops-box access-review'},h('h2',null,'방문 계획 이용 신청'),
    h('h3',null,request.company),h('p',null,request.purpose),h('p',{class:'small'},request.email),
    request.status === 'approved' ? link('/apply','승인된 고객 화면 열기') :
      h('button',{type:'button',class:'btn btn-primary',onclick:()=>{
        write(accessKey,{...request,status:'approved'});ctx.rerender({focusMain:true});
      }},'이용 승인')) : null;
  showSection(false);
  return frame('상담 운영', '로컬 시연 화면입니다. 이 탭에서 접수한 상담과 행사 자료를 확인합니다.',
    ...(review ? [review] : []), h('nav', {class:'ops-tabs','aria-label':'운영 업무'}, inboxButton, dataButton), section);
};

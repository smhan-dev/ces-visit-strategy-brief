import { api, errorText, logout, setApprovedProfile, serverMode } from '../api/client.js';
import type { Portal } from '../api/contracts.js';
import { forgetCustomer } from '../store.js';
import { clearDrafts } from '../operator/drafts.js';
import type { View, ViewContext } from '../router.js';
import { button, note } from './input.js';
import { h } from './dom.js';
import { sourceLink } from './links.js';

const sessionEvents =
  serverMode && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('bnp-session') : null;
if (sessionEvents)
  sessionEvents.onmessage = ({ data }) => {
    const operator = location.pathname.startsWith('/operator');
    if (data === 'customer') forgetCustomer();
    if (data === 'operator-signout') clearDrafts();
    if (data === (operator ? 'operator' : 'customer')) location.reload();
  };
if (serverMode)
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
  });

export function signOut(portal: Portal) {
  const feedback = h('span', { role: 'alert' });
  const action = button('로그아웃', async () => {
    action.disabled = true;
    try {
      await logout(portal);
      if (portal === 'operator') {
        clearDrafts();
        sessionEvents?.postMessage('operator-signout');
      }
      sessionEvents?.postMessage(portal);
      if (portal === 'customer') {
        forgetCustomer();
        setApprovedProfile(null);
      }
      location.reload();
    } catch (e) {
      feedback.textContent = errorText(e);
      action.disabled = false;
    }
  });
  return h('div', { class: 'account-actions' }, action, feedback);
}

export function privacyNotice() {
  const url = document.querySelector<HTMLMetaElement>('meta[name="bnp-privacy"]')?.content;
  return url ? sourceLink('개인정보 처리방침', url) : null;
}

export function login(portal: Portal): View {
  return (ctx) => {
    const staff = portal === 'operator';
    const email = h('input', {
      type: 'email',
      autocomplete: 'email',
      required: true,
      maxLength: 180,
      placeholder: 'name@company.com',
      autocapitalize: 'none',
      spellcheck: 'false',
    });
    const code = h('input', {
      inputmode: 'numeric',
      autocomplete: 'one-time-code',
      maxLength: 8,
      pattern: '[0-9]{8}',
      required: true,
    });
    const password = h('input', {
      type: 'password',
      autocomplete: 'current-password',
      required: true,
      maxLength: 128,
    });
    const send = h('button', { type: 'submit', class: 'btn btn-primary' }, '인증번호 받기');
    const feedback = h('p', { role: 'status', class: 'ux-hint' });
    let challenge: { id: string; email: string } | undefined;
    const field = (label: string, input: HTMLInputElement) => h('label', { class: 'ux-field' }, label, input);
    const codeField = field('인증번호 8자리', code);
    const passwordField = field('운영자 비밀번호', password);
    let replacing: string | undefined;
    const resend = button('인증번호 다시 받기', () => {
      if (send.disabled) return;
      replacing = challenge?.id;
      resetChallenge();
      form.requestSubmit();
    });
    function resetChallenge() {
      challenge = undefined;
      code.value = password.value = '';
      codeField.remove();
      passwordField.remove();
      resend.remove();
      send.textContent = '인증번호 받기';
    }
    function emailChanged() {
      if (!challenge || email.value === challenge.email) return;
      resetChallenge();
      feedback.textContent = '변경한 이메일로 인증번호를 다시 받으십시오.';
    }
    email.addEventListener('input', emailChanged);
    email.addEventListener('change', emailChanged);
    const form = h('form', {
      class: 'ux-form',
      onsubmit: async (e: Event) => {
        e.preventDefault();
        if (send.disabled) return;
        emailChanged();
        send.disabled = true;
        email.readOnly = true;
        try {
          if (!challenge) {
            const address = email.value;
            feedback.textContent = '인증번호를 발송하고 있습니다.';
            const result = await api<{ challengeId: string }>('/auth/otp', { portal, email: address, replaceChallenge: replacing });
            replacing = undefined;
            challenge = { id: result.challengeId, email: address };
            send.textContent = staff ? '운영자 로그인' : '신청 내역 확인';
            send.before(codeField);
            if (staff) send.before(passwordField);
            send.after(resend);
            feedback.textContent = '이 화면에서 요청한 인증번호를 5분 안에 입력하십시오. 메일이 보이지 않으면 스팸함을 확인하십시오.';
            code.focus();
          } else {
            await api('/auth/verify', {
              portal,
              challengeId: challenge.id,
              code: code.value,
              ...(staff ? { password: password.value } : {}),
            });
            code.value = password.value = '';
            sessionEvents?.postMessage(portal);
            if (form.isConnected) ctx.rerender({ focusMain: true });
          }
        } catch (err) {
          feedback.textContent = errorText(err);
          if (staff && challenge) feedback.textContent += ' 새 번호를 요청한 뒤 다시 시도하십시오.';
        } finally {
          email.readOnly = false;
          send.disabled = false;
        }
      },
    });
    form.append(field('업무 이메일', email), send, feedback);
    const title = staff ? '운영자 로그인' : '방문 계획 신청 및 조회';
    return {
      title,
      node: h(
        'section',
        { class: 'wrap portal-login' },
        h('p', { class: 'section-label' }, 'CES 2027'),
        h('h1', { class: 'page-title' }, title),
        h(
          'p',
          { class: 'lead-sm' },
          staff
            ? '등록된 담당자의 업무 이메일로 인증번호를 받은 뒤 비밀번호와 함께 입력하십시오.'
            : '업무 이메일로 본인을 확인합니다. 처음 신청하시면 기업 정보를 입력하고, 신청하신 분은 같은 이메일로 검토 결과와 저장한 방문안을 확인할 수 있습니다.',
        ),
        form,
        staff ? null : h('div', { class: 'portal-policy' },
          note('BLT & Partners는 이메일을 본인 확인과 신청 결과 안내에 사용합니다.'),
          privacyNotice(),
        ),
      ),
    };
  };
}

export function failure(ctx: ViewContext, host: HTMLElement, message: string) {
  host.replaceChildren(
    h('span', { role: 'alert' }, message),
    button('최신 내역 확인', () => ctx.rerender({ focusMain: true })),
  );
}

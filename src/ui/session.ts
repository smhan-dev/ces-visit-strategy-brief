import { api, errorText, logout, setApprovedProfile, serverMode } from '../api/client.js';
import type { Portal } from '../api/contracts.js';
import { forgetCustomer } from '../store.js';
import type { View, ViewContext } from '../router.js';
import { button, note } from './input.js';
import { h } from './dom.js';

const sessionEvents =
  serverMode && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('bnp-session') : null;
if (sessionEvents)
  sessionEvents.onmessage = ({ data }) => {
    const operator = location.pathname.startsWith('/operator');
    if (data === 'customer') forgetCustomer();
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

export function login(portal: Portal): View {
  return (ctx) => {
    const staff = portal === 'operator';
    const local = location.protocol === 'http:';
    const email = h('input', {
      type: 'email',
      autocomplete: 'email',
      required: true,
      maxLength: 180,
      placeholder: 'name@company.com',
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
    let challengeId = '';
    const field = (label: string, input: HTMLInputElement) => h('label', { class: 'ux-field' }, label, input);
    const enterEmail = () => {
      challengeId = '';
      email.readOnly = false;
      code.value = password.value = '';
      send.textContent = '인증번호 받기';
      feedback.textContent = '';
      form.replaceChildren(field('업무 이메일', email), send, feedback);
    };
    const form = h('form', {
      class: 'ux-form',
      onsubmit: async (e: Event) => {
        e.preventDefault();
        if (send.disabled) return;
        send.disabled = true;
        try {
          if (!challengeId) {
            const result = await api<{ challengeId: string }>('/auth/otp', { portal, email: email.value });
            challengeId = result.challengeId;
            email.readOnly = true;
            send.textContent = staff ? '운영자 로그인' : '신청 내역 확인';
            const back = button('주소 변경 또는 번호 다시 받기', () => {
              if (!send.disabled) enterEmail();
            });
            form.replaceChildren(
              field('업무 이메일', email),
              field('인증번호 8자리', code),
              ...(staff ? [field('운영자 비밀번호', password)] : []),
              send,
              back,
              feedback,
            );
            feedback.textContent = local
              ? '로컬 메일함의 인증번호를 5분 안에 입력하십시오.'
              : '업무 이메일로 받은 인증번호를 5분 안에 입력하십시오.';
            code.focus();
          } else {
            await api('/auth/verify', {
              portal,
              challengeId,
              code: code.value,
              ...(staff ? { password: password.value } : {}),
            });
            code.value = password.value = '';
            sessionEvents?.postMessage(portal);
            if (form.isConnected) ctx.rerender({ focusMain: true });
          }
        } catch (err) {
          feedback.textContent = errorText(err);
          if (staff && challengeId) feedback.textContent += ' 새 번호를 요청한 뒤 다시 시도하십시오.';
        } finally {
          send.disabled = false;
        }
      },
    });
    enterEmail();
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
            ? '등록된 담당자의 이메일과 비밀번호로 로그인합니다.'
            : '처음 신청하거나 기존 신청을 확인하려면 업무 이메일을 인증하십시오.',
        ),
        form,
        local ? note('로컬 검수용입니다. 인증번호는 이 컴퓨터의 전용 메일함에 저장됩니다. 예시 정보로 진행하십시오.') : null,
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

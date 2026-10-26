import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { JSDOM } from 'jsdom';
import LoginDialog from './LoginDialog';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const { window } = dom;

(globalThis as unknown as Record<string, unknown>).window = window;
(globalThis as unknown as Record<string, unknown>).document = window.document;
Object.defineProperty(globalThis, 'navigator', {
  value: window.navigator,
  writable: true,
  configurable: true,
});
(globalThis as unknown as Record<string, unknown>).HTMLElement = window.HTMLElement;
(globalThis as unknown as Record<string, unknown>).Node = window.Node;
(globalThis as unknown as Record<string, unknown>).getComputedStyle =
  window.getComputedStyle.bind(window);
const requestAnimationFrameImpl =
  window.requestAnimationFrame?.bind(window) ??
  ((callback: FrameRequestCallback) => setTimeout(() => callback(Date.now()), 16));
const cancelAnimationFrameImpl =
  window.cancelAnimationFrame?.bind(window) ?? ((handle: number) => clearTimeout(handle));
(globalThis as unknown as Record<string, unknown>).requestAnimationFrame = requestAnimationFrameImpl;
(globalThis as unknown as Record<string, unknown>).cancelAnimationFrame =
  cancelAnimationFrameImpl;
(window as unknown as Record<string, unknown>).requestAnimationFrame = requestAnimationFrameImpl;
(window as unknown as Record<string, unknown>).cancelAnimationFrame = cancelAnimationFrameImpl;
(window.HTMLElement.prototype as unknown as Record<string, unknown>).attachEvent = () => undefined;
(window.HTMLElement.prototype as unknown as Record<string, unknown>).detachEvent = () => undefined;

await (async () => {
  window.localStorage.clear();
  window.localStorage.setItem('algoTrader.autoLogin', 'true');
  window.localStorage.setItem(
    'algoTrader.credentials',
    JSON.stringify({ username: 'stale-user', password: 'stale-password' }),
  );

  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return new Response('Bad Gateway', { status: 502 });
  };
  const submissions: Array<{
    username: string;
    password: string;
    acceptedEulaVersion?: string;
  }> = [];
  const container = window.document.createElement('div');
  window.document.body.appendChild(container);

  const view = render(
    <LoginDialog
      open
      onSubmit={(credentials) => {
        submissions.push(credentials);
      }}
    />,
    { container },
  );

  const usernameInput = view.getByLabelText(/^(用户名|Username)$/) as HTMLInputElement;
  const passwordInput = view.getByLabelText(/^(密码|Password)$/) as HTMLInputElement;
  if (usernameInput.autocomplete !== 'off' || passwordInput.autocomplete !== 'off') throw new Error('Credential fields must not request browser saving');
  const termsLink = view.getByRole('link', { name: /查看用户协议|Read terms/ });
  if (termsLink.getAttribute('href') !== 'https://ati.broyustudio.com/terms') throw new Error('Login must link to the official terms');
  if (view.queryByRole('checkbox')) throw new Error('Consent must be resolved after authentication');

  await waitFor(() => {
    const currentUsername: string = usernameInput.value;
    const currentPassword: string = passwordInput.value;
    if (currentUsername !== '') {
      throw new Error('登录表单不得加载已保存的用户名');
    }
    if (currentPassword !== '') {
      throw new Error('登录表单不得加载已保存的密码');
    }
  });

  fireEvent.change(usernameInput, { target: { value: 'fresh-user' } });
  fireEvent.change(passwordInput, { target: { value: 'fresh-password' } });

  const form: HTMLFormElement | null = usernameInput.closest('form');
  if (!form) {
    throw new Error('登录表单应存在');
  }
  fireEvent.submit(form);

  if (submissions.length !== 1) {
    throw new Error('提交登录表单后应触发一次 onSubmit');
  }
  const submittedCredentials:
    | { username: string; password: string }
    | undefined = submissions[0];
  if (!submittedCredentials) {
    throw new Error('应存在已提交的登录凭据');
  }
  const submittedUsername: string = submittedCredentials.username;
  const submittedPassword: string = submittedCredentials.password;
  if (submittedUsername !== 'fresh-user') {
    throw new Error('应提交输入框当前展示的用户名');
  }
  if (submittedPassword !== 'fresh-password') {
    throw new Error('应提交输入框当前展示的密码');
  }
  if (view.queryByText(/Auto Sign-in|自动登录|记住用户名和密码/)) throw new Error('不得显示凭据自动登录选项');

  view.rerender(<LoginDialog open error="Invalid credentials" onSubmit={(credentials) => submissions.push(credentials)} />);
  fireEvent.change(usernameInput, { target: { value: 'other-user' } });
  fireEvent.submit(form);
  if (submissions[1]?.acceptedEulaVersion) throw new Error('Login must not submit pre-login consent');
  // Password managers can replace a DOM value without firing a React change.
  usernameInput.value = 'autofilled-third-user';
  fireEvent.submit(form);
  if (submissions[2]?.acceptedEulaVersion) throw new Error('Autofill account replacement must not inherit consent');
  view.rerender(<LoginDialog open={false} onSubmit={(credentials) => submissions.push(credentials)} />);
  view.rerender(<LoginDialog open onSubmit={(credentials) => submissions.push(credentials)} />);
  if (requests !== 0) throw new Error('Opening or retrying login must not fetch the local EULA API');
  cleanup();
  window.localStorage.clear();
})();

console.log('LoginDialog component test passed');

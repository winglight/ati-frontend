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

  const submissions: Array<{
    username: string;
    password: string;
    autoLogin: boolean;
    eulaAccepted: boolean;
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
  const eulaCheckbox = view.getByLabelText(
    /我已阅读并同意当前 EULA|I have read and accept the current EULA/,
  ) as HTMLInputElement;
  const eulaLink = view.getByRole('link', { name: 'EULA' }) as HTMLAnchorElement;

  if (eulaLink.href !== 'https://ati.broyustudio.com/terms') {
    throw new Error('EULA 应链接到产品网站的用户协议页面');
  }
  if (
    view.queryByText(/版本 draft-|version draft-/i) ||
    view.queryByText(/查看 EULA|View EULA/)
  ) {
    throw new Error('登录窗不应显示 EULA 版本或独立查看按钮');
  }

  await waitFor(() => {
    const currentUsername: string = usernameInput.value;
    const currentPassword: string = passwordInput.value;
    if (currentUsername !== 'stale-user') {
      throw new Error('登录表单应先加载本地保存的用户名');
    }
    if (currentPassword !== 'stale-password') {
      throw new Error('登录表单应先加载本地保存的密码');
    }
  });

  fireEvent.change(usernameInput, { target: { value: 'fresh-user' } });
  fireEvent.change(passwordInput, { target: { value: 'fresh-password' } });
  fireEvent.click(eulaCheckbox);

  const form: HTMLFormElement | null = usernameInput.closest('form');
  if (!form) {
    throw new Error('登录表单应存在');
  }
  fireEvent.submit(form);

  if (submissions.length !== 1) {
    throw new Error('提交登录表单后应触发一次 onSubmit');
  }
  const submittedCredentials:
    | { username: string; password: string; autoLogin: boolean; eulaAccepted: boolean }
    | undefined = submissions[0];
  if (!submittedCredentials) {
    throw new Error('应存在已提交的登录凭据');
  }
  const submittedUsername: string = submittedCredentials.username;
  const submittedPassword: string = submittedCredentials.password;
  const submittedAutoLogin: boolean = submittedCredentials.autoLogin;
  if (submittedUsername !== 'fresh-user') {
    throw new Error('应提交输入框当前展示的用户名');
  }
  if (submittedPassword !== 'fresh-password') {
    throw new Error('应提交输入框当前展示的密码');
  }
  if (!submittedAutoLogin) {
    throw new Error('自动登录应保持选中状态');
  }
  if (!submittedCredentials.eulaAccepted) {
    throw new Error('登录时应提交 EULA 同意状态');
  }

  cleanup();
  window.localStorage.clear();
})();

console.log('LoginDialog component test passed');

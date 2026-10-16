import { render, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { store } from '@store/index';
import { recoveryUnavailable } from '@store/slices/authSlice';
import i18n from '@i18n';
import LoginDialog from './LoginDialog';
import { SessionRecoveryScreen } from './SessionRecovery';

for (const language of ['en', 'zh']) {
  await i18n.changeLanguage(language);
  const english = language === 'en';
  const retry = english ? 'Retry session' : '重试恢复会话';
  const signIn = english ? 'Sign in again' : '重新登录';
  const back = english ? 'Back to recovery' : '返回会话恢复';
  const diagnostic = 'HTTP 404: recovery route unavailable';
  let calls = 0;
  globalThis.fetch = async (input) => { if (!String(input).includes('/eula/current')) calls++; return new Response('{}', { status: 503 }); };
  store.dispatch(recoveryUnavailable(diagnostic));
  const view = render(<Provider store={store}><SessionRecoveryScreen /></Provider>);
  if (!view.getByRole('button', { name: retry }).className) throw new Error('Retry must use designed button styling');
  if (view.getByRole('alert').textContent !== diagnostic) throw new Error('Must preserve diagnostic details');
  fireEvent.click(view.getByRole('button', { name: signIn }));
  const cancel = view.getByRole('button', { name: back });
  if (!cancel.className) throw new Error('Back must use secondary button styling');
  const inputs = view.getAllByRole('textbox');
  const submit = view.getByRole('button', { name: english ? 'Sign In' : '登录' });
  submit.focus();
  fireEvent.keyDown(submit, { key: 'Tab' });
  if (document.activeElement !== inputs[0]) throw new Error('Dialog must contain forward tab focus');
  fireEvent.keyDown(inputs[0], { key: 'Tab', shiftKey: true });
  if (document.activeElement !== submit) throw new Error('Dialog must contain reverse tab focus');
  fireEvent.keyDown(submit, { key: 'Escape' });
  await waitFor(() => {
    if (document.activeElement !== view.getByRole('button', { name: signIn })) throw new Error('Cancel must return keyboard focus');
  });
  if (calls) throw new Error('Opening and cancelling must not change authentication');
  cleanup();
}
await i18n.changeLanguage('en');
let cancelled = false;
const busy = render(<LoginDialog open loading onCancel={() => { cancelled = true; }} onSubmit={() => { throw new Error('Busy form must not submit'); }} />);
for (const button of busy.getAllByRole('button')) {
  if (!(button as HTMLButtonElement).disabled) throw new Error('Busy auth actions must be disabled');
}
fireEvent.keyDown(busy.getByRole('dialog'), { key: 'Escape' });
fireEvent.submit(busy.getByRole('button', { name: 'Signing In…' }).closest('form')!);
if (cancelled) throw new Error('Busy login must not cancel');
cleanup();
console.log('Auth design: single-locale labels, preserved errors, focus containment/return and loading guards');

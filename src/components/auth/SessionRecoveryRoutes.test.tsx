import i18n from '@i18n';
import { Suspense } from 'react';
import { render, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { useAppRoutes } from '@router';
import { store } from '@store/index';
import { recoveryUnavailable } from '@store/slices/authSlice';

const token = `e30.${btoa(JSON.stringify({ sub: 'fixture-user', exp: 4102444800 }))}.signature`;
let status = 503, loginCalls = 0, accepts = 0;
let release: (() => void) | undefined;
const response = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
globalThis.fetch = async (input) => {
  const url = String(input);
  if (url.includes('/api/login')) {
    loginCalls++;
    await new Promise<void>((resolve) => { release = resolve; });
    return status === 200 ? response({ access_token: token, expires_in: 900 }) : response({ detail: 'fixture' }, status);
  }
  if (url.includes('/eula/accept')) { accepts++; throw new Error('Must not auto-accept'); }
  if (url.includes('/eula/current')) return response({ version: 'v1', content: 'Fixture terms', accepted: false });
  return response({}, 503);
};
function Routes() { return useAppRoutes(); }
await i18n.changeLanguage('en');
store.dispatch(recoveryUnavailable('Recovery unavailable'));
const view = render(<Provider store={store}><MemoryRouter initialEntries={['/orders']}><Suspense fallback={<div>Loading route</div>}><Routes /></Suspense></MemoryRouter></Provider>);
fireEvent.click(await view.findByRole('button', { name: /Sign in again/ }));
for (const nextStatus of [503, 401, 200]) {
  status = nextStatus;
  const username = await view.findByPlaceholderText(/请输入用户名|Enter username/);
  fireEvent.change(username, { target: { value: 'fixture-user' } });
  fireEvent.change(view.getByPlaceholderText(/请输入密码|Enter password/), { target: { value: 'synthetic-only' } });
  fireEvent.submit(username.closest('form')!);
  await waitFor(() => { if (store.getState().auth.status !== 'loading' || view.queryByPlaceholderText(/请输入用户名|Enter username/)) throw new Error('Parent route must unmount login while loading'); });
  await waitFor(() => { if (!release) throw new Error('Login request not pending'); });
  release!(); release = undefined;
  if (nextStatus !== 200) {
    await view.findByPlaceholderText(/请输入用户名|Enter username/);
    if (store.getState().auth.status !== 'unauthenticated' || !view.getByText(nextStatus === 503 ? 'The sign-in service is temporarily unavailable (HTTP 503). Please try again later.' : 'Sign-in failed. Check your username and password.')) throw new Error('Login failure must remain visible and retryable');
  }
}
await view.findByRole('dialog', { name: 'EULA agreement' });
if (accepts || loginCalls !== 3 || store.getState().auth.consentStatus === 'accepted') throw new Error('Successful sign-in must not bypass consent');
cleanup();
console.log('Actual protected routes: unavailable -> loading unmount -> 503/401 login retry -> authenticated EULA gate');

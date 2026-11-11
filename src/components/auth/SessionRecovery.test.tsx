import { browserSession } from '@services/browserSession';
import i18n from '@i18n';
import { render, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { store } from '@store/index';
import { recoveryUnavailable, hydrateCurrentUser } from '@store/slices/authSlice';
import { SessionRecoveryScreen, SessionRecoveryNotice } from './SessionRecovery';
let calls = 0;
globalThis.fetch = async (input) => { if (!String(input).includes('/eula/current')) calls++; return new Response('{}', { status: 503 }); };
await i18n.changeLanguage('en');
store.dispatch(recoveryUnavailable('Temporary outage'));
const view = render(<Provider store={store}><SessionRecoveryScreen /></Provider>);
fireEvent.click(view.getByRole('button', { name: /Sign in again/ }));
if (!view.getByRole('dialog') || calls || store.getState().auth.status !== 'unavailable') throw new Error('Opening login must not logout, refresh or authenticate');
fireEvent.click(view.getByRole('button', { name: /Back to recovery/ }));
if (view.queryByRole('dialog') || !view.getByRole('button', { name: /Retry session/ }) || calls) throw new Error('Cancel must preserve recoverability without writes');
fireEvent.click(view.getByRole('button', { name: /Sign in again/ }));
if (!view.getByRole('dialog') || calls) throw new Error('Repeated opening must work without writes');
cleanup();
console.log('Unavailable recovery has a reversible explicit sign-in exit');

// A successful identity snapshot must not hide a paused chart's explicit retry.
{
  const access = `e30.${btoa(JSON.stringify({ sub: 'fixture-user', exp: 4102444800 }))}.signature`;
  let refreshes = 0;
  globalThis.fetch = async input => {
    const refresh = String(input).includes('/auth/refresh');
    if (refresh) refreshes++;
    return new Response(JSON.stringify(refresh ? {access_token: access, expires_in: 900}
      : {version: 'v1', content: 'Fixture', accepted: true, accepted_version: 'v1'}), {status:200});
  };
  await browserSession.recover();
  const notice = render(<Provider store={store}><SessionRecoveryNotice /></Provider>);
  await act(async () => browserSession.requireRecovery('实时连接认证暂时无法恢复。自动重试已暂停，请重试恢复会话。'));
  await act(async () => { await browserSession.recover(access); });
  await act(async () => { store.dispatch(hydrateCurrentUser(store.getState().auth.user!)); });
  if (!notice.getByText(/Automatic retries are paused/) || !notice.getByRole('button', {name:'Retry session'})) throw new Error('Paused realtime retry must survive ordinary refresh and auth.current');
  if (store.getState().auth.error) throw new Error('Fixture must actually clear generic Redux error');
  await act(async () => { fireEvent.click(notice.getByRole('button', {name:'Retry session'})); });
  await waitFor(() => { if (notice.queryByRole('button', {name:'Retry session'})) throw new Error('Successful explicit retry clears notice'); });
  if (browserSession.getRecoveryNotice() !== null || refreshes !== 2) throw new Error('Explicit recovery reuses already refreshed access and clears paused state');
  cleanup();
}

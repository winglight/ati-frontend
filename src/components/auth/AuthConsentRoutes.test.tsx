import { Suspense } from 'react';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useAppRoutes } from '@router';
import { store } from '@store/index';
import { browserSession } from '@services/browserSession';
import { loadStoredSession, checkCurrentEula } from '@store/thunks/auth';
import i18n from '@i18n';

const token = `e30.${btoa(JSON.stringify({ sub: 'fixture-user', exp: 4102444800 }))}.signature`;
let refreshStatus = 401, accepted = false, version = 'v1', refreshes = 0, accepts = 0;
let termsStatus = 200, versionConflict = false;
let holdTerms: Promise<void> | null = null;
let releaseTerms: (() => void) | undefined;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.includes('/auth/refresh')) { refreshes++; return refreshStatus === 200 ? json({ access_token: token }) : json({}, refreshStatus); }
  if (url.includes('/api/login')) return json({ access_token: token });
  if (url.includes('/eula/accept')) {
    if (versionConflict) { versionConflict = false; version = 'v4'; return json({ detail: { code: 'eula_version_changed' } }, 409); }
    const body = JSON.parse(String(init?.body)) as { agreed: boolean; version: string };
    if (!body.agreed || body.version !== version) throw new Error('Must accept only displayed current version');
    accepts++; accepted = true;
  }
  if (url.includes('/eula/current') && termsStatus !== 200) return json({}, termsStatus);
  if (holdTerms) await holdTerms;
  return json({ version, content: `Fixture terms ${version}`, accepted, accepted_version: accepted ? version : null });
};
function Routes() { const routes = useAppRoutes(); const location = useLocation(); return <><span data-testid="location">{location.pathname}</span>{routes}</>; }
const tree = () => <Provider store={store}><MemoryRouter initialEntries={['/orders']}><Suspense fallback={<div>Loading route</div>}><Routes /></Suspense></MemoryRouter></Provider>;
await i18n.changeLanguage('en');
await store.dispatch(loadStoredSession());
const view = render(tree());
const username = await view.findByPlaceholderText('Enter username');
if (view.queryByRole('checkbox')) throw new Error('Login must authenticate before requesting EULA consent');
fireEvent.change(username, { target: { value: 'fixture-user' } });
fireEvent.change(view.getByPlaceholderText('Enter password'), { target: { value: 'fixture-only' } });
holdTerms = new Promise<void>((resolve) => { releaseTerms = resolve; });
fireEvent.submit(username.closest('form')!);
await waitFor(() => { if (store.getState().auth.consentStatus !== 'checking') throw new Error('Post-login check not pending'); });
if (view.queryByRole('dialog', { name: 'EULA agreement' }) || !view.queryByRole('status')) throw new Error('Post-login agreement lookup must show ordinary loading without a consent popup');
await act(async () => { holdTerms = null; releaseTerms!(); });
await view.findByRole('dialog', { name: 'EULA agreement' });
if ((view.getByRole('checkbox') as HTMLInputElement).checked || accepts) throw new Error('Consent must start unchecked');
fireEvent.click(view.getByRole('checkbox'));
fireEvent.click(view.getByRole('button', { name: /Accept and continue/ }));
await waitFor(() => { if (store.getState().auth.consentStatus !== 'accepted' || view.getByTestId('location').textContent !== '/orders') throw new Error('Explicit login checkbox should complete consent and return to protected route'); });
if (Number(accepts) !== 1 || Number(refreshes) !== 1 || view.queryByRole('dialog')) throw new Error('Login must not trigger a refresh/consent loop');

refreshStatus = 200;
holdTerms = new Promise<void>((resolve) => { releaseTerms = resolve; });
await act(async () => { await browserSession.recover(token); });
view.rerender(tree());
if (view.queryByRole('dialog') || store.getState().auth.consentStatus !== 'accepted') throw new Error('Accepted route must remain stable during same-user refresh and delayed terms revalidation');
await act(async () => { holdTerms = null; releaseTerms!(); });
await waitFor(() => { if (store.getState().auth.consentRequestId) throw new Error('Terms check unfinished'); });
if (Number(accepts) !== 1 || Number(refreshes) !== 2) throw new Error('Refresh must not accept or recursively refresh');

termsStatus = 503;
await act(async () => { await store.dispatch(checkCurrentEula()); });
await view.findByRole('dialog', { name: 'EULA agreement' });
if (store.getState().auth.consentStatus !== 'unavailable' || !store.getState().auth.token) throw new Error('Failed consent revalidation must block business without destroying session');
termsStatus = 200;
await act(async () => { await store.dispatch(checkCurrentEula()); });
if (view.queryByRole('dialog')) throw new Error('Successful accepted revalidation restores protected route');

version = 'v2'; accepted = false;
await act(async () => { window.dispatchEvent(new Event('ati:eula-required')); });
await view.findByRole('dialog', { name: 'EULA agreement' });
await waitFor(() => { if ((view.getByRole('checkbox') as HTMLInputElement).disabled) throw new Error('New terms pending'); });
if ((view.getByRole('checkbox') as HTMLInputElement).checked) throw new Error('New version needs fresh consent');
view.rerender(tree());
if (view.getByTestId('location').textContent !== '/orders' || Number(refreshes) !== 2 || Number(accepts) !== 1) throw new Error('Consent is an in-place modal, never a route/refresh loop');
fireEvent.click(view.getByRole('checkbox'));
// Simulate a deployment changing terms after the user checked the displayed version.
version = 'v3';
fireEvent.click(view.getByRole('button', { name: /Accept and continue/ }));
await waitFor(() => { if (store.getState().auth.eula?.version !== 'v3' || (view.getByRole('checkbox') as HTMLInputElement).checked) throw new Error('Stale consent must reload and reset checkbox'); });
if (Number(accepts) !== 1) throw new Error('Must not submit acceptance of a newer version');
versionConflict = true;
fireEvent.click(view.getByRole('checkbox'));
fireEvent.click(view.getByRole('button', { name: /Accept and continue/ }));
await waitFor(() => { if (store.getState().auth.eula?.version !== 'v4' || (view.getByRole('checkbox') as HTMLInputElement).checked) throw new Error('Server409 must reload current version and require new consent'); });
fireEvent.click(view.getByRole('checkbox'));
fireEvent.click(view.getByRole('button', { name: /Accept and continue/ }));
await waitFor(() => { if (store.getState().auth.consentStatus !== 'accepted' || view.queryByRole('dialog')) throw new Error('Current explicit acceptance should close modal after server confirmation'); });

refreshStatus = 401;
await act(async () => { await browserSession.recover(token).catch(() => undefined); });
await view.findByPlaceholderText('Enter username');
view.rerender(tree());
await act(async () => { await store.dispatch(checkCurrentEula()); });
if (Number(refreshes) !== 3 || store.getState().auth.token || view.queryByRole('dialog', { name: 'EULA agreement' })) throw new Error('Terminal refresh401 must settle at login without consent/refresh loop');
cleanup();
console.log('Protected routes: initial401, login checkbox acceptance, stable refresh revalidation, version change, explicit modal acceptance, terminal401');

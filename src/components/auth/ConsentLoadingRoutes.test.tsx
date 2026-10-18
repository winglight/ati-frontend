import { Suspense } from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useAppRoutes } from '@router';
import { store } from '@store/index';
import { loadStoredSession, checkCurrentEula } from '@store/thunks/auth';
import i18n from '@i18n';

const token = `e30.${btoa(JSON.stringify({ sub: 'fixture-user', exp: 4102444800 }))}.signature`;
let releaseTerms!: () => void;
let held: Promise<void> | null = new Promise((resolve) => { releaseTerms = resolve; });
let accepted = false, termsStatus = 200, accepts = 0, refreshes = 0;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
globalThis.fetch = async (input) => {
  const url = String(input);
  if (url.includes('/auth/refresh')) { refreshes++; return json({ access_token: token }); }
  if (url.includes('/eula/accept')) { accepts++; throw new Error('Loading must never accept terms'); }
  if (url.includes('/eula/current')) {
    if (held) await held;
    return json({ version: 'v2', content: 'New terms', accepted, accepted_version: accepted ? 'v2' : null }, termsStatus);
  }
  return json({}, 503);
};
function Routes() {
  const routes = useAppRoutes();
  const location = useLocation();
  return <><span data-testid="location">{location.pathname}</span>{routes}</>;
}
await i18n.changeLanguage('en');
await store.dispatch(loadStoredSession());
if (store.getState().auth.consentStatus !== 'checking') throw new Error('Cold refresh fixture must have unresolved consent');
const views = ['/orders', '/onboarding'].map((path) => render(
  <Provider store={store}><MemoryRouter initialEntries={[path]}><Suspense fallback={<div>Loading route</div>}><Routes /></Suspense></MemoryRouter></Provider>
));
const assertQuietLoading = () => {
  for (const view of views) {
    const root = view.container;
    if (root.querySelector('[role="dialog"], [role="presentation"], button, input')) throw new Error('Pending consent must not display an overlay or protected controls');
    if (!root.querySelector('[role="status"]')?.textContent) throw new Error('Pending route must show ordinary loading rather than a blank page');
    if (/Checking agreement|正在确认协议状态/.test(root.textContent ?? '')) throw new Error('Agreement checking prompt must be removed');
  }
};
assertQuietLoading();
let repeated!: ReturnType<typeof store.dispatch>;
await act(async () => { repeated = store.dispatch(checkCurrentEula()); });
assertQuietLoading();
await act(async () => { held = null; releaseTerms(); await repeated; });
for (const view of views) {
  const checkbox = view.container.querySelector('input[type="checkbox"]') as HTMLInputElement;
  if (!view.container.querySelector('[role="dialog"]') || !checkbox || checkbox.checked) throw new Error('Actual new terms still require explicit unchecked consent in both route guards');
}
// A retry failure remains actionable and fail-closed without triggering another refresh.
termsStatus = 503;
await act(async () => { await store.dispatch(checkCurrentEula()); });
for (const view of views) {
  if (!view.container.querySelector('[role="alert"]')) throw new Error('Failed lookup must show a clear error');
  if (!view.container.textContent?.includes('Sign out') || !view.container.textContent.includes('Refresh agreement')) throw new Error('Failed lookup must offer exit and retry');
}
termsStatus = 200; accepted = true;
held = new Promise((resolve) => { releaseTerms = resolve; });
fireEvent.click(within(views[0].container).getByRole('button', { name: 'Refresh agreement' }));
assertQuietLoading();
// Keep the business route gated by license state after acceptance; onboarding has
// its own network bootstrap, which is outside this focused loading regression.
views[1].unmount(); views.pop();
await act(async () => { held = null; releaseTerms(); });
await waitFor(() => { if (store.getState().auth.consentStatus !== 'accepted') throw new Error('Accepted retry not resolved'); });
if (views[0].container.querySelector('[role="dialog"]')) throw new Error('Accepted consent must not show a dialog');
if (views[0].container.querySelector('[data-testid="location"]')?.textContent !== '/orders' || refreshes !== 1 || accepts !== 0) throw new Error('Checks must not redirect, refresh repeatedly, or autoaccept');
cleanup();
console.log('Both route guards: cold refresh, repeated checks, required new terms, failed retry and accepted retry without a checking popup');

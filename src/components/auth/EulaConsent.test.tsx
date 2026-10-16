import i18n from '@i18n';
import { render, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { Provider, useSelector } from 'react-redux';
import { store, type RootState } from '@store/index';
import { browserSession } from '@services/browserSession';
import { checkCurrentEula } from '@store/thunks/auth';
import EulaConsent from './EulaConsent';

const token = `e30.${btoa(JSON.stringify({ sub: 'fixture-user', exp: 4102444800 }))}.signature`;
let status = 503, accepted = false, accepts = 0;
const response = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'Content-Type': 'application/json' } });
const payload = () => ({ version: 'fixture-v1', content: 'Displayed current terms', document_path: 'terms', accepted, accepted_version: accepted ? 'fixture-v1' : null });
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes('/api/login')) return response({ access_token: token, expires_in: 900 });
  if (url.includes('/eula/accept')) { accepts++; if (status === 200) accepted = true; return response(payload(), status); }
  return response(payload());
}) as typeof fetch;
await i18n.changeLanguage('en');
await browserSession.authenticate('fixture-user', 'one-use');
await store.dispatch(checkCurrentEula());
function Guard() {
  const consent = useSelector((state: RootState) => state.auth.consentStatus);
  return consent === 'accepted' ? <div>Business unlocked</div> : <EulaConsent />;
}
const view = render(<Provider store={store}><Guard /></Provider>);
const accept = view.getByRole('button', { name: /Accept and continue/ }) as HTMLButtonElement;
if (!accept.disabled || accepts) throw new Error('Terms must start unchecked, with no acceptance writes');
if (!view.getByText('Displayed current terms')) throw new Error('Show actual current content');
fireEvent.click(view.getByRole('checkbox'));
fireEvent.click(accept);
await waitFor(() => { if (!view.queryByRole('alert')) throw new Error('Consent failure must be visible'); });
if (!store.getState().auth.token || view.queryByText('Business unlocked')) throw new Error('503 must preserve session while business stays blocked');
status = 200;
fireEvent.click(view.getByRole('button', { name: /Accept and continue/ }));
await waitFor(() => { if (!view.queryByText('Business unlocked')) throw new Error('Explicit acceptance should unlock gate'); });
if (accepts !== 2) throw new Error('Only explicit button clicks accept consent');
cleanup();
console.log('EULA recovery panel explicit consent and503 UI test passed');

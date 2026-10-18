import { configureStore } from '@reduxjs/toolkit';
import { browserSession } from './browserSession';
import { installGlobalFetchGuard } from './fetchGuard';
import { store, type AppDispatch } from '@store/index';
import { loginWithCredentials, checkCurrentEula, acceptSessionEula, __AUTH_TESTING__ } from '@store/thunks/auth';
import { login as loginApi, AuthApiError } from './authApi';

function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
const token = `e30.${btoa(JSON.stringify({ sub: 'fixture-account', exp: 4102444800 }))}.signature`;
let accepted = false, version = 'v1', acceptStatus = 503, loginStatus = 200;
let refreshes = 0, acceptCalls = 0;
let slowLogin: Promise<void> | null = null;
let finishLogin: (() => void) | null = null;
let loginDetail: unknown = 'Invalid username or password';
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const eula = () => ({ version, content: `Fixture ${version} terms`, document_path: 'terms', accepted, accepted_version: accepted ? version : null });
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.includes('/api/login')) {
    if (slowLogin) await slowLogin;
    return loginStatus === 200 ? json({ access_token: token, expires_in: 900 }) : json({ detail: loginDetail }, loginStatus);
  }
  if (url.includes('/api/auth/refresh')) { refreshes++; return json({ access_token: token, expires_in: 900 }); }
  if (url.includes('/api/license/eula/current')) return json(eula());
  if (url.includes('/api/license/eula/accept')) {
    acceptCalls++;
    assert(init?.body === JSON.stringify({ agreed: true, version }), 'Consent binds the explicitly reviewed version');
    if (acceptStatus === 200) accepted = true;
    return json(acceptStatus === 200 ? eula() : { detail: 'temporarily unavailable' }, acceptStatus);
  }
  return json({ detail: { code: 'eula_acceptance_required' } }, 403);
}) as typeof fetch;
installGlobalFetchGuard(store); globalThis.fetch = window.fetch;
const captured: unknown[] = [];
const recordingStore = configureStore({ reducer: (state = {}) => state, middleware: (getDefault) => getDefault().concat(() => (next) => (action) => { captured.push(action); return next(action); }) });
await loginWithCredentials({ username: 'private-login-name', password: 'never-in-redux' })(recordingStore.dispatch as unknown as AppDispatch);
await store.dispatch(checkCurrentEula());
assert(!JSON.stringify(captured).includes('never-in-redux') && !JSON.stringify(captured).includes('private-login-name'), 'Redux lifecycle actions must contain neither username nor password');
assert(store.getState().auth.consentStatus === 'required' && store.getState().auth.token === token, 'Login restores identity but gates business on explicit consent');
assert(Number(acceptCalls) === 0, 'Login never automatically accepts terms');
await store.dispatch(acceptSessionEula());
assert(store.getState().auth.consentStatus === 'required' && store.getState().auth.token === token, 'Consent503 preserves session and explicit retry UI');
await browserSession.recover(token); await store.dispatch(checkCurrentEula());
assert(store.getState().auth.consentStatus === 'required' && Number(acceptCalls) === 1, 'Refresh after consent503 does not auto-accept');
acceptStatus = 200; await store.dispatch(acceptSessionEula());
assert(store.getState().auth.consentStatus === 'accepted', 'Explicit successful consent opens gate');
await browserSession.recover(token); await store.dispatch(checkCurrentEula());
assert(store.getState().auth.consentStatus === 'accepted' && Number(acceptCalls) === 2, 'Accepted session restores without extra consent writes');
version = 'v2'; accepted = false;
await window.fetch('/api/business', { headers: { Authorization: `Bearer ${token}` } });
await store.dispatch(checkCurrentEula());
assert(store.getState().auth.consentStatus === 'required' && store.getState().auth.eula?.version === 'v2', 'Business EULA403 leads to latest content review, not logout');
assert(Number(refreshes) === 2, 'EULA403 never rotates refresh credentials');
loginStatus = 403;
const invalid = await loginApi('fixture', 'invalid').catch((error: unknown) => error);
assert(invalid instanceof AuthApiError && invalid.message.includes('账号密码'), 'Existing bad-credential403 has the correct user message');
loginDetail = { code: 'browser_origin_denied' };
const denied = await loginApi('fixture', 'invalid').catch((error: unknown) => error);
assert(denied instanceof AuthApiError && !denied.message.includes('账号密码'), 'Security403 is not mislabeled wrong password');
console.log('Actual Trading consent recovery + Redux credential redaction integration passed');

assert(__AUTH_TESTING__.pendingCredentialHandoffs() === 0, 'Successful handoff is deleted');
loginStatus = 403;
await loginWithCredentials({ username: 'private-login-name', password: 'never-in-redux' })(recordingStore.dispatch as unknown as AppDispatch);
assert(__AUTH_TESTING__.pendingCredentialHandoffs() === 0, 'Failed handoff is deleted');
loginStatus = 200;
slowLogin = new Promise<void>((resolve) => { finishLogin = resolve; });
const aborted = loginWithCredentials({ username: 'private-login-name', password: 'never-in-redux' })(recordingStore.dispatch as unknown as AppDispatch);
aborted.abort(); await aborted;
assert(__AUTH_TESTING__.pendingCredentialHandoffs() === 0, 'Aborted handoff is deleted');
assert(finishLogin, 'Aborted fixture must resolve'); (finishLogin as () => void)(); await Promise.resolve(); await Promise.resolve();
assert(browserSession.getToken() === null, 'An aborted login cannot reanimate a late successful response');
assert(!JSON.stringify(captured).includes('never-in-redux'), 'Failure and abort actions never copy credential values');

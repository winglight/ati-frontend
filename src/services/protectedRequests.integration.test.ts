import { browserSession } from './browserSession';
import { installGlobalFetchGuard, isBrowserSessionApiRequest } from './fetchGuard';
import { fetchRuntimeStatus } from './systemApi';
import { fetchLogs } from './logsApi';
import { fetchBrokerAdapters, validateBrokerAdapter } from './brokerRuntimeApi';
import { fetchScreenerCapability } from './screenersApi';
import { getIndicator, listIndicators } from '@features/indicators/services/indicatorApi';
import { store } from '@store/index';

function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
const jwt = (suffix: string, exp = 4102444800) => `e30.${btoa(JSON.stringify({ sub: 'fixture', sid: 'fixture-session', exp, suffix }))}.signature`;
const a = jwt('a'), b = jwt('b'), c = jwt('c', Math.floor(Date.now() / 1000) + 60), d = jwt('d'), e = jwt('e');
let validToken = a, loginToken = a, nextToken = b;
let refreshes = 0, unauthorized = 0;
let holdAccountResponse: Promise<void> | null = null;
let releaseAccountResponse: (() => void) | undefined;
let holdLogin: Promise<void> | null = null;
let releaseLogin: (() => void) | undefined;
let holdRefresh: Promise<void> | null = null;
let releaseRefresh: (() => void) | undefined;
let releaseStale: (() => void) | undefined;
const calls: Array<{ path: string; method: string; authorization: string | null; body: string }> = [];
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
window.fetch = async (input, init) => {
  const request = new Request(typeof input === 'string' ? new URL(input, window.location.origin) : input, init);
  const path = new URL(request.url).pathname;
  const authorization = request.headers.get('Authorization');
  const body = ['GET', 'HEAD'].includes(request.method) ? '' : await request.text();
  calls.push({ path, method: request.method, authorization, body });
  if (path.endsWith('/login')) {
    assert(!authorization, 'login never receives access Bearer auth');
    if (holdLogin) await holdLogin;
    validToken = loginToken;
    return json({ access_token: loginToken });
  }
  if (path.endsWith('/auth/refresh')) {
    refreshes++;
    assert(!authorization && request.credentials === 'include', 'refresh uses its cookie without an injected access token');
    if (holdRefresh) await holdRefresh;
    validToken = nextToken;
    return json({ access_token: nextToken });
  }
  if (path.endsWith('/auth/logout')) return json({});
  if (path.endsWith('/license/eula/current')) return json({ version: 'fixture', content: 'Terms', accepted: true, accepted_version: 'fixture' });
  if (path === '/api/data/deferred' && calls.filter((call) => call.path === path).length === 1) {
    await new Promise<void>((resolve) => { releaseStale = resolve; });
    // Only the first attempt is delayed and unauthorized.
    if (calls.filter((call) => call.path === path).length === 1) return json({}, 401);
  }
  if (path === '/api/orders/account-switch') { if (holdAccountResponse) await holdAccountResponse; return json({}, 401); }
  if (path === '/api/orders/always-unauthorized') return json({}, 401);
  if (path.includes('/probe') || path.startsWith('/assets/')) return json({});
  if (authorization !== `Bearer ${validToken}`) { unauthorized++; return json({}, 401); }
  if (path.endsWith('/indicators')) return json({ items: [] });
  if (path.endsWith('/validate')) return json({ valid: true });
  if (path.endsWith('/request-body')) {
    assert(request.headers.get('X-Fixture') === 'kept' && body === '{"fixture":true}', 'Request object preserves non-auth headers and unread body');
    assert(request.credentials === 'include', 'Request object credentials survive auth injection');
  }
  return json({});
};
installGlobalFetchGuard(store);
globalThis.fetch = window.fetch;

const readProtectedServices = () => Promise.all([
  fetchRuntimeStatus(), fetchLogs(), fetchBrokerAdapters(), fetchScreenerCapability(), listIndicators(null)
]);
await browserSession.authenticate('fixture', 'fixture-password');
await Promise.all(Array.from({ length: 4 }, readProtectedServices));
assert(unauthorized === 0 && refreshes === 0, '20 protected requests after login must send Bearer on their first attempt, with zero401 or refreshes');
await validateBrokerAdapter('fixture');
const controller = new AbortController();
const bodyRequest = new Request('http://localhost/api/orders/request-body', {
  method: 'POST', body: '{"fixture":true}', credentials: 'include', signal: controller.signal,
  headers: { 'X-Fixture': 'kept', 'Content-Type': 'application/json' }
});
assert((await window.fetch(bodyRequest)).ok, 'Headerless mutation Request succeeds on its single initial send');
assert(calls.filter((call) => call.path === '/api/orders/request-body').length === 1, 'Mutation Request body is never replayed');
assert(unauthorized === 0 && refreshes === 0, 'Protected mutations after login do not trigger recovery');

const stale = window.fetch('/api/data/deferred', { headers: { Authorization: `Bearer ${a}` } });
await new Promise((resolve) => setTimeout(resolve, 0));
assert(releaseStale, 'Old-token response fixture is pending');
validToken = 'revoked';
holdRefresh = new Promise<void>((resolve) => { releaseRefresh = resolve; });
const renewals = Promise.all(Array.from({ length: 4 }, readProtectedServices));
await new Promise((resolve) => setTimeout(resolve, 0));
assert(Number(refreshes) === 1, '20 concurrent protected401s share one renewal');
const pendingMutation = validateBrokerAdapter('after-renewal');
assert(releaseRefresh, 'Renewal fixture is held');
releaseRefresh(); holdRefresh = null;
await renewals; await pendingMutation;
releaseStale();
assert((await stale).ok && Number(refreshes) === 1, 'Late old-token401 reuses renewed access without another rotation');
const beforeStaleHeader = unauthorized;
await getIndicator(a, 'stale-callback');
assert(unauthorized === beforeStaleHeader && calls[calls.length - 1].authorization === `Bearer ${b}`, 'Captured known old token is upgraded before its next first send');

// Explicit credentials belonging to another service/identity are never replaced,
// even if an unverified JWT claims the same session id as the browser token.
const spoof = jwt('unobserved');
for (const auth of ['Basic fixture', 'Bearer service-token', `Bearer ${spoof}`]) {
  const result = await window.fetch('/api/orders/always-unauthorized', { headers: { Authorization: auth } });
  assert(result.status === 401 && calls[calls.length - 1].authorization === auth, 'Explicit foreign authorization remains untouched');
}
assert(Number(refreshes) === 1, 'Foreign credentials cannot rotate the browser session');

// Known expiry is renewed before sending any mutation, not after a failed write.
loginToken = c; nextToken = d;
await browserSession.authenticate('fixture', 'fixture-password');
const originalNow = Date.now;
Date.now = () => originalNow() + 120_000;
try {
  const before = unauthorized;
  await Promise.all([readProtectedServices(), validateBrokerAdapter('expiry')]);
  assert(unauthorized === before && Number(refreshes) === 2, 'Concurrent expiring reads and writes renew once before their initial send');
} finally { Date.now = originalNow; }
nextToken = e;
const writesBefore = calls.filter((call) => call.path === '/api/orders/always-unauthorized').length;
const rejectedWrite = await window.fetch('/api/orders/always-unauthorized', { method: 'POST', body: '{"fixture":true}' });
assert(rejectedWrite.status === 401 && Number(refreshes) === 3, 'A rejected write may prepare recovery but preserves its original failure');
assert(calls.filter((call) => call.path === '/api/orders/always-unauthorized').length === writesBefore + 1, 'A mutation returning401 is never automatically replayed');

for (const url of ['https://third-party.example/api/probe', '//cloud.example/api/auth/probe', '/assets/probe.json', '/api-other/probe', '/api/cloud/auth/probe', '/api/oauth/probe']) {
  await window.fetch(url);
  assert(calls[calls.length - 1].authorization === null, 'Unrelated origins and non-API paths receive no access token');
}
const runtimeGlobal = globalThis as typeof globalThis & { __ALGOTRADER_RUNTIME_CONFIG__?: { apiBaseUrl: string } };
runtimeGlobal.__ALGOTRADER_RUNTIME_CONFIG__ = { apiBaseUrl: 'https://backend.example/gateway' };
try {
  for (const url of ['https://backend.example/gateway-other/api/probe', 'https://backend.example/other/probe', 'http://localhost/api/probe']) {
    await window.fetch(url);
    assert(calls[calls.length - 1].authorization === null, 'Configured backend origin and base-path boundaries are strict');
  }
  await window.fetch('https://backend.example/gateway/system/probe');
  assert(calls[calls.length - 1].authorization === `Bearer ${e}`, 'Verified configured-backend API receives the current token');
  for (const path of ['/api/login', '/api/auth/refresh', '/api/auth/logout', '/auth/refresh', '/auth/logout']) {
    assert(!isBrowserSessionApiRequest(`https://backend.example/gateway${path}`), 'Authentication endpoints are excluded from injection');
  }
} finally { delete runtimeGlobal.__ALGOTRADER_RUNTIME_CONFIG__; }
holdLogin = new Promise<void>((resolve) => { releaseLogin = resolve; });
loginToken = jwt('new-login');
const changingAccount = browserSession.authenticate('other-fixture', 'fixture-password');
const beforeAccountChangeRefreshes = refreshes;
holdAccountResponse = new Promise<void>((resolve) => { releaseAccountResponse = resolve; });
const oldIdentityRequest = window.fetch('/api/orders/account-switch', { headers: { Authorization: `Bearer ${e}` } });
await new Promise((resolve) => setTimeout(resolve, 0));
assert(releaseLogin && releaseAccountResponse, 'New login and old identity request fixtures are pending');
releaseLogin(); holdLogin = null;
await changingAccount;
releaseAccountResponse(); holdAccountResponse = null;
const oldIdentityResponse = await oldIdentityRequest;
assert(oldIdentityResponse.status === 401 && refreshes === beforeAccountChangeRefreshes, 'Request with old-generation identity during login must not recover/replay into the new session');
assert(calls.filter((call) => call.path === '/api/orders/account-switch').length === 1, 'Old identity request is never replayed as the new account');
console.log('Protected first-send auth, concurrent renewal, mutation safety, and origin isolation regressions passed');

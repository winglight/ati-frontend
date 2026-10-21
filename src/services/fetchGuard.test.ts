import {
  installGlobalFetchGuard,
  isCloudBindingRequiredFailure,
  shouldIgnoreRequestFailure,
  shouldRecoverSessionFromUnauthorized
} from './fetchGuard';
import { store } from '@store/index';
import { clearToasts } from '@store/slices/toastSlice';

const assertEqual = (actual: unknown, expected: unknown, message: string): void => {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, received ${String(actual)}`);
  }
};

const verifiedHeaders = new Headers({
  'X-Auth-Token-Verified': 'true',
  'X-Auth-User-Present': 'true',
  'X-Auth-Error': 'none'
});

assertEqual(
  shouldRecoverSessionFromUnauthorized(
    { status: 401, headers: verifiedHeaders },
    '/orders/pnl-calendar/overview'
  ),
  false,
  'A downstream PnL 401 with a verified session must not trigger auto-login'
);

assertEqual(
  shouldRecoverSessionFromUnauthorized(
    { status: 401, headers: new Headers({ 'X-Auth-Token-Verified': 'false' }) },
    '/orders/pnl-calendar/overview'
  ),
  true,
  'An unverified session 401 should trigger session recovery'
);

assertEqual(
  shouldIgnoreRequestFailure('https://www.google-analytics.com/g/collect?v=2&tid=G-TEST'),
  true,
  'Google Analytics browser collection failures should be ignored'
);

assertEqual(
  shouldIgnoreRequestFailure('https://region1.google-analytics.com/g/collect?v=2&tid=G-TEST'),
  true,
  'Google Analytics regional collection failures should be ignored'
);

assertEqual(
  shouldIgnoreRequestFailure('https://stats.g.doubleclick.net/g/collect?v=2&tid=G-TEST'),
  true,
  'Google Analytics DoubleClick collection failures should be ignored'
);

assertEqual(
  shouldIgnoreRequestFailure('https://www.google-analytics.com/debug'),
  true,
  'All third-party endpoints should stay outside the system guard'
);

assertEqual(
  shouldIgnoreRequestFailure('/api/orders'),
  false,
  'Trading-system API failures must still be handled'
);

assertEqual(
  isCloudBindingRequiredFailure('cloud_binding_required'),
  true,
  'A dedicated binding error must open the binding flow instead of membership purchase'
);

assertEqual(
  isCloudBindingRequiredFailure('cloud_membership_required', 'cloud_membership_unbound'),
  true,
  'A legacy unbound membership response must not open membership purchase'
);

assertEqual(
  isCloudBindingRequiredFailure('cloud_membership_expired', 'membership_expired'),
  false,
  'An expired bound membership must still open membership purchase'
);

const waitFor = async (predicate: () => boolean, message: string): Promise<void> => {
  const deadline = Date.now() + 1_000;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error(message);
    }
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  }
};

window.localStorage.setItem('algoTrader.autoLogin', 'true');
window.localStorage.setItem(
  'algoTrader.credentials',
  JSON.stringify({ username: 'saved-user', password: 'saved-password' })
);
window.localStorage.removeItem('algoTrader.accessToken');

const recoveredToken = [
  'eyJhbGciOiJub25lIn0',
  'eyJzdWIiOiJzYXZlZC11c2VyIiwicm9sZXMiOlsidXNlciJdLCJleHAiOjQxMDI0NDQ4MDB9',
  ''
].join('.');
const requestedUrls: string[] = [];
const mockedFetch = async (input: RequestInfo | URL): Promise<Response> => {
  const url = typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url;
  requestedUrls.push(url);
  if (url.includes('/orders/spec-daily-metrics')) {
    return new Response(JSON.stringify({ detail: { code: url.includes('unexpected') ? 'UNEXPECTED_ERROR' : 'ACCOUNT_SCOPE_UNAVAILABLE', reason: 'ACCOUNT_UNBOUND' } }), { status: 503 });
  }
  if (url.startsWith('https://www.google.com/')) {
    if (url.includes('reject=true')) throw new TypeError('Failed to fetch');
    return { ok: false, status: 0, type: 'opaque', clone: () => { throw new Error('Opaque response must not be inspected'); } } as unknown as Response;
  }
  if (url.includes('/api/auth/refresh')) {
    return new Response(JSON.stringify({ access_token: recoveredToken, expires_in: 3600 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }
  if (url.includes('/api/license/eula/current')) return new Response(JSON.stringify({ version: 'fixture-v1', content: 'Fixture terms', accepted: true }), { status: 200 });
  if (url.includes('/api/market/historical') || url.includes('/api/strategies')) {
    return new Response(JSON.stringify({ detail: 'Service temporarily unavailable' }), {
      status: url.includes('/api/market/historical') ? 504 : 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
  return new Response(JSON.stringify({ detail: 'Unauthorized' }), {
    status: 401,
    headers: {
      'Content-Type': 'application/json',
      'X-Auth-Token-Verified': 'false'
    }
  });
};
window.fetch = mockedFetch as typeof window.fetch;

installGlobalFetchGuard(store);
globalThis.fetch = window.fetch as typeof globalThis.fetch;
const unauthorizedResponse = await window.fetch('/api/orders');
assertEqual(unauthorizedResponse.status, 401, 'The original request should retain its response');
await waitFor(
  () => store.getState().auth.token === recoveredToken,
  'HttpOnly refresh should recover the expired session'
);
assertEqual(
  store.getState().auth.status,
  'authenticated',
  'Recovered access establishes a provisional authenticated session'
);
assertEqual(
  requestedUrls.some((url) => url.includes('/api/auth/refresh')),
  true,
  'A recoverable 401 should refresh without sending saved credentials'
);
assertEqual(
  requestedUrls.some((url) => url.includes('/api/auth/me')),
  false,
  'Session recovery must not call /api/auth/me'
);
assertEqual(
  store.getState().toast.items.length,
  0,
  'Silent automatic login must not show either the 401 or 200 toast'
);

assertEqual(window.localStorage.getItem('algoTrader.credentials'), null, 'Legacy saved credentials must be deleted');
assertEqual(window.localStorage.getItem('algoTrader.accessToken'), null, 'Access must not be persisted');
assertEqual(requestedUrls.some((url) => url.includes('/api/login')), false, 'Recovery never resends passwords');
window.localStorage.clear();

for (const [url, status] of [['/api/strategies', 500], ['/api/market/historical', 504]] as const) {
  store.dispatch(clearToasts());
  const before = window.location.href;
  const response = await window.fetch(url);
  assertEqual(response.status, status, 'API errors must remain available to the local component');
  const toast = store.getState().toast.items[0];
  assertEqual(toast?.variant, 'error', '500/504 must use the standard error popup');
  assertEqual(toast?.statusCode, status, 'Popup must preserve the response status');
  assertEqual(toast?.debug?.action, `GET ${url}`, 'Issue submission must include the failing request');
  assertEqual(toast?.debug?.response?.includes('Service temporarily unavailable'), true, 'Issue submission must include response details');
  assertEqual(toast?.duration, 30000, 'API errors must follow the standard error popup duration');
  assertEqual(window.location.href, before, 'API errors must not navigate away from the page');
}
store.dispatch(clearToasts());

for (let attempt = 0; attempt < 8; attempt += 1) {
  const response = await window.fetch('/api/orders/spec-daily-metrics?deployment_ids=20');
  assertEqual(response.status, 503, 'Expected metric state remains available to the panel without throttling');
  assertEqual(store.getState().toast.items.length, 0, 'Panel-handled metric state must not show a generic API popup');
}
await window.fetch('/api/orders/spec-daily-metrics?unexpected');
assertEqual(store.getState().toast.items[0]?.statusCode, 503, 'Unexpected metric failures still show an API popup');
store.dispatch(clearToasts());


for (const url of [
  'https://www.google.com/g/collect?v=2&tid=G-TEST',
  '//www.google.com/g/collect',
  'https://external.example/api/orders',
  'http://localhost.external.example/api/orders',
]) {
  assertEqual(shouldIgnoreRequestFailure(url), true, 'External URLs must bypass the guard');
  store.dispatch(clearToasts());
  // Neither opaque telemetry nor external 401s may trigger app error handling.
  const response = await window.fetch(url);
  assertEqual(response.status, url.startsWith('https://www.google.com/') ? 0 : 401, 'External responses must be preserved');
  assertEqual(store.getState().toast.items.length, 0, 'External failures must not produce system toasts');
}

const runtimeGlobal = globalThis as typeof globalThis & { __ALGOTRADER_RUNTIME_CONFIG__?: { apiBaseUrl: string } };
runtimeGlobal.__ALGOTRADER_RUNTIME_CONFIG__ = { apiBaseUrl: 'https://backend.example/api' };
assertEqual(shouldIgnoreRequestFailure('https://backend.example/api/orders'), false, 'Configured backend failures must be handled');
assertEqual(shouldIgnoreRequestFailure('https://backend.example/api-other'), true, 'Backend path matching must respect boundaries');
delete runtimeGlobal.__ALGOTRADER_RUNTIME_CONFIG__;
assertEqual(shouldIgnoreRequestFailure('http://localhost/api/orders'), false, 'Absolute same-origin requests must be handled');

let externalRejected = false;
try { await window.fetch('https://www.google.com/g/collect?reject=true'); }
catch (error) { externalRejected = error instanceof TypeError; }
assertEqual(externalRejected, true, 'External network rejections must remain available to the caller');
assertEqual(store.getState().toast.items.length, 0, 'External rejections must not produce system toasts');

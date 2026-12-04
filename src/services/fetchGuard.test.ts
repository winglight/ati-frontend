import i18n from '@i18n';
import { OPTIONAL_LATEST_BAR_HEADER } from './optionalMarketSnapshot';
import {
  installGlobalFetchGuard,
  extractErrorMessage,
  isCloudBindingRequiredFailure,
  shouldIgnoreRequestFailure,
  shouldRecoverSessionFromUnauthorized
} from './fetchGuard';
import { store } from '@store/index';
import { clearToasts } from '@store/slices/toastSlice';
import { getIndicator, IndicatorApiError, OPTIONAL_INDICATOR_RESTORE_HEADER, restoreActiveIndicator } from '@features/indicators/services/indicatorApi';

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
const longGuidance = { detail: { code: 'spec_upgrade_required', message: 'Upgrade the installed contract.',
  steps: [1, 2, 3, 4].map(index => ({title: `Action ${index}`, description: `Instruction ${index}: ${'detail '.repeat(100)}`})) } };
const mockedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url;
  requestedUrls.push(url);
  if (url.includes('/copilot/sessions/fixture/events')) {
    return new Response('<!DOCTYPE html><title>Web server is down</title>', { status: 521 });
  }
  if (url.includes('/specs/deployments/25/risk-ee/summary')) {
    return new Response(JSON.stringify(longGuidance), {status: 409});
  }
  if (url.includes('/market/bar/latest')) {
    assertEqual(new Headers(init?.headers).has(OPTIONAL_LATEST_BAR_HEADER), false, 'Client-only marker must not reach transport or CORS preflight');
    return new Response(JSON.stringify({ detail: url.includes('unrelated') ? 'Route not found' : url.includes('outage') ? 'Market data streaming service unavailable' : 'No bar data available for symbol' }), { status: url.includes('outage') ? 503 : 404 });
  }
  if (url.includes('/api/indicators/')) {
    assertEqual(new Headers(init?.headers).has(OPTIONAL_INDICATOR_RESTORE_HEADER), false, 'Indicator restore marker stays in the browser');
    if (url.includes('/available?')) return new Response(JSON.stringify({ id: 'available' }), { status: 200 });
    const code = url.includes('/outage?') ? 'indicator_database_unavailable'
      : url.includes('/missing-route?') ? 'route_not_found' : 'indicator_not_found';
    return new Response(JSON.stringify({ detail: { code } }), { status: code === 'indicator_database_unavailable' ? 503 : 404 });
  }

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
  const response = await window.fetch('/api/copilot/sessions/fixture/events', {headers: {Accept: 'text/event-stream'}});
  assertEqual(response.status, 521, 'Push failures remain available to the reconnect owner without throttling');
  assertEqual(store.getState().toast.items.length, 0, 'Reconnecting Copilot displays its local connection error without repeated HTML popups');
}
await window.fetch('/api/copilot/sessions/fixture/events');
assertEqual(store.getState().toast.items[0]?.statusCode, 521, 'Ordinary reads retain API error reporting');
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


// The real global wrapper must distinguish an optional chart miss from an API failure.
await i18n.changeLanguage('en');

store.dispatch(clearToasts());
const rejectedSummary = await window.fetch('/api/specs/deployments/25/risk-ee/summary');
assertEqual(rejectedSummary.status, 409, 'Business rejection keeps the original status');
const contractWarning = store.getState().toast.items[0];
assertEqual(contractWarning.variant, 'warning', 'BUG-611 long structured response retains business classification');
assertEqual(contractWarning.message.split('\n').length, 5, 'All four steps survive JSON diagnostic truncation');
assertEqual(contractWarning.message.includes('4. Action 4: Instruction 4:'), true, 'The final step is preserved');
assertEqual((contractWarning.debug?.response?.length ?? Infinity) <= 1500, true, 'Diagnostic text remains bounded separately');
store.dispatch(clearToasts());
for (let attempt = 0; attempt < 8; attempt += 1) {
  const response = await window.fetch('/api/market/bar/latest?symbol=UUUU&timeframe=bar_1d', {
    headers: { [OPTIONAL_LATEST_BAR_HEADER]: 'true' }
  });
  assertEqual(response.status, 404, 'Optional cache miss keeps real HTTP status');
  assertEqual(store.getState().toast.items.length, 0, 'Known optional cache miss does not pop up or throttle');
}
for (const [query, optional, status] of [
  ['required', false, 404], ['unrelated', true, 404], ['outage', true, 503]
] as const) {
  store.dispatch(clearToasts());
  await window.fetch(`/api/market/bar/latest?symbol=UUUU&${query}`, {
    headers: optional ? { [OPTIONAL_LATEST_BAR_HEADER]: 'true' } : undefined
  });
  const toast = store.getState().toast.items[0];
  assertEqual(toast?.statusCode, status, 'Required or unexpected failures remain visible');
  assertEqual(toast?.title, 'API request result', 'English UI uses English toast title');
  assertEqual(toast?.debug?.expected, 'API returns 200', 'English diagnostic expectation is localized');
  assertEqual(/[\u4e00-\u9fff]/.test(`${toast?.message} ${toast?.debug?.result}`), false, 'English failure wrappers contain no hardcoded Chinese');
}
store.dispatch(clearToasts());
assertEqual((await restoreActiveIndicator(recoveredToken, 'available')).id, 'available', 'Saved indicators still load as usual');
for (let attempt = 0; attempt < 4; attempt += 1) {
  await restoreActiveIndicator(recoveredToken, 'removed').then(
    () => { throw new Error('Missing indicator must remain missing for the chart'); },
    (error: unknown) => assertEqual(error instanceof IndicatorApiError && error.response.status, 404, 'Optional restore keeps the original response')
  );
  assertEqual(store.getState().toast.items.length, 0, 'Missing chart selections do not notify or throttle');
}
for (const [read, id, status] of [
  [getIndicator, 'removed', 404], [restoreActiveIndicator, 'missing-route', 404], [restoreActiveIndicator, 'outage', 503]
] as const) {
  store.dispatch(clearToasts());
  await read(recoveredToken, id, true).catch(() => undefined);
  assertEqual(store.getState().toast.items[0]?.statusCode, status, 'Explicit reads and unexpected restore errors stay visible');
}
await i18n.changeLanguage('zh');
store.dispatch(clearToasts());
await window.fetch('/api/market/bar/latest?symbol=UUUU&outage=zh');
assertEqual(store.getState().toast.items[0]?.title, '接口调用结果', 'Runtime language changes are reflected without re-installing guard');
await i18n.changeLanguage('en');
store.dispatch(clearToasts());
for (let i = 0; i < 3; i++) await window.fetch('/api/market/bar/latest?symbol=UUUU&outage=throttle');
let throttled = false;
try { await window.fetch('/api/market/bar/latest?symbol=UUUU&outage=throttle'); } catch { throttled = true; }
assertEqual(throttled, true, 'Real errors still enter bounded client throttling');
assertEqual(store.getState().toast.items.some(item => item.message.startsWith('Repeated failing request blocked:')), true, 'Throttle toast is localized');

const guidance = { detail: { code: 'spec_upgrade_required', message: 'Update the installed contract.', messageZh: '请升级已安装契约。',
  steps: [1, 2, 3, 4].map(index => ({ title: `Action ${index}`, titleZh: `操作 ${index}`, description: `Instruction ${index}`, descriptionZh: `说明 ${index}` })) } };
const englishGuidance = extractErrorMessage(guidance) ?? '';
assertEqual(englishGuidance.split('\n').length, 5, 'BUG-611: guidance preserves four separate action lines');
assertEqual(/[\u4e00-\u9fff]/.test(englishGuidance), false, 'English guidance contains no Chinese text');
await i18n.changeLanguage('zh');
assertEqual(extractErrorMessage(guidance)?.includes('\n4. 操作 4: 说明 4'), true, 'Chinese guidance uses the same structured steps');
await i18n.changeLanguage('en');

import {
  installGlobalFetchGuard,
  isCloudBindingRequiredFailure,
  shouldIgnoreRequestFailure,
  shouldRecoverSessionFromUnauthorized
} from './fetchGuard';
import { store } from '@store/index';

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
  shouldRecoverSessionFromUnauthorized(
    { status: 401, headers: new Headers() },
    '/api/auth/me'
  ),
  false,
  'The auth session probe must handle its own 401 without recursive recovery'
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
  false,
  'Only known analytics collection endpoints should be ignored'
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

const recoveredToken = 'eyJhbGciOiJub25lIn0.eyJleHAiOjQxMDI0NDQ4MDB9.';
const requestedUrls: string[] = [];
const mockedFetch = async (input: RequestInfo | URL): Promise<Response> => {
  const url = typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url;
  requestedUrls.push(url);
  if (url.includes('/api/login')) {
    return new Response(JSON.stringify({ access_token: recoveredToken, expires_in: 3600 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }
  if (url.includes('/api/auth/me')) {
    return new Response(JSON.stringify({
      username: 'saved-user',
      roles: ['user'],
      expires_at: '2100-01-01T00:00:00Z'
    }), {
      status: 200,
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
  () => store.getState().auth.status === 'authenticated',
  'Stored credentials should recover the expired session'
);
assertEqual(
  requestedUrls.some((url) => url.includes('/api/login')),
  true,
  'A recoverable 401 should trigger automatic login'
);
assertEqual(
  store.getState().toast.items.length,
  0,
  'Silent automatic login must not show either the 401 or 200 toast'
);

window.localStorage.clear();

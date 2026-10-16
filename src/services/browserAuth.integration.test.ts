import { recoverStoredSessionOrLogout } from '@store/authRecovery';
import { browserSession } from './browserSession';
import { installGlobalFetchGuard } from './fetchGuard';
import { subscribeWebSocket, isAuthenticationFailureCloseEvent } from './websocketHub';
import { store } from '@store/index';
import { loadStoredSession, logoutSession } from '@store/thunks/auth';
import { clearToasts } from '@store/slices/toastSlice';

function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
const jwt = (suffix: string) => `e30.${btoa(JSON.stringify({ sub: 'fixture-user', exp: 4102444800, suffix }))}.signature`;
const a = jwt('a'), b = jwt('b'), c = jwt('c'), d = jwt('d');
let refreshCount = 0, loginCount = 0, postCount = 0;
let refreshStatus = 200;
let validToken = a;
let nextToken = b;
let releaseRefresh: (() => void) | null = null;
let delayedRefresh: Promise<void> | null = null;
let releaseData: (() => void) | null = null;
const response = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  if (url.includes('/api/login')) {
    loginCount++;
    assert(headers.get('X-ATI-Client') === 'browser', 'Interactive login uses browser cookie contract');
    return response({ access_token: validToken, expires_in: 900 });
  }
  if (url.includes('/api/auth/refresh')) {
    refreshCount++;
    assert(init?.credentials === 'include' && headers.get('X-ATI-CSRF') === '1', 'Refresh uses only HttpOnly cookie + CSRF header');
    assert(!String(init?.body).includes('password'), 'Refresh body never contains credentials');
    if (delayedRefresh) await delayedRefresh;
    if (refreshStatus !== 200) return response({ detail: { code: 'fixture_failure' } }, refreshStatus);
    validToken = nextToken;
    return response({ access_token: nextToken, expires_in: 900 });
  }
  if (url.includes('/api/license/eula/current')) return response({ version: 'fixture-v1', content: 'Fixture terms', document_path: 'terms', accepted: true, accepted_version: 'fixture-v1' });
  if (url.includes('/api/auth/logout')) return response({}, refreshStatus);
  if (url.includes('/slow-data')) {
    await new Promise<void>((resolve) => { releaseData = resolve; });
    return response({ private: 'old session' });
  }
  if ((init?.method || (input instanceof Request ? input.method : 'GET')) === 'POST') { postCount++; return response({}, 401); }
  if (headers.get('Authorization') !== `Bearer ${validToken}`) return response({}, 401);
  if (url.includes('/request-object')) {
    assert(headers.get('X-Fixture') === 'preserved', 'Request headers survive controlled replay');
    assert(input instanceof Request && input.signal !== undefined, 'Original Request and its abort signal survive replay');
  }
  return response({ ok: true });
};
window.fetch = mockFetch as typeof fetch;
installGlobalFetchGuard(store);
globalThis.fetch = window.fetch;
await browserSession.authenticate('fixture-user', 'one-use-password');

class FakeSocket {
  static OPEN = 1; static CONNECTING = 0; static CLOSING = 2; static CLOSED = 3;
  static instances: FakeSocket[] = [];
  readyState = 0; sent: string[] = [];
  private listeners = new Map<string, Set<(event: Event) => void>>();
  constructor(public url: string) { FakeSocket.instances.push(this); }
  addEventListener(type: string, fn: (event: Event) => void) { const set = this.listeners.get(type) || new Set(); set.add(fn); this.listeners.set(type, set); }
  removeEventListener(type: string, fn: (event: Event) => void) { this.listeners.get(type)?.delete(fn); }
  send(value: string) { this.sent.push(value); }
  close() { this.readyState = 3; }
  emit(type: string, event: Event) { this.listeners.get(type)?.forEach((fn) => fn(event)); }
}
(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeSocket;
const subscription = subscribeWebSocket({ onClose: () => { recoverStoredSessionOrLogout(store.dispatch); }, name: 'auth-integration', tokenProvider: () => store.getState().auth.token, onOpen: () => subscription.send({ action: 'subscribe', topics: ['auth.current'] }) });
const socket = FakeSocket.instances[0];
assert(socket && !socket.url.includes(a) && !socket.url.includes('token='), 'WS URL never contains access credentials');
socket.readyState = 1; socket.emit('open', new Event('open'));
assert(JSON.parse(socket.sent[0]).type === 'auth' && JSON.parse(socket.sent[0]).token === a, 'WS authenticates before sending business subscriptions');
assert(JSON.parse(socket.sent[1]).action === 'subscribe', 'Subscriptions follow first-frame authentication');

validToken = 'expired-server-side';
delayedRefresh = new Promise<void>((resolve) => { releaseRefresh = resolve; });
const requests = Array.from({ length: 20 }, (_, index) => window.fetch(`/api/data/${index}`, { headers: { Authorization: `Bearer ${a}` } }));
socket.emit('close', { code: 4401, reason: 'token expired', wasClean: true } as CloseEvent);
const startup = store.dispatch(loadStoredSession());
await new Promise((resolve) => setTimeout(resolve, 0));
assert(refreshCount === 1, '20 HTTP401 + WS4401 + startup must perform one refresh');
assert(releaseRefresh, 'Refresh fixture must be pending');
(releaseRefresh as () => void)(); delayedRefresh = null;
const results = await Promise.all(requests); await startup;
assert(results.every((item) => item.status === 200), 'Safe reads retry once with fresh access');
assert(store.getState().auth.token === b, 'Actual Redux principal receives renewed access');
subscription.dispose();
const beforeStale = refreshCount;
await window.fetch('/api/data/late-old-token', { headers: { Authorization: `Bearer ${a}` } });
assert(refreshCount === beforeStale, 'Delayed old401 must use newer access without another refresh');

// A Request object keeps its method, signal and all non-auth headers.
const request = new Request('http://localhost/api/data/request-object', { headers: { Authorization: `Bearer ${a}`, 'X-Fixture': 'preserved' } });
assert((await window.fetch(request)).status === 200, 'Request object safely retries');
nextToken = c;
await window.fetch('/api/orders/place', { method: 'POST', headers: { Authorization: `Bearer ${b}` }, body: '{"fixture":true}' });
assert(postCount === 1, 'Trading mutation is never replayed after recovery');
assert(browserSession.getToken() === c, 'Recovery still prepares the next intentional user request');

refreshStatus = 503; validToken = 'expired-again';
let unavailable = false;
try { await window.fetch('/api/data/network', { headers: { Authorization: `Bearer ${c}` } }); } catch { unavailable = true; }
assert(unavailable && store.getState().auth.token === c && store.getState().auth.status === 'authenticated', '503 preserves actual current identity instead of logout');
refreshStatus = 200; nextToken = d;
await store.dispatch(loadStoredSession());
assert(store.getState().auth.token === d, 'Retry UI can recover following503');

const oldData = window.fetch('/api/slow-data', { headers: { Authorization: `Bearer ${d}` } }).catch((error: unknown) => error);
refreshStatus = 503;
const logout = await store.dispatch(logoutSession());
assert(logoutSession.rejected.match(logout) && browserSession.isLogoutPending(), 'Logout503 visibly reports incomplete server revocation');
assert(store.getState().auth.token === null && store.getState().auth.user === null, 'Explicit logout clears Redux and access memory');
assert(releaseData, 'Old response fixture pending'); (releaseData as () => void)();
assert(await oldData instanceof Error, 'Private response from before logout cannot repopulate UI caches');
const beforeSignedOut = refreshCount;
await store.dispatch(loadStoredSession());
assert(refreshCount === beforeSignedOut, 'Signed-out intent blocks automatic cookie restoration');

// Login/refresh errors are excluded from diagnostic toasts containing request bodies.
store.dispatch(clearToasts());
await window.fetch('/api/login', { method: 'POST', headers: { 'X-ATI-Client': 'browser' }, body: '{"password":"secret-fixture"}' });
assert(!JSON.stringify(store.getState().toast).includes('secret-fixture'), 'Login debug never copies passwords');
assert(loginCount === 2, 'Recovery never resends credentials to login');
assert(!isAuthenticationFailureCloseEvent({ code: 4403, reason: 'Forbidden' } as CloseEvent), 'WS403 permission errors do not trigger auth expiry');
assert(!isAuthenticationFailureCloseEvent({ code: 1008, reason: 'policy violation' } as CloseEvent), 'Generic policy close is not expiry');
console.log('Actual Trading HTTP + Redux + WebSocket + startup + logout integration passed');

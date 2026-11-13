import { BrowserSession, clearLegacyBrowserCredentials, SessionSupersededError, type SessionEvent } from './browserSession';
import { AuthApiError } from './authApi';

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const token = (name: string) => `e30.${btoa(JSON.stringify({ sub: name, exp: 4102444800 }))}.signature`;
const a = token('first');
const b = token('second');
const lock = async <T>(work: () => Promise<T>) => work();
const failure = (status: number) => new AuthApiError('synthetic auth error', status);

// Startup, parallel HTTP failures and WS failure share one exact promise.
{
  const pending = deferred<{ accessToken: string }>(); let calls = 0;
  const session = new BrowserSession({ lock, refresh: () => { calls++; return pending.promise; }, login: async () => ({ accessToken: a }), logout: async () => undefined });
  const results = Array.from({ length: 22 }, () => session.recover());
  assert(results.every((item) => item === results[0]), 'All recovery paths must join one promise');
  assert(calls === 1, 'Concurrent recovery must make one request');
  pending.resolve({ accessToken: a });
  await Promise.all(results);
  assert(session.getToken() === a, 'Access stays in memory');
  await session.recover('old-access');
  assert(calls === 1, 'Late old-token 401 uses the newer access without rotating again');
}

// Transient network, 503, 429 and security403 preserve the current session.
for (const status of [0, 503, 429, 403, 409]) {
  let fail = false; let calls = 0;
  const events: SessionEvent[] = [];
  const session = new BrowserSession({ lock, refresh: async () => { calls++; if (fail) throw failure(status); return { accessToken: a }; }, login: async () => ({ accessToken: a }), logout: async () => undefined });
  session.subscribe((event) => events.push(event));
  await session.recover(); fail = true;
  await session.recover(a).catch(() => undefined);
  assert(session.getToken() === a, `${status} must not clear access or principal`);
  assert(events[events.length - 1]?.type === 'unavailable', `${status} must provide recoverable UI state`);
  fail = false; await session.recoverExplicitly();
  assert(calls === 3, 'Manual retry after transient failure really retries even if JWT clock is not expired');
}

// Late rejection from a preceding refresh cannot undo a newer explicit login.
{
  const pending = deferred<{ accessToken: string }>();
  const session = new BrowserSession({ lock, refresh: () => pending.promise, login: async () => ({ accessToken: b }), logout: async () => undefined });
  const old = session.recover().catch((error: unknown) => error);
  await session.authenticate('second', 'one-use-password');
  pending.reject(failure(401));
  assert(await old instanceof SessionSupersededError, 'Old refresh failure is superseded');
  assert(session.getToken() === b, 'Newer login must survive stale401');
}

// Logout blocks late success and persists the signed-out intention even if revocation fails.
{
  const pending = deferred<{ accessToken: string }>();
  let intent: Parameters<BrowserSession['receive']>[0] | null = null;
  let requests = 0;
  const dependencies = { lock, refresh: () => { requests++; return pending.promise; }, login: async () => ({ accessToken: b }), logout: async () => { throw failure(503); }, readIntent: () => intent, saveIntent: (event: NonNullable<typeof intent>) => { intent = event; } };
  const session = new BrowserSession(dependencies);
  const old = session.recover().catch((error: unknown) => error);
  await session.logout().catch(() => undefined);
  pending.resolve({ accessToken: a });
  assert(await old instanceof SessionSupersededError, 'Logout must supersede late refresh response');
  assert(session.getToken() === null && session.isLogoutPending(), 'Failed server logout remains locally signed out and visibly pending');
  const reopened = new BrowserSession(dependencies);
  await reopened.recover().catch(() => undefined);
  assert(requests === 1, 'Reload after logout503 must not auto-login using the remaining cookie');
  await reopened.authenticate('second', 'one-use-password');
  assert(reopened.getToken() === b && !reopened.isLogoutPending(), 'Explicit login clears signed-out intent');
}

// Serialized cross-tab operations never overlap and events contain no access/credentials.
{
  let queue: Promise<unknown> = Promise.resolve(); let active = 0; let maxActive = 0;
  const crossTabLock = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work); queue = next.catch(() => undefined); return next;
  };
  const events: Parameters<BrowserSession['receive']>[0][] = [];
  const make = () => new BrowserSession({ lock: crossTabLock, refresh: async () => { active++; maxActive = Math.max(maxActive, active); await Promise.resolve(); active--; return { accessToken: a }; }, login: async () => ({ accessToken: b }), logout: async () => undefined, broadcast: (event) => events.push(event) });
  const first = make(), second = make();
  await Promise.all([first.recover(), second.recover()]);
  assert(maxActive === 1, 'Web Locks serialize tabs without persisting access');
  await first.logout(); second.receive(events[0]);
  assert(second.getToken() === null, 'Logout ends other tab');
  assert(!JSON.stringify(events).includes(a) && !JSON.stringify(events).includes(b), 'Cross-tab messages must be token free');
}

// No legacy credentials are ever read and both old access stores are removed.
{
  window.localStorage.setItem('algoTrader.credentials', '{"username":"old","password":"old-secret"}');
  window.localStorage.setItem('algoTrader.autoLogin', 'true');
  window.localStorage.setItem('algoTrader.accessToken', 'old-token');
  window.sessionStorage.setItem('algoTrader.accessToken', 'old-token');
  document.cookie = 'access_token=old-token; path=/';
  clearLegacyBrowserCredentials();
  for (const key of ['algoTrader.credentials', 'algoTrader.autoLogin', 'algoTrader.accessToken']) assert(window.localStorage.getItem(key) === null, `Must purge ${key}`);
  assert(window.sessionStorage.getItem('algoTrader.accessToken') === null, 'Old session storage access purged');
  assert(!document.cookie.includes('access_token='), 'Old readable access cookie purged');
}
console.log('Browser session concurrency, migration, cross-tab and recovery tests passed');

// Equal-clock cross-tab events have deterministic ordering: logout wins a collision.
{
  const session = new BrowserSession({ lock, refresh: async () => ({ accessToken: a }), login: async () => ({ accessToken: a }), logout: async () => undefined });
  await session.authenticate('first', 'one-use');
  session.receive({ type: 'login', order: Date.now() + 1000, id: 'z' });
  session.receive({ type: 'logout', order: Date.now() + 1000, id: 'a', pending: true });
  await Promise.resolve();
  assert(session.getToken() === null && session.isLogoutPending(), 'Logout must win an equal timestamp collision');
}

// Paused realtime remains actionable after another channel renews access.
{
  let calls = 0;
  const events: SessionEvent[] = [];
  const session = new BrowserSession({ lock, refresh: async () => { calls++; return { accessToken: a }; }, login: async () => ({ accessToken: a }), logout: async () => undefined });
  session.subscribe(event => events.push(event));
  await session.recover();
  session.requireRecovery('Realtime recovery paused');
  await session.recover(a);
  assert(events[events.length - 1].type === 'unavailable', 'Automatic refresh must preserve paused realtime notice');
  assert(!events.some(event => event.type === 'session' && event.explicitRecovery), 'Automatic refresh never grants a fresh retry budget');
  await session.recoverExplicitly();
  const resumed = events[events.length - 1];
  assert(resumed.type === 'session' && resumed.explicitRecovery, 'Explicit retry enables realtime reconnect');
  await session.recover(a);
  assert(events[events.length - 1].type === 'session', 'Successful explicit recovery clears the paused notice');
  assert(calls === 3, 'Manual retry can reuse a token already renewed by another channel');
}

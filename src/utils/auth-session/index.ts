// Shared by the main UI and Options. Tokens stay in memory; only login/logout
// intent metadata is stored or broadcast between tabs.
import {isJwtExpired} from './token';
export class AuthApiError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message); this.name = 'AuthApiError';
  }
}

export type SessionEvent =
  | { type: 'session'; token: string; explicitRecovery?: boolean }
  | { type: 'ended' }
  | { type: 'unavailable'; message: string };
export class SessionSupersededError extends Error {
  constructor() { super('Session operation superseded'); this.name = 'SessionSupersededError'; }
}

// Delete legacy secrets without ever reading, parsing, or migrating their values.
export const clearLegacyBrowserCredentials = (): void => {
  if (typeof window === 'undefined') return;
  for (const storageName of ['localStorage', 'sessionStorage'] as const) {
    try {
      for (const key of ['algoTrader.accessToken', 'algoTrader.autoLogin', 'algoTrader.credentials', 'docs.auth.headerValue']) {
        window[storageName].removeItem(key);
      }
    } catch { /* Storage may be disabled; never fall back to persisting secrets. */ }
  }
  if (typeof document !== 'undefined') {
    document.cookie = 'access_token=; Max-Age=0; Path=/; SameSite=Lax';
    document.cookie = 'access_token=; Max-Age=0; Path=/; SameSite=None; Secure';
  }
};

type BroadcastEvent = { type: 'login' | 'logout'; order: number; pending?: boolean; id?: string };
const compareEvents = (left: BroadcastEvent, right: BroadcastEvent): number => left.order - right.order
  || Number(left.type === 'logout') - Number(right.type === 'logout')
  || (left.id || '').localeCompare(right.id || '');
export interface SessionDependencies {
  clearCaches?: () => void;
  refresh: () => Promise<{ accessToken: string }>;
  login: (username: string, password: string, signal?: AbortSignal) => Promise<{ accessToken: string }>;
  logout: () => Promise<void>;
  lock: <T>(work: () => Promise<T>) => Promise<T>;
  broadcast?: (event: BroadcastEvent) => void;
  readIntent?: () => BroadcastEvent | null;
  saveIntent?: (event: BroadcastEvent) => void;
}

export class BrowserSession {
  private token: string | null = null;
  private generation = 0;
  private disabled = false;
  private needsRecovery = true;
  private recoveryNotice: string | null = null;
  private recoveryFailure: { error: unknown } | null = null;
  private inFlight: { generation: number; promise: Promise<string> } | null = null;
  private listeners = new Set<(event: SessionEvent) => void>();
  private order = 0;
  private latestEvent: BroadcastEvent | null = null;
  private logoutPending = false;
  constructor(private readonly dependencies: SessionDependencies) {
    const intent = dependencies.readIntent?.();
    this.disabled = intent?.type === 'logout';
    this.logoutPending = this.disabled && intent?.pending === true;
    this.order = intent?.order || 0;
    this.latestEvent = intent ?? null;
  }
  isLogoutPending = (): boolean => this.logoutPending;
  getToken = (): string | null => this.token;
  getRecoveryNotice = (): string | null => this.recoveryNotice;
  getGeneration = (): number => this.generation;
  subscribe = (listener: (event: SessionEvent) => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private emit(event: SessionEvent) {
    if (event.type === 'ended') { this.recoveryNotice = null; this.dependencies.clearCaches?.(); }
    this.listeners.forEach((listener) => listener(event));
  }
  private syncIntent() {
    const intent = this.dependencies.readIntent?.();
    if (intent) this.receive(intent);
  }
  private current(generation: number) {
    if (generation !== this.generation) throw new SessionSupersededError();
  }
  private announce(type: BroadcastEvent['type']) {
    const stored = this.dependencies.readIntent?.();
    this.order = Math.max(Date.now(), this.order + 1, (stored?.order || 0) + 1);
    const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Math.random()}-${this.order}`;
    const event = { type, order: this.order, pending: this.logoutPending, id };
    this.latestEvent = event;
    this.dependencies.saveIntent?.(event);
    this.dependencies.broadcast?.(event);
  }
  receive(event: BroadcastEvent): void {
    if (!event || !['login', 'logout'].includes(event.type) || !Number.isFinite(event.order) || (this.latestEvent && compareEvents(event, this.latestEvent) <= 0)) return;
    this.order = event.order;
    this.latestEvent = event;
    this.recoveryFailure = null;
    this.generation += 1;
    this.token = null;
    this.needsRecovery = true;
    this.disabled = event.type === 'logout';
    this.logoutPending = this.disabled && event.pending === true;
    this.emit({ type: 'ended' });
    if (event.type === 'login') void this.recover().catch(() => undefined);
  }
  async recoverExplicitly(): Promise<string> {
    this.syncIntent();
    this.recoveryFailure = null;
    const generation = this.generation;
    const token = await this.recover();
    this.current(generation);
    this.recoveryNotice = null;
    this.emit({ type: 'session', token, explicitRecovery: true });
    return token;
  }
  requireRecovery(message: string): void {
    if (this.disabled) return;
    this.needsRecovery = true;
    this.recoveryNotice = message;
    this.emit({ type: 'unavailable', message });
  }
  recover(failedToken?: string | null): Promise<string> {
    clearLegacyBrowserCredentials();
    // Storage intent can arrive before BroadcastChannel/storage notifications.
    this.syncIntent();
    if (this.disabled) return Promise.reject(new AuthApiError('登录已结束，请重新登录', 401));
    const generation = this.generation;
    if (this.inFlight?.generation === generation) return this.inFlight.promise;
    // An ambiguous refresh may already have rotated its HttpOnly cookie. Do not
    // let background HTTP/WS consumers repeatedly retry a failed rotation.
    // Only the recovery UI or a new authenticated login intent grants a retry.
    if (this.recoveryFailure) return Promise.reject(this.recoveryFailure.error);
    if (failedToken && failedToken === this.token) this.needsRecovery = true;
    if (!this.needsRecovery && this.token && !isJwtExpired(this.token) && (failedToken === undefined || failedToken !== this.token)) {
      return Promise.resolve(this.token);
    }
    const promise = this.dependencies.lock(async () => {
      const intent = this.dependencies.readIntent?.();
      if (intent) this.receive(intent);
      this.current(generation);
      // Another same-tab operation may have completed while waiting for the browser lock.
      if (!this.needsRecovery && this.token && !isJwtExpired(this.token) && failedToken !== this.token) return this.token;
      try {
        const result = await this.dependencies.refresh();
        this.syncIntent();
        this.current(generation);
        this.token = result.accessToken;
        this.needsRecovery = false;
        this.emit({ type: 'session', token: result.accessToken });
        // Background HTTP/other-chart renewal must not hide a paused realtime retry.
        if (this.recoveryNotice) this.emit({ type: 'unavailable', message: this.recoveryNotice });
        return result.accessToken;
      } catch (error) {
        this.current(generation);
        if (error instanceof AuthApiError && error.status === 401) {
          this.token = null;
          this.disabled = true;
          this.emit({ type: 'ended' });
        } else {
          this.recoveryFailure = { error };
          this.requireRecovery('暂时无法恢复会话，请检查网络后重试。');
        }
        throw error;
      }
    });
    this.inFlight = { generation, promise };
    void promise.finally(() => {
      if (this.inFlight?.promise === promise) this.inFlight = null;
    }).catch(() => undefined);
    return promise;
  }
  async authenticate(username: string, password: string, signal?: AbortSignal): Promise<{ token: string; generation: number }> {
    clearLegacyBrowserCredentials();
    this.syncIntent();
    const generation = ++this.generation;
    const abort = () => {
      if (this.generation !== generation) return;
      this.generation += 1;
      this.token = null;
      this.disabled = true;
      this.logoutPending = true;
      this.emit({ type: 'ended' });
      this.announce('logout');
    };
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    try {
      return await this.dependencies.lock(async () => {
        this.current(generation);
        const result = await this.dependencies.login(username, password, signal);
        this.syncIntent();
        this.current(generation);
        this.disabled = false;
        this.logoutPending = false;
        this.recoveryFailure = null;
        this.recoveryNotice = null;
        this.token = result.accessToken;
        this.needsRecovery = false;
        this.dependencies.clearCaches?.();
        this.announce('login');
        this.emit({ type: 'session', token: result.accessToken });
        return { token: result.accessToken, generation };
      });
    } finally { signal?.removeEventListener('abort', abort); }
  }
  async logout(): Promise<void> {
    const generation = ++this.generation;
    this.disabled = true;
    this.logoutPending = true;
    this.token = null;
    clearLegacyBrowserCredentials();
    this.emit({ type: 'ended' });
    // Publish immediately so pending requests in other tabs cannot revive the UI.
    this.announce('logout');
    await this.dependencies.lock(async () => {
      this.current(generation);
      await this.dependencies.logout();
      this.current(generation);
      this.logoutPending = false;
      this.announce('logout');
    });
  }
}


export function createBrowserSession({endpoint, ...transport}: Omit<SessionDependencies, 'lock' | 'broadcast' | 'readIntent' | 'saveIntent'> & {endpoint: string}): BrowserSession {
  const url = typeof window === 'undefined' ? null : new URL(endpoint, window.location.origin);
  const identity = url?.href ?? endpoint;
  const intentKey = `ati-browser-intent:${identity}`;
  const legacyKey = url && url.origin === window.location.origin
    ? `ati-browser-intent:${url.pathname}${url.search}` : intentKey;
  const readIntent = (): BroadcastEvent | null => {
    try {
      const read = (key: string) => {
        const value = JSON.parse(window.localStorage.getItem(key) || 'null') as BroadcastEvent | null;
        return value && ['login', 'logout'].includes(value.type) && Number.isFinite(value.order) ? value : null;
      };
      const current = read(intentKey), legacy = legacyKey === intentKey ? null : read(legacyKey);
      return legacy && (!current || compareEvents(legacy, current) > 0) ? legacy : current;
    } catch { return null; }
  };
  const saveIntent = (event: BroadcastEvent): void => {
    try { window.localStorage.setItem(intentKey, JSON.stringify(event)); } catch { /* No secrets are stored. */ }
  };
  const lockName = `ati-browser-auth:${identity}`;
  const withBrowserLock = async <T>(work: () => Promise<T>): Promise<T> => {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return await navigator.locks.request(lockName, work);
    }
    // The server's idempotent rotation grace covers browsers without Web Locks.
    return work();
  };
  let channel: BroadcastChannel | null = null;
  const browserSession = new BrowserSession({
    ...transport,
    lock: withBrowserLock,
    readIntent, saveIntent,
    broadcast: (event) => channel?.postMessage(event)
  });
  if (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
    channel = new window.BroadcastChannel(lockName);
    channel.onmessage = (event: MessageEvent<BroadcastEvent>) => browserSession.receive(event.data);
  }
  clearLegacyBrowserCredentials();

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
      if ((event.key !== intentKey && event.key !== legacyKey) || !event.newValue) return;
      try { browserSession.receive(JSON.parse(event.newValue) as BroadcastEvent); } catch { /* Ignore unrelated malformed events. */ }
    });
  }

  return browserSession;
}

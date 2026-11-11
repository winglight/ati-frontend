import assert from 'node:assert/strict';
import { browserSession } from './browserSession';
import { subscribeWebSocket } from './websocketHub';

class Socket {
  static OPEN = 1; static CONNECTING = 0; static CLOSING = 2; static CLOSED = 3;
  static instances: Socket[] = [];
  readyState = Socket.CONNECTING;
  sent: Array<Record<string, unknown>> = [];
  listeners = new Map<string, Set<(event: unknown) => void>>();
  constructor(_url: string) { Socket.instances.push(this); }
  addEventListener(type: string, listener: (event: unknown) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: unknown) => void) { this.listeners.get(type)?.delete(listener); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { this.readyState = Socket.CLOSED; }
  emit(type: string, event: unknown = {}) { for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event); }
  open() { this.readyState = Socket.OPEN; this.emit('open'); }
  reject() { this.readyState = Socket.CLOSED; this.emit('close', {code: 4401, reason: 'authentication expired or revoked'}); }
  welcome() { this.emit('message', {data: '{"type":"welcome"}'}); }
}
const previous = { socket: globalThis.WebSocket, timeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
  getToken: browserSession.getToken, recover: browserSession.recover };
const timers = new Map<number, {callback: () => void; delay: number}>();
let nextTimer = 0;
let token: string | null = 'synthetic-initial';
let refreshes = 0;
let outcome: 'success' | 'transient' | 'ended' | 'pending' = 'success';
let release: (() => void) | undefined;
const notices: string[] = [];
const unsubscribe = browserSession.subscribe(event => { if (event.type === 'unavailable') notices.push(event.message); });
const emit = (event: {type: 'session'; token: string; explicitRecovery?: boolean} | {type: 'ended'}) =>
  (browserSession as unknown as {emit(event: unknown): void}).emit(event);
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const runRetry = () => {
  assert.equal(timers.size, 1, 'one retry, no socket/heartbeat timers while closed');
  const [id, timer] = [...timers][0]; timers.delete(id); timer.callback(); return timer.delay;
};
const latest = () => Socket.instances[Socket.instances.length - 1];
const subscribe = (path: string) => subscribeWebSocket({name: path, path, tokenProvider: () => token});
try {
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  globalThis.setTimeout = ((callback: () => void, delay: number) => {
    const id = ++nextTimer; timers.set(id, {callback, delay}); return id;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((id: number) => { timers.delete(id); }) as unknown as typeof clearTimeout;
  window.WebSocket = globalThis.WebSocket;
  window.setTimeout = globalThis.setTimeout as unknown as typeof window.setTimeout;
  window.clearTimeout = globalThis.clearTimeout as typeof window.clearTimeout;
  browserSession.getToken = () => token;
  browserSession.recover = async () => {
    refreshes++;
    if (outcome === 'transient') throw new Error('503');
    if (outcome === 'ended') { token = null; emit({type:'ended'}); throw new Error('401'); }
    if (outcome === 'pending') await new Promise<void>(resolve => { release = resolve; });
    token = `synthetic-refreshed-${refreshes}`;
    emit({type:'session', token});
    return token;
  };

  const first = subscribe('/ws/auth-transient'); latest().open(); latest().welcome();
  const count = Socket.instances.length;
  outcome = 'transient'; latest().reject(); await settle();
  assert.equal(runRetry(), 5000); await settle();
  assert.equal(Socket.instances.length, count, '503 must retry refresh, never the rejected unexpired access token');
  assert.equal(runRetry(), 10000); await settle();
  assert.equal(runRetry(), 20000); await settle();
  assert.equal(refreshes, 3, 'transient recovery is bounded');
  assert.equal(timers.size, 0, 'bounded recovery pauses');
  assert.match(notices[notices.length - 1], /自动重试已暂停/);
  assert.ok(token, 'temporary failure must retain session');
  outcome = 'success'; await browserSession.recoverExplicitly();
  runRetry(); latest().open(); latest().welcome();
  assert.equal(latest().sent[0].token, token, 'manual session recovery reconnects with new access');
  first.dispose(); assert.equal(timers.size, 0);

  const repeated = subscribe('/ws/auth-repeated'); latest().open(); latest().welcome();
  const before = refreshes;
  for (let i = 0; i < 3; i++) { latest().reject(); await settle(); assert.equal(runRetry(), 5000 * 2 ** i); latest().open(); }
  latest().reject(); await settle();
  assert.equal(refreshes - before, 3, 'opening a new transport is not authentication success');
  assert.equal(timers.size, 0, 'repeated rejection cannot loop forever');
  const other = subscribe('/ws/auth-other'); latest().open(); latest().reject(); await settle();
  assert.equal(timers.size, 1, 'another connection automatic refresh cannot resume paused peers');
  other.dispose(); assert.equal(timers.size, 0);
  repeated.dispose();

  const healthy = subscribe('/ws/auth-normal-expiry'); latest().open(); latest().welcome();
  for (let i = 0; i < 5; i++) { latest().reject(); await settle(); assert.equal(runRetry(), 5000); latest().open(); latest().welcome(); }
  healthy.dispose();

  const pending = subscribe('/ws/auth-disposal'); latest().open(); outcome = 'pending'; latest().reject();
  pending.dispose(); release!(); await settle(); assert.equal(timers.size, 0, 'late recovery cannot resurrect disposed transport');

  outcome = 'ended'; const expired = subscribe('/ws/auth-ended'); latest().open(); latest().reject(); await settle();
  assert.equal(timers.size, 0, 'definitive refresh 401 does not reconnect'); assert.equal(token, null); expired.dispose();
  console.log('WebSocket auth: bounded retries, stale-token barrier, welcome reset, manual resume, disposal and expiry passed');
} finally {
  unsubscribe(); globalThis.WebSocket = previous.socket; window.WebSocket = previous.socket;
  globalThis.setTimeout = previous.timeout; window.setTimeout = previous.timeout as unknown as typeof window.setTimeout;
  globalThis.clearTimeout = previous.clearTimeout; window.clearTimeout = previous.clearTimeout as typeof window.clearTimeout;
  browserSession.getToken = previous.getToken; browserSession.recover = previous.recover;
}

import type { AnyAction } from '@reduxjs/toolkit';
import type { AppDispatch } from '@store/index';
import { MarketRealtimeClient } from './marketRealtime.js';
import { subscribeWebSocket } from './websocketHub.js';

const assert = (value: unknown, message: string) => {
  if (!value) throw new Error(message);
};

class Socket {
  static OPEN = 1;
  static CONNECTING = 0;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: Socket[] = [];
  readyState = 0;
  messages: Array<Record<string, unknown>> = [];
  listeners = new Map<string, Set<(event: unknown) => void>>();
  constructor(_url: string) { Socket.instances.push(this); }
  addEventListener(type: string, listener: (event: unknown) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.get(type)?.delete(listener);
  }
  send(value: string) { this.messages.push(JSON.parse(value)); }
  close() { this.readyState = Socket.CLOSED; }
  emit(type: string, event: unknown = {}) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
}

const previousSocket = globalThis.WebSocket;
const previousWindowSocket = window.WebSocket;
const previousTimeout = globalThis.setTimeout;
const previousWindowTimeout = window.setTimeout;
const previousClearTimeout = globalThis.clearTimeout;
const previousWindowClearTimeout = window.clearTimeout;
const previousInterval = window.setInterval;
const previousNow = Date.now;
const previousWarn = console.warn;
const warnings: unknown[][] = [];
const timers = new Map<number, { callback: () => void; delay: number }>();
let nextTimer = 0;
let intervals = 0;
const actions: AnyAction[] = [];
const client = new MarketRealtimeClient({
  dispatch: ((action: AnyAction) => { actions.push(action); return action; }) as AppDispatch,
  tokenProvider: () => 'synthetic-token', symbolProvider: () => 'ES', timeframeProvider: () => '1m'
});

try {
  console.warn = (...args: unknown[]) => { warnings.push(args); };
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  window.WebSocket = Socket as unknown as typeof WebSocket;
  const timeout = ((callback: () => void, delay: number) => {
    const id = ++nextTimer;
    timers.set(id, { callback, delay });
    return id;
  }) as unknown as typeof setTimeout;
  const clearTimeout = ((id: number) => { timers.delete(id); }) as unknown as typeof globalThis.clearTimeout;
  globalThis.setTimeout = timeout;
  window.setTimeout = timeout as unknown as typeof window.setTimeout;
  globalThis.clearTimeout = clearTimeout;
  window.clearTimeout = clearTimeout as typeof window.clearTimeout;
  window.setInterval = (() => { intervals += 1; return 1; }) as unknown as typeof window.setInterval;
  await client.connect();
  const socket = Socket.instances[0];
  assert(socket, 'connect should create the native WebSocket');
  socket.readyState = Socket.OPEN;
  socket.emit('open');
  const subscriptions = () => socket.messages.filter((message) => message.action === 'subscribe');
  assert(subscriptions().length === 1, 'open should subscribe once');
  assert(intervals === 0, 'market silence must not install an interval that resubscribes');
  const now = Date.now();
  Date.now = () => now + 24 * 60 * 60 * 1000;
  // Exercise timers registered by the connection while all business sources
  // stay quiet; only the managed transport's protocol ping may be sent.
  const quietTimers = [...timers.values()];
  timers.clear();
  for (const timer of quietTimers) timer.callback();
  assert(subscriptions().length === 1, 'a day without bars must not trigger another subscription');
  assert(Socket.instances.length === 1, 'quiet markets must not reopen the socket');
  assert(socket.messages.filter((message) => message.action === 'ping').length >= 2,
    'protocol heartbeat should remain active independently of business data');
  assert(!actions.some((action) => action.type === 'market/setMarketConnectionStatus' && action.payload?.status === 'reconnecting'),
    'silence must not produce a reconnecting business status');
  // Healthy disconnect must still explicitly unsubscribe.
  await client.disconnect();
  assert(socket.messages.some(message => message.action === 'unsubscribe'), 'open transport sends unsubscribe');
  await client.connect();
  const recovered = Socket.instances[Socket.instances.length - 1];
  recovered.readyState = Socket.OPEN;
  recovered.emit('open');
  recovered.emit('error');
  assert(recovered.readyState === Socket.OPEN, 'error must leave transport recovery to the close handler');
  recovered.readyState = Socket.CLOSED;
  recovered.emit('close', { code: 1011, reason: 'keepalive ping timeout', wasClean: true });
  assert(actions.some((action) => action.type === 'market/setMarketConnectionStatus' && action.payload?.status === 'reconnecting'),
    'actual transport errors must still trigger recovery');
  const retries = [...timers.values()];
  assert(retries.length === 1 && retries[0].delay === 5000, 'one shared reconnect follows the 1011 close');
  const countBeforeRetry = Socket.instances.length;
  const other = subscribeWebSocket({ name: 'account', tokenProvider: () => 'synthetic-token' });
  try {
    assert(Socket.instances.length === countBeforeRetry, 'new subscribers cannot bypass the scheduled retry');
    timers.clear();
    retries[0].callback();
    assert(Socket.instances.length === countBeforeRetry + 1, 'the shared retry opens one replacement socket');
    const replacement = Socket.instances[Socket.instances.length - 1];
    replacement.readyState = Socket.OPEN;
    replacement.emit('open');
    assert(replacement.messages.filter((message) => message.action === 'subscribe').length === 1,
      'market subscription is restored once on the shared socket');
    await client.disconnect();
  } finally {
    other.dispose();
  }
  assert(!recovered.messages.some(message => message.action === 'unsubscribe'), 'closed transport does not send unsubscribe');
  assert(!warnings.some(args => String(args[0]).includes('failed to send unsubscribe')), 'closed cleanup must not log false unsubscribe failure');
  assert(warnings.some(args => String(args[0]).includes('WebSocket closed')), 'actual unexpected close remains observable');
} finally {
  await client.disconnect();
  globalThis.WebSocket = previousSocket;
  window.WebSocket = previousWindowSocket;
  globalThis.setTimeout = previousTimeout;
  window.setTimeout = previousWindowTimeout;
  globalThis.clearTimeout = previousClearTimeout;
  window.clearTimeout = previousWindowClearTimeout;
  window.setInterval = previousInterval;
  Date.now = previousNow;
  console.warn = previousWarn;
}

console.log('Market silence never polls or resubscribes; native transport recovery remains available');


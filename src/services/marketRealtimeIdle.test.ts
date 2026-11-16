import type { AnyAction } from '@reduxjs/toolkit';
import type { AppDispatch } from '@store/index';
import { MarketRealtimeClient } from './marketRealtime.js';
import { subscribeWebSocket } from './websocketHub.js';
import { MANAGED_WS_HEARTBEAT_TIMEOUT_MS } from './websocketHub.js';
import { browserSession } from './browserSession';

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
const previousSession = {recover:browserSession.recover,getToken:browserSession.getToken};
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
  socket.emit('message', { data: JSON.stringify({ type: 'pong' }) });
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
    const deadline = [...timers.entries()].find(([, timer]) => timer.delay === MANAGED_WS_HEARTBEAT_TIMEOUT_MS);
    assert(deadline, 'protocol ping installs a pong deadline');
    const beforeBlackhole = Socket.instances.length;
    timers.delete(deadline![0]);
    deadline![1].callback();
    assert(replacement.readyState === Socket.CLOSED, 'missing pong closes a half-open socket without a native close event');
    const blackholeRetry = [...timers.entries()];
    assert(blackholeRetry.length === 1 && blackholeRetry[0][1].delay === 5000,
      'a blackholed connection schedules exactly one retry and clears heartbeat timers');
    replacement.emit('close', { code: 1006 });
    assert(timers.size === 1, 'a late close from the old socket cannot duplicate recovery');
    timers.delete(blackholeRetry[0][0]);
    blackholeRetry[0][1].callback();
    assert(Socket.instances.length === beforeBlackhole + 1, 'missing pong creates a replacement transport');
    const active = Socket.instances[Socket.instances.length - 1];
    active.readyState = Socket.OPEN;
    active.emit('open');
    assert(active.messages.filter(message => message.action === 'subscribe').length === 1,
      'half-open recovery restores the market subscription once');
    active.emit('message', { data: JSON.stringify({ type: 'event', event: 'market.price.latest',
      payload: { symbol: 'ES', price: 6000, observed_at: '2026-11-11T01:00:00Z' } }) });
    assert(actions.some(action => action.type === 'market/setTickerSnapshot' && action.payload?.last === 6000),
      'market data resumes on the replacement socket');
    await client.disconnect();
  } finally {
    other.dispose();
  }
  assert(!recovered.messages.some(message => message.action === 'unsubscribe'), 'closed transport does not send unsubscribe');
  assert(!warnings.some(args => String(args[0]).includes('failed to send unsubscribe')), 'closed cleanup must not log false unsubscribe failure');
  assert(warnings.some(args => String(args[0]).includes('WebSocket closed')), 'actual unexpected close remains observable');
  await client.connect();
  const stalled = Socket.instances[Socket.instances.length - 1];
  const connectDeadline = [...timers.entries()];
  assert(connectDeadline.length === 1 && connectDeadline[0][1].delay === 30000,
    'a connection stuck in CONNECTING has a bounded handshake deadline');
  timers.delete(connectDeadline[0][0]);
  connectDeadline[0][1].callback();
  assert(stalled.readyState === Socket.CLOSED, 'a stuck handshake does not wait forever for a close event');
  const handshakeRetry = [...timers.entries()];
  assert(handshakeRetry.length === 1, 'handshake timeout schedules one transport retry');
  timers.delete(handshakeRetry[0][0]);
  handshakeRetry[0][1].callback();
  const brokenSend = Socket.instances[Socket.instances.length - 1];
  const originalSend = brokenSend.send.bind(brokenSend);
  brokenSend.send = value => {
    if (JSON.parse(value).action === 'ping') throw new Error('network unavailable');
    originalSend(value);
  };
  brokenSend.readyState = Socket.OPEN;
  brokenSend.emit('open');
  assert(brokenSend.readyState === Socket.CLOSED, 'a failed protocol send triggers recovery');
  assert(timers.size === 1 && [...timers.values()][0].delay === 5000,
    'a failed ping leaves one retry instead of silently stopping the heartbeat');

  const [retryId,retry] = [...timers][0];timers.delete(retryId);retry.callback();
  const expiring = Socket.instances[Socket.instances.length - 1];
  expiring.readyState=Socket.OPEN;expiring.emit('open');
  let currentToken='synthetic-token',recoveries=0;
  browserSession.getToken=()=>currentToken;
  browserSession.recover=async()=>{recoveries++;currentToken='synthetic-renewed';return currentToken;};
  const warningsBeforeExpiry=warnings.length;
  expiring.readyState=Socket.CLOSED;
  expiring.emit('close',{code:4401,reason:'authentication expired or revoked',wasClean:true});
  for(let i=0;i<12;i++)await Promise.resolve();
  assert(recoveries===1,'normal access expiry joins the central session recovery');
  assert(warnings.length===warningsBeforeExpiry,'recovering expiry is not an unexpected transport warning');
  const statuses=actions.filter(action=>action.type==='market/setMarketConnectionStatus');
  assert(statuses[statuses.length-1].payload?.status==='reconnecting','expiry remains reconnecting while the coordinator recovers');
  assert(timers.size===1,'expiry leaves one bounded transport retry');
  const [authRetryId,authRetry]=[...timers][0];timers.delete(authRetryId);authRetry.callback();
  const renewed=Socket.instances[Socket.instances.length-1];renewed.readyState=Socket.OPEN;renewed.emit('open');
  assert(renewed.messages[0]?.token===currentToken,'replacement socket authenticates with renewed access');
  renewed.emit('message',{data:JSON.stringify({type:'event',event:'market.price.latest',payload:{symbol:'ES',price:6001,observed_at:'2026-11-11T01:01:00Z'}})});
  // Deliver the existing bounded UI batch; the test clock deliberately stays
  // fixed, so a second ticker update does not use the leading-edge flush.
  for(const [id,timer] of [...timers])if(timer.delay<1000){timers.delete(id);timer.callback();}
  assert(actions.some(action=>action.type==='market/setTickerSnapshot'&&action.payload?.last===6001),'market data resumes after authentication recovery');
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
  browserSession.recover=previousSession.recover;browserSession.getToken=previousSession.getToken;
}

console.log('Market silence never polls or resubscribes; native transport recovery remains available');


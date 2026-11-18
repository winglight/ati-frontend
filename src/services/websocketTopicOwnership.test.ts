import assert from 'node:assert/strict';
import {it} from 'node:test';

it('retains shared domain topics, releases the last owner and preserves snapshot requests after reconnect', async () => {
  const original = {socket: globalThis.WebSocket, timeout: globalThis.setTimeout, clear: globalThis.clearTimeout,
    windowTimeout: window.setTimeout, windowClear: window.clearTimeout};
  const timers = new Map<number, {run: () => void; delay: number}>();
  let sequence = 0;
  const timeout = ((run: () => void, delay = 0) => {timers.set(++sequence, {run, delay}); return sequence;}) as unknown as typeof setTimeout;
  const clear = ((id: number) => timers.delete(id)) as unknown as typeof clearTimeout;
  globalThis.setTimeout = timeout; window.setTimeout = timeout as unknown as typeof window.setTimeout;
  globalThis.clearTimeout = clear; window.clearTimeout = clear as unknown as typeof window.clearTimeout;
  class Socket extends EventTarget {
    static OPEN = 1; static CONNECTING = 0; static CLOSING = 2; static CLOSED = 3; static instances: Socket[] = [];
    readyState = 0; sent: string[] = [];
    constructor() {super(); Socket.instances.push(this);}
    open() {this.readyState = 1; this.dispatchEvent(new Event('open'));}
    send(raw: string) {this.sent.push(raw);}
    close() {this.readyState = 3;}
    disconnect() {this.readyState = 3; const event = new Event('close'); Object.assign(event, {code: 1006, reason: 'test', wasClean: false}); this.dispatchEvent(event);}
  }
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  const stops: Array<() => void> = [];
  try {
    const {subscribeWebSocket} = await import('./websocketHub');
    const keep = subscribeWebSocket({name: 'anchor', tokenProvider: () => 'test'}); stops.push(keep.dispose);
    const view = (name: string, topics: string[]) => {
      const handle = subscribeWebSocket({name, tokenProvider: () => 'test',
        onOpen: () => {handle.send({action: 'subscribe', topics});}});
      stops.push(handle.dispose); return handle;
    };
    const a = view('summary-a', ['risk.exit.summary', 'orders.status']);
    const b = view('summary-b', ['risk.exit.summary', 'strategy_spec.runtime']);
    const socket = Socket.instances[0]; socket.open(); await Promise.resolve();
    const frames = (s: Socket, action: string, topic: string) => s.sent.map(raw => JSON.parse(raw))
      .filter(message => message.action === action && message.topics?.includes(topic));
    assert.equal(frames(socket, 'subscribe', 'risk.exit.summary').length, 2, 'each observer may request its initial server snapshot');
    a.send(JSON.stringify({action: 'unsubscribe', topics: ['risk.exit.summary', 'orders.status']}));
    assert.equal(frames(socket, 'unsubscribe', 'risk.exit.summary').length, 0, 'another observer still owns summary');
    assert.equal(frames(socket, 'unsubscribe', 'orders.status').length, 1, 'an unshared topic in the same frame is released');
    b.dispose();
    assert.equal(frames(socket, 'unsubscribe', 'risk.exit.summary').length, 1, 'last summary owner is released');
    assert.equal(frames(socket, 'unsubscribe', 'strategy_spec.runtime').length, 1, 'dispose releases an unused domain topic');
    a.dispose();
    const c = view('summary-c', ['risk.exit.summary']); await Promise.resolve();
    assert.equal(frames(socket, 'subscribe', 'risk.exit.summary').length, 3, 'new owner restores a released topic');
    socket.disconnect();
    const reconnect = [...timers].find(([, timer]) => timer.delay === 5000); assert(reconnect);
    timers.delete(reconnect[0]); reconnect[1].run();
    const next = Socket.instances[1]; next.open(); await Promise.resolve();
    assert.equal(frames(next, 'subscribe', 'risk.exit.summary').length, 1, 'physical reconnect does not reuse stale upstream ownership');
    const d = view('summary-d', ['risk.exit.summary']); await Promise.resolve();
    assert.equal(frames(next, 'subscribe', 'risk.exit.summary').length, 2, 'late observer may request its initial snapshot');
    c.dispose();
    assert.equal(c.send({action: 'subscribe', topics: ['strategy_spec.runtime']}), false, 'disposed handles cannot regain a subscription');
    assert.equal(frames(next, 'unsubscribe', 'risk.exit.summary').length, 0, 'disposing one view preserves the other');
    d.send({action: 'unsubscribe', topics: ['risk.exit.summary']});
    assert.equal(frames(next, 'unsubscribe', 'risk.exit.summary').length, 1, 'explicit last unsubscribe releases the topic');
    assert.equal(next.readyState, Socket.OPEN, 'unrelated observer retains the socket');
  } finally {
    stops.reverse().forEach(stop => stop());
    globalThis.WebSocket = original.socket; globalThis.setTimeout = original.timeout; globalThis.clearTimeout = original.clear;
    window.setTimeout = original.windowTimeout; window.clearTimeout = original.windowClear;
  }
});

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

export {};

type Listener = (event: Event) => void;

const globalContext = globalThis as typeof globalThis & {
  window?: Window & typeof globalThis;
  WebSocket?: typeof WebSocket;
  name?: string;
};

if (typeof globalContext.name !== 'string') {
  globalContext.name = '';
}
if (!globalContext.window) {
  globalContext.window = globalContext as Window & typeof globalThis;
}
if (typeof globalContext.window.addEventListener !== 'function') {
  globalContext.window.addEventListener = (() => {
    /* noop */
  }) as typeof window.addEventListener;
}
if (typeof globalContext.window.removeEventListener !== 'function') {
  globalContext.window.removeEventListener = (() => {
    /* noop */
  }) as typeof window.removeEventListener;
}
if (!globalContext.window.location) {
  Object.defineProperty(globalContext.window, 'location', {
    value: { href: 'http://localhost/' },
    configurable: true
  });
}

class FakeMessageEvent extends Event {
  readonly data: string;

  constructor(data: string) {
    super('message');
    this.data = data;
  }
}

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  static instances: FakeWebSocket[] = [];

  readonly url: string;
  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  private listeners = new Map<string, Set<Listener>>();

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: Listener): void {
    const listeners = this.listeners.get(type) ?? new Set<Listener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = FakeWebSocket.CLOSED;
  }

  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.emit(new Event('open'));
  }

  message(data: string): void {
    this.emit(new FakeMessageEvent(data));
  }

  private emit(event: Event): void {
    for (const listener of this.listeners.get(event.type) ?? []) {
      listener(event);
    }
  }
}

const originalWebSocket = globalContext.WebSocket;
const originalWindowWebSocket = globalContext.window!.WebSocket;

globalContext.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
globalContext.window!.WebSocket = FakeWebSocket as unknown as typeof WebSocket;


const { subscribeScreenersRealtime } = await import('./screenersRealtime.js');
try {
  let unavailable = 0;
  let envelopes = 0;
  const subscription = subscribeScreenersRealtime({
    tokenProvider: () => 'token',
    onUnavailable: () => { unavailable += 1; },
    onEnvelope: () => { envelopes += 1; }
  });
  const ws = FakeWebSocket.instances[0];
  ws.open();
  ws.message(JSON.stringify({ type: 'error', action: 'subscribe',
    topic: 'screener.runtime.summary', code: 'screeners_service_unavailable' }));
  assert(unavailable === 1, 'Scoped service unavailability must reach UI');
  ws.message(JSON.stringify({ type: 'error', action: 'subscribe',
    topic: 'account.snapshot', code: 'screeners_service_unavailable' }));
  ws.message(JSON.stringify({ type: 'error', action: 'subscribe',
    topic: 'screener.runtime.summary', code: 'different_error' }));
  assert(unavailable === 1, 'Other modules and errors must not affect Screeners');
  ws.message(JSON.stringify({ event: 'screener.runtime.summary', payload: { snapshot: true } }));
  assert(envelopes === 1, 'Successful snapshots must still arrive');
  assert(ws.readyState === FakeWebSocket.OPEN, 'Unavailable must not close shared connection');
  subscription.dispose();
} finally {
  globalContext.WebSocket = originalWebSocket;
  globalContext.window!.WebSocket = originalWindowWebSocket;
}

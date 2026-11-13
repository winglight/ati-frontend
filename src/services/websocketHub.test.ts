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

const { subscribeWebSocket } = await import('./websocketHub.js');
const countMessages = (messages: string[]): number => messages.length;

try {
  const accountMessages: string[] = [];
  const riskMessages: string[] = [];

  const accountSubscription = subscribeWebSocket({
    name: 'account-test',
    tokenProvider: () => 'token',
    onOpen: () => {
      accountSubscription.send({
        action: 'subscribe',
        topics: ['account.snapshot', 'positions.update', 'positions.pricing']
      });
    },
    onMessage: (data) => {
      accountMessages.push(data);
    }
  });

  const riskSubscription = subscribeWebSocket({
    name: 'risk-test',
    tokenProvider: () => 'token',
    onOpen: () => {
      riskSubscription.send({ action: 'subscribe', topics: ['risk.alert', 'risk.metric'] });
    },
    onMessage: (data) => {
      riskMessages.push(data);
    }
  });

  const socket = FakeWebSocket.instances[0];
  assert(socket, 'managed websocket should create one shared socket');
  socket.open();

  socket.message(
    JSON.stringify({
      type: 'event',
      event: 'positions.pricing',
      payload: { topic: 'positions.pricing', updates: [] }
    })
  );

  assert(countMessages(accountMessages) === 1, 'matching account subscriber should receive positions pricing events');
  assert(countMessages(riskMessages) === 0, 'non-matching risk subscriber should not receive account pricing events');

  socket.message(JSON.stringify({ type: 'pong' }));

  assert(countMessages(accountMessages) === 2, 'non-event messages should still be delivered to account subscriber');
  assert(countMessages(riskMessages) === 1, 'non-event messages should still be delivered to risk subscriber');

  const quote = (symbol: string) => {
    const subscription = subscribeWebSocket({name:`watch-${symbol}`, path:'/ws/events', tokenProvider:()=>null,
      onOpen:()=>subscription.send({action:'subscribe',topics:['market.price.latest'],symbol})});
    return subscription;
  };
  const firstAapl = quote('AAPL');
  const secondAapl = quote('AAPL');
  const msft = quote('MSFT');
  await Promise.resolve();
  assert(FakeWebSocket.instances.length === 1, 'watch symbols must share the existing push connection');
  const unsubscriptions = () => socket.sent.map(raw=>JSON.parse(raw)).filter(value=>value.action==='unsubscribe');
  firstAapl.dispose();
  assert(!unsubscriptions().some(value=>value.topics.includes('market.price.latest-AAPL')), 'another visible quote still owns AAPL');
  msft.dispose();
  assert(unsubscriptions().some(value=>value.topics.includes('market.price.latest-MSFT')), 'hidden symbol must release its exact native topic');
  secondAapl.dispose();
  assert(unsubscriptions().some(value=>value.topics.includes('market.price.latest-AAPL')), 'last AAPL view must release its topic');
  assert(socket.readyState === FakeWebSocket.OPEN, 'unrelated subscribers must retain the shared connection');
  accountSubscription.dispose();
  riskSubscription.dispose();
} finally {
  globalContext.WebSocket = originalWebSocket;
  globalContext.window!.WebSocket = originalWindowWebSocket;
}

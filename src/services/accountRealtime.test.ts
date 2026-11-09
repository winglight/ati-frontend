function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const globalContext = globalThis as typeof globalThis & {
  window?: Window & typeof globalThis;
  name?: string;
};

if (typeof globalContext.name !== 'string') {
  globalContext.name = '';
}
if (!globalContext.window) {
  globalContext.window = globalContext as Window & typeof globalThis;
}

import type { AnyAction } from '@reduxjs/toolkit';
import type { AppDispatch } from '@store/index';
import {
  AccountRealtimeClient,
  accountRealtimeDependencies
} from './accountRealtime.js';
import type {
  AccountPositionPricesPayload,
  AccountPositionsPayload,
  AccountSummaryPayload
} from './accountApi.js';

const originalDependencies = { ...accountRealtimeDependencies };

const restoreDependencies = () => {
  accountRealtimeDependencies.subscribeWebSocket = originalDependencies.subscribeWebSocket;
};

const createDispatch = () => {
  const actions: AnyAction[] = [];
  const dispatch: AppDispatch = ((action: AnyAction) => {
    actions.push(action);
    return action;
  }) as AppDispatch;
  return { actions, dispatch };
};

const setupFakeTimers = () => {
  const timers = new Map<number, () => void>();
  const intervals: TimerHandler[] = [];
  let nextId = 1;
  const windowRef = globalContext.window!;
  const originalSetTimeout = windowRef.setTimeout.bind(windowRef);
  const originalClearTimeout = windowRef.clearTimeout.bind(windowRef);
  const originalSetInterval = windowRef.setInterval.bind(windowRef);
  const originalClearInterval = windowRef.clearInterval.bind(windowRef);

  windowRef.setTimeout = ((callback: TimerHandler) => {
    if (typeof callback !== 'function') {
      throw new Error('Unsupported timer callback');
    }
    const id = nextId++;
    timers.set(id, () => {
      timers.delete(id);
      (callback as () => void)();
    });
    return id;
  }) as typeof window.setTimeout;

  windowRef.clearTimeout = ((id: number) => {
    timers.delete(id);
  }) as typeof window.clearTimeout;

  windowRef.setInterval = ((callback: TimerHandler) => {
    intervals.push(callback);
    return nextId++;
  }) as typeof window.setInterval;

  windowRef.clearInterval = (() => {
    /* noop */
  }) as typeof window.clearInterval;

  return {
    timers,
    intervals,
    restore() {
      windowRef.setTimeout = originalSetTimeout;
      windowRef.clearTimeout = originalClearTimeout;
      windowRef.setInterval = originalSetInterval;
      windowRef.clearInterval = originalClearInterval;
    }
  };
};

const flushMicrotasks = async () => {
  await Promise.resolve();
};

// Summary-only surfaces neither subscribe to nor consume position streams.
{
  const { actions, dispatch } = createDispatch();
  const messages: unknown[] = [];
  let deliver: (data: string) => void = () => {};
  let client: AccountRealtimeClient | null = null;
  try {
    accountRealtimeDependencies.subscribeWebSocket = options => {
      deliver = options.onMessage ?? (() => {});
      queueMicrotask(() => options.onOpen?.(new Event('open')));
      return { send: message => { messages.push(message); return true; }, isOpen: () => true, dispose: () => {} };
    };
    client = new AccountRealtimeClient({dispatch, tokenProvider: () => 'token', summaryOnly: true});
    await client.connect();
    await flushMicrotasks();
    deliver(JSON.stringify({type: 'event', event: 'positions.update', payload: {account: 'QA', positions: []}}));
    deliver(JSON.stringify({type: 'event', event: 'account.snapshot', payload: {account: 'QA', fields: {}, metrics: {NetLiquidation: 1000}}}));
    await client.disconnect();
    client = null;
    assert(JSON.stringify(messages) === JSON.stringify([
      {action: 'subscribe', topics: ['account.snapshot']},
      {action: 'unsubscribe', topics: ['account.snapshot']}
    ]), 'Ribbon must request only its visible summary topic');
    assert(actions.some(action => action.type === 'account/setAccountSummary'), 'Summary must remain live');
    assert(!actions.some(action => action.type === 'account/setAccountPositions'), 'Hidden positions must not update');
  } finally {
    if (client) await client.disconnect();
    restoreDependencies();
  }
}

// Test: websocket connection sends account topic subscription
{
  const { actions, dispatch } = createDispatch();
  const timers = setupFakeTimers();
  let socketOpened = false;
  let sentMessage: unknown = null;
  let client: AccountRealtimeClient | null = null;
  try {
    accountRealtimeDependencies.subscribeWebSocket = (options) => {
      socketOpened = true;
      queueMicrotask(() => options.onOpen?.(new Event('open')));
      return {
        send: (message) => {
          sentMessage = message;
          return true;
        },
        isOpen: () => true,
        dispose: () => {
          /* noop */
        }
      };
    };

    client = new AccountRealtimeClient({
      dispatch,
      tokenProvider: () => 'token'
    });

    await client.connect();
    await flushMicrotasks();

    const connectedAction = actions.find(
      (action) =>
        action.type === 'realtime/setConnectionStatus' &&
        action.payload?.channel === 'account' &&
        action.payload?.status === 'connected'
    );
    assert(socketOpened, 'Client should open WebSocket directly');
    assert(connectedAction, 'Client should transition to connected when websocket opens');
    assert(
      JSON.stringify(sentMessage) ===
        JSON.stringify({
          action: 'subscribe',
          topics: ['account.snapshot', 'positions.update', 'positions.pricing']
        }),
      'Client should subscribe to account topics over WebSocket'
    );
  } finally {
    if (client) {
      await client.disconnect();
    }
    const remainingTimers = timers.timers.size;
    restoreDependencies();
    timers.restore();
    assert(remainingTimers === 0, 'Disconnect should clear pending retry timers');
  }
}

// Test: disconnect unsubscribes over websocket without backend API calls
{
  const { dispatch } = createDispatch();
  const timers = setupFakeTimers();
  const sentMessages: unknown[] = [];
  let disposeCount = 0;
  let client: AccountRealtimeClient | null = null;

  try {
    accountRealtimeDependencies.subscribeWebSocket = (options) => {
      queueMicrotask(() => options.onOpen?.(new Event('open')));
      return {
        send: (message) => {
          sentMessages.push(message);
          return true;
        },
        isOpen: () => true,
        dispose: () => {
          disposeCount += 1;
        }
      };
    };

    client = new AccountRealtimeClient({
      dispatch,
      tokenProvider: () => 'token'
    });

    await client.connect();
    await flushMicrotasks();
    await client.disconnect();
    client = null;

    assert(
      sentMessages.some(
        (message) =>
          JSON.stringify(message) ===
          JSON.stringify({
            action: 'unsubscribe',
            topics: ['account.snapshot', 'positions.update', 'positions.pricing']
          })
      ),
      'Client should unsubscribe account topics over WebSocket during disconnect'
    );
    assert(disposeCount === 1, 'Client should dispose the WebSocket subscription');
  } finally {
    if (client) {
      await client.disconnect();
    }
    restoreDependencies();
    timers.restore();
  }
}

// Test: websocket events update account state
{
  const { actions, dispatch } = createDispatch();
  const timers = setupFakeTimers();
  let socketSubscribed = Boolean(false);
  let onMessageHandler: (data: string) => void = () => {};
  let client: AccountRealtimeClient | null = null;

  try {
    accountRealtimeDependencies.subscribeWebSocket = (options) => {
      socketSubscribed = true;
      queueMicrotask(() => options.onOpen?.(new Event('open')));
      onMessageHandler = options.onMessage ?? (() => {});
      return {
        send: () => true,
        isOpen: () => true,
        dispose: () => {
          /* noop */
        }
      };
    };

    client = new AccountRealtimeClient({
      dispatch,
      tokenProvider: () => 'token'
    });

    await client.connect();
    await flushMicrotasks();

    assert(socketSubscribed, 'WebSocket should be opened after connect');

    onMessageHandler(
      JSON.stringify({
        type: 'event',
        event: 'account.snapshot',
        payload: {
          account: 'DEMO',
          currency: 'USD',
          updated_at: '2024-05-01T00:00:00Z',
          fields: {},
          metrics: { NetLiquidation: 1000 }
        } satisfies AccountSummaryPayload
      })
    );

    onMessageHandler(
      JSON.stringify({
        type: 'event',
        event: 'positions.update',
        payload: {
          account: 'DEMO',
          currency: 'USD',
          updated_at: '2024-05-01T00:00:00Z',
          positions: [
            {
              account: 'DEMO',
              contract_id: null,
              symbol: 'ABC',
              exchange: 'TEST',
              sec_type: 'STK',
              currency: 'USD',
              position: 1,
              avg_cost: 10
            }
          ],
          count: 1
        } satisfies AccountPositionsPayload
      })
    );

    onMessageHandler(
      JSON.stringify({
        type: 'event',
        event: 'positions.pricing',
        payload: {
          account: 'DEMO',
          updated_at: '2024-05-01T00:00:01Z',
          prices: [
            {
              symbol: 'ABC',
              mark_price: 12.5,
              unrealized_pnl: 2.5
            }
          ],
          count: 1
        } satisfies AccountPositionPricesPayload
      })
    );

    const summaryAction = actions.find((action) => action.type === 'account/setAccountSummary');
    const positionsAction = actions.find((action) => action.type === 'account/setAccountPositions');
    const pricingAction = actions.find(
      (action) => action.type === 'account/updatePositionPricingBatch'
    );
    assert(summaryAction, 'Account snapshot should dispatch summary update');
    assert(positionsAction, 'Positions update should dispatch positions update');
    assert(pricingAction, 'Position pricing update should dispatch pricing batch update');
  } finally {
    if (client) {
      await client.disconnect();
    }
    restoreDependencies();
    timers.restore();
  }
}

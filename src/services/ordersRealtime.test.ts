const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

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
import { OrdersRealtimeClient } from './ordersRealtime.js';

const createDispatch = (
  overrides?: Partial<{
    realtime: {
      connections: {
        account?: {
          status: 'disconnected' | 'connecting' | 'connected' | 'offline';
        };
      };
    };
  }>
) => {
  const actions: AnyAction[] = [];
  const baseState = {
    auth: { token: 'token' },
    realtime: {
      connections: {}
    },
    orders: {
      items: [],
      status: 'succeeded',
      error: undefined,
      total: 0,
      page: 1,
      pageSize: 25,
      hasNext: false,
      filters: { status: [], symbol: '', source: '', includeDeleted: false },
      lastUpdated: undefined,
      cancellingIds: [],
      bulkCancelStatus: 'idle',
      cancelAllSummary: null,
      submitStatus: 'idle',
      submitError: undefined,
      positionCloseStatus: 'idle',
      positionCloseError: undefined,
      positionReverseStatus: 'idle',
      positionReverseError: undefined,
      syncStatus: 'idle'
    },
    ...overrides
  } as const;

  const dispatch: AppDispatch = ((
    input:
      | AnyAction
      | ((dispatch: AppDispatch, getState: () => typeof baseState, extra?: unknown) => unknown)
  ) => {
    if (typeof input === 'function') {
      return input(dispatch, () => baseState as never, undefined);
    }
    actions.push(input);
    return input;
  }) as AppDispatch;

  return { actions, dispatch };
};

const setupFakeTimers = () => {
  const timers = new Map<number, () => void>();
  const intervals = new Set<number>();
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
    if (typeof callback !== 'function') {
      throw new Error('Unsupported timer callback');
    }
    const id = nextId++;
    intervals.add(id);
    return id;
  }) as typeof window.setInterval;

  windowRef.clearInterval = ((id: number) => {
    intervals.delete(id);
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

// Test: incremental status and fill events update orders without scheduling a snapshot refresh
{
  const { actions, dispatch } = createDispatch();
  const timers = setupFakeTimers();
  const client = new OrdersRealtimeClient({
    dispatch,
    tokenProvider: () => 'token',
    refreshDebounceMs: 10
  });

  try {
    (client as unknown as { started: boolean }).started = true;

    (client as unknown as { handleEvent: (envelope: Record<string, unknown>) => void }).handleEvent({
      event: 'orders.status',
      payload: {
        id: 'order-1',
        symbol: 'ES',
        status: 'working',
        quantity: 1,
        filled_quantity: 0,
        order_type: 'market'
      },
      timestamp: '2024-01-01T00:00:00.000Z'
    });

    const upsertFromStatus = actions.find((action) => action.type === 'orders/upsertOrder');
    assert(upsertFromStatus, 'Status event should upsert the order directly');
    assert(timers.timers.size === 0, 'Incremental status updates should not schedule full refresh timers');

    (client as unknown as { handleEvent: (envelope: Record<string, unknown>) => void }).handleEvent({
      event: 'orders.fill',
      payload: {
        id: 'order-1',
        symbol: 'ES',
        status: 'filled',
        quantity: 1,
        filled_quantity: 1,
        last_fill_quantity: 1,
        last_fill_price: 5310.5,
        order_type: 'market',
        updated_at: '2024-01-01T01:00:00.000Z'
      },
      timestamp: '2024-01-01T01:05:00.000Z'
    });

    const fillUpsertAction = actions.filter((action) => action.type === 'orders/upsertOrder')[1];
    assert(fillUpsertAction, 'Fill event should also upsert the updated order');
    const fillUpdateAction = actions.find((action) => action.type === 'orders/updateOrder');
    assert(fillUpdateAction, 'Fill event should dispatch incremental field updates');
    assert(
      fillUpdateAction?.payload?.changes?.filled === 1,
      'Fill event should update filled quantity incrementally'
    );
    assert(timers.timers.size === 0, 'Fill pushes must not schedule background account queries');

    const heartbeatAction = actions.find(
      (action) => action.type === 'realtime/setHeartbeat' && action.payload?.channel === 'orders'
    );
    assert(heartbeatAction, 'Incremental events should update heartbeat metadata');
  } finally {
    timers.restore();
  }
}

// Test: snapshot events reconcile the full list into the orders store
{
  const { actions, dispatch } = createDispatch();
  const client = new OrdersRealtimeClient({
    dispatch,
    tokenProvider: () => 'token',
    refreshDebounceMs: 10
  });

  (client as unknown as { handleEvent: (envelope: Record<string, unknown>) => void }).handleEvent({
    event: 'orders.snapshot',
    payload: {
      orders: [
        {
          id: 'snap-1',
          symbol: 'MNQ',
          status: 'Submitted',
          quantity: 2,
          filled_quantity: 1,
          order_type: 'LMT',
          updated_at: '2024-01-01T00:00:00.000Z'
        }
      ],
      total: 1,
      page: 1,
      page_size: 50,
      has_next: false,
      metadata: {
        timestamp: '2024-01-01T00:00:01.000Z'
      }
    },
    timestamp: '2024-01-01T00:00:02.000Z'
  });

  const snapshotAction = actions.find((action) => action.type === 'orders/setOrdersSnapshot');
  assert(snapshotAction, 'Snapshot event should dispatch a full orders snapshot update');
  assert(snapshotAction?.payload?.items?.length === 1, 'Snapshot should include mapped order items');
  assert(snapshotAction?.payload?.items?.[0]?.id === 'snap-1', 'Snapshot should preserve order identifiers');
  assert(snapshotAction?.payload?.pageSize === 50, 'Snapshot should preserve backend page size metadata');
}

// Test: account refresh falls back only when account realtime is unavailable
{
  const { actions, dispatch } = createDispatch({
    realtime: {
      connections: {
        account: { status: 'connected' }
      }
    }
  });
  const timers = setupFakeTimers();
  const client = new OrdersRealtimeClient({
    dispatch,
    tokenProvider: () => 'token',
    stateProvider: () => ({
      auth: { token: 'token' },
      realtime: {
        status: 'connected',
        subscriptions: [],
        clientId: null,
        connections: {
          account: { status: 'connected' }
        }
      },
      orders: {
        items: [],
        status: 'succeeded',
        error: undefined,
        total: 0,
        page: 1,
        pageSize: 25,
        hasNext: false,
        filters: { status: [], symbol: '', source: '', includeDeleted: false },
        lastUpdated: undefined,
        cancellingIds: [],
        bulkCancelStatus: 'idle',
        cancelAllSummary: null,
        submitStatus: 'idle',
        submitError: undefined,
        positionCloseStatus: 'idle',
        positionCloseError: undefined,
        positionReverseStatus: 'idle',
        positionReverseError: undefined,
        syncStatus: 'idle'
      },
      strategies: { items: [] }
    } as never),
    refreshDebounceMs: 10
  });

  try {
    (client as unknown as { started: boolean }).started = true;

    (client as unknown as { handleEvent: (envelope: Record<string, unknown>) => void }).handleEvent({
      event: 'orders.fill',
      payload: {
        id: 'order-1',
        symbol: 'MES',
        status: 'filled',
        quantity: 1,
        filled_quantity: 1,
        order_type: 'market'
      },
      timestamp: '2024-01-01T00:00:00.000Z'
    });

    assert(
      !actions.some((action) => action.type === 'account/refreshPositions/pending'),
      'Connected account realtime should prevent orders channel from forcing positions refresh'
    );
    assert(
      !actions.some((action) => action.type === 'account/refreshSummary/pending'),
      'Connected account realtime should prevent orders channel from forcing summary refresh'
    );
  } finally {
    timers.restore();
  }
}

// Test: stale inactive notifications should be suppressed once the order is already filled
{
  const { actions, dispatch } = createDispatch();
  const timers = setupFakeTimers();
  const client = new OrdersRealtimeClient({
    dispatch,
    tokenProvider: () => 'token',
    stateProvider: () =>
      ({
        auth: { token: 'token' },
        realtime: {
          status: 'connected',
          subscriptions: [],
          clientId: null,
          connections: {}
        },
        orders: {
          items: [
            {
              id: '4278',
              symbol: 'M2K',
              side: 'buy',
              type: 'market',
              quantity: 1,
              filled: 1,
              remaining: 0,
              status: 'filled',
              source: 'broker',
              updatedAt: '2024-01-01T00:00:00.000Z'
            }
          ],
          status: 'succeeded',
          error: undefined,
          total: 1,
          page: 1,
          pageSize: 25,
          hasNext: false,
          filters: { status: [], symbol: '', source: '', includeDeleted: false },
          lastUpdated: undefined,
          cancellingIds: [],
          bulkCancelStatus: 'idle',
          cancelAllSummary: null,
          submitStatus: 'idle',
          submitError: undefined,
          positionCloseStatus: 'idle',
          positionCloseError: undefined,
          positionReverseStatus: 'idle',
          positionReverseError: undefined,
          syncStatus: 'idle'
        },
        strategies: { items: [] }
      }) as never,
    refreshDebounceMs: 10
  });

  try {
    (client as unknown as { handleEvent: (envelope: Record<string, unknown>) => void }).handleEvent({
      event: 'orders.status',
      payload: {
        id: '4278',
        symbol: 'M2K',
        status: 'Inactive',
        rejection_reason: 'Broker marked order invalid',
        quantity: 1,
        filled_quantity: 1,
        order_type: 'market'
      },
      timestamp: '2024-01-01T00:00:01.000Z'
    });

    assert(
      !actions.some(
        (action) =>
          action.type === 'notifications/pushNotification' &&
          action.payload?.event === 'order_inactive'
      ),
      'Inactive notifications should be suppressed when the tracked order is already filled'
    );
  } finally {
    timers.restore();
  }
}

// Test: transient inactive notifications are cancelled when a fill arrives shortly after
{
  const { actions, dispatch } = createDispatch();
  const timers = setupFakeTimers();
  const client = new OrdersRealtimeClient({
    dispatch,
    tokenProvider: () => 'token',
    refreshDebounceMs: 10
  });

  try {
    (client as unknown as { handleEvent: (envelope: Record<string, unknown>) => void }).handleEvent({
      event: 'orders.status',
      payload: {
        id: 'late-fill-1',
        symbol: 'MNQ',
        status: 'Inactive',
        rejection_reason: 'Broker marked order invalid',
        quantity: 1,
        filled_quantity: 0,
        order_type: 'market'
      },
      timestamp: '2024-01-01T00:00:01.000Z'
    });

    assert(timers.timers.size >= 1, 'Inactive notifications should be delayed');

    (client as unknown as { handleEvent: (envelope: Record<string, unknown>) => void }).handleEvent({
      event: 'orders.status',
      payload: {
        id: 'late-fill-1',
        symbol: 'MNQ',
        status: 'Filled',
        quantity: 1,
        filled_quantity: 1,
        order_type: 'market'
      },
      timestamp: '2024-01-01T00:00:02.000Z'
    });

    for (const callback of Array.from(timers.timers.values())) {
      callback();
    }

    const inactiveNotifications = actions.filter(
      (action) =>
        action.type === 'notifications/pushNotification' &&
        action.payload?.event === 'order_inactive'
    );
    const filledNotifications = actions.filter(
      (action) =>
        action.type === 'notifications/pushNotification' &&
        action.payload?.event === 'order_filled'
    );
    assert(
      inactiveNotifications.length === 0,
      'Transient inactive notification should be cancelled after fill recovery'
    );
    assert(
      filledNotifications.length === 1,
      'Recovered fill should still emit a single filled notification'
    );
  } finally {
    timers.restore();
  }
}

// Test: failure notifications still emit when no recovery arrives
{
  const { actions, dispatch } = createDispatch();
  const timers = setupFakeTimers();
  const client = new OrdersRealtimeClient({
    dispatch,
    tokenProvider: () => 'token',
    refreshDebounceMs: 10
  });

  try {
    (client as unknown as { handleEvent: (envelope: Record<string, unknown>) => void }).handleEvent({
      event: 'orders.status',
      payload: {
        id: 'inactive-1',
        symbol: 'MES',
        status: 'Inactive',
        rejection_reason: 'Broker marked order invalid',
        quantity: 1,
        filled_quantity: 0,
        order_type: 'market'
      },
      timestamp: '2024-01-01T00:00:01.000Z'
    });

    for (const callback of Array.from(timers.timers.values())) {
      callback();
    }

    assert(
      actions.some(
        (action) =>
          action.type === 'notifications/pushNotification' &&
          action.payload?.event === 'order_inactive'
      ),
      'Inactive notification should still emit after the grace window when no fill arrives'
    );
  } finally {
    timers.restore();
  }
}

// Test: provisional Inactive never sends an alert, even when the fill arrives after the grace window
for (const details of [
  {},
  { rejection_reason: 'Auto-inactive: zombie order (missing from open orders)' },
  { rejection_reason: 'No longer found in open orders', event: { source: 'auto_sync' } }
]) {
  const { actions, dispatch } = createDispatch();
  const timers = setupFakeTimers();
  const client = new OrdersRealtimeClient({ dispatch, tokenProvider: () => 'token' });
  const receiver = client as unknown as { handleEvent: (envelope: Record<string, unknown>) => void };
  try {
    const order = { id: '1847', symbol: 'QQQ', quantity: 1, order_type: 'limit' };
    receiver.handleEvent({
      event: 'orders.status',
      payload: { ...order, status: 'Inactive', filled_quantity: 0, ...details },
      timestamp: '2026-11-18T09:01:01.000Z'
    });
    for (const callback of Array.from(timers.timers.values())) callback();
    receiver.handleEvent({
      event: 'orders.status',
      payload: { ...order, status: 'Filled', filled_quantity: 1 },
      timestamp: '2026-11-18T09:02:06.000Z'
    });
    const notifications = actions.filter(action => action.type === 'notifications/pushNotification');
    assert(notifications.length === 1 && notifications[0].payload?.event === 'order_filled',
      'The recovered fill should be the only notification after provisional Inactive');
  } finally {
    timers.restore();
  }
}

console.log('ordersRealtime snapshot tests passed');

const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

import reducer, { setOrdersSnapshot, setOrderPanelFilters, upsertOrder, updateOrder } from './ordersSlice.js';
import { closePosition, fetchOrders, reversePosition } from '../thunks/orders.js';

const createBaseState = () => reducer(undefined, { type: '@@INIT' });

const baseOrder = {
  id: 'order-1',
  adapterId: 'ibkr_paper',
  symbol: 'ESM4',
  side: 'buy' as const,
  type: 'market' as const,
  quantity: 2,
  filled: 2,
  status: 'filled' as const,
  source: 'broker',
  updatedAt: '2024-01-01T00:00:00.000Z',
  commission: 1.5,
  pnl: 320,
  realizedPnl: 300,
  unrealizedPnl: 25
};

const stateWithFilledOrder = reducer(createBaseState(), upsertOrder(baseOrder));

const firstPosition = { symbol: 'AAPL', positionKey: 'first-account-position' };
const secondPosition = { symbol: 'AAPL', positionKey: 'second-account-position' };
const firstClose = reducer(createBaseState(), closePosition.pending('first-request', firstPosition));
const bothPending = reducer(firstClose, reversePosition.pending('second-request', secondPosition));
const firstRejected = reducer(bothPending, closePosition.rejected(new Error('Broker rejected close'),
  'first-request', firstPosition));
assert(firstRejected.positionActions[firstPosition.positionKey]?.status === 'failed',
  'A failed close releases its position for retry');
assert(firstRejected.positionActions[secondPosition.positionKey]?.status === 'loading',
  'A failed close leaves another position pending');
const firstRetried = reducer(firstRejected, closePosition.pending('retry-request', firstPosition));
const secondCompleted = reducer(firstRetried, reversePosition.fulfilled(baseOrder,
  'second-request', secondPosition));
assert(secondCompleted.positionActions[secondPosition.positionKey] === undefined &&
  secondCompleted.positionActions[firstPosition.positionKey]?.status === 'loading',
  'A completed order clears only its own pending request');
const staleFirstResponse = reducer(secondCompleted, closePosition.rejected(new Error('Previous failure'),
  'first-request', firstPosition));
assert(staleFirstResponse === secondCompleted, 'A stale response cannot clear a newer request for the same position');

const cancelPendingState = reducer(
  reducer(createBaseState(), upsertOrder({ ...baseOrder, status: 'working', filled: 0 })),
  updateOrder({ id: baseOrder.id, changes: { status: 'pending', rawStatus: 'PendingCancel' } })
);
assert(cancelPendingState.items[0].status === 'pending' &&
  cancelPendingState.items[0].rawStatus === 'PendingCancel',
  'A working order must enter cancellation-pending without being marked cancelled');
const cancelledState = reducer(cancelPendingState,
  updateOrder({ id: baseOrder.id, changes: { status: 'cancelled', rawStatus: 'Cancelled' } }));
const staleCancelPendingState = reducer(cancelledState,
  updateOrder({ id: baseOrder.id, changes: { status: 'pending', rawStatus: 'PendingCancel' } }));
assert(staleCancelPendingState.items[0].status === 'cancelled',
  'A stale pending cancellation must not resurrect a terminal order');

const statusOnlyUpdate = {
  id: 'order-1',
  adapterId: 'ibkr_paper',
  symbol: 'ESM4',
  side: 'buy' as const,
  type: 'market' as const,
  quantity: 2,
  filled: 2,
  status: 'cancelled' as const,
  source: 'broker',
  updatedAt: '2024-01-01T00:05:00.000Z',
  commission: null,
  pnl: null,
  realizedPnl: null
};

const afterStatusOnlyUpsert = reducer(stateWithFilledOrder, upsertOrder(statusOnlyUpdate));

const orderAfterUpsert = afterStatusOnlyUpsert.items[0];

assert(orderAfterUpsert.status === 'filled', 'Filled orders should not regress to cancelled');
assert(orderAfterUpsert.commission === 1.5, 'Commission should persist when subsequent payload omits metrics');
assert(orderAfterUpsert.pnl === 320, 'PnL should persist when subsequent payload omits metrics');
assert(orderAfterUpsert.realizedPnl === 300, 'Realized PnL should persist when subsequent payload omits metrics');
assert(orderAfterUpsert.unrealizedPnl === 25, 'Unrealized PnL should persist when subsequent payload omits metrics');

const afterStatusUpdateAction = reducer(
  afterStatusOnlyUpsert,
  updateOrder({
    id: 'order-1',
    changes: {
      status: 'filled',
      commission: null,
      pnl: null,
      realizedPnl: null
    }
  })
);

const orderAfterUpdate = afterStatusUpdateAction.items[0];

assert(orderAfterUpdate.status === 'filled', 'Order status should update through the updateOrder reducer');
assert(orderAfterUpdate.commission === 1.5, 'Commission should persist when updateOrder receives null metrics');
assert(orderAfterUpdate.pnl === 320, 'PnL should persist when updateOrder receives null metrics');
assert(orderAfterUpdate.realizedPnl === 300, 'Realized PnL should persist when updateOrder receives null metrics');
assert(orderAfterUpdate.unrealizedPnl === 25, 'Unrealized PnL should persist when updateOrder receives null metrics');

const zeroMetricsUpdate = {
  id: 'order-1',
  adapterId: 'ibkr_paper',
  symbol: 'ESM4',
  side: 'buy' as const,
  type: 'market' as const,
  quantity: 2,
  filled: 2,
  status: 'filled' as const,
  source: 'broker',
  updatedAt: '2024-01-01T00:10:00.000Z',
  commission: 0,
  pnl: 0,
  realizedPnl: 0,
  unrealizedPnl: 0
};

const afterZeroMetricsUpsert = reducer(stateWithFilledOrder, upsertOrder(zeroMetricsUpdate));

const orderAfterZeroUpsert = afterZeroMetricsUpsert.items[0];

assert(
  orderAfterZeroUpsert.commission === 1.5,
  'Commission should not be replaced by zero-valued payloads'
);
assert(orderAfterZeroUpsert.pnl === 320, 'PnL should not be replaced by zero-valued payloads');
assert(
  orderAfterZeroUpsert.realizedPnl === 300,
  'Realized PnL should not be replaced by zero-valued payloads'
);
assert(
  orderAfterZeroUpsert.unrealizedPnl === 25,
  'Unrealized PnL should not be replaced by zero-valued payloads'
);

const afterZeroMetricsUpdate = reducer(
  afterZeroMetricsUpsert,
  updateOrder({
    id: 'order-1',
    changes: {
      commission: 0,
      pnl: 0,
      realizedPnl: 0,
      unrealizedPnl: 0
    }
  })
);

const orderAfterZeroUpdate = afterZeroMetricsUpdate.items[0];

assert(
  orderAfterZeroUpdate.commission === 1.5,
  'Commission should resist zero-valued updates through updateOrder'
);
assert(orderAfterZeroUpdate.pnl === 320, 'PnL should resist zero-valued updates through updateOrder');
assert(
  orderAfterZeroUpdate.realizedPnl === 300,
  'Realized PnL should resist zero-valued updates through updateOrder'
);
assert(
  orderAfterZeroUpdate.unrealizedPnl === 25,
  'Unrealized PnL should resist zero-valued updates through updateOrder'
);

const epsilonMetricsUpdate = reducer(
  stateWithFilledOrder,
  updateOrder({
    id: 'order-1',
    changes: {
      commission: 5e-10,
      pnl: 4e-10,
      realizedPnl: 3e-10,
      unrealizedPnl: 2e-10
    }
  })
);

const orderAfterEpsilonUpdate = epsilonMetricsUpdate.items[0];

assert(
  orderAfterEpsilonUpdate.commission === 1.5,
  'Commission should ignore near-zero updates when an existing value is present'
);
assert(
  orderAfterEpsilonUpdate.pnl === 320,
  'PnL should ignore near-zero updates when an existing value is present'
);
assert(
  orderAfterEpsilonUpdate.realizedPnl === 300,
  'Realized PnL should ignore near-zero updates when an existing value is present'
);
assert(
  orderAfterEpsilonUpdate.unrealizedPnl === 25,
  'Unrealized PnL should ignore near-zero updates when an existing value is present'
);

const workingOrder = {
  ...baseOrder,
  id: 'order-3',
  filled: 1,
  quantity: 1,
  status: 'working' as const
};

const stateWithFullyFilledWorkingOrder = reducer(createBaseState(), upsertOrder(workingOrder));

const afterInactiveRegression = reducer(
  stateWithFullyFilledWorkingOrder,
  updateOrder({
    id: 'order-3',
    changes: {
      status: 'inactive',
      rawStatus: 'Inactive',
      filled: 1,
      remaining: 0
    }
  })
);

const orderAfterInactiveRegression = afterInactiveRegression.items[0];

assert(
  orderAfterInactiveRegression.status === 'filled',
  'Fully filled orders should remain filled when stale inactive events arrive'
);
assert(
  orderAfterInactiveRegression.rawStatus !== 'Inactive',
  'Suppressed inactive regressions should not overwrite the raw status'
);

const snapshotOrder = {
  ...baseOrder,
  id: 'order-2',
  status: 'working' as const,
  updatedAt: '2024-01-01T01:00:00.000Z'
};

const failedState = {
  ...stateWithFilledOrder,
  status: 'failed' as const,
  error: 'Load failed'
};

const snapshotPayload = {
  items: [snapshotOrder],
  total: 1,
  page: 2,
  pageSize: 50,
  hasNext: true,
  receivedAt: '2024-01-01T01:05:00.000Z'
};

const afterSnapshot = reducer(failedState, setOrdersSnapshot(snapshotPayload));

assert(afterSnapshot.status === 'succeeded', 'Snapshot reducer should mark orders as succeeded');
assert(afterSnapshot.error === undefined, 'Snapshot reducer should clear transient errors');
assert(afterSnapshot.items.length === 1, 'Snapshot reducer should replace the orders collection');
assert(afterSnapshot.items[0].id === 'order-2', 'Snapshot reducer should overwrite existing orders');
assert(afterSnapshot.total === 1, 'Snapshot reducer should update total count');
assert(afterSnapshot.page === 2, 'Snapshot reducer should update page number');
assert(afterSnapshot.pageSize === 50, 'Snapshot reducer should update page size');
assert(afterSnapshot.hasNext === true, 'Snapshot reducer should update pagination flags');
assert(afterSnapshot.lastUpdated === '2024-01-01T01:05:00.000Z', 'Snapshot reducer should update lastUpdated timestamp');

const strategyRichOrder = {
  ...baseOrder,
  id: 'order-4',
  strategy: 'mrs',
  strategyName: 'Mrs'
};

const stateWithStrategyLabel = reducer(createBaseState(), upsertOrder(strategyRichOrder));

const snapshotWithoutStrategyName = {
  items: [
    {
      ...strategyRichOrder,
      updatedAt: '2024-01-01T01:06:00.000Z',
      strategyName: null
    }
  ],
  total: 1,
  page: 1,
  pageSize: 50,
  hasNext: false,
  receivedAt: '2024-01-01T01:06:00.000Z'
};

const afterStrategySnapshotMerge = reducer(stateWithStrategyLabel, setOrdersSnapshot(snapshotWithoutStrategyName));

assert(
  afterStrategySnapshotMerge.items[0].strategyName === 'Mrs',
  'Snapshot replacement should preserve richer strategy labels from realtime updates'
);

const fullFirstPageState = {
  ...createBaseState(),
  items: Array.from({ length: 2 }, (_, index) => ({
    ...baseOrder,
    id: `existing-${index + 1}`,
    updatedAt: `2024-01-01T00:0${index}:00.000Z`
  })),
  page: 1,
  pageSize: 2,
  total: 2,
  status: 'succeeded' as const
};

const newRealtimeOrder = {
  ...baseOrder,
  id: 'incoming-order',
  status: 'working' as const,
  updatedAt: '2024-01-01T02:00:00.000Z'
};

const afterRealtimeInsert = reducer(fullFirstPageState, upsertOrder(newRealtimeOrder));

assert(afterRealtimeInsert.items.length === 2, 'Realtime inserts should preserve the current page size');
assert(afterRealtimeInsert.items[0].id === 'incoming-order', 'Realtime inserts should prepend the latest order');
assert(afterRealtimeInsert.items[1].id === 'existing-1', 'Realtime inserts should evict the oldest visible order');
assert(afterRealtimeInsert.total === 3, 'Realtime inserts should increment the visible total count');

// A corrected canonical projection must remove the native child's PnL from
// entry 534 on both refresh and realtime updates, without retaining the old sum.
const misattributedEntry = {
  ...baseOrder, id: '534', pnl: -83.72, realizedPnl: -83.72,
  pnlSource: 'canonical_ledger', pnlQuality: 'AVAILABLE'
};
const wrongEntryState = reducer(createBaseState(), upsertOrder(misattributedEntry));
for (const correctedPnl of [null, 0]) {
  const canonical = {
    ...misattributedEntry, pnl: correctedPnl, realizedPnl: correctedPnl, unrealizedPnl: null,
    pnlQuality: correctedPnl === null ? 'UNAVAILABLE' : 'AVAILABLE'
  };
  const results = [
    reducer(wrongEntryState, upsertOrder(canonical)),
    reducer(wrongEntryState, updateOrder({ id: '534', changes: canonical })),
    reducer(wrongEntryState, setOrdersSnapshot({
      items: [canonical], total: 1, page: 1, pageSize: 50, hasNext: false,
      receivedAt: '2026-11-03T00:00:00Z'
    }))
  ];
  for (const result of results) {
    assert(result.items[0].pnl === correctedPnl, 'Canonical null/zero replaces the old child PnL on entry 534');
    assert(result.items[0].realizedPnl === correctedPnl, 'Canonical realized PnL uses the same ownership');
    assert(result.items[0].unrealizedPnl === null, 'Canonical null is authoritative');
    assert(result.items[0].commission === 1.5, 'Broker fee remains independently reported');
  }
}

let selectedQueryState = reducer(stateWithFilledOrder, fetchOrders.pending('old-all', undefined));
selectedQueryState = reducer(selectedQueryState, setOrderPanelFilters({ scope: 'active', symbol: 'QQQ', strategy: '' }));
selectedQueryState = reducer(selectedQueryState, fetchOrders.pending('new-qqq', undefined));
const responseForQuery = { items: [snapshotOrder], total: 1, page: 1, pageSize: 50, hasNext: false, receivedAt: '2026-11-03T00:00:00Z' };
selectedQueryState = reducer(selectedQueryState, fetchOrders.fulfilled(responseForQuery, 'old-all', undefined));
assert(selectedQueryState.items.length === 0, 'Late unfiltered request cannot replace selected QQQ query');
selectedQueryState = reducer(selectedQueryState, fetchOrders.fulfilled(responseForQuery, 'new-qqq', undefined));
assert(selectedQueryState.items.length === 1, 'Newest QQQ query is accepted');
selectedQueryState = reducer(selectedQueryState, setOrdersSnapshot({ ...responseForQuery, items: [], total: 0, authoritativeQuery: true }));
assert(selectedQueryState.items.length === 0 && selectedQueryState.total === 0, 'Authoritative empty filtered result clears old rows');

const beforeFill = { ...responseForQuery, readStartedAt: '2026-11-03T00:00:01Z' };
const afterFill = { ...beforeFill, authoritativeQuery: true, items: [], total: 0,
  readStartedAt: '2026-11-03T00:00:02Z' };
const waitingForOrderRead = reducer(selectedQueryState, fetchOrders.pending('before-fill', undefined));
const pushedFill = reducer(waitingForOrderRead, setOrdersSnapshot(afterFill));
const lateHttp = reducer(pushedFill, fetchOrders.fulfilled(beforeFill, 'before-fill', undefined));
assert(lateHttp.items.length === 0 && lateHttp.total === 0, 'Late HTTP cannot restore a row removed by a newer push');
const failedHttp = reducer(pushedFill, fetchOrders.rejected(new Error('timed out'), 'before-fill', undefined));
assert(failedHttp.status === 'succeeded', 'HTTP failure does not hide the newer pushed page');

const pendingPageTwo = reducer(lateHttp, fetchOrders.pending('page-two', { page: 2 }));
const firstPagePush = reducer(pendingPageTwo, setOrdersSnapshot({ ...afterFill, readStartedAt: '2026-11-03T00:00:03Z' }));
const secondPage = reducer(firstPagePush, fetchOrders.fulfilled({ ...beforeFill, page: 2 }, 'page-two', { page: 2 }));
assert(secondPage.page === 2 && secondPage.items.length === 1, 'A pushed first page does not block explicit pagination');

const updated = { ...beforeFill, readStartedAt: '2026-11-03T00:00:04Z' };
const newerHttp = reducer(reducer(lateHttp, fetchOrders.pending('manual-refresh', undefined)),
  fetchOrders.fulfilled(updated, 'manual-refresh', undefined));
const latePush = reducer(newerHttp, setOrdersSnapshot(afterFill));
assert(latePush.items.length === 1 && latePush.total === 1, 'A delayed push cannot overwrite newer rows read by HTTP');

// Entering the default workspace must discard hidden advanced-page filters.
const inheritedFilters = {
  ...createBaseState(),
  filters: { ...createBaseState().filters, status: ['filled' as const], source: 'manual',
    symbol: 'QQQ', strategy: 'old-strategy', includeDeleted: true, deploymentId: 99 },
  page: 3
};
const activeWorkspace = reducer(inheritedFilters, setOrderPanelFilters({scope:'active',symbol:'',strategy:'',deploymentId:25}));
assert(activeWorkspace.filters.scope === 'active' && activeWorkspace.filters.status.length === 0,
  'Active workspace uses the native valid-order scope, including fills without a working-only restriction');
assert(activeWorkspace.filters.source === '' && activeWorkspace.filters.includeDeleted === false,
  'Hidden advanced filters must not suppress valid workspace orders');
assert(activeWorkspace.page === 1 && activeWorkspace.filters.deploymentId === 25,
  'Changing workspace scope resets pagination and retains exact deployment attribution');

console.log('ordersSlice reducer tests passed');

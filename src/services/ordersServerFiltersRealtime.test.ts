import assert from 'node:assert/strict';
import { configureStore } from '@reduxjs/toolkit';
import type { AppDispatch, RootState } from '@store/index';
import ordersReducer, { setOrderPanelFilters } from '@store/slices/ordersSlice';
import { OrdersRealtimeClient } from './ordersRealtime';

const original = globalThis.fetch;
let requests = 0;
globalThis.fetch = (async () => { requests++; throw new Error('Realtime must never query HTTP'); }) as typeof fetch;
const store = configureStore({ reducer: { orders: ordersReducer } });
const messages: Array<Record<string, unknown>> = [];
const client = new OrdersRealtimeClient({ dispatch: store.dispatch as AppDispatch,
  tokenProvider: () => 'session', stateProvider: () => store.getState() as RootState });
const active = client as unknown as { started: boolean; socketHandle: unknown; handleEvent(e: unknown): void };
active.started = true;
active.socketHandle = { send: (message: Record<string, unknown>) => { messages.push(message); return true; }, dispose() {} };
const snapshot = (rows: number[], query = JSON.stringify([store.getState().orders.page,
  store.getState().orders.pageSize, store.getState().orders.filters])) => active.handleEvent({
  event: 'orders.snapshot', payload: { orders: rows.map(id => ({ id, symbol: 'QQQ', status: 'Filled',
    pnl: 0, realized_pnl: 0, unrealized_pnl: 0, commission: 0, pnl_source: 'canonical_ledger', pnl_quality: 'AVAILABLE' })),
    total: rows.length, page: store.getState().orders.page, page_size: store.getState().orders.pageSize,
    metadata: { client_query: query, timestamp: new Date().toISOString() } }
});
try {
  store.dispatch(setOrderPanelFilters({ scope: 'active', symbol: 'QQQ', strategy: 'spec-deployment:43' }));
  client.updateQuery();
  assert.equal(messages.length, 1);
  const query = messages[0].orders_query as Record<string, unknown>;
  assert.equal(query.scope, 'active'); assert.equal(query.symbol, 'QQQ');
  assert.equal(query.strategy, 'spec-deployment:43');
  snapshot([533, 535]);
  assert.deepEqual(store.getState().orders.items.map(row => row.id), ['533', '535']);
  for (let i = 0; i < 100; i++) {
    active.handleEvent({ event: 'orders.status', payload: { id: 800, symbol: 'MNQ', status: 'Rejected',
      status_changed: false, pnl_invalidated: true } });
    snapshot([533, 535]); client.updateQuery();
  }
  assert.equal(requests, 0); assert.equal(messages.length, 1);
  const oldQuery = query.query_id as string;
  store.dispatch(setOrderPanelFilters({ scope: 'pnl', symbol: 'MNQ', strategy: '' }));
  client.updateQuery(); assert.equal(messages.length, 2);
  snapshot([999], oldQuery);
  assert(!store.getState().orders.items.some(row => row.id === '999'));
  snapshot([]); assert.equal(store.getState().orders.total, 0);
  assert.equal(store.getState().orders.items.length, 0);
  assert.equal(requests, 0);
  console.log('Filtered order membership, empty pages and stale query isolation use push only');
} finally { await client.disconnect(); globalThis.fetch = original; }

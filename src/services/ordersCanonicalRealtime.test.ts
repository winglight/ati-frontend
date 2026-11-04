import assert from 'node:assert/strict';
import { configureStore } from '@reduxjs/toolkit';
import type { AppDispatch, RootState } from '@store/index';
import ordersReducer, { setOrdersSnapshot } from '@store/slices/ordersSlice';
import { mapOrderRecord } from './ordersApi';
import { OrdersRealtimeClient } from './ordersRealtime';

const original = globalThis.fetch; let requests = 0;
globalThis.fetch = (async () => { requests++; throw new Error('Unexpected HTTP'); }) as typeof fetch;
const store = configureStore({ reducer: { orders: ordersReducer } });
store.dispatch(setOrdersSnapshot({ items: [mapOrderRecord({ id: 7, symbol: 'QQQ', status: 'Filled',
  pnl: 398, pnl_source: 'canonical_ledger', commission: 0, commission_source: 'option_fee_ledger' })],
  total: 1, page: 1, pageSize: 50, receivedAt: '', hasNext: false }));
const client = new OrdersRealtimeClient({ dispatch: store.dispatch as AppDispatch,
  tokenProvider: () => 'session', stateProvider: () => store.getState() as RootState });
const c = client as unknown as { started: boolean; handleEvent(e: unknown): void }; c.started = true;
try {
  for (let i = 0; i < 100; i++) c.handleEvent({ event: 'orders.status', payload: { id: 7,
    symbol: 'QQQ', status: 'Filled', status_changed: false, pnl: 813.06, commission: 2,
    pnl_invalidated: false } });
  assert.equal(store.getState().orders.items[0].pnl, 398);
  assert(store.getState().orders.items[0].commission === 0);
  c.handleEvent({ event: 'orders.fill', payload: { id: 7, symbol: 'QQQ', status: 'Filled', pnl: 813.06 } });
  assert.notEqual(store.getState().orders.items[0].pnl, 813.06);
  c.handleEvent({ event: 'orders.snapshot', payload: { orders: [{ id: 7, symbol: 'QQQ', status: 'Filled',
    pnl: 399, realized_pnl: 399, unrealized_pnl: 0, commission: 0, commission_source: 'option_fee_ledger',
    pnl_source: 'canonical_ledger', pnl_quality: 'AVAILABLE' }], total: 1, page: 1, page_size: 50,
    metadata: { client_query: JSON.stringify([1, 50, store.getState().orders.filters]), timestamp: new Date().toISOString() } } });
  assert.equal(store.getState().orders.items[0].pnl, 399);
  assert(store.getState().orders.items[0].commission === 0);
  assert.equal(requests, 0);
  console.log('Canonical ledger pushes retain exact zero fees without HTTP follow-up');
} finally { await client.disconnect(); globalThis.fetch = original; }

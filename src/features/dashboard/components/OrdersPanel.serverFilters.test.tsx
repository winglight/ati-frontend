import React, { useCallback } from 'react';
import { render, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { Provider, useDispatch, useSelector } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import OrdersPanel from './OrdersPanel.js';
import ordersReducer, { setOrderPanelFilters } from '@store/slices/ordersSlice';
import { fetchOrders, type OrderPanelFilters } from '@store/thunks/orders';
import type { AppDispatch } from '@store/index';

const assert = (value: unknown, message: string) => { if (!value) throw new Error(message); };
const originalFetch = globalThis.fetch;
const requests: URL[] = [];
const row = (id: number, symbol: string, effect = 'OPEN') => ({
  id, symbol, side: effect === 'OPEN' ? 'BUY' : 'SELL', status: 'Filled', quantity: 40,
  filled_quantity: 40, position_effect: effect, strategy: 'spec-deployment:43', strategy_name: 'QQQ Strategy',
  pnl: effect === 'OPEN' ? null : -81.77, pnl_source: 'canonical_ledger', pnl_quality: 'AVAILABLE'
});
const store = configureStore({ reducer: { orders: ordersReducer, auth: () => ({ token: 'fixture-token' }) } });
type TestState = ReturnType<typeof store.getState>;
function Harness() {
  const orders = useSelector((state: TestState) => state.orders.items);
  const dispatch = useDispatch<AppDispatch>();
  const query = useCallback((filters: OrderPanelFilters) => {
    dispatch(setOrderPanelFilters(filters));
    void dispatch(fetchOrders({ page: 1, pageSize: 50 }));
  }, [dispatch]);
  return <OrdersPanel orders={orders} onFilterChange={query} onSelectSymbol={() => undefined}
    onViewDetail={() => undefined} onCreateOrder={() => undefined} />;
}
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input), 'http://localhost');
  requests.push(url);
  const qqq = url.searchParams.get('symbol') === 'QQQ';
  const pnl = url.searchParams.get('scope') === 'pnl';
  const items = pnl ? [row(535, 'QQQ', 'CLOSE')]
    : qqq ? [row(583, 'QQQ'), row(535, 'QQQ', 'CLOSE'), row(533, 'QQQ')]
      : [row(583, 'QQQ'), row(571, 'MNQ', 'CLOSE')];
  return new Response(JSON.stringify({ items, total: items.length, page: 1, page_size: 50, has_next: false }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;
try {
  const ui = render(<Provider store={store}><Harness /></Provider>);
  await waitFor(() => assert(store.getState().orders.items.length === 2, 'Initial server query completes'));
  assert(requests[0].searchParams.get('scope') === 'active', 'Active goes to backend before pagination');
  await waitFor(() => assert(ui.getAllByRole('button', {name:'QQQ'}).length > 1, 'Wait for the filter catalog, separately from the store response'));
  fireEvent.click(ui.getAllByRole('button', { name: 'QQQ' })[0]);
  await waitFor(() => assert(store.getState().orders.items.some(item => item.id === '533'), 'QQQ server page includes opening 533'));
  const qqq = requests[requests.length - 1]!;
  assert(qqq.searchParams.get('symbol') === 'QQQ' && qqq.searchParams.get('page') === '1', 'Symbol selection makes a fresh scoped first-page query');
  assert(ui.getAllByRole('button', { name: 'MNQ' }).length > 0, 'Other symbol tag remains available');
  fireEvent.click(ui.getByRole('button', { name: 'QQQ Strate...' }));
  await waitFor(() => assert(requests[requests.length - 1]?.searchParams.get('strategy') === 'spec-deployment:43', 'Strategy is sent to backend'));
  fireEvent.click(ui.getByRole('button', { name: 'PnL' }));
  await waitFor(() => assert(store.getState().orders.items.length === 1, 'Backend PnL membership is rendered'));
  assert(requests[requests.length - 1]?.searchParams.get('scope') === 'pnl', 'PnL scope is queried at backend');
  // The component renders the returned rows rather than applying another filter.
  assert(store.getState().orders.items[0].id === '535', '535 remains a close linked to backend history');
  console.log('OrdersPanel server filter request/533 visibility tests passed');
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
}

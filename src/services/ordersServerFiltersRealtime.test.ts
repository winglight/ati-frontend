import type { AnyAction } from '@reduxjs/toolkit';
import type { AppDispatch, RootState } from '@store/index';
import reducer, { setOrderPanelFilters, setOrdersSnapshot } from '@store/slices/ordersSlice';
import { mapOrderRecord } from './ordersApi.js';
import { OrdersRealtimeClient } from './ordersRealtime.js';

const assert = (value: unknown, message: string) => { if (!value) throw new Error(message); };
const originalFetch = globalThis.fetch;
const originalSet = window.setTimeout;
const originalClear = window.clearTimeout;
const timers = new Map<number, () => void>();
let timerId = 0;
window.setTimeout = ((callback: () => void) => { timers.set(++timerId, callback); return timerId; }) as typeof window.setTimeout;
window.clearTimeout = ((id: number) => { timers.delete(id); }) as typeof window.clearTimeout;
const urls: URL[] = [];
const pending: Array<(response: Response) => void> = [];
globalThis.fetch = ((input: RequestInfo | URL) => {
  urls.push(new URL(String(input), 'http://localhost'));
  return new Promise<Response>(resolve => pending.push(resolve));
}) as typeof fetch;
const row = (id: number) => ({ id, symbol: 'QQQ', status: 'Filled', pnl: null,
  pnl_source: 'canonical_ledger', pnl_quality: 'UNAVAILABLE' });
let orders = reducer(undefined, { type: '@@INIT' });
orders = reducer(orders, setOrderPanelFilters({ scope: 'active', symbol: 'QQQ', strategy: 'spec-deployment:43' }));
orders = reducer(orders, setOrdersSnapshot({ items: [mapOrderRecord(row(535))], total: 1,
  page: 1, pageSize: 50, hasNext: false, receivedAt: '', authoritativeQuery: true }));
const actions: AnyAction[] = [];
const dispatch = ((action: AnyAction) => { actions.push(action); orders = reducer(orders, action); return action; }) as AppDispatch;
const client = new OrdersRealtimeClient({ dispatch, tokenProvider: () => 'fixture',
  stateProvider: () => ({ orders, realtime: { connections: { account: { status: 'connected' } } } } as unknown as RootState) });
const active = client as unknown as { started: boolean; handleEvent(value: unknown): void };
active.started = true;
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const flush = async () => { const current = [...timers.values()]; timers.clear(); current.forEach(callback => callback()); await settle(); };
const status = () => active.handleEvent({ event: 'orders.status', payload: {
  id: 800, symbol: 'MNQ', status: 'Rejected', status_changed: false, pnl_invalidated: false } });
try {
  status();
  assert(!actions.some(action => action.type === 'orders/upsertOrder'), 'Unrelated realtime row is not inserted into a filtered page');
  await flush();
  assert(urls[0].searchParams.get('symbol') === 'QQQ' && urls[0].searchParams.get('scope') === 'active', 'Recovery uses backend filter scope');
  assert(urls[0].searchParams.get('strategy') === 'spec-deployment:43', 'Recovery preserves strategy');
  pending.shift()!(new Response(JSON.stringify({ items: [row(583), row(535), row(533)], total: 3, page: 1, page_size: 50, has_next: false }), { status: 200 }));
  await settle();
  assert(orders.items.some(order => order.id === '533'), 'Filtered refresh replaces membership, including previously truncated entry 533');
  status(); await flush();
  pending.shift()!(new Response(JSON.stringify({ items: [], total: 0, page: 1, page_size: 50, has_next: false }), { status: 200 }));
  await settle();
  assert(orders.items.length === 0 && orders.total === 0, 'Empty authoritative result clears the selected page');
  status(); await flush();
  orders = reducer(orders, setOrderPanelFilters({ scope: 'active', symbol: 'MNQ', strategy: '' }));
  const before = actions.length;
  pending.shift()!(new Response(JSON.stringify({ items: [row(533)], total: 1, page: 1, page_size: 50, has_next: false }), { status: 200 }));
  await settle();
  assert(actions.length === before && orders.items.length === 0, 'Old query response is discarded after changing symbols');
  console.log('Backend-filtered realtime membership/race/empty-result tests passed');
} finally {
  await client.disconnect();
  globalThis.fetch = originalFetch;
  window.setTimeout = originalSet;
  window.clearTimeout = originalClear;
}

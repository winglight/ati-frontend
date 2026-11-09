import { MemoryRouter } from 'react-router-dom';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { store, type RootState } from '@store/index';
import ordersReducer from '@store/slices/ordersSlice';
import accountReducer from '@store/slices/accountSlice';
import authReducer, { setToken } from '@store/slices/authSlice';
import MobileMonitorPage from './MobileMonitorPage';

it('keeps empty positions and order queries quiet across same-session token renewal and focus changes', async () => {
  const originalFetch = globalThis.fetch;
  const originalSocket = globalThis.WebSocket;
  globalThis.WebSocket = class {
    static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
    readyState = 0; addEventListener() {} removeEventListener() {} close() {} send() {}
  } as unknown as typeof WebSocket;
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost');
    urls.push(url.pathname);
    const payload = url.pathname === '/orders'
      ? { items: [], total: 0, page: 1, page_size: 10, has_next: false }
      : url.pathname.endsWith('/positions') ? { positions: [] }
      : url.pathname.endsWith('/watchlist') ? { groups: [] }
      : { account: 'fixture', equity: 1000 };
    return new Response(JSON.stringify(payload), { status: 200 });
  }) as typeof fetch;
  const initial = store.getState();
  const base = { ...initial, auth: { ...initial.auth, token: 'initial-token' } };
  const testStore = configureStore({ reducer: (state: RootState = base, action) => ({
    ...state, auth: authReducer(state.auth, action), account: accountReducer(state.account, action),
    orders: ordersReducer(state.orders, action)
  }) });
  const view = render(<Provider store={testStore}><MemoryRouter><MobileMonitorPage /></MemoryRouter></Provider>);
  try {
    fireEvent.click(view.getByRole('navigation', { name: /Mobile Navigation|移动端导航/ }).querySelectorAll('button')[1]);
    await waitFor(() => assert.equal(testStore.getState().orders.status, 'succeeded'));
    await waitFor(() => assert(testStore.getState().account.summary));
    await act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); });
    const count = urls.length;
    for (let i = 0; i < 20; i++) {
      await act(async () => {
        testStore.dispatch(setToken(`same-user-renewal-${i}`));
        window.dispatchEvent(new Event('focus'));
        document.dispatchEvent(new Event('visibilitychange'));
      });
    }
    assert.equal(urls.length, count, `Idle lifecycle events must not restart REST loading: ${urls.slice(count).join(', ')}`);
    assert.equal(testStore.getState().account.positions.length, 0);
    assert.equal(urls.filter(url => url === '/orders').length, 1);
  } finally { cleanup(); globalThis.fetch = originalFetch; globalThis.WebSocket = originalSocket; }
});

it('queries mobile scopes before pagination, renders the whole page and separates status from cancel actions', async () => {
  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;
  // No network: keep realtime subscriptions inert while exercising real thunks.
  globalThis.WebSocket = class {
    static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
    readyState = 0;
    addEventListener() {} removeEventListener() {} close() {} send() {}
  } as unknown as typeof WebSocket;
  const urls: URL[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost');
    urls.push(url);
    const scope = url.searchParams.get('scope');
    const page = Number(url.searchParams.get('page') ?? 1);
    const pageSize = Number(url.searchParams.get('page_size') ?? 10);
    const payload = url.pathname === '/orders'
      ? { items: Array.from({ length: pageSize }, (_, i) => ({ id: (scope === 'all' ? 1000 : scope === 'pnl' ? 2000 : 0) + (page - 1) * pageSize + i + 1,
        symbol: 'MNQ', side: 'BUY', quantity: 1, filled_quantity: scope === 'all' || i === 0 ? 0 : 1,
        created_at: '2026-11-04T00:25:10',
        status: scope === 'all' ? 'Cancelled' : i === 0 ? 'Submitted' : 'Filled',
        pnl: scope === 'pnl' ? 10 : null, pnl_source: 'canonical_ledger', pnl_quality: 'AVAILABLE' })),
        total: 81, page, page_size: pageSize, has_next: page * pageSize < 81 }
      : {};
    return new Response(JSON.stringify(payload), { status: 200 });
  }) as typeof fetch;
  const initial = store.getState();
  const base = { ...initial, auth: { ...initial.auth, token: 'mobile-test' } };
  const testStore = configureStore({ reducer: (state: RootState = base, action) => ({
    ...state, orders: ordersReducer(state.orders, action)
  }) });
  const view = render(<Provider store={testStore}><MemoryRouter><MobileMonitorPage /></MemoryRouter></Provider>);
  try {
    fireEvent.click(view.getByRole('navigation', { name: /Mobile Navigation|移动端导航/ }).querySelectorAll('button')[1]);
    const panel = within(view.getByRole('region', { name: /Orders|订单/ }));
    await waitFor(() => assert.equal(testStore.getState().orders.items.length, 10));
    const requests = () => urls.filter(url => url.pathname === '/orders');
    const latestRequest = () => requests()[requests().length - 1];
    assert.equal(requests()[0].searchParams.get('scope'), 'active');
    assert.equal(panel.getAllByText('MNQ').length, 10, 'renders the full requested ten-row page');
    assert(panel.getByText('#10', {exact:true}));
    assert(within(panel.getByText('#1', {exact:true}).closest('tr')!).getByText(/Working|挂单/));
    const expectedTime = new Intl.DateTimeFormat(navigator.language, {
      month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
    }).format(new Date('2026-11-04T00:25:10Z'));
    assert(panel.getAllByText(text => text.includes(expectedTime)).length >= 10, 'API UTC time is rendered in the browser timezone');
    assert.equal(panel.getAllByRole('button', { name: /Cancel order|撤销订单/ }).length, 1);
    fireEvent.click(panel.getByRole('button', { name: /Next|下一页/ }));
    await waitFor(() => assert.equal(testStore.getState().orders.page, 2));
    assert.equal(latestRequest()?.searchParams.get('page'), '2');
    fireEvent.click(panel.getByRole('button', { name: 'PnL' }));
    await waitFor(() => assert.equal(latestRequest()?.searchParams.get('scope'), 'pnl'));
    assert.equal(latestRequest()?.searchParams.get('page'), '1');
    fireEvent.click(panel.getByRole('button', { name: /^(All|全部)$/ }));
    await waitFor(() => assert.equal(panel.getAllByRole('row').filter(row => /Cancelled|已取消/.test(row.textContent ?? '')).length, 10));
    assert.equal(latestRequest()?.searchParams.get('scope'), 'all');
    assert.equal(panel.queryAllByRole('button', { name: /Cancel order|撤销订单/ }).length, 0);
  } finally {
    cleanup(); globalThis.fetch = originalFetch; globalThis.WebSocket = originalWebSocket;
  }
});

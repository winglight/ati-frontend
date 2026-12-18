import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../i18n/index.js';
import { store } from '../store/index.js';
import ExitEnginePage from './ExitEnginePage.js';

const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};
const originalFetch = globalThis.fetch;
const originalSocket = globalThis.WebSocket;
class FixtureSocket extends EventTarget {
  static OPEN = 1;
  static CONNECTING = 0;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = 0;
  send() {}
  close() { this.readyState = 3; }
}
Object.defineProperty(globalThis, 'WebSocket', { configurable: true, writable: true, value: FixtureSocket });
const requests: Array<{ url: string; method: string }> = [];
const fixture = {
  items: [{ symbol: 'MNQ', settings: { rule_id: 'raw-rule-1', template_id: 'raw-template-1', enabled: true, exit_mode: 'fixed_rr', stop_loss_mode: 'offset', take_profit_mode: 'rr' },
    runtime: { position_qty: 1, market_price: 100, avg_cost: 98, atr_value: 2, stop_loss_price: 95, take_profit_price: 110 }, stats: {} }],
  metrics: { strategy_signals: 1, exit_updates: 2, triggered_orders: 3, intercepted_orders: 0, blocked_orders: 0 },
  signal_sources: { MNQ: { strategies: ['Custom Alpha Strategy'], action: 'SELL' } },
  spec: { spec_version: 'risk-spec/v0', asset_rules: 1, global_rules: 0, exit_templates: 1, guardrails_loaded: true }, timestamp: null
};
globalThis.fetch = async (input, options) => {
  const url = String(input);
  const method = options?.method ?? 'GET';
  requests.push({ url, method });
  assert(method === 'GET', 'Viewing Exit Engine must never mutate orders, templates, or settings');
  let body: unknown;
  if (url.includes('/page-overview')) body = fixture;
  else if (url.includes('/templates')) body = { items: [
    { id: 'raw-template-1', name: 'Custom Exit Template', settings: { exit_mode: 'fixed_rr', stop_loss_mode: 'offset', take_profit_mode: 'rr' } },
    { id: 'builtin:atr', name: 'ATR Stop and Target', enabled: true, settings: { exit_mode: 'atr', stop_loss_mode: 'atr', take_profit_mode: 'atr' } }
  ] };
  else if (url.includes('/logs')) body = { items: [{ timestamp: '2026-10-01T12:00:00Z', symbol: 'MNQ', event: 'raw_exit_triggered: raw-rule-1' }], total: 1, page: 1, page_size: 10, has_next: false };
  else if (url.includes('/orders')) body = { items: [{ timestamp: '2026-10-01T12:00:00Z', symbol: 'MNQ', action: 'SELL', quantity: 1, pnl: 12, commission: 1, order_id: 'raw-order-1', status: 'Filled', strategy: 'Custom Alpha Strategy', reason: 'raw_reason_unchanged', details: { machine_id: 'machine-raw-42' } }], total: 1, page: 1, page_size: 10, has_next: false };
  else throw new Error(`Unexpected fixture request: ${url}`);
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
const initial = store.getState();
const fixtureState = { ...initial, auth: { ...initial.auth, token: 'fixture-token' } };
const fixtureStore = configureStore({ reducer: () => fixtureState });
try {
  await i18n.changeLanguage('en');
  const view = render(<Provider store={fixtureStore}><MemoryRouter><ExitEnginePage /></MemoryRouter></Provider>);
  await waitFor(() => assert(view.container.textContent?.includes('Custom Exit Template'), 'Fixture data should load'));
  assert(view.getAllByText('Fixed RR').length > 0, 'English mode labels should render');
  assert(!requests.some(request => /\/(logs|orders)(\?|$)/.test(request.url)), 'Hidden log and order views must not be read');
  fireEvent.click(view.getByRole('tab', {name:'Logs & orders'}));
  await waitFor(() => assert(view.queryByRole('button', {name:'raw-order-1'}), 'Visible order page should load'));
  const loadedRequests = requests.length;
  fireEvent.click(view.getByRole('button', { name: 'raw-order-1' }));
  assert(view.getByText('Order Details'), 'Read-only order details should open');
  assert(view.container.textContent?.includes('machine-raw-42'), 'Original machine IDs should be visible');
  await act(async () => { await i18n.changeLanguage('zh'); });
  assert(!view.container.textContent?.includes('Fixed RR'), 'Hidden mode panels must not leave stale English labels');
  assert(view.container.textContent?.includes('已成交') && view.container.textContent?.includes('卖出'), 'Closing-order status and action should translate');
  assert(view.container.textContent?.includes('Custom Alpha Strategy') && view.container.textContent?.includes('raw_reason_unchanged') && view.container.textContent?.includes('raw_exit_triggered: raw-rule-1'), 'Custom names, raw reasons, and log events must be preserved');
  assert(requests.length === loadedRequests, 'Changing language and opening details must not refetch or write runtime state');
  fireEvent.click(view.getByRole('button', { name: '关闭' }));
  assert(!view.queryByText('订单详情'), 'Localized close must dismiss the detail modal');
  fireEvent.click(view.getByRole('button', { name: 'raw-order-1' }));
  assert(view.getByText('订单详情'), 'Read-only details must reopen in Chinese');
  await act(async () => { await i18n.changeLanguage('en'); });
  assert(view.getByText('Order Details'), 'Switching back must refresh the open modal');
  fireEvent.click(view.getByRole('button', { name: 'Close' }));
  fireEvent.click(view.getByRole('tab', {name:'Asset applications'}));
  assert(view.getAllByText('Fixed RR').length > 0, 'Application labels render in the selected language');
  fireEvent.click(view.getByRole('button', {name: 'New Asset Application'}));
  const application = within(view.getByRole('dialog', {name: 'Asset exit settings'}));
  assert(application.getByRole('option', {name: 'ATR Stop and Target'}), 'Built-in template should be selectable');
  assert(application.getByRole('spinbutton', {name: 'Max net position'}), 'Position cap should be editable');
  fireEvent.click(application.getByRole('button', {name: 'Close'}));
  fireEvent.click(view.getByRole('tab', {name:'Runtime'}));
  assert(view.container.textContent?.includes('95.00') && view.container.textContent?.includes('110.00'), 'Language changes retain computed exit prices');
  assert(requests.length === loadedRequests, 'Returning to a cached summary must not refetch');
  assert(requests.every((request) => request.method === 'GET'), 'The entire read-only flow must preserve the GET-only boundary');
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, writable: true, value: originalSocket });
  await i18n.changeLanguage('zh');
}
console.log('Exit Engine bilingual read-only regression passed');

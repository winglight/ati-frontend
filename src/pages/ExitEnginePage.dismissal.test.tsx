import assert from 'node:assert/strict';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import i18n from '@i18n';
import { store } from '@store/index';
import ExitEnginePage from './ExitEnginePage';

await i18n.changeLanguage('en');
const initial = store.getState();
const fixtureStore = configureStore({ reducer: () => ({ ...initial, auth: { ...initial.auth, token: 'fixture-token' } }) });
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
globalThis.fetch = async (input, options) => {
  assert.equal(options?.method ?? 'GET', 'GET', 'Dismissal must never save a template or change trading state');
  const url = String(input);
  const body = url.includes('/page-overview') ? {
    items: [], metrics: { strategy_signals: 0, exit_updates: 0, triggered_orders: 0, intercepted_orders: 0, blocked_orders: 0 },
    signal_sources: {}, spec: { spec_version: 'risk-spec/v0', asset_rules: 0, global_rules: 0, exit_templates: 0, guardrails_loaded: true }, timestamp: null
  } : { items: [], total: 0, page: 1, page_size: 10, has_next: false };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
try {
  const view = render(<Provider store={fixtureStore}><MemoryRouter><ExitEnginePage /></MemoryRouter></Provider>);
  fireEvent.click(await view.findByRole('tab', {name:'Exit templates'}));
  const trigger = await view.findByRole('button', { name: 'Create Template' });
  trigger.focus(); fireEvent.click(trigger);
  const dialog = view.getByRole('dialog', { name: 'Exit template' });
  await waitFor(() => assert(dialog.contains(document.activeElement)));
  fireEvent.click(dialog);
  assert(view.queryByRole('dialog', { name: 'Exit template' }));
  fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(view.queryByRole('dialog', { name: 'Exit template' }), null);
  assert.equal(document.activeElement, trigger);
  fireEvent.click(trigger);
  fireEvent.click(view.getByRole('dialog', { name: 'Exit template' }).parentElement!);
  assert.equal(view.queryByRole('dialog', { name: 'Exit template' }), null);
} finally {
  cleanup(); globalThis.fetch = originalFetch;
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, writable: true, value: originalSocket });
}
console.log('Exit Engine modal dismissal preserves read-only boundary');

import assert from 'node:assert/strict';
import { StrictMode } from 'react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@i18n';
import LogsModal from './LogsModal';
import logsReducer, { setModule } from '@store/slices/logsSlice';
import { fetchLogs as fetchLogsAction } from '@store/thunks/logs';
import { fetchLogs, subscribeLogs, type LogEntry, type LogQueryResult } from '@services/logsApi';
import { matchesLogModule } from '@utils/logModules';

const originalFetch = globalThis.fetch;
const entry: LogEntry = { sequence: 1, logId: 'option-entry', timestamp: new Date().toISOString(), level: 'INFO', message: 'option fixture event', module: 'options_service', logger: 'uvicorn.error', requestId: null, context: {}, raw: null };
const payload = { entries: [{ ...entry, log_id: entry.logId }], available_modules: ['options_service', 'broker_runner', 'custom-module'], filters: {}, pagination: { page: 1, page_size: 100, total: 1 } };
const delay = () => new Promise(resolve => setTimeout(resolve, 400));
const calls: string[] = [];
globalThis.fetch = async input => {
  calls.push(String(input));
  const module = new URL(String(input), 'http://localhost').searchParams.get('module');
  return new Response(JSON.stringify({ ...payload, entries: module === 'broker_runner' ? [] : payload.entries }), { status: 200 });
};
try {
  assert.equal(matchesLogModule(entry, ['options_service']), true, 'source module must win over unrelated logger');
  assert.equal(matchesLogModule({ ...entry, logger: 'broker_runner' }, ['broker_runner']), false, 'source module must prevent false logger match');
  assert.equal(matchesLogModule({ logger: 'src.legacy.worker' }, ['legacy']), true, 'old-server fallback');
  assert.equal(matchesLogModule(entry, []), true, 'all modules');
  const result = await fetchLogs({ module: 'options_service' });
  assert.equal(result.entries[0].module, 'options_service');
  assert.equal(result.entries[0].logger, 'uvicorn.error');
  assert.ok(calls[0].includes('module=options_service'));
  globalThis.fetch = async () => new Response(`data: ${JSON.stringify(payload)}\n\n`, { status: 200 });
  let streamed: LogEntry[] = [];
  await assert.rejects(subscribeLogs({ module: 'options_service' }, 'test-token', new AbortController().signal, data => { streamed = data.entries; }), /disconnected/);
  assert.equal(streamed[0].module, 'options_service');
  globalThis.fetch = async input => {
  calls.push(String(input));
  const module = new URL(String(input), 'http://localhost').searchParams.get('module');
  return new Response(JSON.stringify({ ...payload, entries: module === 'broker_runner' ? [] : payload.entries }), { status: 200 });
};

  await i18n.changeLanguage('en');
  const initial = logsReducer(undefined, { type: 'init' });
  const store = configureStore({ reducer: { logs: logsReducer, auth: (state = { token: 'test-token' }) => state }, preloadedState: { logs: { ...initial, status: 'succeeded' as const, entries: [entry], availableModules: result.availableModules, filters: { ...initial.filters, module: 'options_service' } } } });
  const ui = (open = true) => <StrictMode><Provider store={store}><LogsModal open={open} onClose={() => {}} /></Provider></StrictMode>;
  const view = render(ui());
  assert.ok(screen.getByText('option fixture event'));
  const select = document.querySelector('#logModule') as HTMLSelectElement;
  assert.equal(select.value, 'options_service');
  assert.ok(screen.getByRole('option', { name: 'Options service' }));
  assert.ok(screen.getByRole('option', { name: 'custom-module' }));
  await act(async () => { await i18n.changeLanguage('zh'); });
  assert.ok(screen.getByRole('option', { name: '期权服务' }));
  assert.equal(select.value, 'options_service', 'translation must not alter API token');
  for (const module of ['broker_runner', 'options_service', 'options_service']) {
    await act(async () => { fireEvent.change(select, { target: { value: module } }); await delay(); });
    assert.ok(calls[calls.length - 1].includes(`module=${module}`));
    assert.equal(Boolean(screen.queryByText('option fixture event')), module === 'options_service');
  }
  view.rerender(ui(false));
  assert.equal(screen.queryByText('option fixture event'), null);
  view.rerender(ui());
  assert.equal((document.querySelector('#logModule') as HTMLSelectElement).value, 'options_service');
  assert.ok(screen.getByText('option fixture event'));

  // An older request must not replace a newer module selection or its entries.
  await act(async () => {
    store.dispatch(fetchLogsAction.pending('old', { module: 'broker_runner' }));
    store.dispatch(setModule('options_service'));
    store.dispatch(fetchLogsAction.pending('new', { module: 'options_service' }));
    store.dispatch(fetchLogsAction.fulfilled(result, 'new', { module: 'options_service' }));
    store.dispatch(fetchLogsAction.fulfilled({ ...result, entries: [] } as LogQueryResult, 'old', { module: 'broker_runner' }));
  });
  assert.equal(store.getState().logs.filters.module, 'options_service');
  assert.ok(screen.getByText('option fixture event'));
  // A late frame from a dismissed modal must not populate the shared store.
  cleanup();
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  globalThis.fetch = async () => new Response(new ReadableStream<Uint8Array>({ start(controller) { streams.push(controller); } }), { status: 200 });
  const liveStore = configureStore({ reducer: { logs: logsReducer, auth: (state = { token: 'test-token' }) => state }, preloadedState: { logs: { ...initial, status: 'succeeded' as const, autoTail: true, entries: [entry], filters: { ...initial.filters, module: 'options_service' } } } });
  const live = (open = true) => <StrictMode><Provider store={liveStore}><LogsModal open={open} onClose={() => {}} /></Provider></StrictMode>;
  const liveView = render(live());
  assert.equal(streams.length, 0, 'a saved auto-tail preference must not open an incremental stream');
  liveView.rerender(live(false));
  await act(async () => {
    for (const stream of streams) {
      stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ entries: [{ sequence: 999, module: 'options_service', message: 'late stale frame' }] })}\n\n`));
      stream.close();
    }
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  assert.equal(liveStore.getState().logs.entries.some(item => item.sequence === 999), false);
  // Client displays the server's page in its existing order; it neither filters
  // module/request IDs nor sorts a previously downloaded larger collection.
  await act(async () => {
    liveStore.dispatch(fetchLogsAction.pending('server-page', { module: 'options_service' }));
    liveStore.dispatch(fetchLogsAction.fulfilled({ ...result, entries: [{ ...entry, module: 'server-authoritative', message: 'server page', sequence: 1 }] }, 'server-page', { module: 'options_service' }));
  });
  liveView.rerender(live());
  assert.ok(screen.getByText('server page'));
  console.log('Server-filtered log snapshots, no incremental subscription, bilingual modal and stale request checks passed');
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
}

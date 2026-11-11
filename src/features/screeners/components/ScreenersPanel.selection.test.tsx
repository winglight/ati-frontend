import assert from 'node:assert/strict';
import { act, render, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import i18n from '@i18n';
import reducer, { initialScreenersState } from '@store/slices/screenersSlice';
import ScreenersPanel from './ScreenersPanel';

class Socket extends EventTarget {
  static OPEN = 1; static CONNECTING = 0; static CLOSED = 3;
  readyState = 0;
  constructor(_url: string) { super(); queueMicrotask(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); }); }
  send() {}
  close() { this.readyState = 3; }
}
const oldSocket = globalThis.WebSocket;
const oldFetch = globalThis.fetch;
globalThis.WebSocket = Socket as unknown as typeof WebSocket;
const paths: string[] = [];
let control: { resolve: () => void; signal?: AbortSignal | null } | undefined;
const pending: Array<{ resolve: () => void; signal?: AbortSignal | null }> = [];
const dashboard = (id: string) => ({
  schemaVersion: 'screener.dashboard-snapshot.v1', screenerId: id, complete: true,
  streamId: 'test', streamStartedAt: '2026-01-01T00:00:00Z', sequence: 1,
  payload: { definition: { id, name: `Scanner ${id}` }, candidateDefinition: { id, name: `Scanner ${id}` },
    runtime: { state: 'PAUSED', summary: { candidateCount: 22 } }, recentCandidates: { items: [], total: 0 } }
});
globalThis.fetch = async (input, init) => {
  const path = new URL(String(input), 'http://localhost').pathname;
  paths.push(path);
  if (path === '/screeners/definitions') return new Response(JSON.stringify({items: ['first', 'second'].map(id => ({ id, name: `Scanner ${id}` }))}));
  if (path.endsWith('/second/runtime/resume')) {
    await new Promise<void>(resolve => { control = {resolve, signal: init?.signal}; });
    return new Response('{}');
  }
  if (path.endsWith('/first/runtime/dashboard')) {
    await new Promise<void>(resolve => pending.push({resolve, signal: init?.signal}));
    return new Response(JSON.stringify(dashboard('first')));
  }
  if (path.endsWith('/second/runtime/dashboard')) return new Response(JSON.stringify(dashboard('second')));
  throw Error(`Unexpected request: ${path}`);
};
const initial = { auth: { token: 'fixture', user: {username:'alice', roles:['user']} }, screeners: initialScreenersState };
const store = configureStore({ reducer: (state = initial, action) => ({ ...state, screeners: reducer(state.screeners, action) }) });
try {
  await i18n.changeLanguage('en');
  const view = render(<Provider store={store}><ScreenersPanel workspace /></Provider>);
  const first = await view.findByRole('button', {name: 'Scanner first —'});
  await waitFor(() => assert.equal(pending.length, 1));
  assert(!paths.includes('/screeners/summary'));
  assert(!paths.some(path => path.endsWith('/second/runtime/dashboard')));
  assert.equal(view.queryByText('STOPPED'), null);
  fireEvent.click(view.getByRole('button', {name:'Scanner second —'}));
  await view.findByText('22', {exact:true});
  assert.equal(pending[0].signal?.aborted, true, 'selection cancels old HTTP');
  await act(async () => pending[0].resolve());
  assert.equal(store.getState().screeners.itemsById.first.runtime, null, 'late canceled response cannot populate stale data');
  fireEvent.click(view.getByRole('button', {name:'Resume'}));
  await waitFor(() => assert.ok(control));
  fireEvent.click(first);
  await waitFor(() => assert.equal(pending.length, 2));
  assert.equal(control?.signal?.aborted, true, 'selection aborts the previous control request');
  fireEvent.click(view.getByRole('button', {name:'Scanner second PAUSED'}));
  assert.equal((view.getByRole('button', {name:'Resume'}) as HTMLButtonElement).disabled, true, 'cached controls stay disabled until the authoritative refresh completes');
  await waitFor(() => assert.equal((view.getByRole('button', {name:'Resume'}) as HTMLButtonElement).disabled, false, 'returning to a canceled control does not leave a stuck busy button'));
  await act(async () => control?.resolve());
  fireEvent.click(first);
  await waitFor(() => assert.equal(pending.length, 3));
  cleanup();
  assert.equal(pending[2].signal?.aborted, true, 'leaving page cancels selected read');
  await act(async () => { pending[1].resolve(); pending[2].resolve(); });
  assert.equal(paths.filter(path => path.includes('/runtime/candidates')).length, 0);
} finally { cleanup(); globalThis.fetch = oldFetch; globalThis.WebSocket = oldSocket; }
console.log('BUG646 real panel/store: progressive selector, selected-only reads, switch and unmount cancellation passed');

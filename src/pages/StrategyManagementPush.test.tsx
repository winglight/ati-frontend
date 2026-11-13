import {act, cleanup, fireEvent, render, waitFor} from '@testing-library/react';
import {configureStore} from '@reduxjs/toolkit';
import {Provider} from 'react-redux';
import {MemoryRouter} from 'react-router-dom';
import {setLanguage} from '../i18n/index.js';
import StrategyManagementPage from '../features/workbench/StrategiesPage.js';
const assert = (condition: unknown, message: string) => {if (!condition) throw new Error(message);};
class Socket extends EventTarget {
  static OPEN = 1; static CONNECTING = 0; static instances: Socket[] = [];
  readyState = 1;
  constructor() {super(); Socket.instances.push(this);}
  send() {} close() {this.readyState = 3;}
  message(event: string, payload: unknown) {const e = new Event('message'); Object.defineProperty(e, 'data', {value: JSON.stringify({type: 'event', event, payload})}); this.dispatchEvent(e);}
}
const originalSocket = globalThis.WebSocket, originalFetch = globalThis.fetch;
globalThis.WebSocket = Socket as unknown as typeof WebSocket;
let reads = 0;
const definition = (id: number) => ({id, packageKey: `test-${id}`, name: `Saved strategy ${id}`,
  schemaVersion: 'v1', packageType: 'STRATEGY_PACKAGE', lifecycleStatus: 'published', sourceType: 'local_user'});
let packages = [definition(1)];
globalThis.fetch = async input => {
  const path = String(input);
  if (path.endsWith('/specs/packages')) {reads++; return new Response(JSON.stringify({items: packages}));}
  if (path.endsWith('/specs/deployments')) return new Response(JSON.stringify({items: []}));
  if (/\/specs\/packages\/\d+$/.test(path)) return new Response(JSON.stringify({package: packages[0], agentStrategy: false}));
  return new Response(JSON.stringify({enabled: false}));
};
const store = configureStore({reducer: () => ({auth: {token: 'test-catalog', user: {roles: ['admin']}}, system: {info: {}}})});
try {
  await setLanguage('en');
  const view = render(<Provider store={store}><MemoryRouter><StrategyManagementPage/></MemoryRouter></Provider>);
  await waitFor(() => assert(view.queryByText('Saved strategy 1'), 'entry reads the catalog'));
  assert(reads === 1, 'one first-screen catalog read');
  const copilot = view.getByRole('button', {name:'Copilot'}); copilot.focus(); fireEvent.click(copilot);
  assert(view.getByRole('complementary', {name:'Copilot'}), 'Strategy Copilot opens as a page column');
  assert(!view.queryByRole('dialog'), 'Opening Copilot does not create a modal');
  assert(view.getByRole('link', {name:'EE'}) && view.getByRole('link', {name:'Reports'}), 'Existing page entries remain available');
  fireEvent.keyDown(window, {key:'Escape'});
  assert(!view.queryByRole('complementary', {name:'Copilot'}), 'Escape closes the dock');
  assert(document.activeElement === copilot, 'Close restores the strategy page trigger');
  packages = [...packages, definition(2)];
  await act(async () => {for (let i = 0; i < 100; i++) Socket.instances[0].message('strategy_spec.catalog', {packageKey: 'test-2'});});
  await waitFor(() => assert(view.queryByText('Saved strategy 2'), 'native adoption pushes the new definition into the unified page'));
  assert(reads <= 3, 'a push burst coalesces into one in-flight read and one follow-up');
  const before = reads;
  await act(async () => Socket.instances[0].message('strategy_spec.runtime', {deployment: {
    deploymentId: 7, packageId: 2, versionId: 3, status: 'stopped', packageName: 'Saved strategy 2'
  }}));
  assert(view.getByRole('tab', {name: /Running instances 1/}), 'runtime push updates instance counts without catalog polling');
  assert(reads === before, 'runtime snapshots do not refetch the catalog');
} finally {cleanup(); globalThis.fetch = originalFetch; globalThis.WebSocket = originalSocket;}

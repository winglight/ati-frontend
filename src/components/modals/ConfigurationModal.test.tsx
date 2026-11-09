import assert from 'node:assert/strict';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { store as appStore } from '@store/index';
import toastReducer from '@store/slices/toastSlice';
import { mapSystemInfo } from '@services/systemApi';
import ConfigurationModal from './ConfigurationModal';
import i18n from '@i18n';

await i18n.changeLanguage('en');
const settings = {
  defaults: { entryOrderType: 'MKT', exitOrderType: 'MKT', timeInForce: 'BROKER_DEFAULT', limitOffsetTicks: 0, quoteMaxAgeSeconds: 5, marketFallback: false },
  quoteAgeCeilingSeconds: 30, allowMarketFallback: false, requestTimeoutSeconds: 10
};
const originalFetch = globalThis.fetch;
const originalConfirm = globalThis.confirm;
const requests: string[] = [];
let savedSettings = settings;
let gatewayStarted = false;
const base = appStore.getState();
const initial = {
  ...base,
  auth: { ...base.auth, token: 'test', user: { ...base.auth.user, roles: ['admin'] } },
  system: { ...base.system, infoStatus: 'succeeded', servicesStatus: 'succeeded', info: mapSystemInfo({ broker_adapter: { kind: 'ib' } }) },
  brokerRuntime: { ...base.brokerRuntime, loadStatus: 'succeeded' }
};
const store = configureStore({ reducer: (state = initial, action) => ({ ...state, toast: toastReducer(state.toast, action) }) });
const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

try {
  globalThis.fetch = async (url, options) => {
    const path = String(url);
    requests.push(path);
    if (path.endsWith('/runtime/execution-settings')) {
      if (options?.method === 'PUT') savedSettings = JSON.parse(String(options.body)).settings;
      return reply({ revision: 3, settings: savedSettings, defaults: settings, defaultsVersion: 'execution.v1' });
    }
    if (path.endsWith('/system/runtime/status')) return reply({ app: { running: true }, ib_gateway: { running: gatewayStarted } });
    if (path.endsWith('/system/runtime/ib-gateway/start')) {
      gatewayStarted = true;
      return reply({ succeeded: true, action: 'start', status_code: 304, detail: '执行成功' });
    }
    throw new Error(`Unexpected request: ${path}`);
  };
  const view = render(<Provider store={store}><ConfigurationModal open onClose={() => {}} /></Provider>);
  await waitFor(() => assert.equal((view.getByText('Edit') as HTMLButtonElement).disabled, false));
  assert.equal(view.queryByLabelText('Entry order'), null, 'configuration displays a summary, without form fields');
  assert.equal(view.queryByText('Global execution · DOM/Candle entry checks'), null);
  fireEvent.click(view.getByText('Edit'));
  const editor = view.getByRole('dialog', { name: 'Edit global execution settings' });
  await waitFor(() => assert(within(editor).getByLabelText('Entry order')));
  fireEvent.change(within(editor).getByLabelText('Entry order'), { target: { value: 'LMT' } });
  globalThis.confirm = () => false;
  fireEvent.keyDown(window, { key: 'Escape' });
  assert(view.getByRole('dialog', { name: 'Edit global execution settings' }), 'unsaved changes remain after cancelling discard');
  fireEvent.submit(editor.querySelector('form')!);
  await waitFor(() => assert.equal(savedSettings.defaults.entryOrderType, 'LMT'));
  await waitFor(() => assert.equal(document.querySelector('dd')?.textContent, 'LMT'));
  fireEvent.keyDown(window, { key: 'Escape' });
  assert.equal(view.queryByRole('dialog', { name: 'Edit global execution settings' }), null);
  assert.equal(view.getAllByRole('dialog').length, 1, 'Escape closes only the editor');
  assert(!requests.some(path => path.endsWith('/system/runtime/status')), 'execution tab does not fetch hidden runtime status');
  fireEvent.click(view.getByRole('tab', {name: 'System runtime'}));
  await waitFor(() => assert.equal((view.getByText('Start IB Gateway') as HTMLButtonElement).disabled, false));
  fireEvent.click(view.getByText('Start IB Gateway'));
  await waitFor(() => assert.equal(store.getState().toast.items.length, 1));
  const toast = store.getState().toast.items[0];
  assert.equal(toast.variant, 'success');
  assert.equal(toast.statusCode, undefined);
  assert.match(toast.message, /already in the requested state/);
  await waitFor(() => assert(view.getByText('Stop IB Gateway')));
  assert(requests.every(path => !path.includes('guardrails')));
  cleanup();

  const readOnlyStore = configureStore({ reducer: () => ({ ...initial, auth: { ...initial.auth, user: { ...initial.auth.user, roles: [] } } }) });
  const readOnly = render(<Provider store={readOnlyStore}><ConfigurationModal open onClose={() => {}} /></Provider>);
  await waitFor(() => assert(readOnly.getByText('LMT')));
  assert.equal(readOnly.queryByText('Edit'), null);
  assert.equal(readOnly.queryByLabelText('Entry order'), null);

} finally {
  globalThis.fetch = originalFetch;
  globalThis.confirm = originalConfirm;
  cleanup();
}

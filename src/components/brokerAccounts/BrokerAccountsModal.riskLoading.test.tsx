import assert from 'node:assert/strict';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import BrokerAccountsModal from './BrokerAccountsModal';
import i18n from '@i18n';

await i18n.changeLanguage('en');
const originalFetch = globalThis.fetch;
const originalConfirm = globalThis.confirm;
const policy = { max_drawdown_ratio: .05, max_loss_streak_trades: 3, consecutive_loss_days_threshold: 2, halt_duration_days: 1, single_trade_max_loss: null, daily_max_loss: null, weekend_force_close: false };
const profile = { profile_id: 'account-profile', adapter_type: 'test_adapter', display_name: 'Test account', active: true, configured: true, management_mode: 'api_multi_account', broker_account: { id: 'account-A', masked: '*A' } };
const store = configureStore({ reducer: () => ({ auth: { token: 'fixture', user: { roles: ['admin'] } }, system: { info: { demoMode: false } } }) });
let riskReads = 0;
let writes = 0;
let resolveRisk: ((response: Response) => void) | undefined;
const response = () => new Response(JSON.stringify({ settings: policy, defaults: policy }));
try {
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method && init.method !== 'GET') writes++;
    if (url.includes('/risk/global-settings')) {
      riskReads++;
      return riskReads === 1 ? new Promise<Response>(resolve => { resolveRisk = resolve; }) : response();
    }
    return new Response(JSON.stringify(url.includes('broker-adapter-types') ? [] : url.includes('equity') ? { items: [] } : { profiles: [profile] }));
  };
  const ui = render(<Provider store={store}><BrokerAccountsModal open onClose={() => {}} /></Provider>);
  await ui.findByRole('heading', { name: 'Test account' });
  await waitFor(() => assert.equal(riskReads, 1, 'selected risk policy starts loading before clicking Risk'));
  assert.equal(ui.getByRole('button', { name: 'Basic settings' }).getAttribute('aria-pressed'), 'true');
  assert.equal(ui.queryByRole('spinbutton', { name: 'Maximum intraday equity drawdown (%)' }), null);
  fireEvent.click(ui.getByRole('button', { name: 'Risk settings' }));
  assert.equal(riskReads, 1, 'clicking Risk must reuse the in-flight load');
  await act(async () => { resolveRisk?.(response()); });
  assert.equal((ui.getByRole('spinbutton', { name: 'Maximum intraday equity drawdown (%)' }) as HTMLInputElement).value, '5');
  fireEvent.click(ui.getByRole('button', { name: 'Basic settings' }));
  fireEvent.click(ui.getByRole('button', { name: 'Risk settings' }));
  assert.equal(riskReads, 1, 'clean tab switches retain loaded account policy');
  const drawdown = ui.getByRole('spinbutton', { name: 'Maximum intraday equity drawdown (%)' });
  fireEvent.change(drawdown, { target: { value: '7' } });
  globalThis.confirm = () => false;
  fireEvent.click(ui.getByRole('button', { name: 'Basic settings' }));
  assert.equal(ui.getByRole('button', { name: 'Risk settings' }).getAttribute('aria-pressed'), 'true');
  globalThis.confirm = () => true;
  fireEvent.click(ui.getByRole('button', { name: 'Basic settings' }));
  await waitFor(() => assert.equal(riskReads, 2, 'discard invalidates the unsaved draft'));
  fireEvent.click(ui.getByRole('button', { name: 'Risk settings' }));
  await waitFor(() => assert.equal((ui.getByRole('spinbutton', { name: 'Maximum intraday equity drawdown (%)' }) as HTMLInputElement).value, '5'));
  assert.equal(writes, 0, 'prefetch and tab switches never save or reset account risk');
  ui.rerender(<Provider store={store}><BrokerAccountsModal open={false} onClose={() => {}} /></Provider>);
  ui.rerender(<Provider store={store}><BrokerAccountsModal open onClose={() => {}} /></Provider>);
  await waitFor(() => assert.equal(riskReads, 3, 'reopening reads current policy instead of indefinitely caching it'));
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
  globalThis.confirm = originalConfirm;
}
console.log('Account risk preload, tab reuse, discard, close/reopen and read-only request regression passed');

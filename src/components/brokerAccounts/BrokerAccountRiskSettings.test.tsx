import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import BrokerAccountRiskSettings from './BrokerAccountRiskSettings';
import i18n from '@i18n';

await i18n.changeLanguage('en');
const defaults = { max_drawdown_ratio: .05, max_loss_streak_trades: 3, consecutive_loss_days_threshold: 2, halt_duration_days: 1, single_trade_max_loss: null, daily_max_loss: null, weekend_force_close: false };
const originalFetch = globalThis.fetch;
const requests: Array<{ url: string; method: string; body?: unknown }> = [];
const response = (settings = defaults) => new Response(JSON.stringify({ settings, defaults, defaultsVersion: 'account-risk.v1' }), { status: 200 });

try {
  globalThis.fetch = async (input, options) => {
    requests.push({ url: String(input), method: options?.method ?? 'GET', body: options?.body ? JSON.parse(String(options.body)) : undefined });
    return response();
  };
  let dirty = false;
  const view = render(<BrokerAccountRiskSettings accountId="viewed-B" token="test" readOnly={false} onDirtyChange={value => { dirty = value; }} />);
  await waitFor(() => assert(view.getByLabelText('Maximum intraday equity drawdown (%)')));
  const drawdown = view.getByLabelText('Maximum intraday equity drawdown (%)') as HTMLInputElement;
  assert.equal(drawdown.value, '5');
  fireEvent.change(drawdown, { target: { value: '7' } });
  assert(dirty);
  fireEvent.click(view.getByText('Restore defaults'));
  assert.equal(drawdown.value, '5');
  assert.equal(requests.length, 1, 'restoring defaults only changes the draft');
  fireEvent.submit(view.container.querySelector('form')!);
  await waitFor(() => assert.equal(dirty, false));
  assert(requests.every(request => request.url.includes('broker_account_id=viewed-B')));
  assert.equal(requests[1].method, 'POST');
  assert.deepEqual(requests[1].body, defaults);
  cleanup();

  let resolveA: ((value: Response) => void) | undefined;
  globalThis.fetch = async input => String(input).includes('slow-A') ? new Promise<Response>(resolve => { resolveA = resolve; }) : response({ ...defaults, max_drawdown_ratio: .08 });
  const switched = render(<BrokerAccountRiskSettings key="A" accountId="slow-A" token="test" readOnly={false} onDirtyChange={() => {}} />);
  await waitFor(() => assert(resolveA));
  switched.rerender(<BrokerAccountRiskSettings key="B" accountId="fast-B" token="test" readOnly={false} onDirtyChange={() => {}} />);
  await waitFor(() => assert.equal((switched.getByLabelText('Maximum intraday equity drawdown (%)') as HTMLInputElement).value, '8'));
  await act(async () => { resolveA?.(response()); });
  assert.equal((switched.getByLabelText('Maximum intraday equity drawdown (%)') as HTMLInputElement).value, '8', 'late response from A must not overwrite B');
  cleanup();

  globalThis.fetch = async () => new Response('Settings unavailable', { status: 503 });
  const failed = render(<BrokerAccountRiskSettings accountId="failed" token="test" readOnly={false} onDirtyChange={() => {}} />);
  await waitFor(() => assert(failed.getByRole('alert')));
  assert.equal(failed.queryByLabelText('Maximum intraday equity drawdown (%)'), null, 'failed load must not show invented defaults');
  assert.equal(failed.queryByText('Save account risk'), null);
  cleanup();
} finally {
  globalThis.fetch = originalFetch;
  cleanup();
}

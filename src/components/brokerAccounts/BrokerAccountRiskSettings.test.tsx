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
  const execution = view.getByLabelText('Stop-loss execution') as HTMLSelectElement;
  assert.equal(execution.value, 'broker_stp', 'older policies use the STP default');
  assert.equal(drawdown.value, '5');
  fireEvent.change(execution, { target: { value: 'risk_market' } });
  fireEvent.change(drawdown, { target: { value: '7' } });
  assert(dirty);
  fireEvent.click(view.getByText('Restore defaults'));
  assert.equal(drawdown.value, '5');
  assert.equal(execution.value, 'broker_stp');
  assert.equal(requests.length, 1, 'restoring defaults only changes the draft');
  fireEvent.submit(view.container.querySelector('form')!);
  await waitFor(() => assert.equal(dirty, false));
  assert(view.getByRole('dialog', { name: 'Saved' }));
  fireEvent.click(view.getByText('OK'));
  assert.equal(view.queryByRole('dialog'), null);
  assert(requests.every(request => request.url.includes('broker_account_id=viewed-B')));
  assert.equal(requests[1].method, 'POST');
  assert.deepEqual(requests[1].body, { ...defaults, stop_loss_execution: 'broker_stp' });
  cleanup();

  requests.length = 0;
  globalThis.fetch = async (input, options) => {
    const body = options?.body ? JSON.parse(String(options.body)) : undefined;
    requests.push({ url: String(input), method: options?.method ?? 'GET', body });
    return response(body ?? { ...defaults, position_quantity_limits: { MNQ: 2, QQQ: 40 } });
  };
  const limits = render(<BrokerAccountRiskSettings accountId="paper-B" adapterId="ibkr_paper" environment="PAPER"
    token="test" readOnly={false} onDirtyChange={() => {}} />);
  const mnq = await limits.findByLabelText('MNQ futures position limit (contracts)') as HTMLInputElement;
  const qqq = limits.getByLabelText('QQQ ETF position limit (shares)') as HTMLInputElement;
  assert.equal(mnq.value, '2');
  assert.equal(qqq.value, '40');
  fireEvent.change(mnq, { target: { value: '1.5' } });
  fireEvent.submit(limits.container.querySelector('form')!);
  assert.equal(requests.length, 1);
  fireEvent.click(limits.getByText('OK'));
  fireEvent.change(mnq, { target: { value: '3' } });
  fireEvent.change(qqq, { target: { value: '' } });
  fireEvent.submit(limits.container.querySelector('form')!);
  await limits.findByRole('dialog', { name: 'Saved' });
  assert.deepEqual(requests[1].body, { ...defaults, stop_loss_execution: 'broker_stp', position_quantity_limits: { MNQ: 3 } });
  assert(requests[1].url.includes('broker_account_id=paper-B'));
  cleanup();

  requests.length = 0;
  const live = render(<BrokerAccountRiskSettings accountId="live-B" adapterId="ibkr_paper" environment="LIVE"
    token="test" readOnly={false} onDirtyChange={() => {}} />);
  const liveMnq = await live.findByLabelText('MNQ futures position limit (contracts)') as HTMLInputElement;
  assert.equal(liveMnq.placeholder, 'No limit');
  assert.equal(liveMnq.required, false);
  assert.equal(live.queryByText('Settings apply only to this account. Saving does not clear an existing trading halt.'), null);
  fireEvent.change(liveMnq, { target: { value: '' } });
  fireEvent.click(live.getByRole('checkbox', { name: 'Close before weekend / scheduled halt' }));
  fireEvent.submit(live.container.querySelector('form')!);
  await live.findByRole('dialog', { name: 'Saved' });
  assert.deepEqual(requests[1].body, { ...defaults, weekend_force_close: true, stop_loss_execution: 'broker_stp', position_quantity_limits: {} });
  assert(requests[1].url.includes('broker_account_id=live-B'));
  cleanup();

  requests.length = 0;
  globalThis.fetch = async (input, options) => {
    requests.push({ url: String(input), method: options?.method ?? 'GET', body: options?.body ? JSON.parse(String(options.body)) : undefined });
    return options?.method === 'POST' ? response({ ...defaults, max_drawdown_ratio: .04 }) : new Response(JSON.stringify({ detail: 'ACCOUNT_RISK_SETTINGS_REQUIRED: old adapter reference only, not effective: {"max_drawdown_ratio":0.03}' }), { status: 409 });
  };
  const missing = render(<BrokerAccountRiskSettings accountId="unconfigured" token="test" readOnly={false} onDirtyChange={() => {}} />);
  await waitFor(() => assert(missing.getByRole('status')));
  const emptyDrawdown = missing.getByLabelText('Maximum intraday equity drawdown (%)') as HTMLInputElement;
  assert.equal(emptyDrawdown.value, '', 'must not copy defaults or legacy thresholds');
  assert((missing.getByText('Restore defaults') as HTMLButtonElement).disabled);
  assert.equal(requests.length, 1, 'must not automatically migrate');
  fireEvent.submit(missing.container.querySelector('form')!);
  assert.equal(requests.length, 1, 'blank required fields must not POST');
  assert(missing.getByRole('dialog', { name: 'Save failed' }));
  fireEvent.click(missing.getByText('OK'));
  fireEvent.change(emptyDrawdown, { target: { value: '4' } });
  fireEvent.change(missing.getByLabelText('Consecutive losing trades'), { target: { value: '3.5' } });
  fireEvent.change(missing.getByLabelText('Consecutive losing days'), { target: { value: '2' } });
  fireEvent.change(missing.getByLabelText('Trading halt duration (days)'), { target: { value: '1' } });
  fireEvent.submit(missing.container.querySelector('form')!);
  assert.equal(requests.length, 1, 'integer fields reject fractions');
  fireEvent.click(missing.getByText('OK'));
  fireEvent.change(missing.getByLabelText('Consecutive losing trades'), { target: { value: '3' } });
  fireEvent.change(missing.getByLabelText('Stop-loss execution'), { target: { value: 'risk_market' } });
  fireEvent.submit(missing.container.querySelector('form')!);
  await waitFor(() => assert(missing.getByRole('dialog', { name: 'Saved' })));
  assert.deepEqual(requests[1].body, { ...defaults, max_drawdown_ratio: .04, stop_loss_execution: 'risk_market' });
  assert(requests[1].url.includes('broker_account_id=unconfigured'));
  cleanup();

  globalThis.fetch = async () => new Response(JSON.stringify({ detail: 'ACCOUNT_RISK_SETTINGS_REQUIRED: missing' }), { status: 409 });
  const readonlyMissing = render(<BrokerAccountRiskSettings accountId="read-only" token="test" readOnly={true} onDirtyChange={() => {}} />);
  await waitFor(() => assert(readonlyMissing.getByRole('status')));
  assert((readonlyMissing.getByLabelText('Maximum intraday equity drawdown (%)') as HTMLInputElement).disabled);
  assert.equal(readonlyMissing.queryByText('Save account risk'), null);
  cleanup();

  globalThis.fetch = async () => new Response(JSON.stringify({ detail: 'Different conflict' }), { status: 409 });
  const otherConflict = render(<BrokerAccountRiskSettings accountId="conflict" token="test" readOnly={false} onDirtyChange={() => {}} />);
  await waitFor(() => assert(otherConflict.getByRole('alert')));
  assert.equal(otherConflict.queryByText('Save account risk'), null, 'other conflicts must not unlock form');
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

  // BUG-708: visible save feedback, retry, duplicate submits and stale completions.
  let finishSave: ((value: Response) => void) | undefined;
  let postCount = 0;
  let dirtyCalls = 0;
  globalThis.fetch = async (_input, options) => {
    if (options?.method !== 'POST') return response();
    postCount++;
    return new Promise<Response>(resolve => { finishSave = resolve; });
  };
  const feedback = render(<BrokerAccountRiskSettings accountId="feedback-A" token="test" readOnly={false} onDirtyChange={() => { dirtyCalls++; }} />);
  await waitFor(() => assert(feedback.getByText('Save account risk')));
  const form = feedback.container.querySelector('form')!;
  act(() => { fireEvent.submit(form); fireEvent.submit(form); });
  assert.equal(postCount, 1, 'duplicate events must not write twice');
  assert((feedback.getByText('Saving…') as HTMLButtonElement).disabled);
  await act(async () => { finishSave?.(new Response(JSON.stringify({ detail: 'Save unavailable' }), { status: 503 })); });
  assert(feedback.getByRole('dialog', { name: 'Save failed' }));
  assert.equal(dirtyCalls, 0, 'failed writes must not clear dirty state');
  fireEvent.click(feedback.getByText('OK'));
  fireEvent.submit(form);
  assert.equal(postCount, 2, 'failure permits retry');
  const staleSave = finishSave;
  feedback.rerender(<BrokerAccountRiskSettings accountId="feedback-B" token="test" readOnly={false} onDirtyChange={() => { dirtyCalls++; }} />);
  await waitFor(() => assert(feedback.getByText('Save account risk')));
  await act(async () => { staleSave?.(response({ ...defaults, max_drawdown_ratio: .09 })); });
  assert.equal(feedback.queryByRole('dialog'), null, 'old account must not show success in new account');
  assert.equal((feedback.getByLabelText('Maximum intraday equity drawdown (%)') as HTMLInputElement).value, '5');
  assert.equal(dirtyCalls, 0);
  fireEvent.submit(feedback.container.querySelector('form')!);
  const closedSave = finishSave;
  cleanup();
  await act(async () => { closedSave?.(response()); });
  assert.equal(document.querySelector('[role="dialog"]'), null, 'closed form must not reopen feedback');
  assert.equal(dirtyCalls, 0);

  await i18n.changeLanguage('zh');
  globalThis.fetch = async () => response();
  const chinese = render(<BrokerAccountRiskSettings accountId="localized" token="test" readOnly={false} onDirtyChange={() => {}} />);
  await waitFor(() => assert(chinese.getByText('保存账户风控')));
  fireEvent.submit(chinese.container.querySelector('form')!);
  await waitFor(() => assert(chinese.getByRole('dialog', { name: '保存成功' })));
  fireEvent.click(chinese.getByText('确定'));
  cleanup();
  await i18n.changeLanguage('en');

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


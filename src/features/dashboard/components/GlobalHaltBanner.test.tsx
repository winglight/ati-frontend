import assert from 'node:assert/strict';
import { afterEach, beforeEach, it } from 'node:test';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { setLanguage } from '@i18n';
import { browserSession } from '@services/browserSession';
import GlobalHaltBanner from './GlobalHaltBanner';

const state = (daily_halt: boolean) => ({ daily_halt, halt_until: null,
  timestamp: new Date().toISOString(), halt_scope: 'daily',
  thresholds: { max_drawdown_ratio: .03 }, metrics: { drawdown_ratio: .0333 },
  triggers: { drawdown: true } });

class HaltSocket extends EventTarget {
  static OPEN = 1;
  static CONNECTING = 0;
  static instances: HaltSocket[] = [];
  readyState = 0;
  subscriptions: string[] = [];

  constructor() {
    super();
    HaltSocket.instances.push(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.dispatchEvent(new Event('open'));
    });
  }

  send(message: string) {
    const frame = JSON.parse(message);
    if (frame.action === 'subscribe') this.subscriptions.push(...frame.topics);
  }

  close() { this.readyState = 3; }

  disconnect(code: number) {
    this.close();
    this.dispatchEvent(new window.CloseEvent('close', { code }));
  }

  push(account: string, payload: unknown, reportedAccount = account) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
      type: 'event', event: `risk.global_halt.${account}`,
      payload: { broker_account_id: reportedAccount, ...payload as object }
    }) }));
  }
}

const originalSocket = globalThis.WebSocket;
const originalFetch = globalThis.fetch;
let reads = 0;

beforeEach(async () => {
  HaltSocket.instances.length = 0;
  reads = 0;
  globalThis.WebSocket = HaltSocket as unknown as typeof WebSocket;
  globalThis.fetch = async () => {
    reads++;
    throw new Error('Unexpected browser risk request');
  };
  await setLanguage('en');
});

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
  globalThis.WebSocket = originalSocket;
  assert.equal(reads, 0);
});

const latestSocket = () => HaltSocket.instances[HaltSocket.instances.length - 1];
const subscribedSocket = (account: string) => waitFor(() => {
  const socket = latestSocket();
  assert(socket?.subscriptions.includes(`risk.global_halt.${account}`));
  return socket;
});

it('only uses pushed state on initial load, credential renewal, focus and clear', async () => {
  let token = 'first';
  const provider = () => token;
  const banner = () => <GlobalHaltBanner token={token} tokenProvider={provider}
    sessionScope="same-user-session" brokerAccountId="a" />;
  const view = render(banner());
  const socket = await subscribedSocket('a');
  act(() => { socket.push('a', state(true)); });
  assert(view.queryByRole('alert'));
  token = 'renewed';
  view.rerender(banner());
  act(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
  assert.deepEqual(socket.subscriptions, ['risk.global_halt.a']);
  act(() => { socket.push('a', state(false)); });
  assert.equal(view.queryByRole('alert'), null);
});

it('retains a known halt when the current state is temporarily unavailable', async () => {
  const view = render(<GlobalHaltBanner token="token" brokerAccountId="a" />);
  const socket = await subscribedSocket('a');
  act(() => { socket.push('a', state(true)); });
  act(() => { socket.push('a', { unavailable: true }); });
  assert(view.queryByRole('alert'));
  assert.match(view.getByRole('status').textContent ?? '', /Unable to refresh/);
  fireEvent.click(view.getByRole('button', { name: 'Retry halt status' }));
  const retried = await subscribedSocket('a');
  act(() => { retried.push('a', state(false)); });
  assert.equal(view.queryByRole('status'), null);
  assert.equal(view.queryByRole('alert'), null);
});

it('recovers from normal access expiry without warning or clearing a known halt', async (test) => {
  const recover = test.mock.method(browserSession, 'recover', async () => 'renewed');
  const view = render(<GlobalHaltBanner token="token" brokerAccountId="a" />);
  const socket = await subscribedSocket('a');
  act(() => { socket.push('a', state(true)); });

  const reconnectTimers = test.mock.method(globalThis, 'setTimeout');
  const snapshotTimers = test.mock.method(window, 'setTimeout');
  const clearSnapshotTimer = test.mock.method(window, 'clearTimeout');
  await act(async () => { socket.disconnect(4401); });
  assert.equal(recover.mock.callCount(), 1);
  assert.equal(view.queryByRole('status'), null);
  assert(view.queryByRole('alert'));

  const reconnect = reconnectTimers.mock.calls.find(({ arguments: args }) => args[1] === 5000);
  assert(reconnect?.result);
  clearTimeout(reconnect.result);
  await act(async () => { reconnect.arguments[0](); });
  const reconnected = latestSocket();
  assert.notEqual(reconnected, socket);
  assert.deepEqual(reconnected.subscriptions, ['risk.global_halt.a']);
  act(() => { reconnected.push('a', state(false)); });
  const warning = snapshotTimers.mock.calls.find(({ arguments: args }) => args[1] === 45000);
  assert(warning?.result);
  assert(clearSnapshotTimer.mock.calls.some(({ arguments: args }) => args[0] === warning.result));
  assert.equal(view.queryByRole('status'), null);
  assert.equal(view.queryByRole('alert'), null);
});

it('warns if reconnection has not restored the halt snapshot', async (test) => {
  const view = render(<GlobalHaltBanner token="token" brokerAccountId="a" />);
  const socket = await subscribedSocket('a');
  act(() => { socket.push('a', state(true)); });

  const reconnectTimers = test.mock.method(globalThis, 'setTimeout');
  const snapshotTimers = test.mock.method(window, 'setTimeout');
  act(() => { socket.disconnect(1006); });
  assert.equal(view.queryByRole('status'), null);

  const reconnect = reconnectTimers.mock.calls.find(({ arguments: args }) => args[1] === 5000);
  assert(reconnect?.result);
  clearTimeout(reconnect.result);
  await act(async () => { reconnect.arguments[0](); });
  const reconnected = latestSocket();
  assert.notEqual(reconnected, socket);
  assert.equal(view.queryByRole('status'), null);

  const warning = snapshotTimers.mock.calls.find(({ arguments: args }) => args[1] === 45000);
  assert(warning?.result && typeof warning.arguments[0] === 'function');
  window.clearTimeout(warning.result);
  act(() => { warning.arguments[0](); });
  assert.match(view.getByRole('status').textContent ?? '', /Unable to refresh/);
  assert(view.queryByRole('alert'));

  act(() => { reconnected.push('a', state(true)); });
  assert.equal(view.queryByRole('status'), null);
  assert(view.queryByRole('alert'));
});

it('discards frames addressed to previous or mismatched accounts', async () => {
  const view = render(<GlobalHaltBanner token="token" brokerAccountId="a" />);
  await subscribedSocket('a');
  view.rerender(<GlobalHaltBanner token="token" brokerAccountId="b" />);
  const socket = await subscribedSocket('b');
  act(() => {
    socket.push('a', state(true));
    socket.push('b', state(true), 'a');
  });
  assert.equal(view.queryByRole('alert'), null);
  act(() => { socket.push('b', state(true)); });
  assert(view.queryByRole('alert'));
});

it('shows the stored equity-loss trigger separately from current broker PnL', async () => {
  const view = render(<GlobalHaltBanner token="token" brokerAccountId="a" />);
  const socket = await subscribedSocket('a');
  const thresholds = { max_drawdown_ratio: .05, daily_max_loss: 180 };
  const current = { drawdown_ratio: 0, daily_pnl: 0, daily_pnl_basis: 'EQUITY_CHANGE',
    opening_equity: 96133.79, latest_equity: 96133.79 };
  act(() => { socket.push('a', { ...state(true), thresholds,
    metrics: current, triggers: { daily_max_loss: false }, trigger_snapshot: {
      captured_at: '2026-10-29T15:33:28Z', thresholds,
      metrics: { ...current, daily_pnl: -205.11, latest_equity: 95928.68,
        daily_pnl_date: '2026-10-29', daily_pnl_timezone: 'America/New_York' },
      triggers: { daily_max_loss: true }
    } }); });
  const message = view.getByRole('alert').textContent ?? '';
  for (const expected of ['Historical trigger', '-205.11', '96133.79 → 95928.68', 'account equity change', 'America/New_York']) {
    assert(message.includes(expected), expected);
  }
  assert.equal(view.container.querySelector('time')?.dateTime, '2026-10-29T15:33:28Z');
});

it('shows the retained reason without a broker PnL explanation for a weekend halt', async () => {
  const view = render(<GlobalHaltBanner token="token" brokerAccountId="a" />);
  const socket = await subscribedSocket('a');
  act(() => { socket.push('a', { ...state(true),
    halt_reason_summary: '周末强制平仓后暂停交易', triggers: {}, trigger_snapshot: {
      captured_at: '2026-10-30T19:30:00Z', halt_reason_summary: '周末强制平仓后暂停交易', metrics: {}, triggers: {}
    } }); });
  const message = view.getByRole('alert').textContent ?? '';
  assert.match(message, /Weekend trading pause/);
  assert.doesNotMatch(message, /broker PnL|calculation basis|周末/);
});

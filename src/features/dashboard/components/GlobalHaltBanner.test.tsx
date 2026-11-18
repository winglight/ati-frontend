import assert from 'node:assert/strict';
import { afterEach, beforeEach, it } from 'node:test';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { setLanguage } from '@i18n';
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

const subscribedSocket = (account: string) => waitFor(() => {
  const socket = HaltSocket.instances[HaltSocket.instances.length - 1];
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

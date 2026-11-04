import assert from 'node:assert/strict';
import { it } from 'node:test';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { setLanguage } from '@i18n';
import { clearGlobalHalt } from '@services/riskApi';
import GlobalHaltBanner from './GlobalHaltBanner';

const state = (daily_halt: boolean) => ({ daily_halt, halt_until: null,
  timestamp: new Date().toISOString(), halt_scope: 'daily',
  thresholds: { max_drawdown_ratio: .03 }, metrics: { drawdown_ratio: .0333 },
  triggers: { drawdown: true } });

it('does not query on window focus, visibility, credential renewal or halt expiry timers', async () => {
  const originalFetch = globalThis.fetch;
  const originalTimeout = window.setTimeout;
  const timers: Array<() => void> = [];
  let reads = 0;
  let token = 'first';
  const provider = () => token;
  globalThis.fetch = async () => {
    reads++;
    return new Response(JSON.stringify({ ...state(true), halt_until: new Date(Date.now() + 1000).toISOString() }));
  };
  window.setTimeout = ((callback: () => void) => { timers.push(callback); return timers.length; }) as typeof window.setTimeout;
  try {
    const banner = () => <GlobalHaltBanner token={token} tokenProvider={provider}
      sessionScope="same-user-session" brokerAccountId="a" revision="same-source" />;
    const view = render(banner());
    await waitFor(() => assert.equal(reads, 1));
    for (let i = 0; i < 20; i++) {
      token = `renewed-${i}`;
      view.rerender(banner());
      act(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
    }
    await act(async () => { for (const callback of timers) callback(); });
    assert.equal(reads, 1);
    assert.equal(timers.length, 0);
  } finally { cleanup(); globalThis.fetch = originalFetch; window.setTimeout = originalTimeout; }
});

it('uses current persisted state despite old unread alerts, and refreshes after clear and a new alert', async () => {
  const original = globalThis.fetch;
  let halted = false;
  let reads = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get('broker_account_id'), 'account-a');
    if (url.pathname.endsWith('/clear')) {
      assert.equal(init?.method, 'POST');
      halted = false;
      return new Response(JSON.stringify({ cleared: true }));
    }
    reads++;
    assert.equal(init?.cache, 'no-store');
    return new Response(JSON.stringify(state(halted)));
  };
  try {
    await setLanguage('en');
    const banner = (revision: string) => <GlobalHaltBanner token="token" brokerAccountId="account-a" revision={revision} />;
    const view = render(banner('old-unread-alert'));
    await waitFor(() => assert.equal(reads, 1));
    assert.equal(view.queryByRole('alert'), null);
    halted = true;
    view.rerender(banner('new-alert'));
    await waitFor(() => assert(view.queryByRole('alert')));
    await act(async () => { await clearGlobalHalt('token', 'account-a'); });
    await waitFor(() => assert.equal(view.queryByRole('alert'), null));
    assert.equal(reads, 3);
    // A fresh page can still contain the same unread historical notification.
    cleanup();
    const reloaded = render(banner('new-alert'));
    await waitFor(() => assert.equal(reads, 4));
    assert.equal(reloaded.queryByRole('alert'), null);
  } finally { cleanup(); globalThis.fetch = original; }
});

it('shows an active halt even without any unread alert, and keeps failed refresh distinct from clear', async () => {
  const original = globalThis.fetch;
  let fail = false;
  globalThis.fetch = async () => {
    if (fail) throw new Error('unavailable');
    return new Response(JSON.stringify(state(true)));
  };
  try {
    const view = render(<GlobalHaltBanner token="token" brokerAccountId="a" revision="" />);
    await waitFor(() => assert(view.queryByRole('alert')));
    fail = true;
    act(() => { window.dispatchEvent(new Event('risk-global-halt-changed')); });
    await waitFor(() => assert(view.queryByRole('status')?.textContent?.includes('Unable to refresh')));
  } finally { cleanup(); globalThis.fetch = original; }
});

it('discards stale responses after switching accounts', async () => {
  const original = globalThis.fetch;
  let respondA: ((value: Response) => void) | undefined;
  globalThis.fetch = async (input) => {
    const account = new URL(String(input)).searchParams.get('broker_account_id');
    if (account === 'a') return new Promise<Response>((resolve) => { respondA = resolve; });
    return new Response(JSON.stringify(state(false)));
  };
  try {
    const view = render(<GlobalHaltBanner token="token" brokerAccountId="a" revision="" />);
    await waitFor(() => assert(respondA));
    view.rerender(<GlobalHaltBanner token="token" brokerAccountId="b" revision="" />);
    await act(async () => { respondA!(new Response(JSON.stringify(state(true)))); });
    assert.equal(view.queryByRole('alert'), null);
  } finally { cleanup(); globalThis.fetch = original; }
});

it('distinguishes an earlier equity-loss trigger from the latest broker zero PnL', async () => {
  const original = globalThis.fetch;
  const thresholds = { max_drawdown_ratio: .05, daily_max_loss: 180 };
  const current = { drawdown_ratio: 0, daily_pnl: 0, daily_pnl_basis: 'EQUITY_CHANGE',
    opening_equity: 96133.79, latest_equity: 96133.79 };
  globalThis.fetch = async () => new Response(JSON.stringify({ ...state(true), thresholds,
    metrics: current, triggers: { daily_max_loss: false }, trigger_snapshot: {
      captured_at: '2026-10-29T15:33:28Z', thresholds,
      metrics: { ...current, daily_pnl: -205.11, latest_equity: 95928.68,
        daily_pnl_date: '2026-10-29', daily_pnl_timezone: 'America/New_York' },
      triggers: { daily_max_loss: true }
    } }));
  try {
    await setLanguage('en');
    const view = render(<GlobalHaltBanner token="token" brokerAccountId="a" revision="" />);
    await waitFor(() => assert(view.queryByRole('alert')));
    const text = view.getByRole('alert').textContent ?? '';
    assert.match(text, /Historical trigger/);
    assert.match(text, /-205\.11/);
    assert.match(text, /96133\.79 → 95928\.68/);
    assert.match(text, /account equity change/);
    assert.match(text, /America\/New_York/);
    assert.equal(view.container.querySelector('time')?.dateTime, '2026-10-29T15:33:28Z');
  } finally { cleanup(); globalThis.fetch = original; }
});

it('does not blame broker PnL when the stored halt has no daily loss trigger', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ...state(true),
    halt_reason_summary: '周末强制平仓后暂停交易', triggers: {}, trigger_snapshot: {
      captured_at: '2026-10-30T19:30:00Z', halt_reason_summary: '周末强制平仓后暂停交易', metrics: {}, triggers: {}
    } }));
  try {
    await setLanguage('en');
    const view = render(<GlobalHaltBanner token="token" brokerAccountId="a" revision="" />);
    await waitFor(() => assert(view.queryByRole('alert')));
    const text = view.getByRole('alert').textContent ?? '';
    assert.match(text, /Weekend trading pause/);
    assert.doesNotMatch(text, /broker PnL|calculation basis|周末/);
  } finally { cleanup(); globalThis.fetch = original; }
});

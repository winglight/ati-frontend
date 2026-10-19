import assert from 'node:assert/strict';
import { it } from 'node:test';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { setLanguage } from '@i18n';
import type { GlobalHaltDiagnosticsResponse } from '@services/riskApi';
import NotificationCenterModal from './NotificationCenterModal';

const diagnostics = (overrides: Partial<GlobalHaltDiagnosticsResponse> = {}): GlobalHaltDiagnosticsResponse => ({
  daily_halt: true, halt_active: true, halt_until: null, timestamp: '2026-10-19T12:00:00Z',
  halt_reason_summary: 'Legacy hold',
  riskIdentity: { verified: true, scopeHash: 'verified-paper-scope', legacyIdentityUnverified: true },
  thresholds: { max_drawdown_ratio: 0.05, max_loss_streak_trades: 4, consecutive_loss_days_threshold: 3,
    daily_max_loss: null, single_trade_max_loss: null },
  metrics: { drawdown_ratio: 0.06, daily_pnl: null, loss_streak_trades: 0, loss_streak_days: 0 },
  triggers: { drawdown: true, loss_streak_trades: false, daily_max_loss: null, loss_streak_days: false },
  ...overrides
});
const currentHalt = diagnostics({
  riskIdentity: { verified: true, scopeHash: 'verified-paper-scope', legacyIdentityUnverified: false },
  halt_reason_summary: 'Current account drawdown halt remains active'
});
const released = { cleared: false, legacyCleared: true, currentAccountRiskStillApplies: true };
const reviewButton = 'Review legacy hold release';
const confirmButton = 'Confirm: release only the legacy hold';
const confirmationTitle = 'Confirm legacy hold release';
type Request = { url: URL; init?: RequestInit; respond: (body: unknown, status?: number) => void };

const withHarness = async (
  run: (harness: {
    view: ReturnType<typeof render>;
    reads: Request[];
    writes: Request[];
    requests: { url: URL; method: string }[];
    changeAccount: () => void;
    show: (open: boolean) => void;
    openDetails: () => Promise<void>;
  }) => Promise<void>,
  options: { initial?: GlobalHaltDiagnosticsResponse; demoMode?: boolean; deferReads?: boolean } = {}
) => {
  const originalFetch = globalThis.fetch;
  const reads: Request[] = [];
  const writes: Request[] = [];
  const requests: { url: URL; method: string }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    requests.push({ url, method: init?.method ?? 'GET' });
    if (url.pathname === '/notifications') return new Response(JSON.stringify({ items: [], total: 0, unread: 0 }));
    assert(['GET', 'POST'].includes(init?.method ?? 'GET'));
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer fixture-token');
    assert.equal(init?.credentials, 'include');
    if (url.pathname === '/risk/global-halt/diagnostics') {
      assert.equal(init?.method ?? 'GET', 'GET');
      return new Promise<Response>((resolve) => {
        const request = { url, init, respond: (body: unknown, status = 200) => resolve(new Response(JSON.stringify(body), { status })) };
        reads.push(request);
        if (!options.deferReads) request.respond(reads.length === 1 ? options.initial ?? diagnostics() : currentHalt);
      });
    }
    assert.notEqual(url.pathname, '/risk/global-halt/clear', 'never fall back to the old broad clear endpoint');
    assert.equal(url.pathname, '/risk/global-halt/acknowledge-legacy', 'all network requests are fixture-only');
    assert.equal(init?.method, 'POST');
    return new Promise<Response>((resolve) => writes.push({ url, init,
      respond: (body: unknown, status = 200) => resolve(new Response(JSON.stringify(body), { status })) }));
  };
  const baseState = {
    auth: { token: 'fixture-token' }, system: { info: { demoMode: options.demoMode ?? false } },
    brokerRuntime: { activeProfileId: 'paper', profiles: [
      { profileId: 'paper', brokerAccountId: 'fixture-paper-account' },
      { profileId: 'live', brokerAccountId: 'fixture-live-account' }
    ] },
    notificationSettings: { status: 'idle', saving: false },
    notifications: {
      items: [{ id: 'halt', title: 'Historical halt notification', message: 'global trading halted',
        event: 'GLOBAL_TRADING_HALTED', channel: 'risk.alert', severity: 'warning', read: true,
        timestamp: '2026-10-19T11:00:00Z' }],
      unreadCount: 0, status: 'succeeded', total: 1, acknowledgingIds: [], deletingIds: [],
      filters: { unreadOnly: false, severity: 'all' }
    }
  };
  const store = configureStore({ reducer: (state = baseState, action) => action.type === 'test/account'
    ? { ...state, brokerRuntime: { ...state.brokerRuntime, activeProfileId: 'live' } } : state });
  const modal = (open: boolean) => <Provider store={store}>
    <NotificationCenterModal open={open} onClose={() => undefined} />
  </Provider>;
  try {
    await setLanguage('en');
    const view = render(modal(true));
    await run({ view, reads, writes, requests,
      changeAccount: () => { act(() => { store.dispatch({ type: 'test/account' }); }); },
      show: (open) => view.rerender(modal(open)),
      openDetails: async () => {
        const previousCount = reads.length;
        fireEvent.click(view.getByRole('button', { name: 'View Details' }));
        await waitFor(() => assert.equal(reads.length, previousCount + 1));
      }
    });
  } finally {
    cleanup();
    globalThis.fetch = originalFetch;
  }
};

it('requires explicit confirmation; Cancel, Escape and close never send a clear request', async () => {
  await withHarness(async ({ view, writes, openDetails }) => {
    await openDetails();
    await waitFor(() => assert(view.queryByRole('button', { name: reviewButton })));
    assert.equal(writes.length, 0);
    for (const dismiss of ['cancel', 'escape', 'close']) {
      fireEvent.click(view.getByRole('button', { name: reviewButton }));
      const dialog = view.getByRole('dialog', { name: confirmationTitle });
      assert(dialog.textContent?.includes('old account identity is unknown'));
      assert(dialog.textContent?.includes('current-account risk controls will remain in force'));
      assert.equal(within(dialog).queryByRole('checkbox'), null);
      assert.equal(writes.length, 0);
      if (dismiss === 'cancel') fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      if (dismiss === 'escape') fireEvent.keyDown(document, { key: 'Escape' });
      if (dismiss === 'close') fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
      await waitFor(() => assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null));
      assert.equal(writes.length, 0);
    }
  });
});

it('posts the confirmed account and scope exactly once, then retains current-account halt diagnostics', async () => {
  await withHarness(async ({ view, writes, reads, openDetails }) => {
    await openDetails();
    fireEvent.click(await view.findByRole('button', { name: reviewButton }));
    const confirm = view.getByRole('button', { name: confirmButton });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => assert.equal(writes.length, 1));
    const query = writes[0].url.searchParams;
    assert.equal(query.get('broker_account_id'), 'fixture-paper-account');
    assert.equal(query.get('acknowledge_legacy_identity_unverified'), 'true');
    assert.equal(query.get('expected_scope_hash'), 'verified-paper-scope');
    assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
    await act(async () => writes[0].respond(released));
    await waitFor(() => assert(view.queryByText('Current account drawdown halt remains active')));
    assert.equal(reads.length, 2);
    assert.equal(reads[1].url.searchParams.get('broker_account_id'), 'fixture-paper-account');
    assert(view.getByRole('status').textContent?.includes('Current-account risk controls still apply'));
    const statusRow = view.getByText('Status', { selector: 'span' }).parentElement;
    assert(statusRow?.textContent?.includes('Triggered'));
    assert.equal(view.queryByRole('button', { name: reviewButton }), null);
  });
});

for (const [label, identity] of [
  ['unknown identity', { verified: false, scopeHash: null, legacyIdentityUnverified: true }],
  ['missing scope', { verified: true, scopeHash: null, legacyIdentityUnverified: true }],
  ['current-account hold without legacy', { verified: true, scopeHash: 'scope', legacyIdentityUnverified: false }],
  ['old server without identity evidence', undefined]
] as const) {
  it(`does not offer a recovery action for ${label}`, async () => {
    await withHarness(async ({ view, writes, openDetails }) => {
      await openDetails();
      await waitFor(() => assert(view.queryByText('Legacy hold')));
      assert.equal(view.queryByRole('button', { name: reviewButton }), null);
      assert.equal(writes.length, 0);
    }, { initial: diagnostics({ riskIdentity: identity }) });
  });
}

it('does not offer risk mutation in demo mode', async () => {
  await withHarness(async ({ view, writes, openDetails }) => {
    await openDetails();
    await waitFor(() => assert(view.queryByText('Legacy hold')));
    assert.equal(view.queryByRole('button', { name: reviewButton }), null);
    assert.equal(writes.length, 0);
  }, { demoMode: true });
});

it('invalidates pending confirmation on account selection and does not carry it into a reopened modal', async () => {
  await withHarness(async ({ view, writes, openDetails, changeAccount, show }) => {
    await openDetails();
    fireEvent.click(await view.findByRole('button', { name: reviewButton }));
    changeAccount();
    assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
    assert.equal(view.queryByRole('button', { name: reviewButton }), null);
    show(false);
    show(true);
    assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
    assert.equal(writes.length, 0);
  });
});

it('ignores late diagnostics from the previous account', async () => {
  await withHarness(async ({ view, reads, writes, openDetails, changeAccount }) => {
    await openDetails();
    changeAccount();
    await openDetails();
    await act(async () => reads[1].respond(currentHalt));
    await waitFor(() => assert(view.queryByText('Current account drawdown halt remains active')));
    await act(async () => reads[0].respond(diagnostics()));
    assert(view.getByText('Current account drawdown halt remains active'));
    assert.equal(view.queryByRole('button', { name: reviewButton }), null);
    assert.equal(writes.length, 0);
  }, { deferReads: true });
});

for (const response of [
  { label: '409 identity conflict', status: 409, body: { detail: 'Account risk identity changed; refresh diagnostics' } },
  { label: 'concurrent acknowledgement requirement', status: 200,
    body: { cleared: false, requiresLegacyAcknowledgement: true } }
]) {
  it(`refreshes after ${response.label} and requires another explicit confirmation`, async () => {
    await withHarness(async ({ view, reads, writes, openDetails }) => {
      await openDetails();
      await act(async () => reads[0].respond(diagnostics()));
      fireEvent.click(await view.findByRole('button', { name: reviewButton }));
      fireEvent.click(view.getByRole('button', { name: confirmButton }));
      await waitFor(() => assert.equal(writes.length, 1));
      await act(async () => writes[0].respond(response.body, response.status));
      await waitFor(() => assert.equal(reads.length, 2));
      await act(async () => reads[1].respond(diagnostics({
        riskIdentity: { verified: true, scopeHash: 'newly-verified-scope', legacyIdentityUnverified: true }
      })));
      await waitFor(() => assert(view.queryByRole('button', { name: reviewButton })));
      assert.equal(writes.length, 1, 'no automatic retry with a new scope');
      assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
      fireEvent.click(view.getByRole('button', { name: reviewButton }));
      assert.equal(writes.length, 1);
      fireEvent.click(view.getByRole('button', { name: confirmButton }));
      await waitFor(() => assert.equal(writes.length, 2));
      assert.equal(writes[1].url.searchParams.get('expected_scope_hash'), 'newly-verified-scope');
      await act(async () => writes[1].respond(released));
      await waitFor(() => assert.equal(reads.length, 3));
      await act(async () => reads[2].respond(currentHalt));
    }, { deferReads: true });
  });
}

it('closing the parent discards the confirmation and reopening reads diagnostics again', async () => {
  await withHarness(async ({ view, reads, writes, openDetails, show }) => {
    await openDetails();
    fireEvent.click(await view.findByRole('button', { name: reviewButton }));
    show(false);
    assert.equal(view.queryByRole('dialog'), null);
    show(true);
    assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
    assert.equal(view.queryByRole('button', { name: reviewButton }), null);
    await openDetails();
    await waitFor(() => assert(view.queryByText('Current account drawdown halt remains active')));
    assert.equal(reads.length, 2);
    assert.equal(writes.length, 0);
  });
});

it('does not replace a new account view with a late acknowledgement result from the previous account', async () => {
  await withHarness(async ({ view, reads, writes, openDetails, changeAccount }) => {
    await openDetails();
    fireEvent.click(await view.findByRole('button', { name: reviewButton }));
    fireEvent.click(view.getByRole('button', { name: confirmButton }));
    await waitFor(() => assert.equal(writes.length, 1));
    changeAccount();
    await openDetails();
    await waitFor(() => assert(view.queryByText('Current account drawdown halt remains active')));
    await act(async () => writes[0].respond(released));
    assert.equal(reads.length, 2, 'a stale acknowledgement cannot refresh or overwrite the new account');
    assert.equal(reads[1].url.searchParams.get('broker_account_id'), 'fixture-live-account');
    assert(view.getByText('Current account drawdown halt remains active'));
    assert.equal(view.queryByRole('status'), null);
    assert.equal(writes.length, 1);
  });
});

it('does not offer acknowledgement when diagnostics fail', async () => {
  await withHarness(async ({ view, reads, writes, openDetails }) => {
    await openDetails();
    await act(async () => reads[0].respond({ detail: 'Diagnostics unavailable' }, 503));
    await waitFor(() => assert(view.queryByText('Diagnostics unavailable')));
    assert.equal(view.queryByRole('button', { name: reviewButton }), null);
    assert.equal(writes.length, 0);
  }, { deferReads: true });
});

it('fails safely against an old backend with one new-path POST and zero old clear requests', async () => {
  await withHarness(async ({ view, reads, writes, requests, openDetails }) => {
    await openDetails();
    fireEvent.click(await view.findByRole('button', { name: reviewButton }));
    fireEvent.click(view.getByRole('button', { name: confirmButton }));
    await waitFor(() => assert.equal(writes.length, 1));
    assert.equal(writes[0].url.pathname, '/risk/global-halt/acknowledge-legacy');
    await act(async () => writes[0].respond({ detail: 'Not Found' }, 404));
    await waitFor(() => assert(view.getByRole('status').textContent?.includes('does not yet support safe legacy-hold recovery')));
    await waitFor(() => assert.equal(reads.length, 2));
    assert.equal(writes.length, 1, 'no automatic retry or old-endpoint fallback');
    assert.equal(requests.filter((request) => request.method === 'POST').length, 1);
    assert.equal(requests.filter((request) => request.url.pathname === '/risk/global-halt/clear').length, 0);
    assert(view.getByText('Current account drawdown halt remains active'));
  });
});

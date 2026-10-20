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
  options: { initial?: GlobalHaltDiagnosticsResponse; demoMode?: boolean; deferReads?: boolean;
    token?: string | null; noAccount?: boolean; language?: 'en' | 'zh' } = {}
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
    auth: { token: options.token === undefined ? 'fixture-token' : options.token }, system: { info: { demoMode: options.demoMode ?? false } },
    brokerRuntime: { activeProfileId: options.noAccount ? 'unbound' : 'paper', profiles: [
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
    await setLanguage(options.language ?? 'en');
    const view = render(modal(true));
    await run({ view, reads, writes, requests,
      changeAccount: () => { act(() => { store.dispatch({ type: 'test/account' }); }); },
      show: (open) => view.rerender(modal(open)),
      openDetails: async () => {
        const previousCount = reads.length;
        fireEvent.click(view.getByRole('button', { name: options.language === 'zh' ? '查看详情' : 'View Details' }));
        const canRead = options.token !== null && options.token !== '' && !options.noAccount;
        await waitFor(() => assert.equal(reads.length, previousCount + (canRead ? 1 : 0)));
        if (canRead && !options.deferReads) {
          await view.findByRole('region', { name: options.language === 'zh' ? '账户风控诊断' : 'Account risk diagnostics' });
        }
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
      assert(dialog.textContent?.includes('selected account scope'));
      assert(dialog.textContent?.includes('Current-account risk controls will remain in force'));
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
    assert(view.getByRole('button', { name: reviewButton }));
  });
});

for (const [label, identity, reason] of [
  ['unverified identity without a target scope', { verified: false, scopeHash: null, legacyIdentityUnverified: true }, 'target account scope is unavailable'],
  ['missing target scope', { verified: true, scopeHash: null, legacyIdentityUnverified: true }, 'target account scope is unavailable'],
  ['old server without target scope', undefined, 'target account scope is unavailable']
] as const) {
  it(`keeps the release button visible and explains the blocker for ${label}`, async () => {
    await withHarness(async ({ view, writes, openDetails }) => {
      await openDetails();
      await waitFor(() => assert(view.queryByText('Legacy hold')));
      fireEvent.click(view.getByRole('button', { name: reviewButton }));
      assert(view.getByRole('status').textContent?.includes(reason));
      assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
      assert.equal(writes.length, 0);
    }, { initial: diagnostics({ riskIdentity: identity }) });
  });
}

it('keeps the release button visible in demo mode without allowing a risk mutation', async () => {
  await withHarness(async ({ view, writes, openDetails }) => {
    await openDetails();
    await waitFor(() => assert(view.queryByText('Legacy hold')));
    fireEvent.click(view.getByRole('button', { name: reviewButton }));
    assert(view.getByRole('status').textContent?.includes('Demo mode does not allow'));
    assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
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
    fireEvent.click(view.getByRole('button', { name: reviewButton }));
    assert(view.getByRole('dialog', { name: confirmationTitle }));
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

it('keeps the release button visible and explains failure when diagnostics fail', async () => {
  await withHarness(async ({ view, reads, writes, openDetails }) => {
    await openDetails();
    await act(async () => reads[0].respond({ detail: 'Diagnostics unavailable' }, 503));
    await waitFor(() => assert(view.queryByText('Diagnostics unavailable')));
    fireEvent.click(view.getByRole('button', { name: reviewButton }));
    assert(view.getByRole('status').textContent?.includes('diagnostics could not be loaded'));
    assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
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

for (const [label, options, reason] of [
  ['missing authentication', { token: null }, 'Sign in before'],
  ['missing account selection', { noAccount: true }, 'Select a broker account']
] as const) {
  it(`keeps the release button visible for ${label} and sends no risk request`, async () => {
    await withHarness(async ({ view, writes, reads, openDetails }) => {
      await openDetails();
      fireEvent.click(view.getByRole('button', { name: reviewButton }));
      assert(view.getByRole('status').textContent?.includes(reason));
      assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
      assert.equal(writes.length, 0);
      assert.equal(reads.length, 0);
    }, options);
  });
}

it('keeps the release button visible while diagnostics load and does not prematurely confirm', async () => {
  await withHarness(async ({ view, reads, writes, openDetails }) => {
    await openDetails();
    fireEvent.click(view.getByRole('button', { name: reviewButton }));
    assert(view.getByRole('status').textContent?.includes('finish loading'));
    assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
    assert.equal(writes.length, 0);
    await act(async () => reads[0].respond(diagnostics()));
    await waitFor(() => assert(view.queryByText('Legacy hold')));
    fireEvent.click(view.getByRole('button', { name: reviewButton }));
    assert(view.getByRole('dialog', { name: confirmationTitle }));
    assert.equal(writes.length, 0);
  }, { deferReads: true });
});

const readyIdentity = {
  schemaVersion: 'account-risk-identity.v2', verified: true, equityBaselineReady: true,
  scopeHash: 'private-fixture-scope', legacyIdentityUnverified: false, tradeLossStreakEvidence: 'VERIFIED'
};
const readinessRow = (section: HTMLElement, label: string): string | null => {
  const row = within(section).getByText(label, { selector: 'dt' }).parentElement;
  assert(row);
  return within(row).getByRole('definition').textContent;
};
const readinessList = (section: HTMLElement, label: string): string[] => {
  const container = within(section).getByText(label, { selector: 'span' }).parentElement;
  assert(container);
  return within(container).queryAllByRole('listitem').map((item) => item.textContent ?? '');
};

for (const example of [
  { name: 'the current generic identity failure',
    identity: { ...readyIdentity, verified: false, equityBaselineReady: false, tradeLossStreakEvidence: 'UNVERIFIED', scopeHash: null },
    expected: ['Unverified', 'Unverified', 'Unverified'],
    blockers: ['Account identity', 'Equity baseline', 'Scoped trade history'] },
  { name: 'an unready baseline with verified identity',
    identity: { ...readyIdentity, equityBaselineReady: false },
    expected: ['Verified', 'Unverified', 'Verified'], blockers: ['Equity baseline'] },
  { name: 'unverified scoped trade history',
    identity: { ...readyIdentity, tradeLossStreakEvidence: 'UNVERIFIED' },
    expected: ['Verified', 'Verified', 'Unverified'], blockers: ['Scoped trade history'] }
]) {
  it(`shows the exact unverified diagnostic fields for ${example.name}`, async () => {
    await withHarness(async ({ view, writes, openDetails }) => {
      await openDetails();
      const section = await view.findByRole('region', { name: 'Account risk diagnostics' });
      ['Account identity', 'Equity baseline', 'Scoped trade history'].forEach((label, i) =>
        assert.equal(readinessRow(section, label), example.expected[i]));
      assert.deepEqual(readinessList(section, 'Unverified diagnostic information'), example.blockers);
      assert.equal(readinessRow(section, 'Diagnostics schema'), 'account-risk-identity.v2');
      assert(section.textContent?.includes('Scope match: unknown'));
      assert.equal(section.textContent?.includes('private-fixture-scope'), false);
      assert.equal(within(section).queryByText('Unknown diagnostic information'), null);
      fireEvent.click(view.getByRole('button', { name: reviewButton }));
      if (example.identity.scopeHash) assert(view.getByRole('dialog', { name: confirmationTitle }));
      else assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
      assert.equal(writes.length, 0);
    }, { initial: diagnostics({ riskIdentity: example.identity,
      halt_reason_summary: 'Account risk identity, equity baseline or scoped trade history is not verified' }) });
  });
}

it('shows missing identity diagnostics as unknown without inventing a failure or a scope match', async () => {
  await withHarness(async ({ view, writes, openDetails }) => {
    await openDetails();
    const section = await view.findByRole('region', { name: 'Account risk diagnostics' });
    for (const label of ['Account identity', 'Equity baseline', 'Scoped trade history', 'Legacy identity hold', 'Scope fingerprint']) {
      assert.equal(readinessRow(section, label), 'Unknown');
    }
    assert(section.textContent?.includes('did not return account risk identity diagnostics'));
    assert(section.textContent?.includes('No unverified information reported by these fields'));
    assert.equal(readinessRow(section, 'Diagnostics schema'), 'Unknown (missing or unsupported)');
    assert.deepEqual(readinessList(section, 'Unknown diagnostic information'), [
      'Account identity', 'Equity baseline', 'Scoped trade history', 'Legacy identity hold'
    ]);
    assert(section.textContent?.includes('Scope match: unknown'));
    assert.equal(writes.length, 0);
  }, { initial: diagnostics({ riskIdentity: undefined }) });
});

it('preserves unknown missing fields when only some readiness flags are available', async () => {
  await withHarness(async ({ view, writes, openDetails }) => {
    await openDetails();
    const section = await view.findByRole('region', { name: 'Account risk diagnostics' });
    assert.equal(readinessRow(section, 'Account identity'), 'Verified');
    assert.equal(readinessRow(section, 'Equity baseline'), 'Unknown');
    assert.equal(readinessRow(section, 'Scoped trade history'), 'Unknown');
    assert.deepEqual(readinessList(section, 'Unknown diagnostic information'), ['Equity baseline', 'Scoped trade history']);
    assert(section.textContent?.includes('No unverified information reported by these fields'));
    assert.equal(writes.length, 0);
  }, { initial: diagnostics({ riskIdentity: { verified: true, legacyIdentityUnverified: false } }) });
});

it('does not coerce unexpected flags or expose raw unknown metadata as verified diagnostics', async () => {
  const malformed = {
    schemaVersion: 'fixture-secret-schema', verified: 'false', equityBaselineReady: 1,
    scopeHash: { accountNumber: 'fixture-private-account' }, legacyIdentityUnverified: 'true',
    tradeLossStreakEvidence: 'fixture-secret-history', accountNumber: 'fixture-private-account',
    equity: 'fixture-private-equity', apiKey: 'fixture-private-key'
  } as unknown as GlobalHaltDiagnosticsResponse['riskIdentity'];
  await withHarness(async ({ view, writes, openDetails }) => {
    await openDetails();
    const section = await view.findByRole('region', { name: 'Account risk diagnostics' });
    for (const label of ['Account identity', 'Equity baseline', 'Scoped trade history', 'Legacy identity hold', 'Scope fingerprint']) {
      assert.equal(readinessRow(section, label), 'Unknown');
    }
    assert.equal(readinessRow(section, 'Diagnostics schema'), 'Unknown (missing or unsupported)');
    assert.equal(section.textContent?.includes('fixture-'), false);
    assert(section.textContent?.includes('No unverified information reported by these fields'));
    fireEvent.click(view.getByRole('button', { name: reviewButton }));
    assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
    assert.equal(writes.length, 0);
  }, { initial: diagnostics({ riskIdentity: malformed }) });
});

it('keeps a valid current-account halt active when all readiness flags are verified', async () => {
  await withHarness(async ({ view, writes, openDetails }) => {
    await openDetails();
    const section = await view.findByRole('region', { name: 'Account risk diagnostics' });
    for (const label of ['Account identity', 'Equity baseline', 'Scoped trade history']) {
      assert.equal(readinessRow(section, label), 'Verified');
    }
    assert.equal(readinessRow(section, 'Legacy identity hold'), 'No legacy hold reported');
    assert.equal(readinessRow(section, 'Scope fingerprint'), 'Available');
    assert(section.textContent?.includes('No unverified information reported by these fields'));
    assert(section.textContent?.includes('existing halts still apply'));
    assert(section.textContent?.includes('does not by itself mean trading is blocked'));
    assert.equal(within(section).queryByText('Unknown diagnostic information'), null);
    const status = view.getByText('Status', { selector: 'span' }).parentElement;
    assert(status?.textContent?.includes('Triggered'));
    assert(view.getByText('Current account drawdown halt remains active'));
    fireEvent.click(view.getByRole('button', { name: reviewButton }));
    assert(view.getByRole('dialog', { name: confirmationTitle }));
    assert.equal(writes.length, 0);
  }, { initial: diagnostics({ ...currentHalt, riskIdentity: readyIdentity }) });
});

it('localizes readiness states, unknown scope and the visible release blocker in Chinese', async () => {
  await withHarness(async ({ view, writes, openDetails }) => {
    await openDetails();
    const section = await view.findByRole('region', { name: '账户风控诊断' });
    assert.equal(readinessRow(section, '账户身份'), '已验证');
    assert.equal(readinessRow(section, '权益基线'), '未验证');
    assert.equal(readinessRow(section, '账户范围内交易历史'), '未知');
    assert.deepEqual(readinessList(section, '未验证的诊断信息'), ['权益基线']);
    assert(section.textContent?.includes('账户范围匹配：未知'));
    fireEvent.click(view.getByRole('button', { name: '确认解除旧阻断' }));
    assert(view.getByRole('dialog', { name: '确认解除旧身份阻断' }));
    assert.equal(writes.length, 0);
  }, { language: 'zh', initial: diagnostics({ riskIdentity: {
    ...readyIdentity, equityBaselineReady: false, tradeLossStreakEvidence: undefined
  } }) });
});

it('retains legacy confirmation eligibility while showing unverified baseline and history diagnostics', async () => {
  await withHarness(async ({ view, writes, openDetails }) => {
    await openDetails();
    const section = await view.findByRole('region', { name: 'Account risk diagnostics' });
    assert.deepEqual(readinessList(section, 'Unverified diagnostic information'), [
      'Equity baseline', 'Scoped trade history', 'Legacy identity hold'
    ]);
    fireEvent.click(view.getByRole('button', { name: reviewButton }));
    assert(view.getByRole('dialog', { name: confirmationTitle }));
    assert.equal(writes.length, 0, 'readiness rendering does not bypass explicit confirmation');
  }, { initial: diagnostics({ riskIdentity: { ...readyIdentity, legacyIdentityUnverified: true,
    equityBaselineReady: false, tradeLossStreakEvidence: 'UNVERIFIED' } }) });
});

it('reports a backend permission denial without retrying or falling back to broad clear', async () => {
  await withHarness(async ({ view, writes, requests, openDetails }) => {
    await openDetails();
    fireEvent.click(view.getByRole('button', { name: reviewButton }));
    fireEvent.click(view.getByRole('button', { name: confirmButton }));
    await waitFor(() => assert.equal(writes.length, 1));
    await act(async () => writes[0].respond({ detail: 'Permission denied for legacy recovery' }, 403));
    await waitFor(() => assert(view.getByRole('status').textContent?.includes('Permission denied')));
    assert(view.getByRole('button', { name: reviewButton }));
    assert.equal(writes.length, 1);
    assert.equal(requests.filter((request) => request.url.pathname === '/risk/global-halt/clear').length, 0);
  });
});

for (const [label, identity] of [
  ['unverified identity and baseline with unverified history', {
    verified: false, equityBaselineReady: false, tradeLossStreakEvidence: 'UNVERIFIED',
    legacyIdentityUnverified: true, scopeHash: 'bound-target-scope'
  }],
  ['missing identity readiness flags', { scopeHash: 'bound-target-scope' }],
  ['no legacy hold reported', { verified: false, legacyIdentityUnverified: false, scopeHash: 'bound-target-scope' }]
] as const) {
  it(`does not use ${label} as a release gate when a target scope exists`, async () => {
    await withHarness(async ({ view, writes, requests, openDetails }) => {
      await openDetails();
      fireEvent.click(view.getByRole('button', { name: reviewButton }));
      const confirm = view.getByRole('dialog', { name: confirmationTitle });
      assert(confirm.textContent?.includes('selected account scope'));
      assert.equal(writes.length, 0, 'explicit confirmation is still required');
      fireEvent.click(within(confirm).getByRole('button', { name: confirmButton }));
      await waitFor(() => assert.equal(writes.length, 1));
      assert.equal(writes[0].url.searchParams.get('expected_scope_hash'), 'bound-target-scope');
      assert.equal(writes[0].url.pathname, '/risk/global-halt/acknowledge-legacy');
      await act(async () => writes[0].respond(released));
      await waitFor(() => assert(view.queryByText('Current account drawdown halt remains active')));
      assert.equal(requests.filter((request) => request.url.pathname === '/risk/global-halt/clear').length, 0);
      assert.equal(writes.length, 1);
    }, { initial: diagnostics({ riskIdentity: identity }) });
  });
}

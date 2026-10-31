import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { setLanguage } from '@i18n';
import type { GlobalHaltDiagnosticsResponse } from '@services/riskApi';
import NotificationCenterModal from './NotificationCenterModal';

const diagnostics = (overrides: Partial<GlobalHaltDiagnosticsResponse> = {}): GlobalHaltDiagnosticsResponse => ({
  daily_halt: true, halt_active: true, halt_until: null, timestamp: '2026-10-20T12:00:00Z',
  halt_reason_summary: 'Current account drawdown halt',
  riskIdentity: { verified: false, scopeHash: null, legacyIdentityUnverified: false,
    equityBaselineReady: false, tradeLossStreakEvidence: 'UNVERIFIED' },
  thresholds: { max_drawdown_ratio: 0.05, max_loss_streak_trades: 4, consecutive_loss_days_threshold: 3,
    daily_max_loss: null, single_trade_max_loss: null },
  metrics: { drawdown_ratio: 0.06, daily_pnl: null, loss_streak_trades: 0, loss_streak_days: 0 },
  triggers: { drawdown: true, loss_streak_trades: false, daily_max_loss: null, loss_streak_days: false },
  ...overrides
});
// The rule is still matched. Only stored daily_halt / halt_until establish release.
const clearState = diagnostics({ daily_halt: false, halt_until: null, halt_active: true,
  halt_reason_summary: null });
const releaseButton = 'Release trading halt';
const confirmButton = 'Confirm release';
const confirmationTitle = 'Release trading halt?';
const successMessage = 'Trading halt released for the current account.';
type Request = { url: URL; init?: RequestInit; respond: (body: unknown, status?: number) => void; reject: () => void };

const withHarness = async (
  run: (harness: {
    view: ReturnType<typeof render>;
    reads: Request[];
    writes: Request[];
    requests: { url: URL; method: string }[];
    changeAccount: () => void;
    changeToken: () => void;
    show: (open: boolean) => void;
    openDetails: () => Promise<void>;
    confirmRelease: () => Promise<void>;
  }) => Promise<void>,
  options: { initial?: GlobalHaltDiagnosticsResponse; refreshed?: GlobalHaltDiagnosticsResponse;
    demoMode?: boolean; deferReads?: boolean; token?: string | null; noAccount?: boolean; language?: 'en' | 'zh' } = {}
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
    assert(['Bearer fixture-token', 'Bearer replacement-token'].includes(new Headers(init?.headers).get('Authorization') ?? ''));
    assert.equal(init?.credentials, 'include');
    if (url.pathname === '/risk/global-halt/diagnostics') {
      assert.equal(init?.method ?? 'GET', 'GET');
      return new Promise<Response>((resolve, reject) => {
        const request = { url, init,
          respond: (body: unknown, status = 200) => resolve(new Response(JSON.stringify(body), { status })),
          reject: () => reject(new TypeError('Fixture network error')) };
        reads.push(request);
        if (!options.deferReads) request.respond(reads.length === 1 ? options.initial ?? diagnostics() : options.refreshed ?? clearState);
      });
    }
    assert.equal(url.pathname, '/risk/global-halt/clear', 'only the current-account clear endpoint may be written');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.body, undefined, 'no settings or baseline changes');
    assert.deepEqual([...url.searchParams.keys()].filter(key => key !== 'expected_scope_hash' && key !== 'expected_halt_state_hash'), ['broker_account_id', 'reset_request_id'], 'no identity or legacy gates; hashes only fence a stale confirmation');
    assert.match(url.searchParams.get('reset_request_id') ?? '', /^[0-9a-f-]{36}$/i);
    return new Promise<Response>((resolve, reject) => writes.push({ url, init,
      respond: (body: unknown, status = 200) => resolve(new Response(JSON.stringify(body), { status })),
      reject: () => reject(new TypeError('Fixture network error')) }));
  };
  const baseState = {
    auth: { token: options.token === undefined ? 'fixture-token' : options.token }, system: { info: { demoMode: options.demoMode ?? false } },
    brokerRuntime: { activeProfileId: options.noAccount ? 'unbound' : 'paper', profiles: [
      { profileId: 'paper', brokerAccountId: 'fixture-paper-account' },
      { profileId: 'live', brokerAccountId: 'fixture-live-account' }
    ] },
    notificationSettings: { status: 'idle', saving: false },
    notifications: {
      items: [{ id: 'halt', title: 'Risk Alert · daily', message: 'global trading halted',
        event: 'GLOBAL_TRADING_HALTED', channel: 'risk.alert', severity: 'warning', read: true,
        timestamp: '2026-10-20T11:00:00Z' }],
      unreadCount: 0, status: 'succeeded', total: 1, acknowledgingIds: [], deletingIds: [],
      filters: { unreadOnly: false, severity: 'all' }
    }
  };
  const store = configureStore({ reducer: (state = baseState, action) => action.type === 'test/account'
    ? { ...state, brokerRuntime: { ...state.brokerRuntime, activeProfileId: 'live' } }
    : action.type === 'test/token' ? { ...state, auth: { token: 'replacement-token' } } : state });
  const modal = (open: boolean) => <Provider store={store}>
    <NotificationCenterModal open={open} onClose={() => undefined} />
  </Provider>;
  try {
    await setLanguage(options.language ?? 'en');
    const view = render(modal(true));
    await run({ view, reads, writes, requests,
      changeAccount: () => { act(() => { store.dispatch({ type: 'test/account' }); }); },
      changeToken: () => { act(() => { store.dispatch({ type: 'test/token' }); }); },
      show: (open) => view.rerender(modal(open)),
      openDetails: async () => {
        const previousCount = reads.length;
        fireEvent.click(view.getByRole('button', { name: options.language === 'zh' ? '查看详情' : 'View Details' }));
        const canRead = options.token !== null && options.token !== '' && !options.noAccount;
        await waitFor(() => assert.equal(reads.length, previousCount + (canRead ? 1 : 0)));
        if (canRead && !options.deferReads) {
          await waitFor(() => assert(view.queryByText(options.language === 'zh' ? '状态' : 'Status', { selector: 'span' })));
        }
      },
      confirmRelease: async () => {
        fireEvent.click(view.getByRole('button', { name: releaseButton }));
        fireEvent.click(view.getByRole('button', { name: confirmButton }));
        await waitFor(() => assert.equal(writes.length, 1));
      }
    });
  } finally {
    cleanup();
    // Settle fixture-only deferred work after unmount, including abandoned initial reads.
    await act(async () => {
      writes.forEach(request => request.respond({ cleared: false }));
      reads.forEach(request => request.respond(diagnostics()));
    });
    globalThis.fetch = originalFetch;
  }
};

it('uses the existing compact button in a right-aligned footer action row, without legacy copy or readiness panels', async () => {
  await withHarness(async ({ view, openDetails }) => {
    await openDetails();
    const button = view.getByRole('button', { name: releaseButton });
    assert(button.classList.contains('secondaryButton'));
    assert(button.parentElement?.classList.contains('haltActions'));
    assert.equal(button.parentElement?.nextElementSibling, null, 'action row follows the diagnostics');
    assert.equal(view.queryByRole('region', { name: 'Account risk diagnostics' }), null);
    assert.equal(view.queryByText(/legacy hold/i), null);
    assert.equal(view.queryByText(/equity baseline/i), null);
    const style = document.createElement('style');
    style.textContent = readFileSync('src/components/modals/NotificationCenterModal.module.css', 'utf8');
    document.head.append(style);
    try {
      assert.equal(getComputedStyle(button.parentElement!).display, 'flex');
      assert.equal(getComputedStyle(button.parentElement!).justifyContent, 'flex-end');
      assert.notEqual(getComputedStyle(button).width, '100%');
      assert.notEqual(getComputedStyle(button).flexGrow, '1');
    } finally { style.remove(); }
  });
});

it('requires explicit confirmation; Cancel, Escape, close and backdrop never release the halt', async () => {
  await withHarness(async ({ view, writes, openDetails }) => {
    await openDetails();
    for (const dismiss of ['cancel', 'escape', 'close', 'backdrop']) {
      fireEvent.click(view.getByRole('button', { name: releaseButton }));
      const dialog = view.getByRole('dialog', { name: confirmationTitle });
      assert(dialog.textContent?.includes('currently selected account'));
      assert.equal(writes.length, 0);
      if (dismiss === 'cancel') fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      if (dismiss === 'escape') fireEvent.keyDown(document, { key: 'Escape' });
      if (dismiss === 'close') fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
      if (dismiss === 'backdrop') fireEvent.click(dialog.parentElement!);
      await waitFor(() => assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null));
      assert.equal(writes.length, 0);
    }
  });
});

it('clears the confirmed current account once and reports success only after a fresh persisted-state read', async () => {
  await withHarness(async ({ view, writes, reads, openDetails }) => {
    await openDetails();
    await act(async () => reads[0].respond(diagnostics()));
    fireEvent.click(view.getByRole('button', { name: releaseButton }));
    const confirm = view.getByRole('button', { name: confirmButton });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => assert.equal(writes.length, 1));
    assert.equal(writes[0].url.searchParams.get('broker_account_id'), 'fixture-paper-account');
    assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
    assert((view.getByRole('button', { name: 'Releasing…' }) as HTMLButtonElement).disabled);
    await act(async () => writes[0].respond({ cleared: true }));
    await waitFor(() => assert.equal(reads.length, 2));
    assert.equal(view.queryByText(successMessage), null, 'HTTP 200 is not proof of release');
    assert.equal(reads[1].url.searchParams.get('broker_account_id'), 'fixture-paper-account');
    assert.equal(reads[1].init?.cache, 'no-store');
    await act(async () => reads[1].respond(clearState));
    await waitFor(() => assert.equal(view.getByRole('status').textContent, successMessage));
    assert.equal(view.getByText('Status', { selector: 'span' }).parentElement?.textContent, 'StatusNot Triggered');
    assert(view.getByText('0.0600'), 'live metrics remain visible even when the stored halt is clear');
    assert.equal(view.queryByText(/global trading halt window remains active/i), null);
    assert.equal(view.getByText('Trigger Summary', { selector: 'span' }).parentElement?.textContent, 'Trigger Summary—');
    assert.equal(writes.length, 1);
    assert(!(view.getByRole('button', { name: releaseButton }) as HTMLButtonElement).disabled);
  }, { deferReads: true });
});

for (const [label, identity] of [
  ['unverified identity, equity and history, without scope', { verified: false, scopeHash: null,
    equityBaselineReady: false, tradeLossStreakEvidence: 'UNVERIFIED', legacyIdentityUnverified: true }],
  ['missing identity diagnostics', undefined],
  ['no legacy hold and no scope', { legacyIdentityUnverified: false }]
] as const) {
  it(`does not gate current-account release on ${label}`, async () => {
    await withHarness(async ({ view, writes, openDetails, confirmRelease }) => {
      await openDetails();
      await confirmRelease();
      await act(async () => writes[0].respond({ cleared: true }));
      await waitFor(() => assert.equal(view.getByRole('status').textContent, successMessage));
    }, { initial: diagnostics({ riskIdentity: identity }) });
  });
}

it('allows release while diagnostics load and never reuses or displays the pre-clear response as readback', async () => {
  await withHarness(async ({ view, reads, writes, openDetails, confirmRelease }) => {
    await openDetails();
    await confirmRelease();
    await act(async () => writes[0].respond({ cleared: true }));
    await waitFor(() => assert.equal(reads.length, 2));
    await act(async () => reads[1].respond(clearState));
    await waitFor(() => assert.equal(view.getByRole('status').textContent, successMessage));
    await act(async () => reads[0].respond(diagnostics()));
    assert.equal(view.getByText('Status', { selector: 'span' }).parentElement?.textContent, 'StatusNot Triggered');
    assert.equal(view.queryByText('Current account drawdown halt'), null);
  }, { deferReads: true });
});

it('allows release after diagnostics fail and replaces the failed load with the actual new state', async () => {
  await withHarness(async ({ view, reads, writes, openDetails, confirmRelease }) => {
    await openDetails();
    await act(async () => reads[0].respond({ detail: 'Diagnostics unavailable' }, 503));
    await waitFor(() => assert(view.queryByText('Diagnostics unavailable')));
    await confirmRelease();
    await act(async () => writes[0].respond({ cleared: true }));
    await waitFor(() => assert.equal(reads.length, 2));
    await act(async () => reads[1].respond(clearState));
    await waitFor(() => assert.equal(view.getByRole('status').textContent, successMessage));
    assert.equal(view.queryByText('Diagnostics unavailable'), null);
  }, { deferReads: true });
});

for (const [label, refreshed] of [
  ['daily halt remains active', diagnostics({ halt_active: false })],
  ['halt window remains active', diagnostics({ daily_halt: false, halt_active: false, halt_until: '2026-10-21T12:00:00Z' })]
] as const) {
  it(`does not report success when ${label}`, async () => {
    await withHarness(async ({ view, writes, openDetails, confirmRelease }) => {
      await openDetails();
      await confirmRelease();
      await act(async () => writes[0].respond({ cleared: true }));
      await waitFor(() => assert(view.getByRole('status').textContent?.includes('still halted')));
      assert.equal(view.queryByText(successMessage), null);
      assert.equal(view.getByText('Status', { selector: 'span' }).parentElement?.textContent, 'StatusTriggered');
    }, { refreshed });
  });
}

it('recognizes an expired halt window using the server readback time', async () => {
  await withHarness(async ({ view, writes, openDetails, confirmRelease }) => {
    await openDetails();
    await confirmRelease();
    await act(async () => writes[0].respond({ cleared: true }));
    await waitFor(() => assert.equal(view.getByRole('status').textContent, successMessage));
  }, { refreshed: diagnostics({ daily_halt: false, halt_until: '2026-10-19T12:00:00Z' }) });
});

for (const refreshed of [
  { ...clearState, daily_halt: undefined },
  { ...clearState, halt_until: undefined },
  { ...clearState, halt_until: 'invalid' },
  {}
]) {
  it('does not invent success or crash when readback halt fields are missing or malformed', async () => {
    await withHarness(async ({ view, writes, openDetails, confirmRelease }) => {
      await openDetails();
      await confirmRelease();
      await act(async () => writes[0].respond({ cleared: true }));
      await waitFor(() => assert(view.getByRole('status').textContent?.includes('state is incomplete')));
      assert.equal(view.queryByText(successMessage), null);
      assert.equal(view.getByText('Status', { selector: 'span' }).parentElement?.textContent, 'StatusUnknown');
    }, { refreshed: refreshed as GlobalHaltDiagnosticsResponse });
  });
}

it('does not claim release when the backend reports cleared:false even if diagnostics show no active halt', async () => {
  await withHarness(async ({ view, writes, openDetails, confirmRelease }) => {
    await openDetails();
    await confirmRelease();
    await act(async () => writes[0].respond({ cleared: false }));
    await waitFor(() => assert(view.getByRole('status').textContent?.includes('did not confirm')));
    assert.equal(view.queryByText(successMessage), null);
  });
});

for (const status of [403, 404, 500]) {
  it(`reports clear API HTTP ${status}, refreshes status, and never retries automatically`, async () => {
    await withHarness(async ({ view, reads, writes, requests, openDetails, confirmRelease }) => {
      await openDetails();
      await confirmRelease();
      await act(async () => writes[0].respond({ detail: `Fixture clear error ${status}` }, status));
      await waitFor(() => assert.equal(view.getByRole('status').textContent, `Fixture clear error ${status}`));
      assert.equal(reads.length, 2);
      assert.equal(view.queryByText(successMessage), null);
      assert.equal(requests.filter(request => request.method === 'POST').length, 1);
      assert(view.getByRole('button', { name: releaseButton }));
    });
  });
}

it('reports a clear network failure without pretending a successful readback proves that request succeeded', async () => {
  await withHarness(async ({ view, writes, openDetails, confirmRelease }) => {
    await openDetails();
    await confirmRelease();
    await act(async () => writes[0].reject());
    await waitFor(() => assert.equal(view.getByRole('status').textContent, 'Unable to release the trading halt.'));
    assert.equal(view.queryByText(successMessage), null);
  });
});

it('reports a readback error without claiming success or leaving the action stuck', async () => {
  await withHarness(async ({ view, reads, writes, openDetails, confirmRelease }) => {
    await openDetails();
    await act(async () => reads[0].respond(diagnostics()));
    await confirmRelease();
    await act(async () => writes[0].respond({ cleared: true }));
    await waitFor(() => assert.equal(reads.length, 2));
    await act(async () => reads[1].respond({ detail: 'Status readback unavailable' }, 503));
    await waitFor(() => assert(view.getByRole('status').textContent?.includes('status refresh failed')));
    assert(view.getByText('Status readback unavailable'));
    assert.equal(view.queryByText(successMessage), null);
    assert(!(view.getByRole('button', { name: releaseButton }) as HTMLButtonElement).disabled);
  }, { deferReads: true });
});

for (const change of ['account', 'authentication', 'close'] as const) {
  it(`invalidates confirmation on ${change} change and does not reuse it after reopening`, async () => {
    await withHarness(async ({ view, writes, openDetails, changeAccount, changeToken, show }) => {
      await openDetails();
      fireEvent.click(view.getByRole('button', { name: releaseButton }));
      if (change === 'account') changeAccount();
      if (change === 'authentication') changeToken();
      if (change === 'close') { show(false); show(true); }
      assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
      await openDetails();
      assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
      assert.equal(writes.length, 0);
    });
  });
}

it('ignores late diagnostics from the previous account', async () => {
  await withHarness(async ({ view, reads, openDetails, changeAccount }) => {
    await openDetails();
    changeAccount();
    await openDetails();
    await act(async () => reads[1].respond(clearState));
    await waitFor(() => assert(view.queryByText('Status', { selector: 'span' })));
    await act(async () => reads[0].respond(diagnostics()));
    assert.equal(view.getByText('Status', { selector: 'span' }).parentElement?.textContent, 'StatusNot Triggered');
  }, { deferReads: true });
});

it('does not refresh or overwrite a different account after a late clear response', async () => {
  await withHarness(async ({ view, reads, writes, openDetails, confirmRelease, changeAccount }) => {
    await openDetails();
    await confirmRelease();
    changeAccount();
    await openDetails();
    await act(async () => writes[0].respond({ cleared: true }));
    assert.equal(reads.length, 2);
    assert.equal(reads[1].url.searchParams.get('broker_account_id'), 'fixture-live-account');
    assert.equal(view.queryByRole('status'), null);
    assert.equal(writes.length, 1);
  });
});

it('ignores late post-clear readback after account switch', async () => {
  await withHarness(async ({ view, reads, writes, openDetails, confirmRelease, changeAccount }) => {
    await openDetails();
    await act(async () => reads[0].respond(diagnostics()));
    await confirmRelease();
    await act(async () => writes[0].respond({ cleared: true }));
    await waitFor(() => assert.equal(reads.length, 2));
    changeAccount();
    await openDetails();
    await act(async () => reads[2].respond(diagnostics()));
    await waitFor(() => assert(view.queryByText('Current account drawdown halt')));
    await act(async () => reads[1].respond(clearState));
    assert.equal(view.queryByRole('status'), null);
    assert.equal(view.getByText('Status', { selector: 'span' }).parentElement?.textContent, 'StatusTriggered');
  }, { deferReads: true });
});

it('closing details during clear discards the late result and requires a new confirmation after reopening', async () => {
  await withHarness(async ({ view, reads, writes, openDetails, confirmRelease }) => {
    await openDetails();
    await confirmRelease();
    fireEvent.click(within(view.getByRole('dialog', { name: 'Trading Halt Details' })).getByRole('button', { name: 'Close' }));
    await openDetails();
    await act(async () => writes[0].respond({ cleared: true }));
    assert.equal(view.queryByRole('status'), null);
    assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
    assert.equal(reads.length, 2);
    assert.equal(writes.length, 1);
  });
});

for (const [label, options, reason] of [
  ['missing authentication', { token: null }, 'Sign in before'],
  ['missing account selection', { noAccount: true }, 'Select a broker account'],
  ['demo mode', { demoMode: true }, 'Demo mode does not allow']
] as const) {
  it(`keeps the action visible for ${label} without allowing an untargeted or unauthorized mutation`, async () => {
    await withHarness(async ({ view, writes, openDetails }) => {
      await openDetails();
      fireEvent.click(view.getByRole('button', { name: releaseButton }));
      assert(view.getByRole('status').textContent?.includes(reason));
      assert.equal(view.queryByRole('dialog', { name: confirmationTitle }), null);
      assert.equal(writes.length, 0);
    }, options);
  });
}

it('localizes the compact action, confirmation, and verified success in Chinese', async () => {
  await withHarness(async ({ view, writes, openDetails }) => {
    await openDetails();
    fireEvent.click(view.getByRole('button', { name: '解除停牌' }));
    assert(view.getByRole('dialog', { name: '确认解除停牌？' }));
    fireEvent.click(view.getByRole('button', { name: '确认解除' }));
    await waitFor(() => assert.equal(writes.length, 1));
    await act(async () => writes[0].respond({ cleared: true }));
    await waitFor(() => assert.equal(view.getByRole('status').textContent, '已解除当前账户停牌。'));
    assert.equal(view.getByText('状态', { selector: 'span' }).parentElement?.textContent, '状态未触发');
  }, { language: 'zh' });
});


it('marks current checks unevaluated without changing persisted halt or historical thresholds', async () => {
  await withHarness(async ({ view, openDetails, writes }) => {
    await openDetails();
    assert.equal(view.getByText('Status', { selector: 'span' }).parentElement?.textContent, 'StatusTriggered');
    assert(view.getByText(/Current checks are not evaluated/));
    assert(view.getByText('Reason: Missing account configuration: max_drawdown_ratio'));
    assert.equal(view.getAllByText('Not evaluated').length, 4);
    assert(view.getByText('0.0300'), 'historical threshold remains');
    assert.equal(writes.length, 0, 'read must not save settings or clear halts');
  }, { initial: diagnostics({
    settings_status: 'ACCOUNT_RISK_SETTINGS_REQUIRED', evaluation_status: 'NOT_EVALUATED',
    settings_problem: { reason: 'missing', fields: ['max_drawdown_ratio'] },
    thresholds: { max_drawdown_ratio: null, max_loss_streak_trades: null, consecutive_loss_days_threshold: null, daily_max_loss: null, single_trade_max_loss: null },
    triggers: { drawdown: null, loss_streak_trades: null, daily_max_loss: null, loss_streak_days: null },
    trigger_snapshot: { thresholds: { max_drawdown_ratio: .03, max_loss_streak_trades: 3, consecutive_loss_days_threshold: 2, daily_max_loss: null, single_trade_max_loss: null }, captured_at: '2026-10-20T11:00:00Z' }
  }) });
});

it('renders null current thresholds as unavailable and null triggers as unevaluated, not passed', async () => {
  await withHarness(async ({ view, openDetails, writes }) => {
    await openDetails();
    assert.equal(view.getByText('Max Drawdown', { selector: 'span' }).parentElement?.textContent, 'Max Drawdown—');
    assert.equal(view.getAllByText('Not evaluated').length, 4);
    assert.equal(view.getByText('Status', { selector: 'span' }).parentElement?.textContent, 'StatusNot Triggered');
    assert.equal(writes.length, 0);
  }, { initial: diagnostics({ daily_halt: false, halt_until: null,
    settings_status: 'ACCOUNT_RISK_SETTINGS_REQUIRED', evaluation_status: 'NOT_EVALUATED',
    settings_problem: { reason: 'invalid', fields: ['daily_max_loss'] },
    thresholds: { max_drawdown_ratio: null, max_loss_streak_trades: null, consecutive_loss_days_threshold: null, daily_max_loss: null, single_trade_max_loss: null },
    triggers: { drawdown: null, loss_streak_trades: null, daily_max_loss: null, loss_streak_days: null }
  }) });
});


it('passes captured scope and halt-state hashes without making diagnostics a prerequisite', async () => {
  await withHarness(async ({openDetails,confirmRelease,writes}) => {
    await openDetails();
    await confirmRelease();
    assert.equal(writes[0].url.searchParams.get('expected_scope_hash'),'scope-at-confirmation');
    assert.equal(writes[0].url.searchParams.get('expected_halt_state_hash'),'halt-at-confirmation');
    writes[0].respond({cleared:false,targetChanged:true});
  }, {initial:diagnostics({riskIdentity:{scopeHash:'scope-at-confirmation'},haltStateHash:'halt-at-confirmation'})});
});

it('localizes persisted server reasons and remaining duration in English details', async () => {
  const reasons = ['周末强制平仓后暂停交易'];
  await withHarness(async ({ view, openDetails }) => {
    await openDetails();
    assert(view.getAllByText('Weekend trading pause after scheduled liquidation').length > 0);
    assert(view.getByText('1d 23h 6m'));
    assert.doesNotMatch(view.container.textContent ?? '', /周末|1天23小时6分钟/);
  }, { language: 'en', initial: diagnostics({ remaining_seconds: 169560,
    remaining_duration: '1天23小时6分钟', halt_reason_summary: reasons[0], active_reasons: reasons,
    trigger_snapshot: { halt_reason_summary: reasons[0], active_reasons: reasons } }) });
});

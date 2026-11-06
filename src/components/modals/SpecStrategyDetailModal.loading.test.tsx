import assert from 'node:assert/strict';
import { it } from 'node:test';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { setLanguage } from '@i18n';
import type { SpecDeploymentSummary } from '@services/specApi';
import SpecStrategyDetailModal from './SpecStrategyDetailModal';

class TestWebSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: TestWebSocket[] = [];
  readyState = TestWebSocket.CONNECTING;
  constructor(_url: string) {
    super();
    TestWebSocket.instances.push(this);
  }
  send() {}
  close() { this.readyState = TestWebSocket.CLOSED; }
}

const summary = (id: number, versionId = 3): SpecDeploymentSummary => ({
  deploymentId: id, packageId: 1, versionId, deploymentVersion: 5,
  packageKey: 'test', packageName: `Deployment ${id}`, packageType: 'STRATEGY_DEFINITION_PACKAGE',
  versionNo: versionId, versionLabel: `v${versionId}`, runtimeProfileKey: 'test-runtime',
  status: 'running', symbolOverride: 'MNQ', runtimeState: { subscriptionBindingCount: 1 },
  subscriptionBindings: [], compatibilitySnapshot: {}, deploymentValidation: {},
  requiresDeploymentUpdate: false
});

const selection = (id: number, versionId = 3) => ({
  deployment: summary(id, versionId), packageSummary: { name: 'Test', packageKey: 'test' },
  displayName: `Deployment ${id}`, symbol: 'MNQ', orderKeys: []
});

const emptyPerformance = { byDay: [], recentOrders: [], positionGroups: [], ordersTotal: 0 };
const detail = (id: number, binding: string | null, versionId = 3) => ({
  deployment: {
    ...summary(id, versionId),
    runtimeState: { subscriptionBindingCount: binding ? 1 : 0 },
    subscriptionBindings: binding ? [{ subscriptionId: binding, symbol: 'MNQ', stream: 'bars', timeframe: '5m', realtimeRequired: true, topic: 'md.bar.MNQ.5m' }] : []
  },
  runtimeLogGroups: {
    subscription: binding ? [{ id, eventType: 'subscription', eventName: 'subscription.active', severity: 'info', payload: { status: 'active', symbol: 'MNQ', stream: 'bars', timeframe: '5m' } }] : [],
    processing: [], signal: [], risk: [], order: []
  },
  performance: emptyPerformance, byDayPerformance: emptyPerformance,
  riskEESummary: { display: {} }, bundle: { normalizedSpec: {}, compiledSpec: {}, releaseMetadata: {} }
});

type Pending = { id: number; respond: (value: unknown, status?: number) => void };
const withHarness = async (run: (context: {
  pending: Pending[];
  view: ReturnType<typeof render>;
  show: (id: number, open?: boolean, versionId?: number) => void;
}) => Promise<void>) => {
  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;
  globalThis.WebSocket = TestWebSocket as unknown as typeof WebSocket;
  TestWebSocket.instances = [];
  const pending: Pending[] = [];
  globalThis.fetch = async (input, init) => {
    assert.equal(init?.method ?? 'GET', 'GET', 'detail inspection must never mutate the deployment');
    const path = new URL(String(input)).pathname;
    const match = path.match(/\/specs\/deployments\/(\d+)\/detail$/);
    if (match) {
      return new Promise<Response>((resolve) => pending.push({
        id: Number(match[1]),
        respond: (value, status = 200) => resolve(new Response(JSON.stringify(value), { status }))
      }));
    }
    assert.match(path, /\/performance$/);
    return new Response(JSON.stringify(emptyPerformance));
  };
  const store = configureStore({ reducer: () => ({ auth: { token: 'test-token' } }) });
  const modal = (id: number, open = true, versionId = 3) => (
    <Provider store={store}><SpecStrategyDetailModal open={open} strategy={selection(id, versionId)}
      onClose={() => undefined} onRefresh={async () => undefined} onDeploymentUpdated={() => undefined} /></Provider>
  );
  try {
    await setLanguage('en');
    const view = render(modal(44));
    await waitFor(() => assert.equal(pending.length, 1));
    await run({ pending, view, show: (id, open = true, versionId = 3) => view.rerender(modal(id, open, versionId)) });
  } finally {
    cleanup();
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
};

const assertNoFalseEmpty = (view: ReturnType<typeof render>) => {
  for (const text of [
    'This deployment has no subscription bindings.', 'No subscription logs', 'No runtime status logs',
    'No trading signals', 'No risk logs.', 'No daily performance data.', 'This deployment has no associated orders.'
  ]) assert.equal(view.queryByText(text), null, `unloaded data must not be presented as ${text}`);
};

it('shows loading rather than false-empty subscriptions/logs, then renders loaded data', async () => {
  await withHarness(async ({ pending, view }) => {
    assert(view.getByRole('status').textContent?.includes('Loading deployment details'));
    assertNoFalseEmpty(view);
    await act(async () => pending[0].respond(detail(44, 'MNQ|bar_5m')));
    await waitFor(() => assert(view.queryByRole('tab', { name: 'Overview' })));
    assert(view.getByText('Healthy'));
    fireEvent.click(view.getByRole('tab', { name: 'Configuration' }));
    assert(view.getByText('MNQ|bar_5m'));
    assert.equal(view.queryByText('This deployment has no subscription bindings.'), null);
    assert.equal(view.queryByRole('status'), null);
  });
});

it('keeps errors distinct from empty data and supports read-only retry', async () => {
  await withHarness(async ({ pending, view }) => {
    await act(async () => pending[0].respond({ detail: 'Detail unavailable' }, 503));
    await waitFor(() => assert(view.queryByRole('alert')));
    assertNoFalseEmpty(view);
    // A partial runtime push cannot turn a failed full-detail request into success.
    await act(async () => {
      TestWebSocket.instances[0].dispatchEvent(Object.assign(new Event('message'), {
        data: JSON.stringify({ type: 'event', event: 'strategy_spec.runtime', payload: { deploymentId: 44, deployment: summary(44) } })
      }));
    });
    assert(view.queryByRole('alert'));
    fireEvent.click(view.getByRole('button', { name: 'Retry' }));
    await waitFor(() => assert.equal(pending.length, 2));
    assert(view.getByRole('status'));
    assertNoFalseEmpty(view);
    await act(async () => pending[1].respond(detail(44, null)));
    await waitFor(() => assert(view.queryByText('This deployment has no subscription bindings.')));
    assert(view.getByText('No key events recorded.'));
    assert.equal(view.queryByRole('alert'), null);
  });
});

it('ignores late success and failure after switching deployments', async () => {
  await withHarness(async ({ pending, view, show }) => {
    show(45);
    await waitFor(() => assert.equal(pending.length, 2));
    show(46);
    await waitFor(() => assert.equal(pending.length, 3));
    assertNoFalseEmpty(view);
    await act(async () => pending[2].respond(detail(46, 'CURRENT')));
    await waitFor(() => assert(view.queryByRole('tab', { name: 'Configuration' })));
    fireEvent.click(view.getByRole('tab', { name: 'Configuration' }));
    assert(view.getByText('CURRENT'));
    await act(async () => {
      pending[0].respond(detail(44, 'STALE'));
      pending[1].respond({ detail: 'Old request failed' }, 503);
    });
    assert(view.getByText('CURRENT'));
    assert.equal(view.queryByText('STALE'), null);
    assert.equal(view.queryByRole('alert'), null);
  });
});

it('does not display loaded data from another deployment version', async () => {
  await withHarness(async ({ pending, view, show }) => {
    await act(async () => pending[0].respond(detail(44, 'OLD-VERSION')));
    await waitFor(() => assert(view.queryByRole('tab', { name: 'Configuration' })));
    fireEvent.click(view.getByRole('tab', { name: 'Configuration' }));
    assert(view.getByText('OLD-VERSION'));
    show(44, true, 4);
    await waitFor(() => assert.equal(pending.length, 2));
    assert.equal(view.queryByText('OLD-VERSION'), null);
    assert(view.getByRole('status'));
    assertNoFalseEmpty(view);
    await act(async () => pending[1].respond(detail(44, 'NEW-VERSION', 4)));
    await waitFor(() => assert(view.queryByRole('tab', { name: 'Configuration' })));
    fireEvent.click(view.getByRole('tab', { name: 'Configuration' }));
    assert(view.getByText('NEW-VERSION'));
    await act(async () => {
      TestWebSocket.instances[TestWebSocket.instances.length - 1]?.dispatchEvent(Object.assign(new Event('message'), {
        data: JSON.stringify({ type: 'event', event: 'strategy_spec.runtime', payload: { deploymentId: 44, deployment: summary(44, 3) } })
      }));
    });
    assert(view.getByText('NEW-VERSION'));
    assert.equal(view.queryByRole('status'), null);
  });
});

it('clears the loaded view on close and safely reloads when reopened', async () => {
  await withHarness(async ({ pending, view, show }) => {
    await act(async () => pending[0].respond(detail(44, 'OLD-OPEN')));
    await waitFor(() => assert(view.queryByRole('tab', { name: 'Configuration' })));
    fireEvent.click(view.getByRole('tab', { name: 'Configuration' }));
    assert(view.getByText('OLD-OPEN'));
    show(44, false);
    assert.equal(view.queryByRole('dialog'), null);
    show(44);
    await waitFor(() => assert.equal(pending.length, 2));
    assert.equal(view.queryByText('OLD-OPEN'), null);
    assertNoFalseEmpty(view);
    await act(async () => pending[1].respond(detail(44, 'REOPENED')));
    await waitFor(() => assert(view.queryByRole('tab', { name: 'Configuration' })));
    fireEvent.click(view.getByRole('tab', { name: 'Configuration' }));
    assert(view.getByText('REOPENED'));
  });
});

for (const mismatch of [
  { name: 'deployment ID', payload: detail(45, 'WRONG-DEPLOYMENT') },
  { name: 'version ID', payload: detail(44, 'WRONG-VERSION', 4) }
]) {
  it(`shows a retryable error for a mismatched REST ${mismatch.name}`, async () => {
    await withHarness(async ({ pending, view }) => {
      await act(async () => pending[0].respond(mismatch.payload));
      await waitFor(() => assert(view.queryByRole('alert')));
      assert(view.getByRole('alert').textContent?.includes('deployment or version changed'));
      assert.equal(view.queryByRole('status'), null, 'a mismatched response must not leave permanent loading');
      assertNoFalseEmpty(view);
      fireEvent.click(view.getByRole('button', { name: 'Retry' }));
      await waitFor(() => assert.equal(pending.length, 2));
      await act(async () => pending[1].respond(detail(44, 'RECOVERED')));
      await waitFor(() => assert(view.queryByRole('tab', { name: 'Configuration' })));
    fireEvent.click(view.getByRole('tab', { name: 'Configuration' }));
    assert(view.getByText('RECOVERED'));
      assert.equal(view.queryByRole('alert'), null);
    });
  });
}

it('takes a pushed data alert to its subscription and clears it when the source recovers', async () => {
  await withHarness(async ({ pending, view }) => {
    const response = detail(44, 'MNQ|bar_5m');
    const subscription = response.runtimeLogGroups.subscription[0];
    await act(async () => pending[0].respond(response));
    await waitFor(() => assert(view.getByText('Healthy')));
    const push = async (status: string, severity: string) => {
      await act(async () => TestWebSocket.instances[0].dispatchEvent(Object.assign(new Event('message'), {
        data: JSON.stringify({ type: 'event', event: 'strategy_spec.subscription_status', payload: {
          deploymentId: 44,
          runtimeLogGroups: { ...response.runtimeLogGroups, subscription: [{
            ...subscription, traceType: 'subscription_state', severity, eventName: `subscription.${status}`,
            payload: { ...subscription.payload, status, reasonCode: status === 'stale' ? 'history_cache_stale' : 'market_closed' }
          }] }
        } })
      })));
    };
    await push('stale', 'warning');
    assert(view.getAllByText('5m market data delayed · waiting for recovery').length > 0);
    fireEvent.click(view.getAllByRole('button', { name: 'View data sources' })[0]);
    assert.equal(view.getByRole('tab', { name: 'Configuration' }).getAttribute('aria-selected'), 'true');
    assert(view.getByText('Delayed'));
    await push('idle', 'info');
    assert.equal(view.queryByText('5m market data delayed · waiting for recovery'), null);
    assert(view.getByText('Idle'));
  });
});

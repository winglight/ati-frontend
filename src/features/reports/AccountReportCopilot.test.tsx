import assert from 'node:assert/strict';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import AccountReport from './AccountReport';
import type { AccountSnapshot, Metrics } from './reportsApi';

const metrics: Metrics = {
  netRealizedPnl: '16.50', grossRealizedPnl: '18.50', fees: '2', tradeCount: 3,
  winRate: 2 / 3, currency: 'USD', profitFactor: 2,
};
const snapshot: AccountSnapshot = {
  schemaVersion: 2, ledgerRevision: 'revision', calculationVersion: 'v2', metrics,
  scope: { from: '2028-02-01', toExclusive: '2028-03-01', asOf: '2028-03-01T00:00:00Z' },
  byDay: [], contributions: [],
  strategies: [
    { ...metrics, strategyId: 'package:1', packageId: 1, name: '趋势策略', versions: [] },
    { ...metrics, strategyId: 'owner:copilot', packageId: null, name: 'Copilot', versions: [], quality: { status: 'COMPLETE' } },
  ],
  quality: { status: 'COMPLETE', issues: [] },
  reconciliation: { manualAndUnattributed: '0', status: 'COMPLETE', brokerDelta: null },
};

const requests: URL[] = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = async input => {
  const url = new URL(String(input), window.location.origin);
  requests.push(url);
  if (url.pathname.endsWith('/tasks')) {
    return Response.json({ items: [{ id: 'task-1', environment: 'PAPER', config: { name: 'MNQ' } }] });
  }
  assert.ok(url.pathname.endsWith('/performance'));
  return Response.json({
    metrics, scope: { environment: 'PAPER' }, quality: { status: 'COMPLETE' },
    usage: { analyses: 1, measured: 1, billedTokens: 26 }, activity: {}, openQuantity: '0', netAfterAi: null,
    fills: [{
      id: 'fixture', orderId: 'order-1', at: '2028-02-29T20:30:00Z', symbol: 'MNQ', qty: '1', price: '18000', net: '16.50',
      attribution: { operationId: 'op', turnId: 'turn', planId: 'plan', revision: 2, cause: 'watch_hit', execution: 'automatic' },
    }],
  });
};

try {
  const renderReport = (refreshVersion: number, data = snapshot) =>
    <AccountReport snapshot={data} onAssess={() => undefined} copilot={{ token: 'test', refreshVersion }}/>;
  const view = render(renderReport(0));
  const table = view.getByRole('table');
  assert.ok(within(table).getByRole('row', { name: /趋势策略/ }));
  const row = within(table).getByRole('row', { name: /^Copilot / });
  assert.ok(within(row).getByText(/16\.50/));
  assert.equal(within(row).queryByRole('checkbox'), null);
  assert.equal(requests.length, 0, 'The account row uses the existing report request');

  const button = within(row).getByRole('button', { name: 'Copilot 明细' });
  fireEvent.click(button);
  const details = view.getByRole('region', { name: 'Copilot 明细' });
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.equal(view.queryByRole('dialog'), null);
  assert.ok(await within(details).findByRole('option', { name: 'MNQ · PAPER' }));
  assert.ok(await within(details).findByText(/MNQ · 1 @ 18000/));
  assert.equal(requests.length, 2);
  assert.equal(requests[1].searchParams.get('start'), '2028-02-01');
  assert.equal(requests[1].searchParams.get('end'), '2028-02-29');
  assert.equal(requests[1].searchParams.get('matchedReporting'), 'true');

  fireEvent.change(within(details).getByLabelText('任务'), { target: { value: 'task-1' } });
  assert.equal(requests.length, 2);
  const apply = within(details).getByRole('button', { name: '应用筛选' });
  await waitFor(() => assert.equal((apply as HTMLButtonElement).disabled, false));
  fireEvent.click(apply);
  await waitFor(() => assert.equal(requests[2]?.searchParams.get('taskId'), 'task-1'));
  view.rerender(renderReport(1));
  await waitFor(() => assert.equal(requests[3]?.searchParams.get('taskId'), 'task-1'));
  assert.equal(button.getAttribute('aria-expanded'), 'true');

  fireEvent.click(button);
  assert.equal(view.queryByRole('region', { name: 'Copilot 明细' }), null);
  view.rerender(renderReport(1, { ...snapshot, strategies: [] }));
  assert.ok(view.getByRole('row', { name: /^Copilot / }), 'Copilot details remain accessible during periods with no fills');
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
}

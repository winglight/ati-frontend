import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import i18n from '@i18n';
import AccountReport from './AccountReport';
import PeriodNavigator from './PeriodNavigator';
import type { AccountSnapshot, Metrics, ReportExclusion, ReportingScope } from './reportsApi';

const metrics: Metrics = {
  netRealizedPnl: '16.50', grossRealizedPnl: '18.50', fees: '2', tradeCount: 3,
  winRate: 2 / 3, currency: 'USD', profitFactor: 2,
};
const opening: ReportExclusion = {
  fillId: 'synthetic-opening-fill', reason: 'UNMATCHED_OPENING_REMAINDER', quantity: '1.25',
  symbol: 'MNQ', side: 'BUY', at: '2026-10-16T14:30:15Z', fillQuantity: '5.25',
  price: '20234.12500', currency: 'USD', orderId: 'synthetic-order', strategyName: '趋势策略', versionId: 7,
};
const closing: ReportExclusion = {
  fillId: 'synthetic-closing-fill', reason: 'UNMATCHED_CLOSING_REMAINDER', quantity: '20',
  symbol: 'AAPL', side: 'SELL', at: '2026-01-16T09:30:00-05:00', fillQuantity: '25',
  price: '0.000125', currency: 'USD', versionId: 'release-2',
};
const scope: ReportingScope = {
  policy: 'paper_matched_only', mode: 'PAPER', hasMatchedTrades: true,
  matchedExecutionCount: 17, excludedExecutionCount: 2, excludedQuantity: '21.25', exclusions: [opening, closing],
};
const snapshot: AccountSnapshot = {
  schemaVersion: 2, ledgerRevision: 'test-revision', calculationVersion: 'test-calculation',
  metrics, scope: { from: '2026-10-16', toExclusive: '2026-10-17', asOf: '2026-10-17T00:00:00Z' },
  byDay: [], contributions: [], reportingScope: scope,
  strategies: [{ ...metrics, strategyId: 'strategy-test', packageId: 1, name: '趋势策略', versions: [],
    quality: { status: 'PARTIAL', metricStatus: 'AVAILABLE' }, reportingScope: { ...scope, excludedExecutionCount: 1, exclusions: [opening] } }],
  quality: { status: 'PARTIAL', metricStatus: 'AVAILABLE', issues: [] },
  reconciliation: { manualAndUnattributed: '0', status: 'MATCHED', brokerDelta: null },
};
const field = (element: HTMLElement, name: string) => within(element).getByText(name, { selector: 'dt' }).nextElementSibling?.textContent;
const originalFetch = globalThis.fetch;
let requests = 0;
globalThis.fetch = async () => { requests += 1; throw new Error('Exclusion details must not make additional queries'); };
try {
  const view = render(<AccountReport snapshot={snapshot} />);
  const notice = view.getByRole('status');
  assert.match(notice.textContent ?? '', /已配对 17 笔成交；排除 2 笔未配对成交（未配对数量 21.25）/);
  const details = notice.querySelector('details');
  assert.ok(details);
  assert.equal(details.open, false, 'Long explanations start collapsed');
  fireEvent.click(within(notice).getByText('查看排除原因'));
  assert.equal(details.open, true);
  const rows = within(notice).getAllByRole('listitem');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].querySelector('strong')?.textContent, 'MNQ', 'Symbol is the human-readable primary label');
  assert.equal(rows[0].querySelector('.exclusionHeading')?.textContent?.includes(opening.fillId), false);
  assert.ok(within(rows[0]).getByText('买入'));
  assert.ok(within(rows[1]).getByText('卖出'));
  assert.equal(field(rows[0], '成交数量'), '5.25', 'Full execution quantity remains separate from the remainder');
  assert.equal(field(rows[0], '未配对数量'), '1.25');
  assert.equal(field(rows[0], '成交价'), '20234.12500 USD', 'Price precision is not rounded to cents');
  assert.equal(field(rows[1], '成交价'), '0.000125 USD');
  assert.match(field(rows[0], '成交时间') ?? '', /2026-10-16 10:30:15 GMT-04:00 · America\/New_York/);
  assert.match(field(rows[1], '成交时间') ?? '', /2026-01-16 09:30:00 GMT-05:00 · America\/New_York/);
  assert.equal(field(rows[0], '策略'), '趋势策略');
  assert.equal(field(rows[0], '策略版本'), '7');
  assert.equal(field(rows[1], '策略版本'), 'release-2');
  assert.equal(field(rows[0], '订单 ID'), 'synthetic-order');
  assert.ok(within(rows[0]).getByText('成交 ID（fillId）：synthetic-opening-fill'));
  assert.ok(within(rows[0]).getByText(/可能仍未平仓，未配对本身不代表异常/));
  assert.ok(within(rows[1]).getByText(/没有足量可配对的开仓成交/));
  assert.equal(within(notice).queryByRole('alert'), null, 'Unmatched opening quantity is not treated as an error');
  for (let i = 0; i < 2; i += 1) {
    fireEvent.click(within(notice).getByText('查看排除原因')); assert.equal(details.open, false);
    fireEvent.click(within(notice).getByText('查看排除原因')); assert.equal(details.open, true);
  }
  assert.equal(view.getByText('完整交易轮次', { selector: 'span' }).nextElementSibling?.textContent, '3', 'Display enrichment does not change report metrics');
  fireEvent.click(view.getByRole('button', { name: '版本明细' }));
  let dialog = view.getByRole('dialog', { name: '趋势策略' });
  fireEvent.click(within(dialog).getByText('查看排除原因'));
  assert.equal(within(dialog).getAllByRole('listitem').length, 1, 'Strategy dialog renders only its own exclusions');
  assert.equal(field(within(dialog).getByRole('listitem'), '未配对数量'), '1.25');
  fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }));
  assert.equal(view.queryByRole('dialog'), null);
  fireEvent.click(view.getByRole('button', { name: '版本明细' }));
  dialog = view.getByRole('dialog', { name: '趋势策略' });
  assert.equal(dialog.querySelector('details')?.open, false, 'Reopened dialog has no stale expanded state');
  fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(view.queryByRole('dialog'), null);

  const calendar = render(<PeriodNavigator period={{ grain: 'month', anchorDate: '2026-10-16' }} onChange={() => {}} />);
  fireEvent.click(calendar.getByRole('button', { name: '选择日期' }));
  await act(async () => { await i18n.changeLanguage('en'); });
  assert.ok(calendar.getByRole('dialog', { name: 'Choose date' }));
  assert.ok(calendar.getByText('Mon'));
  assert.ok(view.getByRole('heading', { name: 'Scope and reconciliation' }));
  assert.ok(view.getByText('No PnL curve available'));
  assert.ok(view.getByText('View exclusion reasons'));
  assert.equal(view.getAllByText('Execution price').length, 2);
  assert.ok(view.getByRole('button', { name: 'Version details' }));
  assert.equal(view.queryByText('查看排除原因'), null);
  calendar.unmount();
  await act(async () => { await i18n.changeLanguage('zh'); });

  // Backward-compatible legacy payloads and null metadata never fabricate a strategy, price, or quantity.
  const legacy = { fillId: 'legacy-fill', reason: 'UNKNOWN_REASON', quantity: '4' };
  view.rerender(<AccountReport snapshot={{ ...snapshot, strategies: [], reportingScope: { ...scope, exclusions: [legacy] } }} />);
  const legacyRow = within(view.getByRole('status')).getByRole('listitem');
  assert.equal(legacyRow.querySelector('strong')?.textContent, '标的未提供');
  assert.ok(within(legacyRow).getByText('方向未提供'));
  assert.equal(field(legacyRow, '成交数量'), '—');
  assert.equal(field(legacyRow, '未配对数量'), '4');
  assert.equal(field(legacyRow, '成交价'), '—');
  assert.equal(field(legacyRow, '成交时间'), '未提供');
  assert.equal(within(legacyRow).queryByText('策略', { selector: 'dt' }), null);
  assert.equal(within(legacyRow).queryByText('策略版本', { selector: 'dt' }), null);
  assert.equal(within(legacyRow).queryByText('订单 ID', { selector: 'dt' }), null);
  assert.ok(within(legacyRow).getByText('原因代码：UNKNOWN_REASON'));
  assert.equal(legacyRow.textContent?.includes('undefined'), false);
  assert.equal(legacyRow.textContent?.includes('null'), false);

  const edgeRows: ReportExclusion[] = [
    { ...legacy, fillId: 'null-fields', symbol: null, side: null, at: null, fillQuantity: null, price: null, currency: null, orderId: null, strategyName: null, versionId: null },
    { ...legacy, fillId: 'no-time-zone', at: '2026-10-16T14:30:00', price: 'NaN', fillQuantity: '', side: 'UNRECOGNIZED' },
    { ...legacy, fillId: 'invalid-time', at: 'not-a-dateZ', reason: '__proto__', fillQuantity: '0', price: '0', versionId: 0 },
    { ...legacy, fillId: 'scientific-decimals', at: ' 2026-10-16T14:30:00+00:00 ', price: '1E-7', fillQuantity: '0.0000001', side: ' buy ' },
  ];
  view.rerender(<AccountReport snapshot={{ ...snapshot, strategies: [], reportingScope: { ...scope, exclusions: edgeRows } }} />);
  const renderedEdges = within(view.getByRole('status')).getAllByRole('listitem');
  assert.equal(field(renderedEdges[0], '成交价'), '—');
  assert.equal(field(renderedEdges[1], '成交时间'), '时间或时区未提供完整', 'Missing time zone is never guessed from browser locale');
  assert.equal(field(renderedEdges[1], '成交价'), '—');
  assert.equal(field(renderedEdges[2], '成交时间'), '时间格式不可用');
  assert.equal(field(renderedEdges[2], '成交数量'), '0');
  assert.equal(field(renderedEdges[2], '成交价'), '0');
  assert.equal(field(renderedEdges[2], '策略版本'), '0');
  assert.ok(within(renderedEdges[2]).getByText('原因代码：__proto__'));
  assert.equal(field(renderedEdges[3], '成交价'), '1E-7');
  assert.match(field(renderedEdges[3], '成交时间') ?? '', /10:30:00 GMT-04:00/);
  assert.ok(within(renderedEdges[3]).getByText('买入'));

  view.rerender(<AccountReport snapshot={{ ...snapshot, strategies: [], reportingScope: { ...scope, exclusions: [], hasMatchedTrades: false } }} />);
  assert.equal(view.queryByText('查看排除原因'), null, 'Empty exclusions do not render an empty disclosure');
  assert.ok(view.getByText('当前范围暂无配对成交，收益指标不可用。'));
  assert.equal(view.getByText('完整交易轮次', { selector: 'span' }).nextElementSibling?.textContent, '—');
  view.rerender(<AccountReport snapshot={{ ...snapshot, strategies: [], reportingScope: undefined }} />);
  assert.equal(view.queryByRole('status'), null, 'Non-PAPER legacy reports have no invented scope notice');
  assert.equal(requests, 0, 'Inspection, disclosure toggles and strategy drill-down make no additional requests');
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
}

import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { setLanguage } from '@i18n';
import { getPnLCalendarOverview } from '@services/pnlCalendarApi';
import PnLCalendarPage from './index';
// Actual Python calendar outputs from synthetic fills, without production data.
import mixed from './fixtures/mixed-round-segments.json';
import partial from './fixtures/partial-exit-zero-rounds.json';
import splitRound from './fixtures/round-100-split.json';
import { buildTradeDetailRows } from './tradeDetails';
const assert = (value: unknown, message: string): void => { if (!value) throw new Error(message); };
const originalDate = globalThis.Date;
globalThis.Date = new Proxy(Date, { construct: (target, args) => Reflect.construct(target, args.length ? args : ['2026-10-16T12:00:00Z']) });
let payload: unknown = mixed;
let tradePayload: unknown = {};
const hold = false;
const requests: { url: string; finish: (value: unknown) => void }[] = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input) => {
  const url = String(input);
  if (!url.includes('/pnl-calendar/overview') && !url.includes('/pnl-calendar/trades')) throw new Error(`Unexpected request: ${url}`);
  if (hold) return new Promise<Response>((resolve) => requests.push({ url, finish: value => resolve(new Response(JSON.stringify(value))) }));
  requests.push({ url, finish: () => undefined });
  return new Response(JSON.stringify(url.includes('/pnl-calendar/trades') ? tradePayload : payload));
};
// Chart.js needs a canvas context, but pixel rendering is outside these DOM tests.
// Preserve the actual chart components and their accessible titles/data lifecycle.
const originalContext = window.HTMLCanvasElement.prototype.getContext;
window.HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
  return new Proxy({ canvas: this, measureText: () => ({ width: 10 }), getLineDash: () => [] }, { get: (target, key) => key in target ? target[key as keyof typeof target] : () => undefined });
} as unknown as typeof originalContext;
const state = { auth: { token: 'dom-token', user: null }, system: { info: null }, account: { summary: null }, brokerRuntime: { profiles: [], activeProfileId: null as string | null } };
const testStore = configureStore({ reducer: (current = state, action) => action.type === 'test/profile'
  ? { ...current, brokerRuntime: { ...current.brokerRuntime, activeProfileId: String(action.payload) } } : current });
const mount = () => render(<Provider store={testStore}><PnLCalendarPage /></Provider>);

try {
  setLanguage('zh');
  const normalized = await getPnLCalendarOverview('counts-token');
  assert(normalized.stats.totalTrades === 3 && normalized.stats.matchedSegmentCount === 4, 'Stats preserve completed versus segment counts');
  assert(normalized.monthSummary.matchedSegmentCount === 4 && normalized.days[0].matchedSegmentCount === 4, 'Month/day preserve segment counts');
  assert(normalized.days[0].groups[0].side === 'Mixed' && normalized.days[0].groups[0].matchedSegmentCount === 4, 'Mixed side and group segments survive adapter');
  assert(normalized.stats.netPnl === mixed.stats.netPnl, 'Presentation does not change net accounting');

  // Optional metadata must distinguish old payloads and unknown values from zero.
  for (const value of [undefined, null, 0]) {
    payload = { ...mixed, stats: { ...mixed.stats, matchedSegmentCount: value }, month_summary: { ...mixed.month_summary, matchedSegmentCount: value }, days: mixed.days.map(day => ({ ...day, matchedSegmentCount: value, groups: day.groups.map(group => ({ ...group, matchedSegmentCount: value })) })) };
    const item = await getPnLCalendarOverview('optional-counts-token');
    assert(item.stats.matchedSegmentCount === value && item.monthSummary.matchedSegmentCount === value && item.days[0].matchedSegmentCount === value && item.days[0].groups[0].matchedSegmentCount === value, 'Optional/null/zero count remains exact at every level');
  }
  payload = mixed;
  let view = mount();
  await waitFor(() => assert(view.queryByText('完成交易数'), 'Completed trade card has explicit label'));
  assert(view.getByText('完成交易数').closest('article')?.textContent?.includes('3'), 'Card shows three completed trades');
  assert(view.getAllByTitle('匹配成交片段 4 段').length >= 2, 'Stats, month and day preserve four segment counts in tooltips');
  const grid = view.getByRole('grid');
  const [header, ...cells] = Array.from(grid.children);
  const tradeIndex = cells.indexOf(view.getByTitle('2026-10-15'));
  const headers = Array.from(header.children, (cell) => cell.textContent);
  assert(headers.join(',') === '周一,周二,周三,周四,周五,周汇总', 'The calendar shows five weekdays and a dedicated summary column');
  assert(headers[tradeIndex % 6] === '周四', 'October 15 must appear under Thursday');
  const weekSummary = cells[tradeIndex + 2];
  assert(weekSummary.querySelector('.weekSummaryMetaPrimary')?.textContent === '3 笔交易', 'The last cell shows the total for the same week');
  assert(within(weekSummary as HTMLElement).getByRole('button', { name: '创建周复盘' }), 'The weekly journal is available in the summary cell');
  fireEvent.click(view.getByTitle(mixed.days[0].date));
  const dialog = view.getByRole('dialog');
  assert(within(dialog).getByRole('columnheader', { name: '完成交易数' }) && within(dialog).getByRole('columnheader', { name: '匹配成交片段' }), 'Grouped table distinguishes completed trades from segments');
  fireEvent.click(within(dialog).getByRole('button', { name: '查看明细' }));
  assert(within(dialog).getByRole('heading', { name: /多空/ }), 'Mixed-direction symbol must not be mislabeled Short or Long');
  assert(dialog.querySelectorAll('.cellId').length === 4, 'Four matched segment rows remain visible');
  assert(dialog.textContent?.includes('完成交易 3 笔') && dialog.textContent.includes('匹配成交片段 4 段'), 'Detail header reconciles three completed trades and four rows');
  view.unmount();

  // Zero completed rounds is not empty when a partial close has one matched segment.
  payload = { ...partial, trades: [], days: partial.days.map(day => ({ ...day, trades: [], groups: day.groups.map(group => ({ ...group, trades: [] })) })) };
  tradePayload = { ...partial, date: partial.days[0].date, symbol: partial.days[0].groups[0].symbol, trades: partial.days[0].groups[0].trades };
  view = mount();
  await waitFor(() => assert(view.queryByTitle(partial.days[0].date), 'Zero-round partial exit remains clickable'));
  assert(view.getByText('完成交易数').closest('article')?.textContent?.includes('0'), 'Partial exit keeps actual zero completed rounds');
  assert(view.getAllByTitle('匹配成交片段 1 段').length >= 2, 'Partial exit preserves one segment in tooltips');
  fireEvent.click(view.getByTitle(partial.days[0].date));
  fireEvent.click(view.getByRole('button', { name: '查看明细' }));
  await waitFor(() => assert(view.baseElement.querySelectorAll('.cellId').length === 1, 'Zero-round partial exit loads its matched detail row'));
  assert(requests.some(request => request.url.includes('/pnl-calendar/trades?')), 'Zero-round detail uses lazy endpoint');
  view.unmount();

  payload = { ...mixed, days: mixed.days.map(day => ({ ...day, matchedSegmentCount: 0 })) };
  view = mount();
  await waitFor(() => assert(view.queryByTitle(mixed.days[0].date), 'Explicit zero additive metadata must not suppress existing completed-trade detail'));
  assert(view.getAllByTitle('匹配成交片段 0 段').length > 0, 'Explicit zero segment count remains inspectable rather than falling back');
  view.unmount();

  setLanguage('en'); payload = mixed; view = mount();
  await waitFor(() => assert(view.queryByText('Completed trades'), 'English completed count is explicit'));
  const dayCell = view.getByTitle(mixed.days[0].date);
  assert(dayCell.querySelector('.dayBadge')?.textContent === '3 trades', 'Daily badge uses the requested compact completed trade count');
  assert(dayCell.querySelector('.dayMetaPrimary')?.textContent === '1 symbols', 'Daily metadata only repeats the symbol count');
  assert(dayCell.querySelector('.dayMetaSecondary')?.textContent?.startsWith('WR '), 'Daily win rate uses WR');
  assert(!dayCell.textContent?.includes('Completed trades / symbols'), 'Daily cell no longer duplicates completed trade text');
  const summary = view.container.querySelector('.dayWeekSummary');
  assert(view.getByText('Weekly summary', { exact: true }), 'The English summary header is visible');
  assert(summary?.querySelector('.weekSummaryMetaPrimary')?.textContent?.endsWith(' trades'), 'Weekly count uses compact wording');
  fireEvent.click(dayCell);
  fireEvent.click(view.getByRole('button', { name: 'View details' }));
  assert(view.getByRole('heading', { name: /Mixed/ }) && view.getAllByText('4 matched execution segments').length > 0, 'English mixed side and segment labels render');
  view.unmount();
  // BUG235: daily detail groups canonical rounds, including the lazy endpoint.
  const roundTrades = mixed.days[0].groups[0].trades.map((trade, index) => ({
    ...trade, RoundTripID: index === 1 || index === 2 ? 'opaque-round-middle' : `opaque-round-${index}`,
    RoundTripOpenDateTime: trade.OpenDateTime, RoundTripCloseDateTime: trade.DateTime,
    RoundTripCompleted: true,
  }));
  payload = { ...mixed, days: mixed.days.map(day => ({ ...day, trades: [], groups: day.groups.map(group => ({ ...group, trades: [] })) })) };
  tradePayload = { date: mixed.days[0].date, symbol: mixed.days[0].groups[0].symbol, trades: roundTrades };
  view = mount();
  await waitFor(() => assert(view.queryByTitle(mixed.days[0].date), 'Round fixture loads'));
  fireEvent.click(view.getByTitle(mixed.days[0].date));
  fireEvent.click(view.getByRole('button', { name: 'View details' }));
  await waitFor(() => assert(view.baseElement.querySelectorAll('.cellId').length === 3, 'Four matched rows render three canonical trades'));
  assert(view.getAllByText('Completed trade', { exact: true }).length === 3, 'Rows explicitly represent completed trades');
  assert(view.getByText('2 matched segments · this day'), 'Merged daily row keeps segment evidence');
  view.unmount();

  payload = { ...partial, days: partial.days.map(day => ({ ...day, groups: day.groups.map(group => ({ ...group, trades: group.trades.map(trade => ({ ...trade, RoundTripID: 'open-round', RoundTripCompleted: false })) })) })) };
  view = mount();
  await waitFor(() => assert(view.queryByTitle(partial.days[0].date), 'Partial round remains selectable'));
  fireEvent.click(view.getByTitle(partial.days[0].date));
  fireEvent.click(view.getByRole('button', { name: 'View details' }));
  assert(view.getByText('Partial realization') && view.baseElement.querySelectorAll('.cellId').length === 1, 'Partial realization remains a row, not a completed count');
  view.unmount();
  // Actual Python service/API output, not a separately invented frontend contract.
  payload = splitRound;
  const realOutput = await getPnLCalendarOverview('round-fixture-token');
  const [combined] = buildTradeDetailRows(realOutput.days[0].groups[0].trades);
  assert(combined.Quantity === 100 && combined.Commission === 2 && combined.GrossPnlRealized === 180 && combined.FifoPnlRealized === 178, 'Actual backend identity and all amounts survive API normalization');
  for (const lazy of [false, true]) {
    payload = lazy ? { ...splitRound, days: splitRound.days.map(day => ({ ...day, trades: [], groups: day.groups.map(group => ({ ...group, trades: [] })) })) } : splitRound;
    tradePayload = { date: splitRound.days[0].date, symbol: 'QQQ', trades: splitRound.trades };
    view = mount();
    await waitFor(() => assert(view.queryByTitle(splitRound.days[0].date), 'Backend split round day loads'));
    fireEvent.click(view.getByTitle(splitRound.days[0].date));
    fireEvent.click(view.getByRole('button', { name: 'View details' }));
    await waitFor(() => assert(view.baseElement.querySelectorAll('.cellId').length === 1, '100-share backend trade renders one detail row'));
    const cells = view.baseElement.querySelector('.cellId')!.parentElement!.querySelectorAll('td');
    assert(cells[6].textContent === '100' && cells[8].textContent?.includes('178'), 'Actual DOM quantity and net PnL match service totals');
    assert(view.getByText('3 matched segments · this day'), 'Three broker allocations remain explicit evidence');
    view.unmount();
  }
  console.log('Completed trades versus matched segments DOM/API regression passed');
} finally { cleanup(); globalThis.Date = originalDate; globalThis.fetch = originalFetch; window.HTMLCanvasElement.prototype.getContext = originalContext; }

import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import i18n from '@i18n';
import CombinationReports from './CombinationReports';
import type { Combination, CombinationDay } from './reportsApi';

const assert = (value: unknown, message: string): void => { if (!value) throw new Error(message); };
const originalFetch = globalThis.fetch;
const originalLanguage = i18n.language;
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const combination: Combination = {
  comboId: 'combo/one', screenerId: 's', screenerName: 'Paged history', packageId: 1,
  strategyName: 'Frozen', versionLabel: 'v1', autoUpdate: false, autoUpdateAvailable: true,
  revision: 1, dataState: 'COMPLETE', lifetimeBacktestDays: 23, completeDays: 23, targetDays: 23,
  historyStart: '2026-10-09', targetDate: '2026-10-31', updatedAt: '2026-11-01T00:00:00Z',
  days: [{ date: 'embedded-summary-only', state: 'COMPLETE', reason: null }],
  netRealizedPnl: '230', grossRealizedPnl: '230', fees: '0', tradeCount: 23, winRate: 1,
  currency: 'USD', profitFactor: null,
};
const other = { ...combination, comboId: 'second', screenerName: 'Second history' };
let total = 23;
let holdDays = false;
let dayReason: string | null = null;
let writes = 0;
const reads: Array<{ page: number; comboId: string; signal?: AbortSignal | null; finish: (value: Response) => void }> = [];
const pageResult = (page: number) => ({
  items: Array.from({ length: total }, (_, index): CombinationDay => ({
    date: `2026-10-${String(31 - index).padStart(2, '0')}`, state: 'COMPLETE', reason: dayReason,
    tradeCount: 1, netRealizedPnl: '10',
  })).slice((page - 1) * 10, page * 10),
  page, pageSize: 10, total,
});
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input), 'http://localhost');
  if (url.pathname.endsWith('/days')) {
    const page = Number(url.searchParams.get('page'));
    assert(url.searchParams.get('page_size') === '10', 'Every request explicitly asks the backend for ten rows');
    return new Promise<Response>(finish => {
      reads.push({ page, comboId: decodeURIComponent(url.pathname.split('/').slice(-2)[0] ?? ''), signal: init?.signal, finish });
      if (!holdDays) finish(response(pageResult(page)));
    });
  }
  if (init?.method === 'POST') {
    writes++;
    return response({ comboId: combination.comboId, eligibleDays: 23, skipped: [], jobs: [], reused: false });
  }
  return response({ items: [combination, other] });
};
try {
  await i18n.changeLanguage('en');
  const view = render(<CombinationReports token="test" />);
  await waitFor(() => assert(view.queryByText('Paged history'), 'List loads'));
  assert(reads.length === 0, 'Closed reports do not load detail pages');
  const open = () => fireEvent.click(view.getAllByRole('button', { name: 'View report' })[0]);
  const detail = () => within(view.getByRole('region', { name: 'Historical sessions' }));
  const next = () => fireEvent.click(detail().getByRole('button', { name: 'Next page' }));
  const previous = () => fireEvent.click(detail().getByRole('button', { name: 'Previous page' }));
  open();
  await waitFor(() => assert(detail().queryByText('2026-10-31'), 'First backend page loads'));
  assert(reads[0].comboId === combination.comboId, 'Combination identifier is safely encoded');
  assert(detail().getAllByRole('row').length === 11, 'Exactly ten backend records, plus header, render');
  assert(detail().getAllByRole('row')[1].textContent?.startsWith('2026-10-31'), 'Backend date-descending order is preserved');
  assert(!view.queryByText('embedded-summary-only'), 'Embedded summary days never supply the detail table');
  assert((detail().getByRole('button', { name: 'Previous page' }) as HTMLButtonElement).disabled, 'First-page boundary');
  assert(view.getByRole('dialog').textContent?.includes('230.00'), 'All-history metrics stay unchanged by pagination');
  next(); next();
  await waitFor(() => assert(detail().queryByText('2026-10-21'), 'Second page fetched'));
  assert(reads.length === 2 && reads[1].page === 2, 'Repeated next clicks cannot skip a page or duplicate requests');
  assert(!detail().queryByText('2026-10-31'), 'Previous page rows are replaced, not appended');
  next();
  await waitFor(() => assert(detail().queryByText('2026-10-11'), 'Last page fetched'));
  assert(detail().getAllByRole('row').length === 4, 'Short final page shows only three server records');
  assert((detail().getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled, 'Last-page boundary');
  previous();
  await waitFor(() => assert(detail().queryByText('2026-10-21'), 'Previous page uses a backend request'));

  holdDays = true;
  fireEvent.click(detail().getByRole('button', { name: 'Refresh history' }));
  const failedRead = reads[reads.length - 1]!;
  assert(failedRead.page === 2, 'Manual refresh preserves current page');
  await act(async () => failedRead.finish(response({ detail: 'History unavailable' }, 503)));
  assert(detail().getByRole('alert').textContent?.includes('History unavailable'), 'Page failures are visible and retryable');
  assert(!detail().queryByText('2026-10-21'), 'Failed read cannot present old rows as a successful fresh page');
  holdDays = false;
  fireEvent.click(detail().getByRole('button', { name: 'Retry' }));
  await waitFor(() => assert(detail().queryByText('2026-10-21'), 'Retry fetches same page successfully'));

  holdDays = true;
  next();
  const closedRead = reads[reads.length - 1]!;
  fireEvent.keyDown(window, { key: 'Escape' });
  assert(!view.queryByRole('dialog') && closedRead.signal?.aborted, 'Close dismisses report and aborts pending page');
  holdDays = false;
  open();
  await waitFor(() => assert(detail().queryByText('2026-10-31'), 'Reopening resets to the first backend page'));
  await act(async () => closedRead.finish(response(pageResult(3))));
  assert(detail().queryByText('2026-10-31') && !detail().queryByText('2026-10-11'), 'Late response after close cannot overwrite reopened report');

  next();
  await waitFor(() => assert(detail().queryByText('2026-10-21'), 'Restored second page'));
  const beforeCalculate = reads.length;
  fireEvent.click(view.getByRole('button', { name: 'Calculate / Update history' }));
  await waitFor(() => assert(reads.length === beforeCalculate + 1, 'Calculation without inline snapshot refreshes detail'));
  assert(writes === 1 && reads[reads.length - 1]?.page === 2, 'Calculation rereads current page without changing pagination');

  const beforePush = reads.length;
  for (let revision = 2; revision <= 101; revision++) {
    view.rerender(<CombinationReports token="test" updates={[{ ...combination, revision }]} />);
  }
  await waitFor(() => assert(reads.length === beforePush + 1, 'One hundred push revisions coalesce into one detail read'));
  assert(reads[reads.length - 1]?.page === 2, 'Push refresh keeps current page');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 180)); });
  assert(reads.length === beforePush + 1, 'No repeated timer or polling request follows coalesced refresh');
  view.rerender(<CombinationReports token="test" updates={[{ ...combination, revision: 2 }]} />);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 120)); });
  assert(reads.length === beforePush + 1, 'Older revisions do not invalidate current detail');

  holdDays = true;
  fireEvent.click(detail().getByRole('button', { name: 'Refresh history' }));
  const staleRefresh = reads[reads.length - 1]!;
  view.rerender(<CombinationReports token="test" refreshVersion={1} updates={[{ ...combination, revision: 101 }]} />);
  const currentRefresh = reads[reads.length - 1]!;
  assert(staleRefresh.signal?.aborted && currentRefresh !== staleRefresh, 'New refresh invalidates old in-flight request');
  dayReason = 'fresh-page-result';
  await act(async () => currentRefresh.finish(response(pageResult(2))));
  await act(async () => staleRefresh.finish(response({ ...pageResult(2), items: [{ date: 'stale-page-result', state: 'FAILED', reason: null }] })));
  assert(detail().queryAllByText('fresh-page-result').length === 10 && !detail().queryByText('stale-page-result'), 'Out-of-order responses cannot overwrite latest page');

  holdDays = false; dayReason = null; total = 4;
  fireEvent.click(detail().getByRole('button', { name: 'Refresh history' }));
  await waitFor(() => assert(detail().queryByText('Page 1 of 1 · 4 sessions · 10 per page'), 'Shrinking history clamps page then reads it from backend'));
  assert(reads[reads.length - 2]?.page === 2 && reads[reads.length - 1]?.page === 1, 'Clamping makes an authoritative request, not a client slice');
  total = 0;
  fireEvent.click(detail().getByRole('button', { name: 'Refresh history' }));
  await waitFor(() => assert(detail().queryByText('No historical sessions yet'), 'Empty response has an explicit state'));
  assert(detail().queryByText('Page 1 of 1 · 0 sessions · 10 per page'), 'Empty history has stable page boundaries');

  await act(async () => { await i18n.changeLanguage('zh'); });
  assert(view.queryByRole('navigation', { name: '历史明细分页' }), 'Pagination labels react to locale changes');
  await act(async () => { await i18n.changeLanguage('en'); });
  holdDays = true;
  fireEvent.click(detail().getByRole('button', { name: 'Refresh history' }));
  const otherPending = reads[reads.length - 1]!;
  fireEvent.keyDown(window, { key: 'Escape' });
  total = 1; holdDays = false;
  fireEvent.click(view.getAllByRole('button', { name: 'View report' })[1]);
  await waitFor(() => assert(reads[reads.length - 1]?.comboId === 'second' && detail().queryByText('2026-10-31'), 'Switching report requests its own first page'));
  await act(async () => otherPending.finish(response({ ...pageResult(1), items: [{ date: 'wrong-combination', state: 'FAILED', reason: null }] })));
  assert(!detail().queryByText('wrong-combination'), 'Old combination response cannot contaminate another report');
} finally {
  cleanup(); globalThis.fetch = originalFetch; await i18n.changeLanguage(originalLanguage);
}
console.log('Backend pagination, descending rows, clamping, repeat/close/reopen and refresh races passed');

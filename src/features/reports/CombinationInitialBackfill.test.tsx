import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import CombinationReports from './CombinationReports';
import type { Combination } from './reportsApi';

const assert = (value: unknown, message: string): void => { if (!value) throw new Error(message); };
const originalFetch = globalThis.fetch;
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let combination: Combination = {
  comboId: 'initial-combo', screenerId: 'screener', screenerName: 'Historical screener', packageId: 1,
  strategyName: 'Frozen strategy', versionLabel: 'v6-frozen', autoUpdate: false, autoUpdateAvailable: true,
  revision: 3, dataState: 'NEW', lifetimeBacktestDays: 0, completeDays: 0, targetDays: 0,
  historyStart: null, targetDate: null, updatedAt: '2026-10-17T00:00:00Z', days: [],
  netRealizedPnl: null, grossRealizedPnl: null, fees: null, tradeCount: 0, winRate: null,
  currency: 'USD', profitFactor: null,
};
const pending: Array<{ url: string; body: Record<string, unknown>; finish: (result: Response) => void }> = [];
let deferList = false;
let finishList: ((result: Response) => void) | undefined;
globalThis.fetch = async (input, init) => {
  if (init?.method && init.method !== 'GET') return new Promise<Response>(finish => pending.push({ url: String(input), body: JSON.parse(String(init.body)), finish }));
  if (deferList) return new Promise<Response>(finish => { finishList = finish; });
  return response({ items: [combination] });
};
try {
  const view = render(<CombinationReports token="test-report-token" />);
  await waitFor(() => assert(view.queryByText('Historical screener'), 'New combination loads'));
  fireEvent.click(view.getByRole('button', { name: '查看报告' }));
  const start = view.getByLabelText('开始日期（纽约）');
  const end = view.getByLabelText('结束日期（纽约）');
  const submit = () => view.getByRole('button', { name: '回填历史区间' }) as HTMLButtonElement;
  assert(submit().disabled && pending.length === 0, 'Opening history form cannot execute without explicit dates');
  assert(view.queryByText(/冻结策略版本：v6-frozen/), 'Frozen execution version is disclosed');
  assert(view.queryByText(/America\/New_York/), 'New York exchange calendar is disclosed');
  assert(view.queryByText(/不会重建从未记录的动态扫描名单/), 'Historical evidence requirements are disclosed');
  assert(view.queryByText(/从历史入选时刻计分至该交易日收盘/), 'Causal selection-to-close scoring boundary is disclosed');
  assert(view.queryByText(/预热数据仅用于指标和状态初始化/), 'Warmup is separated from measured performance');
  assert(view.queryByText(/收市后自动更新仍为关闭/), 'Independent one-time action keeps daily automation off');
  fireEvent.change(start, { target: { value: '2025-01-01' } });
  fireEvent.change(end, { target: { value: '2026-01-02' } });
  assert(submit().disabled, 'Oversized history cannot be submitted');
  fireEvent.change(start, { target: { value: '2026-10-16' } });
  fireEvent.change(end, { target: { value: '2026-10-15' } });
  assert(submit().disabled, 'Reversed history cannot be submitted');
  fireEvent.change(end, { target: { value: '2026-10-16' } });
  assert(!submit().disabled, 'One closed historical session can be submitted with autoUpdate off');
  fireEvent.keyDown(window, { key: 'Escape' });
  assert(!view.queryByRole('dialog') && pending.length === 0, 'Cancelling before submission issues no historical execution');
  fireEvent.click(view.getByRole('button', { name: '查看报告' }));
  assert((view.getByLabelText('开始日期（纽约）') as HTMLInputElement).value === '2026-10-16', 'Reopening the same report preserves the explicit date selection');
  fireEvent.click(submit());
  fireEvent.click(view.getByRole('button', { name: '正在提交历史回填…' }));
  fireEvent.keyDown(window, { key: 'Escape' });
  assert(pending.length === 1 && view.queryByRole('dialog'), 'Repeated clicks and dismissal do not duplicate or hide pending execution');
  assert(pending[0].url.endsWith('/combinations/initial-combo/backfill'), 'Explicit backfill uses dedicated endpoint');
  assert(pending[0].body.startDate === '2026-10-16' && pending[0].body.endDate === '2026-10-16' && pending[0].body.expectedRevision === 3, 'Requested date bounds and frozen revision are sent');
  assert(!('autoUpdate' in pending[0].body), 'Backfill never changes automatic updates');
  const firstId = pending[0].body.requestId;
  await act(async () => pending[0].finish(response({ detail: 'Historical data unavailable' }, 503)));
  assert(view.getByRole('dialog', { name: '历史回填失败' }).textContent?.includes('Historical data unavailable'), 'Real server error remains visible');
  fireEvent.keyDown(window, { key: 'Escape' });
  assert(view.queryByRole('dialog') && (view.getByLabelText('开始日期（纽约）') as HTMLInputElement).value === '2026-10-16', 'Error dismissal retains report and date range');
  fireEvent.click(submit());
  assert(pending[1].body.requestId === firstId && pending[1].body.expectedRevision === 3, 'Uncertain request retry preserves exact idempotent intent');
  deferList = true;
  combination = { ...combination, revision: 4 };
  await act(async () => pending[1].finish(response({ detail: 'Revision changed' }, 409)));
  fireEvent.click(view.getByRole('button', { name: '返回报告' }));
  assert(submit().disabled, 'Conflict requires authoritative refresh before another submission');
  await waitFor(() => assert(Boolean(finishList), 'Conflict triggers list refresh'));
  await act(async () => finishList?.(response({ detail: 'Refresh unavailable' }, 503)));
  assert(submit().disabled && view.getByRole('dialog').textContent?.includes('Refresh unavailable'), 'Failed refresh does not allow stale execution');
  fireEvent.click(view.getByRole('button', { name: '重试加载报告' }));
  deferList = false;
  await act(async () => finishList?.(response({ items: [combination] })));
  await waitFor(() => assert(!submit().disabled, 'Successful refresh releases revision guard'));
  fireEvent.click(submit());
  assert(pending[2].body.requestId !== firstId && pending[2].body.expectedRevision === 4, 'Fresh explicit intent uses authoritative revision');
  combination = { ...combination, dataState: 'QUEUED', targetDays: 1, historyStart: '2026-10-16', targetDate: '2026-10-16', days: [{ date: '2026-10-16', state: 'QUEUED', reason: null, jobId: 'real-historical-job' }] };
  await act(async () => pending[2].finish(response({ comboId: combination.comboId, startDate: '2026-10-16', endDate: '2026-10-16', reused: false, jobs: [{ sessionDate: '2026-10-16', state: 'QUEUED', jobId: 'real-historical-job' }] })));
  await waitFor(() => assert(view.queryByText('real-historical-job'), 'Server job identity is visible in report rows'));
  assert(!view.queryByRole('button', { name: '回填历史区间' }), 'Accepted backfill removes initial-only action');
  assert(view.getByRole('button', { name: '重新检查输入' }).classList.contains('secondaryButton'), 'Portaled recheck button retains explicit console styling');
  await waitFor(() => assert(view.queryByRole('checkbox'), 'Authoritative report refresh completes'));
  assert(!(view.getByRole('checkbox') as HTMLInputElement).checked, 'Accepted backfill preserves autoUpdate off');
  combination = { ...combination, dataState: 'FAILED', days: [{ date: '2026-10-16', state: 'FAILED', reason: 'MISSING_HISTORY', jobId: 'real-historical-job' }] };
  view.rerender(<CombinationReports token="test-report-token" refreshVersion={1} />);
  await waitFor(() => assert(view.queryByText('MISSING_HISTORY'), 'Report event refresh reveals actual terminal job error'));
  assert(view.queryByText('real-historical-job'), 'Real job identity remains visible after event refresh');
  assert(!view.queryByLabelText('开始日期（纽约）'), 'Existing target days can never re-open initial backfill');
  combination = { ...combination, dataState: 'RUNNING', days: [{ date: '2026-10-16', state: 'RUNNING', reason: null, jobId: 'real-historical-job' }] };
  view.rerender(<CombinationReports token="test-report-token" refreshVersion={2} />);
  await waitFor(() => assert(view.queryAllByText('计算中').length > 0, 'Running job follows pushed report revision'));
  combination = { ...combination, dataState: 'FAILED', days: [{ date: '2026-10-16', state: 'FAILED', reason: 'POLLED_FAILURE', jobId: 'real-historical-job' }] };
  view.rerender(<CombinationReports token="test-report-token" refreshVersion={3} />);
  await waitFor(() => assert(view.queryByText('POLLED_FAILURE'), 'Pushed revision reveals terminal job status'));
  combination = { ...combination, dataState: 'NEW' };
  view.rerender(<CombinationReports token="test-report-token" refreshVersion={4} />);
  await waitFor(() => assert(view.queryByText('尚未回填'), 'Legacy NEW state with existing target refreshes'));
  assert(!view.queryByRole('button', { name: '回填历史区间' }), 'Legacy NEW state cannot override existing target-day protection');
  cleanup();
  combination = { ...combination, dataState: 'NEW', targetDays: 0, days: [], autoUpdateAvailable: false };
  const unsupported = render(<CombinationReports token="test-report-token" />);
  await waitFor(() => assert(unsupported.queryByText('Historical screener'), 'Unsupported combination loads'));
  fireEvent.click(unsupported.getByRole('button', { name: '查看报告' }));
  fireEvent.change(unsupported.getByLabelText('开始日期（纽约）'), { target: { value: '2026-10-16' } });
  fireEvent.change(unsupported.getByLabelText('结束日期（纽约）'), { target: { value: '2026-10-16' } });
  assert((unsupported.getByRole('button', { name: '回填历史区间' }) as HTMLButtonElement).disabled, 'Unsupported replay fails closed independently of date validity');
  assert(pending.length === 3, 'Only explicit valid historical intents issue writes');
} finally { cleanup(); globalThis.fetch = originalFetch; }
console.log('Combination initial backfill lifecycle regression passed');

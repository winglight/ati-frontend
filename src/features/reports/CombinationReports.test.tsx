import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import CombinationReports from './CombinationReports';
import type { Combination } from './reportsApi';

const assert = (value: unknown, message: string): void => { if (!value) throw new Error(message); };
const originalFetch = globalThis.fetch;
const combination: Combination = {
  comboId: 'test-combo', screenerId: 'test-screener', screenerName: 'Momentum', packageId: 1,
  strategyName: 'Frozen strategy', versionLabel: 'v6', autoUpdate: false, autoUpdateAvailable: false,
  revision: 1, dataState: 'NEW', lifetimeBacktestDays: 0, completeDays: 0, targetDays: 0,
  historyStart: null, targetDate: null, updatedAt: '2026-10-17T00:00:00Z',
  netRealizedPnl: null, grossRealizedPnl: null, fees: null, tradeCount: 0, winRate: null,
  currency: 'USD', profitFactor: null,
};
let writes = 0;
let deferList = false;
let finishList: ((response: Response) => void) | undefined;
let finishReplan: ((response: Response) => void) | undefined;
let supported = false;
let deferPreview = false;
let deferCreate = false;
let finishCreate: ((response: Response) => void) | undefined;
let finishPreview: ((response: Response) => void) | undefined;
const bodies: Record<string, unknown>[] = [];
globalThis.fetch = async (input, init) => {
  if (String(input).includes('/days?')) return new Response(JSON.stringify({items:combination.days??[],page:1,pageSize:10,total:combination.days?.length??0}));
  if (init?.method && init.method !== 'GET') {
    writes += 1; bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    if (String(input).endsWith('/calculate')) return new Promise<Response>(resolve => { finishReplan = resolve; });
    if (init.method === 'PATCH') return new Response(JSON.stringify({ ...combination, autoUpdate: false, revision:++combination.revision }));
    if (deferPreview && String(input).endsWith('/preview')) return new Promise<Response>(resolve => { finishPreview = resolve; });
    if (deferCreate && !String(input).endsWith('/preview')) return new Promise<Response>(resolve => { finishCreate = resolve; });
    return new Response(JSON.stringify(String(input).endsWith('/preview') ? { snapshotToken: 'frozen-token' } : { combination, created: true }));
  }
  if(deferList && String(input).endsWith('/combinations')) return new Promise<Response>(resolve=>{finishList=resolve;});
  const data = String(input).endsWith('/options')
    ? { screeners: [{ screenerId: 'test-screener', name: 'Momentum' }], strategies: [{ packageId: 1, name: 'Frozen strategy', versionLabel: 'v6', ...(supported ? { autoUpdateAvailable: true } : {}) }, { packageId: 2, name: 'Unsupported strategy', versionLabel: 'v2', autoUpdateAvailable: false, autoUpdateUnavailableReason: 'Unsupported external dependency' }] }
    : { items: [combination] };
  return new Response(JSON.stringify(data));
};
try {
  const view = render(<CombinationReports token="test-report-token" />);
  await waitFor(() => assert(view.queryByText('Momentum'), 'Combination list loads'));
  const search = view.getByRole('searchbox', { name: '搜索组合' });
  assert(search.classList.contains('searchInput'), 'Search uses console-themed input styling');
  assert(view.container.querySelector('.tablePanel'), 'Wide table has its own overflow container');
  fireEvent.change(search, { target: { value: 'missing' } });
  assert(view.queryByText('没有匹配的组合'), 'Search updates without submitting or reloading');
  fireEvent.change(search, { target: { value: 'FROZEN' } });
  assert(view.queryByText('Momentum'), 'Case-insensitive strategy filtering works');
  const toggle = view.getByRole('checkbox');
  assert((toggle as HTMLInputElement).disabled, 'Unavailable execution cannot be enabled');
  fireEvent.click(toggle);
  assert(writes === 0, 'Inspection and unsupported toggle do not send writes');
  fireEvent.click(view.getByRole('button', { name: '＋ 新建组合' }));
  await waitFor(() => assert(view.queryByRole('option', { name: 'Frozen strategy · v6' }), 'Frozen version is visible in creation form'));
  assert(view.getByText(/策略发布版本和执行默认配置在创建时冻结/), 'Snapshot boundary remains disclosed');
  assert(writes === 0, 'Opening creation form does not create or execute a combination');
  assert((view.getByRole('checkbox', { name: '收市后自动更新' }) as HTMLInputElement).disabled, 'Old options API without capabilities fails closed');
  cleanup(); supported = true;
  const ready = render(<CombinationReports token="test-report-token" />);
  await waitFor(() => assert(ready.queryByText('Momentum'), 'Second list loads'));
  fireEvent.click(ready.getByRole('button', { name: '＋ 新建组合' }));
  await waitFor(() => assert(ready.queryByRole('option', { name: 'Frozen strategy · v6' }), 'Supported options load'));
  const auto = ready.getByRole('checkbox', { name: '收市后自动更新' }) as HTMLInputElement;
  assert(!auto.disabled && !auto.checked, 'Proven capability enables explicit opt-in only');
  fireEvent.click(auto); assert(auto.checked, 'User can opt into supported daily updates');
  const strategy = ready.getByLabelText('策略');
  fireEvent.change(strategy, { target: { value: '2' } });
  assert(auto.disabled && !auto.checked, 'Changing to unsupported strategy clears the opt-in');
  assert(ready.queryByText('Unsupported external dependency'), 'Unsupported reason remains visible');
  fireEvent.change(strategy, { target: { value: '1' } });
  assert(!auto.disabled && !auto.checked, 'Returning to supported strategy does not restore hidden opt-in');
  fireEvent.click(auto);
  fireEvent.click(ready.getByRole('button', { name: '创建组合' }));
  await waitFor(() => assert(bodies.length === 2, 'Preview and create requests complete'));
  assert(bodies.every(body => body.autoUpdate === true && body.packageId === 1), 'Chosen capability and strategy are sent consistently');
  assert(bodies[1].snapshotToken === 'frozen-token', 'Create retains preview snapshot contract');
  await waitFor(() => assert(!ready.queryByRole('dialog', { name: '新建 Screener × 策略组合' }), 'Successful creation closes create dialog'));
  fireEvent.click(ready.getByRole('button', { name: '＋ 新建组合' }));
  await waitFor(() => assert(ready.queryByRole('option', { name: 'Frozen strategy · v6' }), 'Reopened options load'));
  assert(!(ready.getByRole('checkbox', { name: '收市后自动更新' }) as HTMLInputElement).checked, 'Reopening starts with explicit opt-in cleared');
  deferPreview = true;
  const beforeRetry = writes;
  fireEvent.click(ready.getByRole('button', { name: '创建组合' }));
  assert(ready.queryByRole('dialog', { name: '新建 Screener × 策略组合' }), 'Dialog stays open while preview is pending');
  fireEvent.click(ready.getByRole('button', { name: '保存中…' }));
  assert(writes === beforeRetry + 1, 'Repeated clicks cannot submit a second preview');
  await act(async () => finishPreview?.(new Response(JSON.stringify({ detail: 'Snapshot unavailable' }), { status: 503 })));
  assert(ready.queryByText('新建 Screener × 策略组合'), 'Failed preview preserves the form');
  assert(ready.getByRole('alert').textContent === 'Snapshot unavailable', 'Failure is visible for retry');
  fireEvent.click(ready.getByRole('button', { name:'返回修改' }));
  assert(ready.getByRole('button', { name: '创建组合' }), 'Failure releases submission lock');
  deferPreview = false; deferCreate = true;
  const beforeCreate = writes;
  fireEvent.click(ready.getByRole('button', { name: '创建组合' }));
  await waitFor(() => assert(Boolean(finishCreate), 'Create request is pending after successful preview'));
  assert(ready.queryByRole('dialog', { name: '新建 Screener × 策略组合' }), 'Dialog stays open through pending create');
  fireEvent.click(ready.getByRole('button', { name: '保存中…' }));
  assert(writes === beforeCreate + 2, 'Pending create blocks a duplicate preview/create pair');
  await act(async () => finishCreate?.(new Response(JSON.stringify({ detail: 'Capability changed' }), { status: 409 })));
  assert(ready.getByRole('alert').textContent === 'Capability changed', 'Create rejection stays visible in the error dialog');
  fireEvent.click(ready.getByRole('button', { name:'返回修改' }));
  assert((ready.getByLabelText('策略') as HTMLSelectElement).value === '1', 'Failed create retains selected strategy');
  deferCreate = false;
  fireEvent.click(ready.getByRole('button', { name: '创建组合' }));
  await waitFor(() => assert(!ready.queryByRole('dialog', { name: '新建 Screener × 策略组合' }), 'Retry succeeds and closes only after create response'));
  cleanup(); combination.autoUpdate = true;
  const unavailable = render(<CombinationReports token="test-report-token" />);
  await waitFor(() => assert(unavailable.queryByText('Momentum'), 'Previously enabled combination loads'));
  const disableAuto = unavailable.getByRole('checkbox') as HTMLInputElement;
  assert(!disableAuto.disabled && disableAuto.checked, 'Lost capability still permits stopping updates');
  fireEvent.click(disableAuto);
  await waitFor(() => assert(!disableAuto.checked, 'Stopping updates succeeds without replay capability'));
  assert(bodies[bodies.length - 1].autoUpdate === false, 'Disabling sends false, never an execution request');
  assert(disableAuto.disabled, 'Unavailable combination cannot be re-enabled');
  fireEvent.click(unavailable.getByRole('button', { name: '查看报告' }));
  assert(unavailable.queryByRole('dialog'), 'Report remains inspectable');
  combination.revision += 1;
  combination.strategyName = 'verified-refresh-version';
  combination.priceView = 'provider-unspecified';
  combination.lifetimeBacktestDays = 1;
  combination.completeDays = 1;
  combination.targetDays = 1;
  combination.dataState = 'COMPLETE';
  unavailable.rerender(<CombinationReports token="test-report-token" refreshVersion={1} />);
  await waitFor(() => assert(unavailable.getByRole('dialog').textContent?.includes('verified-refresh-version'), 'Report event reload updates the already open report without closing it'));
  assert(unavailable.queryByRole('dialog'), 'Background refresh preserves the open report');
  assert(!unavailable.queryByText(/行情价格口径/), 'Requested static price-view text is removed');
  combination.revision += 1;
  combination.autoUpdateAvailable = true;
  combination.days = [{ date:'2026-10-16', state:'COMPLETE', reason:null }];
  unavailable.rerender(<CombinationReports token="test-report-token" refreshVersion={2} />);
  await waitFor(() => assert(unavailable.queryByRole('button', { name:'计算 / 更新历史' }), 'Existing target day exposes explicit recheck'));
  const recheck = unavailable.getByRole('button', { name:'计算 / 更新历史' });
  const beforeReplan = writes;
  recheck.focus(); fireEvent.click(recheck); fireEvent.click(recheck);
  await waitFor(() => assert(Boolean(finishReplan), 'Single-day replan request starts'));
  assert(writes === beforeReplan + 1, 'Repeated recheck clicks cannot create duplicate requests');
  const firstIntent = bodies[bodies.length - 1];
  await act(async () => finishReplan?.(new Response(JSON.stringify({ detail:'Input source unavailable' }), { status:503 })));
  assert(unavailable.getByRole('dialog', { name:'历史计算失败' }).textContent?.includes('Input source unavailable'), 'Replan failure opens the system error dialog');
  fireEvent.keyDown(window, { key:'Escape' });
  assert(!unavailable.queryByRole('dialog', { name:'历史计算失败' }) && unavailable.queryByRole('dialog'), 'Escape closes only replan error and preserves report');
  const retryWrites = writes;
  fireEvent.click(unavailable.getByRole('button', { name:'计算 / 更新历史' }));
  await waitFor(() => assert(writes === retryWrites + 1, 'Unknown receipt retries the original calculation after checking status'));
  assert(bodies[bodies.length - 1].requestId === firstIntent.requestId, 'Network/server retry reuses the same idempotent intent');
  await act(async () => finishReplan?.(new Response(JSON.stringify({comboId:combination.comboId,eligibleDays:1,skipped:[],jobs:[],reused:true}))));
  await waitFor(() => assert(!(unavailable.getByRole('button', { name:'计算 / 更新历史' }) as HTMLButtonElement).disabled, 'Successful retry releases replan lock'));
  fireEvent.click(unavailable.getByRole('button', { name:'计算 / 更新历史' }));
  const conflictedIntent = bodies[bodies.length - 1];
  combination.revision += 1; deferList = true;
  await act(async () => finishReplan?.(new Response(JSON.stringify({ detail:'Revision changed' }), { status:409 })));
  fireEvent.click(unavailable.getByRole('button', { name:'返回报告' }));
  assert(unavailable.getByRole('dialog').contains(document.activeElement), 'Conflict error restores focus inside report even when previous replan button is disabled');
  await waitFor(() => assert(Boolean(finishList), 'Conflict starts authoritative report refresh'));
  const beforeStaleRetry = writes;
  const pendingRecheck = unavailable.getByRole('button', { name:'计算 / 更新历史' }) as HTMLButtonElement;
  assert(pendingRecheck.disabled, 'Pending revision refresh blocks stale submission');
  fireEvent.click(pendingRecheck); assert(writes === beforeStaleRetry, 'Pending refresh sends no new intent');
  await act(async () => finishList?.(new Response(JSON.stringify({ detail:'Report reload unavailable' }), { status:503 })));
  assert((unavailable.getByRole('button', { name:'计算 / 更新历史' }) as HTMLButtonElement).disabled, 'Failed revision refresh remains blocked');
  assert(unavailable.getByRole('dialog').textContent?.includes('Report reload unavailable'), 'Refresh failure is visible within the report');
  finishList = undefined;
  fireEvent.click(unavailable.getByRole('button', { name:'重试加载报告' }));
  await waitFor(() => assert(Boolean(finishList), 'User can safely retry the report read'));
  deferList = false;
  await act(async () => finishList?.(new Response(JSON.stringify({ items:[combination] }))));
  await waitFor(() => assert(!(unavailable.getByRole('button', { name:'计算 / 更新历史' }) as HTMLButtonElement).disabled, 'Conflict refreshes authoritative report'));
  fireEvent.click(unavailable.getByRole('button', { name:'计算 / 更新历史' }));
  assert(bodies[bodies.length - 1].requestId !== conflictedIntent.requestId, 'Rejected conflict allows a fresh explicit intent');
  assert(bodies[bodies.length - 1].expectedRevision === combination.revision, 'Fresh intent uses refreshed revision');
  await act(async () => finishReplan?.(new Response(JSON.stringify({comboId:combination.comboId,eligibleDays:1,skipped:[],jobs:[],reused:false}))));

} finally {
  cleanup(); globalThis.fetch = originalFetch;
}
console.log('Combination Reports styling, filtering and safe capability regressions passed');


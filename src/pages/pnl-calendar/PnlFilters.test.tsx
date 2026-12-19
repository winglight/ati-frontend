import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { Chart } from 'chart.js';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { setLanguage } from '@i18n';
import PnLCalendarPage from './index';
import fixture from './fixtures/matched-report.json';

const assert = (value: unknown, message: string): void => { if (!value) throw new Error(message); };
const originalFetch = globalThis.fetch;
// Calendar fixtures are October data; keep this test independent of today's month.
const OriginalDate = Date;
const fixtureTime = OriginalDate.parse('2026-10-15T12:00:00Z');
const FixtureDate = new Proxy(OriginalDate, {
  construct: (target, args) => Reflect.construct(target, args.length ? args : [fixtureTime]),
  get: (target, key, receiver) => key === 'now' ? () => fixtureTime : Reflect.get(target, key, receiver)
});
globalThis.Date = FixtureDate;
const originalContext = window.HTMLCanvasElement.prototype.getContext;
window.HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
  return new Proxy({ canvas: this, measureText: () => ({ width: 10 }), getLineDash: () => [] }, { get: (target, key) => key in target ? target[key as keyof typeof target] : () => undefined });
} as unknown as typeof originalContext;
const requests: { url: string; finish: (value: unknown, status?: number) => void }[] = [];
let failMetadata = false;
globalThis.fetch = async (input) => {
  const url = String(input);
  if (url.includes('/specs/deployments')) {
    if (failMetadata) return new Response('Unavailable', { status: 503 });
    return new Response(JSON.stringify({ items: [
      { deploymentId: 43, packageId: 4, versionId: 1, packageName: 'QQQ Noise 100-share risk-consistent research', symbol: 'QQQ' },
      { deploymentId: 44, packageId: 4, versionId: 1, packageName: 'QQQ Noise 100-share risk-consistent research', symbol: 'IWM' }
    ] }));
  }
  if (!url.includes('/pnl-calendar/')) throw new Error(`Unexpected request: ${url}`);
  return new Promise<Response>((resolve) => requests.push({ url, finish: (value, status = 200) => resolve(new Response(JSON.stringify(value), { status })) }));
};
const profile = (profileId: string, brokerAccountId: string) => ({ profileId, brokerAccountId, displayName: profileId, environment: 'PAPER' });
const state = { auth: { token: 'filter-dom-token', user: null }, system: { info: null }, account: { summary: null }, brokerRuntime: { profiles: [profile('paper', 'account-a'), profile('live', 'account-c')], activeProfileId: 'paper' } };
const testStore = configureStore({ reducer: (current: typeof state = state, action) => {
  if (action.type === 'test/account') return { ...current, brokerRuntime: { ...current.brokerRuntime, profiles: current.brokerRuntime.profiles.map(item => item.profileId === current.brokerRuntime.activeProfileId ? { ...item, brokerAccountId: String(action.payload) } : item) } };
  if (action.type === 'test/profile') return { ...current, brokerRuntime: { ...current.brokerRuntime, activeProfileId: String(action.payload) } };
  return current;
} });
const overview = (pnl: number, matched = true) => ({
  ...fixture.partial,
  reportingScope: matched ? fixture.partial.reportingScope : undefined,
  quality: matched ? fixture.partial.quality : { status: 'COMPLETE', metricStatus: 'AVAILABLE', issues: [] },
  strategy_options: ['spec-deployment:43', 'spec-deployment:44', 'spec-deployment:999', 'console'],
  stats: { ...fixture.partial.stats, netPnl: pnl },
  month_summary: { ...fixture.partial.month_summary, netPnl: pnl },
  trades: [],
  days: fixture.partial.days.map(day => ({ ...day, trades: [], groups: day.groups.map(group => ({ ...group, trades: [] })) }))
});
const latest = (path: string) => [...requests].reverse().find(request => request.url.includes(path))!;
const resolve = async (request: typeof requests[number], value: unknown) => { await act(async () => request.finish(value)); };
const equity = (value: number) => ({ items: [{ trading_date_ny: '2026-10-01', latest_equity: value }] });
const chartValues = (container: HTMLElement) => Array.from(container.querySelectorAll('canvas')).flatMap(canvas => Chart.getChart(canvas)?.data.datasets.flatMap(dataset => dataset.data) ?? []);

try {
  setLanguage('en');
  const view = render(<Provider store={testStore}><PnLCalendarPage /></Provider>);
  const toggle = view.getByRole('button', { name: /Filters/ });
  assert(toggle.getAttribute('aria-expanded') === 'false' && !view.queryByRole('combobox', { name: 'Strategy' }), 'Filters are collapsed on mount');
  fireEvent.click(toggle);
  assert(toggle.getAttribute('aria-expanded') === 'true' && view.getByRole('combobox', { name: 'Strategy' }), 'Filters open on demand');
  assert(!view.container.querySelector('#pnl-broker-account-filter'), 'The duplicated account selector is removed');
  const firstOverview = latest('/overview');
  const firstEquity = latest('/share/equity');
  assert(new URL(firstEquity.url, 'http://localhost').searchParams.get('broker_account_id') === 'account-a', 'Equity automatically uses active adapter account');
  await resolve(firstOverview, overview(101));
  await waitFor(() => assert(view.queryByRole('option', { name: 'QQQ Noise 100-share risk-consistent research - QQQ #43' }), 'Strategy option displays exact metadata label'));
  assert(view.queryByRole('option', { name: 'QQQ Noise 100-share risk-consistent research - IWM #44' }), 'Same-name strategy uses actual symbol, never name inference');
  assert(view.queryByRole('option', { name: 'Deployment #999' }), 'Unknown deployments have readable fallback');
  assert((view.getByRole('button', { name: 'Share PnL calendar' }) as HTMLButtonElement).disabled, 'Matched data sharing remains guarded');
  assert(!(view.container.querySelector('.dataDetails') as HTMLDetailsElement).open, 'Scope diagnostics are collapsed by default');
  const mainPage = view.container.cloneNode(true) as HTMLElement;
  mainPage.querySelectorAll('details').forEach(details => details.replaceChildren(details.querySelector('summary')!));
  assert(!/matched|partial coverage|excluded executions|excluded quantity|exclusion reasons|key metrics update/i.test(mainPage.textContent ?? ''), 'Main page has no prominent matching disclaimers, excluded counts, or filter subtitle');
  fireEvent.click(view.getByTitle(fixture.partial.days[0].date));
  fireEvent.click(view.getByRole('button', { name: 'View details' }));
  const oldDetail = latest('/trades');

  // An account can change inside the same profile; all account-bound data must invalidate.
  await act(async () => { testStore.dispatch({ type: 'test/account', payload: 'account-b' }); });
  const accountOverview = latest('/overview');
  const accountEquity = latest('/share/equity');
  assert(accountOverview !== firstOverview && accountEquity !== firstEquity, 'Same-profile account change issues new overview and equity requests');
  assert(!view.container.querySelector('.statsGrid') && !view.queryByRole('dialog'), 'Old metrics and detail dialog disappear immediately on account switch');
  assert(new URL(accountEquity.url, 'http://localhost').searchParams.get('broker_account_id') === 'account-b', 'Changed adapter account is used without a local selection');
  await resolve(accountOverview, overview(202, false));
  await waitFor(() => assert(view.container.querySelector('.statsGrid')?.textContent?.includes('202.00'), 'New account overview renders'));
  await resolve(oldDetail, { ...fixture.partial, trades: [{ ...fixture.partial.days[0].groups[0].trades[0], TransactionID: 'stale-account-detail' }] });
  assert(!view.baseElement.textContent?.includes('stale-account-detail'), 'Late detail from previous account cannot appear');
  await resolve(firstEquity, equity(99999));
  assert(!chartValues(view.container).includes(99999), 'Late old-account equity cannot populate charts');
  await resolve(accountEquity, equity(22222));
  await waitFor(() => assert(chartValues(view.container).includes(22222), 'Current account equity populates charts'));

  // Selected option labels do not alter the backend strategy key.
  fireEvent.change(view.getByRole('combobox', { name: 'Strategy' }), { target: { value: 'spec-deployment:43' } });
  fireEvent.click(toggle);
  assert(!view.queryByRole('combobox', { name: 'Strategy' }), 'Closing filters hides the inputs');
  fireEvent.click(toggle);
  assert((view.getByRole('combobox', { name: 'Strategy' }) as HTMLSelectElement).value === 'spec-deployment:43', 'Reopening filters preserves the selection');
  const filteredOverview = latest('/overview');
  assert(new URL(filteredOverview.url, 'http://localhost').searchParams.get('strategy') === 'spec-deployment:43', 'Strategy selection sends unchanged backend ID');
  await act(async () => { testStore.dispatch({ type: 'test/account', payload: 'account-b2' }); });
  const newerAccountOverview = latest('/overview');
  const newerAccountEquity = latest('/share/equity');
  assert(newerAccountOverview !== filteredOverview, 'Account change never coalesces with an old in-flight overview');
  await resolve(newerAccountOverview, overview(303, false));
  await resolve(filteredOverview, overview(404));
  assert(view.container.querySelector('.statsGrid')?.textContent?.includes('303.00') && !view.container.querySelector('.statsGrid')?.textContent?.includes('404.00'), 'Late account overview cannot overwrite current data');
  assert(!chartValues(view.container).includes(22222), 'Previously loaded equity is hidden while current equity is loading');

  // Switching adapters clears pending account data as well.
  await act(async () => { testStore.dispatch({ type: 'test/profile', payload: 'live' }); });
  const liveOverview = latest('/overview');
  const liveEquity = latest('/share/equity');
  assert(new URL(liveEquity.url, 'http://localhost').searchParams.get('broker_account_id') === 'account-c', 'Profile switch selects its own adapter account');
  await resolve(liveOverview, overview(505, false));
  await resolve(newerAccountEquity, equity(33333));
  assert(!chartValues(view.container).includes(33333), 'Late old-profile equity cannot appear');
  await resolve(liveEquity, equity(55555));
  await waitFor(() => assert(chartValues(view.container).includes(55555), 'Current profile equity renders'));
  view.unmount();

  failMetadata = true;
  const fallbackView = render(<Provider store={testStore}><PnLCalendarPage /></Provider>);
  fireEvent.click(fallbackView.getByRole('button', { name: /Filters/ }));
  await resolve(latest('/overview'), overview(606));
  await waitFor(() => assert(fallbackView.queryByRole('option', { name: 'Deployment #43' }), 'Metadata failure retains usable truthful filter fallback'));
  assert(fallbackView.container.querySelector('.statsGrid')?.textContent?.includes('606.00'), 'Metadata failure never blocks PnL');
  fallbackView.unmount();
  console.log('PnL filters, metadata labels, account/profile and late-response regressions passed');
} finally { cleanup(); globalThis.Date = OriginalDate; globalThis.fetch = originalFetch; window.HTMLCanvasElement.prototype.getContext = originalContext; }

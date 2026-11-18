import assert from 'node:assert/strict';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import {today} from '@features/reports/period';
import { setLanguage } from '@i18n';
import { clearSessionCaches } from '@services/sessionCache';
import SpecStrategiesPanel, {type SpecStrategyCardView} from './SpecStrategiesPanel';
import {useState} from 'react';
import StrategyInspector from '@features/workbench/StrategyInspector';

class FakeWebSocket extends EventTarget {
  static OPEN = 1;
  static CONNECTING = 0;
  static instances: FakeWebSocket[] = [];
  readyState = 1;
  constructor() { super(); FakeWebSocket.instances.push(this); }
  send() {}
  close() { this.readyState = 3; }
  message(payload: unknown) {
    const event = new Event('message');
    Object.defineProperty(event, 'data', {value: JSON.stringify(payload)});
    this.dispatchEvent(event);
  }
}
const originalFetch = globalThis.fetch;
const originalSocket = globalThis.WebSocket;
globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
const deployment = (id: number, status = 'stopped') => ({
  deploymentId: id, packageId: id, versionId: id, packageName: 'Strategy '+id, status
});
const legacyExit = {
  id: 44, eventType: 'signal', eventName: 'signal.ignored', severity: 'warning',
  occurredAt: '2026-10-19T18:25:04Z',
  payload: {action: 'EXIT_SHORT', symbol: 'MNQ', reason: 'action_not_supported_by_entry_order_path', orderSubmitted: false}
};
const deployments = Array.from({length:27}, (_, i) => deployment(i + 1, i === 0 ? 'running' : 'stopped'));
const binding = {subscriptionId:'MNQ|bar_5m', symbol:'MNQ', stream:'bars', timeframe:'5m'};
Object.assign(deployments[0], {subscriptionBindings:[binding],runtimeLogGroups: {subscription: [], processing: [], signal: [legacyExit], risk: [], order: []}});
const pending: Array<{ids:number[]; finish:(body:unknown, status?:number)=>void}> = [];
globalThis.fetch = async input => {
  const url = String(input);
  if (url.includes('/specs/deployments')) return new Response(JSON.stringify({items:deployments}));
  assert(url.includes('/orders/spec-daily-metrics'), url);
  return new Promise<Response>(resolve => pending.push({
    ids: new URL(url, 'http://localhost').searchParams.getAll('deployment_ids').map(Number),
    finish: (body, status=200) => resolve(new Response(JSON.stringify(body), {status}))
  }));
};
const store = configureStore({reducer: () => ({auth:{token:'test'},license:{snapshot:null}})});
const result = (value:number) => ({tradingDate:today(),items:[{deploymentId:1,dailyPnl:value,dailyTrades:3}]});
try {
  await setLanguage('en');
  const view = render(<Provider store={store}><MemoryRouter><SpecStrategiesPanel/></MemoryRouter></Provider>);
  await waitFor(() => assert.equal(pending.length, 1));
  assert(view.queryByText(/Exit observed only; no entry order submitted. Exit execution is not verified./), 'historical EXIT must be explained as an observation, not a current entry error');
  assert.equal(view.queryByText(/action_not_supported_by_entry_order_path/), null);
  assert.deepEqual(pending[0].ids, [1], 'one visible running card does not query 26 hidden deployments');
  const subscriptionUpdate = async (status: string, reason?: string) => {
    await act(async () => FakeWebSocket.instances[0].message({type:'event',event:'strategy_spec.subscription_status',payload:{
      deploymentId:1, runtimeLogGroups:{subscription:[{
        id:100, eventType:'subscription', traceType:'subscription_state', eventName:`subscription.${status}`,
        severity:status === 'stale' ? 'warning' : 'info', payload:{...binding, status, reason}
      }], processing:[], signal:[legacyExit], risk:[], order:[]}
    }}));
  };
  await subscriptionUpdate('stale', 'Waiting for the next valid bar from the market data provider.');
  const alertTitle = '5m market data delayed · waiting for recovery';
  const alert = view.getByText(alertTitle);
  assert.equal(alert.parentElement?.getAttribute('title'),
    `${alertTitle} — Waiting for the next valid bar from the market data provider.`);
  assert.equal(view.queryByText('Waiting for the next valid bar from the market data provider.'), null);
  await subscriptionUpdate('active');
  assert.equal(view.queryByText(alertTitle), null);

  fireEvent.click(view.getByRole('button', {name:/^All$/}));
  await waitFor(() => assert.equal(pending.length, 2));
  assert.deepEqual(pending[1].ids, deployments.slice(1).map(row => row.deploymentId));
  await act(async () => pending[1].finish({items:[]}));
  await act(async () => pending[0].finish(result(111)));
  await waitFor(() => assert(view.queryByText('3')));
  assert.equal(view.queryByText('111.00'),null,'left list never shows daily realized PnL');
  fireEvent.click(view.getByRole('button', {name:/^Running$/}));
  await act(async () => { await Promise.resolve(); });
  assert.equal(pending.length, 2, 'local filter changes reuse metrics already read');
  view.rerender(<Provider store={store}><MemoryRouter><SpecStrategiesPanel reloadRequest={1}/></MemoryRouter></Provider>);
  await waitFor(() => assert.equal(pending.length, 3));
  assert.deepEqual(pending[2].ids, [1]);
  await act(async () => pending[2].finish({detail:{code:'ACCOUNT_SCOPE_UNAVAILABLE',reason:'ACCOUNT_UNBOUND'}}, 503));
  await waitFor(() => assert(view.queryByText(/Daily statistics unavailable. Check the broker service and account configuration./)));
  assert.equal(view.queryByText('222.00'), null, 'unavailable account scope must clear previously displayed totals');
  await act(async () => FakeWebSocket.instances[0].message({type:'event',event:'strategy_spec.metrics',payload:{tradingDate:today(),deploymentId:1,dailyPnl:333,dailyTrades:1}}));
  await waitFor(() => assert(view.queryByText('1')));
  assert.equal(view.queryByText('333.00'),null);
  assert.equal(view.queryByText(/Daily statistics unavailable. Check the broker service and account configuration./), null, 'metric event clears unavailable guidance');
  await act(async () => FakeWebSocket.instances[0].message({type:'event',event:'strategy_spec.runtime',payload:{deployment:deployment(2,'starting')}}));
  await waitFor(() => assert.equal(pending.length, 4));
  assert.deepEqual(pending[3].ids, [2], 'newly visible WS deployment fills only missing metrics');
  await act(async () => {
    FakeWebSocket.instances[0].message({type:'event',event:'strategy_spec.runtime',payload:{deployment:deployment(1)}});
    FakeWebSocket.instances[0].message({type:'event',event:'strategy_spec.runtime',payload:{deployment:deployment(2)}});
  });
  await waitFor(() => assert(view.queryByText('No running SPEC strategies.')));
  assert.equal(pending.length, 4, 'empty visible set makes no metrics request');
  await act(async () => pending[3].finish({detail:{code:'STALE_ERROR'}},409));
  assert.equal(view.queryByText('STALE_ERROR'), null, 'old error cannot poison empty current view');
  cleanup();
  clearSessionCaches();
  pending.length = 0;
  function SelectedInspector() {
    const [selected, setSelected] = useState<SpecStrategyCardView | null>(null);
    return <><SpecStrategiesPanel selectedId={selected?.deployment.deploymentId} onSelect={setSelected} onSelectionUpdated={setSelected}/><StrategyInspector strategy={selected} positions={[]} orders={[]} onOpenDetail={()=>{}}/></>;
  }
  const connected = render(<Provider store={store}><MemoryRouter><SelectedInspector/></MemoryRouter></Provider>);
  await waitFor(() => assert.equal(pending.length, 1));
  await act(async () => pending[0].finish(result(42.25)));
  const inspector = connected.getByRole('complementary', {name:'Current strategy summary'});
  await waitFor(() => assert(inspector.textContent?.includes('+42.25'), 'REST metrics reach selected inspector without another click'));
  await act(async () => FakeWebSocket.instances[FakeWebSocket.instances.length - 1].message({type:'event',event:'strategy_spec.metrics',payload:{tradingDate:today(),deploymentId:1,dailyPnl:null,dailyTrades:null,quality:{status:'INCOMPLETE',issues:[{code:'MISSING_OPENING_LOT',account:'not-for-display'}]}}}));
  await waitFor(() => assert(inspector.textContent?.includes('MISSING_OPENING_LOT')));
  assert(!inspector.textContent?.includes('not-for-display'));
  await act(async () => FakeWebSocket.instances[FakeWebSocket.instances.length - 1].message({type:'event',event:'strategy_spec.metrics',payload:{tradingDate:today(),deploymentId:1,dailyPnl:-12,dailyTrades:2}}));
  await waitFor(() => assert(inspector.textContent?.includes('-12.00')));
  assert(!inspector.textContent?.includes('MISSING_OPENING_LOT'), 'recovered metrics clear stale issues');
  fireEvent.change(connected.getByRole('searchbox'), {target:{value:'no matching strategy'}});
  assert.equal(pending.length, 1, 'selected inspector retains its metrics subscription when its card is filtered out');
  fireEvent.change(connected.getByRole('searchbox'), {target:{value:''}});
  fireEvent.click(connected.getByRole('button', {name:/^All$/}));
  await waitFor(() => assert.equal(pending.length, 2));
  await act(async () => FakeWebSocket.instances[FakeWebSocket.instances.length - 1].message({type:'event',event:'strategy_spec.metrics',payload:{tradingDate:today(),deploymentId:1,dailyPnl:55,dailyTrades:3}}));
  await act(async () => pending[1].finish({items:[{deploymentId:1,dailyPnl:null,dailyTrades:null}]}));
  assert(inspector.textContent?.includes('+55.00'), 'late REST null cannot erase a newer WS value without updatedAt');
} finally {
  cleanup(); clearSessionCaches(); globalThis.fetch = originalFetch; globalThis.WebSocket = originalSocket;
}


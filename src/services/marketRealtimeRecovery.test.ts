import assert from 'node:assert/strict';
import type { AnyAction } from '@reduxjs/toolkit';
import type { AppDispatch } from '@store/index';
import { MarketRealtimeClient } from './marketRealtime';

let symbol = 'USDCNH';
let timeframe = '1m';
const actions: AnyAction[] = [];
const requests: Record<string, unknown>[] = [];
let disposals = 0;
const client = new MarketRealtimeClient({
  dispatch: ((action: AnyAction) => { actions.push(action); return action; }) as AppDispatch,
  tokenProvider: () => 'synthetic', symbolProvider: () => symbol, timeframeProvider: () => timeframe
});
const internal = client as unknown as {
  started: boolean;
  socketHandle: { isOpen(): boolean; send(payload: Record<string, unknown>): boolean; dispose(): void };
  handleMessage(raw: string): void;
};
internal.started = true;
internal.socketHandle = {
  isOpen: () => true,
  send: payload => { requests.push(payload); return true; },
  dispose: () => { disposals += 1; }
};
const receive = (payload: Record<string, unknown>) => internal.handleMessage(JSON.stringify(payload));
const originalWarn = console.warn;
console.warn = () => {};
try {
  client.refreshSubscription();
  receive({ type: 'error', action: 'subscribe', symbol, timeframe,
    topics: ['market.price.latest-USDCNH'], message: 'IB did not return a conId' });
  assert(actions.some(action => action.type === 'market/setMarketSubscriptionFailed'), 'real contract rejection remains visible');
  assert.equal(disposals, 0, 'contract rejection does not disable transport recovery');
  assert(internal.started, 'client remains active after contract rejection');

  symbol = 'ES';
  client.refreshSubscription();
  assert(requests.some(request => request.action === 'subscribe' && request.symbol === 'ES'), 'switching after failure subscribes on the existing transport');
  actions.length = 0;
  for (const reply of [
    { type: 'ack', topics: ['account.snapshot'] },
    { type: 'error', topics: ['risk.alert'], message: 'risk unavailable' },
    { type: 'error', symbol: 'USDCNH', timeframe, message: 'late conId rejection' },
    { type: 'ack', symbol: 'USDCNH', timeframe, topics: ['market.price.latest-USDCNH'] },
    { type: 'error', topics: ['market_data.backfill.history', 'market.price.latest-USDCNH'], message: 'old subscription' },
    { type: 'ack', symbol, timeframe: '5m', topics: ['market.price.latest-ES'] }
  ]) receive({ action: 'subscribe', ...reply });
  assert.equal(actions.length, 0, 'unrelated and obsolete control frames cannot change the selected subscription');

  receive({ type: 'ack', action: 'subscribe', symbol, timeframe, topics: ['market.price.latest-ES'] });
  assert(actions.some(action => action.type === 'market/setMarketSubscriptionReady'), 'the current subscription accepts its own ACK');
  assert(actions.some(action => action.type === 'market/setMarketConnectionStatus' && action.payload.status === 'connected'),
    'a successful retry clears the prior failure status without reconnecting');
  actions.length = 0;
  receive({ type: 'error', action: 'subscribe', message: 'anonymous unrelated error' });
  assert.equal(actions.length, 0, 'an anonymous error after readiness cannot invalidate the chart');
  receive({ type: 'event', event: 'market.price.latest', payload: { symbol, price: 6000 } });
  assert(actions.some(action => action.type === 'market/setTickerSnapshot'), 'valid data continues after unrelated errors');

  timeframe = '5m';
  client.refreshSubscription();
  receive({ type: 'error', action: 'subscribe', symbol, timeframe: '1m', message: 'old timeframe' });
  assert.equal(disposals, 0, 'late timeframe errors do not close the connection');
} finally {
  await client.disconnect();
  console.warn = originalWarn;
}

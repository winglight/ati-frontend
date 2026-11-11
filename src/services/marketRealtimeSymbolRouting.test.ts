import assert from 'node:assert/strict';
import type { AppDispatch } from '@store/index';
import type { AnyAction } from '@reduxjs/toolkit';
import { MarketRealtimeClient } from './marketRealtime';
import { subscribeMarketRealtimeMetrics } from './marketTelemetry';
import type { MarketRealtimeMetricEvent } from './marketTelemetry';

const originalWarn = console.warn;
const originalNow = Date.now;
let now = 10_000;
Date.now = () => now;
const warnings: unknown[][] = [];
console.warn = (...args) => { warnings.push(args); };
const metrics: MarketRealtimeMetricEvent[] = [];
const unsubscribe = subscribeMarketRealtimeMetrics(event => { metrics.push(event); });
const clients: MarketRealtimeClient[] = [];
function harness(initialSymbol = 'MNQ') {
  let symbol = initialSymbol;
  const actions: AnyAction[] = [];
  const client = new MarketRealtimeClient({
    dispatch: ((action: AnyAction) => { actions.push(action); return action; }) as AppDispatch,
    tokenProvider: () => 'synthetic', symbolProvider: () => symbol, timeframeProvider: () => '1m'
  });
  clients.push(client);
  const handler = client as unknown as { handleMessage(raw: string): void; flushTickerSnapshot(): void };
  return {
    actions, select: (next: string) => { symbol = next; },
    send: (event: string, payload: unknown) => handler.handleMessage(JSON.stringify({ type: 'event', event, payload }))
  };
}
try {
  for (const [event, symbol] of [
    ['market.price.latest', 'MNQ'], ['market.price.latest', 'MNQZ6'],
    ['market.price.latest-MNQ', undefined], ['market.price.latest-MNQ', 'MNQZ6']
  ] as const) {
    const h = harness();
    h.send(event, { symbol, price: 24501.25, observed_at: '2026-11-11T01:00:00Z' });
    assert(h.actions.some(a => a.type === 'market/setTickerSnapshot'), `${event}/${symbol} accepts either identity source`);
  }
  assert.equal(warnings.length, 0, 'valid base topics must not warn');
  assert.equal(metrics.length, 0, 'valid base topics must not emit ignored metrics');
  for (const [event, symbol] of [
    ['market.price.latest', 'BTC'], ['market.price.latest-BTC', 'BTCZ6'],
    ['market.price.latest-MNQ', 'BTC'], ['market.price.latest-BTC', 'MNQ'],
    ['market.price.latest', undefined]
  ] as const) {
    const h = harness();
    h.send(event, { symbol, price: 24501.25 });
    assert.equal(h.actions.length, 0, `${event}/${symbol} must not update market or account state`);
  }
  const burst = harness();
  const beforeWarnings = warnings.length, beforeMetrics = metrics.length;
  for (let i = 0; i < 10_000; i++) {
    burst.send('market.price.latest', { symbol: i % 2 ? 'BTC' : 'ES', price: 100 + i });
  }
  assert.equal(burst.actions.length, 0, 'unrelated tick bursts must not dispatch or resubscribe');
  assert.equal(warnings.length - beforeWarnings, 0, 'ordinary broadcasts for other symbols must not warn');
  assert.equal(metrics.length - beforeMetrics, 1, 'bound telemetry rate as well as logging');
  now += 5000;
  burst.send('market.price.latest', { symbol: 'BTC', price: 123 });
  assert.equal(warnings.length - beforeWarnings, 0, 'ordinary broadcasts remain quiet after the throttle window');
  burst.send('market.price.latest', { symbol: 'MNQ', price: 24501.25 });
  assert(burst.actions.some(a => a.type === 'market/setTickerSnapshot'), 'ignored events do not block valid ticks');
  burst.actions.length = 0;
  burst.select('BTC');
  burst.send('market.price.latest-MNQ', { symbol: 'MNQZ6', price: 24501.25 });
  assert.equal(burst.actions.length, 0, 'same-root old subscription events remain filtered after selection changes');
  now += 5000;
  burst.send('market.price.latest', { symbol: 'BTC', price: 65000 });
  assert(burst.actions.some(a => a.type === 'market/setTickerSnapshot' && a.payload.symbol === 'BTC'), 'new selection receives base-topic data');
} finally {
  for (const client of clients) await client.disconnect();
  unsubscribe();
  console.warn = originalWarn;
  Date.now = originalNow;
}

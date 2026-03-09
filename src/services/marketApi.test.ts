const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

import { loadMarketSnapshot, resolveKlineSourceTimeframe } from './marketApi.js';

const globalContext = globalThis as typeof globalThis & {
  fetch?: typeof fetch;
  __ALGOTRADER_RUNTIME_CONFIG__?: { apiBaseUrl?: string };
};

assert(
  resolveKlineSourceTimeframe(60) === 'bar_1m',
  '1-minute aggregation should source from bar_1m data'
);
assert(
  resolveKlineSourceTimeframe(300) === 'bar_1m',
  '5-minute aggregation should source from bar_1m data'
);
assert(
  resolveKlineSourceTimeframe(3600) === 'bar_1m',
  '1-hour aggregation should keep sourcing from bar_1m data so the latest partial candle is available'
);

const originalFetch = globalContext.fetch;
globalContext.__ALGOTRADER_RUNTIME_CONFIG__ = { apiBaseUrl: 'http://127.0.0.1:8000' };

const requestedUrls: string[] = [];

globalContext.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  requestedUrls.push(url);
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        symbol: 'MNQ',
        timeframe: 'bar_1m',
        interval_seconds: 300,
        duration_seconds: 86400,
        count: 2,
        items: [
          {
            timestamp: '2026-03-09T14:55:00Z',
            open: 24100,
            high: 24105,
            low: 24098,
            close: 24103,
            volume: 12
          },
          {
            timestamp: '2026-03-09T15:00:00Z',
            open: 24103,
            high: 24108,
            low: 24101,
            close: 24107,
            volume: 15
          }
        ],
        end: '2026-03-09T15:00:00Z'
      }),
    json: async () => ({})
  } as Response;
}) as typeof fetch;

try {
  const snapshot = await loadMarketSnapshot('test-token', {
    symbol: 'MNQ',
    timeframe: '5m',
    durationSeconds: 86400
  });

  assert(requestedUrls.length === 1, 'loadMarketSnapshot should fetch exactly one market data endpoint');
  assert(
    requestedUrls[0]?.includes('/market/kline?'),
    'loadMarketSnapshot should query the aggregated /market/kline endpoint'
  );
  assert(
    requestedUrls[0]?.includes('timeframe=bar_1m'),
    '5-minute chart snapshots should request bar_1m as the source timeframe'
  );
  assert(
    requestedUrls[0]?.includes('interval_seconds=300'),
    '5-minute chart snapshots should request a 300-second aggregation window'
  );
  assert(snapshot.kline?.timeframe === '5m', 'mapped kline snapshots should preserve the selected chart timeframe');
  assert(snapshot.kline?.bars.length === 2, 'mapped kline snapshots should include the aggregated bars');
  assert(snapshot.kline?.end === '2026-03-09T15:00:00.000Z', 'mapped kline snapshots should preserve the latest bar timestamp');

  console.log('marketApi kline snapshot tests passed');
} finally {
  globalContext.fetch = originalFetch;
}

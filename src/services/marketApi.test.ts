const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

import {
  fetchLatestTicker,
  listActiveSubscriptions,
  loadMarketSnapshot,
  resolveKlineSourceTimeframe
} from './marketApi.js';

const globalContext = globalThis as typeof globalThis & {
  fetch?: typeof fetch;
  __ALGOTRADER_RUNTIME_CONFIG__?: { apiBaseUrl?: string };
};

assert(
  resolveKlineSourceTimeframe(60) === 'bar_1m',
  '1-minute snapshots should query bar_1m directly'
);
assert(
  resolveKlineSourceTimeframe(300) === 'bar_5m',
  '5-minute snapshots should query bar_5m directly'
);
assert(
  resolveKlineSourceTimeframe(3600) === 'bar_1h',
  '1-hour snapshots should query bar_1h directly'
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
        timeframe: 'bar_5m',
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
    requestedUrls[0]?.includes('/market/historical?'),
    'loadMarketSnapshot should query the direct /market/historical endpoint'
  );
  assert(
    requestedUrls[0]?.includes('timeframe=bar_5m'),
    '5-minute chart snapshots should request bar_5m directly'
  );
  assert(snapshot.kline?.timeframe === '5m', 'mapped kline snapshots should preserve the selected chart timeframe');
  assert(snapshot.kline?.bars.length === 2, 'mapped kline snapshots should include the aggregated bars');
  assert(snapshot.kline?.end === '2026-03-09T15:00:00.000Z', 'mapped kline snapshots should preserve the latest bar timestamp');

  console.log('marketApi kline snapshot tests passed');
} finally {
  globalContext.fetch = originalFetch;
}

const tickerRequestedUrls: string[] = [];
globalContext.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  tickerRequestedUrls.push(url);
  if (url.includes('/market/ticker/latest?symbol=MNQ')) {
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          symbol: 'MNQ',
          last: 24123.5,
          bid: 24123.25,
          ask: 24123.75,
          close: 24100,
          timestamp: '2026-03-11T01:23:45Z'
        }),
      json: async () => ({})
    } as Response;
  }
  throw new Error(`Unexpected request: ${url}`);
}) as typeof fetch;

try {
  const ticker = await fetchLatestTicker('test-token', 'MNQ');

  assert(ticker?.symbol === 'MNQ', 'fetchLatestTicker should return the fetched ticker payload');
  assert(
    ticker?.last === 24123.5,
    'fetchLatestTicker should preserve the fetched ticker last price'
  );
  assert(
    tickerRequestedUrls.some((url) => url.includes('/market/ticker/latest?symbol=MNQ')),
    'fetchLatestTicker should request the latest ticker by symbol'
  );
  assert(
    tickerRequestedUrls.every((url) => !url.includes('subscription_id=')),
    'fetchLatestTicker should not use deprecated subscription_id query parameters'
  );

console.log('marketApi latest ticker symbol lookup tests passed');
} finally {
  globalContext.fetch = originalFetch;
}

const subscriptionRequestedUrls: string[] = [];
globalContext.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  subscriptionRequestedUrls.push(url);
  if (url.includes('/market/subscription/active')) {
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify([
          {
            subscription_id: 'MNQ::latest_price',
            symbol: 'MNQ',
            enable_latest_price: true,
            latest_price_subscribers: [
              {
                owner_id: 'risk-service',
                source: 'risk-service',
                name: 'Risk Guard',
                subscribed_at: '2026-03-11T01:20:00Z',
                pushed_at: '2026-03-11T01:23:40Z'
              }
            ],
            streams: [
              {
                subscription_id: 'MNQ',
                stream_type: 'latest_price',
                enabled: true,
                owner_count: 1,
                total_references: 1,
                diagnostics: {
                  active: true,
                  restart_count: 2,
                  pending_restart_attempts: 1,
                  last_pushed_at: '2026-03-11T01:23:40Z',
                  last_restarted_at: '2026-03-11T01:22:10Z'
                },
                subscribers: [
                  {
                    owner_id: 'risk-service',
                    source: 'risk-service',
                    name: 'Risk Guard'
                  }
                ]
              }
            ]
          }
        ]),
      json: async () => ({})
    } as Response;
  }
  throw new Error(`Unexpected request: ${url}`);
}) as typeof fetch;

try {
  const subscriptions = await listActiveSubscriptions('test-token');
  const latestPrice = subscriptions[0]?.streams.find((entry) => entry.streamType === 'latest_price');

  assert(
    subscriptionRequestedUrls.some((url) => url.includes('/market/subscription/active')),
    'listActiveSubscriptions should request the active subscription endpoint'
  );
  assert(subscriptions[0]?.enableLatestPrice === true, 'latest price enable flag should be preserved');
  assert(latestPrice?.diagnostics?.restartCount === 2, 'stream diagnostics should preserve restart count');
  assert(
    latestPrice?.diagnostics?.lastRestartedAt === '2026-03-11T01:22:10.000Z',
    'stream diagnostics should normalize timestamps'
  );

  console.log('marketApi active subscription diagnostics tests passed');
} finally {
  globalContext.fetch = originalFetch;
}

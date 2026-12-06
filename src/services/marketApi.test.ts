const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

import {
  fetchLatestBar,
  fetchLatestPrice,
  dedupeMarketBars,
  listActiveSubscriptions,
  loadMarketSnapshot,
  resolveKlineSourceTimeframe,
  startMarketSubscription,
  stopMarketSubscription
} from './marketApi.js';

const duplicateBars = dedupeMarketBars([
  { timestamp: '2026-08-25T14:20:00.000Z', open: 1, high: 2, low: 1, close: 2, volume: 37 },
  { timestamp: '2026-08-25T14:20:00.000Z', open: 2, high: 3, low: 2, close: 3, volume: null }
]);
assert(duplicateBars.length === 1, 'duplicate bars should collapse to one timestamp');
assert(duplicateBars[0]?.close === 3, 'the latest duplicate should remain authoritative for OHLC');
assert(duplicateBars[0]?.volume === 37, 'a partial duplicate must not erase the known volume');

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
globalContext.__ALGOTRADER_RUNTIME_CONFIG__ = { apiBaseUrl: 'http://backend:8000' };

const requestedUrls: string[] = [];

globalContext.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  requestedUrls.push(url);
  if (url.includes('/market/availability?')) {
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          symbol: 'MNQ',
          data_type: 'bar_5m',
          file_count: 1,
          total_size: 1024,
          start: '2026-03-09T14:55:00Z',
          end: '2026-03-09T15:00:00Z',
          status: 'ready'
        }),
      json: async () => ({})
    } as Response;
  }
  if (url.includes('/market/historical?')) {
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
  }
  throw new Error(`Unexpected request: ${url}`);
}) as typeof fetch;

try {
  const snapshot = await loadMarketSnapshot('test-token', {
    symbol: 'MNQ',
    timeframe: '5m',
    durationSeconds: 86400
  });

  assert(requestedUrls.length === 1, 'loadMarketSnapshot should fetch history without catalog availability');
  assert(
    requestedUrls.some((url) => url.includes('/market/historical?')),
    'loadMarketSnapshot should query the direct /market/historical endpoint'
  );
  assert(
    requestedUrls.some((url) => url.includes('/market/historical?') && url.includes('timeframe=bar_5m')),
    '5-minute chart snapshots should request bar_5m directly'
  );
  assert(snapshot.kline?.timeframe === '5m', 'mapped kline snapshots should preserve the selected chart timeframe');
  assert(snapshot.kline?.bars.length === 2, 'mapped kline snapshots should include the aggregated bars');
  assert(snapshot.kline?.end === '2026-03-09T15:00:00.000Z', 'mapped kline snapshots should preserve the latest bar timestamp');

  console.log('marketApi kline snapshot tests passed');
} finally {
  globalContext.fetch = originalFetch;
}

const fallbackDiagnosticsRequestedUrls: string[] = [];
globalContext.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  fallbackDiagnosticsRequestedUrls.push(url);
  if (url.includes('/market/subscription/active')) {
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify([
          {
            subscription_id: 'MNQ|bar_5m',
            symbol: 'MNQ',
            timeframe: 'bar_5m',
            enable_bars: true,
            bar_subscribers: [
              {
                owner_id: 'spec-deployment:8',
                source: 'strategy_spec_runtime',
                name: 'spec-deployment:8',
                subscribed_at: '2026-06-15T01:52:44Z',
                pushed_at: '2026-06-15T02:41:21Z'
              }
            ],
            stream_diagnostics: {
              bars: {
                active: true,
                running_for_seconds: 1412.334,
                last_pushed_at: '2026-06-15T02:41:21Z',
                restart_count: 0,
                pending_restart_attempts: 0
              }
            }
          }
        ]),
      json: async () => ({})
    } as Response;
  }
  throw new Error(`Unexpected request: ${url}`);
}) as typeof fetch;

try {
  const subscriptions = await listActiveSubscriptions('test-token');
  const bars = subscriptions[0]?.streams.find((entry) => entry.streamType === 'bars');

  assert(
    fallbackDiagnosticsRequestedUrls.some((url) => url.includes('/market/subscription/active')),
    'listActiveSubscriptions should request active subscriptions for fallback diagnostics'
  );
  assert(bars?.diagnostics?.active === true, 'top-level stream diagnostics should be preserved');
  assert(
    bars?.diagnostics?.lastPushedAt === '2026-06-15T02:41:21.000Z',
    'top-level stream diagnostics last push should normalize timestamps'
  );
  assert(
    bars?.subscribers[0]?.pushedAt === '2026-06-15T02:41:21.000Z',
    'bar subscriber pushed_at should normalize timestamps'
  );

  console.log('marketApi fallback stream diagnostics tests passed');
} finally {
  globalContext.fetch = originalFetch;
}

const latestPriceRequestedUrls: string[] = [];
globalContext.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  latestPriceRequestedUrls.push(url);
  if (url.includes('/market/price/latest?symbol=MNQ')) {
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          symbol: 'MNQ',
          price: 24124.5,
          close: 24100,
          timestamp: '2026-03-11T01:23:46Z'
        }),
      json: async () => ({})
    } as Response;
  }
  throw new Error(`Unexpected request: ${url}`);
}) as typeof fetch;

try {
  const price = await fetchLatestPrice('test-token', 'MNQ');

  assert(price?.symbol === 'MNQ', 'fetchLatestPrice should return the fetched price payload');
  assert(price?.last === 24124.5, 'fetchLatestPrice should map price to the display last value');
  assert(
    latestPriceRequestedUrls.some((url) => url.includes('/market/price/latest?symbol=MNQ')),
    'fetchLatestPrice should request the latest price endpoint'
  );
  assert(
    latestPriceRequestedUrls.every((url) => !url.includes('/market/ticker/latest')),
    'fetchLatestPrice should not request ticker snapshots'
  );

  console.log('marketApi latest price symbol lookup tests passed');
} finally {
  globalContext.fetch = originalFetch;
}

globalContext.fetch = (async () => new Response(JSON.stringify({
  price: null, reason: 'market_closed'
}), { status: 200 })) as typeof fetch;
try {
  assert(
    await fetchLatestPrice('test-token', 'MNQ', { optional: true }) === null,
    'A closed session without a quote must leave the historical chart fallback available'
  );
} finally {
  globalContext.fetch = originalFetch;
}

const barRequestedUrls: string[] = [];
globalContext.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  barRequestedUrls.push(url);
  if (url.includes('/market/bar/latest?symbol=SPY&timeframe=bar_5m')) {
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          symbol: 'SPY',
          timestamp: '2026-03-11T01:25:00Z',
          open: 580.1,
          high: 580.4,
          low: 579.9,
          close: 580.3,
          volume: 1000
        }),
      json: async () => ({})
    } as Response;
  }
  throw new Error(`Unexpected request: ${url}`);
}) as typeof fetch;

try {
  const latestBar = await fetchLatestBar('test-token', { symbol: 'SPY', timeframe: '5m' });

  assert(latestBar?.timestamp === '2026-03-11T01:25:00.000Z', 'fetchLatestBar should normalize timestamps');
  assert(latestBar?.close === 580.3, 'fetchLatestBar should preserve close price');
  assert(
    barRequestedUrls.some((url) => url.includes('/market/bar/latest?symbol=SPY&timeframe=bar_5m')),
    'fetchLatestBar should request the latest bar by symbol and normalized timeframe'
  );

  console.log('marketApi latest bar symbol lookup tests passed');
} finally {
  globalContext.fetch = originalFetch;
}

const realtimeFallbackUrls: string[] = [];
globalContext.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  void init;
  const url = String(input);
  realtimeFallbackUrls.push(url);
  if (url.includes('/market/historical?')) return new Response(JSON.stringify({ detail: 'No history' }), { status: 404 });
  if (url.includes('/market/availability?')) {
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          symbol: 'SPY',
          data_type: 'bar_5m',
          file_count: 0,
          total_size: 0,
          status: 'missing'
        }),
      json: async () => ({})
    } as Response;
  }
  if (url.endsWith('/market/subscription/start')) {
    throw new Error('loadMarketSnapshot must not start market-data subscriptions directly');
  }
  if (url.includes('/market/kline?')) {
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          symbol: 'SPY',
          timeframe: 'bar_5m',
          interval_seconds: 300,
          duration_seconds: 86400,
          count: 2,
          items: [
            {
              timestamp: '2026-03-11T01:20:00Z',
              open: 579.9,
              high: 580.2,
              low: 579.7,
              close: 580.1,
              volume: 900
            },
            {
              timestamp: '2026-03-11T01:25:00Z',
              open: 580.1,
              high: 580.4,
              low: 579.9,
              close: 580.3,
              volume: 1000
            }
          ],
          end: '2026-03-11T01:25:00Z'
        }),
      json: async () => ({})
    } as Response;
  }
  if (url.includes('/market/price/latest?symbol=SPY')) {
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          symbol: 'SPY',
          price: 580.35,
          close: 579.8,
          timestamp: '2026-03-11T01:25:02Z'
        }),
      json: async () => ({})
    } as Response;
  }
  if (url.includes('/market/bar/latest?symbol=SPY&timeframe=bar_5m')) {
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          symbol: 'SPY',
          timestamp: '2026-03-11T01:25:00Z',
          open: 580.1,
          high: 580.4,
          low: 579.9,
          close: 580.3,
          volume: 1000
        }),
      json: async () => ({})
    } as Response;
  }
  throw new Error(`Unexpected request: ${url}`);
}) as typeof fetch;

try {
  const snapshot = await loadMarketSnapshot('test-token', {
    symbol: 'SPY',
    timeframe: '5m',
    durationSeconds: 86400,
    requireRealtime: true
  });

  assert(snapshot.ticker?.last === 580.35, 'loadMarketSnapshot should use latest price when history is missing');
  assert(snapshot.kline?.bars.length === 2, 'loadMarketSnapshot should use /market/kline to preserve intermediate bars');
  assert(snapshot.kline?.bars[0]?.timestamp === '2026-03-11T01:20:00.000Z', 'kline fallback should keep the first intermediate bar');
  assert(snapshot.kline?.bars[1]?.close === 580.3, 'kline fallback should preserve latest close');
  assert(
    realtimeFallbackUrls.some((url) => url.includes('/market/price/latest?symbol=SPY')),
    'loadMarketSnapshot should request latest price fallback'
  );
  assert(
    realtimeFallbackUrls.every((url) => !url.includes('/market/ticker/latest')),
    'loadMarketSnapshot should not request ticker snapshots'
  );
  assert(
    !realtimeFallbackUrls.some((url) => url.endsWith('/market/subscription/start')),
    'loadMarketSnapshot should leave realtime subscription lifecycle to the WebSocket coordinator'
  );
  assert(
    realtimeFallbackUrls.some((url) => url.includes('/market/kline?') && url.includes('timeframe=bar_5m')),
    'loadMarketSnapshot should request the side-effect-free /market/kline fallback'
  );
  assert(
    !realtimeFallbackUrls.some((url) => url.includes('/market/bar/latest?symbol=SPY&timeframe=bar_5m')),
    'loadMarketSnapshot should not collapse to latest bar when /market/kline returns window bars'
  );

  console.log('marketApi realtime fallback snapshot tests passed');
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

const subscriptionLifecycleBodies: Array<Record<string, unknown>> = [];
globalContext.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith('/market/subscription/start')) {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    subscriptionLifecycleBodies.push(body);
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          subscription_id: 'MNQ',
          symbol: 'MNQ',
          enable_latest_price: true
        }),
      json: async () => ({})
    } as Response;
  }
  if (url.endsWith('/market/subscription/stop')) {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    subscriptionLifecycleBodies.push(body);
    return {
      ok: true,
      status: 202,
      text: async () =>
        JSON.stringify({
          subscription_id: 'MNQ',
          symbol: 'MNQ',
          enable_latest_price: false
        }),
      json: async () => ({})
    } as Response;
  }
  throw new Error(`Unexpected request: ${url}`);
}) as typeof fetch;

try {
  await startMarketSubscription('test-token', {
    symbol: 'MNQ',
    enableLatestPrice: true,
    ownerId: 'strategy-detail:42:latest-price',
    source: 'strategy-detail-latest-price'
  });
  await stopMarketSubscription('test-token', {
    symbol: 'MNQ',
    timeframe: '5m',
    ownerId: 'strategy-detail:42:latest-price',
    source: 'strategy-detail-latest-price',
    streams: ['latest_price']
  });

  const startBody = subscriptionLifecycleBodies[0];
  const stopBody = subscriptionLifecycleBodies[1];
  assert(
    startBody?.owner_id === 'strategy-detail:42:latest-price' &&
      startBody?.source === 'strategy-detail-latest-price' &&
      startBody?.enable_latest_price === true,
    'startMarketSubscription should preserve stable latest-price owner/source'
  );
  assert(
    stopBody?.owner_id === 'strategy-detail:42:latest-price' &&
      stopBody?.source === 'strategy-detail-latest-price' &&
      stopBody?.enable_latest_price === false,
    'stopMarketSubscription should release the stable latest-price owner/source'
  );
  assert(
    Boolean(stopBody) &&
      !('enable_dom' in stopBody!) &&
      !('enable_bars' in stopBody!) &&
      !('enable_ticker' in stopBody!),
    'latest-price cleanup should not disable unrelated streams'
  );

  await stopMarketSubscription('test-token', {
    symbol: 'MNQ',
    timeframe: 'bar_5m',
    ownerId: 'ws:client-1',
    source: 'ws:client-1',
    streams: ['bars']
  });
  const barStopBody = subscriptionLifecycleBodies[2] as Record<string, unknown> | undefined;
  assert(
    barStopBody?.owner_id === 'ws:client-1' &&
      barStopBody?.source === 'ws:client-1' &&
      barStopBody?.bar_timeframe === 'bar_5m' &&
      barStopBody?.enable_bars === false,
    'bar cleanup should include timeframe to release the exact WebSocket owner attachment'
  );

  console.log('marketApi stable latest-price subscription lifecycle tests passed');
} finally {
  globalContext.fetch = originalFetch;
}


// A cold chart uses the optional cache read without changing missing data into a bar.
const coldHeaders: Headers[] = [];
globalContext.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.includes('/market/historical?')) return new Response(JSON.stringify({ detail: 'No historical data' }), { status: 404 });
  if (url.includes('/market/kline?')) return new Response(JSON.stringify({ items: [] }), { status: 200 });
  if (url.includes('/market/price/latest?')) return new Response(JSON.stringify({ symbol: 'UUUU', price: 3.1 }), { status: 200 });
  if (url.includes('/market/bar/latest?')) {
    coldHeaders.push(new Headers(init?.headers));
    return new Response(JSON.stringify({ detail: 'No bar data available for symbol' }), { status: 404 });
  }
  throw new Error(`Unexpected cold chart request: ${url}`);
}) as typeof fetch;
try {
  const snapshot = await loadMarketSnapshot('test-token', { symbol: 'UUUU', timeframe: '1d', requireRealtime: true });
  assert(snapshot.kline === null, 'A cold cache must not manufacture OHLC');
  assert(snapshot.availability?.status === 'missing', 'Missing history remains visible in chart state');
  assert(snapshot.ticker?.last === 3.1, 'Independent latest-price result survives absent chart bars');
  assert(coldHeaders[0]?.get('X-ATI-Optional-Latest-Bar') === 'true', 'Only chart fallback opts into expected cache-miss handling');
  let required404 = false;
  try { await fetchLatestBar('test-token', { symbol: 'UUUU', timeframe: '1d' }); } catch { required404 = true; }
  assert(required404, 'Required latest-bar call still rejects the real 404');
  assert(coldHeaders[1]?.get('X-ATI-Optional-Latest-Bar') === null, 'Normal latest-bar callers do not suppress errors');
} finally { globalContext.fetch = originalFetch; }

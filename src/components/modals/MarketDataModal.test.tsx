import React from 'react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { JSDOM } from 'jsdom';
import i18n from '@i18n';
import type { ActiveSubscriptionSummaryPayload } from '@services/marketApi';
import MarketDataModal, { __TESTING__ } from './MarketDataModal';
import marketSubscriptionsReducer, { setMarketDataSubscriptions, setMarketDataSubscriptionsStatus } from '../../store/slices/marketSubscriptionsSlice';

const dom = globalThis.window
  ? { window: globalThis.window }
  : new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://localhost/',
      pretendToBeVisual: true
    });
const { window } = dom;
(globalThis as unknown as Record<string, unknown>).window = window;
(globalThis as unknown as Record<string, unknown>).document = window.document;
Object.defineProperty(globalThis, 'navigator', {
  value: window.navigator,
  writable: true,
  configurable: true
});
(globalThis as unknown as Record<string, unknown>).HTMLElement = window.HTMLElement;
(globalThis as unknown as Record<string, unknown>).Node = window.Node;
(globalThis as unknown as Record<string, unknown>).Event = window.Event;
(globalThis as unknown as Record<string, unknown>).MutationObserver = window.MutationObserver;
(globalThis as unknown as Record<string, unknown>).getComputedStyle = window.getComputedStyle.bind(window);
window.localStorage.setItem('algotrader.language', 'zh');
await i18n.changeLanguage('zh');

class TestWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readyState = TestWebSocket.CONNECTING;
  private readonly listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

  constructor(_url: string) {
    queueMicrotask(() => {
      this.readyState = TestWebSocket.OPEN;
      this.emit('open', new Event('open'));
    });
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    const handlers = this.listeners.get(type) ?? new Set<EventListenerOrEventListenerObject>();
    handlers.add(listener);
    this.listeners.set(type, handlers);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners.get(type)?.delete(listener);
  }

  send(data: string) {
    const message = JSON.parse(data) as { action?: string; topics?: string[] };
    if (message.action !== 'subscribe' || !message.topics?.includes('market_data.cache_scan')) return;
    const payloads = [
      { phase: 'started' },
      { phase: 'symbol', symbol: 'ES', file_count: 1, total_size: 4096 },
      { phase: 'timeframe', symbol: 'ES', timeframe: '1m', file_count: 1, total_size: 4096 },
      {
        phase: 'days',
        symbol: 'ES',
        timeframe: '1m',
        year: 2023,
        days: [{ date: '2023-01-01', status: 'complete' }],
        file_count: 1,
        total_size: 4096
      },
      { phase: 'complete', last_refreshed: '2023-01-02T03:00:00Z' }
    ];
    queueMicrotask(() => {
      for (const payload of payloads) {
        this.emit('message', {
          data: JSON.stringify({ type: 'event', event: 'market_data.cache_scan', payload })
        } as MessageEvent<string>);
      }
    });
  }

  close() {
    this.readyState = TestWebSocket.CLOSED;
  }

  private emit(type: string, event: Event) {
    for (const listener of this.listeners.get(type) ?? []) {
      if (typeof listener === 'function') listener(event);
      else listener.handleEvent(event);
    }
  }
}

globalThis.WebSocket = TestWebSocket as unknown as typeof WebSocket;

const originalDateNow = Date.now;
const fixedTestNow = new Date('2023-01-02T10:20:00Z').getTime();
Date.now = () => fixedTestNow;

interface FetchCall {
  url: string;
  init?: RequestInit;
}

const fetchCalls: FetchCall[] = [];
let directoryResponseSymbols: string[] = [];
let directoryResponseIntervals: string[] = [];
let directoryPreferredSymbol: string | null = null;
let shouldFailRefreshRequest = false;

interface RangePayload {
  entries: Array<Record<string, unknown>>;
  last_refreshed?: string;
}

const initialSymbolRangeResponse: RangePayload = {
  entries: [
    {
      symbol: 'ES',
      data_type: 'bar_1m',
      start: '2023-01-01T00:00:00Z',
      end: '2023-01-01T01:00:00Z',
      total_size: 4096,
      metadata: { updated_at: '2023-01-02T01:00:00Z' }
    },
    {
      symbol: 'ES',
      data_type: 'dom_depth',
      path: '/cache/dom/ES/20230101T010000Z-20230101T013000Z.parquet',
      size_bytes: 8192,
      metadata: { lastModified: '2023-01-02T02:00:00Z' }
    }
  ],
  last_refreshed: '2023-01-02T03:00:00Z'
};

const refreshedSymbolRangeResponse: RangePayload = {
  entries: [
    {
      symbol: 'ES',
      data_type: 'bar_1m',
      start: '2023-01-01T00:00:00Z',
      end: '2023-01-01T02:00:00Z',
      total_size: 8192,
      metadata: { updated_at: '2023-01-02T04:00:00Z' }
    },
    {
      symbol: 'ES',
      data_type: 'dom_depth',
      path: '/cache/dom/ES/20230101T020000Z-20230101T023000Z.parquet',
      size_bytes: 16_384,
      metadata: { lastModified: '2023-01-02T05:00:00Z' }
    }
  ],
  last_refreshed: '2023-01-02T05:30:00Z'
};

let symbolRangeResponse: RangePayload = initialSymbolRangeResponse;

const mockDirectorySymbols = ['ES'];
const mockDirectoryIntervals = ['1m'];
const refreshedDirectorySymbols = ['CL'];
const refreshedDirectoryIntervals = ['1m'];

directoryResponseSymbols = mockDirectorySymbols;
directoryResponseIntervals = mockDirectoryIntervals;

const createJsonResponse = (payload: unknown) => ({
  ok: true,
  status: 200,
  json: async () => payload,
  text: async () => JSON.stringify(payload)
});

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const baseSubscriptionsState = marketSubscriptionsReducer(undefined, { type: '@@INIT' } as never);

const createStore = (
  overrides?: {
    marketSubscriptions?: Partial<typeof baseSubscriptionsState>;
    auth?: Record<string, unknown>;
    market?: Record<string, unknown>;
    system?: Record<string, unknown>;
  }
) => {
  const authState = (overrides?.auth ?? { token: 'test-token' }) as Record<string, unknown>;
  const marketState =
    (overrides?.market ?? {
      symbols: [
        {
          symbol: 'ES',
          secType: 'FUT',
          exchange: 'CME',
          currency: 'USD',
          name: 'E-mini S&P'
        }
      ]
    }) as Record<string, unknown>;
  const subscriptionsState = clone({
    ...baseSubscriptionsState,
    ...(overrides?.marketSubscriptions ?? {})
  });
  const authReducer = (state = authState) => state;
  const marketReducer = (state = marketState) => state;
  const systemState = overrides?.system ?? { info: null };
  const systemReducer = (state = systemState) => state;
  return configureStore({
    reducer: {
      auth: authReducer,
      market: marketReducer,
      marketSubscriptions: marketSubscriptionsReducer,
      system: systemReducer
    },
    preloadedState: {
      auth: authState,
      market: marketState,
      marketSubscriptions: subscriptionsState,
      system: systemState
    }
  });
};

(globalThis as unknown as Record<string, unknown>).fetch = async (
  input: RequestInfo | URL,
  init?: RequestInit
) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : '';
  fetchCalls.push({ url, init });
  if (url.includes('/data/market/cache/summary')) {
    return createJsonResponse({
      symbols: [
        {
          symbol: 'ES',
          file_count: 1,
          total_size: 4096,
          timeframes: [
            {
              timeframe: '1m',
              file_count: 1,
              total_size: 4096,
              years: [{ year: 2023, days: [{ date: '2023-01-01', status: 'complete' }] }]
            }
          ]
        }
      ],
      last_refreshed: '2023-01-02T03:00:00Z'
    });
  }
  if (url.includes('/data/market/cache/scan') || url.includes('/data/market/cache/completeness')) {
    return createJsonResponse({ accepted: true });
  }
  if (url.includes('/data/market/catalog/refresh')) {
    if (shouldFailRefreshRequest) {
      return {
        ok: false,
        status: 500,
        json: async () => ({}),
        text: async () => '{}'
      };
    }
    return createJsonResponse({
      symbols: refreshedDirectorySymbols,
      intervals: refreshedDirectoryIntervals,
      preferred_symbol: 'CL'
    });
  }
  if (url.includes('/data/market/catalog/quick-scan')) {
    if (typeof init?.body === 'string' && init.body.includes('"refresh":true')) {
      symbolRangeResponse = clone(refreshedSymbolRangeResponse);
    }
    return createJsonResponse(clone(symbolRangeResponse));
  }
  if (url.includes('/data/market/catalog')) {
    const payload: Record<string, unknown> = {
      symbols: directoryResponseSymbols,
      intervals: directoryResponseIntervals
    };
    if (directoryPreferredSymbol) {
      payload.preferred_symbol = directoryPreferredSymbol;
    }
    return createJsonResponse(payload);
  }
  if (url.includes('/data/market/backfill/history')) {
    return createJsonResponse({
      command:
        'python scripts/data/run_backfill.py --direct-ib --ib-host 127.0.0.1 --ib-port 4001 --symbol ES --timeframe bar_1m --start 2022-01-01T00:00:00Z --end 2023-01-01T23:59:59Z --ib-client-id 105 --ib-client-id-fallbacks 106,107,108,109,110 --ib-historical-timeout 180 --ib-contract-details-timeout 30 --ib-request-pause 10 --ib-sub-span-days 3 --ib-retry-attempts 5 --ib-retry-delay 10 --ib-retry-backoff 2 --skip-if-cached --max-span-days 7',
      pid: 4321,
      script: 'scripts/data/run_backfill.py',
      run_backfill: 'run_backfill',
      started: true
    });
  }
  return createJsonResponse({});
};

await (async () => {
  fetchCalls.length = 0;
  directoryResponseSymbols = mockDirectorySymbols;
  directoryResponseIntervals = mockDirectoryIntervals;
  directoryPreferredSymbol = null;
  shouldFailRefreshRequest = false;
  symbolRangeResponse = clone(initialSymbolRangeResponse);
  const store = createStore();
  const renderResult = render(
    <Provider store={store}>
      <MarketDataModal open onClose={() => undefined} />
    </Provider>
  );
  await waitFor(() => {
    const buttons = Array.from(document.querySelectorAll('button'));
    if (buttons.some((element) => element.textContent?.includes('缓存管理'))) {
      throw new Error('Cache management tab must not be rendered');
    }
    if (buttons.some((element) => element.textContent?.includes('Backfill'))) {
      throw new Error('Backfill action must not be rendered');
    }
  });
  renderResult.unmount();
  await cleanup();
  return;
  /* Legacy backfill interaction coverage removed with the product capability.
  await waitFor(() => {
    const refreshValue = document.querySelector('.refreshValue') as HTMLElement | null;
    if (!refreshValue || !refreshValue.textContent || refreshValue.textContent.trim() === '—') {
      throw new Error('Coverage refresh timestamp should be visible');
    }
  });

  const symbolButton = (await waitFor(() => {
    const button = Array.from(document.querySelectorAll('button')).find((element) =>
      element.textContent?.trim() === 'ES'
    );
    if (!button) {
      throw new Error('Symbol node should render in coverage tree');
    }
    return button;
  })) as HTMLButtonElement;
  await user.click(symbolButton);

  await waitFor(() => {
    const trigger = Array.from(document.querySelectorAll('button')).find((element) =>
      element.textContent?.includes('Backfill')
    ) as HTMLButtonElement | undefined;
    if (!trigger) {
      throw new Error('Backfill button should be rendered');
    }
    if (trigger.disabled) {
      throw new Error('Backfill button should become enabled after selection');
    }
  });

  const backfillButton = Array.from(document.querySelectorAll('button')).find((element) =>
    element.textContent?.includes('Backfill')
  ) as HTMLButtonElement | undefined;
  assert(backfillButton, 'Backfill button should exist before opening confirmation');
  await user.click(backfillButton);

  const clientIdInput = (await waitFor(() => {
    const input = document.querySelector('input[type="number"]') as HTMLInputElement | null;
    if (!input) {
      throw new Error('ib-client-id input should be present in confirmation modal');
    }
    return input;
  })) as HTMLInputElement;
  const symbolInput = document.querySelector('input[aria-label="Backfill symbol"]') as HTMLInputElement | null;
  if (!symbolInput) {
    throw new Error('Backfill symbol input should be present in confirmation modal');
  }
  const dateInputs = Array.from(document.querySelectorAll('input[type="date"]')) as HTMLInputElement[];
  if (dateInputs.length < 2) {
    throw new Error('Start and end date inputs should be present in confirmation modal');
  }
  const [startInput, endInput] = dateInputs;
  const timeframeSelect = document.querySelector('select[aria-label="Backfill timeframe"]') as HTMLSelectElement | null;
  if (!timeframeSelect) {
    throw new Error('Backfill timeframe select should be present in confirmation modal');
  }
  const timeframeOptions = Array.from(timeframeSelect.options).map((option) => option.textContent?.trim());
  for (const expected of ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']) {
    if (!timeframeOptions.includes(expected)) {
      throw new Error(`Expected timeframe option ${expected} to be rendered`);
    }
  }
  await user.clear(symbolInput);
  await user.type(symbolInput, 'QQQ');
  await user.clear(clientIdInput);
  await user.type(clientIdInput, '105');
  await user.selectOptions(timeframeSelect, 'bar_5m');
  await user.clear(startInput);
  await user.type(startInput, '2022-01-01');
  await user.clear(endInput);
  await user.type(endInput, '2023-01-01');

  const confirmButton = Array.from(document.querySelectorAll('button')).find((element) =>
    element.textContent?.trim() === '运行'
  ) as HTMLButtonElement | undefined;
  assert(confirmButton, 'Confirmation button should exist');
  fireEvent.click(confirmButton);

  await waitFor(() => {
    const backfillCall = fetchCalls.find((call) => call.url.includes('/data/market/backfill/history'));
    if (!backfillCall) {
      throw new Error('Backfill request was not dispatched');
    }
    const body = backfillCall.init?.body ?? null;
    assert(typeof body === 'string', 'Backfill request body should be JSON encoded');
    const parsed = JSON.parse(body as string) as Record<string, unknown>;
    if (parsed.symbol !== 'QQQ') {
      throw new Error(`Expected edited symbol QQQ, received ${String(parsed.symbol)}`);
    }
    if (parsed.timeframe !== 'bar_5m') {
      throw new Error(`Expected timeframe bar_5m, received ${String(parsed.timeframe)}`);
    }
    if (parsed.ib_client_id !== 105) {
      throw new Error(`Expected ib_client_id 105, received ${String(parsed.ib_client_id)}`);
    }
    const fallbacks = parsed.ib_client_id_fallbacks as number[] | undefined;
    if (!Array.isArray(fallbacks) || fallbacks.join(',') !== '106,107,108,109,110') {
      throw new Error(`Expected ib_client_id_fallbacks 106-110, received ${String(fallbacks)}`);
    }
    if (parsed.start !== '2022-01-01T00:00:00Z' || parsed.end !== '2023-01-01T23:59:59Z') {
      throw new Error('Expected ISO date range to be sent to backend');
    }
  });

  await waitFor(() => {
    const command = document.querySelector('[data-testid="backfill-command"]');
    if (!command || !command.textContent?.includes('scripts/data/run_backfill.py')) {
      throw new Error('Command preview should render run_backfill script path');
    }
  });

  renderResult.unmount();
  await cleanup();
  */
})();

console.log('MarketDataModal cache tab removal test passed');

await (async () => {
  fetchCalls.length = 0;
  directoryResponseSymbols = mockDirectorySymbols;
  directoryResponseIntervals = mockDirectoryIntervals;
  directoryPreferredSymbol = null;
  shouldFailRefreshRequest = false;
  symbolRangeResponse = clone(initialSymbolRangeResponse);

  const store = createStore();

  const renderResult = render(
    <Provider store={store}>
      <MarketDataModal open onClose={() => undefined} />
    </Provider>
  );
  const user = userEvent.setup({ document: window.document });

  const subscriptionsTab = (await waitFor(() => {
    const button = Array.from(document.querySelectorAll('button')).find((element) =>
      element.textContent?.includes('实时订阅')
    );
    if (!button) {
      throw new Error('Subscriptions tab button should exist');
    }
    return button;
  })) as HTMLButtonElement;

  await user.click(subscriptionsTab);

  await waitFor(() => {
    const empty = document.querySelector('[data-testid="market-data-subs-empty"]');
    if (!empty) {
      throw new Error('Initial subscription refresh should settle to the empty state');
    }
  });

  store.dispatch(setMarketDataSubscriptionsStatus({ status: 'updating' }));

  await waitFor(() => {
    const loading = document.querySelector('[data-testid="market-data-subs-loading"]');
    if (!loading) {
      throw new Error('Loading indicator should render while status is updating');
    }
  });

  store.dispatch(setMarketDataSubscriptionsStatus({ status: 'idle', error: null }));

  await waitFor(() => {
    const empty = document.querySelector('[data-testid="market-data-subs-empty"]');
    if (!empty) {
      throw new Error('Empty state should display when no subscriptions are present');
    }
  });

  store.dispatch(setMarketDataSubscriptionsStatus({ status: 'idle', error: '同步失败' }));

  await waitFor(() => {
    const errorBanner = document.querySelector('[data-testid="market-data-subs-error"]');
    if (!errorBanner || !errorBanner.textContent?.includes('同步失败')) {
      throw new Error('Error banner should surface subscription errors from the store');
    }
  });

  const sampleSubscriptions: ActiveSubscriptionSummaryPayload[] = [
    {
      subscriptionId: 'sub-dom',
      symbol: 'ES',
      secType: 'FUT',
      metadata: { source: 'order_book' },
      streams: [
        {
          subscriptionId: 'sub-dom',
          streamType: 'dom',
          enabled: true,
          ownerCount: 1,
          totalReferences: 2,
          metadata: { channel: 'depth' },
          requestId: 'req-dom-1',
          subscribers: [
            {
              ownerId: 'ws:client-1',
              referenceCount: 2,
              metadata: { origin: 'alpha' },
              name: 'Strategy Alpha',
              subscribedAt: '2023-01-02T08:00:00Z',
              pushedAt: '2023-01-02T10:19:40Z'
            }
          ]
        }
      ],
      ownerCount: 1,
      owners: ['ws:client-1']
    },
    {
      subscriptionId: 'sub-bars',
      symbol: 'ES',
      secType: 'FUT',
      streams: [
        {
          subscriptionId: 'sub-bars',
          streamType: 'bars',
          enabled: true,
          ownerCount: 0,
          totalReferences: null,
          requestId: 'req-bars-1',
          subscribers: []
        }
      ],
      ownerCount: 0,
      owners: []
    },
    {
      subscriptionId: 'sub-ticker',
      symbol: 'AAPL',
      secType: 'STK',
      streams: [
        {
          subscriptionId: 'sub-ticker',
          streamType: 'ticker',
          enabled: true,
          ownerCount: 2,
          totalReferences: 2,
          diagnostics: {
            active: true,
            lastPushedAt: '2023-01-02T10:19:50Z'
          },
          subscribers: [
            {
              ownerId: 'ws:client-2',
              referenceCount: 1,
              name: 'Strategy Beta',
              subscribedAt: '1672646400000',
              pushedAt: '2023-01-02T09:40:00Z'
            },
            { ownerId: 'ws:client-3', referenceCount: 1 }
          ]
        }
      ],
      ownerCount: 2,
      owners: ['ws:client-2', 'ws:client-3']
    },
    {
      subscriptionId: 'sub-latest',
      symbol: 'MNQ',
      secType: 'FUT',
      streams: [
        {
          subscriptionId: 'sub-latest',
          streamType: 'latest_price',
          enabled: true,
          ownerCount: 1,
          totalReferences: 1,
          diagnostics: {
            active: true,
            restartCount: 2,
            pendingRestartAttempts: 1,
            lastPushedAt: '2023-01-02T10:19:55Z',
            lastRestartedAt: '2023-01-02T10:18:00Z'
          },
          subscribers: [
            {
              ownerId: 'ws:client-4',
              referenceCount: 1,
              name: 'Risk Guard',
              source: 'risk-service',
              subscribedAt: '2023-01-02T10:10:00Z',
              pushedAt: '2023-01-02T10:19:55Z'
            }
          ]
        }
      ],
      ownerCount: 1,
      owners: ['ws:client-4']
    }
  ];

  store.dispatch(
    setMarketDataSubscriptions({
      items: sampleSubscriptions,
      updatedAt: '2023-01-02T08:00:00Z',
      telemetry: { source: 'ws-feed', sequence: 42 },
      error: null
    })
  );
  store.dispatch(setMarketDataSubscriptionsStatus({ status: 'idle', error: null }));

  await waitFor(() => {
    const errorBanner = document.querySelector('[data-testid="market-data-subs-error"]');
    if (errorBanner) {
      throw new Error('Error banner should disappear once the error is cleared');
    }
    const sections = Array.from(document.querySelectorAll('section'));
    for (const [title, count] of [['DOM', '1'], ['Bars', '1'], ['最新价格', '1']]) {
      const section = sections.find((item) => item.querySelector('h3')?.textContent?.trim() === title);
      if (!section || !Array.from(section.querySelectorAll('span')).some((item) => item.textContent?.trim() === count)) {
        throw new Error(`${title} section should reflect its subscription count`);
      }
    }
    const source = document.querySelector('[data-testid="market-data-subs-source"]');
    if (!source || !source.textContent?.includes('ws-feed')) {
      throw new Error('Telemetry source should display the feed origin');
    }
  });

  await waitFor(() => {
    const rows = document.querySelectorAll('[data-testid="market-data-subs-row"]');
    if (rows.length !== 5) {
      throw new Error('Expected subscription rows for each stream subscriber');
    }

    // Find the row containing Strategy Alpha (should be the ES/dom row)
    const strategyAlphaRow = Array.from(rows).find(row =>
      row.textContent?.includes('Strategy Alpha')
    );
    if (!strategyAlphaRow) {
      throw new Error('Subscriber display should include the provided name "Strategy Alpha"');
    }
    if (!strategyAlphaRow.textContent?.includes('req-dom-1')) {
      throw new Error('Stream request identifier should be visible in the listing');
    }
    if (!strategyAlphaRow.textContent?.includes('秒前')) {
      throw new Error('Latest push timestamp should render as a relative duration');
    }

    const strategyBetaRow = Array.from(rows).find(row => row.textContent?.includes('Strategy Beta'));
    if (!strategyBetaRow) {
      throw new Error('Ticker subscriber row should be rendered for Strategy Beta');
    }
    if (!strategyBetaRow.textContent?.includes('10 秒前')) {
      throw new Error('Ticker subscriber push time should prefer stream diagnostics when newer');
    }

    const latestPriceRow = Array.from(rows).find(row => row.textContent?.includes('Risk Guard'));
    if (!latestPriceRow) {
      throw new Error('Latest price subscriber row should be rendered for Risk Guard');
    }
    if (!latestPriceRow.textContent?.includes('Latest Price')) {
      throw new Error('Latest price row should show the stream label');
    }
    if (!latestPriceRow.textContent?.includes('状态: 活跃')) {
      throw new Error('Latest price row should display the active recovery status');
    }
    if (!latestPriceRow.textContent?.includes('重启: 2')) {
      throw new Error('Latest price row should display the restart count');
    }

    const empty = document.querySelector('[data-testid="market-data-subs-empty"]');
    if (empty) {
      throw new Error('Empty state should be hidden once subscriptions are available');
    }
    const stopButton = Array.from(document.querySelectorAll('button')).find((element) =>
      element.textContent === '停止'
    );
    if (!stopButton) {
      throw new Error('Stop button should be available for active subscriptions');
    }
  });

  renderResult.unmount();
  await cleanup();
})();

console.log('MarketDataModal subscriptions state test passed');

await (async () => {
  const store = createStore();
  const renderResult = render(
    <Provider store={store}>
      <MarketDataModal open onClose={() => undefined} />
    </Provider>
  );
  const user = userEvent.setup({ document: window.document });

  const subscriptionsTab = (await waitFor(() => {
    const button = Array.from(document.querySelectorAll('button')).find((element) =>
      element.textContent?.includes('实时订阅')
    );
    if (!button) {
      throw new Error('Subscriptions tab button should exist for dedup test');
    }
    return button;
  })) as HTMLButtonElement;

  await user.click(subscriptionsTab);

  const sharedOwnerSubscriptions: ActiveSubscriptionSummaryPayload[] = [
    {
      subscriptionId: 'shared-owner-sub',
      symbol: 'ES',
      secType: 'FUT',
      streams: [
        {
          subscriptionId: 'shared-owner-sub',
          streamType: 'dom',
          enabled: true,
          ownerCount: 1,
          totalReferences: 2,
          requestId: 'req-shared',
          subscribers: [
            {
              ownerId: 'ws:owner-duplicate',
              referenceCount: 1,
              source: 'strategy-service',
              name: 'Dom1',
              subscribedAt: '2023-01-02T10:00:00Z',
              pushedAt: '2023-01-02T10:18:00Z'
            },
            {
              ownerId: 'ws:owner-duplicate',
              referenceCount: 1,
              source: 'momentum-service',
              name: 'Momentum5',
              subscribedAt: '2023-01-02T10:05:00Z',
              pushedAt: '2023-01-02T10:17:00Z'
            }
          ]
        }
      ],
      ownerCount: 1,
      owners: ['ws:owner-duplicate']
    }
  ];

  store.dispatch(
    setMarketDataSubscriptions({
      items: sharedOwnerSubscriptions,
      updatedAt: '2023-01-02T10:10:00Z',
      telemetry: { source: 'ws-feed' },
      error: null
    })
  );
  store.dispatch(setMarketDataSubscriptionsStatus({ status: 'idle', error: null }));

  await waitFor(() => {
    const rows = Array.from(document.querySelectorAll('[data-testid="market-data-subs-row"]'));
    if (rows.length !== 2) {
      throw new Error('Subscribers with different sources should render two distinct rows');
    }
    const rowTexts = rows.map((row) => row.textContent ?? '');
    if (!rowTexts.some((text) => text.includes('strategy-s…') && text.includes('Dom1'))) {
      throw new Error('First subscriber row should display the truncated strategy-service source and Dom1 label');
    }
    if (!rowTexts.some((text) => text.includes('momentum-s…') && text.includes('Momentum5'))) {
      throw new Error('Second subscriber row should display the truncated momentum-service source and Momentum5 label');
    }
    const sources = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="market-data-subscriber-source"]')
    );
    const strategySource = sources.find((source) => source.title === 'strategy-service');
    const momentumSource = sources.find((source) => source.title === 'momentum-service');
    if (strategySource?.textContent !== 'strategy-s…' || momentumSource?.textContent !== 'momentum-s…') {
      throw new Error('Long subscriber sources should show 10 characters and expose the full value as a hint');
    }
  });

  renderResult.unmount();
  await cleanup();
})();

console.log('MarketDataModal shared owner subscriber test passed');

await (async () => {
  const store = createStore();
  const renderResult = render(
    <Provider store={store}>
      <MarketDataModal open onClose={() => undefined} />
    </Provider>
  );
  const user = userEvent.setup({ document: window.document });

  const subscriptionsTab = await waitFor(() => {
    const button = Array.from(document.querySelectorAll('button')).find((element) =>
      element.textContent?.includes('实时订阅')
    );
    if (!button) {
      throw new Error('Subscriptions tab button should be available');
    }
    return button as HTMLButtonElement;
  });
  await user.click(subscriptionsTab);

  await waitFor(() => {
    const refreshButton = Array.from(document.querySelectorAll('button')).find(
      (element) => element.textContent === '刷新订阅'
    );
    if (!refreshButton) {
      throw new Error('Subscriptions tab should expose the explicit refresh action');
    }
    if (document.querySelector('[data-testid="market-data-streaming-toggle"]')) {
      throw new Error('Subscriptions must not allow disabling server-pushed updates');
    }
  });

  renderResult.unmount();
  await cleanup();
})();

console.log('MarketDataModal server-pushed subscriptions test passed');

await (async () => {
  fetchCalls.length = 0;
  directoryResponseSymbols = mockDirectorySymbols;
  directoryResponseIntervals = mockDirectoryIntervals;
  directoryPreferredSymbol = null;
  shouldFailRefreshRequest = false;
  symbolRangeResponse = clone(initialSymbolRangeResponse);
  const store = createStore();
  const renderResult = render(
    <Provider store={store}>
      <MarketDataModal open onClose={() => undefined} />
    </Provider>
  );

  const verboseStatus =
    'Stream update: the upstream provider reported a transient spike in load that should recover shortly after automated retries are processed.';
  const normalizedVerboseStatus = verboseStatus.replace(/\s+/g, ' ').trim();
  store.dispatch(
    setMarketDataSubscriptions({
      items: [],
      updatedAt: '2023-01-02T09:00:00Z',
      telemetry: { status: verboseStatus },
      error: null
    })
  );
  store.dispatch(setMarketDataSubscriptionsStatus({ status: 'idle', error: null }));

  // Switch to subscriptions tab to see telemetry
  const user = userEvent.setup({ document: window.document });
  const subscriptionsTab = Array.from(document.querySelectorAll('button')).find((element) =>
    element.textContent === '实时订阅'
  );
  if (subscriptionsTab) {
    await user.click(subscriptionsTab);
  }
  store.dispatch(
    setMarketDataSubscriptions({
      items: [],
      updatedAt: '2023-01-02T09:00:00Z',
      telemetry: { status: verboseStatus },
      error: null
    })
  );
  store.dispatch(setMarketDataSubscriptionsStatus({ status: 'idle', error: null }));

  await waitFor(() => {
    const source = document.querySelector('[data-testid="market-data-subs-source"]');
    if (!source || !source.textContent) {
      throw new Error('Telemetry label should render a fallback summary');
    }
    const content = source.textContent.trim();
    if (!content) {
      throw new Error('Telemetry label should not be empty when summary is available');
    }
    if (content.includes('{') || content.includes('}')) {
      throw new Error('Telemetry label should not render a JSON blob');
    }
    if (!content.endsWith('…')) {
      throw new Error('Telemetry label should truncate lengthy summaries with an ellipsis');
    }
    if (content.length > 80) {
      throw new Error('Telemetry label should be trimmed to a reasonable length');
    }
    const expectedPrefix = normalizedVerboseStatus.slice(0, 10);
    if (!content.startsWith(expectedPrefix)) {
      throw new Error('Telemetry label should begin with the normalized status message');
    }
  });

  renderResult.unmount();
  await cleanup();
})();

console.log('MarketDataModal telemetry summary fallback test passed');

/* Legacy cache-tab refresh coverage removed with the cache-management tab.
await (async () => {
  fetchCalls.length = 0;
  directoryResponseSymbols = mockDirectorySymbols;
  directoryResponseIntervals = mockDirectoryIntervals;
  directoryPreferredSymbol = null;
  shouldFailRefreshRequest = false;
  symbolRangeResponse = clone(initialSymbolRangeResponse);
  const store = createStore();
  const renderResult = render(
    <Provider store={store}>
      <MarketDataModal open onClose={() => undefined} />
    </Provider>
  );
  const user = userEvent.setup({ document: window.document });
  await clickCoverageTab(user);

  await waitFor(() => {
    const symbol = Array.from(document.querySelectorAll('button')).find(
      (element) => element.textContent?.trim() === 'ES'
    );
    if (!symbol) {
      throw new Error('Cached symbol should be rendered');
    }
  });

  const refreshButton = Array.from(document.querySelectorAll('button')).find((element) =>
    element.textContent?.includes('刷新缓存')
  ) as HTMLButtonElement | undefined;
  if (!refreshButton) {
    throw new Error('Refresh button should exist');
  }

  await user.click(refreshButton);

  await waitFor(() => {
    const postCall = fetchCalls.find((call) => call.url.includes('/data/market/cache/scan'));
    if (!postCall) {
      throw new Error('Cache scan request should be issued');
    }
    if ((postCall.init?.method ?? 'GET').toUpperCase() !== 'POST') {
      throw new Error('Cache scan request should use POST method');
    }
  });

  await waitFor(() => {
    const symbol = Array.from(document.querySelectorAll('button')).find(
      (element) => element.textContent?.trim() === 'ES'
    );
    if (!symbol) {
      throw new Error('Cached symbol should remain visible after refresh');
    }
  });

  renderResult.unmount();
  await cleanup();
})();

console.log('MarketDataModal cache refresh test passed');

await (async () => {
  fetchCalls.length = 0;
  directoryResponseSymbols = mockDirectorySymbols;
  directoryResponseIntervals = mockDirectoryIntervals;
  directoryPreferredSymbol = null;
  shouldFailRefreshRequest = true;
  symbolRangeResponse = clone(initialSymbolRangeResponse);

  const store = createStore();
  const renderResult = render(
    <Provider store={store}>
      <MarketDataModal open onClose={() => undefined} />
    </Provider>
  );
  const user = userEvent.setup({ document: window.document });
  await clickCoverageTab(user);

  await waitFor(() => {
    const element = Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'ES'
    );
    if (!element) {
      throw new Error('Cached symbol should be rendered');
    }
  });

  const refreshButton = Array.from(document.querySelectorAll('button')).find((element) =>
    element.textContent?.includes('刷新缓存')
  ) as HTMLButtonElement | undefined;
  if (!refreshButton) {
    throw new Error('Refresh button should exist');
  }

  const initialScanCalls = fetchCalls.filter((call) => call.url.includes('/data/market/cache/scan')).length;

  await user.click(refreshButton);

  await waitFor(() => {
    const scanCalls = fetchCalls.filter((call) => call.url.includes('/data/market/cache/scan')).length;
    if (scanCalls <= initialScanCalls) {
      throw new Error('A repeated cache refresh should issue another scan request');
    }
  });

  await waitFor(() => {
    const symbol = Array.from(document.querySelectorAll('button')).find(
      (element) => element.textContent?.trim() === 'ES'
    );
    if (!symbol) {
      throw new Error('Cached symbol should remain visible after repeated refresh');
    }
  });

  shouldFailRefreshRequest = false;
  directoryResponseSymbols = mockDirectorySymbols;
  directoryResponseIntervals = mockDirectoryIntervals;
  directoryPreferredSymbol = null;

  renderResult.unmount();
  await cleanup();
})();

console.log('MarketDataModal repeated cache refresh test passed');
*/

Date.now = originalDateNow;

// Resubscribe action and Bars display test
await (async () => {
  fetchCalls.length = 0;
  const store = createStore();
  const renderResult = render(
    <Provider store={store}>
      <MarketDataModal open onClose={() => undefined} />
    </Provider>
  );
  const user = userEvent.setup({ document: window.document });
  const subscriptionsTab = (await waitFor(() => {
    const button = Array.from(document.querySelectorAll('button')).find((element) =>
      element.textContent?.includes('实时订阅')
    );
    if (!button) {
      throw new Error('Subscriptions tab button should exist');
    }
    return button;
  })) as HTMLButtonElement;
  await user.click(subscriptionsTab);

  const sampleSubscriptions: ActiveSubscriptionSummaryPayload[] = [
    {
      subscriptionId: 'sub-bars-2',
      symbol: 'ES',
      secType: 'FUT',
      streams: [
        {
          subscriptionId: 'sub-bars-2',
          streamType: 'bars',
          enabled: true,
          ownerCount: 1,
          totalReferences: 1,
          requestId: 'req-bars-2',
          subscribers: [
            {
              ownerId: 'strategy-service',
              referenceCount: 1,
              source: 'Momentum5',
              name: 'Momentum5',
              subscribedAt: '2023-01-02T08:00:00Z',
              pushedAt: '2023-01-02T10:19:40Z'
            }
          ]
        }
      ],
      ownerCount: 1,
      owners: ['strategy-service']
    }
  ];
  store.dispatch(
    setMarketDataSubscriptions({
      items: sampleSubscriptions,
      updatedAt: '2023-01-02T08:00:00Z',
      telemetry: { source: 'ws-feed' },
      error: null
    })
  );
  store.dispatch(setMarketDataSubscriptionsStatus({ status: 'idle', error: null }));

  await waitFor(() => {
    const rows = document.querySelectorAll('[data-testid="market-data-subs-row"]');
    if (rows.length !== 1) {
      throw new Error('Bars subscriber row should render');
    }
    const text = rows[0]?.textContent ?? '';
    if (!text.includes('Momentum5')) {
      throw new Error('Bars subscriber should display Momentum5 as name/source');
    }
  });

  (globalThis as unknown as Record<string, unknown>).fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : '';
    fetchCalls.push({ url, init });
    if (url.includes('/market/subscription/resubscribe')) {
      return createJsonResponse({ active: 1, restarted: 1, status: 'complete' });
    }
    return createJsonResponse({});
  };

  const resubscribeButton = (await waitFor(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((el) => el.textContent === '重连');
    if (!btn) {
      throw new Error('Resubscribe button should be available');
    }
    return btn;
  })) as HTMLButtonElement;
  await user.click(resubscribeButton);

  await waitFor(() => {
    const call = fetchCalls.find((c) => c.url.includes('/market/subscription/resubscribe'));
    if (!call) {
      throw new Error('Resubscribe request should be issued');
    }
    if ((call.init?.method ?? 'GET').toUpperCase() !== 'POST') {
      throw new Error('Resubscribe request should use POST method');
    }
  });

  renderResult.unmount();
  await cleanup();
})();

console.log('MarketDataModal resubscribe and Bars display test passed');

await (async () => {
  const progressFromEnqueue = __TESTING__.extractBackfillChunkProgress(
    'Enqueued job backfill-123 for chunk 77/312'
  );
  if (!progressFromEnqueue) {
    throw new Error('Chunk progress should be parsed from enqueue log lines');
  }
  if (progressFromEnqueue.current !== 77 || progressFromEnqueue.total !== 312) {
    throw new Error('Chunk progress should preserve the parsed current/total values');
  }

  const progressFromSummary = __TESTING__.extractBackfillChunkProgress(
    'chunk 300/300: 2021-01-01T00:00:00+00:00 -> 2021-01-02T00:00:00+00:00 target_bars=10 actual_bars=10'
  );
  if (!progressFromSummary) {
    throw new Error('Chunk progress should be parsed from summary log lines');
  }
  if (progressFromSummary.current !== 300 || progressFromSummary.total !== 300) {
    throw new Error('Chunk progress should parse completed summary values');
  }

  const invalidProgress = __TESTING__.extractBackfillChunkProgress('waiting for logs');
  if (invalidProgress !== null) {
    throw new Error('Non-chunk log lines should not produce chunk progress');
  }
})();

console.log('MarketDataModal chunk progress parser test passed');

await (async () => {
  await i18n.changeLanguage('zh');
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push({ url, init });
    if (url.includes('/data/market/local-bars?')) return createJsonResponse({
      items: [{ symbol: 'LOCAL_ONLY', timeframe: '1m', start: null, end: null, row_count: 0, file_count: 1, status: 'unreadable', coverage: 'observed_bounds', warnings: ['UNREADABLE_FILE'] }], next_cursor: null, scanned_at: null
    });
    return createJsonResponse({ items: [], subscriptions: [], targets: [] });
  }) as typeof fetch;
  const store = createStore();
  const user = userEvent.setup({ document: window.document });
  const modal = render(<Provider store={store}><MarketDataModal open onClose={() => {}} /></Provider>);
  if (calls.some(call => call.url.includes('/data/market/local-bars'))) throw new Error('Local coverage must be lazy until tab opens');
  await user.click(modal.getByText('本地 K 线数据'));
  await waitFor(() => { if (!modal.queryByText('LOCAL_ONLY')) throw new Error('Local coverage should be shown'); });
  if (modal.queryByText('Backfill') || modal.queryByText('删除选中')) throw new Error('Local status tab must not expose old mutation controls');
  if (!modal.queryByText('读取失败')) throw new Error('Unreadable local files must not become empty');
  if (calls.some(call => (call.init?.method ?? 'GET') !== 'GET')) throw new Error('Opening local data tab must not invoke mutation or scan POST');
  await user.click(modal.getByText('实时订阅'));
  if (modal.queryByText('LOCAL_ONLY')) throw new Error('Leaving local tab unmounts its state');
  modal.unmount(); cleanup();
})();
console.log('MarketDataModal local coverage tab integration passed');

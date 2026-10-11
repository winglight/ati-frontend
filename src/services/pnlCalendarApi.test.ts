const assertEqual = (actual: unknown, expected: unknown, message: string): void => {
  if (actual !== expected) {
    throw new Error(`${message}\nExpected: ${expected}\nReceived: ${actual}`);
  }
};

import type { OrderItem } from '@features/dashboard/types';
import { getPnLCalendarOverview, getPnLCalendarTrades, mapPnLCalendarTrades } from './pnlCalendarApi.js';

const createOrder = (id: string, executedAt: string): OrderItem => ({
  id,
  adapterId: 'ibkr_paper',
  symbol: 'MES',
  side: 'buy',
  type: 'market',
  quantity: 1,
  filled: 1,
  status: 'filled',
  source: 'test',
  updatedAt: executedAt,
  executedAt,
  pnl: 100,
  realizedPnl: 100
});

const mapped = mapPnLCalendarTrades([
  createOrder('1', '2026-01-12T00:30:00Z'),
  createOrder('2', '2026-01-14T15:30:00Z'),
  createOrder('3', '2026-01-10T15:30:00Z')
]);

assertEqual(
  mapped[0]?.TradeDate,
  '2026-01-12',
  'Sunday evening session should roll forward to Monday trade date'
);
assertEqual(mapped[1]?.TradeDate, '2026-01-14', 'Weekday trade date should remain unchanged');
assertEqual(
  mapped[2]?.TradeDate,
  '2026-01-09',
  'Saturday trade date should roll back to Friday to avoid weekend calendar entries'
);

console.log('pnlCalendarApi trade-date mapping tests passed');

const overviewPayload = {
  trades: [],
  days: [],
  month_anchor: '2026-06-01',
  strategy_options: [],
  base_symbol_options: [],
  trade_dates: [],
  month_summary: {
    netPnl: 0,
    tradeCount: 0,
    symbolCount: 0,
    winRate: null,
    roi: null
  },
  stats: {
    netPnl: 0,
    totalTrades: 0,
    winRate: null,
    avgTradePnl: null,
    profitFactor: null,
    avgWinLossRatio: null,
    maxDrawdown: null,
    avgDurationMinutes: null,
    avgDailyPnl: null,
    profitDayRate: null,
    winCount: 0,
    lossCount: 0,
    flatCount: 0,
    dayWinCount: 0,
    dayLossCount: 0,
    dayFlatCount: 0
  },
  charts: {
    dailyNet: { labels: [], data: [] },
    dailyCumulative: { labels: [], data: [] },
    drawdown: { labels: [], data: [] },
    durationPerformance: { labels: [], net: [], winRate: [] },
    timePerformance: { labels: [], net: [], winRate: [] },
    symbolPerformance: { labels: [], data: [] },
    topProfitableSymbols: [],
    mostLossSymbols: [],
    weeklyStats: {
      labels: [],
      net: [],
      tradeCount: [],
      winRate: [],
      profitAmount: [],
      lossAmount: [],
      avgWinLossRatio: []
    }
  }
};

const emptySeries = { labels: [], data: [] };
const emptyDualSeries = { labels: [], net: [], winRate: [] };
const emptyWeeklySeries = {
  labels: [],
  net: [],
  tradeCount: [],
  winRate: [],
  profitAmount: [],
  lossAmount: [],
  avgWinLossRatio: []
};
const responseForPath = (path: string): unknown => {
  if (path.includes('/overview')) {
    return overviewPayload;
  }
  if (path.includes('/calendar')) {
    return {
      days: overviewPayload.days,
      month_anchor: overviewPayload.month_anchor,
      strategy_options: overviewPayload.strategy_options,
      base_symbol_options: overviewPayload.base_symbol_options,
      trade_dates: overviewPayload.trade_dates,
      month_summary: overviewPayload.month_summary
    };
  }
  if (path.includes('/performance')) {
    return overviewPayload.stats;
  }
  if (path.includes('/charts/daily')) {
    return {
      dailyNet: emptySeries,
      dailyCumulative: emptySeries,
      drawdown: emptySeries
    };
  }
  if (path.includes('/charts/duration') || path.includes('/charts/time')) {
    return emptyDualSeries;
  }
  if (path.includes('/charts/symbols')) {
    return {
      symbolPerformance: emptySeries,
      topProfitableSymbols: [],
      mostLossSymbols: []
    };
  }
  if (path.includes('/charts/weekly')) {
    return emptyWeeklySeries;
  }
  throw new Error(`Unexpected PnL Calendar request path: ${path}`);
};

let fetchCount = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  fetchCount += 1;
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  return new Response(JSON.stringify(responseForPath(url)), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}) as typeof fetch;

const [firstOverview, secondOverview] = await Promise.all([
  getPnLCalendarOverview('token-a', { monthAnchor: '2026-06-01' }),
  getPnLCalendarOverview('token-a', { monthAnchor: '2026-06-01' })
]);

globalThis.fetch = originalFetch;

assertEqual(fetchCount, 1, 'Concurrent identical PnL Calendar overview requests should share one aggregate endpoint fetch');
assertEqual(firstOverview.monthAnchor, '2026-06-01', 'First overview response should normalize month anchor');
assertEqual(secondOverview.monthAnchor, '2026-06-01', 'Second overview response should reuse normalized result');

console.log('pnlCalendarApi overview request dedupe tests passed');

let detailRequestUrl = '';
globalThis.fetch = (async (input: RequestInfo | URL) => {
  detailRequestUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  return new Response(JSON.stringify({
    date: '2026-06-08',
    symbol: 'MNQ',
    trades: [
      {
        TransactionID: '42',
        EntryTransactionID: '41',
        PnlAllocation: 'entry_price',
        Symbol: 'MNQ',
        TradeDate: '2026-06-08',
        DateTime: '2026-06-08T15:00:00Z',
        Quantity: 1,
        FifoPnlRealized: 25,
        'Buy/Sell': 'Sell',
        OpenDateTime: '2026-06-08T14:00:00Z'
      }
    ]
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}) as typeof fetch;

const details = await getPnLCalendarTrades('token-a', {
  date: '2026-06-08',
  symbol: 'MNQ',
  strategy: 'console'
});

globalThis.fetch = originalFetch;

assertEqual(
  detailRequestUrl.includes('/orders/pnl-calendar/trades?'),
  true,
  'PnL Calendar details should request the lazy trade details endpoint'
);
assertEqual(
  detailRequestUrl.includes('date=2026-06-08') && detailRequestUrl.includes('symbol=MNQ') && detailRequestUrl.includes('strategy=console'),
  true,
  'PnL Calendar details should include date, symbol and strategy query params'
);
assertEqual(details.trades.length, 1, 'PnL Calendar details should normalize returned trades');
assertEqual(details.trades[0]?.TransactionID, '42', 'PnL Calendar details should preserve transaction id');
assertEqual(details.trades[0]?.EntryTransactionID, '41', 'Split details should preserve the opening id');
assertEqual(details.trades[0]?.PnlAllocation, 'entry_price', 'Split details should preserve the allocation method');

console.log('pnlCalendarApi trade details request tests passed');

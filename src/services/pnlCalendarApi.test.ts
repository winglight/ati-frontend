const assertEqual = (actual: unknown, expected: unknown, message: string): void => {
  if (actual !== expected) {
    throw new Error(`${message}\nExpected: ${expected}\nReceived: ${actual}`);
  }
};

import type { OrderItem } from '@features/dashboard/types';
import { getPnLCalendarOverview, mapPnLCalendarTrades } from './pnlCalendarApi.js';

const createOrder = (id: string, executedAt: string): OrderItem => ({
  id,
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

let fetchCount = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = (async () => {
  fetchCount += 1;
  return new Response(JSON.stringify(overviewPayload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}) as typeof fetch;

const [firstOverview, secondOverview] = await Promise.all([
  getPnLCalendarOverview('token-a', { monthAnchor: '2026-06-01' }),
  getPnLCalendarOverview('token-a', { monthAnchor: '2026-06-01' })
]);

globalThis.fetch = originalFetch;

assertEqual(fetchCount, 1, 'Concurrent identical PnL Calendar overview requests should share one fetch');
assertEqual(firstOverview.monthAnchor, '2026-06-01', 'First overview response should normalize month anchor');
assertEqual(secondOverview.monthAnchor, '2026-06-01', 'Second overview response should reuse normalized result');

console.log('pnlCalendarApi overview request dedupe tests passed');

const assertEqual = (actual: unknown, expected: unknown, message: string): void => {
  if (actual !== expected) {
    throw new Error(`${message}\nExpected: ${expected}\nReceived: ${actual}`);
  }
};

import { getPnLCalendarOverview, getPnLCalendarTrades, PnLCalendarUnavailableError } from './pnlCalendarApi.js';

const overviewPayload = {
  trades: [],
  weeklyMetrics: [{weekStart:'2026-06-01',tradeCount:1,netPnl:294,winRate:1,maxWin:197.5,maxLoss:0,followsDailyLimit:true}],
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

assertEqual(firstOverview.weeklyMetrics?.[0]?.tradeCount, 1, 'Weekly journal must use canonical closed rounds even when fill details are unloaded');
assertEqual(firstOverview.weeklyMetrics?.[0]?.netPnl, 294, 'Weekly journal must preserve canonical net PnL');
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

const incompletePayload = {
  ...overviewPayload,
  strategy_options: ['console'],
  base_symbol_options: ['MNQ'],
  ledgerRevision: 'ledger-42',
  calculationVersion: 'fifo-v2',
  quality: {
    status: 'INCOMPLETE',
    metricStatus: 'UNAVAILABLE',
    issues: [
      { code: 'MISSING_OPENING_LOT', fillId: 'fill-42', orderId: 'order-42', at: '2026-10-01T14:00:00Z', owner: 'console' },
      { code: 'UNRESOLVED_ENTRY_LINK', fillId: 'fill-43' }
    ]
  },
  month_summary: { ...overviewPayload.month_summary, netPnl: null, tradeCount: null },
  stats: { ...overviewPayload.stats, netPnl: null, totalTrades: null }
};

const mockResponse = (payload: unknown, status = 200): void => {
  globalThis.fetch = (async () => new Response(JSON.stringify(payload), {
    status, headers: { 'Content-Type': 'application/json' }
  })) as typeof fetch;
};

const captureOverviewError = async (payload: unknown, status = 200): Promise<Error> => {
  mockResponse(payload, status);
  try {
    await getPnLCalendarOverview('quality-token', { monthAnchor: '2026-10-01' });
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error('Expected unavailable PnL to reject before numeric normalization');
};

try {
  const incomplete = await captureOverviewError(incompletePayload);
  assertEqual(incomplete instanceof PnLCalendarUnavailableError, true, 'Incomplete 200 responses must be explicitly unavailable, not zero PnL');
  if (!(incomplete instanceof PnLCalendarUnavailableError)) throw incomplete;
  assertEqual(incomplete.quality.issues[0]?.fillId, 'fill-42', 'Issue fill location should survive normalization');
  assertEqual(incomplete.quality.issues[0]?.orderId, 'order-42', 'Issue order location should survive normalization');
  assertEqual(incomplete.quality.issues[0]?.at, '2026-10-01T14:00:00Z', 'Issue timestamp should survive normalization');
  assertEqual(incomplete.strategyOptions?.[0], 'console', 'Incomplete accounting must preserve strategy filters');
  assertEqual(incomplete.baseSymbolOptions?.[0], 'MNQ', 'Incomplete accounting must preserve symbol filters');
  assertEqual(incomplete.monthAnchor, '2026-06-01', 'Incomplete accounting must preserve month metadata');
  assertEqual(incomplete.ledgerRevision, 'ledger-42', 'Incomplete accounting must retain ledger provenance');
  assertEqual(incomplete.calculationVersion, 'fifo-v2', 'Incomplete accounting must retain calculation provenance');
  assertEqual('stats' in incomplete, false, 'Unavailable errors must not fabricate normalized zero statistics');

  const legacy = await captureOverviewError({ detail: 'PERFORMANCE_INCOMPLETE: MISSING_OPENING_LOT, UNRESOLVED_ENTRY_LINK' }, 409);
  assertEqual(legacy instanceof PnLCalendarUnavailableError, true, 'Legacy 409 response must keep accounting errors distinguishable');
  if (!(legacy instanceof PnLCalendarUnavailableError)) throw legacy;
  assertEqual(legacy.quality.issues[1]?.code, 'UNRESOLVED_ENTRY_LINK', 'Legacy issue codes must remain visible');
  assertEqual(legacy.strategyOptions, null, 'Legacy errors must distinguish missing filter metadata from an empty option list');

  const structured = await captureOverviewError({ detail: incompletePayload }, 409);
  assertEqual(structured instanceof PnLCalendarUnavailableError, true, 'Structured 409 quality must be retained');

  const scopeError = await captureOverviewError({ detail: { code: 'AMBIGUOUS_ACCOUNT', message: 'Select an account' } }, 409);
  assertEqual(scopeError.message, 'Select an account', 'Scope conflicts must remain request failures');
  assertEqual(scopeError instanceof PnLCalendarUnavailableError, false, 'Scope conflicts must not be misclassified as accounting quality');

  const serverError = await captureOverviewError({ detail: 'Temporary failure' }, 500);
  assertEqual(serverError.message, 'Temporary failure', 'Server errors must remain visible');

  const unlabelledNull = await captureOverviewError({ ...incompletePayload, quality: undefined });
  assertEqual(unlabelledNull.message, 'PnL metrics are unavailable', 'Unlabelled null totals must not silently normalize to zero');

  mockResponse({ ...overviewPayload, quality: { status: 'COMPLETE', issues: [] }, ledgerRevision: 'ledger-43' });
  const recovered = await getPnLCalendarOverview('quality-token', { monthAnchor: '2026-10-01' });
  assertEqual(recovered.stats.netPnl, 0, 'A genuine complete zero-PnL period remains zero');
  assertEqual(recovered.quality?.status, 'COMPLETE', 'Complete quality metadata should survive normalization');
  assertEqual(recovered.ledgerRevision, 'ledger-43', 'Complete data should retain ledger provenance');
} finally {
  globalThis.fetch = originalFetch;
}

console.log('pnlCalendarApi incomplete accounting and recovery tests passed');

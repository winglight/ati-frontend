import { registerSessionCache } from './sessionCache';
import { resolveRequestUrl } from './config.js';

export interface PnLCalendarTrade {
  TransactionID: string;
  RoundTripID?: string | null;
  RoundTripOpenDateTime?: string | null;
  RoundTripCloseDateTime?: string | null;
  RoundTripCompleted?: boolean;
  Commission?: number | null;
  GrossPnlRealized?: number | null;
  EntryTransactionID?: string | null;
  PnlAllocation?: 'entry_price' | 'quantity' | null;
  Symbol: string;
  TradeDate: string;
  DateTime: string;
  Quantity: number;
  FifoPnlRealized: number;
  'Buy/Sell': 'Buy' | 'Sell';
  OpenDateTime: string | null;
  TradeAmount?: number | null;
  NetRoi?: number | null;
  Instrument?: string | null;
  Strategy?: string | null;
  StrategyName?: string | null;
  PositionSide?: 'Long' | 'Short' | null;
  AttributedStrategyIds?: string[];
  AttributedStrategyNames?: string[];
  PositionEffect?: string | null;
}

export interface PnLCalendarGroup {
  matchedSegmentCount?: number | null;
  key: string;
  date: string;
  symbol: string;
  instrument: string | null;
  side: 'Long' | 'Short' | 'Mixed';
  tradeTimes: number;
  netPnl: number;
  netRoi: number | null;
  winCount: number;
  absPnl: number;
  roi: number | null;
  openDateTime: string | null;
  trades: PnLCalendarTrade[];
}

export interface PnLCalendarDayAggregate {
  matchedSegmentCount?: number | null;
  date: string;
  netPnl: number;
  tradeCount: number;
  symbolCount: number;
  winRate: number | null;
  roi: number | null;
  trades: PnLCalendarTrade[];
  groups: PnLCalendarGroup[];
}

export interface PnLCalendarMonthSummary {
  matchedSegmentCount?: number | null;
  netPnl: number;
  tradeCount: number;
  symbolCount: number;
  winRate: number | null;
  roi: number | null;
}

export interface PnLCalendarStats {
  matchedSegmentCount?: number | null;
  netPnl: number;
  totalTrades: number;
  winRate: number | null;
  avgTradePnl: number | null;
  profitFactor: number | null;
  avgWinLossRatio: number | null;
  maxDrawdown: number | null;
  avgDurationMinutes: number | null;
  avgDailyPnl: number | null;
  profitDayRate: number | null;
  winCount: number;
  lossCount: number;
  flatCount: number;
  dayWinCount: number;
  dayLossCount: number;
  dayFlatCount: number;
}

interface PnLCalendarSeriesData {
  labels: string[];
  data: number[];
}

interface PnLCalendarDualSeriesData {
  labels: string[];
  net: number[];
  winRate: number[];
}

interface PnLCalendarWeeklySeriesData {
  labels: string[];
  net: number[];
  tradeCount: number[];
  winRate: number[];
  profitAmount: number[];
  lossAmount: number[];
  avgWinLossRatio: Array<number | null>;
}

export interface PnLCalendarSymbolPerformanceRow {
  symbol: string;
  net: number;
  profit: number;
  loss: number;
  trades: number;
}

export interface PnLCalendarCharts {
  dailyNet: PnLCalendarSeriesData;
  dailyCumulative: PnLCalendarSeriesData;
  drawdown: PnLCalendarSeriesData;
  durationPerformance: PnLCalendarDualSeriesData;
  timePerformance: PnLCalendarDualSeriesData;
  symbolPerformance: PnLCalendarSeriesData;
  topProfitableSymbols: PnLCalendarSymbolPerformanceRow[];
  mostLossSymbols: PnLCalendarSymbolPerformanceRow[];
  weeklyStats: PnLCalendarWeeklySeriesData;
}

export interface PnLCalendarQualityIssue {
  code: string;
  [key: string]: unknown;
}

export interface PnLCalendarQuality {
  status: string;
  metricStatus?: string;
  excludedIssues?: PnLCalendarQualityIssue[];
  issues: PnLCalendarQualityIssue[];
}

export interface PnLReportingScope {
  policy: 'paper_matched_only';
  mode: 'PAPER';
  hasMatchedTrades: boolean;
  matchedExecutionCount: number;
  matchedQuantity: string;
  excludedExecutionCount: number;
  excludedQuantity: string;
  exclusions: Array<{ fillId: string; orderId: string; reason: string; quantity: string; owner?: string | null; at?: string | null }>;
}

export class PnLCalendarUnavailableError extends Error {
  readonly quality: PnLCalendarQuality;
  readonly strategyOptions: string[] | null;
  readonly baseSymbolOptions: string[] | null;
  readonly monthAnchor: string | null;
  readonly ledgerRevision: string | null;
  readonly calculationVersion: string | null;

  constructor(payload: Record<string, unknown>, quality: PnLCalendarQuality) {
    const codes = [...new Set(quality.issues.map((issue) => issue.code))];
    super(`PERFORMANCE_INCOMPLETE${codes.length ? `: ${codes.join(', ')}` : ''}`);
    this.name = 'PnLCalendarUnavailableError';
    this.quality = quality;
    this.strategyOptions = Array.isArray(payload.strategy_options) ? normalizeStringList(payload.strategy_options) : null;
    this.baseSymbolOptions = Array.isArray(payload.base_symbol_options) ? normalizeStringList(payload.base_symbol_options) : null;
    this.monthAnchor = typeof payload.month_anchor === 'string' ? payload.month_anchor : null;
    this.ledgerRevision = typeof payload.ledgerRevision === 'string' ? payload.ledgerRevision : null;
    this.calculationVersion = typeof payload.calculationVersion === 'string' ? payload.calculationVersion : null;
  }
}

// A successful matched-only report with no pairs is an explicit non-numeric
// result. Keep it out of the numeric adapter, just like unavailable accounting.
export class PnLCalendarNoMatchesError extends PnLCalendarUnavailableError {
  constructor(payload: Record<string, unknown>, quality: PnLCalendarQuality, readonly reportingScope: PnLReportingScope) {
    super(payload, quality);
    this.name = 'PnLCalendarNoMatchesError';
    this.message = 'NO_MATCHED_TRADES';
  }
}

export interface PnLCalendarOverview {
  reportingScope?: PnLReportingScope;
  quality?: PnLCalendarQuality;
  ledgerRevision?: string | null;
  calculationVersion?: string | null;
  weeklyMetrics?: Array<{weekStart: string; tradeCount: number; netPnl: number; winRate: number | null; maxWin: number; maxLoss: number; followsDailyLimit: boolean}>;
  trades: PnLCalendarTrade[];
  monthAnchor: string | null;
  strategyOptions: string[];
  baseSymbolOptions: string[];
  tradeDates: string[];
  days: PnLCalendarDayAggregate[];
  monthSummary: PnLCalendarMonthSummary;
  stats: PnLCalendarStats;
  charts: PnLCalendarCharts;
}

export interface PnLCalendarTradesResponse {
  quality?: PnLCalendarQuality;
  reportingScope?: PnLReportingScope;
  date: string;
  symbol: string;
  trades: PnLCalendarTrade[];
}

const requestJson = async <T>(path: string, token: string, signal?: AbortSignal): Promise<T> => {
  const response = await fetch(resolveRequestUrl(path), {
    signal,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`
    }
  });

  if (!response.ok) {
    let payload: Record<string, unknown> = {};
    try {
      payload = toRecord(await response.json());
    } catch {
      // Non-JSON gateway errors still produce a visible request failure.
    }
    const detail = payload.detail;
    const structuredDetail = toRecord(detail);
    const quality = normalizeQuality(structuredDetail.quality ?? payload.quality);
    if (quality && isUnavailableQuality(quality)) {
      throw new PnLCalendarUnavailableError({ ...payload, ...structuredDetail }, quality);
    }
    if (typeof detail === 'string' && detail.startsWith('PERFORMANCE_INCOMPLETE')) {
      const codes = detail.replace(/^PERFORMANCE_INCOMPLETE\s*:?\s*/, '').split(',').map((code) => code.trim()).filter(Boolean);
      throw new PnLCalendarUnavailableError(payload, {
        status: 'INCOMPLETE',
        metricStatus: 'UNAVAILABLE',
        issues: codes.map((code) => ({ code }))
      });
    }
    const message = typeof detail === 'string' ? detail
      : typeof structuredDetail.message === 'string' ? structuredDetail.message
        : typeof structuredDetail.code === 'string' ? structuredDetail.code
          : `PnL Calendar request failed (${response.status})`;
    throw new Error(message);
  }

  return (await response.json()) as T;
};

const normalizeTrade = (payload: unknown): PnLCalendarTrade | null => {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const record = payload as Record<string, unknown>;
  return {
    TransactionID: typeof record.TransactionID === 'string' ? record.TransactionID : '',
    RoundTripID: typeof record.RoundTripID === 'string' && record.RoundTripID.trim() ? record.RoundTripID : null,
    RoundTripOpenDateTime: typeof record.RoundTripOpenDateTime === 'string' ? record.RoundTripOpenDateTime : null,
    RoundTripCloseDateTime: typeof record.RoundTripCloseDateTime === 'string' ? record.RoundTripCloseDateTime : null,
    RoundTripCompleted: record.RoundTripCompleted === true,
    Commission: normalizeNullableNumber(record.Commission),
    GrossPnlRealized: normalizeNullableNumber(record.GrossPnlRealized),
    EntryTransactionID: typeof record.EntryTransactionID === 'string' ? record.EntryTransactionID : null,
    PnlAllocation: record.PnlAllocation === 'entry_price' || record.PnlAllocation === 'quantity' ? record.PnlAllocation : null,
    Symbol: typeof record.Symbol === 'string' ? record.Symbol : '',
    TradeDate: typeof record.TradeDate === 'string' ? record.TradeDate : '',
    DateTime: typeof record.DateTime === 'string' ? record.DateTime : '',
    Quantity: typeof record.Quantity === 'number' ? record.Quantity : Number(record.Quantity ?? 0),
    FifoPnlRealized:
      typeof record.FifoPnlRealized === 'number' ? record.FifoPnlRealized : Number(record.FifoPnlRealized ?? 0),
    'Buy/Sell': record['Buy/Sell'] === 'Sell' ? 'Sell' : 'Buy',
    OpenDateTime: typeof record.OpenDateTime === 'string' ? record.OpenDateTime : null,
    TradeAmount:
      typeof record.TradeAmount === 'number'
        ? record.TradeAmount
        : record.TradeAmount === null || record.TradeAmount === undefined || record.TradeAmount === ''
          ? null
          : Number(record.TradeAmount),
    NetRoi: normalizeNullableNumber(record.NetRoi),
    Instrument: typeof record.Instrument === 'string' ? record.Instrument : null,
    Strategy: typeof record.Strategy === 'string' ? record.Strategy : null,
    StrategyName: typeof record.StrategyName === 'string' ? record.StrategyName : null,
    PositionSide: record.PositionSide === 'Short' ? 'Short' : record.PositionSide === 'Long' ? 'Long' : null,
    AttributedStrategyIds: normalizeStringList(record.AttributedStrategyIds),
    AttributedStrategyNames: normalizeStringList(record.AttributedStrategyNames),
    PositionEffect: typeof record.PositionEffect === 'string' ? record.PositionEffect : null
  };
};

const normalizeTradeList = (payload: unknown): PnLCalendarTrade[] =>
  Array.isArray(payload) ? payload.map(normalizeTrade).filter(Boolean) as PnLCalendarTrade[] : [];

const normalizeNumber = (value: unknown): number => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
};

const normalizeNullableNumber = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const normalizeStringList = (payload: unknown): string[] =>
  Array.isArray(payload) ? payload.map((item) => String(item)).filter((item) => item.trim().length > 0) : [];

// Optional additive metadata: absent/null is unknown, never an invented zero.
const normalizeMatchedSegmentCount = (value: unknown): number | null | undefined =>
  value === undefined ? undefined : typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

const normalizeGroup = (payload: unknown): PnLCalendarGroup | null => {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const record = payload as Record<string, unknown>;
  return {
    key: typeof record.key === 'string' ? record.key : '',
    date: typeof record.date === 'string' ? record.date : '',
    symbol: typeof record.symbol === 'string' ? record.symbol : '',
    instrument: typeof record.instrument === 'string' ? record.instrument : null,
    side: record.side === 'Mixed' ? 'Mixed' : record.side === 'Short' ? 'Short' : 'Long',
    tradeTimes: normalizeNumber(record.tradeTimes),
    matchedSegmentCount: normalizeMatchedSegmentCount(record.matchedSegmentCount),
    netPnl: normalizeNumber(record.netPnl),
    netRoi: normalizeNullableNumber(record.netRoi),
    winCount: normalizeNumber(record.winCount),
    absPnl: normalizeNumber(record.absPnl),
    roi: normalizeNullableNumber(record.roi),
    openDateTime: typeof record.openDateTime === 'string' ? record.openDateTime : null,
    trades: normalizeTradeList(record.trades)
  };
};

const normalizeDay = (payload: unknown): PnLCalendarDayAggregate | null => {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const record = payload as Record<string, unknown>;
  return {
    date: typeof record.date === 'string' ? record.date : '',
    netPnl: normalizeNumber(record.netPnl),
    tradeCount: normalizeNumber(record.tradeCount),
    matchedSegmentCount: normalizeMatchedSegmentCount(record.matchedSegmentCount),
    symbolCount: normalizeNumber(record.symbolCount),
    winRate: normalizeNullableNumber(record.winRate),
    roi: normalizeNullableNumber(record.roi),
    trades: normalizeTradeList(record.trades),
    groups: Array.isArray(record.groups) ? record.groups.map(normalizeGroup).filter(Boolean) as PnLCalendarGroup[] : []
  };
};

const toRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};

const normalizeNumberList = (value: unknown): number[] =>
  Array.isArray(value) ? value.map(normalizeNumber) : [];

const normalizeNullableNumberList = (value: unknown): Array<number | null> =>
  Array.isArray(value) ? value.map(normalizeNullableNumber) : [];

const normalizeSeries = (value: unknown): PnLCalendarSeriesData => {
  const record = toRecord(value);
  return {
    labels: normalizeStringList(record.labels),
    data: normalizeNumberList(record.data)
  };
};

const normalizeDualSeries = (value: unknown): PnLCalendarDualSeriesData => {
  const record = toRecord(value);
  return {
    labels: normalizeStringList(record.labels),
    net: normalizeNumberList(record.net),
    winRate: normalizeNumberList(record.winRate)
  };
};

const normalizeWeeklySeries = (value: unknown): PnLCalendarWeeklySeriesData => {
  const record = toRecord(value);
  return {
    labels: normalizeStringList(record.labels),
    net: normalizeNumberList(record.net),
    tradeCount: normalizeNumberList(record.tradeCount),
    winRate: normalizeNumberList(record.winRate),
    profitAmount: normalizeNumberList(record.profitAmount),
    lossAmount: normalizeNumberList(record.lossAmount),
    avgWinLossRatio: normalizeNullableNumberList(record.avgWinLossRatio)
  };
};

const normalizeSymbolRows = (value: unknown): PnLCalendarSymbolPerformanceRow[] =>
  Array.isArray(value)
    ? value.map((item) => {
        const row = toRecord(item);
        return {
          symbol: typeof row.symbol === 'string' ? row.symbol : '',
          net: normalizeNumber(row.net),
          profit: normalizeNumber(row.profit),
          loss: normalizeNumber(row.loss),
          trades: normalizeNumber(row.trades)
        };
      })
    : [];

const normalizeQuality = (value: unknown): PnLCalendarQuality | undefined => {
  const record = toRecord(value);
  if (typeof record.status !== 'string') return undefined;
  return {
    status: record.status,
    metricStatus: typeof record.metricStatus === 'string' ? record.metricStatus : undefined,
    excludedIssues: Array.isArray(record.excludedIssues) ? record.excludedIssues.flatMap((value) => {
      const issue = toRecord(value);
      return typeof issue.code === 'string' ? [{ ...issue, code: issue.code }] : [];
    }) : [],
    issues: Array.isArray(record.issues) ? record.issues.flatMap((value) => {
      const issue = toRecord(value);
      return typeof issue.code === 'string' ? [{ ...issue, code: issue.code }] : [];
    }) : []
  };
};

const isUnavailableQuality = (quality: PnLCalendarQuality): boolean =>
  quality.status !== 'COMPLETE' || quality.metricStatus === 'UNAVAILABLE' || quality.issues.length > 0;

const normalizeReportingScope = (value: unknown): PnLReportingScope | undefined => {
  const row = toRecord(value);
  const quantity = (value: unknown): value is string => typeof value === 'string' && /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value));
  const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  if (row.policy !== 'paper_matched_only' || row.mode !== 'PAPER' || typeof row.hasMatchedTrades !== 'boolean'
    || !count(row.matchedExecutionCount) || !count(row.excludedExecutionCount)
    || !quantity(row.matchedQuantity) || !quantity(row.excludedQuantity) || !Array.isArray(row.exclusions)) return undefined;
  if (row.hasMatchedTrades ? row.matchedExecutionCount === 0 || Number(row.matchedQuantity) <= 0
    : row.matchedExecutionCount !== 0 || Number(row.matchedQuantity) !== 0) return undefined;
  if (!row.exclusions.every((value) => {
    const item = toRecord(value);
    return typeof item.fillId === 'string' && typeof item.orderId === 'string' && typeof item.reason === 'string'
      && item.reason.length > 0 && quantity(item.quantity);
  })) return undefined;
  return row as unknown as PnLReportingScope;
};

const validateReportQuality = (record: Record<string, unknown>) => {
  const quality = normalizeQuality(record.quality);
  const reportingScope = normalizeReportingScope(record.reportingScope);
  const rawQuality = toRecord(record.quality);
  const trustedMatched = Boolean(reportingScope && quality && Array.isArray(rawQuality.issues)
    && rawQuality.issues.length === 0 && quality.issues.length === 0);
  if (trustedMatched && reportingScope && quality?.status === 'EMPTY'
    && quality.metricStatus === 'UNAVAILABLE' && !reportingScope.hasMatchedTrades) {
    throw new PnLCalendarNoMatchesError(record, quality, reportingScope);
  }
  const matchedAvailable = trustedMatched && reportingScope?.hasMatchedTrades && quality?.metricStatus === 'AVAILABLE'
    && (quality.status === 'PARTIAL' || quality.status === 'COMPLETE');
  // Only the explicit trusted PAPER report may expose partial realized metrics.
  // Unknown policies, LIVE and hard errors always retain fail-closed behavior.
  if ((record.reportingScope != null && !matchedAvailable) || (quality && isUnavailableQuality(quality) && !matchedAvailable)) {
    throw new PnLCalendarUnavailableError(record, quality ?? { status: 'INCOMPLETE', issues: [] });
  }
  return { quality, reportingScope, matchedAvailable };
};

const normalizeOverview = (payload: unknown): PnLCalendarOverview => {
  const record = toRecord(payload);
  const { quality, reportingScope, matchedAvailable } = validateReportQuality(record);
  const monthSummary = toRecord(record.month_summary);
  const stats = toRecord(record.stats);
  const charts = toRecord(record.charts);
  if (matchedAvailable && (![monthSummary.netPnl, stats.netPnl, monthSummary.tradeCount, stats.totalTrades]
    .every(value => typeof value === 'number' && Number.isFinite(value)))) {
    throw new PnLCalendarUnavailableError(record, { ...quality!, status: 'INCOMPLETE', metricStatus: 'UNAVAILABLE', issues: [{ code: 'INVALID_MATCHED_METRICS' }] });
  }
  if (monthSummary.netPnl == null || stats.netPnl == null) {
    throw new Error('PnL metrics are unavailable');
  }

  return {
    quality,
    reportingScope,
    ledgerRevision: typeof record.ledgerRevision === 'string' ? record.ledgerRevision : null,
    calculationVersion: typeof record.calculationVersion === 'string' ? record.calculationVersion : null,
    trades: normalizeTradeList(record.trades),
    weeklyMetrics: Array.isArray(record.weeklyMetrics) ? record.weeklyMetrics.map(value => {
      const row=toRecord(value);
      return {weekStart:String(row.weekStart??''), tradeCount:normalizeNumber(row.tradeCount),
        netPnl:normalizeNumber(row.netPnl), winRate:normalizeNullableNumber(row.winRate),
        maxWin:normalizeNumber(row.maxWin), maxLoss:normalizeNumber(row.maxLoss), followsDailyLimit:row.followsDailyLimit===true};
    }) : [],
    monthAnchor: typeof record.month_anchor === 'string' ? record.month_anchor : null,
    strategyOptions: normalizeStringList(record.strategy_options),
    baseSymbolOptions: normalizeStringList(record.base_symbol_options),
    tradeDates: normalizeStringList(record.trade_dates),
    days: Array.isArray(record.days) ? (record.days.map(normalizeDay).filter(Boolean) as PnLCalendarDayAggregate[]) : [],
    monthSummary: {
      netPnl: normalizeNumber(monthSummary.netPnl),
      tradeCount: normalizeNumber(monthSummary.tradeCount),
      matchedSegmentCount: normalizeMatchedSegmentCount(monthSummary.matchedSegmentCount),
      symbolCount: normalizeNumber(monthSummary.symbolCount),
      winRate: normalizeNullableNumber(monthSummary.winRate),
      roi: normalizeNullableNumber(monthSummary.roi)
    },
    stats: {
      netPnl: normalizeNumber(stats.netPnl),
      totalTrades: normalizeNumber(stats.totalTrades),
      matchedSegmentCount: normalizeMatchedSegmentCount(stats.matchedSegmentCount),
      winRate: normalizeNullableNumber(stats.winRate),
      avgTradePnl: normalizeNullableNumber(stats.avgTradePnl),
      profitFactor: normalizeNullableNumber(stats.profitFactor),
      avgWinLossRatio: normalizeNullableNumber(stats.avgWinLossRatio),
      maxDrawdown: normalizeNullableNumber(stats.maxDrawdown),
      avgDurationMinutes: normalizeNullableNumber(stats.avgDurationMinutes),
      avgDailyPnl: normalizeNullableNumber(stats.avgDailyPnl),
      profitDayRate: normalizeNullableNumber(stats.profitDayRate),
      winCount: normalizeNumber(stats.winCount),
      lossCount: normalizeNumber(stats.lossCount),
      flatCount: normalizeNumber(stats.flatCount),
      dayWinCount: normalizeNumber(stats.dayWinCount),
      dayLossCount: normalizeNumber(stats.dayLossCount),
      dayFlatCount: normalizeNumber(stats.dayFlatCount)
    },
    charts: {
      dailyNet: normalizeSeries(charts.dailyNet),
      dailyCumulative: normalizeSeries(charts.dailyCumulative),
      drawdown: normalizeSeries(charts.drawdown),
      durationPerformance: normalizeDualSeries(charts.durationPerformance),
      timePerformance: normalizeDualSeries(charts.timePerformance),
      symbolPerformance: normalizeSeries(charts.symbolPerformance),
      topProfitableSymbols: normalizeSymbolRows(charts.topProfitableSymbols),
      mostLossSymbols: normalizeSymbolRows(charts.mostLossSymbols),
      weeklyStats: normalizeWeeklySeries(charts.weeklyStats)
    }
  };
};

const inFlightOverviewRequests = new Map<string, Promise<PnLCalendarOverview>>();
registerSessionCache(() => inFlightOverviewRequests.clear());

const buildPnLCalendarSearch = (params: {
  start?: string;
  end?: string;
  symbol?: string;
  strategy?: string;
  monthAnchor?: string;
}): string => {
  const search = new URLSearchParams();
  if (params.start) {
    search.set('start', params.start);
  }
  if (params.end) {
    search.set('end', params.end);
  }
  if (params.symbol) {
    search.set('symbol', params.symbol);
  }
  if (params.strategy && params.strategy !== 'all') {
    search.set('strategy', params.strategy);
  }
  if (params.monthAnchor) {
    search.set('month_anchor', params.monthAnchor);
  }
  return search.toString();
};

export const getPnLCalendarOverview = async (
  token: string,
  params: {
    start?: string;
    end?: string;
    symbol?: string;
    strategy?: string;
    monthAnchor?: string;
  } = {},
  requestScope = ''
): Promise<PnLCalendarOverview> => {
  const search = buildPnLCalendarSearch(params);
  const suffix = search ? `?${search}` : '';
  const requestKey = `${token}\n${requestScope}\n${suffix}`;
  const existingRequest = inFlightOverviewRequests.get(requestKey);
  if (existingRequest) {
    return existingRequest;
  }
  const request = requestJson<unknown>(`/orders/pnl-calendar/overview${suffix}`, token).then((payload) =>
    normalizeOverview(payload)
  );
  inFlightOverviewRequests.set(requestKey, request);
  const clearRequest = () => {
    if (inFlightOverviewRequests.get(requestKey) === request) {
      inFlightOverviewRequests.delete(requestKey);
    }
  };
  request.then(clearRequest, clearRequest);
  return request;
};

export const getPnLCalendarTrades = async (
  token: string,
  params: {
    date: string;
    symbol: string;
    strategy?: string;
  },
  signal?: AbortSignal
): Promise<PnLCalendarTradesResponse> => {
  const search = new URLSearchParams();
  search.set('date', params.date);
  search.set('symbol', params.symbol);
  if (params.strategy && params.strategy !== 'all') {
    search.set('strategy', params.strategy);
  }
  const payload = toRecord(await requestJson<unknown>(`/orders/pnl-calendar/trades?${search.toString()}`, token, signal));
  const { quality, reportingScope } = validateReportQuality(payload);
  return {
    quality,
    reportingScope,
    date: typeof payload.date === 'string' ? payload.date : params.date,
    symbol: typeof payload.symbol === 'string' ? payload.symbol : params.symbol,
    trades: normalizeTradeList(payload.trades)
  };
};

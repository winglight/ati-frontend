import type { OrderItem } from '@features/dashboard/types';
import { DEFAULT_MARKET_TIMEZONE } from '@utils/timezone';
import { resolveRequestUrl } from './config.js';
import { listOrders } from './ordersApi';

export interface PnLCalendarTrade {
  TransactionID: string;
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
  DisplaySourceLabel?: string | null;
  DisplayActionLabel?: string | null;
}

export interface PnLCalendarGroup {
  key: string;
  date: string;
  symbol: string;
  instrument: string | null;
  side: 'Long' | 'Short';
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
  netPnl: number;
  tradeCount: number;
  symbolCount: number;
  winRate: number | null;
  roi: number | null;
}

export interface PnLCalendarStats {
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

export interface PnLCalendarOverview {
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
  date: string;
  symbol: string;
  trades: PnLCalendarTrade[];
}

const requestJson = async <T>(path: string, token: string): Promise<T> => {
  const response = await fetch(resolveRequestUrl(path), {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`
    }
  });

  if (!response.ok) {
    let detail = '获取盈亏日历失败';
    try {
      const payload = await response.json();
      if (payload && typeof payload === 'object' && typeof payload.detail === 'string') {
        detail = payload.detail;
      }
    } catch {
      // ignore parse errors
    }
    throw new Error(detail);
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
    DisplaySourceLabel: typeof record.DisplaySourceLabel === 'string' ? record.DisplaySourceLabel : null,
    DisplayActionLabel: typeof record.DisplayActionLabel === 'string' ? record.DisplayActionLabel : null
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
    side: record.side === 'Short' ? 'Short' : 'Long',
    tradeTimes: normalizeNumber(record.tradeTimes),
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
    symbolCount: normalizeNumber(record.symbolCount),
    winRate: normalizeNullableNumber(record.winRate),
    roi: normalizeNullableNumber(record.roi),
    trades: normalizeTradeList(record.trades),
    groups: Array.isArray(record.groups) ? record.groups.map(normalizeGroup).filter(Boolean) as PnLCalendarGroup[] : []
  };
};

const resolveDateTime = (value?: string | null): string | null => {
  if (!value) {
    return null;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) {
    return null;
  }
  return parsed.toISOString();
};

const marketDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: DEFAULT_MARKET_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

const formatDateInMarketTimezone = (value: Date): string | null => {
  const parts = marketDateFormatter.formatToParts(value);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  if (!year || !month || !day) {
    return null;
  }
  return `${year}-${month}-${day}`;
};

const shiftDateKey = (dateKey: string, offsetDays: number): string => {
  const [yearRaw, monthRaw, dayRaw] = dateKey.split('-');
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return dateKey;
  }
  const shifted = new Date(Date.UTC(year, month - 1, day));
  shifted.setUTCDate(shifted.getUTCDate() + offsetDays);
  return shifted.toISOString().slice(0, 10);
};

// Futures sessions can open on Sunday evening; attribute weekend fills to the nearest business day.
const normalizeBusinessTradeDate = (dateKey: string): string => {
  const [yearRaw, monthRaw, dayRaw] = dateKey.split('-');
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return dateKey;
  }
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (weekday === 0) {
    return shiftDateKey(dateKey, 1);
  }
  if (weekday === 6) {
    return shiftDateKey(dateKey, -1);
  }
  return dateKey;
};

const resolveOrderDateTime = (order: OrderItem): string | null => {
  const candidates = [order.executedAt, order.updatedAt, order.createdAt, resolveRawDateTime(order)];
  for (const candidate of candidates) {
    const resolved = resolveDateTime(candidate);
    if (resolved) {
      return resolved;
    }
  }
  return null;
};

const resolveTradeDate = (dateTime: string | null): string => {
  if (!dateTime) {
    return '';
  }
  if (!dateTime.includes('T')) {
    return normalizeBusinessTradeDate(dateTime);
  }
  const parsed = new Date(dateTime);
  if (!Number.isNaN(parsed.valueOf())) {
    const dateKey = formatDateInMarketTimezone(parsed);
    if (dateKey) {
      return normalizeBusinessTradeDate(dateKey);
    }
  }
  return normalizeBusinessTradeDate(dateTime.split('T')[0]);
};

const resolveRawOpenDateTime = (order: OrderItem): string | null => {
  const raw = order.raw;
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const candidates = [
    'open_datetime',
    'openDateTime',
    'open_date_time',
    'open_date',
    'open_time',
    'open_timestamp',
    'opened_at',
    'open_at',
    'openedAt',
    'openAt'
  ];

  for (const key of candidates) {
    if (!(key in raw)) {
      continue;
    }
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === 'string') {
      const resolved = resolveDateTime(value);
      if (resolved) {
        return resolved;
      }
      continue;
    }
    if (typeof value === 'number') {
      const date = new Date(value);
      if (!Number.isNaN(date.valueOf())) {
        return date.toISOString();
      }
    }
  }

  return null;
};

const resolveRawDateTime = (order: OrderItem): string | null => {
  const raw = order.raw;
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const candidates = [
    'executed_at',
    'executedAt',
    'filled_at',
    'filledAt',
    'fill_time',
    'fillTime',
    'last_fill_time',
    'lastFillTime',
    'trade_time',
    'tradeTime',
    'timestamp',
    'created_at',
    'createdAt',
    'updated_at',
    'updatedAt'
  ];

  for (const key of candidates) {
    if (!(key in raw)) {
      continue;
    }
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === 'string') {
      const resolved = resolveDateTime(value);
      if (resolved) {
        return resolved;
      }
    }
    if (typeof value === 'number') {
      const date = new Date(value);
      if (!Number.isNaN(date.valueOf())) {
        return date.toISOString();
      }
    }
  }

  return null;
};

const resolveRawStrategy = (order: OrderItem): { strategy: string | null; strategyName: string | null } => {
  const raw = order.raw;
  if (!raw || typeof raw !== 'object') {
    return { strategy: order.strategy ?? null, strategyName: order.strategyName ?? null };
  }

  const candidates = ['strategy', 'strategy_name', 'strategyName'];
  const resolved: { strategy: string | null; strategyName: string | null } = {
    strategy: order.strategy ?? null,
    strategyName: order.strategyName ?? null
  };

  for (const key of candidates) {
    if (!(key in raw)) {
      continue;
    }
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === 'string') {
      if (key === 'strategy' || key === 'strategy_name') {
        resolved.strategy = value;
      } else {
        resolved.strategyName = value;
      }
    }
  }

  return resolved;
};

const resolveRawInstrument = (order: OrderItem): string | null => {
  if (order.secType) {
    return order.secType;
  }

  const raw = order.raw;
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const candidates = [
    'instrument',
    'instrument_type',
    'instrumentType',
    'secType',
    'security_type',
    'securityType',
    'asset',
    'asset_class',
    'assetClass',
    'product_type',
    'productType'
  ];

  for (const key of candidates) {
    if (!(key in raw)) {
      continue;
    }
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.trim()) {
      return value;
    }
  }

  return null;
};

const buildSymbolTimeline = (orders: OrderItem[]): Map<string, OrderItem[]> => {
  const timeline = new Map<string, OrderItem[]>();
  for (const order of orders) {
    if (!timeline.has(order.symbol)) {
      timeline.set(order.symbol, []);
    }
    timeline.get(order.symbol)?.push(order);
  }

  for (const [, ordersForSymbol] of timeline) {
    ordersForSymbol.sort((a, b) => {
      const timeA = resolveOrderDateTime(a);
      const timeB = resolveOrderDateTime(b);
      if (!timeA && !timeB) {
        return 0;
      }
      if (!timeA) {
        return 1;
      }
      if (!timeB) {
        return -1;
      }
      return timeA.localeCompare(timeB);
    });
  }

  return timeline;
};

const inferOpenDateTime = (
  order: OrderItem,
  dateTime: string | null,
  timeline: Map<string, OrderItem[]>
): string | null => {
  const rawOpen = resolveRawOpenDateTime(order);
  if (rawOpen) {
    return rawOpen;
  }
  if (!dateTime) {
    return null;
  }

  const ordersForSymbol = timeline.get(order.symbol) ?? [];
  const targetTime = new Date(dateTime).valueOf();
  const oppositeSide = order.side === 'sell' ? 'buy' : 'sell';
  let candidate: OrderItem | null = null;

  for (const item of ordersForSymbol) {
    if (item.side !== oppositeSide) {
      continue;
    }
    const itemTime = resolveOrderDateTime(item);
    if (!itemTime) {
      continue;
    }
    if (new Date(itemTime).valueOf() <= targetTime) {
      candidate = item;
    }
  }

  return candidate ? resolveOrderDateTime(candidate) : null;
};

export const mapPnLCalendarTrades = (orders: OrderItem[]): PnLCalendarTrade[] => {
  const timeline = buildSymbolTimeline(orders);

  return orders
    .filter((order) => {
      const realizedPresent = order.realizedPnl !== null && order.realizedPnl !== undefined;
      const pnlPresent = order.pnl !== null && order.pnl !== undefined;
      return realizedPresent || pnlPresent;
    })
    .map((order) => {
      const dateTime = resolveOrderDateTime(order);
      const { strategy, strategyName } = resolveRawStrategy(order);
      const realized = order.realizedPnl ?? order.pnl ?? 0;
      return {
        TransactionID: order.id,
        Symbol: order.symbol,
        TradeDate: resolveTradeDate(dateTime),
        DateTime: dateTime ?? '',
        Quantity: order.filled || order.quantity,
        FifoPnlRealized: realized,
        'Buy/Sell': order.side === 'sell' ? 'Sell' : 'Buy',
        OpenDateTime: inferOpenDateTime(order, dateTime, timeline),
        TradeAmount: null,
        Instrument: resolveRawInstrument(order),
        Strategy: strategy,
        StrategyName: strategyName,
        PositionSide: null,
        AttributedStrategyIds: [],
        AttributedStrategyNames: []
      };
    });
};

export const listPnLCalendarTrades = async (token: string): Promise<PnLCalendarTrade[]> => {
  const pageSize = 500;
  let page = 1;
  let hasNext = true;
  const items: OrderItem[] = [];

  while (hasNext) {
    const orders = await listOrders(token, { page, pageSize });
    items.push(...orders.items);
    hasNext = orders.hasNext;
    page += 1;
    if (!orders.hasNext || orders.items.length === 0) {
      break;
    }
  }

  return mapPnLCalendarTrades(items);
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

const normalizeOverview = (payload: unknown): PnLCalendarOverview => {
  const record = toRecord(payload);
  const monthSummary = toRecord(record.month_summary);
  const stats = toRecord(record.stats);
  const charts = toRecord(record.charts);

  return {
    trades: normalizeTradeList(record.trades),
    monthAnchor: typeof record.month_anchor === 'string' ? record.month_anchor : null,
    strategyOptions: normalizeStringList(record.strategy_options),
    baseSymbolOptions: normalizeStringList(record.base_symbol_options),
    tradeDates: normalizeStringList(record.trade_dates),
    days: Array.isArray(record.days) ? (record.days.map(normalizeDay).filter(Boolean) as PnLCalendarDayAggregate[]) : [],
    monthSummary: {
      netPnl: normalizeNumber(monthSummary.netPnl),
      tradeCount: normalizeNumber(monthSummary.tradeCount),
      symbolCount: normalizeNumber(monthSummary.symbolCount),
      winRate: normalizeNullableNumber(monthSummary.winRate),
      roi: normalizeNullableNumber(monthSummary.roi)
    },
    stats: {
      netPnl: normalizeNumber(stats.netPnl),
      totalTrades: normalizeNumber(stats.totalTrades),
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
  } = {}
): Promise<PnLCalendarOverview> => {
  const search = buildPnLCalendarSearch(params);
  const suffix = search ? `?${search}` : '';
  const requestKey = `${token}\n${suffix}`;
  const existingRequest = inFlightOverviewRequests.get(requestKey);
  if (existingRequest) {
    return existingRequest;
  }
  const request = Promise.all([
    requestJson<unknown>(`/orders/pnl-calendar/calendar${suffix}`, token),
    requestJson<unknown>(`/orders/pnl-calendar/performance${suffix}`, token),
    requestJson<unknown>(`/orders/pnl-calendar/charts/daily${suffix}`, token),
    requestJson<unknown>(`/orders/pnl-calendar/charts/duration${suffix}`, token),
    requestJson<unknown>(`/orders/pnl-calendar/charts/time${suffix}`, token),
    requestJson<unknown>(`/orders/pnl-calendar/charts/symbols${suffix}`, token),
    requestJson<unknown>(`/orders/pnl-calendar/charts/weekly${suffix}`, token)
  ]).then(([calendar, performance, daily, duration, time, symbols, weekly]) =>
    normalizeOverview({
      ...toRecord(calendar),
      trades: [],
      stats: performance,
      charts: {
        ...toRecord(daily),
        durationPerformance: duration,
        timePerformance: time,
        ...toRecord(symbols),
        weeklyStats: weekly
      }
    })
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
  }
): Promise<PnLCalendarTradesResponse> => {
  const search = new URLSearchParams();
  search.set('date', params.date);
  search.set('symbol', params.symbol);
  if (params.strategy && params.strategy !== 'all') {
    search.set('strategy', params.strategy);
  }
  const payload = toRecord(await requestJson<unknown>(`/orders/pnl-calendar/trades?${search.toString()}`, token));
  return {
    date: typeof payload.date === 'string' ? payload.date : params.date,
    symbol: typeof payload.symbol === 'string' ? payload.symbol : params.symbol,
    trades: normalizeTradeList(payload.trades)
  };
};

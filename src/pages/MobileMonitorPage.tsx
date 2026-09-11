import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, KeyboardEvent as ReactKeyboardEvent, SetStateAction } from 'react';
import clsx from 'clsx';
import { useStore } from 'react-redux';
import type { RootState } from '@store/index';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { refreshAccountPositions, refreshAccountSummary } from '@store/thunks/account';
import {
  cancelOrderById,
  closePosition,
  fetchOrders,
  reversePosition,
  syncOrdersWithBroker
} from '@store/thunks/orders';
import { loadStrategies } from '@store/thunks/strategies';
import {
  loadStrategyPerformanceCalendar,
  loadStrategyPerformanceSummary
} from '@store/thunks/strategies';
import { fetchNotifications } from '@store/thunks/notifications';
import {
  resetFilters,
  setIncludeDeleted,
  setSourceFilter,
  setStatusFilter,
  setSymbolFilter
} from '@store/slices/ordersSlice';
import { fetchMarketSnapshot } from '@store/thunks/fetchMarketSnapshot';
import { addToast } from '@store/slices/toastSlice';
import { listOrders } from '@services/ordersApi';
import {
  fetchSpecDeploymentPerformance,
  fetchSpecDeploymentPerformanceList,
  fetchSpecDeployments,
  mapSpecDeploymentSummary,
  type SpecDeploymentPerformanceSummary,
  type SpecPerformanceDetailResponse,
  type SpecDeploymentSummary
} from '@services/specApi';
import { subscribeWebSocket } from '@services/websocketHub';
import useOrdersRealtime from '../hooks/useOrdersRealtime';
import { AccountRealtimeClient } from '@services/accountRealtime';
import NotificationsRealtimeClient from '@services/notificationsRealtime';
import { resolveNotificationContent } from '@utils/notificationLocalization';
import { StrategyRealtimeClient } from '@services/strategyRealtime';
import CandlestickChart from '@features/dashboard/components/CandlestickChart';
import type { PriceOverlay } from '@features/dashboard/components/CandlestickChart';
import {
  mergeExitOverlayItems,
  sameExitOverlayTargets,
  type ExitOverlayTarget
} from './dashboardExitTargets';
import {
  getPnLCalendarOverview,
  type PnLCalendarDayAggregate,
  type PnLCalendarOverview
} from '@services/pnlCalendarApi';
import { listTradeLogs, type TradeLogRecord } from '@services/tradeLogsApi';
import { generateTradeLogByAi } from '@services/llmApi';
import { fetchWatchlist } from '@services/watchlistApi';
import { fetchBrokerAccountEquity, type BrokerAccountEquityRow } from '@services/pnlShareApi';
import { resolveOrderActionStatus, resolveOrderOriginLabel } from '@utils/orderLabels';
import { buildSpecPerformanceRange } from '@utils/specPerformanceRange';
import { formatWithTimezone, normalizeTimestampToUtc } from '@utils/timezone';
import type {
  MarketBar,
  OrderItem,
  PositionItem,
  StrategyItem,
  StrategyPerformanceSnapshot,
  TradeMarker,
  WatchlistGroup
} from '@features/dashboard/types';
import {
  buildZonedDate,
  formatDateKey,
  getZonedDateParts
} from '@features/strategies/utils/dateAggregation';
import { DEFAULT_MARKET_TIMEZONE } from '@utils/timezone';
import styles from './MobileMonitorPage.module.css';
import i18n, { useTranslation } from '@i18n';

const MobileScreenersSection = lazy(() => import('@features/screeners/components/MobileScreenersSection'));
const ExitEngineCompactPanel = lazy(() => import('@features/dashboard/components/ExitEngineCompactPanel'));

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

type ModuleKey = 'account' | 'orders' | 'strategies' | 'charts' | 'more';
type StrategyScope = 'running' | 'all' | 'stopped';
type StrategyGroup = 'spec' | 'legacy';
type OrderScope = 'active' | 'pnl' | 'all';
type EquityRange = 'week' | 'month' | 'year' | 'ytd';
type StrategyPerformanceRange = 'day' | 'week' | 'month';
type StrategyRow = {
  strategy: StrategyItem;
  group: StrategyGroup;
  performance: StrategyPerformanceSnapshot | null;
  pnl: number;
  winRate: number;
  drawdown: number;
  trades: number;
  staleness: string;
  log: string;
};
type Sheet =
  | { type: 'order'; order: OrderItem; index: number; total: number }
  | { type: 'strategy'; strategy: StrategyItem; index: number; total: number }
  | { type: 'kline'; symbol: string }
  | { type: 'orderFilters' }
  | { type: 'equityCurve' }
  | { type: 'strategyPerformance' };

const MODULES: Array<{ key: ModuleKey; label: string }> = [
  { key: 'account', label: l('Account', '账户') },
  { key: 'orders', label: l('Orders', '订单') },
  { key: 'strategies', label: l('Strategies', '策略') },
  { key: 'charts', label: l('Charts', '图表') },
  { key: 'more', label: l('More', '更多') }
];

const currency = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const numberFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const compactNumber = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1
});

const marketDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

const PNL_TIMEZONE = DEFAULT_MARKET_TIMEZONE;
const KLINE_INTERVAL_MS = 5 * 60 * 1000;

const formatMoney = (value?: number | null): string => currency.format(value ?? 0);
const formatNumber = (value?: number | null): string => numberFormatter.format(value ?? 0);
const formatSignedMoney = (value?: number | null): string => {
  const amount = value ?? 0;
  return `${amount >= 0 ? '+' : ''}${currency.format(amount)}`;
};
const formatPct = (value?: number | null): string => `${formatNumber(value ?? 0)}%`;

const formatTime = (value?: string | null): string => {
  if (!value) {
    return '--';
  }
  const normalized = normalizeTimestampToUtc(value);
  if (!normalized) {
    return value;
  }
  const formatted = formatWithTimezone(
    normalized,
    { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' },
    typeof navigator === 'undefined' ? undefined : navigator.language
  );
  return formatted ?? value;
};

const shiftDateKey = (dateKey: string, offsetDays: number): string => {
  const [year, month, day] = dateKey.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + offsetDays));
  return shifted.toISOString().slice(0, 10);
};

const resolveRangeDates = (
  range: EquityRange,
  end = formatMarketDate(new Date())
): { start: string; end: string } => {
  if (range === 'ytd') {
    return { start: `${end.slice(0, 4)}-01-01`, end };
  }
  const days = range === 'week' ? 7 : range === 'month' ? 30 : 365;
  return { start: shiftDateKey(end, -(days - 1)), end };
};

const resolveMonthRange = (anchor: string): { start: string; end: string } => {
  const [year, month] = anchor.split('-').map(Number);
  const start = `${year}-${String(month).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { start, end: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}` };
};

const resolveStrategyRangeDates = (range: StrategyPerformanceRange): { start: string; end: string } => {
  const end = formatMarketDate(new Date());
  if (range === 'day') {
    return { start: end, end };
  }
  if (range === 'week') {
    return { start: shiftDateKey(end, -6), end };
  }
  return { start: `${end.slice(0, 7)}-01`, end };
};

const shiftMonthAnchor = (anchor: string, offset: number): string => {
  const [year, month] = anchor.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1 + offset, 1));
  return shifted.toISOString().slice(0, 7);
};

const buildEquityPoints = (
  rows: BrokerAccountEquityRow[],
  currentEquity: number
): Array<{ label: string; value: number }> => {
  const points = rows
    .map((row) => ({
      label: row.trading_date_ny,
      value: Number(row.latest_equity)
    }))
    .filter((point) => point.label && Number.isFinite(point.value));
  if (points.length) {
    return points;
  }
  return Number.isFinite(currentEquity) && currentEquity > 0
    ? [{ label: '', value: currentEquity }, { label: '', value: currentEquity }]
    : [];
};

const resolveOrderTimestamp = (order: OrderItem): string | null =>
  order.positionOpenedAt ?? order.executedAt ?? order.createdAt ?? order.updatedAt ?? null;

const isEntryOrder = (order: OrderItem): boolean => {
  if (order.status !== 'filled') return false;
  const effect = String(order.positionEffect ?? order.raw?.position_effect ?? order.raw?.positionEffect ?? '')
    .trim()
    .toLowerCase();
  return effect === 'open' || effect === 'entry' || effect === '';
};

const resolvePositionOpenedAt = (position: PositionItem, orders: OrderItem[]): string | null => {
  if (position.positionOpenedAt) return position.positionOpenedAt;
  const symbol = position.symbol.trim().toUpperCase();
  const side = position.direction === 'long' ? 'buy' : 'sell';
  const timestamps = orders
    .filter((order) => order.symbol.trim().toUpperCase() === symbol && order.side === side && isEntryOrder(order))
    .map(resolveOrderTimestamp)
    .filter((value): value is string => Boolean(value))
    .map((value) => ({ value, timestamp: new Date(normalizeTimestampToUtc(value) ?? value).getTime() }))
    .filter((item) => Number.isFinite(item.timestamp))
    .sort((left, right) => left.timestamp - right.timestamp);
  return timestamps[0]?.value ?? null;
};

const formatHoldingDuration = (position: PositionItem, orders: OrderItem[], now: number): string => {
  const openedAt = resolvePositionOpenedAt(position, orders);
  if (!openedAt) return '--';
  const timestamp = new Date(normalizeTimestampToUtc(openedAt) ?? openedAt).getTime();
  if (!Number.isFinite(timestamp)) return '--';
  return `${Math.max(0, Math.floor((now - timestamp) / 60000))}m`;
};

function LineChart({
  points,
  compact = false
}: {
  points: Array<{ label: string; value: number }>;
  compact?: boolean;
}) {
  const width = 320;
  const height = compact ? 72 : 190;
  const pad = compact ? 5 : 18;
  const values = points.map((point) => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 1);
  const coordinates = points.map((point, index) => {
    const x = pad + (index / Math.max(points.length - 1, 1)) * (width - pad * 2);
    const y = pad + ((max - point.value) / span) * (height - pad * 2);
    return { ...point, x, y };
  });
  const path = coordinates.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ');
  const area = `${path} L ${coordinates[coordinates.length - 1]?.x ?? width - pad} ${height - pad} L ${coordinates[0]?.x ?? pad} ${height - pad} Z`;
  return (
    <svg className={compact ? styles.equitySparkline : styles.equityChart} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={l('Equity curve', '权益曲线')}>
      <defs>
        <linearGradient id={compact ? 'equity-fill-compact' : 'equity-fill'} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.32" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      {!compact ? [0.25, 0.5, 0.75].map((ratio) => <line key={ratio} x1={pad} x2={width - pad} y1={height * ratio} y2={height * ratio} className={styles.chartGridLine} />) : null}
      {!compact ? <path d={area} fill="url(#equity-fill)" /> : null}
      <path d={path} className={styles.equityLine} />
      {!compact && coordinates.length ? <circle cx={coordinates[coordinates.length - 1].x} cy={coordinates[coordinates.length - 1].y} r="4" className={styles.equityEndDot} /> : null}
    </svg>
  );
}

function ModuleIcon({ module }: { module: ModuleKey }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...common}>
      {module === 'account' ? <><path d="M4 10.5 12 4l8 6.5" /><path d="M6.5 9.5v9h11v-9M9.5 18.5v-5h5v5" /></> : null}
      {module === 'orders' ? <><path d="M7 4.5h10M7 9h10M7 13.5h7M7 18h5" /><path d="M4 4.5h.01M4 9h.01M4 13.5h.01M4 18h.01" /></> : null}
      {module === 'strategies' ? <><circle cx="6" cy="17" r="2" /><circle cx="12" cy="7" r="2" /><circle cx="18" cy="14" r="2" /><path d="m7.1 15.3 3.8-6.6M13.8 8.1l2.5 4.4" /></> : null}
      {module === 'charts' ? <><path d="M4 19V8M10 19V4M16 19v-7M22 19H2" /><path d="m4 11 6-4 6 7 5-6" /></> : null}
      {module === 'more' ? <><circle cx="5" cy="12" r="1.25" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.25" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.25" fill="currentColor" stroke="none" /></> : null}
    </svg>
  );
}

function DailyPnlBars({ days }: { days: Array<{ date: string; pnl: number }> }) {
  const max = Math.max(...days.map((day) => Math.abs(day.pnl)), 1);
  return (
    <div className={styles.dailyBars} role="img" aria-label={l('Daily PnL for the last week', '最近一周每日盈亏')}>
      {days.map((day) => (
        <div key={day.date} className={styles.dailyBarColumn} title={`${day.date} ${formatSignedMoney(day.pnl)}`}>
          <strong className={day.pnl >= 0 ? styles.positive : styles.negative}>{formatSignedMoney(day.pnl)}</strong>
          <div className={styles.dailyBarTrack}>
            <span className={day.pnl >= 0 ? styles.dailyBarPositive : styles.dailyBarNegative} style={{ height: `${Math.max(8, Math.abs(day.pnl) / max * 100)}%` }} />
          </div>
          <small>{day.date.slice(5)}</small>
        </div>
      ))}
    </div>
  );
}

const formatMarketDate = (date: Date): string => marketDateFormatter.format(date);

const resolveCurrentMonthAnchorKey = (): string => {
  const nowParts = getZonedDateParts(new Date(), PNL_TIMEZONE);
  return formatDateKey(
    buildZonedDate({ year: nowParts.year, month: nowParts.month - 1, date: 1 }, PNL_TIMEZONE),
    PNL_TIMEZONE
  );
};

const resolveOrderTime = (order: OrderItem): string | null =>
  order.executedAt ?? order.updatedAt ?? order.createdAt ?? null;

const resolveOrderPrice = (order: OrderItem): number | null =>
  order.fillPrice ?? order.limitPrice ?? order.price ?? order.stopPrice ?? null;

const resolveOrderPnl = (order: OrderItem): number | null =>
  order.realizedPnl ?? order.pnl ?? order.unrealizedPnl ?? null;

const parseTimestampMs = (value?: string | number | null): number | null => {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
};

const findExecutionBarAudit = (
  order: OrderItem,
  bars: MarketBar[],
  intervalMs = KLINE_INTERVAL_MS
): { note: string; warning: TradeMarker['warning'] } | null => {
  const price = resolveOrderPrice(order);
  const orderTimestamp = parseTimestampMs(resolveOrderTime(order));
  if (price === null || orderTimestamp === null || !bars.length) {
    return null;
  }

  for (const bar of bars) {
    const barStart = parseTimestampMs(bar.timestamp);
    if (barStart === null || orderTimestamp < barStart || orderTimestamp >= barStart + intervalMs) {
      continue;
    }
    if (price >= bar.low && price <= bar.high) {
      return null;
    }
    return {
      warning: 'execution_outside_bar_range',
      note: `execution outside IB bar range: fill ${formatNumber(price)} is outside 5m bar high/low ${formatNumber(bar.low)}-${formatNumber(bar.high)} at ${formatTime(bar.timestamp)}`
    };
  }

  return null;
};

const resolvePositionPnlPct = (position: PositionItem): number => {
  const basis = Math.abs(position.avgPrice * position.quantity * (position.multiplier ?? 1));
  if (!basis || !Number.isFinite(basis)) {
    return 0;
  }
  return (position.pnl / basis) * 100;
};

const resolvePositionExitTarget = (
  position: PositionItem,
  targets: Record<string, ExitOverlayTarget>
): ExitOverlayTarget | null => {
  const contractKey = position.contractId != null ? `CONTRACT:${position.contractId}` : '';
  const localKey = position.localSymbol?.trim().toUpperCase() ?? '';
  const symbolKey = position.symbol.trim().toUpperCase();
  return (
    (contractKey ? targets[contractKey] : null) ??
    (localKey ? targets[localKey] : null) ??
    (symbolKey ? targets[symbolKey] : null) ??
    null
  );
};

const matchesPositionSymbol = (position: PositionItem, symbol: string): boolean => {
  const target = symbol.trim().toUpperCase();
  return Boolean(
    target &&
    (position.symbol.trim().toUpperCase() === target ||
      position.localSymbol?.trim().toUpperCase() === target)
  );
};

const resolveStrategyPerformance = (
  strategy: StrategyItem,
  performanceMap: Record<string, Record<string, StrategyPerformanceSnapshot | null>>
): StrategyPerformanceSnapshot | null =>
  performanceMap[strategy.id]?.day ??
  strategy.performanceSnapshot ??
  Object.values(performanceMap[strategy.id] ?? {}).find(Boolean) ??
  null;

const readMetric = (
  source: Record<string, number | string | null> | undefined | null,
  keys: string[]
): number | null => {
  if (!source) {
    return null;
  }
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string') {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return null;
};

const resolveStrategyPnl = (
  strategy: StrategyItem,
  performance: StrategyPerformanceSnapshot | null
): number =>
  readMetric(performance?.summary, ['pnl', 'net_pnl', 'daily_pnl', 'realized_pnl']) ??
  readMetric(strategy.metricsSnapshot?.metrics, ['pnl', 'daily_pnl', 'net_pnl']) ??
  0;

const resolveStrategyWinRate = (
  strategy: StrategyItem,
  performance: StrategyPerformanceSnapshot | null
): number =>
  readMetric(performance?.summary, ['win_rate', 'winRate']) ??
  readMetric(strategy.metricsSnapshot?.metrics, ['win_rate', 'winRate']) ??
  0;

const resolveStrategyDrawdown = (
  strategy: StrategyItem,
  performance: StrategyPerformanceSnapshot | null
): number =>
  readMetric(performance?.summary, ['max_drawdown', 'drawdown', 'maxDrawdown']) ??
  readMetric(strategy.metricsSnapshot?.metrics, ['max_drawdown', 'drawdown']) ??
  0;

const resolveStrategyTrades = (
  strategy: StrategyItem,
  performance: StrategyPerformanceSnapshot | null
): number =>
  readMetric(performance?.summary, ['trades', 'trade_count', 'total_trades']) ??
  readMetric(strategy.metricsSnapshot?.metrics, ['trades', 'trade_count']) ??
  strategy.triggerCount ??
  0;

const resolveStaleness = (state: RootState, strategy: StrategyItem): string => {
  const runtime = state.strategies.runtime[strategy.id];
  const dataPush = runtime?.snapshot.data_push;
  const timestamp = dataPush?.last_data_timestamp ?? runtime?.snapshot.refreshedAt ?? strategy.lastUpdatedAt;
  if (!timestamp) {
    return '--';
  }
  const parsed = new Date(timestamp).valueOf();
  if (!Number.isFinite(parsed)) {
    return '--';
  }
  const seconds = Math.max(0, (Date.now() - parsed) / 1000);
  if (seconds < 10) {
    return `${seconds.toFixed(1)}s`;
  }
  if (seconds < 60) {
    return `${Math.round(seconds)}s`;
  }
  return `${Math.round(seconds / 60)}m`;
};

const resolveRuntimeLog = (state: RootState, strategy: StrategyItem): string => {
  const log = state.strategies.runtime[strategy.id]?.snapshot.logs?.[0];
  if (!log) {
    return l('No data-processing logs', '暂无数据处理日志');
  }
  return [formatTime(log.timestamp), log.message].filter(Boolean).join(' · ');
};

const inferOpenClose = (order: OrderItem): 'O' | 'C' | '' => {
  const positionEffect = String(order.positionEffect ?? order.raw?.position_effect ?? order.raw?.positionEffect ?? '')
    .trim()
    .toLowerCase();
  if (positionEffect === 'open' || positionEffect === 'entry') {
    return 'O';
  }
  if (positionEffect === 'close' || positionEffect === 'reduce' || positionEffect === 'reverse' || positionEffect === 'exit') {
    return 'C';
  }
  const text = [
    order.notes,
    order.orderSource,
    order.executionKind
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (/close|平仓|exit|止盈|止损/.test(text)) {
    return 'C';
  }
  if (/open|entry|开仓|buy|sell/.test(text)) {
    return 'O';
  }
  return '';
};

const normalizeStatusLabel = (status: OrderItem['status']): string => {
  const labels: Record<OrderItem['status'], string> = {
    working: l('Working', '挂单'),
    filled: l('Filled', '已成交'),
    cancelled: l('Cancelled', '已取消'),
    rejected: l('Rejected', '拒单'),
    pending: l('Pending', '待处理'),
    inactive: l('Inactive', '失效')
  };
  return labels[status] ?? status;
};

const createEmptyOverview = (): PnLCalendarOverview => ({
  trades: [],
  monthAnchor: null,
  strategyOptions: [],
  baseSymbolOptions: [],
  tradeDates: [],
  days: [],
  monthSummary: {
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
});

const buildMonthCells = (days: PnLCalendarDayAggregate[], anchor: string): Array<{ date: string; day: number; aggregate?: PnLCalendarDayAggregate }> => {
  const [year, month] = anchor.split('-').map(Number);
  if (!Number.isFinite(year) || !Number.isFinite(month)) {
    return [];
  }
  const first = new Date(Date.UTC(year, month - 1, 1));
  const totalDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const leading = (first.getUTCDay() + 6) % 7;
  const byDate = new Map(days.map((day) => [day.date, day] as const));
  const cells: Array<{ date: string; day: number; aggregate?: PnLCalendarDayAggregate }> = [];
  for (let index = 0; index < leading; index += 1) {
    cells.push({ date: '', day: 0 });
  }
  for (let day = 1; day <= totalDays; day += 1) {
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    cells.push({ date, day, aggregate: byDate.get(date) });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ date: '', day: 0 });
  }
  return cells;
};

const resolveSpecSymbol = (deployment: SpecDeploymentSummary): string => {
  const validation = deployment.deploymentValidation;
  const runtime = deployment.runtimeOverride ?? {};
  const bindings = deployment.subscriptionBindings ?? [];
  const candidates = [
    deployment.symbol,
    deployment.symbolOverride,
    typeof validation.symbolOverride === 'string' ? validation.symbolOverride : null,
    typeof runtime.symbol === 'string' ? runtime.symbol : null,
    typeof runtime.primary_symbol === 'string' ? runtime.primary_symbol : null,
    ...bindings.map((item) => {
      const symbol = item.symbol ?? item.Symbol;
      return typeof symbol === 'string' ? symbol : null;
    })
  ];
  return candidates.find((value): value is string => Boolean(value && value.trim()))?.trim() ?? '--';
};

const mapSpecStatus = (status: string): StrategyItem['status'] => {
  const normalized = status.trim().toLowerCase();
  if (normalized === 'running' || normalized === 'starting') {
    return 'running';
  }
  if (normalized === 'failed' || normalized === 'error') {
    return 'error';
  }
  return 'stopped';
};

const buildSpecStrategyRows = (
  deployments: SpecDeploymentSummary[],
  rootState: RootState
): StrategyRow[] =>
  deployments.filter((deployment): deployment is SpecDeploymentSummary => Boolean(deployment)).map((deployment) => {
    const name =
      deployment.packageName?.trim() ||
      deployment.packageKey?.trim() ||
      `SPEC #${deployment.deploymentId}`;
    const symbol = resolveSpecSymbol(deployment);
    const status = mapSpecStatus(deployment.status);
    const strategy: StrategyItem = {
      id: `spec-${deployment.deploymentId}`,
      name,
      symbol,
      status,
      mode: 'live',
      returnRate: 0,
      templateId: deployment.runtimeProfileKey || 'spec-runtime',
      strategyOrigin: 'spec',
      specDeploymentId: deployment.deploymentId,
      specPackageKey: deployment.packageKey,
      specVersionLabel: deployment.versionLabel,
      lastUpdatedAt: deployment.lastHeartbeatAt ?? deployment.updatedAt ?? null,
      triggerCount: null
    };
    return {
      strategy,
      group: 'spec',
      performance: null,
      pnl: 0,
      winRate: 0,
      drawdown: 0,
      trades: 0,
      staleness: resolveStaleness(rootState, strategy),
      log: deployment.runId ? `run ${deployment.runId}` : l('No data-processing logs', '暂无数据处理日志')
    };
  });

function MobileMonitorPage() {
  useTranslation();
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const token = useAppSelector((state) => state.auth.token);
  const screenersVisible = useAppSelector(
    (state) => state.license.snapshot?.features?.screeners?.visible === true
  );
  const account = useAppSelector((state) => state.account.summary);
  const positions = useAppSelector((state) => state.account.positions);
  const accountStatus = useAppSelector((state) => state.account.status);
  const ordersState = useAppSelector((state) => state.orders);
  const orders = ordersState.items;
  const strategiesState = useAppSelector((state) => state.strategies);
  const strategies = strategiesState.items;
  const notificationsState = useAppSelector((state) => state.notifications);
  const selectedSymbol = useAppSelector((state) => state.market.selectedSymbol);
  const kline = useAppSelector((state) => state.market.kline);
  const marketStatus = useAppSelector((state) => state.market.status);
  const riskMetrics = useAppSelector((state) => state.risk.metrics);
  const activeBrokerProfile = useAppSelector((state) =>
    state.brokerRuntime.profiles.find(
      (profile) => profile.profileId === state.brokerRuntime.activeProfileId
    ) ?? null
  );
  const brokerAccountId = activeBrokerProfile?.brokerAccountId ?? null;
  const [activeModule, setActiveModule] = useState<ModuleKey>('account');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [loadedModules, setLoadedModules] = useState<Set<ModuleKey>>(() => new Set(['account']));
  const [orderFilterDraft, setOrderFilterDraft] = useState(() => ({
    symbol: ordersState.filters.symbol,
    source: ordersState.filters.source,
    includeDeleted: ordersState.filters.includeDeleted
  }));
  const [orderScope, setOrderScope] = useState<OrderScope>('active');
  const [strategyScope, setStrategyScope] = useState<StrategyScope>('running');
  const [strategyGroup, setStrategyGroup] = useState<StrategyGroup>('spec');
  const [specDeployments, setSpecDeployments] = useState<SpecDeploymentSummary[]>([]);
  const [specStatus, setSpecStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [overview, setOverview] = useState<PnLCalendarOverview>(() => createEmptyOverview());
  const [overviewStatus, setOverviewStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [calendarAnchor, setCalendarAnchor] = useState(() => resolveCurrentMonthAnchorKey().slice(0, 7));
  const [equityRows, setEquityRows] = useState<BrokerAccountEquityRow[]>([]);
  const [equityStatus, setEquityStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [tradeLogs, setTradeLogs] = useState<TradeLogRecord[]>([]);
  const [tradeLogsStatus, setTradeLogsStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [klineOrdersBySymbol, setKlineOrdersBySymbol] = useState<Record<string, OrderItem[]>>({});
  const [exitOverlayTargets, setExitOverlayTargets] = useState<Record<string, ExitOverlayTarget>>({});
  const [aiStatus, setAiStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [aiResult, setAiResult] = useState<string>('');
  const [watchlistGroups, setWatchlistGroups] = useState<WatchlistGroup[]>([]);
  const [watchlistStatus, setWatchlistStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [clockMs, setClockMs] = useState(() => Date.now());
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const calendarTouchStartRef = useRef<{ x: number; y: number } | null>(null);
  const accountRealtimeRef = useRef<AccountRealtimeClient | null>(null);
  const notificationsRealtimeRef = useRef<NotificationsRealtimeClient | null>(null);
  const strategyRealtimeRef = useRef<StrategyRealtimeClient | null>(null);
  const specStatusRef = useRef(specStatus);
  const specLoadRequestRef = useRef(0);

  const accountLoaded = loadedModules.has('account');
  const ordersLoaded = loadedModules.has('orders');
  const strategiesLoaded = loadedModules.has('strategies');
  const chartsLoaded = loadedModules.has('charts');
  const moreLoaded = loadedModules.has('more');
  const legacyStrategiesNeeded = strategiesLoaded && (strategyGroup === 'legacy' || sheet?.type === 'strategyPerformance');

  const handleExitItemsChange = useCallback(
    (items: Array<{ symbol: string; sl: number | null; tp: number | null; atr: number | null }>) => {
      setExitOverlayTargets((current) => {
        const next = mergeExitOverlayItems(current, {}, items).targets;
        return sameExitOverlayTargets(current, next) ? current : next;
      });
    },
    []
  );

  useEffect(() => {
    setLoadedModules((previous) => {
      if (previous.has(activeModule)) {
        return previous;
      }
      const next = new Set(previous);
      next.add(activeModule);
      return next;
    });
  }, [activeModule]);

  useOrdersRealtime({ enabled: Boolean(token) && ordersLoaded && (ordersState.status === 'succeeded' || ordersState.status === 'loading') });

  useEffect(() => {
    if (!token || !accountLoaded) {
      return;
    }
    if (!account && accountStatus !== 'loading') {
      void dispatch(refreshAccountSummary());
    }
    if (!positions.length && accountStatus !== 'loading') {
      void dispatch(refreshAccountPositions());
    }
  }, [account, accountLoaded, accountStatus, dispatch, positions.length, token]);

  useEffect(() => {
    if (!token) {
      return;
    }
    if (ordersLoaded && ordersState.status === 'idle') {
      void dispatch(fetchOrders({ page: 1, pageSize: 40 }));
    }
    if (legacyStrategiesNeeded && strategiesState.status === 'idle') {
      void dispatch(loadStrategies({ period: 'day' }));
    }
    if (moreLoaded && notificationsState.status === 'idle') {
      void dispatch(fetchNotifications({ limit: 30 }));
    }
  }, [
    dispatch,
    legacyStrategiesNeeded,
    moreLoaded,
    notificationsState.status,
    ordersLoaded,
    ordersState.status,
    strategiesState.status,
    token
  ]);

  useEffect(() => {
    specStatusRef.current = specStatus;
  }, [specStatus]);

  useEffect(() => {
    if (!token || !strategiesLoaded || specStatusRef.current !== 'idle') {
      return;
    }
    const requestId = specLoadRequestRef.current + 1;
    specLoadRequestRef.current = requestId;
    const loadSpecStrategies = async () => {
      setSpecStatus('loading');
      try {
        const deployments = await fetchSpecDeployments(token);
        if (specLoadRequestRef.current !== requestId) {
          return;
        }
        setSpecDeployments(deployments);
        setSpecStatus('succeeded');
      } catch (error) {
        if (specLoadRequestRef.current === requestId) {
          setSpecStatus('failed');
          dispatch(addToast({ message: error instanceof Error ? error.message : l('Failed to load Spec strategies', '加载 Spec 策略失败'), variant: 'error' }));
        }
      }
    };
    void loadSpecStrategies();
    return () => {
      if (specLoadRequestRef.current === requestId) {
        specLoadRequestRef.current += 1;
      }
    };
  }, [dispatch, strategiesLoaded, token]);

  useEffect(() => {
    if (!token || !strategiesLoaded) {
      return;
    }
    const topic = 'strategy_spec.runtime';
    let active = true;
    let subscribed = false;
    const subscription = subscribeWebSocket({
      name: 'mobile-spec-runtime',
      path: '/ws/events',
      tokenProvider: () => token,
      onOpen: () => {
        subscribed = subscription.send({ action: 'subscribe', topics: [topic] });
      },
      onMessage: (raw) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return;
        }
        const envelope = parsed as Record<string, unknown>;
        if (envelope.type !== 'event' || envelope.event !== topic) {
          return;
        }
        const payload =
          envelope.payload && typeof envelope.payload === 'object' && !Array.isArray(envelope.payload)
            ? (envelope.payload as Record<string, unknown>)
            : null;
        const updated = mapSpecDeploymentSummary(payload?.deployment);
        if (!active || !updated) {
          return;
        }
        setSpecDeployments((current) => {
          const index = current.findIndex((item) => item.deploymentId === updated.deploymentId);
          if (index < 0) {
            return [...current, updated];
          }
          const next = [...current];
          next[index] = updated;
          return next;
        });
        setSpecStatus((current) => (current === 'idle' || current === 'loading' ? 'succeeded' : current));
      }
    });
    return () => {
      active = false;
      if (subscribed) {
        subscription.send({ action: 'unsubscribe', topics: [topic] });
      }
      subscription.dispose();
    };
  }, [strategiesLoaded, token]);

  useEffect(() => {
    if (!token || !accountLoaded) {
      return;
    }
    const accountClient = new AccountRealtimeClient({ dispatch, tokenProvider: () => store.getState().auth.token });
    accountRealtimeRef.current = accountClient;
    void accountClient.connect();
    return () => {
      accountRealtimeRef.current = null;
      void accountClient.disconnect();
    };
  }, [accountLoaded, dispatch, store, token]);

  useEffect(() => {
    if (!token || !moreLoaded || notificationsState.status === 'idle') {
      return;
    }
    const notificationsClient = new NotificationsRealtimeClient({ dispatch, tokenProvider: () => store.getState().auth.token });
    notificationsRealtimeRef.current = notificationsClient;
    void notificationsClient.connect();
    return () => {
      notificationsRealtimeRef.current = null;
      void notificationsClient.disconnect();
    };
  }, [dispatch, moreLoaded, notificationsState.status, store, token]);

  useEffect(() => {
    if (!token || !legacyStrategiesNeeded || strategiesState.status !== 'succeeded') {
      return;
    }
    const strategyClient = new StrategyRealtimeClient({
      dispatch,
      tokenProvider: () => store.getState().auth.token,
      stateProvider: () => store.getState()
    });
    strategyRealtimeRef.current = strategyClient;
    void strategyClient.connect();
    return () => {
      strategyRealtimeRef.current = null;
      void strategyClient.disconnect();
    };
  }, [dispatch, legacyStrategiesNeeded, store, strategiesState.status, token]);

  useEffect(() => {
    if (!token || !accountLoaded || !brokerAccountId || equityStatus !== 'idle') {
      return;
    }
    let cancelled = false;
    const range = resolveRangeDates('week');
    setEquityStatus('loading');
    void fetchBrokerAccountEquity(token, brokerAccountId, { start: range.start, end: range.end })
      .then((payload) => {
        if (!cancelled) {
          setEquityRows(payload.items);
          setEquityStatus('succeeded');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setEquityStatus('failed');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [accountLoaded, brokerAccountId, equityStatus, token]);

  useEffect(() => {
    if (!token || !accountLoaded || watchlistStatus !== 'idle') {
      return;
    }
    let cancelled = false;
    setWatchlistStatus('loading');
    void fetchWatchlist(token)
      .then((groups) => {
        if (!cancelled) {
          setWatchlistGroups(groups);
          setWatchlistStatus('succeeded');
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setWatchlistStatus('failed');
          void error;
        }
      });
    return () => { cancelled = true; };
  }, [accountLoaded, token, watchlistStatus]);

  useEffect(() => {
    const timer = window.setInterval(() => setClockMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!token || !chartsLoaded) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      setOverviewStatus('loading');
      setTradeLogsStatus('loading');
      setOverview(createEmptyOverview());
      setTradeLogs([]);
      const { start: monthAnchor, end: monthEnd } = resolveMonthRange(calendarAnchor);
      try {
        const calendar = await getPnLCalendarOverview(token, {
          start: monthAnchor,
          end: monthEnd,
          monthAnchor
        });
        if (cancelled) {
          return;
        }
        setOverview(calendar);
        setOverviewStatus('succeeded');
        setOverviewError(null);
      } catch (error) {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : l('Failed to load PnL Calendar', '加载 PnL Calendar 失败');
          setOverviewStatus('failed');
          setOverviewError(message);
          dispatch(addToast({ message, variant: 'error' }));
        }
      }
      try {
        const logs = await listTradeLogs(token, { start: monthAnchor, end: monthEnd });
        if (!cancelled) {
          setTradeLogs(logs);
          setTradeLogsStatus('succeeded');
        }
      } catch (error) {
        if (!cancelled) {
          setTradeLogsStatus('failed');
          dispatch(addToast({ message: error instanceof Error ? error.message : l('Failed to load trade logs', '加载交易日志失败'), variant: 'error' }));
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [calendarAnchor, chartsLoaded, dispatch, token]);

  const currentModuleIndex = MODULES.findIndex((module) => module.key === activeModule);
  const todayKey = formatMarketDate(new Date());
  const activeDay = overview.days.find((day) => day.date === todayKey) ?? null;
  const activeDayTrades = activeDay?.trades ?? [];
  const monthAnchor = calendarAnchor;
  const monthCells = useMemo(() => buildMonthCells(overview.days, monthAnchor), [monthAnchor, overview.days]);
  const equityPoints = useMemo(
    () => buildEquityPoints(equityRows, account?.equity ?? 0),
    [account?.equity, equityRows]
  );
  const unreadNotifications = notificationsState.items.filter((item) => !item.read);
  const severeNotifications = notificationsState.items.filter((item) => item.severity === 'error');
  const activeOrders = orders.filter((order) => order.status === 'working' || order.status === 'pending');
  const rejectedOrders = orders.filter((order) => order.status === 'rejected' || order.status === 'inactive');
  const scopedOrders =
    orderScope === 'active'
      ? orders.filter((order) => order.status !== 'cancelled' && order.status !== 'inactive' && order.status !== 'rejected')
      : orderScope === 'pnl'
        ? orders.filter((order) => order.pnl !== null && order.pnl !== undefined)
        : orders;
  const displayedOrders = scopedOrders.slice(0, 12);

  const strategyRuntimeState = strategiesState.runtime;
  const specStrategyRows = useMemo(
    () => {
      const currentState = store.getState();
      const rootState =
        currentState.strategies.runtime === strategyRuntimeState
          ? currentState
          : {
              ...currentState,
              strategies: {
                ...currentState.strategies,
                runtime: strategyRuntimeState
              }
            };
      return buildSpecStrategyRows(specDeployments, rootState);
    },
    [specDeployments, store, strategyRuntimeState]
  );
  const shouldBuildLegacyRows = strategyGroup === 'legacy' || sheet?.type === 'strategyPerformance';
  const legacyStrategyRows = useMemo<StrategyRow[]>(() => {
    if (!shouldBuildLegacyRows) {
      return [];
    }
    const currentState = store.getState();
    const rootState =
      currentState.strategies.runtime === strategyRuntimeState
        ? currentState
        : {
            ...currentState,
            strategies: {
              ...currentState.strategies,
              runtime: strategyRuntimeState
            }
          };
    return strategies.map((strategy) => {
      const performance = resolveStrategyPerformance(strategy, strategiesState.performance);
      return {
        strategy,
        group: 'legacy',
        performance,
        pnl: resolveStrategyPnl(strategy, performance),
        winRate: resolveStrategyWinRate(strategy, performance),
        drawdown: resolveStrategyDrawdown(strategy, performance),
        trades: resolveStrategyTrades(strategy, performance),
        staleness: resolveStaleness(rootState, strategy),
        log: resolveRuntimeLog(rootState, strategy)
      };
    });
  }, [shouldBuildLegacyRows, store, strategies, strategiesState.performance, strategyRuntimeState]);
  const strategyRowsAll = useMemo(
    () => (legacyStrategyRows.length ? [...specStrategyRows, ...legacyStrategyRows] : specStrategyRows),
    [legacyStrategyRows, specStrategyRows]
  );
  const visibleStrategyRows = useMemo(
    () =>
      (strategyGroup === 'legacy' ? legacyStrategyRows : specStrategyRows).filter((row) => {
        if (strategyScope === 'running') {
          return row.strategy.status === 'running';
        }
        if (strategyScope === 'stopped') {
          return row.strategy.status === 'stopped';
        }
        return true;
      }),
    [legacyStrategyRows, specStrategyRows, strategyGroup, strategyScope]
  );
  const activeStrategies = useMemo(
    () => specStrategyRows.filter((row) => row.strategy.status === 'running'),
    [specStrategyRows]
  );

  const strategyTotals = useMemo(
    () =>
      specStrategyRows.reduce(
        (acc, row) => ({
          pnl: acc.pnl + row.pnl,
          trades: acc.trades + row.trades,
          winRate: acc.winRate + row.winRate,
          count: acc.count + 1
        }),
        { pnl: 0, trades: 0, winRate: 0, count: 0 }
      ),
    [specStrategyRows]
  );

  const selectedKlineSymbol = sheet?.type === 'kline' ? sheet.symbol : (selectedSymbol ?? positions[0]?.symbol ?? orders[0]?.symbol ?? '');
  const symbolOrders = klineOrdersBySymbol[selectedKlineSymbol] ?? orders.filter((order) => order.symbol === selectedKlineSymbol);
  const activeOrderFilterCount =
    (ordersState.filters.symbol.trim() ? 1 : 0) +
    (ordersState.filters.source.trim() ? 1 : 0) +
    (ordersState.filters.includeDeleted ? 1 : 0);

  useEffect(() => {
    if (sheet?.type !== 'kline' || !token) {
      return;
    }
    let cancelled = false;
    void dispatch(
      fetchMarketSnapshot({
        symbol: sheet.symbol,
        timeframe: '5m',
        durationSeconds: 24 * 60 * 60,
        refreshAvailability: true,
        requireRealtime: true,
        force: true
      })
    );
    void listOrders(token, { symbol: sheet.symbol, page: 1, pageSize: 100 })
      .then((result) => {
        if (!cancelled) {
          setKlineOrdersBySymbol((previous) => ({ ...previous, [sheet.symbol]: result.items }));
        }
      })
      .catch((error) => {
        if (!cancelled) {
          dispatch(addToast({ message: error instanceof Error ? error.message : l('Failed to load candle order markers', '加载 K 线订单标记失败'), variant: 'error' }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [dispatch, sheet, token]);

  const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (event: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) {
      return;
    }
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.2) {
      return;
    }
    const nextIndex = Math.max(0, Math.min(MODULES.length - 1, currentModuleIndex + (dx < 0 ? 1 : -1)));
    setActiveModule(MODULES[nextIndex].key);
  };

  const handleCalendarTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    event.stopPropagation();
    const touch = event.touches[0];
    calendarTouchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleCalendarTouchEnd = (event: React.TouchEvent<HTMLDivElement>) => {
    event.stopPropagation();
    const start = calendarTouchStartRef.current;
    calendarTouchStartRef.current = null;
    if (!start) {
      return;
    }
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.1) {
      return;
    }
    setCalendarAnchor((current) => shiftMonthAnchor(current, dx < 0 ? 1 : -1));
  };

  const handleSyncOrders = () => {
    void dispatch(syncOrdersWithBroker());
  };

  const handleRefreshAccount = () => {
    void dispatch(refreshAccountSummary());
    void dispatch(refreshAccountPositions());
  };

  const handleClosePosition = (position: PositionItem) => {
    const symbol = position.symbol;
    if (!window.confirm(l(`Submit a close-position instruction for ${symbol}?`, `确认提交 ${symbol} 平仓指令？`))) {
      return;
    }
    void dispatch(closePosition({
      symbol,
      contractId: position.contractId ?? null,
      localSymbol: position.localSymbol ?? null
    }));
  };

  const handleReversePosition = (position: PositionItem) => {
    const symbol = position.symbol;
    if (!window.confirm(l(`Submit a reverse-position instruction for ${symbol}?`, `确认提交 ${symbol} 反手指令？`))) {
      return;
    }
    void dispatch(reversePosition({
      symbol,
      contractId: position.contractId ?? null,
      localSymbol: position.localSymbol ?? null
    }));
  };

  const handleOpenRisk = (symbol: string) => {
    window.location.assign(`/exit-engine?symbol=${encodeURIComponent(symbol)}`);
  };

  const handleCancelOrder = (order: OrderItem) => {
    if (order.status !== 'working' && order.status !== 'pending') {
      dispatch(addToast({ message: l('Only working or pending orders can be cancelled', '只有挂单或待处理订单可以撤单'), variant: 'error' }));
      return;
    }
    if (!window.confirm(l(`Cancel the ${order.symbol} order?`, `确认撤销 ${order.symbol} 订单？`))) {
      return;
    }
    void dispatch(
      cancelOrderById({
        id: order.id,
        adapterId: order.adapterId,
        adapterOrderId: order.adapterOrderId ?? null,
        clientOrderId: order.clientOrderId ?? null,
        reason: 'mobile_monitor'
      })
    );
  };

  const openFilterSheet = () => {
    setOrderFilterDraft({
      symbol: ordersState.filters.symbol,
      source: ordersState.filters.source,
      includeDeleted: ordersState.filters.includeDeleted
    });
    setSheet({ type: 'orderFilters' });
  };

  const applyOrderFilters = () => {
    dispatch(setStatusFilter([]));
    dispatch(setSymbolFilter(orderFilterDraft.symbol.trim()));
    dispatch(setSourceFilter(orderFilterDraft.source.trim()));
    dispatch(setIncludeDeleted(orderFilterDraft.includeDeleted));
    void dispatch(fetchOrders({ page: 1, pageSize: ordersState.pageSize }));
    setSheet(null);
  };

  const clearOrderFilters = () => {
    dispatch(resetFilters());
    setOrderFilterDraft({ symbol: '', source: '', includeDeleted: false });
    void dispatch(fetchOrders({ page: 1, pageSize: ordersState.pageSize }));
    setSheet(null);
  };

  const handleGenerateReview = async () => {
    if (!token || !activeDay) {
      return;
    }
    setAiStatus('loading');
    setAiResult('');
    try {
      const result = await generateTradeLogByAi(token, {
        period_type: 'daily',
        date: activeDay.date,
        current_log: {
          trades_count: activeDay.tradeCount,
          fact_record: activeDay.trades
            .slice(0, 8)
            .map((trade) => `${trade.Symbol} ${trade['Buy/Sell']} ${trade.Quantity} PnL ${trade.FifoPnlRealized}`)
            .join('\n')
        }
      });
      const payload = result.payload;
      const text = [payload.fact_record, payload.learning_points, payload.improvement_direction]
        .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
        .join('\n');
      setAiResult(text || l('AI generated the review.', 'AI 已生成复盘结果。'));
      setAiStatus('succeeded');
      dispatch(addToast({ message: l('AI review generated', 'AI 复盘已生成'), variant: 'success' }));
    } catch (error) {
      setAiStatus('failed');
      dispatch(addToast({ message: error instanceof Error ? error.message : l('Failed to generate AI review', 'AI 复盘生成失败'), variant: 'error' }));
    }
  };

  const openOrderSheet = (order: OrderItem) => {
    const index = displayedOrders.findIndex((item) => item.id === order.id);
    setSheet({ type: 'order', order, index: index >= 0 ? index + 1 : 1, total: ordersState.total || displayedOrders.length });
  };

  const openStrategySheet = (strategy: StrategyItem) => {
    const index = visibleStrategyRows.findIndex((row) => row.strategy.id === strategy.id);
    setSheet({ type: 'strategy', strategy, index: index >= 0 ? index + 1 : 1, total: visibleStrategyRows.length });
  };

  const handleStrategyRowKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>, strategy: StrategyItem) => {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    }
    event.preventDefault();
    openStrategySheet(strategy);
  };

  return (
    <div className={styles.mobilePage}>
      <div className={styles.mobileFrame}>
        <header className={styles.topBar}>
          <div className={styles.brand}>ATI</div>
          <div className={styles.topMeta}>
            {rejectedOrders.length > 0 ? <span className={styles.dangerPill}>{l('Issues', '异常')} {rejectedOrders.length}</span> : null}
            <span className={styles.riskPill}>{riskMetrics?.actions?.block_order ? l('Needs Attention', '需关注') : l('Low Risk', '低风险')}</span>
          </div>
        </header>
        <main
          className={styles.pager}
          style={{ transform: `translateX(-${currentModuleIndex * 100}%)` }}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          <section className={styles.panel} aria-label={l('Account', '账户')}>
            <div className={styles.accountHero}>
              <div className={styles.heroTopRow}>
                <div>
                  <div className={styles.heroLabel}>{l('Account Equity (USD)', '账户净值 (USD)')}</div>
                  <div className={styles.heroValue}>{formatMoney(account?.equity)}</div>
                  <div className={styles.heroDelta}>
                    {formatSignedMoney(account?.pnlRealizedToday ?? ((account?.pnlRealized ?? 0) + (account?.pnlUnrealized ?? 0)))}
                  </div>
                </div>
                <button type="button" className={styles.equityPreview} onClick={() => setSheet({ type: 'equityCurve' })} aria-label={l('Open equity curve', '打开权益曲线')}>
                  <span>{l('Equity curve · 1W', '权益曲线 · 一周')}</span>
                  <LineChart points={equityPoints} compact />
                </button>
              </div>
              <div className={styles.heroMetrics}>
                <div><span>{l('Available Funds', '可用资金')}</span><strong>{formatMoney(account?.available)}</strong></div>
                <div><span>{l('Total PnL', '总盈亏')}</span><strong>{formatSignedMoney((account?.pnlRealized ?? 0) + (account?.pnlUnrealized ?? 0))}</strong></div>
                <div><span>{l('Daily PnL', '当日盈亏')}</span><strong>{formatSignedMoney(account?.pnlRealizedToday ?? 0)}</strong></div>
              </div>
            </div>
            <div className={styles.sectionHeader}>
              <h3>{l('Positions', '持仓')} ({positions.length})</h3>
              <button type="button" className={styles.linkButton} onClick={handleRefreshAccount}>{l('View All', '查看全部')} ›</button>
            </div>
            <div className={styles.positionList}>
              {positions.length ? positions.map((position) => {
                const exitTarget = resolvePositionExitTarget(position, exitOverlayTargets);
                return (
                  <article key={position.id} className={styles.positionRow}>
                  <div className={styles.positionMain}>
                    <div className={styles.positionSymbolLine}>
                      <button type="button" className={styles.symbolButton} onClick={() => setSheet({ type: 'kline', symbol: position.symbol })}>{position.symbol}</button>
                      {position.localSymbol && position.localSymbol.trim().toUpperCase() !== position.symbol.trim().toUpperCase() ? (
                        <span className={styles.localSymbolBadge}>{position.localSymbol.trim().toUpperCase()}</span>
                      ) : null}
                      <span className={position.direction === 'long' ? styles.sidePill : styles.sidePillSell}>{position.direction === 'long' ? l('Long', '多') : l('Short', '空')} {Math.abs(position.quantity)}</span>
                    </div>
                    <div className={styles.positionPrices}>
                      <span>{l('Avg Price', '均价')}</span><strong>{formatNumber(position.avgPrice)}</strong>
                      <span>{l('Market Price', '市价')}</span><strong>{position.markPrice == null ? '--' : formatNumber(position.markPrice)}</strong>
                    </div>
                    <div className={styles.exitPrices}>
                      <span><small>SL</small><strong className={styles.slPrice}>{exitTarget?.sl == null ? '--' : formatNumber(exitTarget.sl)}</strong></span>
                      <span><small>TP</small><strong className={styles.tpPrice}>{exitTarget?.tp == null ? '--' : formatNumber(exitTarget.tp)}</strong></span>
                    </div>
                    <div className={styles.quickActions}>
                      <button type="button" className={styles.quickAction} onClick={() => handleClosePosition(position)}>{l('Close', '平仓')}</button>
                      <button type="button" className={styles.quickAction} onClick={() => handleReversePosition(position)}>{l('Reverse', '反手')}</button>
                      <button type="button" className={styles.quickAction} onClick={() => handleOpenRisk(position.symbol)}>Risk</button>
                    </div>
                  </div>
                  <div className={styles.positionPnl}>
                    <span>{l('Unrealized PnL', '浮动盈亏')}</span>
                    <strong className={position.pnl >= 0 ? styles.positive : styles.negative}>{formatSignedMoney(position.pnl)}</strong>
                    <div className={styles.smallText}>{formatPct(resolvePositionPnlPct(position))}</div>
                    <div className={styles.positionDuration}>{l('Held', '持仓')} {formatHoldingDuration(position, orders, clockMs)}</div>
                  </div>
                  </article>
                );
              }) : <div className={styles.emptyState}>{l('No positions.', '暂无持仓。')}</div>}
            </div>
            <div className={styles.sectionHeader}>
              <h3>{l('Watch List', '自选股')}</h3>
            </div>
            <div className={styles.mobileWatchlist}>
              {watchlistStatus === 'loading' ? <div className={styles.emptyState}>{l('Loading watch list…', '自选股加载中…')}</div> : null}
              {watchlistStatus !== 'loading' && !watchlistGroups.some((group) => group.items.length) ? (
                <div className={styles.emptyState}>{l('No watch list symbols.', '暂无自选股。')}</div>
              ) : null}
              {watchlistGroups.flatMap((group) => group.items).map((item) => (
                <button
                  type="button"
                  className={styles.mobileWatchlistSymbol}
                  key={item.id}
                  onClick={() => setSheet({ type: 'kline', symbol: item.symbol })}
                >
                  {item.symbol}
                </button>
              ))}
            </div>
          </section>

          <section className={styles.panel} aria-label={l('Orders', '订单')}>
            <div className={styles.pageHeader}>
              <div>
                <h1 className={styles.pageTitle}>{l('Orders', '订单')}</h1>
                <div className={styles.pageSub}>{l('Issues first; details retain notes and trace', '异常优先，详情保留 notes 与 trace')}</div>
              </div>
              <div className={styles.headerActions}>
                <button type="button" className={styles.ghostButton} onClick={openFilterSheet}>
                  {l('Filter', '筛选')}{activeOrderFilterCount ? ` ${activeOrderFilterCount}` : ''}
                </button>
                <button type="button" className={styles.primaryButton} onClick={handleSyncOrders} disabled={ordersState.syncStatus === 'loading'}>
                  {ordersState.syncStatus === 'loading' ? l('Syncing', '同步中') : l('Sync', '同步')}
                </button>
              </div>
            </div>
            <div className={styles.tabs}>
              <button type="button" className={clsx(styles.tabButton, orderScope === 'active' && styles.tabButtonActive)} onClick={() => setOrderScope('active')}>{l('Active', '有效')}</button>
              <button type="button" className={clsx(styles.tabButton, orderScope === 'pnl' && styles.tabButtonActive)} onClick={() => setOrderScope('pnl')}>PnL</button>
              <button type="button" className={clsx(styles.tabButton, orderScope === 'all' && styles.tabButtonActive)} onClick={() => setOrderScope('all')}>{l('All', '全部')}</button>
            </div>
            <div className={clsx(styles.card, styles.compactStats)}>
              <div className={styles.compactStat}><span className={styles.metricLabel}>{l('Orders', '订单')}</span><strong>{ordersState.total || orders.length}</strong></div>
              <div className={styles.compactStat}><span className={styles.metricLabel}>{l('Rejected', '拒单')}</span><strong className={styles.negative}>{rejectedOrders.length}</strong></div>
              <div className={styles.compactStat}><span className={styles.metricLabel}>{l('Working', '待成交')}</span><strong>{activeOrders.length}</strong></div>
              <div className={styles.compactStat}><span className={styles.metricLabel}>{l('Sync', '同步')}</span><strong className={styles.positive}>{ordersState.syncStatus === 'failed' ? l('Issue', '异常') : l('Normal', '正常')}</strong></div>
            </div>
            <div className={styles.listStack}>
              {displayedOrders.length ? displayedOrders.map((order) => (
                <article key={order.id} className={styles.orderCard} role="button" tabIndex={0} onClick={() => openOrderSheet(order)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') openOrderSheet(order); }}>
                  <div className={styles.orderCardTop}>
                    <div className={styles.listTitle}>
                      <button type="button" className={styles.symbolButton} onClick={(event) => { event.stopPropagation(); setSheet({ type: 'kline', symbol: order.symbol }); }}>{order.symbol}</button>
                      <span className={order.side === 'sell' ? styles.sidePillSell : styles.sidePill}>{order.side === 'sell' ? l('Sell', '卖出') : l('Buy', '买入')}</span>
                      <span>{order.filled} / {order.quantity}</span>
                    </div>
                    <span className={styles.orderId}>#{order.adapterOrderId ?? order.id}</span>
                  </div>
                  <div className={styles.orderCardMiddle}>
                    <div className={styles.listSub}>@{resolveOrderPrice(order) == null ? '--' : formatNumber(resolveOrderPrice(order))} · {formatTime(resolveOrderTime(order))}</div>
                    <div className={clsx(styles.metricValue, (resolveOrderPnl(order) ?? 0) >= 0 ? styles.positive : styles.negative)}>
                      {resolveOrderPnl(order) == null ? '--' : formatSignedMoney(resolveOrderPnl(order))}
                    </div>
                  </div>
                  <div className={styles.orderCardFooter}>
                    <span>{resolveOrderOriginLabel(order) ?? '--'}</span>
                    <div className={styles.orderFooterRight}>
                      {(order.status === 'working' || order.status === 'pending') ? (
                        <button type="button" className={styles.textActionDanger} onClick={(event) => { event.stopPropagation(); handleCancelOrder(order); }}>{l('Cancel', '撤单')}</button>
                      ) : null}
                      <strong>{resolveOrderActionStatus(order)}</strong>
                    </div>
                  </div>
                </article>
              )) : <div className={styles.emptyState}>{l('No order records.', '暂无订单记录。')}</div>}
            </div>
          </section>

          <section className={styles.panel} aria-label={l('Strategies', '策略')}>
            <div className={styles.pageHeader}>
              <div>
                <h1 className={styles.pageTitle}>{l('Strategies', '策略')}</h1>
                <div className={styles.pageSub}>{l('Runtime status, performance, staleness, and latest processing logs', '运行态、绩效、staleness 与最新处理日志')}</div>
              </div>
              <div className={styles.headerActions}>
                <button type="button" className={styles.primaryButton} onClick={() => setSheet({ type: 'strategyPerformance' })}>{l('Performance', '绩效')}</button>
                <button
                  type="button"
                  className={styles.iconButton}
                  onClick={() => {
                    setSpecStatus('idle');
                    if (strategyGroup === 'legacy') {
                      void dispatch(loadStrategies({ refresh: true, period: 'day' }));
                    }
                  }}
                >
                  ↻
                </button>
              </div>
            </div>
            <div className={styles.tabs}>
              <button type="button" className={clsx(styles.tabButton, strategyScope === 'running' && styles.tabButtonActive)} onClick={() => setStrategyScope('running')}>{l('Running', '运行中')}</button>
              <button type="button" className={clsx(styles.tabButton, strategyScope === 'all' && styles.tabButtonActive)} onClick={() => setStrategyScope('all')}>{l('All', '全部')}</button>
              <button type="button" className={clsx(styles.tabButton, strategyScope === 'stopped' && styles.tabButtonActive)} onClick={() => setStrategyScope('stopped')}>{l('Stopped', '已停止')}</button>
            </div>
            <div className={clsx(styles.card, styles.strategyPerfStrip)}>
              <div className={styles.perfRows}>
                <div className={styles.perfCell}><span className={styles.metricLabel}>{l('Running Strategies', '运行中策略')}</span><strong>{activeStrategies.length}</strong></div>
                <div className={styles.perfCell}><span className={styles.metricLabel}>{l('Daily PnL', '当日盈亏')}</span><strong className={strategyTotals.pnl >= 0 ? styles.positive : styles.negative}>{formatSignedMoney(strategyTotals.pnl)}</strong></div>
                <div className={styles.perfCell}><span className={styles.metricLabel}>{l('Average Win Rate', '平均胜率')}</span><strong>{formatPct(strategyTotals.count ? strategyTotals.winRate / strategyTotals.count : 0)}</strong></div>
                <div className={styles.perfCell}><span className={styles.metricLabel}>{l('Trades', '成交')}</span><strong>{compactNumber.format(strategyTotals.trades)}</strong></div>
              </div>
            </div>
            <div className={styles.groupSwitch}>
              <button type="button" className={clsx(strategyGroup === 'spec' && styles.groupSwitchActive)} onClick={() => setStrategyGroup('spec')}>{l('Spec Strategies', 'Spec 策略')}</button>
              <button type="button" className={clsx(strategyGroup === 'legacy' && styles.groupSwitchActive)} onClick={() => setStrategyGroup('legacy')}>{l('Legacy Strategies', '老策略')}</button>
            </div>
            <div className={styles.tableHeader}>
              <span>{l('Strategy / Symbol', '策略 / 合约')}</span>
              <span>{l('Status', '状态')}</span>
              <span>{l('PnL (Today)', 'PnL (今日)')}</span>
              <span>{l('Win Rate', '胜率')}</span>
            </div>
            <div className={styles.listStack}>
              {visibleStrategyRows.length ? visibleStrategyRows.map((row) => (
                <div
                  key={row.strategy.id}
                  role="button"
                  tabIndex={0}
                  className={styles.strategyRow}
                  onClick={() => openStrategySheet(row.strategy)}
                  onKeyDown={(event) => handleStrategyRowKeyDown(event, row.strategy)}
                >
                  <span>
                    <strong>{row.strategy.name}</strong>
                    <button type="button" className={styles.symbolButton} onClick={(event) => { event.stopPropagation(); setSheet({ type: 'kline', symbol: row.strategy.symbol }); }}>{row.strategy.symbol}</button>
                  </span>
                  <span className={row.strategy.status === 'error' ? styles.statusDotDanger : row.strategy.status === 'running' ? styles.statusDot : styles.statusDotMuted}>
                    {row.strategy.status === 'running' ? l('Running', '运行中') : row.strategy.status === 'stopped' ? l('Stopped', '已停止') : row.strategy.status}
                  </span>
                  <span className={row.pnl >= 0 ? styles.positive : styles.negative}>
                    <strong>{formatSignedMoney(row.pnl)}</strong>
                    <small>{formatPct(row.drawdown)}</small>
                  </span>
                  <span>{formatPct(row.winRate)} ›</span>
                </div>
              )) : <div className={styles.emptyState}>{strategyGroup === 'spec' && specStatus === 'loading' ? l('Loading Spec strategies.', 'Spec 策略加载中。') : l('No strategy records.', '暂无策略记录。')}</div>}
            </div>
            {screenersVisible && strategiesLoaded ? (
              <Suspense fallback={null}><MobileScreenersSection onOpenSymbol={(symbol) => setSheet({ type: 'kline', symbol })} /></Suspense>
            ) : null}
          </section>

          <section className={styles.panel} aria-label={l('Charts', '图表')}>
            <div className={styles.pageHeader}>
              <div>
                <h1 className={styles.pageTitle}>PnL Calendar</h1>
                <div className={styles.pageSub}>{l('Charts tab · New York trading day', '图表标签页 · 纽约交易日')}</div>
              </div>
              <span className={overview.monthSummary.netPnl >= 0 ? styles.riskPill : styles.dangerPill}>
                {overviewStatus === 'loading' ? l('Loading', '加载中') : overview.monthSummary.netPnl >= 0 ? l('Profitable This Month', '本月盈利') : l('Loss This Month', '本月亏损')}
              </span>
            </div>
            <div className={styles.summaryCard}>
              <div className={styles.metricGrid}>
                <div><div className={styles.metricLabel}>{l('Monthly PnL', '本月 PnL')}</div><div className={clsx(styles.metricValue, overview.monthSummary.netPnl >= 0 ? styles.positive : styles.negative)}>{formatSignedMoney(overview.monthSummary.netPnl)}</div></div>
                <div><div className={styles.metricLabel}>{l('Today PnL', '今日 PnL')}</div><div className={clsx(styles.metricValue, (activeDay?.netPnl ?? 0) >= 0 ? styles.positive : styles.negative)}>{formatSignedMoney(activeDay?.netPnl)}</div></div>
                <div><div className={styles.metricLabel}>{l('Win Rate', '胜率')}</div><div className={styles.metricValue}>{formatPct(overview.monthSummary.winRate)}</div></div>
                <div><div className={styles.metricLabel}>{l('Trading Days', '交易日')}</div><div className={styles.metricValue}>{overview.days.length}</div></div>
              </div>
            </div>
            <div className={styles.sectionHeader}>
              <button type="button" className={styles.monthNavButton} onClick={() => setCalendarAnchor((current) => shiftMonthAnchor(current, -1))} aria-label={l('Previous month', '上个月')}>‹</button>
              <h3>{monthAnchor}</h3>
              <button type="button" className={styles.monthNavButton} onClick={() => setCalendarAnchor((current) => shiftMonthAnchor(current, 1))} aria-label={l('Next month', '下个月')}>›</button>
            </div>
            <div className={styles.calendarSwipeArea} onTouchStart={handleCalendarTouchStart} onTouchEnd={handleCalendarTouchEnd}>
              <div className={styles.calendarWeekdays} aria-hidden="true">
                {l('Mon Tue Wed Thu Fri Sat Sun', '一 二 三 四 五 六 日').split(' ').map((day) => <span key={day}>{day}</span>)}
              </div>
              <div className={styles.calendarGrid}>
              {monthCells.map((cell, index) => (
                <div
                  key={`${cell.date || 'empty'}-${index}`}
                  className={clsx(styles.calendarDay, {
                    [styles.calendarDayPositive]: (cell.aggregate?.netPnl ?? 0) > 0,
                    [styles.calendarDayNegative]: (cell.aggregate?.netPnl ?? 0) < 0,
                    [styles.calendarDayActive]: cell.date === activeDay?.date
                  })}
                >
              {cell.day || ''}
              {cell.aggregate ? <span className={styles.dayPnl}>{cell.aggregate.netPnl >= 0 ? '+' : ''}{compactNumber.format(cell.aggregate.netPnl)}</span> : null}
                </div>
              ))}
              </div>
              <div className={styles.swipeHint}>{l('Swipe to change month', '左右滑动切换月份')}</div>
            </div>
            {overviewStatus === 'failed' ? <div className={styles.emptyState}>{overviewError ?? l('Failed to load PnL Calendar.', 'PnL Calendar 加载失败。')}</div> : null}
            <div className={styles.sectionHeader}>
              <h3>{l('Trade Logs', '交易日志')}</h3>
              <button type="button" className={styles.primaryButton} onClick={handleGenerateReview} disabled={aiStatus === 'loading' || !activeDay}>
                {aiStatus === 'loading' ? l('Generating', '生成中') : l('Generate AI Review', 'AI 生成复盘')}
              </button>
            </div>
            <div className={styles.listStack}>
              {tradeLogs.length ? tradeLogs.slice(0, 5).map((log) => (
                <article key={log.id ?? `${log.date}-${log.type}`} className={styles.logCard}>
                  <div>
                    <div className={styles.listTitle}>
                      <span>{log.date}</span>
                      <span className={styles.statusPill}>{log.type}</span>
                    </div>
                    <div className={styles.listSub}>{log.fact_record ?? log.overall_feeling ?? log.learning_points ?? l('No review text', '暂无复盘正文')}</div>
                  </div>
                  <div className={styles.smallText}>{log.trades_count ?? 0} {l('trades', '笔')}</div>
                </article>
              )) : <div className={styles.emptyState}>{tradeLogsStatus === 'loading' ? l('Loading trade logs.', '交易日志加载中。') : l('No trade logs for the current month.', '当前月份暂无 trade log。')}</div>}
              {activeDayTrades.length ? (
                <div className={styles.tradeSymbols}>
                  {activeDayTrades.slice(0, 6).map((trade) => (
                    <button key={trade.TransactionID} type="button" className={styles.symbolChip} onClick={() => setSheet({ type: 'kline', symbol: trade.Symbol })}>
                      {trade.Symbol} {trade['Buy/Sell']} {formatSignedMoney(trade.FifoPnlRealized)}
                    </button>
                  ))}
                </div>
              ) : null}
              {aiResult ? <div className={styles.aiResult}>{aiResult}</div> : null}
            </div>
          </section>

          <section className={styles.panel} aria-label={l('More', '更多')}>
            <div className={styles.pageHeader}>
              <div>
                <h1 className={styles.pageTitle}>{l('More', '更多')}</h1>
                <div className={styles.pageSub}>{l('System and notifications; PnL Calendar is under Charts', '系统与通知，不承载 PnL Calendar')}</div>
              </div>
              <span className={unreadNotifications.length ? styles.dangerPill : styles.statusPill}>{l('Unread', '未读')} {unreadNotifications.length}</span>
            </div>
            <div className={styles.summaryCard}>
              <div className={styles.metricGridThree}>
                <div className={styles.serviceCell}><div className={styles.metricLabel}>API</div><div className={styles.positive}>{l('Normal', '正常')}</div></div>
                <div className={styles.serviceCell}><div className={styles.metricLabel}>Orders</div><div className={ordersState.status === 'failed' ? styles.negative : styles.positive}>{ordersState.status === 'failed' ? l('Issue', '异常') : l('Normal', '正常')}</div></div>
                <div className={styles.serviceCell}><div className={styles.metricLabel}>Strategy</div><div className={strategiesState.status === 'failed' ? styles.negative : styles.positive}>{strategiesState.status === 'failed' ? l('Issue', '异常') : l('Normal', '正常')}</div></div>
              </div>
            </div>
            <div className={styles.sectionHeader}>
              <h3>{l('Notifications', '通知')}</h3>
              <span className={styles.smallText}>{l('Severe', '严重')} {severeNotifications.length}</span>
            </div>
            <div className={styles.listStack}>
              {notificationsState.items.slice(0, 5).map((item) => {
                const content = resolveNotificationContent(item);
                return (
                <article
                  key={item.id}
                  className={clsx(styles.logCard, styles.noticeCard, {
                    [styles.noticeDanger]: item.severity === 'error',
                    [styles.noticeWarn]: item.severity === 'warning'
                  })}
                >
                  <div>
                    <div className={styles.listTitle}>{content.title}</div>
                    <div className={styles.listSub}>{content.message}</div>
                  </div>
                  <div className={styles.smallText}>{formatTime(item.timestamp)}</div>
                </article>
                );
              })}
              {!notificationsState.items.length ? <div className={styles.emptyState}>{l('No notifications.', '暂无通知。')}</div> : null}
            </div>
            <div className={styles.sectionHeader}>
              <h3>{l('Quick Links', '快捷入口')}</h3>
              <span className={styles.smallText}>{l('Monitoring first', '监控优先')}</span>
            </div>
            <div className={styles.serviceGrid}>
              <button type="button" className={styles.serviceCell} onClick={() => window.location.assign('/')}><div className={styles.metricLabel}>{l('Notifications', '通知')}</div><strong>Center</strong></button>
              <button type="button" className={styles.serviceCell} onClick={() => window.location.assign('/exit-engine')}><div className={styles.metricLabel}>{l('Risk', '风控')}</div><strong>Exit</strong></button>
              <button type="button" className={styles.serviceCell} onClick={() => window.location.assign('/logs')}><div className={styles.metricLabel}>{l('Logs', '日志')}</div><strong>Logs</strong></button>
              <button type="button" className={styles.serviceCell} onClick={() => window.location.assign('/settings')}><div className={styles.metricLabel}>{l('System', '系统')}</div><strong>Health</strong></button>
              <button type="button" className={styles.serviceCell} onClick={() => window.location.assign('/settings')}><div className={styles.metricLabel}>{l('Settings', '设置')}</div><strong>Settings</strong></button>
              <button type="button" className={styles.serviceCell} onClick={() => window.location.assign('/')}><div className={styles.metricLabel}>{l('Mode', '模式')}</div><strong>{l('Desktop', '桌面版')}</strong></button>
            </div>
          </section>
        </main>

        <nav className={styles.bottomNav} aria-label={l('Mobile Navigation', '移动端导航')}>
          {MODULES.map((module) => (
            <button
              key={module.key}
              type="button"
              className={clsx(styles.navButton, { [styles.navButtonActive]: activeModule === module.key })}
              onClick={() => setActiveModule(module.key)}
            >
              <span className={styles.navIcon}><ModuleIcon module={module.key} /></span>
              <span>{module.label}</span>
            </button>
          ))}
        </nav>

        {sheet ? (
          <SheetView
            sheet={sheet}
            onClose={() => setSheet(null)}
            brokerAccountId={brokerAccountId}
            orders={symbolOrders}
            rootState={store.getState()}
            klineBars={sheet.type === 'kline' ? (kline?.bars ?? []) : []}
            klineStatus={marketStatus}
            positions={positions}
            exitTargets={exitOverlayTargets}
            strategyRows={strategyRowsAll}
            orderFilterDraft={orderFilterDraft}
            setOrderFilterDraft={setOrderFilterDraft}
            applyOrderFilters={applyOrderFilters}
            clearOrderFilters={clearOrderFilters}
            onCancelOrder={handleCancelOrder}
          />
        ) : null}
        {token ? (
          <Suspense fallback={null}>
            <ExitEngineCompactPanel
              hidden
              token={token}
              onOpenDetails={() => window.location.assign('/exit-engine')}
              onItemsChange={handleExitItemsChange}
            />
          </Suspense>
        ) : null}
      </div>
    </div>
  );
}

function SheetView({
  sheet,
  onClose,
  brokerAccountId,
  orders,
  rootState,
  klineBars,
  klineStatus,
  positions,
  exitTargets,
  strategyRows,
  orderFilterDraft,
  setOrderFilterDraft,
  applyOrderFilters,
  clearOrderFilters,
  onCancelOrder
}: {
  sheet: Sheet;
  onClose: () => void;
  brokerAccountId: string | null;
  orders: OrderItem[];
  rootState: RootState;
  klineBars: MarketBar[];
  klineStatus: RootState['market']['status'];
  positions: PositionItem[];
  exitTargets: Record<string, ExitOverlayTarget>;
  strategyRows: Array<{
    strategy: StrategyItem;
    group: StrategyGroup;
    pnl: number;
    winRate: number;
    drawdown: number;
    trades: number;
    staleness: string;
    log: string;
  }>;
  orderFilterDraft: {
    symbol: string;
    source: string;
    includeDeleted: boolean;
  };
  setOrderFilterDraft: Dispatch<SetStateAction<{
    symbol: string;
    source: string;
    includeDeleted: boolean;
  }>>;
  applyOrderFilters: () => void;
  clearOrderFilters: () => void;
  onCancelOrder: (order: OrderItem) => void;
}) {
  if (sheet.type === 'equityCurve') {
    return <EquityCurveSheet onClose={onClose} brokerAccountId={brokerAccountId} />;
  }

  if (sheet.type === 'order') {
    const order = sheet.order;
    const executionBarAudit = findExecutionBarAudit(order, klineBars);
    const notesText = [order.notes, executionBarAudit?.note].filter(Boolean).join('\n') || '--';
    return (
      <>
        <button type="button" className={styles.sheetBackdrop} aria-label={l('Close details', '关闭详情')} onClick={onClose} />
        <aside className={styles.bottomSheet}>
          <div className={styles.sheetGrabber} />
          <div className={styles.sheetHeader}>
            <h2 className={styles.sheetTitle}>{l('Order Details', '订单详情')}</h2>
            <span className={styles.smallText}>{sheet.index} / {sheet.total}</span>
          </div>
          <div className={styles.sheetGrid}>
            <Field label={l('Symbol', '合约')} value={order.symbol} />
            <Field label={l('Side', '方向')} value={order.side === 'sell' ? l('Sell', '卖出') : l('Buy', '买入')} tone={order.side === 'sell' ? 'negative' : 'positive'} />
            <Field label="状态" value={normalizeStatusLabel(order.status)} tone={order.status === 'rejected' ? 'negative' : 'positive'} />
            <Field label={l('Quantity', '数量')} value={`${order.filled} / ${order.quantity}`} />
            <Field label={l('Average Fill Price', '成交均价')} value={resolveOrderPrice(order) == null ? '--' : formatNumber(resolveOrderPrice(order))} />
            <Field label="PnL" value={resolveOrderPnl(order) == null ? '--' : formatSignedMoney(resolveOrderPnl(order))} tone={(resolveOrderPnl(order) ?? 0) >= 0 ? 'positive' : 'negative'} />
            <Field label={l('Commission', '佣金')} value={order.commission == null ? '--' : formatMoney(order.commission)} />
            <Field label={l('Order Time', '订单时间')} value={formatTime(resolveOrderTime(order))} />
            <Field label="Trace" value={[order.decisionTraceId, order.simRunId, order.execPlanId].filter(Boolean).join(' · ') || '--'} />
          </div>
          <div className={styles.notesBox}>
            <div className={styles.metricLabel}>{l('Strategy / Rule', '策略 / 规则')}</div>
            <strong>{order.strategyName ?? order.strategy ?? order.source ?? '--'}</strong>
            <div className={styles.metricLabel} style={{ marginTop: 10 }}>notes</div>
            <div className={styles.noteText}>{notesText}</div>
          </div>
          {(order.status === 'working' || order.status === 'pending') ? (
            <div className={styles.sheetActions}>
              <button type="button" className={styles.dangerButton} onClick={() => onCancelOrder(order)}>{l('Cancel Order', '撤单')}</button>
            </div>
          ) : null}
        </aside>
      </>
    );
  }

  if (sheet.type === 'orderFilters') {
    return (
      <>
        <button type="button" className={styles.sheetBackdrop} aria-label={l('Close filters', '关闭筛选')} onClick={onClose} />
        <aside className={styles.bottomSheet}>
          <div className={styles.sheetGrabber} />
          <div className={styles.sheetHeader}>
            <h2 className={styles.sheetTitle}>{l('Order Filters', '订单筛选')}</h2>
            <button type="button" className={styles.ghostButton} onClick={clearOrderFilters}>{l('Reset', '重置')}</button>
          </div>
          <label className={styles.filterLabel}>
            Symbol
            <input value={orderFilterDraft.symbol} onChange={(event) => setOrderFilterDraft((previous) => ({ ...previous, symbol: event.target.value }))} placeholder="MNQ" />
          </label>
          <label className={styles.filterLabel}>
            Source
            <input value={orderFilterDraft.source} onChange={(event) => setOrderFilterDraft((previous) => ({ ...previous, source: event.target.value }))} placeholder="strategy / risk" />
          </label>
          <label className={styles.checkRow}>
            <input type="checkbox" checked={orderFilterDraft.includeDeleted} onChange={(event) => setOrderFilterDraft((previous) => ({ ...previous, includeDeleted: event.target.checked }))} />
            {l('Include deleted orders', '包含已删除订单')}
          </label>
          <div className={styles.sheetActions}>
            <button type="button" className={styles.primaryButton} onClick={applyOrderFilters}>{l('Apply Filters', '应用筛选')}</button>
          </div>
        </aside>
      </>
    );
  }

  if (sheet.type === 'strategy') {
    return <StrategyDetailSheet strategy={sheet.strategy} rootState={rootState} onClose={onClose} />;
  }

  if (sheet.type === 'strategyPerformance') {
    return <StrategyPerformanceSheet rows={strategyRows} onClose={onClose} />;
  }

  const markers = buildOrderTradeMarkers(orders, formatMarketDate(new Date()), klineBars);
  const position = positions.find((item) => matchesPositionSymbol(item, sheet.symbol)) ?? null;
  const exitTarget = position ? resolvePositionExitTarget(position, exitTargets) : null;
  const latestBar = klineBars[klineBars.length - 1];
  const latestPrice = position
    ? (position.markPrice ?? latestBar?.close ?? null)
    : null;
  const overlays: PriceOverlay[] = position
    ? [
        latestPrice != null && Number.isFinite(latestPrice)
          ? { id: 'last-price', price: latestPrice, label: `${l('Latest', '最新价')} ${formatNumber(latestPrice)}`, color: '#f59e0b' }
          : null,
        Number.isFinite(position.avgPrice)
          ? { id: 'avg-price', price: position.avgPrice, label: `${l('Cost', '成本价')} ${formatNumber(position.avgPrice)}`, color: '#c084fc' }
          : null,
        exitTarget?.sl != null && Number.isFinite(exitTarget.sl)
          ? { id: 'stop-loss', price: exitTarget.sl, label: `SL ${formatNumber(exitTarget.sl)}`, color: '#f87171', dashed: true }
          : null,
        exitTarget?.tp != null && Number.isFinite(exitTarget.tp)
          ? { id: 'take-profit', price: exitTarget.tp, label: `TP ${formatNumber(exitTarget.tp)}`, color: '#22c55e', dashed: true }
          : null
      ].filter((item): item is PriceOverlay => item !== null)
    : [];
  return (
    <>
      <button type="button" className={styles.sheetBackdrop} aria-label={l('Close candles', '关闭 K 线')} onClick={onClose} />
      <aside className={styles.bottomSheet}>
        <div className={styles.sheetGrabber} />
        <div className={styles.sheetHeader}>
          <h2 className={styles.sheetTitle}>{sheet.symbol} · {l('5m Candles', '5m K 线')}</h2>
          <span className={styles.smallText}>{l('Order markers for the day', '当天订单标记')}</span>
        </div>
        <div className={styles.klineShell}>
          {klineBars.length ? (
            <CandlestickChart bars={klineBars} height={360} tradeMarkers={markers} overlays={overlays} intervalSeconds={300} />
          ) : (
            <div className={styles.emptyState}>{klineStatus === 'loading' ? l('Loading candles.', 'K 线加载中。') : l('No candle data.', '暂无 K 线数据。')}</div>
          )}
        </div>
        <div className={styles.smallText} style={{ marginTop: 10 }}>
          {l('Triangle direction and color indicate trade side, vertical position indicates fill price, O means entry, C means close, and a yellow ? means the fill price is outside the corresponding candle high/low.', '三角形方向和颜色表示交易方向，垂直高度对应成交价格，O 表示开仓，C 表示平仓，黄色 ? 表示成交价超出对应 K 线 high/low。')}
        </div>
      </aside>
    </>
  );
}

function EquityCurveSheet({ onClose, brokerAccountId }: { onClose: () => void; brokerAccountId: string | null }) {
  const token = useAppSelector((state) => state.auth.token);
  const equity = useAppSelector((state) => state.account.summary?.equity ?? 0);
  const [range, setRange] = useState<EquityRange>('week');
  const [rows, setRows] = useState<BrokerAccountEquityRow[]>([]);
  const [status, setStatus] = useState<'loading' | 'succeeded' | 'failed'>('loading');

  useEffect(() => {
    if (!token || !brokerAccountId) {
      setStatus('failed');
      return;
    }
    let active = true;
    setStatus('loading');
    const bounds = resolveRangeDates(range);
    void fetchBrokerAccountEquity(token, brokerAccountId, bounds)
      .then((payload) => {
        if (active) {
          setRows(payload.items);
          setStatus('succeeded');
        }
      })
      .catch(() => {
        if (active) {
          setStatus('failed');
        }
      });
    return () => {
      active = false;
    };
  }, [brokerAccountId, range, token]);

  const points = useMemo(() => buildEquityPoints(rows, equity), [equity, rows]);
  const change = points.length > 1 ? points[points.length - 1].value - points[0].value : 0;
  return (
    <>
      <button type="button" className={styles.sheetBackdrop} aria-label={l('Close equity curve', '关闭权益曲线')} onClick={onClose} />
      <aside className={styles.bottomSheet}>
        <div className={styles.sheetGrabber} />
        <div className={styles.sheetHeader}>
          <div>
            <h2 className={styles.sheetTitle}>{l('Equity curve', '权益曲线')}</h2>
            <div className={styles.equitySheetValue}>{formatMoney(equity)}</div>
          </div>
          <strong className={change >= 0 ? styles.positive : styles.negative}>{formatSignedMoney(change)}</strong>
        </div>
        <div className={styles.rangeSwitch}>
          {([
            ['week', l('1W', '一周')],
            ['month', l('1M', '一月')],
            ['year', l('1Y', '一年')],
            ['ytd', l('YTD', '今年')]
          ] as Array<[EquityRange, string]>).map(([key, label]) => (
            <button key={key} type="button" className={clsx(range === key && styles.rangeSwitchActive)} onClick={() => setRange(key)}>{label}</button>
          ))}
        </div>
        <div className={styles.equityChartShell}>
          {status === 'failed' || !points.length ? <div className={styles.emptyState}>{l('Equity curve is unavailable.', '权益曲线暂不可用。')}</div> : <LineChart points={points} />}
          {status === 'loading' ? <span className={styles.chartLoading}>{l('Loading', '加载中')}…</span> : null}
        </div>
        <div className={styles.chartAxisLabels}>
          <span>{points[0]?.label || resolveRangeDates(range).start}</span>
          <span>{points[points.length - 1]?.label || resolveRangeDates(range).end}</span>
        </div>
      </aside>
    </>
  );
}

function StrategyDetailSheet({
  strategy,
  rootState,
  onClose
}: {
  strategy: StrategyItem;
  rootState: RootState;
  onClose: () => void;
}) {
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token);
  const strategiesState = useAppSelector((state) => state.strategies);
  const isLegacy = !strategy.id.startsWith('spec-');
  const performance = resolveStrategyPerformance(strategy, strategiesState.performance);
  const weeklyPerformance = strategiesState.performance[strategy.id]?.week ?? null;
  const [specPerformance, setSpecPerformance] = useState<SpecPerformanceDetailResponse | null>(null);

  useEffect(() => {
    if (isLegacy && !weeklyPerformance?.calendar) {
      void dispatch(loadStrategyPerformanceCalendar({ strategyId: strategy.id, period: 'week' }));
    }
  }, [dispatch, isLegacy, strategy.id, weeklyPerformance?.calendar]);

  useEffect(() => {
    if (isLegacy || !token || strategy.specDeploymentId == null) {
      return;
    }
    let active = true;
    const range = resolveRangeDates('week');
    const specRange = buildSpecPerformanceRange(range.start, range.end, PNL_TIMEZONE);
    void fetchSpecDeploymentPerformance(token, strategy.specDeploymentId, {
      ...specRange,
      ordersPageSize: 1
    }).then((result) => {
      if (active) {
        setSpecPerformance(result);
      }
    }).catch(() => {
      if (active) {
        setSpecPerformance(null);
      }
    });
    return () => {
      active = false;
    };
  }, [isLegacy, strategy.specDeploymentId, token]);

  const dayValues = useMemo(() => {
    const pnlByDate = new Map<string, number>();
    (weeklyPerformance?.calendar?.months ?? []).flatMap((month) => month.days).forEach((day) => pnlByDate.set(day.date, day.pnl));
    (specPerformance?.byDay ?? []).forEach((day) => pnlByDate.set(day.date, day.netPnl));
    const today = formatMarketDate(new Date());
    return Array.from({ length: 7 }, (_, index) => {
      const date = shiftDateKey(today, index - 6);
      return { date, pnl: pnlByDate.get(date) ?? 0 };
    });
  }, [specPerformance?.byDay, weeklyPerformance?.calendar]);

  const todayPnl = specPerformance?.byDay.find((day) => day.date === formatMarketDate(new Date()))?.netPnl;
  const detailPnl = todayPnl ?? resolveStrategyPnl(strategy, performance);
  const detailWinRate = specPerformance?.winRate ?? resolveStrategyWinRate(strategy, performance);
  const detailDrawdown = specPerformance?.maxDrawdown ?? resolveStrategyDrawdown(strategy, performance);
  const detailTrades = specPerformance?.tradeCount ?? resolveStrategyTrades(strategy, performance);

  return (
    <>
      <button type="button" className={styles.sheetBackdrop} aria-label={l('Close details', '关闭详情')} onClick={onClose} />
      <aside className={styles.bottomSheet}>
        <div className={styles.sheetGrabber} />
        <div className={styles.sheetHeader}>
          <h2 className={styles.sheetTitle}>{strategy.name}</h2>
          <span className={strategy.status === 'error' ? styles.dangerPill : styles.riskPill}>{strategy.status === 'running' ? l('Running', '运行中') : strategy.status}</span>
        </div>
        <div className={styles.sheetGrid}>
          <Field label={l('Symbol', '合约')} value={strategy.symbol} />
          <Field label={l('Today PnL', '今日 PnL')} value={formatSignedMoney(detailPnl)} tone={detailPnl >= 0 ? 'positive' : 'negative'} />
          <Field label={l('Win Rate', '胜率')} value={formatPct(detailWinRate)} />
          <Field label={l('Drawdown', '回撤')} value={formatPct(detailDrawdown)} tone="negative" />
          <Field label={l('Positions / Triggers', '持仓/触发')} value={String(strategy.triggerCount ?? '--')} />
          <Field label={l('Trades', '成交')} value={String(detailTrades)} />
        </div>
        <div className={styles.chartSectionHeader}>
          <strong>{l('Daily PnL', '每日 PnL')}</strong>
          <span>{l('Last 7 days', '最近 7 天')}</span>
        </div>
        <DailyPnlBars days={dayValues} />
        <div className={styles.notesBox}>
          <div className={styles.metricLabel}>{l('Subscription Status', '订阅状态')}</div>
          <strong>market.bar-{strategy.symbol}-5m · staleness {resolveStaleness(rootState, strategy)}</strong>
          <div className={styles.metricLabel} style={{ marginTop: 10 }}>{l('Processing Logs', '处理日志')}</div>
          <div>{resolveRuntimeLog(rootState, strategy)}</div>
        </div>
      </aside>
    </>
  );
}

function StrategyPerformanceSheet({
  rows,
  onClose
}: {
  rows: Array<Pick<StrategyRow, 'strategy' | 'group' | 'pnl' | 'winRate' | 'drawdown' | 'trades'>>;
  onClose: () => void;
}) {
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token);
  const performanceMap = useAppSelector((state) => state.strategies.performance);
  const [range, setRange] = useState<StrategyPerformanceRange>('day');
  const [specPerformanceMap, setSpecPerformanceMap] = useState<Record<number, SpecDeploymentPerformanceSummary>>({});
  const legacyIds = useMemo(
    () => rows.filter((row) => row.group === 'legacy').map((row) => row.strategy.id).join(','),
    [rows]
  );
  const specIds = useMemo(
    () => rows.filter((row) => row.group === 'spec').map((row) => row.strategy.specDeploymentId).filter((id): id is number => id != null).join(','),
    [rows]
  );

  useEffect(() => {
    legacyIds.split(',').filter(Boolean).forEach((strategyId) => {
      void dispatch(loadStrategyPerformanceSummary({ strategyId, period: range }));
    });
  }, [dispatch, legacyIds, range]);

  useEffect(() => {
    if (!token || !specIds) {
      return;
    }
    let active = true;
    const dates = resolveStrategyRangeDates(range);
    const specRange = buildSpecPerformanceRange(dates.start, dates.end, PNL_TIMEZONE);
    void fetchSpecDeploymentPerformanceList(token, specRange).then((result) => {
      if (active) {
        setSpecPerformanceMap(Object.fromEntries(result.items.map((item) => [item.deploymentId, item])));
      }
    }).catch(() => {
      if (active) {
        setSpecPerformanceMap({});
      }
    });
    return () => {
      active = false;
    };
  }, [range, specIds, token]);

  return (
    <>
      <button type="button" className={styles.sheetBackdrop} aria-label={l('Close strategy performance', '关闭策略绩效')} onClick={onClose} />
      <aside className={styles.bottomSheet}>
        <div className={styles.sheetGrabber} />
        <div className={styles.sheetHeader}>
          <h2 className={styles.sheetTitle}>Performance</h2>
          <span className={styles.smallText}>{rows.length} {l('strategies', '个策略')}</span>
        </div>
        <div className={styles.rangeSwitch}>
          {([
            ['day', l('Today', '今天')],
            ['week', l('This week', '本周')],
            ['month', l('This month', '本月')]
          ] as Array<[StrategyPerformanceRange, string]>).map(([key, label]) => (
            <button key={key} type="button" className={clsx(range === key && styles.rangeSwitchActive)} onClick={() => setRange(key)}>{label}</button>
          ))}
        </div>
        <div className={styles.performanceList}>
          {rows.map((row) => {
            const snapshot = performanceMap[row.strategy.id]?.[range] ?? null;
            const specSnapshot = row.strategy.specDeploymentId == null ? null : specPerformanceMap[row.strategy.specDeploymentId] ?? null;
            const pnl = specSnapshot?.netPnl ?? (snapshot ? resolveStrategyPnl(row.strategy, snapshot) : row.pnl);
            const drawdown = specSnapshot?.maxDrawdown ?? (snapshot ? resolveStrategyDrawdown(row.strategy, snapshot) : row.drawdown);
            const winRate = specSnapshot?.winRate ?? (snapshot ? resolveStrategyWinRate(row.strategy, snapshot) : row.winRate);
            const trades = specSnapshot?.tradeCount ?? (snapshot ? resolveStrategyTrades(row.strategy, snapshot) : row.trades);
            return (
              <div key={row.strategy.id} className={styles.performanceRow}>
                <span><strong>{row.strategy.name}</strong><small>{row.group === 'spec' ? 'Spec' : 'Legacy'} · {row.strategy.symbol}</small></span>
                <span className={pnl >= 0 ? styles.positive : styles.negative}><strong>{formatSignedMoney(pnl)}</strong><small>DD {formatPct(drawdown)}</small></span>
                <span><strong>{formatPct(winRate)}</strong><small>{trades} {l('trades', '笔')}</small></span>
              </div>
            );
          })}
          {!rows.length ? <div className={styles.emptyState}>{l('No strategy performance data.', '暂无策略绩效。')}</div> : null}
        </div>
      </aside>
    </>
  );
}

function Field({ label, value, tone }: { label: string; value: string; tone?: 'positive' | 'negative' }) {
  return (
    <div className={styles.sheetField}>
      <div className={styles.metricLabel}>{label}</div>
      <strong className={tone === 'positive' ? styles.positive : tone === 'negative' ? styles.negative : undefined}>{value}</strong>
    </div>
  );
}

const buildOrderTradeMarkers = (orders: OrderItem[], marketDate: string, bars: MarketBar[]): TradeMarker[] =>
  orders
    .map((order): TradeMarker | null => {
      const timestamp = resolveOrderTime(order);
      if (!timestamp) {
        return null;
      }
      const parsed = new Date(timestamp);
      if (!Number.isNaN(parsed.valueOf()) && formatMarketDate(parsed) !== marketDate) {
        return null;
      }
      return {
        id: order.id,
        timestamp,
        side: order.side,
        price: resolveOrderPrice(order),
        label: inferOpenClose(order) || null,
        warning: findExecutionBarAudit(order, bars)?.warning ?? null
      };
    })
    .filter((marker): marker is TradeMarker => marker !== null);

export default MobileMonitorPage;

import {useCopilotAvailability} from '@features/copilot/useCopilotAvailability';
import { POSITION_PRICE_COLORS } from '@utils/positionPriceColors';
import { positionActionKey } from '@features/dashboard/utils/positionActions';
import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import clsx from 'clsx';
import { Link, useNavigate } from 'react-router-dom';
import { useWorkspaceTools } from '@features/workbench/WorkspaceToolsContext';
import MobileOrderDetail from '@features/workbench/MobileOrderDetail';
import WorkspaceIcon from '@features/workbench/WorkspaceIcon';
import MobileWatchQuote from '@features/workbench/MobileWatchQuote';
import { useStore } from 'react-redux';
import type { RootState } from '@store/index';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { refreshAccountPositions, refreshAccountSummary } from '@store/thunks/account';
import {
  cancelOrderById,
  closePosition,
  fetchOrders,
  reversePosition,
  syncOrdersWithBroker,
  submitOrder
} from '@store/thunks/orders';
import { loadServiceStatuses } from '@store/thunks/system';


import { fetchNotifications } from '@store/thunks/notifications';
import {
  resetFilters,
  setOrderPanelFilters,
  setPage,
  setIncludeDeleted,
  setSourceFilter,
  setStatusFilter,
  setSymbolFilter
} from '@store/slices/ordersSlice';
import { addToast } from '@store/slices/toastSlice';
import { listOrders } from '@services/ordersApi';
import { useVisibleRefresh } from '@features/workbench/useVisibleRefresh';
import { useWatchlistRealtime } from '../hooks/useWatchlistRealtime';
import LiveChartPane from '@features/workbench/LiveChartPane';
import useOrdersRealtime from '../hooks/useOrdersRealtime';
import { useAuthenticatedScope } from '../hooks/useAuthenticatedScope';
import { AccountRealtimeClient } from '@services/accountRealtime';
import { ModalDismissContext, useTopModalDismiss } from '@utils/modalDismiss';

import type { PriceOverlay } from '@features/dashboard/components/CandlestickChart';
import {
  mergeExitOverlayItems,
  sameExitOverlayTargets,
  type ExitOverlayTarget
} from './dashboardExitTargets';
import {
  getPnLCalendarOverview,
  PnLCalendarUnavailableError,
  type PnLCalendarOverview
} from '@services/pnlCalendarApi';
import { getTradeLog, listTradeLogs, type TradeLogRecord } from '@services/tradeLogsApi';
import PnlAvailabilityNotice from './pnl-calendar/PnlAvailabilityNotice';
import MobileCalendarTradesDialog from './MobileCalendarTradesDialog';
import { buildMobileMonthCells } from './mobileCalendar';
import { generateTradeLogByAi } from '@services/llmApi';
import { fetchWatchlist } from '@services/watchlistApi';
import { fetchBrokerAccountEquity, type BrokerAccountEquityRow } from '@services/pnlShareApi';
import { formatWithTimezone, normalizeServerTimestampToUtc } from '@utils/timezone';
import type {
  MarketBar,
  OrderItem,
  PositionItem,
  TradeMarker,
  WatchlistGroup
} from '@features/dashboard/types';
import {
  buildZonedDate,
  formatDateKey,
  getZonedDateParts
} from '@utils/dateAggregation';
import { DEFAULT_MARKET_TIMEZONE } from '@utils/timezone';
import styles from './MobileMonitorPage.module.css';
import i18n, { useTranslation } from '@i18n';

const MobileScreenersSection = lazy(() => import('@features/screeners/components/MobileScreenersSection'));
const SpecStrategiesPanel = lazy(() => import('@features/dashboard/components/SpecStrategiesPanel'));
const SpecPerformanceModal = lazy(() => import('@features/dashboard/components/SpecPerformanceModal'));
const ExitEngineCompactPanel = lazy(() => import('@features/dashboard/components/ExitEngineCompactPanel'));
const OrderEntryModal = lazy(() => import('@components/modals/OrderEntryModal'));

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

type ModuleKey = 'account' | 'orders' | 'strategies' | 'charts' | 'more';
type OrderScope = 'active' | 'pnl' | 'all';
type EquityRange = 'week' | 'month' | 'year' | 'ytd';
type Sheet =
  | { type: 'order'; order: OrderItem; index: number; total: number }
  | { type: 'kline'; symbol: string }
  | { type: 'orderFilters' }
  | { type: 'equityCurve' };

const MODULES: Array<{ key: ModuleKey; label: () => string }> = [
  { key: 'account', label: () => l('Overview', '总览') },
  { key: 'orders', label: () => l('Trading', '交易') },
  { key: 'strategies', label: () => l('Strategies', '策略') },
  { key: 'charts', label: () => l('Review', '复盘') },
  { key: 'more', label: () => l('More', '更多') }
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
const MOBILE_ORDERS_PAGE_SIZE = 10;

const formatMoney = (value?: number | null): string => value == null || !Number.isFinite(value) ? '—' : currency.format(value);
const formatNumber = (value?: number | null): string => numberFormatter.format(value ?? 0);
const formatSignedMoney = (value?: number | null): string => {
  if (value == null || !Number.isFinite(value)) return '—';
  const amount = value;
  return `${amount >= 0 ? '+' : ''}${currency.format(amount)}`;
};
const formatPct = (value?: number | null): string => `${formatNumber(value ?? 0)}%`;

const formatTime = (value?: string | null): string => {
  if (!value) {
    return '--';
  }
  const normalized = normalizeServerTimestampToUtc(value);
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

const shiftMonthAnchor = (anchor: string, offset: number): string => {
  const [year, month] = anchor.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1 + offset, 1));
  return shifted.toISOString().slice(0, 7);
};

const buildEquityPoints = (
  rows: BrokerAccountEquityRow[],
  _currentEquity: number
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
  return [];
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
    .map((value) => ({ value, timestamp: new Date(normalizeServerTimestampToUtc(value) ?? value).getTime() }))
    .filter((item) => Number.isFinite(item.timestamp))
    .sort((left, right) => left.timestamp - right.timestamp);
  return timestamps[0]?.value ?? null;
};

const formatHoldingDuration = (position: PositionItem, orders: OrderItem[], now: number): string => {
  const openedAt = resolvePositionOpenedAt(position, orders);
  if (!openedAt) return '--';
  const timestamp = new Date(normalizeServerTimestampToUtc(openedAt) ?? openedAt).getTime();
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
      <path d={area} fill={`url(#${compact ? 'equity-fill-compact' : 'equity-fill'})`} />
      <path d={path} className={styles.equityLine} />
      {coordinates.length ? <circle cx={coordinates[coordinates.length - 1].x} cy={coordinates[coordinates.length - 1].y} r={compact ? 3 : 4} className={styles.equityEndDot} /> : null}
    </svg>
  );
}

function ModuleIcon({module}: {module: ModuleKey}) {
  return <WorkspaceIcon name={{account:'desk', orders:'orders', strategies:'strategies', charts:'reports', more:'more'}[module]} size={21}/>;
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
  order.status === 'filled'
    ? order.executedAt ?? order.createdAt ?? order.updatedAt ?? null
    : order.createdAt ?? order.updatedAt ?? null;

const resolveOrderPrice = (order: OrderItem): number | null =>
  order.fillPrice ?? order.limitPrice ?? order.price ?? order.stopPrice ?? null;

const resolveOrderPnl = (order: OrderItem): number | null =>
  order.realizedPnl ?? order.pnl ?? order.unrealizedPnl ?? null;

const parseTimestampMs = (value?: string | number | null): number | null => {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const parsed = new Date(typeof value === 'string' ? normalizeServerTimestampToUtc(value) ?? value : value).getTime();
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


function MobileMonitorPage() {
  useWorkbenchLocale();
  useTranslation();
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const token = useAppSelector((state) => state.auth.token);
  const { scopeKey, getToken } = useAuthenticatedScope();
  const screenersVisible = useAppSelector(
    (state) => state.license.snapshot?.features?.screeners?.visible === true
  );
  const systemInfoStatus = useAppSelector((state) => state.system.infoStatus);
  const systemInfo = useAppSelector(state => state.system.info);
  const services = useAppSelector(state => state.system.services);
  const servicesStatus = useAppSelector(state => state.system.servicesStatus);
  const connectionStatus = useAppSelector(state => state.realtime.connections.account?.status ?? state.realtime.status);
  const marketSymbols = useAppSelector(state => state.market.symbols);
  const account = useAppSelector((state) => state.account.summary);
  const positions = useAppSelector((state) => state.account.positions);
  const accountStatus = useAppSelector((state) => state.account.status);
  const ordersState = useAppSelector((state) => state.orders);
  const orders = ordersState.items;


  const notificationsState = useAppSelector((state) => state.notifications);
  const selectedSymbol = useAppSelector((state) => state.market.selectedSymbol);
  const kline = useAppSelector((state) => state.market.kline);
  const activeBrokerProfile = useAppSelector((state) =>
    state.brokerRuntime.profiles.find(
      (profile) => profile.profileId === state.brokerRuntime.activeProfileId
    ) ?? null
  );
  const brokerAccountId = activeBrokerProfile?.brokerAccountId ?? null;
  const navigate = useNavigate();
  const { openTool } = useWorkspaceTools();
  const [activeModule, setActiveModule] = useState<ModuleKey>(() => {
    const value = new URLSearchParams(window.location.search).get('module');
    return MODULES.some((item) => item.key === value) ? value as ModuleKey : 'account';
  });
  const [positionIndex, setPositionIndex] = useState(0);
  const [manualRevision, setManualRevision] = useState(0);
  const copilotEnabled=useCopilotAvailability();
  const [moreTab, setMoreTab] = useState<'common' | 'management'>('common');
  const [orderEntryOpen, setOrderEntryOpen] = useState(false);
  const [showAllPositions, setShowAllPositions] = useState(false);
  const [reviewWorkspace, setReviewWorkspace] = useState<'calendar' | 'journals' | 'equity' | 'strategies'>('calendar');
  const [performanceOpen, setPerformanceOpen] = useState(false);
  const [journalId, setJournalId] = useState<number | null>(null);
  const [journal, setJournal] = useState<TradeLogRecord | null>(null);
  const [journalError, setJournalError] = useState<string | null>(null);
  const [strategyWorkspace, setStrategyWorkspace] = useState<'strategies' | 'screeners'>('strategies');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [orderFilterDraft, setOrderFilterDraft] = useState(() => ({
    symbol: ordersState.filters.symbol,
    source: ordersState.filters.source,
    includeDeleted: ordersState.filters.includeDeleted
  }));
  const orderScope: OrderScope = ordersState.filters.scope;
  const orderQueryRef = useRef('');
  const [overview, setOverview] = useState<PnLCalendarOverview>(() => createEmptyOverview());
  const [overviewStatus, setOverviewStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [overviewError, setOverviewError] = useState<Error | null>(null);
  const [loadedCalendarScope, setLoadedCalendarScope] = useState('');
  const [calendarDay, setCalendarDay] = useState<{date:string;scope:string} | null>(null);
  const [selectedCalendarDate, setSelectedCalendarDate] = useState(() => formatMarketDate(new Date()));
  const [calendarAnchor, setCalendarAnchor] = useState(() => resolveCurrentMonthAnchorKey().slice(0, 7));
  const calendarScope = JSON.stringify([scopeKey, calendarAnchor]);
  const calendarAvailable = overviewStatus === 'succeeded' && loadedCalendarScope === calendarScope;
  const [equityRange, setEquityRange] = useState<EquityRange>('week');
  const [equityRows, setEquityRows] = useState<BrokerAccountEquityRow[]>([]);
  const [tradeLogs, setTradeLogs] = useState<TradeLogRecord[]>([]);
  const [tradeLogsStatus, setTradeLogsStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [klineOrdersBySymbol, setKlineOrdersBySymbol] = useState<Record<string, OrderItem[]>>({});
  const [exitOverlayTargets, setExitOverlayTargets] = useState<Record<string, ExitOverlayTarget>>({});
  const [aiStatus, setAiStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [aiResult, setAiResult] = useState<string>('');
  const [watchlistGroups, setWatchlistGroups] = useState<WatchlistGroup[]>([]);
  const [watchlistStatus, setWatchlistStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const clockMs = Date.now();
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const calendarTouchStartRef = useRef<{ x: number; y: number } | null>(null);
  const accountRealtimeRef = useRef<AccountRealtimeClient | null>(null);

  const accountLoaded = activeModule === 'account';
  const ordersLoaded = activeModule === 'orders';
  const chartsLoaded = activeModule === 'charts' && reviewWorkspace === 'calendar';
  const journalsLoaded = activeModule === 'charts' && reviewWorkspace === 'journals';
  const moreLoaded = activeModule === 'more';
  useEffect(() => {
    if (moreLoaded && servicesStatus === 'idle') void dispatch(loadServiceStatuses());
  }, [moreLoaded, servicesStatus, dispatch]);
  const pushedLedgerRevision = useVisibleRefresh(accountLoaded || chartsLoaded || sheet?.type === 'equityCurve', ['orders.fill', 'orders.sync']);
  const ledgerRevision = pushedLedgerRevision + manualRevision;
  const applyWatchlist = useWatchlistRealtime({scopeKey: accountLoaded ? scopeKey : null, getToken, onSnapshot: (groups) => {setWatchlistGroups(groups); setWatchlistStatus('succeeded');}});


  const handleExitItemsChange = useCallback(
    (items: Array<{ symbol: string; sl: number | null; tp: number | null; atr: number | null }>) => {
      setExitOverlayTargets((current) => {
        const next = mergeExitOverlayItems(current, {}, items).targets;
        return sameExitOverlayTargets(current, next) ? current : next;
      });
    },
    []
  );

  const accountBootstrapScope = useRef<string | null>(null);

  useOrdersRealtime({ enabled: Boolean(token) && ordersLoaded && (ordersState.status === 'succeeded' || ordersState.status === 'loading') });

  useEffect(() => {
    const token = getToken();
    if (!token || !accountLoaded || accountBootstrapScope.current === scopeKey) {
      return;
    }
    accountBootstrapScope.current = scopeKey;
    if (!account && accountStatus !== 'loading') {
      void dispatch(refreshAccountSummary());
    }
    if (!positions.length && accountStatus !== 'loading') {
      void dispatch(refreshAccountPositions());
    }
  }, [account, accountLoaded, accountStatus, dispatch, positions.length, scopeKey, getToken]);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      return;
    }
    if (moreLoaded && notificationsState.status === 'idle') {
      void dispatch(fetchNotifications({ limit: 30 }));
    }
  }, [
    dispatch,

    moreLoaded,
    notificationsState.status,
    ordersLoaded,
    ordersState.status,

    scopeKey, getToken
  ]);

  useEffect(() => {
    const token = getToken();
    if (!token || !ordersLoaded) return;
    // The mobile and desktop panels share the same server-side query. Always
    // initialize it, even when navigating from a page with cached order data.
    const query = JSON.stringify([scopeKey, ordersState.page, ordersState.filters]);
    if (orderQueryRef.current === query) return;
    if (!orderQueryRef.current) {
      orderQueryRef.current = JSON.stringify([scopeKey, 1, { ...ordersState.filters, scope: 'active' }]);
      dispatch(setOrderPanelFilters({ scope: 'active', symbol: ordersState.filters.symbol, strategy: ordersState.filters.strategy }));
      void dispatch(fetchOrders({ page: 1, pageSize: MOBILE_ORDERS_PAGE_SIZE }));
      return;
    }
    orderQueryRef.current = query;
    void dispatch(fetchOrders({ page: ordersState.page, pageSize: MOBILE_ORDERS_PAGE_SIZE }));
  }, [dispatch, ordersLoaded, ordersState.filters, ordersState.page, scopeKey, getToken]);

  useEffect(() => {
    const token = getToken();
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
  }, [accountLoaded, dispatch, store, scopeKey, getToken]);

  useEffect(() => {
    const token = getToken();
    if (!token || !accountLoaded || !brokerAccountId) {
      return;
    }
    let cancelled = false;
    const range = resolveRangeDates(equityRange);
    void fetchBrokerAccountEquity(token, brokerAccountId, { start: range.start, end: range.end })
      .then((payload) => {
        if (!cancelled) {
          setEquityRows(payload.items);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [accountLoaded, brokerAccountId, ledgerRevision, scopeKey, getToken, equityRange]);

  useEffect(() => {
    const token = getToken();
    if (!token || !accountLoaded) {
      return;
    }
    let cancelled = false;
    setWatchlistStatus('loading');
    void fetchWatchlist(token)
      .then((groups) => {
        if (!cancelled) {
          applyWatchlist(groups);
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
  }, [accountLoaded, applyWatchlist, scopeKey, getToken]);

  useEffect(() => {
    const token = getToken();
    if (!token || !chartsLoaded) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      setOverviewStatus((status) => status === 'succeeded' ? status : 'loading');
      setOverviewError(null);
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
        setLoadedCalendarScope(calendarScope);
        setOverviewStatus('succeeded');
        setOverviewError(null);
      } catch (error) {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : l('Failed to load PnL Calendar', '加载 PnL Calendar 失败');
          setLoadedCalendarScope(calendarScope);
          setOverviewStatus('failed');
          setOverviewError(error instanceof Error ? error : new Error(message));
          if (!(error instanceof PnLCalendarUnavailableError)) {
            dispatch(addToast({ message, variant: 'error' }));
          }
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [calendarAnchor, calendarScope, chartsLoaded, dispatch, ledgerRevision, scopeKey, getToken]);

  useEffect(() => {
    const token = getToken();
    if (!token || !journalsLoaded) return;
    let cancelled = false;
    setTradeLogsStatus('loading'); setTradeLogs([]); setJournal(null); setJournalError(null);
    const {start: monthAnchor, end: monthEnd} = resolveMonthRange(calendarAnchor);
    void (async () => {
      try {
        const logs = await listTradeLogs(token, { start: monthAnchor, end: monthEnd, view: 'index' });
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
    })();
    return () => {cancelled = true;};
  }, [calendarAnchor, journalsLoaded, dispatch, scopeKey, getToken]);

  const focusedJournal = tradeLogs.find((log) => log.id === journalId) ?? tradeLogs[0];
  useEffect(() => {
    const token = getToken();
    if (!token || !journalsLoaded || focusedJournal?.id == null) return;
    let active = true;
    setJournal(null); setJournalError(null);
    void getTradeLog(token, focusedJournal.id).then((value) => {if(active) setJournal(value);})
      .catch((reason) => {if(active) setJournalError(reason instanceof Error ? reason.message : String(reason));});
    return () => {active = false;};
  }, [journalsLoaded, focusedJournal?.id, scopeKey, getToken]);

  const currentModuleIndex = MODULES.findIndex((module) => module.key === activeModule);
  const todayKey = formatMarketDate(new Date());
  const todayDay = calendarAvailable ? overview.days.find(day => day.date === todayKey) ?? null : null;
  const activeDay = calendarAvailable ? overview.days.find((day) => day.date === selectedCalendarDate) ?? null : null;
  const activeDayTrades = activeDay?.trades ?? [];
  const monthAnchor = calendarAnchor;
  const monthCells = useMemo(() => buildMobileMonthCells(calendarAvailable ? overview.days : [], monthAnchor), [calendarAvailable, monthAnchor, overview.days]);
  const equityPoints = useMemo(
    () => buildEquityPoints(equityRows, account?.equity ?? 0),
    [account?.equity, equityRows]
  );
  const activeOrders = orders.filter((order) => order.status === 'working' || order.status === 'pending');
  const rejectedOrders = orders.filter((order) => order.status === 'rejected' || order.status === 'inactive');
  const onlineServices = services.filter(service => service.status === 'online').length;
  const brokerLabel = activeBrokerProfile?.displayName || systemInfo?.brokerAdapter?.label || l('Account unavailable', '账户暂不可用');
  const currencyLabel = account?.currency || '—';
  const environmentLabel = activeBrokerProfile?.environment === 'LIVE' ? l('Live', '实盘')
    : activeBrokerProfile?.environment === 'PAPER' || activeBrokerProfile?.environment === 'SIMULATED' ? l('Paper', '模拟') : null;
  const displayedOrders = orders;
  const refreshVisible = () => {
    setManualRevision(value => value + 1);
    if (accountLoaded) { void dispatch(refreshAccountSummary()); void dispatch(refreshAccountPositions()); }
    if (ordersLoaded) void dispatch(fetchOrders({page: ordersState.page, pageSize: MOBILE_ORDERS_PAGE_SIZE}));
    if (moreLoaded) void dispatch(loadServiceStatuses());
  };


  const selectedKlineSymbol = sheet?.type === 'kline' ? sheet.symbol : (selectedSymbol ?? positions[0]?.symbol ?? orders[0]?.symbol ?? '');
  const symbolOrders = klineOrdersBySymbol[selectedKlineSymbol] ?? orders.filter((order) => order.symbol === selectedKlineSymbol);
  const activeOrderFilterCount =
    (ordersState.filters.symbol.trim() ? 1 : 0) +
    (ordersState.filters.source.trim() ? 1 : 0) +
    (ordersState.filters.includeDeleted ? 1 : 0);

  useEffect(() => {
    const token = getToken();
    if (sheet?.type !== 'kline' || !token) {
      return;
    }
    let cancelled = false;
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
  }, [dispatch, sheet, scopeKey, getToken]);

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

  const handleClosePosition = (position: PositionItem) => {
    const symbol = position.symbol;
    if (!window.confirm(l(`Submit a close-position instruction for ${symbol}?`, `确认提交 ${symbol} 平仓指令？`))) {
      return;
    }
    void dispatch(closePosition({
      positionKey: positionActionKey(position),
      symbol,
      accountId: position.accountId,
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
      positionKey: positionActionKey(position),
      symbol,
      contractId: position.contractId ?? null,
      localSymbol: position.localSymbol ?? null
    }));
  };

  const handleOpenRisk = (symbol: string) => {
    navigate(`/exit-engine?symbol=${encodeURIComponent(symbol)}`);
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
    setSheet(null);
  };

  const clearOrderFilters = () => {
    orderQueryRef.current = 'reload';
    dispatch(resetFilters());
    dispatch(setOrderPanelFilters({ scope: orderScope, symbol: '', strategy: '' }));
    setOrderFilterDraft({ symbol: '', source: '', includeDeleted: false });
    setSheet(null);
  };

  const setOrderScope = (scope: OrderScope) => {
    if (scope === orderScope) return;
    dispatch(setOrderPanelFilters({ scope, symbol: ordersState.filters.symbol, strategy: ordersState.filters.strategy }));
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

  return (
    <div className={styles.mobilePage}>
      <div className={styles.mobileFrame}>
        <header className={styles.topBar}>
          <button type="button" className={styles.brand} onClick={() => openTool('accounts')}>ATI <small>{wt("交易系统")}</small></button>
          {environmentLabel ? <span className={styles.environmentBadge}>{environmentLabel}</span> : null}
          <div className={styles.topMeta}>
            <button type="button" className={styles.iconButton} aria-label={l('Open equity curve', '打开权益曲线')} onClick={() => setSheet({type:'equityCurve'})}><WorkspaceIcon name="reports"/></button>
            <button type="button" className={styles.iconButton} aria-label={wt("打开通知中心")} onClick={() => openTool('notifications')}><WorkspaceIcon name="notifications"/>{notificationsState.unreadCount ? <sup>{notificationsState.unreadCount}</sup> : null}</button>
            <button type="button" className={styles.iconButton} aria-label={l('Refresh current view', '刷新当前视图')} onClick={refreshVisible}><WorkspaceIcon name="refresh"/></button>
          </div>
        </header>
        <main
          className={styles.pager}

          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          <section className={styles.panel} hidden={activeModule !== 'account'} aria-label={l('Account', '账户')}>
            <div className={styles.accountHeading}>
              <button type="button" onClick={() => openTool('accounts')}><WorkspaceIcon name="account" size={15}/><strong>{brokerLabel} · {currencyLabel}</strong><span>⌄</span></button>
              <span data-connected={connectionStatus === 'connected'}><i/>{connectionStatus === 'connected' ? l('Connected', '已连接') : l('Connecting', '连接中')}</span>
            </div>
            <div className={styles.accountHero}>
              <div className={styles.heroTopRow}>
                <div>
                  <div className={styles.heroLabel}>{l('Account equity', '账户净值')}</div>
                  <div className={styles.heroValue}>{formatMoney(account?.equity)}</div>
                </div>
                <div className={styles.todayMetric}><span>{l('Realized today', '今日已实现')}</span><strong className={clsx(styles.heroDelta, (account?.pnlRealizedToday ?? 0) >= 0 ? styles.positive : styles.negative)}>
                    {account?.pnlRealizedToday != null ? formatSignedMoney(account.pnlRealizedToday) :
                      '—'}
                </strong></div>
              </div>
              <button type="button" className={styles.equityPreview} onClick={() => setSheet({ type: 'equityCurve' })} aria-label={l('View equity history', '查看权益历史')}>
                {equityPoints.length ? <LineChart points={equityPoints} compact /> : <small>{wt("暂无历史权益序列")}</small>}
              </button>
              <div className={styles.equityRangeRow}><span className={styles.smallText}>{l('Equity history', '权益历史')}</span><div className={styles.rangeSwitch} aria-label={wt("概览权益区间")}>{(['week','month','year','ytd'] as const).map((value,index) => <button type="button" key={value} aria-pressed={equityRange === value} className={clsx(equityRange === value && styles.rangeSwitchActive)} onClick={() => setEquityRange(value)}>{l(['1W','1M','1Y','YTD'][index],['1周','1月','1年','今年'][index])}</button>)}</div></div>
              <div className={styles.heroMetrics}>
                <div><span>{l('Available Funds', '可用资金')}</span><strong>{formatMoney(account?.available)}</strong></div>
                <div><span>{l('Unrealized PnL', '浮动盈亏')}</span><strong className={(account?.pnlUnrealized ?? 0) >= 0 ? styles.positive : styles.negative}>{formatSignedMoney(account?.pnlUnrealized)}</strong></div>
                <div><span>{l('Margin used', '保证金')}</span><strong>{formatMoney(account?.marginUsed)}</strong></div>
              </div>
            </div>
            <div className={styles.sectionHeader}>
              <h3>{l('Positions', '持仓')} ({positions.length})</h3>
              <button type="button" className={styles.linkButton} onClick={() => setShowAllPositions((value) => !value)}>{showAllPositions ? wt("聚焦持仓") : wt("全部")} ›</button>
            </div>
            {!showAllPositions && positions.length > 1 ? <div className={styles.positionSwitcher}>
              <button type="button" aria-label={wt("上一持仓")} onClick={() => setPositionIndex((value) => (value - 1 + positions.length) % positions.length)}>‹</button>
              {positions.map((position, index) => <button type="button" key={position.id} aria-pressed={index === positionIndex % positions.length} onClick={() => setPositionIndex(index)}>{position.localSymbol ?? position.symbol}</button>)}
              <button type="button" aria-label={wt("下一持仓")} onClick={() => setPositionIndex((value) => (value + 1) % positions.length)}>›</button>
            </div> : null}
            <div className={styles.positionList}>
              {positions.length ? (showAllPositions ? positions : [positions[positionIndex % positions.length]]).map((position) => {
                const action = ordersState.positionActions[positionActionKey(position)];
                const pending = action?.status === 'loading';
                const exitTarget = resolvePositionExitTarget(position, exitOverlayTargets);
                const allocations = exitTarget?.strategyPositions ?? [];
                const owner = allocations.length === 1 && allocations[0].position_qty === position.quantity
                  ? allocations[0] : null;
                const stop = owner ? owner.stop_loss_price : allocations.length ? null : exitTarget?.sl;
                const target = owner ? owner.take_profit_price : allocations.length ? null : exitTarget?.tp;
                return (
                  <article key={position.id} className={styles.positionRow}>
                    <div className={styles.positionHeadline}>
                      <div><div className={styles.positionSymbolLine}>
                        <button type="button" className={styles.symbolButton} onClick={() => setSheet({type:'kline', symbol:position.symbol})}>{position.localSymbol || position.symbol} <WorkspaceIcon name="reports" size={13}/></button>
                        <span className={position.direction === 'long' ? styles.sidePill : styles.sidePillSell}>{position.direction === 'long' ? l('Long','多') : l('Short','空')} {position.quantity}</span>
                      </div><small className={styles.smallText}>{l('Account position','账户持仓')}</small></div>
                      <div className={styles.positionPnl}><strong className={position.pnl >= 0 ? styles.positive : styles.negative}>{formatSignedMoney(position.pnl)}</strong><small>{formatPct(resolvePositionPnlPct(position))} · {l('Held','持有')} {formatHoldingDuration(position, orders, clockMs)}</small></div>
                    </div>
                    <div className={styles.positionPrices}>
                      <div><span>{l('Average','均价')}</span><strong>{formatNumber(position.avgPrice)}</strong></div>
                      <div><span>{l('Last price','现价')}</span><strong>{position.markPrice == null ? '—' : formatNumber(position.markPrice)}</strong></div>
                      <div><span>{l('Stop SL','止损 SL')}</span><strong>{stop == null ? '—' : formatNumber(stop)}</strong></div>
                      <div><span>{l('Target','策略目标')}</span><strong>{target == null ? '—' : formatNumber(target)}</strong></div>
                    </div>
                    <div className={styles.quickActions}>
                      <button type="button" className={styles.quickAction} disabled={pending} onClick={() => handleClosePosition(position)}>
                        {pending && action.kind === 'close' ? l('Closing…','平仓中…') : l('Close','平仓')}
                      </button>
                      <button type="button" className={styles.quickAction} disabled={pending} onClick={() => handleReversePosition(position)}>
                        {pending && action.kind === 'reverse' ? l('Reversing…','反手中…') : l('Reverse','反手')}
                      </button>
                      <button type="button" className={styles.quickAction} onClick={() => handleOpenRisk(position.symbol)}><WorkspaceIcon name="risk" size={15}/>{l('Risk','风控')}</button>
                    </div>
                  </article>
                );
              }) : <div className={styles.emptyState}>{l('No positions.', '暂无持仓。')}</div>}
            </div>
            <div className={styles.watchlistRow}>
              <div className={styles.watchlistLabel}><h3>{l('Watch list','自选')}</h3><button type="button" className={styles.linkButton} onClick={() => openTool('market')}>{l('All','全部')}</button></div>
              <div className={styles.watchlistStrip} data-mobile-watchlist>
                {watchlistGroups.flatMap(group => group.items).slice(0,7).map(item => accountLoaded ? <MobileWatchQuote key={item.id} symbol={item.symbol} onOpen={() => setSheet({type:'kline', symbol:item.symbol})}/> : null)}
                {!watchlistGroups.some(group => group.items.length) ? <p className={styles.smallText}>{watchlistStatus === 'loading' ? l('Loading watch list…','自选列表加载中…') : l('No watch symbols.','暂无自选。')}</p> : null}
              </div>
            </div>
            {notificationsState.unreadCount > 0 ? <button type="button" className={styles.issueStrip} onClick={() => openTool('notifications')}><WorkspaceIcon name="warning" size={17}/><strong>{notificationsState.unreadCount} {l('unread notifications','条未读通知')}</strong><span>{l('View details and actions','查看详情与操作')}</span><b>›</b></button> : null}
          </section>

          <section className={styles.panel} hidden={activeModule !== 'orders'} aria-label={l('Orders', '订单')}>
            <div className={styles.pageHeader}>
              <div>
                <h1 className={styles.pageTitle}>{l('Orders', '订单')}</h1>
                <div className={styles.pageSub}>{l('Account-wide', '账户范围')} · {ordersState.total} {l('matching orders', '笔匹配')}</div>
              </div>
              <div className={styles.headerActions}>
                <button type="button" className={styles.iconButton} onClick={openFilterSheet} aria-label={l('Filter', '筛选')}>
                  <WorkspaceIcon name="filter"/>{activeOrderFilterCount ? <sup>{activeOrderFilterCount}</sup> : null}
                </button>
                <button type="button" className={styles.iconButton} onClick={handleSyncOrders} disabled={ordersState.syncStatus === 'loading'} aria-label={ordersState.syncStatus === 'loading' ? l('Syncing', '同步中') : l('Sync', '同步')}>
                  <WorkspaceIcon name="refresh"/>
                </button>
                <button type="button" className={styles.iconButton} aria-label={l('New Order', '新建订单')} onClick={() => setOrderEntryOpen(true)}><WorkspaceIcon name="plus"/></button>
              </div>
            </div>
            <div className={styles.tabs}>
              <button type="button" className={clsx(styles.tabButton, orderScope === 'active' && styles.tabButtonActive)} onClick={() => setOrderScope('active')}>{l('Active', '有效')}</button>
              <button type="button" className={clsx(styles.tabButton, orderScope === 'pnl' && styles.tabButtonActive)} onClick={() => setOrderScope('pnl')}>PnL</button>
              <button type="button" className={clsx(styles.tabButton, orderScope === 'all' && styles.tabButtonActive)} onClick={() => setOrderScope('all')}>{l('All', '全部')}</button>
            </div>
            <div className={styles.compactStats}>
              <span>• {l('Working (page)', '本页待成交')} <strong>{activeOrders.length}</strong></span>
              <span>• {l('Rejected (page)', '本页拒单')} <strong>{rejectedOrders.length}</strong></span>
              <span>{ordersState.syncStatus === 'failed' ? l('Sync failed', '同步失败') : ordersState.lastUpdated ? formatTime(ordersState.lastUpdated) : '—'}</span>
            </div>
            <div className={styles.listStack}>
              {ordersState.error ? <div role="alert" className={styles.negative}>{ordersState.error}<button type="button" className={styles.ghostButton} onClick={() => void dispatch(fetchOrders({ page: ordersState.page, pageSize: MOBILE_ORDERS_PAGE_SIZE }))}>{l('Retry', '重试')}</button></div> : null}
              {displayedOrders.length ? <table className={styles.mobileOrderTable}><thead><tr><th>{l('Contract / side','合约 / 方向')}</th><th>{wt("数量 / 价格")}</th><th>{l('Status / PnL','状态 / 盈亏')}</th></tr></thead><tbody>{displayedOrders.map((order) => <tr key={order.id} onClick={() => openOrderSheet(order)}>
                <td><button type="button" className={styles.symbolButton} onClick={event => {event.stopPropagation();openOrderSheet(order);}}>{order.symbol}</button> <b className={order.side === 'buy' ? styles.positive : styles.negative}>{order.side === 'buy' ? l('Buy','买') : l('Sell','卖')}</b><small>{formatTime(resolveOrderTime(order))}</small><span className={styles.orderId}>#{order.id}</span></td>
                <td><strong>{order.filled} / {order.quantity}</strong><small>{resolveOrderPrice(order) == null ? '—' : formatNumber(resolveOrderPrice(order))}</small></td>
                <td><span className={styles.orderStatus} data-status={order.status}>{normalizeStatusLabel(order.status)}</span><small className={(resolveOrderPnl(order) ?? 0) >= 0 ? styles.positive : styles.negative}>{resolveOrderPnl(order) == null ? (order.type === 'market' ? l('Market','市价') : order.type === 'stop' ? l('Stop','止损') : l('Limit','限价')) : formatSignedMoney(resolveOrderPnl(order))}</small><button type="button" className={styles.linkButton} onClick={event => {event.stopPropagation();openOrderSheet(order);}}>{wt("详情")}</button>{order.status === 'working' || order.status === 'pending' ? <button type="button" className={styles.textActionDanger} aria-label={l(`Cancel order #${order.id}`, wt('撤销订单 #{{id}}',{id:order.id}))} disabled={ordersState.cancellingIds.includes(order.id)} onClick={event => {event.stopPropagation();handleCancelOrder(order);}}>{wt("撤单")}</button> : null}</td>
              </tr>)}</tbody></table> : <div className={styles.emptyState}>{ordersState.status === 'loading' ? wt("订单加载中…") : wt("当前范围暂无订单。")}</div>}

            </div>
            <div className={styles.headerActions} aria-label={l('Order pagination', '订单分页')}>
              <button type="button" className={styles.ghostButton} disabled={ordersState.page <= 1 || ordersState.status === 'loading'} onClick={() => dispatch(setPage(ordersState.page - 1))}>{l('Previous', '上一页')}</button>
              <span>{l('Page', '第')} {ordersState.page} / {Math.max(1, Math.ceil(ordersState.total / ordersState.pageSize))}</span>
              <button type="button" className={styles.ghostButton} disabled={!ordersState.hasNext || ordersState.status === 'loading'} onClick={() => dispatch(setPage(ordersState.page + 1))}>{l('Next', '下一页')}</button>
            </div>
            <p className={styles.orderHint}>{l('Active includes working and filled orders. Select an order for fills, fees and execution tracing.', '有效订单包含挂单和已成交。点选订单查看成交、佣金和执行追踪。')}</p>
            <button type="button" className={styles.positionLink} onClick={() => {setActiveModule('account');setShowAllPositions(true);}}><WorkspaceIcon name="orders"/>{l('Positions & protective orders','持仓与保护订单')}</button>
          </section>

          <section className={styles.panel} hidden={activeModule !== 'strategies'} aria-label={wt("策略")}>
            <div className={styles.tabs} role="tablist" aria-label={wt("策略工作区")}>
              <button type="button" role="tab" aria-selected={strategyWorkspace === 'strategies'} className={styles.tabButton} onClick={() => setStrategyWorkspace('strategies')}>{wt("策略")}</button>
              {screenersVisible ? <button type="button" role="tab" aria-selected={strategyWorkspace === 'screeners'} className={styles.tabButton} onClick={() => setStrategyWorkspace('screeners')}>Screener</button> : null}
            </div>
            {activeModule === 'strategies' ? <Suspense fallback={<p role="status">{wt("正在加载当前工作区…")}</p>}>{strategyWorkspace === 'strategies' || !screenersVisible ? <SpecStrategiesPanel focused reloadRequest={manualRevision} onChart={symbol => setSheet({type:'kline',symbol})}/> : <MobileScreenersSection reloadRequest={manualRevision} onOpenSymbol={symbol => setSheet({type:'kline',symbol})}/>}</Suspense> : null}
          </section>

          <section className={styles.panel} hidden={activeModule !== 'charts'} aria-label={l('Charts', '图表')}>
            <div className={styles.tabs} role="tablist" aria-label={wt("复盘工作区")}>
              <button type="button" className={styles.tabButton} role="tab" aria-selected={reviewWorkspace === 'calendar'} onClick={() => setReviewWorkspace('calendar')}>{wt("盈亏日历")}</button>
              <button type="button" className={styles.tabButton} role="tab" aria-selected={reviewWorkspace === 'equity'} onClick={() => setReviewWorkspace('equity')}>{l("Equity","权益")}</button>
              <button type="button" className={styles.tabButton} role="tab" aria-selected={reviewWorkspace === 'strategies'} onClick={() => setReviewWorkspace('strategies')}>{l("Strategies","策略")}</button>
              <button type="button" className={styles.tabButton} role="tab" aria-selected={reviewWorkspace === 'journals'} onClick={() => setReviewWorkspace('journals')}>{l("Journals","日志")}</button>
            </div>
            {activeModule === 'charts' && reviewWorkspace === 'equity' ? <EquityCurveSheet inline onClose={() => setReviewWorkspace('calendar')} brokerAccountId={brokerAccountId}/> : null}
            {activeModule === 'charts' && reviewWorkspace === 'strategies' ? <Suspense fallback={null}><SpecPerformanceModal inline open onClose={() => setReviewWorkspace('calendar')}/></Suspense> : null}
            {reviewWorkspace === 'calendar' ? <>
            {calendarAvailable ? <div className={styles.summaryCard}>
              <div className={styles.calendarSummary}>
                <div><span>{l('Realized this month','本月已实现')}</span><strong className={overview.monthSummary.netPnl >= 0 ? styles.positive : styles.negative}>{formatSignedMoney(overview.monthSummary.netPnl)}</strong></div>
                <div><span>{l('Profitable days','盈利日')}</span><strong>{overview.days.filter(day => day.netPnl > 0).length} / {overview.days.filter(day => day.tradeCount > 0).length}</strong><span>{l('Today’s PnL','今日盈亏')}</span><strong className={(todayDay?.netPnl ?? 0) >= 0 ? styles.positive : styles.negative}>{formatSignedMoney(todayDay?.netPnl)}</strong></div>
              </div>
            </div> : <PnlAvailabilityNotice
              loading={Boolean(token) && (overviewStatus === 'loading' || loadedCalendarScope !== calendarScope)}
              error={loadedCalendarScope === calendarScope ? overviewError : null}
            />}
            <div className={styles.sectionHeader}>
              <button type="button" className={styles.monthNavButton} onClick={() => setCalendarAnchor((current) => shiftMonthAnchor(current, -1))} aria-label={l('Previous month', '上个月')}>‹</button>
              <h3>{new Date(`${monthAnchor}-15T12:00:00Z`).toLocaleDateString(i18n.language, {year:'numeric',month:'long'})}</h3>
              <button type="button" className={styles.monthNavButton} onClick={() => setCalendarAnchor((current) => shiftMonthAnchor(current, 1))} aria-label={l('Next month', '下个月')}>›</button>
            </div>
            <div className={styles.calendarSwipeArea} onTouchStart={handleCalendarTouchStart} onTouchEnd={handleCalendarTouchEnd}>
              <div className={styles.calendarWeekdays} aria-hidden="true">
                {l('Mon Tue Wed Thu Fri', '周一 周二 周三 周四 周五').split(' ').map((day) => <span key={day}>{day}</span>)}
              </div>
              <div className={styles.calendarGrid}>
              {monthCells.map((cell, index) => (
                <button
                  type="button"
                  disabled={!cell.date || !calendarAvailable}
                  aria-label={cell.date || undefined}
                  onClick={() => { if (cell.date && calendarAvailable) setSelectedCalendarDate(cell.date); }}
                  key={`${cell.date || 'empty'}-${index}`}
                  className={clsx(styles.calendarDay, {
                    [styles.calendarDayPositive]: (cell.aggregate?.netPnl ?? 0) > 0,
                    [styles.calendarDayNegative]: (cell.aggregate?.netPnl ?? 0) < 0,
                    [styles.calendarDayActive]: cell.date === selectedCalendarDate
                  })}
                >
              {cell.day || ''}
              {cell.date ? <span className={styles.dayPnl}>{cell.aggregate ? `${cell.aggregate.netPnl >= 0 ? '+' : ''}${compactNumber.format(cell.aggregate.netPnl)}` : '—'}</span> : null}
                </button>
              ))}
              </div>
              <div className={styles.swipeHint}>{l('Swipe to change month', '左右滑动切换月份')}</div>
            </div>
            <div className={styles.selectedDay}><div><span>{selectedCalendarDate}</span><strong className={(activeDay?.netPnl ?? 0) >= 0 ? styles.positive : styles.negative}>{formatSignedMoney(activeDay?.netPnl)}</strong></div><button type="button" className={styles.linkButton} disabled={!calendarAvailable} onClick={() => setCalendarDay({date:selectedCalendarDate,scope:calendarScope})}>{l('Day trades','当日交易')} ›</button></div>
            <div className={styles.reviewActions}><button type="button" className={styles.primaryButton} onClick={() => setReviewWorkspace('journals')}><WorkspaceIcon name="activity"/>{l('AI review','AI 复盘')}</button><button type="button" className={styles.ghostButton} onClick={() => setReviewWorkspace('journals')}>{wt('交易日志')}</button></div>
            {calendarDay && calendarDay.scope === calendarScope && activeModule === 'charts' && calendarAvailable && token ? <MobileCalendarTradesDialog key={`${calendarScope}:${calendarDay.date}`} date={calendarDay.date} day={overview.days.find(day => day.date === calendarDay.date)} token={token} onClose={() => setCalendarDay(null)} /> : null}
            </> : null}
            {reviewWorkspace === 'journals' ? <>
            <div className={styles.sectionHeader}>
              <h3>{l('Trade Logs', '交易日志')}</h3>
              <button type="button" className={styles.primaryButton} onClick={handleGenerateReview} disabled={aiStatus === 'loading' || !activeDay}>
                {aiStatus === 'loading' ? l('Generating', '生成中') : l('Generate AI Review', 'AI 生成复盘')}
              </button>
            </div>
            <div className={styles.listStack}>
              {tradeLogs.length ? <select aria-label={wt("选择交易日志")} value={focusedJournal?.id ?? ''} onChange={(event) => setJournalId(Number(event.target.value))}>{tradeLogs.map((log) => <option key={log.id} value={log.id}>{log.date} · {log.type}</option>)}</select> : null}
              {journalError ? <p role="alert">{journalError}</p> : null}
              {focusedJournal && !journal && !journalError ? <p role="status">{wt("正在读取当前日志…")}</p> : null}
              {journal ? [journal].map((log) => (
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
            </> : null}
          </section>

          <section className={styles.panel} hidden={activeModule !== 'more'} aria-label={l('More', '更多')}>
            <div className={styles.pageHeader}>
              <div><h1 className={styles.pageTitle}>{l('Workspace','工作台')}</h1><p className={styles.pageSub}>{brokerLabel}{environmentLabel ? ` · ${environmentLabel}` : ''}</p></div>
              <button type="button" className={styles.iconButton} aria-label={l('Preferences','偏好设置')} onClick={() => openTool('user')}><WorkspaceIcon name="settings"/></button>
            </div>
            <button type="button" className={styles.serviceSummary} onClick={() => navigate('/settings')}>
              <span data-online={systemInfoStatus === 'succeeded'}>API</span>
              <span data-online={services.some(service => service.name === 'orders' && service.status === 'online')}>{l('Orders','订单')}</span>
              <span data-online={services.some(service => service.name.includes('strategy') && service.status === 'online')}>{l('Strategies','策略')}</span>
              <strong>{services.length ? `${onlineServices}/${services.length} ${l('online','在线')}` : l('Status unavailable','状态暂不可用')} ›</strong>
            </button>
            <div className={styles.tabs} role="tablist" aria-label={l('More tools','更多工具')}>
              <button type="button" role="tab" aria-selected={moreTab === 'common'} className={styles.tabButton} onClick={() => setMoreTab('common')}>{l('Common tools','常用功能')}</button>
              <button type="button" role="tab" aria-selected={moreTab === 'management'} className={styles.tabButton} onClick={() => setMoreTab('management')}>{wt('管理与设置')}</button>
            </div>
            <div className={styles.serviceGrid}>
              {moreTab === 'common' ? <>
                {copilotEnabled&&<button type="button" onClick={()=>navigate('/m/copilot')}><WorkspaceIcon name="ai"/><strong>Copilot</strong><small>{l('Conversation & strategy drafts','对话与策略草稿')}</small></button>}
                <button type="button" onClick={() => openTool('notifications')}><WorkspaceIcon name="notifications"/><strong>{wt('通知中心')}</strong><small>{notificationsState.unreadCount} {l('unread','未读')}</small></button>
                <button type="button" onClick={() => navigate('/risk-rules')}><WorkspaceIcon name="risk"/><strong>{l('Risk rules','风控规则')}</strong><small>{l('Protection & limits','保护与限额')}</small></button>
                <button type="button" onClick={() => navigate('/exit-engine')}><WorkspaceIcon name="activity"/><strong>{wt('退出引擎')}</strong><small>{l('Stop loss / take profit','止损 / 止盈')}</small></button>
                {screenersVisible ? <button type="button" onClick={() => {setStrategyWorkspace('screeners');setActiveModule('strategies');}}><WorkspaceIcon name="filter"/><strong>Screener</strong><small>{l('Market screening','市场筛选')}</small></button> : null}
                <button type="button" onClick={() => navigate('/strategies')}><WorkspaceIcon name="strategies"/><strong>{wt('策略管理')}</strong><small>{l('Import / create','导入 / 创建')}</small></button>
                <button type="button" onClick={() => openTool('logs')}><WorkspaceIcon name="orders"/><strong>{wt('系统日志')}</strong><small>{l('Query / export','查询 / 导出')}</small></button>
              </> : <>
                <button type="button" onClick={() => openTool('accounts')}><WorkspaceIcon name="account"/><strong>{wt('账户管理')}</strong><small>{brokerLabel}</small></button>
                <button type="button" onClick={() => openTool('market')}><WorkspaceIcon name="market"/><strong>{wt('行情与订阅')}</strong><small>{l('Data sources','行情来源')}</small></button>
                <button type="button" onClick={() => openTool('ai')}><WorkspaceIcon name="ai"/><strong>AI / MCP</strong><small>{l('Providers & connections','服务与连接')}</small></button>
                <button type="button" onClick={() => openTool('configuration')}><WorkspaceIcon name="settings"/><strong>{wt('运行配置')}</strong><small>{l('Runtime defaults','运行默认值')}</small></button>
                <button type="button" onClick={() => navigate('/audit')}><WorkspaceIcon name="activity"/><strong>{wt('执行审计')}</strong><small>{l('Orders & execution','订单与执行')}</small></button>
                <button type="button" onClick={() => openTool('user')}><WorkspaceIcon name="help"/><strong>{wt('用户与偏好')}</strong><small>{l('Language & Studio binding','语言与云端绑定')}</small></button>
              </>}
            </div>
            <div className={styles.moreFooter}><span>{systemInfo?.timestamp ? formatTime(systemInfo.timestamp) : '—'}</span><Link to="/settings">{wt('系统信息')}</Link></div>
            <div className={styles.moreLinks}><Link to="/reports">{wt('绩效报表')}</Link><Link to="/docs">{wt('使用帮助')}</Link><Link to="/">{wt('桌面工作台')}</Link><Link to="/screeners">{wt('完整 Screener')}</Link></div>
          </section>
        </main>

        <nav className={styles.bottomNav} aria-label={l('Mobile Navigation', '移动端导航')}>
          {MODULES.map((module) => (
            <button
              key={module.key}
              type="button"
              className={clsx(styles.navButton, { [styles.navButtonActive]: activeModule === module.key })}
              onClick={() => { setActiveModule(module.key); window.history.replaceState(null, '', `/mobile?module=${module.key}`); }}
            >
              <span className={styles.navIcon}><ModuleIcon module={module.key} /></span>
              <span>{module.label()}</span>
            </button>
          ))}
        </nav>

        {orderEntryOpen ? <Suspense fallback={null}><OrderEntryModal open symbols={marketSymbols} defaultSymbol={selectedSymbol || marketSymbols[0]?.symbol} submitting={ordersState.submitStatus === 'loading'} error={ordersState.submitError} onSubmit={payload => {void dispatch(submitOrder(payload)).unwrap().then(() => setOrderEntryOpen(false)).catch(() => undefined);}} onClose={() => setOrderEntryOpen(false)}/></Suspense> : null}
        {sheet ? (
          <SheetView
            sheet={sheet}
            onClose={() => setSheet(null)}
            brokerAccountId={brokerAccountId}
            orders={symbolOrders}
            klineBars={sheet.type === 'kline' ? (kline?.bars ?? []) : []}
            positions={positions}
            exitTargets={exitOverlayTargets}
            orderFilterDraft={orderFilterDraft}
            setOrderFilterDraft={setOrderFilterDraft}
            applyOrderFilters={applyOrderFilters}
            clearOrderFilters={clearOrderFilters}
          />
        ) : null}
        {performanceOpen ? <Suspense fallback={null}><SpecPerformanceModal open onClose={() => setPerformanceOpen(false)} /></Suspense> : null}
        {token && accountLoaded && positions.length > 0 ? (
          <Suspense fallback={null}>
            <ExitEngineCompactPanel
              hidden
              token={token}
              sessionScope={scopeKey}
              tokenProvider={getToken}
              onOpenDetails={() => navigate('/exit-engine')}
              onItemsChange={handleExitItemsChange}
            />
          </Suspense>
        ) : null}
      </div>
    </div>
  );
}

export function MobileMonitorSheet({
  title,
  closeLabel,
  onClose,
  children,
  fullscreen = false
}: {
  fullscreen?: boolean;
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useWorkbenchLocale();
  const dialogRef = useRef<HTMLElement>(null);
  const { handleBackdropClick, layer } = useTopModalDismiss(true, onClose, { dialogRef });
  return (
    <>
      <button type="button" className={styles.sheetBackdrop} aria-label={closeLabel} onClick={handleBackdropClick} />
      <aside ref={dialogRef} className={`${styles.bottomSheet} ${fullscreen ? styles.fullscreenSheet : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <ModalDismissContext.Provider value={layer}><div className={styles.sheetNavigation}><button type="button" onClick={onClose}>{wt("‹ 返回")}</button><strong>{title}</strong></div>{children}</ModalDismissContext.Provider>
      </aside>
    </>
  );
}

function SheetView({
  sheet,
  onClose,
  brokerAccountId,
  orders,
  klineBars,
  positions,
  exitTargets,
  orderFilterDraft,
  setOrderFilterDraft,
  applyOrderFilters,
  clearOrderFilters
}: {
  sheet: Sheet;
  onClose: () => void;
  brokerAccountId: string | null;
  orders: OrderItem[];
  klineBars: MarketBar[];
  positions: PositionItem[];
  exitTargets: Record<string, ExitOverlayTarget>;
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
}) {
  if (sheet.type === 'equityCurve') {
    return <EquityCurveSheet onClose={onClose} brokerAccountId={brokerAccountId} />;
  }

  if (sheet.type === 'order') return <MobileOrderDetail orderId={sheet.order.id} onClose={onClose} />;

  if (sheet.type === 'orderFilters') {
    return (
      <MobileMonitorSheet title={l('Order Filters', '订单筛选')} closeLabel={l('Close filters', '关闭筛选')} onClose={onClose}>
          <div className={styles.sheetHeader}>
            <button type="button" className={styles.ghostButton} onClick={clearOrderFilters}>{l('Reset', '重置')}</button>
          </div>
          <label className={styles.filterLabel}>
            {l('Symbol', '合约')}
            <input value={orderFilterDraft.symbol} onChange={(event) => setOrderFilterDraft((previous) => ({ ...previous, symbol: event.target.value }))} placeholder="MNQ" />
          </label>
          <label className={styles.filterLabel}>
            {l('Source', '来源')}
            <input value={orderFilterDraft.source} onChange={(event) => setOrderFilterDraft((previous) => ({ ...previous, source: event.target.value }))} placeholder="strategy / risk" />
          </label>
          <label className={styles.checkRow}>
            <input type="checkbox" checked={orderFilterDraft.includeDeleted} onChange={(event) => setOrderFilterDraft((previous) => ({ ...previous, includeDeleted: event.target.checked }))} />
            {l('Include deleted orders', '包含已删除订单')}
          </label>
          <div className={styles.sheetActions}>
            <button type="button" className={styles.primaryButton} onClick={applyOrderFilters}>{l('Apply Filters', '应用筛选')}</button>
          </div>
      </MobileMonitorSheet>
    );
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
          ? { id: 'last-price', price: latestPrice, label: `${l('Latest', '最新价')} ${formatNumber(latestPrice)}`, color: POSITION_PRICE_COLORS.latest }
          : null,
        Number.isFinite(position.avgPrice)
          ? { id: 'avg-price', price: position.avgPrice, label: `${l('Cost', '成本价')} ${formatNumber(position.avgPrice)}`, color: POSITION_PRICE_COLORS.cost }
          : null,
        exitTarget?.sl != null && Number.isFinite(exitTarget.sl)
          ? { id: 'stop-loss', price: exitTarget.sl, label: `SL ${formatNumber(exitTarget.sl)}`, color: POSITION_PRICE_COLORS.stopLoss, dashed: true }
          : null,
        exitTarget?.tp != null && Number.isFinite(exitTarget.tp)
          ? { id: 'take-profit', price: exitTarget.tp, label: `TP ${formatNumber(exitTarget.tp)}`, color: POSITION_PRICE_COLORS.takeProfit, dashed: true }
          : null
      ].filter((item): item is PriceOverlay => item !== null)
    : [];
  return (
    <MobileMonitorSheet fullscreen title={`${sheet.symbol} · ${l('Candles', 'K 线')}`} closeLabel={l('Close candles', '关闭 K 线')} onClose={onClose}>
        <div className={styles.sheetGrabber} />
        <div className={styles.sheetHeader}>
          <h2 className={styles.sheetTitle}>{sheet.symbol} · {l('Candles', 'K 线')}</h2>
          <span className={styles.smallText}>{l('Order markers for the day', '当天订单标记')}</span>
        </div>
        <div className={styles.klineShell}><LiveChartPane key={sheet.symbol} initialSymbol={sheet.symbol} overlays={overlays} tradeMarkers={markers} orders={orders} height={400} /></div>
        <div className={styles.smallText} style={{ marginTop: 10 }}>
          {l('Triangle direction and color indicate trade side, vertical position indicates fill price, O means entry, C means close, and a yellow ? means the fill price is outside the corresponding candle high/low.', '三角形方向和颜色表示交易方向，垂直高度对应成交价格，O 表示开仓，C 表示平仓，黄色 ? 表示成交价超出对应 K 线 high/low。')}
        </div>
    </MobileMonitorSheet>
  );
}

function EquityCurveSheet({ onClose, brokerAccountId, inline = false }: { onClose: () => void; brokerAccountId: string | null; inline?: boolean }) {
  const { scopeKey, getToken } = useAuthenticatedScope();
  const equity = useAppSelector((state) => state.account.summary?.equity ?? 0);
  const [range, setRange] = useState<EquityRange>('week');
  const [rows, setRows] = useState<BrokerAccountEquityRow[]>([]);
  const [status, setStatus] = useState<'loading' | 'succeeded' | 'failed'>('loading');

  useEffect(() => {
    const token = getToken();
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
  }, [brokerAccountId, range, scopeKey, getToken]);

  const points = useMemo(() => buildEquityPoints(rows, equity), [equity, rows]);
  const change = points.length > 1 ? points[points.length - 1].value - points[0].value : 0;
  const content = (<>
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
    </>
  );
  return inline ? <div>{content}</div> : <MobileMonitorSheet title={l('Equity curve', '权益曲线')} closeLabel={l('Close equity curve', '关闭权益曲线')} onClose={onClose}>{content}</MobileMonitorSheet>;
}

const buildOrderTradeMarkers = (orders: OrderItem[], marketDate: string, bars: MarketBar[]): TradeMarker[] =>
  orders
    .map((order): TradeMarker | null => {
      const timestamp = normalizeServerTimestampToUtc(resolveOrderTime(order));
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

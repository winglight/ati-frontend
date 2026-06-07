import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { useStore } from 'react-redux';
import type { RootState } from '@store/index';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { initializeDashboard } from '@store/thunks/initializeDashboard';
import { fetchOrders, syncOrdersWithBroker } from '@store/thunks/orders';
import { loadStrategies } from '@store/thunks/strategies';
import { fetchNotifications } from '@store/thunks/notifications';
import { addToast } from '@store/slices/toastSlice';
import useOrdersRealtime from '../hooks/useOrdersRealtime';
import { AccountRealtimeClient } from '@services/accountRealtime';
import NotificationsRealtimeClient from '@services/notificationsRealtime';
import { StrategyRealtimeClient } from '@services/strategyRealtime';
import {
  getPnLCalendarOverview,
  type PnLCalendarDayAggregate,
  type PnLCalendarOverview
} from '@services/pnlCalendarApi';
import { listTradeLogs, type TradeLogRecord } from '@services/tradeLogsApi';
import { generateTradeLogByAi } from '@services/llmApi';
import type { OrderItem, PositionItem, StrategyItem, StrategyPerformanceSnapshot } from '@features/dashboard/types';
import styles from './MobileMonitorPage.module.css';

type ModuleKey = 'account' | 'orders' | 'strategies' | 'charts' | 'more';
type Sheet =
  | { type: 'order'; order: OrderItem; index: number; total: number }
  | { type: 'strategy'; strategy: StrategyItem; index: number; total: number }
  | { type: 'kline'; symbol: string };

const MODULES: Array<{ key: ModuleKey; label: string; icon: string }> = [
  { key: 'account', label: '账户', icon: '◔' },
  { key: 'orders', label: '订单', icon: '▤' },
  { key: 'strategies', label: '策略', icon: '▦' },
  { key: 'charts', label: '图表', icon: '⌁' },
  { key: 'more', label: '更多', icon: '···' }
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

const dateFormatter = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
});

const marketDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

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
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? value : dateFormatter.format(parsed);
};

const formatMarketDate = (date: Date): string => marketDateFormatter.format(date);

const resolveOrderTime = (order: OrderItem): string | null =>
  order.executedAt ?? order.updatedAt ?? order.createdAt ?? null;

const resolveOrderPrice = (order: OrderItem): number | null =>
  order.fillPrice ?? order.limitPrice ?? order.price ?? order.stopPrice ?? null;

const resolveOrderPnl = (order: OrderItem): number | null =>
  order.realizedPnl ?? order.pnl ?? order.unrealizedPnl ?? null;

const resolvePositionPnlPct = (position: PositionItem): number => {
  const basis = Math.abs(position.avgPrice * position.quantity * (position.multiplier ?? 1));
  if (!basis || !Number.isFinite(basis)) {
    return 0;
  }
  return (position.pnl / basis) * 100;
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
    return '暂无数据处理日志';
  }
  return [formatTime(log.timestamp), log.message].filter(Boolean).join(' · ');
};

const inferOpenClose = (order: OrderItem): 'O' | 'C' | '' => {
  const text = [
    order.displayActionLabel,
    order.notes,
    order.orderSource,
    order.executionKind,
    order.raw?.position_effect,
    order.raw?.positionEffect,
    order.raw?.action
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
    working: '挂单',
    filled: '已成交',
    cancelled: '已取消',
    rejected: '拒单',
    pending: '待处理',
    inactive: '失效'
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

function MobileMonitorPage() {
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const token = useAppSelector((state) => state.auth.token);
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
  const riskMetrics = useAppSelector((state) => state.risk.metrics);
  const [activeModule, setActiveModule] = useState<ModuleKey>('account');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [overview, setOverview] = useState<PnLCalendarOverview>(() => createEmptyOverview());
  const [overviewStatus, setOverviewStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [tradeLogs, setTradeLogs] = useState<TradeLogRecord[]>([]);
  const [aiStatus, setAiStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [aiResult, setAiResult] = useState<string>('');
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const accountRealtimeRef = useRef<AccountRealtimeClient | null>(null);
  const notificationsRealtimeRef = useRef<NotificationsRealtimeClient | null>(null);
  const strategyRealtimeRef = useRef<StrategyRealtimeClient | null>(null);

  useOrdersRealtime({ enabled: Boolean(token) && (ordersState.status === 'succeeded' || ordersState.status === 'loading') });

  useEffect(() => {
    if (token && accountStatus === 'idle') {
      void dispatch(initializeDashboard());
    }
  }, [accountStatus, dispatch, token]);

  useEffect(() => {
    if (!token) {
      return;
    }
    if (ordersState.status === 'idle') {
      void dispatch(fetchOrders({ page: 1, pageSize: 40 }));
    }
    if (strategiesState.status === 'idle') {
      void dispatch(loadStrategies({ period: 'day' }));
    }
    if (notificationsState.status === 'idle') {
      void dispatch(fetchNotifications({ limit: 30 }));
    }
  }, [dispatch, notificationsState.status, ordersState.status, strategiesState.status, token]);

  useEffect(() => {
    if (!token || accountStatus !== 'succeeded') {
      return;
    }
    const accountClient = new AccountRealtimeClient({ dispatch, tokenProvider: () => store.getState().auth.token });
    const notificationsClient = new NotificationsRealtimeClient({ dispatch, tokenProvider: () => store.getState().auth.token });
    const strategyClient = new StrategyRealtimeClient({
      dispatch,
      tokenProvider: () => store.getState().auth.token,
      stateProvider: () => store.getState()
    });
    accountRealtimeRef.current = accountClient;
    notificationsRealtimeRef.current = notificationsClient;
    strategyRealtimeRef.current = strategyClient;
    void accountClient.connect();
    void notificationsClient.connect();
    void strategyClient.connect();
    return () => {
      accountRealtimeRef.current = null;
      notificationsRealtimeRef.current = null;
      strategyRealtimeRef.current = null;
      void accountClient.disconnect();
      void notificationsClient.disconnect();
      void strategyClient.disconnect();
    };
  }, [accountStatus, dispatch, store, token]);

  useEffect(() => {
    if (!token) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      setOverviewStatus('loading');
      const today = new Date();
      const monthAnchor = formatMarketDate(today);
      const monthKey = monthAnchor.slice(0, 7);
      try {
        const [calendar, logs] = await Promise.all([
          getPnLCalendarOverview(token, { monthAnchor }),
          listTradeLogs(token, { start: `${monthKey}-01`, end: monthAnchor })
        ]);
        if (cancelled) {
          return;
        }
        setOverview(calendar);
        setTradeLogs(logs);
        setOverviewStatus('succeeded');
      } catch (error) {
        if (!cancelled) {
          setOverviewStatus('failed');
          dispatch(addToast({ message: error instanceof Error ? error.message : '加载 PnL Calendar 失败', variant: 'error' }));
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [dispatch, token]);

  const currentModuleIndex = MODULES.findIndex((module) => module.key === activeModule);
  const todayKey = formatMarketDate(new Date());
  const activeDay = overview.days.find((day) => day.date === todayKey) ?? overview.days[overview.days.length - 1] ?? null;
  const activeDayTrades = activeDay?.trades ?? [];
  const monthAnchor = overview.monthAnchor ?? todayKey.slice(0, 7);
  const monthCells = useMemo(() => buildMonthCells(overview.days, monthAnchor), [monthAnchor, overview.days]);
  const unreadNotifications = notificationsState.items.filter((item) => !item.read);
  const severeNotifications = notificationsState.items.filter((item) => item.severity === 'error');
  const activeOrders = orders.filter((order) => order.status === 'working' || order.status === 'pending');
  const rejectedOrders = orders.filter((order) => order.status === 'rejected' || order.status === 'inactive');
  const filledOrders = orders.filter((order) => order.status === 'filled');
  const displayedOrders = orders.slice(0, 12);
  const activeStrategies = strategies.filter((strategy) => strategy.status === 'running');
  const errorStrategies = strategies.filter((strategy) => strategy.status === 'error');

  const strategyRows = strategies.slice(0, 8).map((strategy) => {
    const performance = resolveStrategyPerformance(strategy, strategiesState.performance);
    return {
      strategy,
      performance,
      pnl: resolveStrategyPnl(strategy, performance),
      winRate: resolveStrategyWinRate(strategy, performance),
      drawdown: resolveStrategyDrawdown(strategy, performance),
      trades: resolveStrategyTrades(strategy, performance),
      staleness: resolveStaleness(store.getState(), strategy),
      log: resolveRuntimeLog(store.getState(), strategy)
    };
  });

  const strategyTotals = strategyRows.reduce(
    (acc, row) => ({
      pnl: acc.pnl + row.pnl,
      trades: acc.trades + row.trades,
      winRate: acc.winRate + row.winRate,
      count: acc.count + 1
    }),
    { pnl: 0, trades: 0, winRate: 0, count: 0 }
  );

  const selectedKlineSymbol = sheet?.type === 'kline' ? sheet.symbol : (selectedSymbol ?? positions[0]?.symbol ?? orders[0]?.symbol ?? '');
  const symbolOrders = orders.filter((order) => order.symbol === selectedKlineSymbol);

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

  const handleSyncOrders = () => {
    void dispatch(syncOrdersWithBroker());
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
      setAiResult(text || 'AI 已生成复盘结果。');
      setAiStatus('succeeded');
      dispatch(addToast({ message: 'AI 复盘已生成', variant: 'success' }));
    } catch (error) {
      setAiStatus('failed');
      dispatch(addToast({ message: error instanceof Error ? error.message : 'AI 复盘生成失败', variant: 'error' }));
    }
  };

  const openOrderSheet = (order: OrderItem) => {
    const index = displayedOrders.findIndex((item) => item.id === order.id);
    setSheet({ type: 'order', order, index: index >= 0 ? index + 1 : 1, total: ordersState.total || displayedOrders.length });
  };

  const openStrategySheet = (strategy: StrategyItem) => {
    const index = strategyRows.findIndex((row) => row.strategy.id === strategy.id);
    setSheet({ type: 'strategy', strategy, index: index >= 0 ? index + 1 : 1, total: strategies.length });
  };

  return (
    <div className={styles.mobilePage}>
      <div className={styles.mobileFrame}>
        <header className={styles.topBar}>
          <div className={styles.brand}>ATI</div>
          <div className={styles.topMeta}>
            {rejectedOrders.length > 0 ? <span className={styles.dangerPill}>异常 {rejectedOrders.length}</span> : null}
            <span className={styles.riskPill}>{riskMetrics?.actions?.block_order ? '需关注' : '低风险'}</span>
          </div>
        </header>
        <main
          className={styles.pager}
          style={{ transform: `translateX(-${currentModuleIndex * 100}%)` }}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          <section className={styles.panel} aria-label="账户">
            <div className={styles.pageHeader}>
              <div>
                <h1 className={styles.pageTitle}>账户</h1>
                <div className={styles.pageSub}>监控净值、持仓与风险状态</div>
              </div>
              <div className={styles.headerActions}>
                <button type="button" className={styles.iconButton} aria-label="通知" onClick={() => setActiveModule('more')}>!</button>
                <button type="button" className={styles.iconButton} aria-label="刷新账户" onClick={() => void dispatch(initializeDashboard())}>↻</button>
              </div>
            </div>
            <div className={styles.accountSwitch}>
              <span>账户 {account?.accountId ? account.accountId.replace(/.(?=.{3})/g, '*') : '--'}</span>
              <span>{formatTime(account?.updatedAt)}</span>
            </div>
            <div className={styles.summaryCard}>
              <div className={styles.metricGrid}>
                <div>
                  <div className={styles.metricLabel}>账户净值</div>
                  <div className={clsx(styles.metricValueLarge, styles.positive)}>{formatMoney(account?.equity)}</div>
                </div>
                <div>
                  <div className={styles.metricLabel}>可用资金</div>
                  <div className={styles.metricValue}>{formatMoney(account?.available)}</div>
                </div>
                <div>
                  <div className={styles.metricLabel}>今日 PnL</div>
                  <div className={clsx(styles.metricValue, (account?.pnlRealizedToday ?? 0) >= 0 ? styles.positive : styles.negative)}>
                    {formatSignedMoney(account?.pnlRealizedToday ?? ((account?.pnlRealized ?? 0) + (account?.pnlUnrealized ?? 0)))}
                  </div>
                </div>
                <div>
                  <div className={styles.metricLabel}>保证金占用</div>
                  <div className={styles.metricValue}>{formatPct(account?.marginRatio)}</div>
                </div>
              </div>
            </div>
            <div className={styles.sectionHeader}>
              <h3>持仓监控</h3>
              <span className={styles.smallText}>{positions.length} 个合约</span>
            </div>
            <div className={styles.listStack}>
              {positions.length ? positions.map((position) => (
                <article key={position.id} className={styles.listCard}>
                  <div>
                    <div className={styles.listTitle}>
                      <button type="button" className={styles.symbolButton} onClick={() => setSheet({ type: 'kline', symbol: position.symbol })}>{position.symbol}</button>
                      <span className={styles.sidePill}>{position.direction === 'long' ? '多' : '空'} {position.quantity}</span>
                    </div>
                    <div className={styles.listSub}>均价 {formatNumber(position.avgPrice)} · 最新 {position.markPrice == null ? '--' : formatNumber(position.markPrice)}</div>
                    <div className={styles.quickActions}>
                      <button type="button" className={styles.quickAction}>平仓</button>
                      <button type="button" className={styles.quickAction}>反手</button>
                      <button type="button" className={styles.quickAction}>Risk</button>
                    </div>
                  </div>
                  <div>
                    <div className={clsx(styles.metricValue, position.pnl >= 0 ? styles.positive : styles.negative)}>{formatSignedMoney(position.pnl)}</div>
                    <div className={styles.smallText}>{formatPct(resolvePositionPnlPct(position))}</div>
                  </div>
                </article>
              )) : <div className={styles.emptyState}>暂无持仓。</div>}
            </div>
          </section>

          <section className={styles.panel} aria-label="订单">
            <div className={styles.pageHeader}>
              <div>
                <h1 className={styles.pageTitle}>订单</h1>
                <div className={styles.pageSub}>异常优先，详情保留 notes 与 trace</div>
              </div>
              <div className={styles.headerActions}>
                <button type="button" className={styles.primaryButton} onClick={handleSyncOrders} disabled={ordersState.syncStatus === 'loading'}>
                  {ordersState.syncStatus === 'loading' ? '同步中' : '同步'}
                </button>
              </div>
            </div>
            <div className={styles.tabs}>
              <button type="button" className={clsx(styles.tabButton, styles.tabButtonActive)}>全部</button>
              <button type="button" className={styles.tabButton}>异常</button>
              <button type="button" className={styles.tabButton}>成交</button>
              <button type="button" className={styles.tabButton}>PnL</button>
              <button type="button" className={styles.tabButton}>{selectedSymbol ?? 'Symbol'}</button>
            </div>
            <div className={clsx(styles.card, styles.compactStats)}>
              <div className={styles.compactStat}><span className={styles.metricLabel}>订单</span><strong>{ordersState.total || orders.length}</strong></div>
              <div className={styles.compactStat}><span className={styles.metricLabel}>拒单</span><strong className={styles.negative}>{rejectedOrders.length}</strong></div>
              <div className={styles.compactStat}><span className={styles.metricLabel}>待成交</span><strong>{activeOrders.length}</strong></div>
              <div className={styles.compactStat}><span className={styles.metricLabel}>同步</span><strong className={styles.positive}>{ordersState.syncStatus === 'failed' ? '异常' : '正常'}</strong></div>
            </div>
            <div className={styles.listStack}>
              {displayedOrders.length ? displayedOrders.map((order) => (
                <button key={order.id} type="button" className={styles.listCard} onClick={() => openOrderSheet(order)}>
                  <div>
                    <div className={styles.listTitle}>
                      <span>{order.symbol}</span>
                      <span className={order.side === 'sell' ? styles.sidePillSell : styles.sidePill}>{order.side === 'sell' ? '卖出' : '买入'}</span>
                      <span>{order.filled} / {order.quantity}</span>
                    </div>
                    <div className={styles.listSub}>@{resolveOrderPrice(order) == null ? '--' : formatNumber(resolveOrderPrice(order))} · {formatTime(resolveOrderTime(order))}</div>
                  </div>
                  <div>
                    <div className={clsx(styles.metricValue, (resolveOrderPnl(order) ?? 0) >= 0 ? styles.positive : styles.negative)}>
                      {resolveOrderPnl(order) == null ? '--' : formatSignedMoney(resolveOrderPnl(order))}
                    </div>
                    <div className={styles.smallText}>{normalizeStatusLabel(order.status)} ›</div>
                  </div>
                </button>
              )) : <div className={styles.emptyState}>暂无订单记录。</div>}
            </div>
          </section>

          <section className={styles.panel} aria-label="策略">
            <div className={styles.pageHeader}>
              <div>
                <h1 className={styles.pageTitle}>策略</h1>
                <div className={styles.pageSub}>运行态、绩效、staleness 与最新处理日志</div>
              </div>
              <div className={styles.headerActions}>
                <button type="button" className={styles.primaryButton}>绩效</button>
                <button type="button" className={styles.iconButton} onClick={() => void dispatch(loadStrategies({ refresh: true, period: 'day' }))}>↻</button>
              </div>
            </div>
            <div className={clsx(styles.card, styles.strategyPerfStrip)}>
              <div className={styles.listTitle}>全策略绩效 <span className={styles.smallText}>点击“绩效”后显示列表</span></div>
              <div className={styles.perfRows}>
                <div className={styles.perfCell}><span className={styles.metricLabel}>今日 PnL</span><strong className={strategyTotals.pnl >= 0 ? styles.positive : styles.negative}>{formatSignedMoney(strategyTotals.pnl)}</strong></div>
                <div className={styles.perfCell}><span className={styles.metricLabel}>平均胜率</span><strong>{formatPct(strategyTotals.count ? strategyTotals.winRate / strategyTotals.count : 0)}</strong></div>
                <div className={styles.perfCell}><span className={styles.metricLabel}>成交</span><strong>{compactNumber.format(strategyTotals.trades)}</strong></div>
              </div>
            </div>
            <div className={styles.listStack}>
              {strategyRows.length ? strategyRows.map((row) => (
                <button key={row.strategy.id} type="button" className={styles.listCard} onClick={() => openStrategySheet(row.strategy)}>
                  <div>
                    <div className={styles.listTitle}>
                      <span>{row.strategy.name}</span>
                      <span className={row.strategy.status === 'error' ? styles.dangerPill : styles.statePill}>{row.strategy.status === 'running' ? '运行中' : row.strategy.status}</span>
                    </div>
                    <div className={styles.listSub}>
                      <button type="button" className={styles.symbolButton} onClick={(event) => { event.stopPropagation(); setSheet({ type: 'kline', symbol: row.strategy.symbol }); }}>{row.strategy.symbol}</button>
                      {' '}· staleness {row.staleness} · {row.strategy.lastSignal ?? '无最新信号'}
                    </div>
                    <div className={styles.listSub}>PnL {formatSignedMoney(row.pnl)} · 成交 {row.trades} · 胜率 {formatPct(row.winRate)}</div>
                  </div>
                  <div>
                    <div className={clsx(styles.metricValue, row.drawdown > 0 ? styles.negative : styles.positive)}>{formatPct(row.drawdown)}</div>
                    <div className={styles.smallText}>回撤</div>
                  </div>
                </button>
              )) : <div className={styles.emptyState}>暂无策略记录。</div>}
            </div>
          </section>

          <section className={styles.panel} aria-label="图表">
            <div className={styles.pageHeader}>
              <div>
                <h1 className={styles.pageTitle}>PnL Calendar</h1>
                <div className={styles.pageSub}>图表标签页 · 纽约交易日</div>
              </div>
              <span className={overview.monthSummary.netPnl >= 0 ? styles.riskPill : styles.dangerPill}>
                {overviewStatus === 'loading' ? '加载中' : overview.monthSummary.netPnl >= 0 ? '本月盈利' : '本月亏损'}
              </span>
            </div>
            <div className={styles.summaryCard}>
              <div className={styles.metricGrid}>
                <div><div className={styles.metricLabel}>本月 PnL</div><div className={clsx(styles.metricValue, overview.monthSummary.netPnl >= 0 ? styles.positive : styles.negative)}>{formatSignedMoney(overview.monthSummary.netPnl)}</div></div>
                <div><div className={styles.metricLabel}>今日 PnL</div><div className={clsx(styles.metricValue, (activeDay?.netPnl ?? 0) >= 0 ? styles.positive : styles.negative)}>{formatSignedMoney(activeDay?.netPnl)}</div></div>
                <div><div className={styles.metricLabel}>胜率</div><div className={styles.metricValue}>{formatPct(overview.monthSummary.winRate)}</div></div>
                <div><div className={styles.metricLabel}>交易日</div><div className={styles.metricValue}>{overview.days.length}</div></div>
              </div>
            </div>
            <div className={styles.sectionHeader}>
              <h3>{monthAnchor}</h3>
              <span className={styles.smallText}>点击 symbol 打开 K 线</span>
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
            <div className={styles.sectionHeader}>
              <h3>交易日志</h3>
              <button type="button" className={styles.primaryButton} onClick={handleGenerateReview} disabled={aiStatus === 'loading' || !activeDay}>
                {aiStatus === 'loading' ? '生成中' : 'AI 生成复盘'}
              </button>
            </div>
            <div className={styles.listStack}>
              {activeDayTrades.length ? activeDayTrades.slice(0, 5).map((trade) => (
                <article key={trade.TransactionID} className={styles.logCard}>
                  <div>
                    <div className={styles.listTitle}>
                      <button type="button" className={styles.symbolButton} onClick={() => setSheet({ type: 'kline', symbol: trade.Symbol })}>{trade.Symbol}</button>
                      <span>{trade.OpenDateTime ? '平仓 C' : '开仓 O'} · {trade['Buy/Sell']}</span>
                    </div>
                    <div className={styles.listSub}>{formatTime(trade.DateTime)} · {trade.StrategyName ?? trade.DisplaySourceLabel ?? '策略未标注'}</div>
                  </div>
                  <div className={trade.FifoPnlRealized >= 0 ? styles.positive : styles.negative}>{formatSignedMoney(trade.FifoPnlRealized)}</div>
                </article>
              )) : <div className={styles.emptyState}>当前交易日暂无交易日志。</div>}
              {tradeLogs[0] ? (
                <article className={styles.notesBox}>
                  <strong>{tradeLogs[0].date} 复盘</strong>
                  <div>{tradeLogs[0].fact_record ?? tradeLogs[0].overall_feeling ?? '已有交易日志记录。'}</div>
                </article>
              ) : null}
              {aiResult ? <div className={styles.aiResult}>{aiResult}</div> : null}
            </div>
          </section>

          <section className={styles.panel} aria-label="更多">
            <div className={styles.pageHeader}>
              <div>
                <h1 className={styles.pageTitle}>更多</h1>
                <div className={styles.pageSub}>系统与通知，不承载 PnL Calendar</div>
              </div>
              <span className={unreadNotifications.length ? styles.dangerPill : styles.statusPill}>未读 {unreadNotifications.length}</span>
            </div>
            <div className={styles.summaryCard}>
              <div className={styles.metricGridThree}>
                <div className={styles.serviceCell}><div className={styles.metricLabel}>API</div><div className={styles.positive}>正常</div></div>
                <div className={styles.serviceCell}><div className={styles.metricLabel}>Orders</div><div className={ordersState.status === 'failed' ? styles.negative : styles.positive}>{ordersState.status === 'failed' ? '异常' : '正常'}</div></div>
                <div className={styles.serviceCell}><div className={styles.metricLabel}>Strategy</div><div className={strategiesState.status === 'failed' ? styles.negative : styles.positive}>{strategiesState.status === 'failed' ? '异常' : '正常'}</div></div>
              </div>
            </div>
            <div className={styles.sectionHeader}>
              <h3>通知</h3>
              <span className={styles.smallText}>严重 {severeNotifications.length}</span>
            </div>
            <div className={styles.listStack}>
              {notificationsState.items.slice(0, 5).map((item) => (
                <article
                  key={item.id}
                  className={clsx(styles.logCard, styles.noticeCard, {
                    [styles.noticeDanger]: item.severity === 'error',
                    [styles.noticeWarn]: item.severity === 'warning'
                  })}
                >
                  <div>
                    <div className={styles.listTitle}>{item.title}</div>
                    <div className={styles.listSub}>{item.message}</div>
                  </div>
                  <div className={styles.smallText}>{formatTime(item.timestamp)}</div>
                </article>
              ))}
              {!notificationsState.items.length ? <div className={styles.emptyState}>暂无通知。</div> : null}
            </div>
            <div className={styles.sectionHeader}>
              <h3>快捷入口</h3>
              <span className={styles.smallText}>监控优先</span>
            </div>
            <div className={styles.serviceGrid}>
              <div className={styles.serviceCell}><div className={styles.metricLabel}>通知</div><strong>Center</strong></div>
              <div className={styles.serviceCell}><div className={styles.metricLabel}>风控</div><strong>Exit</strong></div>
              <div className={styles.serviceCell}><div className={styles.metricLabel}>日志</div><strong>Logs</strong></div>
              <div className={styles.serviceCell}><div className={styles.metricLabel}>系统</div><strong>Health</strong></div>
              <div className={styles.serviceCell}><div className={styles.metricLabel}>设置</div><strong>Settings</strong></div>
              <div className={styles.serviceCell}><div className={styles.metricLabel}>模式</div><strong>桌面版</strong></div>
            </div>
          </section>
        </main>

        <nav className={styles.bottomNav} aria-label="移动端导航">
          {MODULES.map((module) => (
            <button
              key={module.key}
              type="button"
              className={clsx(styles.navButton, { [styles.navButtonActive]: activeModule === module.key })}
              onClick={() => setActiveModule(module.key)}
            >
              <span className={styles.navIcon}>{module.icon}</span>
              <span>{module.label}</span>
            </button>
          ))}
        </nav>

        {sheet ? <SheetView sheet={sheet} onClose={() => setSheet(null)} strategiesState={strategiesState} orders={symbolOrders} rootState={store.getState()} /> : null}
      </div>
    </div>
  );
}

function SheetView({
  sheet,
  onClose,
  strategiesState,
  orders,
  rootState
}: {
  sheet: Sheet;
  onClose: () => void;
  strategiesState: RootState['strategies'];
  orders: OrderItem[];
  rootState: RootState;
}) {
  if (sheet.type === 'order') {
    const order = sheet.order;
    return (
      <>
        <button type="button" className={styles.sheetBackdrop} aria-label="关闭详情" onClick={onClose} />
        <aside className={styles.bottomSheet}>
          <div className={styles.sheetGrabber} />
          <div className={styles.sheetHeader}>
            <h2 className={styles.sheetTitle}>订单详情</h2>
            <span className={styles.smallText}>{sheet.index} / {sheet.total}</span>
          </div>
          <div className={styles.sheetGrid}>
            <Field label="合约" value={order.symbol} />
            <Field label="方向" value={order.side === 'sell' ? '卖出' : '买入'} tone={order.side === 'sell' ? 'negative' : 'positive'} />
            <Field label="状态" value={normalizeStatusLabel(order.status)} tone={order.status === 'rejected' ? 'negative' : 'positive'} />
            <Field label="数量" value={`${order.filled} / ${order.quantity}`} />
            <Field label="成交均价" value={resolveOrderPrice(order) == null ? '--' : formatNumber(resolveOrderPrice(order))} />
            <Field label="PnL" value={resolveOrderPnl(order) == null ? '--' : formatSignedMoney(resolveOrderPnl(order))} tone={(resolveOrderPnl(order) ?? 0) >= 0 ? 'positive' : 'negative'} />
            <Field label="佣金" value={order.commission == null ? '--' : formatMoney(order.commission)} />
            <Field label="订单时间" value={formatTime(resolveOrderTime(order))} />
            <Field label="Trace" value={[order.decisionTraceId, order.simRunId, order.execPlanId].filter(Boolean).join(' · ') || '--'} />
          </div>
          <div className={styles.notesBox}>
            <div className={styles.metricLabel}>策略 / 规则</div>
            <strong>{order.strategyName ?? order.displaySourceLabel ?? order.source ?? '--'}</strong>
            <div className={styles.metricLabel} style={{ marginTop: 10 }}>notes</div>
            <div>{order.notes ?? '--'}</div>
          </div>
        </aside>
      </>
    );
  }

  if (sheet.type === 'strategy') {
    const strategy = sheet.strategy;
    const performance = resolveStrategyPerformance(strategy, strategiesState.performance);
    return (
      <>
        <button type="button" className={styles.sheetBackdrop} aria-label="关闭详情" onClick={onClose} />
        <aside className={styles.bottomSheet}>
          <div className={styles.sheetGrabber} />
          <div className={styles.sheetHeader}>
            <h2 className={styles.sheetTitle}>{strategy.name}</h2>
            <span className={strategy.status === 'error' ? styles.dangerPill : styles.riskPill}>{strategy.status === 'running' ? '运行中' : strategy.status}</span>
          </div>
          <div className={styles.sheetGrid}>
            <Field label="合约" value={strategy.symbol} />
            <Field label="今日 PnL" value={formatSignedMoney(resolveStrategyPnl(strategy, performance))} tone={resolveStrategyPnl(strategy, performance) >= 0 ? 'positive' : 'negative'} />
            <Field label="胜率" value={formatPct(resolveStrategyWinRate(strategy, performance))} />
            <Field label="回撤" value={formatPct(resolveStrategyDrawdown(strategy, performance))} tone="negative" />
            <Field label="持仓/触发" value={String(strategy.triggerCount ?? '--')} />
            <Field label="成交" value={String(resolveStrategyTrades(strategy, performance))} />
          </div>
          <div className={styles.notesBox}>
            <div className={styles.metricLabel}>订阅状态</div>
            <strong>market.bar-{strategy.symbol}-5m · staleness {resolveStaleness(rootState, strategy)}</strong>
            <div className={styles.metricLabel} style={{ marginTop: 10 }}>处理日志</div>
            <div>{resolveRuntimeLog(rootState, strategy)}</div>
          </div>
          <div className={styles.sheetActions}>
            <button type="button" className={styles.dangerButton}>停止</button>
            <button type="button" className={styles.ghostButton}>订单</button>
            <button type="button" className={styles.primaryButton}>详情</button>
          </div>
        </aside>
      </>
    );
  }

  return (
    <>
      <button type="button" className={styles.sheetBackdrop} aria-label="关闭 K 线" onClick={onClose} />
      <aside className={styles.bottomSheet}>
        <div className={styles.sheetGrabber} />
        <div className={styles.sheetHeader}>
          <h2 className={styles.sheetTitle}>{sheet.symbol} · 5m K 线</h2>
          <span className={styles.smallText}>当天订单标记</span>
        </div>
        <KlineChart orders={orders} />
        <div className={styles.smallText} style={{ marginTop: 10 }}>
          三角形方向和颜色表示交易方向，垂直高度对应成交价格，O 表示开仓，C 表示平仓。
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

function KlineChart({ orders }: { orders: OrderItem[] }) {
  const prices = orders.map(resolveOrderPrice).filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const min = prices.length ? Math.min(...prices) : 100;
  const max = prices.length ? Math.max(...prices) : 120;
  const span = Math.max(max - min, 1);
  const candleHeights = [62, 82, 118, 92, 146, 168, 132, 176, 158, 188, 152, 172];

  return (
    <div className={styles.chartBox}>
      <div className={styles.chartTrend} />
      <div className={styles.candleLayer}>
        {candleHeights.map((height, index) => (
          <i key={index} className={clsx(styles.candle, { [styles.candleSell]: index % 4 === 1 })} style={{ height }} />
        ))}
      </div>
      {orders.slice(0, 8).map((order, index) => {
        const price = resolveOrderPrice(order) ?? min + span / 2;
        const x = 14 + ((index + 1) / Math.max(orders.length + 1, 2)) * 72;
        const y = 82 - ((price - min) / span) * 58;
        const marker = inferOpenClose(order);
        return (
          <div
            key={order.id}
            className={clsx(styles.tradeMarker, order.side === 'sell' ? styles.tradeMarkerSell : styles.tradeMarkerBuy)}
            style={{ left: `${Math.max(8, Math.min(92, x))}%`, top: `${Math.max(18, Math.min(82, y))}%` }}
            title={`${order.symbol} ${order.side} ${price}`}
          >
            <span>{marker}</span>
          </div>
        );
      })}
    </div>
  );
}

export default MobileMonitorPage;

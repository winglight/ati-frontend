import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import AccountSummaryCard from '@features/dashboard/components/AccountSummaryCard';
import type {
  AccountAnalyticsPoint,
  AccountAnalyticsRange,
  AccountAnalyticsSeriesMap,
  AccountSummary,
  PositionItem,
  RiskRuleItem,
  StrategyPerformanceSnapshot,
  WatchlistGroup
} from '@features/dashboard/types';
import PositionsPanel from '@features/dashboard/components/PositionsPanel';
import OrdersPanel from '@features/dashboard/components/OrdersPanel';
import RiskRulesPanel from '@features/dashboard/components/RiskRulesPanel';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import type { RiskRuleEditorContext } from '@components/modals/RiskRuleEditorModal';
import { AccountRealtimeClient } from '@services/accountRealtime';
import { MarketRealtimeClient } from '@services/marketRealtime';
import { resolveDurationSeconds } from '@services/marketApi';
import { RiskRealtimeClient } from '@services/riskRealtime';
import { StrategyRealtimeClient } from '@services/strategyRealtime';
import { getOrder, OrdersApiError } from '@services/ordersApi';
import {
  WatchlistApiError,
  addWatchlistItem,
  createWatchlistGroup,
  deleteWatchlistGroup,
  deleteWatchlistItem,
  fetchWatchlist,
  moveWatchlistItem,
  renameWatchlistGroup,
  reorderWatchlistGroups,
  updateWatchlistItem
} from '@services/watchlistApi';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import type { RootState } from '@store/index';
import { initializeDashboard } from '@store/thunks/initializeDashboard';
import { fetchMarketSnapshot } from '@store/thunks/fetchMarketSnapshot';
import { setSelectedSymbol, setSelectedTimeframe, updateDepthSnapshot } from '@store/slices/marketSlice';
import { acknowledgeNotificationById } from '@store/thunks/notifications';
import { markNotificationRead } from '@store/slices/notificationsSlice';
import { refreshAccountSummary, refreshAccountPositions } from '@store/thunks/account';
import {
  cancelOrderById,
  closePosition,
  fetchOrders,
  reversePosition,
  submitOrder,
  syncOrdersWithBroker
} from '@store/thunks/orders';
import { ORDERS_DEFAULT_PAGE_SIZE } from '@utils/constants';
import type { CreateOrderArgs } from '@store/thunks/orders';
import { loadRiskOverview } from '@store/thunks/loadRiskOverview';
import {
  saveRiskRule,
  type SaveRiskRuleArgs
} from '@store/thunks/riskRules';
import {
  loadStrategies,
  loadStrategyTemplates,
  loadStrategyFiles,
  startStrategy,
  stopStrategy,
  deleteStrategy,
  createStrategy,
  updateStrategy,
  type SaveStrategyArgs
} from '@store/thunks/strategies';
import styles from './DashboardPage.module.css';
import { resetOrderCreation } from '@store/slices/ordersSlice';
import { resetRiskRuleSave } from '@store/slices/riskSlice';
import { resetStrategySave, selectStrategy } from '@store/slices/strategiesSlice';
import { setMonitorActive as setMonitorActiveAction } from '@store/slices/monitorSlice';
import type { UpsertRiskRuleInput } from '@services/riskApi';
import { computeRiskTargets } from '../utils/riskDefaults';
import { toUpsertInputFromRule } from '../utils/riskRules';
import useOrdersRealtime from '../hooks/useOrdersRealtime';
import DashboardOverview from '@pages/Dashboard';
import { useTranslation } from 'react-i18next';

const StrategyDetailModal = lazy(() => import('@components/modals/StrategyDetailModal'));
const StrategyEditorModal = lazy(() => import('@components/modals/StrategyEditorModal'));
const OrderDetailModal = lazy(() => import('@components/modals/OrderDetailModal'));
const OrderEntryModal = lazy(() => import('@components/modals/OrderEntryModal'));
const RiskRuleDetailModal = lazy(() => import('@components/modals/RiskRuleDetailModal'));
const RiskRuleEditorModal = lazy(() => import('@components/modals/RiskRuleEditorModal'));
const AccountAnalyticsModal = lazy(() => import('@components/modals/AccountAnalyticsModal'));
const ExitEngineCompactPanel = lazy(() => import('@features/dashboard/components/ExitEngineCompactPanel'));
const MarketMonitorPanel = lazy(() => import('@features/dashboard/components/MarketMonitorPanel'));
const SpecStrategiesPanel = lazy(() => import('@features/dashboard/components/SpecStrategiesPanel'));
const StrategiesPanel = lazy(() => import('@features/dashboard/components/StrategiesPanel'));

const ANALYTICS_RANGE_DAYS: Record<AccountAnalyticsRange, number> = {
  '1m': 30,
  '3m': 90,
  '1y': 365
};

const buildSyntheticAccountAnalytics = (account: AccountSummary | null): AccountAnalyticsPoint[] => {
  const totalDays = ANALYTICS_RANGE_DAYS['1y'];
  const targetEquity = account?.equity ?? 1_000_000;
  const equityFloor = Math.max(targetEquity * 0.72, targetEquity - Math.max(targetEquity * 0.28, 320_000));

  const targetPnl = account ? account.pnlRealized + account.pnlUnrealized : targetEquity * 0.12;
  const pnlMagnitude = Math.max(Math.abs(targetPnl), targetEquity * 0.08);
  const pnlStart = targetPnl - pnlMagnitude * 0.4;

  const startDate = new Date();
  startDate.setUTCHours(0, 0, 0, 0);
  startDate.setUTCDate(startDate.getUTCDate() - (totalDays - 1));

  return Array.from({ length: totalDays }, (_, index) => {
    const progress = totalDays <= 1 ? 1 : index / (totalDays - 1);
    const pointDate = new Date(startDate);
    pointDate.setUTCDate(startDate.getUTCDate() + index);

    const seasonal = Math.sin(progress * Math.PI * 4);
    const wave = Math.sin(index * 0.21);
    const swing = Math.cos(index * 0.13);

    const equityTrend = equityFloor + (targetEquity - equityFloor) * progress;
    const equityNoise = seasonal * targetEquity * 0.035 + wave * targetEquity * 0.02;
    const equity = Math.max(0, equityTrend + equityNoise);

    const pnlTrend = pnlStart + (targetPnl - pnlStart) * progress;
    const pnlNoise = seasonal * pnlMagnitude * 0.18 + swing * pnlMagnitude * 0.12;
    const pnl = pnlTrend + pnlNoise;

    return {
      date: pointDate.toISOString(),
      equity,
      pnl
    };
  });
};

const buildAccountAnalyticsSeries = (account: AccountSummary | null): AccountAnalyticsSeriesMap => {
  const baseSeries = buildSyntheticAccountAnalytics(account);
  const dailySeries = baseSeries.map((point, index) => {
    const previous = index > 0 ? baseSeries[index - 1] : null;
    const dailyPnl = previous ? point.pnl - previous.pnl : point.pnl;
    return { ...point, pnl: dailyPnl };
  });
  const sliceLast = (days: number) => dailySeries.slice(-Math.min(days, dailySeries.length));
  return {
    '1m': sliceLast(ANALYTICS_RANGE_DAYS['1m']),
    '3m': sliceLast(ANALYTICS_RANGE_DAYS['3m']),
    '1y': sliceLast(ANALYTICS_RANGE_DAYS['1y'])
  };
};

function LazyOnVisible({
  children,
  minHeight = 240
}: {
  children: ReactNode;
  minHeight?: number;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (visible) {
      return;
    }
    const node = rootRef.current;
    if (!node) {
      return;
    }
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '160px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);

  return (
    <div ref={rootRef} style={visible ? undefined : { minHeight }}>
      {visible ? children : null}
    </div>
  );
}

function DashboardPage() {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const navigate = useNavigate();

  const accountSummary = useAppSelector((state) => state.account.summary);
  const positions = useAppSelector((state) => state.account.positions);
  const accountStatus = useAppSelector((state) => state.account.status);
  const accountWarning = useAppSelector((state) => state.account.serviceWarning);
  const ordersState = useAppSelector((state) => state.orders);
  const orders = useMemo(() => ordersState.items, [ordersState.items]);
  const riskState = useAppSelector((state) => state.risk);
  const riskRules = riskState.rules;
  const strategies = useAppSelector((state) => state.strategies.items);
  const strategiesStatus = useAppSelector((state) => state.strategies.status);
  const strategyMetricsMap = useAppSelector((state) => state.strategies.metrics);
  const strategyPerformanceMap = useAppSelector((state) => state.strategies.performance);
  const strategyRuntimeMap = useAppSelector((state) => state.strategies.runtime);
  const strategyPerformanceSnapshots = useMemo<Record<string, StrategyPerformanceSnapshot | null>>(() => {
    const result: Record<string, StrategyPerformanceSnapshot | null> = {};
    for (const [strategyId, periods] of Object.entries(strategyPerformanceMap)) {
      if (!periods) {
        result[strategyId] = null;
        continue;
      }
      const preferred =
        periods['day'] ?? Object.values(periods).find((snapshot) => snapshot) ?? null;
      result[strategyId] = preferred ?? null;
    }
    return result;
  }, [strategyPerformanceMap]);
  const strategiesFallbackMode = useAppSelector((state) => state.strategies.fallbackMode);
  const strategyTemplates = useAppSelector((state) => state.strategies.templates);
  const strategyTemplatesStatus = useAppSelector((state) => state.strategies.templatesStatus);
  const strategyFiles = useAppSelector((state) => state.strategies.files);
  const strategyFilesStatus = useAppSelector((state) => state.strategies.filesStatus);
  const strategySaveStatus = useAppSelector((state) => state.strategies.saveStatus);
  const strategySaveError = useAppSelector((state) => state.strategies.saveError ?? null);
  const depth = useAppSelector((state) => state.market.depth);
  const symbols = useAppSelector((state) => state.market.symbols);
  const selectedSymbol = useAppSelector((state) => state.market.selectedSymbol);
  const timeframes = useAppSelector((state) => state.market.timeframes);
  const selectedTimeframe = useAppSelector((state) => state.market.selectedTimeframe);
  const kline = useAppSelector((state) => state.market.kline);
  const availability = useAppSelector((state) => state.market.availability);
  const ticker = useAppSelector((state) => state.market.ticker);
  const marketStatus = useAppSelector((state) => state.market.status);
  const marketError = useAppSelector((state) => state.market.error);
  const marketSubscription = useAppSelector((state) => state.market.subscription);
  const notificationsState = useAppSelector((state) => state.notifications);
  const monitorActive = useAppSelector((state) => state.monitor.active);
  const monitorDuration = useAppSelector((state) => state.monitor.duration);
  const token = useAppSelector((state) => state.auth.token);

  const fallbackTimeframe = useMemo(
    () => selectedTimeframe ?? timeframes[0]?.value ?? '5m',
    [selectedTimeframe, timeframes]
  );
  const fallbackDuration = useMemo(() => monitorDuration ?? '1D', [monitorDuration]);
  const [chartTimeframe, setChartTimeframe] = useState<string>(fallbackTimeframe);
  const [chartDuration, setChartDuration] = useState<string>(fallbackDuration);
  const [watchlistGroups, setWatchlistGroups] = useState<WatchlistGroup[]>([]);
  const [watchlistStatus, setWatchlistStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [watchlistError, setWatchlistError] = useState<string | null>(null);
  const [watchlistSaving, setWatchlistSaving] = useState(false);
  const [watchlistLoaded, setWatchlistLoaded] = useState(false);
  const [exitOverlayTargets, setExitOverlayTargets] = useState<
    Record<string, { sl: number | null; tp: number | null }>
  >({});
  const [exitAtrValues, setExitAtrValues] = useState<Record<string, number | null>>({});

  useEffect(() => {
    const available = new Set(timeframes.map((item) => item.value));
    setChartTimeframe((previous) => {
      if (!previous) {
        return fallbackTimeframe;
      }
      if (available.size > 0 && !available.has(previous)) {
        return fallbackTimeframe;
      }
      return previous;
    });
  }, [fallbackTimeframe, timeframes]);

  useEffect(() => {
    setChartDuration((previous) => {
      if (previous) {
        const resolved = resolveDurationSeconds(previous);
        if (resolved != null) {
          return previous;
        }
      }
      return fallbackDuration;
    });
  }, [fallbackDuration]);

  const chartDurationSeconds = useMemo(() => {
    const resolved = resolveDurationSeconds(chartDuration);
    if (resolved != null) {
      return resolved;
    }
    const fallbackResolved = resolveDurationSeconds(fallbackDuration);
    return fallbackResolved ?? undefined;
  }, [chartDuration, fallbackDuration]);

  const effectiveSymbol = useMemo(() => selectedSymbol ?? symbols[0]?.symbol ?? '', [selectedSymbol, symbols]);
  const symbolInfoMap = useMemo(() => {
    const map = new Map<string, (typeof symbols)[number]>();
    for (const item of symbols) {
      const normalized = item.symbol.trim().toUpperCase();
      if (!normalized) {
        continue;
      }
      map.set(normalized, { ...item, symbol: normalized });
    }
    return map;
  }, [symbols]);
  const orderEntrySymbols = useMemo(() => {
    const seen = new Set<string>();
    const result: typeof symbols = [];
    const addSymbol = (symbol: string) => {
      const normalized = symbol.trim().toUpperCase();
      if (!normalized || seen.has(normalized)) {
        return;
      }
      const info = symbolInfoMap.get(normalized);
      if (info) {
        result.push(info);
      } else {
        result.push({ symbol: normalized, description: '', exchange: '' });
      }
      seen.add(normalized);
    };
    for (const item of symbols) {
      addSymbol(item.symbol);
    }
    for (const item of positions) {
      addSymbol(item.symbol);
    }
    for (const group of watchlistGroups) {
      for (const item of group.items) {
        addSymbol(item.symbol);
      }
    }
    return result;
  }, [symbolInfoMap, symbols, positions, watchlistGroups]);
  const selectedPosition = useMemo(
    () => positions.find((item) => item.symbol === effectiveSymbol) ?? null,
    [positions, effectiveSymbol]
  );
  const resolveExitTarget = useCallback(
    (position: PositionItem | null, symbol: string) => {
      if (position) {
        const contractKey = position.contractId != null ? `CONTRACT:${position.contractId}` : '';
        const localKey = position.localSymbol?.trim().toUpperCase() ?? '';
        const symbolKey = position.symbol.trim().toUpperCase();
        const target =
          (contractKey ? exitOverlayTargets[contractKey] : null) ??
          (localKey ? exitOverlayTargets[localKey] : null) ??
          (symbolKey ? exitOverlayTargets[symbolKey] : null);
        if (target) {
          return target;
        }
      }
      const fallbackKey = symbol.trim().toUpperCase();
      return fallbackKey ? (exitOverlayTargets[fallbackKey] ?? null) : null;
    },
    [exitOverlayTargets]
  );
  const selectedExitTarget = useMemo(
    () => resolveExitTarget(selectedPosition, effectiveSymbol),
    [effectiveSymbol, resolveExitTarget, selectedPosition]
  );
  const inlineRiskRule = useMemo(() => {
    const matched = riskRules.find((rule) => rule.symbol === effectiveSymbol);
    if (matched) {
      return matched;
    }
    return riskRules.find((rule) => !rule.symbol) ?? null;
  }, [riskRules, effectiveSymbol]);

  const accountAnalyticsData = useMemo(
    () => buildAccountAnalyticsSeries(accountSummary),
    [accountSummary]
  );

  const ordersReady = ordersState.status === 'succeeded' || ordersState.status === 'loading';
  useOrdersRealtime({ enabled: ordersReady });

  const chartTimeframeRef = useRef<string | null>(chartTimeframe || null);
  const chartDurationSecondsRef = useRef<number | null>(chartDurationSeconds ?? null);
  const marketRealtimeRef = useRef<MarketRealtimeClient | null>(null);
  const riskRealtimeRef = useRef<RiskRealtimeClient | null>(null);
  const strategyRealtimeRef = useRef<StrategyRealtimeClient | null>(null);

  const [selectedOrder, setSelectedOrder] = useState<typeof orders[number] | null>(null);
  const [orderDetailOpen, setOrderDetailOpen] = useState(false);
  const [orderDetailLoading, setOrderDetailLoading] = useState(false);
  const [orderDetailError, setOrderDetailError] = useState<string | null>(null);
  const orderDetailRequestRef = useRef(0);
  const [selectedRiskRule, setSelectedRiskRule] = useState<typeof riskRules[number] | null>(null);
  const [riskRuleEditorOpen, setRiskRuleEditorOpen] = useState(false);
  const [editingRiskRule, setEditingRiskRule] = useState<typeof riskRules[number] | null>(null);
  const [riskRuleDraft, setRiskRuleDraft] = useState<Partial<UpsertRiskRuleInput> | null>(null);
  const [riskRuleContext, setRiskRuleContext] = useState<RiskRuleEditorContext | null>(null);
  const [strategyModalOpen, setStrategyModalOpen] = useState(false);
  const [strategyEditorOpen, setStrategyEditorOpen] = useState(false);
  const [editingStrategy, setEditingStrategy] = useState<typeof strategies[number] | null>(null);
  const [strategyDetailId, setStrategyDetailId] = useState<string | null>(null);
  const [orderEntryOpen, setOrderEntryOpen] = useState(false);
  const [orderEntrySymbol, setOrderEntrySymbol] = useState<string>('');
  const orderEntrySubmissionRef = useRef(false);
  const [accountAnalyticsOpen, setAccountAnalyticsOpen] = useState(false);
  const [subscriptionNotice, setSubscriptionNotice] = useState<string | null>(null);
  const [exitEngineSyncReady, setExitEngineSyncReady] = useState(false);

  const orderCreationStatus = ordersState.submitStatus;
  const orderCreationError = ordersState.submitError ?? null;
  const positionCloseStatus = ordersState.positionCloseStatus;
  const positionCloseError = ordersState.positionCloseError ?? null;
  const positionReverseStatus = ordersState.positionReverseStatus;
  const positionReverseError = ordersState.positionReverseError ?? null;
  const riskRuleSaveStatus = riskState.saveStatus;
  const riskRuleSaveError = riskState.saveError ?? null;

  useEffect(() => {
    if (!token) {
      setExitEngineSyncReady(false);
      return;
    }
    const handle = window.setTimeout(() => setExitEngineSyncReady(true), 10_000);
    return () => window.clearTimeout(handle);
  }, [token]);

  useEffect(() => {
    chartTimeframeRef.current = chartTimeframe || null;
  }, [chartTimeframe]);

  useEffect(() => {
    chartDurationSecondsRef.current = chartDurationSeconds ?? null;
  }, [chartDurationSeconds]);

  useEffect(() => {
    if (accountStatus === 'idle' && token) {
      void dispatch(initializeDashboard());
    }
  }, [accountStatus, dispatch, token]);

  useEffect(() => {
    if (accountStatus === 'succeeded' && ordersState.status === 'idle' && token) {
      void dispatch(fetchOrders({ page: ordersState.page, pageSize: ordersState.pageSize }));
    }
  }, [accountStatus, dispatch, ordersState.page, ordersState.pageSize, ordersState.status, token]);

  useEffect(() => {
    if (accountStatus !== 'succeeded' || !token) {
      return;
    }
    const realtime = new AccountRealtimeClient({
      dispatch,
      tokenProvider: () => store.getState().auth.token
    });
    void realtime.connect();
    return () => {
      void realtime.disconnect();
    };
  }, [accountStatus, dispatch, store, token]);

  useEffect(() => {
    if (marketStatus !== 'succeeded' || !token || !monitorActive) {
      if (marketRealtimeRef.current) {
        void marketRealtimeRef.current.disconnect();
        marketRealtimeRef.current = null;
      }
      return;
    }
    if (marketRealtimeRef.current) {
      return;
    }
    const client = new MarketRealtimeClient({
      dispatch,
      tokenProvider: () => store.getState().auth.token,
      symbolProvider: () => store.getState().market.selectedSymbol ?? null,
      timeframeProvider: () =>
        chartTimeframeRef.current ?? store.getState().market.selectedTimeframe ?? null,
      durationProvider: () => {
        const duration = chartDurationSecondsRef.current;
        if (duration != null) {
          return duration;
        }
        const state = store.getState();
        const resolved = resolveDurationSeconds(state.monitor.duration ?? null);
        return resolved ?? null;
      },
      symbolMetadataProvider: (symbol) => {
        const state = store.getState();
        const symbolsList = state.market.symbols ?? [];
        const fallbackSymbol = symbol ?? state.market.selectedSymbol ?? null;
        if (!fallbackSymbol) {
          return null;
        }
        const normalized = fallbackSymbol.toUpperCase();
        const direct = symbolsList.find((item) => item.symbol.toUpperCase() === normalized);
        const root = normalized.replace(/\d+.*/, '');
        const fallback = root ? symbolsList.find((item) => item.symbol.toUpperCase() === root) : null;
        if (!direct && !fallback) {
          return null;
        }
        if (direct && fallback && fallback !== direct) {
          return {
            ...fallback,
            ...direct,
            tickSize: direct.tickSize ?? fallback.tickSize ?? null,
            secType: direct.secType ?? fallback.secType ?? null,
            domCapable: false,
            exchange: direct.exchange || fallback.exchange
          };
        }
        const base = direct ?? fallback ?? null;
        return base ? { ...base, domCapable: false } : null;
      }
    });
    marketRealtimeRef.current = client;
    void client.connect();
    return () => {
      if (marketRealtimeRef.current === client) {
        marketRealtimeRef.current = null;
      }
      void client.disconnect();
    };
  }, [dispatch, marketStatus, monitorActive, store, token]);

  useEffect(() => {
    const timeframeForSubscription = chartTimeframe || selectedTimeframe;
    if (!monitorActive || !selectedSymbol || !timeframeForSubscription) {
      return;
    }
    marketRealtimeRef.current?.refreshSubscription();
  }, [chartTimeframe, monitorActive, selectedSymbol, selectedTimeframe]);

  const formatSubscriptionNotice = useCallback((symbolHint?: string | null, timeframeHint?: string | null) => {
    const detail = [symbolHint, timeframeHint]
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
      .join(' · ');
    return detail ? `等待订阅 ${detail}` : '等待订阅实时行情';
  }, []);

  useEffect(() => {
    if (marketSubscription.status === 'pending') {
      const symbolHint =
        marketSubscription.metadata?.symbol ?? selectedSymbol ?? symbols[0]?.symbol ?? null;
      const timeframeHint =
        marketSubscription.metadata?.timeframe ??
        chartTimeframe ??
        selectedTimeframe ??
        timeframes[0]?.value ??
        null;
      setSubscriptionNotice(formatSubscriptionNotice(symbolHint, timeframeHint));
    } else {
      setSubscriptionNotice(null);
    }
  }, [
    formatSubscriptionNotice,
    marketSubscription.metadata?.symbol,
    marketSubscription.metadata?.timeframe,
    marketSubscription.status,
    chartTimeframe,
    selectedSymbol,
    selectedTimeframe,
    symbols,
    timeframes
  ]);

  useEffect(() => {
    if (accountStatus !== 'succeeded' || !token) {
      return;
    }
    const client = new RiskRealtimeClient({
      dispatch,
      tokenProvider: () => store.getState().auth.token
    });
    riskRealtimeRef.current = client;
    void client.connect();
    return () => {
      riskRealtimeRef.current = null;
      void client.disconnect();
    };
  }, [accountStatus, dispatch, store, token]);

  useEffect(() => {
    if (!strategyEditorOpen) {
      return;
    }
    if (strategyTemplatesStatus === 'idle') {
      void dispatch(loadStrategyTemplates());
    }
  }, [dispatch, strategyEditorOpen, strategyTemplatesStatus]);

  useEffect(() => {
    if (!strategyEditorOpen) {
      return;
    }
    if (strategyFilesStatus === 'idle') {
      void dispatch(loadStrategyFiles());
    }
  }, [dispatch, strategyEditorOpen, strategyFilesStatus]);

  useEffect(() => {
    if (!strategyEditorOpen) {
      return;
    }
    if (strategySaveStatus === 'succeeded') {
      setStrategyEditorOpen(false);
      setEditingStrategy(null);
      dispatch(resetStrategySave());
    }
  }, [dispatch, strategyEditorOpen, strategySaveStatus]);

  useEffect(() => {
    if (!token) {
      if (strategyRealtimeRef.current) {
        void strategyRealtimeRef.current.disconnect();
        strategyRealtimeRef.current = null;
      }
      return;
    }

    if (strategyRealtimeRef.current || strategiesStatus === 'loading') {
      return;
    }

    const client = new StrategyRealtimeClient({
      dispatch,
      tokenProvider: () => store.getState().auth.token,
      stateProvider: () => store.getState()
    });
    strategyRealtimeRef.current = client;
    void client.connect();

    return () => {
      void client.disconnect();
      if (strategyRealtimeRef.current === client) {
        strategyRealtimeRef.current = null;
      }
    };
  }, [dispatch, store, strategiesStatus, token]);

  useEffect(() => {
    if (!monitorActive || !selectedSymbol || !chartTimeframe || !token) {
      return;
    }
    void dispatch(
      fetchMarketSnapshot({
        symbol: selectedSymbol,
        timeframe: chartTimeframe,
        durationSeconds: chartDurationSeconds,
        refreshAvailability: true,
        requireRealtime: true
      })
    );
  }, [chartDurationSeconds, chartTimeframe, dispatch, monitorActive, selectedSymbol, token]);

  const refreshWatchlist = useCallback(async () => {
    if (!token) {
      setWatchlistGroups([]);
      setWatchlistStatus('idle');
      setWatchlistError(null);
      setWatchlistLoaded(false);
      return;
    }
    if (watchlistStatus === 'loading' || watchlistLoaded) {
      return;
    }
    setWatchlistStatus('loading');
    try {
      const groups = await fetchWatchlist(token);
      setWatchlistGroups(groups);
      setWatchlistStatus('succeeded');
      setWatchlistError(null);
      setWatchlistLoaded(true);
    } catch (error) {
      const message =
        error instanceof WatchlistApiError
          ? error.message
          : error instanceof Error
            ? error.message
            : t('dashboard.positions.watchlist.load_failed', '加载自选股失败');
      setWatchlistStatus('failed');
      setWatchlistError(message);
    }
  }, [t, token, watchlistLoaded, watchlistStatus]);

  useEffect(() => {
    setWatchlistGroups([]);
    setWatchlistStatus('idle');
    setWatchlistError(null);
    setWatchlistLoaded(false);
  }, [token]);

  const runWatchlistMutation = useCallback(
    async (operation: (accessToken: string) => Promise<WatchlistGroup[]>) => {
      if (!token) {
        return;
      }
      setWatchlistSaving(true);
      try {
        const groups = await operation(token);
        setWatchlistGroups(groups);
        setWatchlistError(null);
        setWatchlistStatus('succeeded');
        setWatchlistLoaded(true);
      } catch (error) {
        const message =
          error instanceof WatchlistApiError
            ? error.message
            : error instanceof Error
              ? error.message
              : t('dashboard.positions.watchlist.action_failed', '自选股操作失败');
        setWatchlistError(message);
      } finally {
        setWatchlistSaving(false);
      }
    },
    [t, token]
  );

  const handleCreateWatchlistGroup = useCallback(
    (name: string) => {
      void runWatchlistMutation((accessToken) => createWatchlistGroup(accessToken, name));
    },
    [runWatchlistMutation]
  );

  const handleRenameWatchlistGroup = useCallback(
    (groupId: string, name: string) => {
      void runWatchlistMutation((accessToken) => renameWatchlistGroup(accessToken, groupId, name));
    },
    [runWatchlistMutation]
  );

  const handleDeleteWatchlistGroup = useCallback(
    (groupId: string) => {
      void runWatchlistMutation((accessToken) => deleteWatchlistGroup(accessToken, groupId));
    },
    [runWatchlistMutation]
  );

  const handleReorderWatchlistGroups = useCallback(
    (groupIds: string[]) => {
      void runWatchlistMutation((accessToken) => reorderWatchlistGroups(accessToken, groupIds));
    },
    [runWatchlistMutation]
  );

  const handleAddWatchlistItem = useCallback(
    (groupId: string, symbol: string) => {
      void runWatchlistMutation((accessToken) => addWatchlistItem(accessToken, groupId, symbol));
    },
    [runWatchlistMutation]
  );

  const handleUpdateWatchlistItem = useCallback(
    (itemId: string, symbol: string) => {
      void runWatchlistMutation((accessToken) => updateWatchlistItem(accessToken, itemId, symbol));
    },
    [runWatchlistMutation]
  );

  const handleDeleteWatchlistItem = useCallback(
    (itemId: string) => {
      void runWatchlistMutation((accessToken) => deleteWatchlistItem(accessToken, itemId));
    },
    [runWatchlistMutation]
  );

  const handleMoveWatchlistItem = useCallback(
    (itemId: string, targetGroupId: string, targetIndex: number) => {
      void runWatchlistMutation((accessToken) =>
        moveWatchlistItem(accessToken, { itemId, targetGroupId, targetIndex })
      );
    },
    [runWatchlistMutation]
  );

  const provideWatchlistToken = useCallback(() => store.getState().auth.token, [store]);

  useEffect(() => {
    if (!orderEntryOpen || !orderEntrySubmissionRef.current) {
      return;
    }
    if (orderCreationStatus === 'succeeded') {
      setOrderEntryOpen(false);
      setOrderEntrySymbol('');
      orderEntrySubmissionRef.current = false;
      dispatch(resetOrderCreation());
    } else if (orderCreationStatus === 'failed') {
      orderEntrySubmissionRef.current = false;
    }
  }, [dispatch, orderEntryOpen, orderCreationStatus]);

  useEffect(() => {
    if (!riskRuleEditorOpen) {
      return;
    }
    if (riskRuleSaveStatus === 'succeeded') {
      setRiskRuleEditorOpen(false);
      setEditingRiskRule(null);
      setRiskRuleDraft(null);
      setRiskRuleContext(null);
      dispatch(resetRiskRuleSave());
    }
  }, [dispatch, riskRuleEditorOpen, riskRuleSaveStatus]);

  const handleSelectSymbol = useCallback(
    (symbol: string) => {
      dispatch(setMonitorActiveAction(true));

      if (marketSubscription.status !== 'ready') {
        marketRealtimeRef.current?.refreshSubscription();
        setSubscriptionNotice(
          formatSubscriptionNotice(symbol, chartTimeframe ?? timeframes[0]?.value ?? null)
        );
      }

      if (symbol === selectedSymbol) {
        if (chartTimeframe) {
          void dispatch(
            fetchMarketSnapshot({
              symbol,
              timeframe: chartTimeframe,
              durationSeconds: chartDurationSeconds,
              refreshAvailability: true,
              requireRealtime: true
            })
          );
        }
      } else {
        dispatch(
          updateDepthSnapshot({
            symbol,
            bids: [],
            asks: [],
            midPrice: null,
            spread: null,
            updatedAt: new Date().toISOString()
          })
        );
        dispatch(setSelectedSymbol(symbol));
      }
    },
    [
      chartDurationSeconds,
      chartTimeframe,
      dispatch,
      formatSubscriptionNotice,
      marketSubscription.status,
      selectedSymbol,
      timeframes
    ]
  );

  const handleTimeframeChange = useCallback(
    (timeframe: string) => {
      dispatch(setMonitorActiveAction(true));
      setChartTimeframe(timeframe);
      dispatch(setSelectedTimeframe(timeframe));

      if (marketSubscription.status !== 'ready') {
        setSubscriptionNotice(
          formatSubscriptionNotice(selectedSymbol ?? symbols[0]?.symbol ?? null, timeframe ?? null)
        );
      }
    },
    [dispatch, formatSubscriptionNotice, marketSubscription.status, selectedSymbol, symbols]
  );

  const handleToggleMonitor = useCallback(() => {
    const next = !monitorActive;
    dispatch(setMonitorActiveAction(next));
    if (next && selectedSymbol && chartTimeframe) {
      void dispatch(
        fetchMarketSnapshot({
          symbol: selectedSymbol,
          timeframe: chartTimeframe,
          durationSeconds: chartDurationSeconds,
          refreshAvailability: true,
          requireRealtime: true
        })
      );
    }
  }, [chartDurationSeconds, chartTimeframe, dispatch, monitorActive, selectedSymbol]);

  const handleDurationChange = useCallback((duration: string) => {
    setChartDuration(duration);
  }, []);

  const handleRefreshMonitor = useCallback(() => {
    if (!selectedSymbol || !chartTimeframe) {
      return;
    }
    void dispatch(
      fetchMarketSnapshot({
        symbol: selectedSymbol,
        timeframe: chartTimeframe,
        durationSeconds: chartDurationSeconds,
        refreshAvailability: true,
        requireRealtime: true
      })
    );
  }, [chartDurationSeconds, chartTimeframe, dispatch, selectedSymbol]);

  const handleRetryRealtimeConnection = useCallback(() => {
    const client = marketRealtimeRef.current;
    if (!client) {
      return;
    }
    void client.connect({ force: true });
  }, []);

  const handleRefreshAccount = useCallback(() => {
    void dispatch(refreshAccountSummary());
  }, [dispatch]);

  const handleRefreshPositions = useCallback(() => {
    void dispatch(refreshAccountPositions());
  }, [dispatch]);

  const handleOpenExitEngineDetails = useCallback(() => {
    window.location.assign('/exit-engine');
  }, []);

  const handleExitItemsChange = useCallback(
    (items: Array<{ symbol: string; sl: number | null; tp: number | null; atr: number | null }>) => {
      const next: Record<string, { sl: number | null; tp: number | null }> = {};
      const nextAtr: Record<string, number | null> = {};
      for (const item of items) {
        const key = item.symbol.trim().toUpperCase();
        if (!key) {
          continue;
        }
        next[key] = { sl: item.sl, tp: item.tp };
        nextAtr[key] = item.atr;
      }
      setExitOverlayTargets((current) => {
        const currentKeys = Object.keys(current);
        const nextKeys = Object.keys(next);
        if (
          currentKeys.length === nextKeys.length &&
          nextKeys.every((key) => current[key]?.sl === next[key]?.sl && current[key]?.tp === next[key]?.tp)
        ) {
          return current;
        }
        return next;
      });
      setExitAtrValues((current) => {
        const currentKeys = Object.keys(current);
        const nextKeys = Object.keys(nextAtr);
        if (
          currentKeys.length === nextKeys.length &&
          nextKeys.every((key) => current[key] === nextAtr[key])
        ) {
          return current;
        }
        return nextAtr;
      });
    },
    []
  );

  const handleRefreshOrders = useCallback(() => {
    void dispatch(fetchOrders({ page: ordersState.page, pageSize: ORDERS_DEFAULT_PAGE_SIZE }));
  }, [dispatch, ordersState.page]);

  const handleSyncOrders = useCallback(() => {
    void dispatch(syncOrdersWithBroker());
  }, [dispatch]);

  const handleOpenOrderEntry = useCallback(() => {
    dispatch(resetOrderCreation());
    setOrderEntrySymbol(selectedSymbol ?? symbols[0]?.symbol ?? '');
    setOrderEntryOpen(true);
  }, [dispatch, selectedSymbol, symbols]);

  const handleCloseOrderEntry = useCallback(() => {
    setOrderEntryOpen(false);
    setOrderEntrySymbol('');
    orderEntrySubmissionRef.current = false;
    dispatch(resetOrderCreation());
  }, [dispatch]);

  const handleSubmitOrder = useCallback(
    (payload: CreateOrderArgs) => {
      orderEntrySubmissionRef.current = true;
      void dispatch(submitOrder(payload));
    },
    [dispatch]
  );

  const handleCancelOrder = useCallback(
    (order: typeof orders[number]) => {
      void dispatch(
        cancelOrderById({
          id: order.id,
          ibOrderId: order.ibOrderId ?? null,
          clientOrderId: order.clientOrderId ?? null
        })
      );
    },
    [dispatch]
  );

  const handleViewOrderDetail = useCallback(
    async (order: typeof orders[number]) => {
      const requestId = orderDetailRequestRef.current + 1;
      orderDetailRequestRef.current = requestId;
      setOrderDetailOpen(true);
      setOrderDetailLoading(true);
      setOrderDetailError(null);
      setSelectedOrder(null);
      if (!token) {
        setOrderDetailLoading(false);
        setOrderDetailError('当前会话未认证，请重新登录后再试。');
        return;
      }
      try {
        const detail = await getOrder(token, order.id);
        if (orderDetailRequestRef.current !== requestId) {
          return;
        }
        setSelectedOrder(detail);
      } catch (error) {
        if (orderDetailRequestRef.current !== requestId) {
          return;
        }
        setOrderDetailError(error instanceof OrdersApiError ? error.message : '加载订单详情失败');
      } finally {
        if (orderDetailRequestRef.current === requestId) {
          setOrderDetailLoading(false);
        }
      }
    },
    [token]
  );

  const handleCloseOrderDetail = useCallback(() => {
    orderDetailRequestRef.current += 1;
    setOrderDetailOpen(false);
    setOrderDetailLoading(false);
    setOrderDetailError(null);
    setSelectedOrder(null);
  }, []);

  const handleRefreshRiskRules = useCallback(() => {
    void dispatch(loadRiskOverview());
  }, [dispatch]);

  const buildRiskContext = useCallback(
    (symbol: string | null | undefined): RiskRuleEditorContext | null => {
      if (!symbol) {
        return null;
      }
      const position = positions.find((item) => item.symbol === symbol);
      if (!position) {
        return null;
      }
      const computed = computeRiskTargets({
        symbol: position.symbol,
        avgPrice: position.avgPrice,
        direction: position.direction
      });
      return {
        symbol: position.symbol,
        basePrice: position.avgPrice,
        quantity: position.quantity,
        direction: position.direction,
        multiplier: position.multiplier ?? null,
        leverage: computed?.leverage ?? null,
        recommended: computed
          ? {
              stopLossPrice: computed.stopLossPrice,
              takeProfitPrice: computed.takeProfitPrice,
              stopLossOffset: computed.stopLossOffset,
              takeProfitOffset: computed.takeProfitOffset,
              stopLossRatio: computed.stopLossRatio,
              takeProfitRatio: computed.takeProfitRatio
            }
          : null
      };
    },
    [positions]
  );

  const handleConfigureRiskRule = useCallback(
    (position: typeof positions[number]) => {
      const latestPosition = positions.find((item) => item.symbol === position.symbol) ?? position;
      dispatch(resetRiskRuleSave());
      const existingRule = riskRules.find((rule) => rule.symbol === latestPosition.symbol) ?? null;
      const computed = computeRiskTargets({
        symbol: latestPosition.symbol,
        avgPrice: latestPosition.avgPrice,
        direction: latestPosition.direction
      });

      setRiskRuleContext({
        symbol: latestPosition.symbol,
        basePrice: latestPosition.avgPrice,
        quantity: latestPosition.quantity,
        direction: latestPosition.direction,
        multiplier: latestPosition.multiplier ?? null,
        leverage: computed?.leverage ?? null,
        recommended: computed
          ? {
              stopLossPrice: computed.stopLossPrice,
              takeProfitPrice: computed.takeProfitPrice,
              stopLossOffset: computed.stopLossOffset,
              takeProfitOffset: computed.takeProfitOffset,
              stopLossRatio: computed.stopLossRatio,
              takeProfitRatio: computed.takeProfitRatio
            }
          : null
      });

      if (existingRule) {
        setEditingRiskRule(existingRule);
        setRiskRuleDraft(null);
      } else {
        setEditingRiskRule(null);
        setRiskRuleDraft(
          computed
            ? {
                symbol: latestPosition.symbol,
                enabled: true,
                type: 'fixed',
                stopLossOffset: computed.stopLossOffset,
                takeProfitOffset: computed.takeProfitOffset
              }
            : { symbol: latestPosition.symbol, enabled: true, type: 'fixed' }
        );
      }
      setRiskRuleEditorOpen(true);
    },
    [dispatch, positions, riskRules]
  );

  const parseExitConfig = useCallback((notes?: string | null): Record<string, unknown> | null => {
    if (!notes) {
      return null;
    }
    const text = notes.trim();
    if (!text.startsWith('exit_config:')) {
      return null;
    }
    const payload = text.slice('exit_config:'.length).trim();
    if (!payload) {
      return null;
    }
    try {
      const parsed = JSON.parse(payload);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }, []);

  const handleEditRiskRule = useCallback(
    (rule: typeof riskRules[number]) => {
      const exitConfig = parseExitConfig(rule.notes);
      if (exitConfig && rule.symbol) {
        navigate(`/exit-engine?symbol=${encodeURIComponent(rule.symbol)}`);
        return;
      }
      dispatch(resetRiskRuleSave());
      setEditingRiskRule(rule);
      setRiskRuleDraft(null);
      setRiskRuleContext(buildRiskContext(rule.symbol ?? null));
      setRiskRuleEditorOpen(true);
    },
    [buildRiskContext, dispatch, navigate, parseExitConfig]
  );

  const handleCloseRiskRuleEditor = useCallback(() => {
    setRiskRuleEditorOpen(false);
    setEditingRiskRule(null);
    setRiskRuleDraft(null);
    setRiskRuleContext(null);
    dispatch(resetRiskRuleSave());
  }, [dispatch]);

  const handleToggleRiskRule = useCallback(
    (rule: typeof riskRules[number]) => {
      dispatch(resetRiskRuleSave());
      const payload = toUpsertInputFromRule(rule, { enabled: !rule.enabled });
      void dispatch(saveRiskRule(payload));
    },
    [dispatch]
  );

  const handleSubmitRiskRule = useCallback(
    (payload: SaveRiskRuleArgs) => {
      void dispatch(saveRiskRule(payload));
    },
    [dispatch]
  );

  const handleToggleInlineRiskRule = useCallback(
    (rule: RiskRuleItem, enabled: boolean) => {
      const payload: SaveRiskRuleArgs =
        rule.type === 'fixed'
          ? {
              ruleId: rule.id,
              symbol: rule.symbol ?? effectiveSymbol,
              enabled,
              type: 'fixed',
              stopLossOffset: rule.stopLossOffset ?? null,
              takeProfitOffset: rule.takeProfitOffset ?? null,
              trailingDistance: rule.trailingDistance ?? null,
              trailingPercent: rule.trailingPercent ?? null,
              maxTimeSpan: rule.maxTimeSpan ?? null,
              positionLimit: rule.positionLimit ?? null,
              lossLimit: rule.lossLimit ?? null,
              notes: rule.notes ?? null,
              atrConfig: rule.atrConfig ?? null
            }
          : {
              ruleId: rule.id,
              symbol: rule.symbol ?? effectiveSymbol,
              enabled,
              type: 'trailing',
              trailingDistance: rule.trailingDistance ?? null,
              trailingPercent: rule.trailingPercent ?? null,
              maxTimeSpan: rule.maxTimeSpan ?? null,
              positionLimit: rule.positionLimit ?? null,
              lossLimit: rule.lossLimit ?? null,
              notes: rule.notes ?? null,
              atrConfig: rule.atrConfig ?? null
            };
      void dispatch(saveRiskRule(payload));
    },
    [dispatch, effectiveSymbol]
  );

  const handleQuickClosePosition = useCallback(
    (symbol: string, target: PositionItem) => {
      if (!symbol) {
        return;
      }
      void dispatch(closePosition({
        symbol,
        contractId: target.contractId ?? null,
        localSymbol: target.localSymbol ?? null
      }));
    },
    [dispatch]
  );

  const handleQuickReversePosition = useCallback(
    (symbol: string, target: PositionItem) => {
      if (!symbol) {
        return;
      }
      void dispatch(reversePosition({
        symbol,
        contractId: target.contractId ?? null,
        localSymbol: target.localSymbol ?? null
      }));
    },
    [dispatch]
  );

  const handleInspectStrategy = useCallback(
    (strategy: typeof strategies[number]) => {
      setStrategyDetailId(strategy.id);
      setStrategyModalOpen(true);
      dispatch(selectStrategy(strategy.id));
    },
    [dispatch]
  );

  const handleToggleStrategy = useCallback(
    (strategy: typeof strategies[number]) => {
      if (strategy.status === 'running') {
        void dispatch(stopStrategy({ strategyId: strategy.id }));
      } else {
        void dispatch(startStrategy({ strategyId: strategy.id }));
      }
    },
    [dispatch]
  );

  const handleRefreshStrategies = useCallback(() => {
    void dispatch(loadStrategies({ refresh: true }));
  }, [dispatch]);

  const handleDeleteStrategy = useCallback(
    (strategyId: string) => {
      void dispatch(deleteStrategy({ strategyId }));
      setStrategyModalOpen(false);
      setStrategyDetailId(null);
    },
    [dispatch]
  );

  const handleCreateStrategy = useCallback(() => {
    dispatch(resetStrategySave());
    setEditingStrategy(null);
    setStrategyEditorOpen(true);
    if (strategyTemplatesStatus === 'idle') {
      void dispatch(loadStrategyTemplates());
    }
  }, [dispatch, strategyTemplatesStatus]);

  const handleEditStrategy = useCallback(
    (strategy: typeof strategies[number]) => {
      dispatch(resetStrategySave());
      setEditingStrategy(strategy);
      setStrategyEditorOpen(true);
      if (strategyTemplatesStatus === 'idle') {
        void dispatch(loadStrategyTemplates());
      }
    },
    [dispatch, strategyTemplatesStatus]
  );

  const handleCloseStrategyEditor = useCallback(() => {
    setStrategyEditorOpen(false);
    setEditingStrategy(null);
    dispatch(resetStrategySave());
  }, [dispatch]);

  const handleSubmitStrategy = useCallback(
    (payload: SaveStrategyArgs) => {
      if (payload.id) {
        void dispatch(updateStrategy(payload));
      } else {
        void dispatch(createStrategy(payload));
      }
    },
    [dispatch]
  );

  const handleRefreshStrategyTemplates = useCallback(() => {
    void dispatch(loadStrategyTemplates());
  }, [dispatch]);

  const handleRefreshStrategyFiles = useCallback(() => {
    void dispatch(loadStrategyFiles());
  }, [dispatch]);

  

  const handleOpenAccountAnalytics = useCallback(() => {
    setAccountAnalyticsOpen(true);
  }, []);

  const handleCloseAccountAnalytics = useCallback(() => {
    setAccountAnalyticsOpen(false);
  }, []);

  const selectedStrategy = useMemo(
    () => strategies.find((strategy) => strategy.id === strategyDetailId) ?? null,
    [strategies, strategyDetailId]
  );

  const strategyMetrics = useMemo(() => {
    if (!strategyDetailId) {
      return selectedStrategy?.metricsSnapshot ?? null;
    }
    return strategyMetricsMap[strategyDetailId] ?? selectedStrategy?.metricsSnapshot ?? null;
  }, [strategyDetailId, strategyMetricsMap, selectedStrategy]);

  const strategyPerformance = useMemo(() => {
    if (!strategyDetailId) {
      return selectedStrategy?.performanceSnapshot ?? null;
    }
    const periods = strategyPerformanceMap[strategyDetailId] ?? null;
    if (!periods) {
      return selectedStrategy?.performanceSnapshot ?? null;
    }
    return (
      periods['day'] ??
      Object.values(periods).find((snapshot) => snapshot) ??
      selectedStrategy?.performanceSnapshot ??
      null
    );
  }, [strategyDetailId, strategyPerformanceMap, selectedStrategy]);

  const accountReady = Boolean(accountSummary);
  const marketReady = Boolean(depth);
  const accountLoading = (accountStatus === 'idle' || accountStatus === 'loading') && !accountReady;
  const marketLoading = (marketStatus === 'idle' || marketStatus === 'loading') && !marketReady;

  if (accountLoading || marketLoading) {
    return <LoadingIndicator message={t('dashboard.loading')} />;
  }

  if (accountStatus === 'failed' || marketStatus === 'failed') {
    return <RouteError status={500} message={marketError ?? t('dashboard.error_load_failed')} />;
  }

  if (!accountReady || !marketReady) {
    return <RouteError status={500} message={t('dashboard.error_data_missing')} />;
  }

  return (
    <div className={styles.page}>
      <DashboardOverview token={token} />
      {(() => {
        const item = notificationsState.items.find((n) => !n.read && (n.event === 'GLOBAL_TRADING_HALTED'));
        if (!item) return null;
        return (
          <div className={styles.accountWarningBanner} role="alert">
            {item.title || '全局风控暂停'}：{item.message}
            <button
              className={styles.secondaryButton}
              style={{ marginLeft: '0.75rem' }}
              onClick={() => {
                if (item.channel === 'risk.alert' || item.event === 'GLOBAL_TRADING_HALTED') {
                  dispatch(markNotificationRead(item.id));
                  return;
                }
                void dispatch(acknowledgeNotificationById(item.id));
              }}
            >我知道了</button>
          </div>
        );
      })()}
      {accountWarning ? (
        <div className={styles.accountWarningBanner} role="status">
          {t('dashboard.account_warning_prefix')}{accountWarning}
        </div>
      ) : null}
      <div className={styles.layout}>
        <section className={clsx(styles.panelSlide, styles.leftColumn)}>
          <div className={styles.panelSlot}>
            <AccountSummaryCard
              account={accountSummary!}
              onRefresh={handleRefreshAccount}
              onViewAnalytics={handleOpenAccountAnalytics}
            />
          </div>
          <div className={styles.panelSlot}>
            <PositionsPanel
              positions={positions}
              symbols={symbols}
              exitTargets={exitOverlayTargets}
              exitAtrValues={exitAtrValues}
              onSelectSymbol={handleSelectSymbol}
              onOpenExitEngineDetails={handleOpenExitEngineDetails}
              onConfigureRiskRule={handleConfigureRiskRule}
              onQuickClosePosition={handleQuickClosePosition}
              onQuickReversePosition={handleQuickReversePosition}
              onRefresh={handleRefreshPositions}
              quickCloseStatus={positionCloseStatus}
              quickCloseError={positionCloseError}
              quickReverseStatus={positionReverseStatus}
              quickReverseError={positionReverseError}
              watchlistGroups={watchlistGroups}
              watchlistStatus={watchlistStatus}
              watchlistError={watchlistError}
              watchlistSaving={watchlistSaving}
              onCreateWatchlistGroup={handleCreateWatchlistGroup}
              onRenameWatchlistGroup={handleRenameWatchlistGroup}
              onDeleteWatchlistGroup={handleDeleteWatchlistGroup}
              onReorderWatchlistGroups={handleReorderWatchlistGroups}
              onAddWatchlistItem={handleAddWatchlistItem}
              onUpdateWatchlistItem={handleUpdateWatchlistItem}
              onDeleteWatchlistItem={handleDeleteWatchlistItem}
              onMoveWatchlistItem={handleMoveWatchlistItem}
              onWatchlistOpen={() => {
                void refreshWatchlist();
              }}
              watchlistTokenProvider={provideWatchlistToken}
            />
          </div>
          <div className={styles.panelSlot}>
            <RiskRulesPanel
              rules={riskRules}
              onViewRule={(rule) => {
                if (rule.symbol) {
                  handleSelectSymbol(rule.symbol);
                } else {
                  setSelectedRiskRule(rule);
                }
              }}
              onEditRule={handleEditRiskRule}
              onToggleRule={handleToggleRiskRule}
              onRefresh={handleRefreshRiskRules}
            />
          </div>
        </section>
        <section className={clsx(styles.panelSlide, styles.rightColumn)}>
          {monitorActive ? (
            <div className={styles.panelSlot}>
              <LazyOnVisible minHeight={360}>
                <Suspense fallback={null}>
                  <MarketMonitorPanel
                    symbols={symbols}
                    selectedSymbol={effectiveSymbol}
                    timeframes={timeframes}
                    selectedTimeframe={chartTimeframe}
                    bars={kline?.bars ?? []}
                    orders={orders}
                    intervalSeconds={kline?.intervalSeconds ?? null}
                    ticker={ticker ?? null}
                    availability={availability ?? null}
                    subscription={marketSubscription}
                    connectionStatus={marketSubscription.connectionStatus}
                    subscriptionNotice={subscriptionNotice}
                    monitorActive={monitorActive}
                    selectedDuration={chartDuration}
                    position={selectedPosition}
                    riskRule={inlineRiskRule}
                    riskRuleSaving={riskRuleSaveStatus === 'loading'}
                    lastSavedRuleId={riskState.lastSavedRuleId}
                    onSymbolChange={handleSelectSymbol}
                    onTimeframeChange={handleTimeframeChange}
                    onToggleMonitor={handleToggleMonitor}
                    onRefresh={handleRefreshMonitor}
                    onDurationChange={handleDurationChange}
                    onSaveRiskRule={handleSubmitRiskRule}
                    onToggleRiskRule={handleToggleInlineRiskRule}
                    onRetryConnection={handleRetryRealtimeConnection}
                    exitTarget={selectedExitTarget}
                  />
                </Suspense>
              </LazyOnVisible>
            </div>
          ) : null}
          <div className={styles.panelSlot}>
            <OrdersPanel
              orders={orders}
              onSelectSymbol={handleSelectSymbol}
              onViewDetail={handleViewOrderDetail}
              onCancel={handleCancelOrder}
              onRefresh={handleRefreshOrders}
              onSync={handleSyncOrders}
              syncInProgress={ordersState.syncStatus === 'loading'}
              onCreateOrder={handleOpenOrderEntry}
            />
          </div>
          <div className={styles.panelSlot}>
            <LazyOnVisible minHeight={260}>
              <Suspense fallback={null}>
                <SpecStrategiesPanel />
              </Suspense>
            </LazyOnVisible>
          </div>
          <div className={styles.panelSlot}>
            <LazyOnVisible minHeight={320}>
              <Suspense fallback={null}>
                <StrategiesPanel
                  strategies={strategies}
                  onInspect={handleInspectStrategy}
                  onEdit={handleEditStrategy}
                  onToggle={handleToggleStrategy}
                  onCreate={handleCreateStrategy}
                  onRefresh={handleRefreshStrategies}
                  metricsById={strategyMetricsMap}
                  performanceById={strategyPerformanceSnapshots}
                  runtimeById={strategyRuntimeMap}
                  onSelectSymbol={handleSelectSymbol}
                />
              </Suspense>
            </LazyOnVisible>
          </div>
        </section>
      </div>
      {exitEngineSyncReady ? (
        <Suspense fallback={null}>
          <ExitEngineCompactPanel
            hidden
            token={token}
            onOpenDetails={handleOpenExitEngineDetails}
            onSelectSymbol={handleSelectSymbol}
            onItemsChange={handleExitItemsChange}
          />
        </Suspense>
      ) : null}
      <Suspense fallback={null}>
        {accountAnalyticsOpen ? (
          <AccountAnalyticsModal
            open={accountAnalyticsOpen}
            onClose={handleCloseAccountAnalytics}
            data={accountAnalyticsData}
            currency={accountSummary?.currency}
          />
        ) : null}
        {orderEntryOpen ? (
          <OrderEntryModal
            open={orderEntryOpen}
            symbols={orderEntrySymbols}
            defaultSymbol={orderEntrySymbol || selectedSymbol || orderEntrySymbols[0]?.symbol}
            submitting={orderCreationStatus === 'loading'}
            error={orderCreationError}
            onSubmit={handleSubmitOrder}
            onClose={handleCloseOrderEntry}
          />
        ) : null}
        {orderDetailOpen ? (
          <OrderDetailModal
            open={orderDetailOpen}
            order={selectedOrder}
            loading={orderDetailLoading}
            error={orderDetailError}
            onClose={handleCloseOrderDetail}
          />
        ) : null}
        {selectedRiskRule ? (
          <RiskRuleDetailModal open={Boolean(selectedRiskRule)} rule={selectedRiskRule} onClose={() => setSelectedRiskRule(null)} />
        ) : null}
        {riskRuleEditorOpen ? (
          <RiskRuleEditorModal
            open={riskRuleEditorOpen}
            rule={editingRiskRule}
            defaults={riskRuleDraft}
            context={riskRuleContext}
            submitting={riskRuleSaveStatus === 'loading'}
            error={riskRuleSaveError}
            onSubmit={handleSubmitRiskRule}
            onClose={handleCloseRiskRuleEditor}
          />
        ) : null}
        {strategyEditorOpen ? (
          <StrategyEditorModal
            open={strategyEditorOpen}
            strategy={editingStrategy}
            templates={strategyTemplates}
            templatesLoading={strategyTemplatesStatus === 'loading'}
            files={strategyFiles}
            filesLoading={strategyFilesStatus === 'loading'}
            submitting={strategySaveStatus === 'loading'}
            error={strategySaveError}
            onRefreshTemplates={handleRefreshStrategyTemplates}
            onRefreshFiles={handleRefreshStrategyFiles}
            onSubmit={handleSubmitStrategy}
            onClose={handleCloseStrategyEditor}
          />
        ) : null}
        {strategyModalOpen ? (
          <StrategyDetailModal
            open={strategyModalOpen}
            strategy={selectedStrategy}
            metrics={strategyMetrics}
            performance={strategyPerformance}
            fallbackMode={strategiesFallbackMode}
            onDelete={handleDeleteStrategy}
            onClose={() => {
              setStrategyModalOpen(false);
              setStrategyDetailId(null);
            }}
          />
        ) : null}
      </Suspense>
    </div>
  );
}

export default DashboardPage;

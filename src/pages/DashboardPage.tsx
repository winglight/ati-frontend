import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'react-redux';
import clsx from 'clsx';
import AccountSummaryCard from '@features/dashboard/components/AccountSummaryCard';
import type {
  PositionItem,
  RiskRuleItem,
  StrategyPerformanceSnapshot,
  WatchlistGroup
} from '@features/dashboard/types';
import PositionsPanel from '@features/dashboard/components/PositionsPanel';
import OrdersPanel from '@features/dashboard/components/OrdersPanel';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import type { RiskRuleEditorContext } from '@components/modals/RiskRuleEditorModal';
import { AccountRealtimeClient } from '@services/accountRealtime';
import { MarketRealtimeClient } from '@services/marketRealtime';
import {
  fetchBuiltInIndicators,
  fetchMarketNews,
  resolveAggregationWindow
} from '@services/marketApi';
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
import { fetchEarlierMarketBars } from '@store/thunks/fetchEarlierMarketBars';
import {
  resetMarketHistory,
  setBuiltinIndicatorSnapshot,
  setMarketNewsList,
  setSelectedSymbol,
  setSelectedTimeframe,
  updateDepthSnapshot
} from '@store/slices/marketSlice';
import { resolveInitialBarLoadPlan } from '@features/market/history/initialBarLoadPolicy';
import { acknowledgeNotificationById } from '@store/thunks/notifications';
import { markNotificationRead } from '@store/slices/notificationsSlice';
import { resolveNotificationContent } from '@utils/notificationLocalization';
import { refreshAccountPositions } from '@store/thunks/account';
import { selectAccount } from '@store/slices/accountSlice';
import {
  assetClassLabel,
  hasDistinctCryptoAccountTypes,
  resolveAccountSummaryAssetClass
} from '@utils/instruments';
import {
  cancelOrderById,
  closePosition,
  fetchOrders,
  reversePosition,
  submitOrder,
  syncOrdersWithBroker
} from '@store/thunks/orders';
import { DASHBOARD_ORDERS_PAGE_SIZE } from '@utils/constants';
import type { CreateOrderArgs } from '@store/thunks/orders';
import {
  saveRiskRule,
  type SaveRiskRuleArgs
} from '@store/thunks/riskRules';
import {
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
import { addToast } from '@store/slices/toastSlice';
import { setMonitorActive as setMonitorActiveAction } from '@store/slices/monitorSlice';
import type { UpsertRiskRuleInput } from '@services/riskApi';
import { computeRiskTargets } from '../utils/riskDefaults';
import useOrdersRealtime from '../hooks/useOrdersRealtime';
import { useTranslation } from 'react-i18next';
import { buildDemoModeToast } from '@utils/demoMode';
import {
  mergeExitOverlayItems,
  sameExitAtrValues,
  sameExitOverlayTargets
} from './dashboardExitTargets';

const StrategyDetailModal = lazy(() => import('@components/modals/StrategyDetailModal'));
const StrategyEditorModal = lazy(() => import('@components/modals/StrategyEditorModal'));
const OrderDetailModal = lazy(() => import('@components/modals/OrderDetailModal'));
const OrderEntryModal = lazy(() => import('@components/modals/OrderEntryModal'));
const RiskRuleEditorModal = lazy(() => import('@components/modals/RiskRuleEditorModal'));
const ExitEngineCompactPanel = lazy(() => import('@features/dashboard/components/ExitEngineCompactPanel'));
const MarketMonitorPanel = lazy(() => import('@features/dashboard/components/MarketMonitorPanel'));
const SpecStrategiesPanel = lazy(() => import('@features/dashboard/components/SpecStrategiesPanel'));
const StrategiesPanel = lazy(() => import('@features/dashboard/components/StrategiesPanel'));
const ScreenersPanel = lazy(() => import('@features/screeners/components/ScreenersPanel'));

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
  const { t, i18n } = useTranslation();
  const dispatch = useAppDispatch();
  const demoMode = useAppSelector((state) => Boolean(state.system.info?.demoMode));
  const store = useStore<RootState>();
  const requestedChartSymbol = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('symbol')?.trim().toUpperCase() ?? '';
  }, []);
  const openedRequestedSymbolRef = useRef(false);

  const accountSummary = useAppSelector((state) => state.account.summary);
  const positions = useAppSelector((state) => state.account.positions);
  const summariesByAccount = useAppSelector((state) => state.account.summariesByAccount);
  const positionsByAccount = useAppSelector((state) => state.account.positionsByAccount);
  const selectedAccountId = useAppSelector((state) => state.account.selectedAccountId);
  const accountStatus = useAppSelector((state) => state.account.status);
  const accountWarning = useAppSelector((state) => state.account.serviceWarning);
  const activeBrokerAdapterId = useAppSelector((state) => state.brokerRuntime.activeProfileId);
  const activeBrokerProfile = useAppSelector((state) =>
    state.brokerRuntime.profiles.find(
      (profile) => profile.profileId === state.brokerRuntime.activeProfileId
    ) ?? null
  );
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
  const marketHistory = useAppSelector((state) => state.market.history);
  const builtinIndicators = useAppSelector((state) => state.market.builtinIndicators);
  const marketNews = useAppSelector((state) => state.market.news);
  const notificationsState = useAppSelector((state) => state.notifications);
  const monitorActive = useAppSelector((state) => state.monitor.active);
  const token = useAppSelector((state) => state.auth.token);
  const screenersVisible = useAppSelector(
    (state) => state.license.snapshot?.features?.screeners?.visible === true
  );

  const fallbackTimeframe = useMemo(
    () => selectedTimeframe ?? timeframes[0]?.value ?? '5m',
    [selectedTimeframe, timeframes]
  );
  const [chartTimeframe, setChartTimeframe] = useState<string>(fallbackTimeframe);
  const [chartViewportWidth, setChartViewportWidth] = useState(736);
  const [chartViewportMeasured, setChartViewportMeasured] = useState(false);
  const chartViewportMeasuredRef = useRef(false);
  const latestChartViewportWidthRef = useRef(736);
  const [selectedPositionAccountId, setSelectedPositionAccountId] = useState<string | null>(null);
  const [watchlistGroups, setWatchlistGroups] = useState<WatchlistGroup[]>([]);
  const [watchlistStatus, setWatchlistStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [watchlistError, setWatchlistError] = useState<string | null>(null);
  const [watchlistSaving, setWatchlistSaving] = useState(false);
  const [watchlistLoaded, setWatchlistLoaded] = useState(false);
  const [exitOverlayTargets, setExitOverlayTargets] = useState<
    Record<string, { sl: number | null; tp: number | null }>
  >({});
  const [exitAtrValues, setExitAtrValues] = useState<Record<string, number | null>>({});

  const accountOptions = useMemo(
    () => Object.values(summariesByAccount)
      .filter((item) => item.accountId.trim())
      .sort((left, right) => {
        const leftClass = resolveAccountSummaryAssetClass(left.accountId, left.assetClass);
        const rightClass = resolveAccountSummaryAssetClass(right.accountId, right.assetClass);
        const rank = { CRYPTO_SPOT: 0, CRYPTO_PERPETUAL: 1 } as const;
        return rank[leftClass] - rank[rightClass] || left.accountId.localeCompare(right.accountId);
      }),
    [summariesByAccount]
  );
  const supportsMultiAccount = useMemo(() => {
    const assetClasses = activeBrokerProfile?.capabilities?.assetClasses ?? [];
    const accountFeatures = activeBrokerProfile?.capabilities?.accountFeatures ?? [];
    return accountFeatures.includes('multi_account') &&
      assetClasses.includes('CRYPTO_SPOT') &&
      assetClasses.includes('CRYPTO_PERPETUAL') &&
      accountOptions.length > 1 &&
      hasDistinctCryptoAccountTypes(accountOptions);
  }, [
    accountOptions,
    activeBrokerProfile?.capabilities?.accountFeatures,
    activeBrokerProfile?.capabilities?.assetClasses
  ]);
  const positionAccountOptions = useMemo(
    () => supportsMultiAccount
      ? accountOptions.map((item) => ({
          accountId: item.accountId,
          label: assetClassLabel(
            resolveAccountSummaryAssetClass(item.accountId, item.assetClass),
            i18n.language
          )
        }))
      : [],
    [accountOptions, i18n.language, supportsMultiAccount]
  );
  const displayedPositions = supportsMultiAccount && selectedPositionAccountId
    ? positionsByAccount[selectedPositionAccountId] ?? []
    : positions;

  useEffect(() => {
    if (!supportsMultiAccount) {
      setSelectedPositionAccountId(null);
      return;
    }
    setSelectedPositionAccountId((current) =>
      current && positionsByAccount[current] ? current : selectedAccountId ?? accountOptions[0]?.accountId ?? null
    );
  }, [accountOptions, positionsByAccount, selectedAccountId, supportsMultiAccount]);

  const handleSelectAccount = useCallback((accountId: string) => {
    dispatch(selectAccount(accountId));
    setSelectedPositionAccountId(accountId);
  }, [dispatch]);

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

  const chartAggregationWindow = useMemo(
    () => resolveAggregationWindow(chartTimeframe),
    [chartTimeframe]
  );
  const initialBarLoadPlan = useMemo(
    () => resolveInitialBarLoadPlan(
      chartTimeframe,
      chartAggregationWindow.intervalSeconds,
      chartViewportWidth
    ),
    [chartAggregationWindow.intervalSeconds, chartTimeframe, chartViewportWidth]
  );
  const chartDurationSeconds = initialBarLoadPlan.durationSeconds;
  const minimumInitialBars = Math.ceil(initialBarLoadPlan.visibleBars * 1.25);

  const effectiveSymbol = useMemo(() => selectedSymbol ?? symbols[0]?.symbol ?? '', [selectedSymbol, symbols]);
  const historyStreamIdentity = `${effectiveSymbol}|${chartTimeframe}`;
  const previousHistoryStreamRef = useRef('');
  const historyGenerationRef = useRef(0);
  if (previousHistoryStreamRef.current !== historyStreamIdentity) {
    previousHistoryStreamRef.current = historyStreamIdentity;
    historyGenerationRef.current += 1;
  }
  const historyRequestKey = `${historyStreamIdentity}|${historyGenerationRef.current}`;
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

  const ordersReady = ordersState.status === 'succeeded' || ordersState.status === 'loading';
  useOrdersRealtime({ enabled: ordersReady });

  const chartTimeframeRef = useRef<string | null>(chartTimeframe || null);
  const chartDurationSecondsRef = useRef<number | null>(chartDurationSeconds);
  const latestBarsRefreshAtRef = useRef(0);
  const marketRealtimeRef = useRef<MarketRealtimeClient | null>(null);
  const riskRealtimeRef = useRef<RiskRealtimeClient | null>(null);
  const strategyRealtimeRef = useRef<StrategyRealtimeClient | null>(null);

  const [selectedOrder, setSelectedOrder] = useState<typeof orders[number] | null>(null);
  const [orderDetailOpen, setOrderDetailOpen] = useState(false);
  const [orderDetailLoading, setOrderDetailLoading] = useState(false);
  const [orderDetailError, setOrderDetailError] = useState<string | null>(null);
  const orderDetailRequestRef = useRef(0);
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
  const [subscriptionNotice, setSubscriptionNotice] = useState<string | null>(null);
  const [builtinIndicatorsError, setBuiltinIndicatorsError] = useState<string | null>(null);
  const [marketNewsError, setMarketNewsError] = useState<string | null>(null);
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
    setExitEngineSyncReady(true);
  }, [token]);

  const refreshMarketNews = useCallback(async (forceRefresh = false) => {
    if (!token || !effectiveSymbol) return;
    setMarketNewsError(null);
    try {
      const news = await fetchMarketNews(token, effectiveSymbol, { refresh: forceRefresh });
      dispatch(setMarketNewsList(news));
      setMarketNewsError(news.lastError ?? null);
    } catch (reason) {
      setMarketNewsError(reason instanceof Error ? reason.message : String(reason));
    }
  }, [dispatch, effectiveSymbol, token]);

  useEffect(() => {
    if (!token || !effectiveSymbol || !chartTimeframe) return;
    let active = true;
    setBuiltinIndicatorsError(null);
    setMarketNewsError(null);
    void fetchBuiltInIndicators(token, effectiveSymbol, chartTimeframe)
      .then((indicators) => {
        if (active) dispatch(setBuiltinIndicatorSnapshot(indicators));
      })
      .catch((reason) => {
        if (active) setBuiltinIndicatorsError(reason instanceof Error ? reason.message : String(reason));
      });
    void refreshMarketNews();
    return () => { active = false; };
  }, [chartTimeframe, dispatch, effectiveSymbol, refreshMarketNews, token]);

  useEffect(() => {
    chartTimeframeRef.current = chartTimeframe || null;
  }, [chartTimeframe]);

  useEffect(() => {
    chartDurationSecondsRef.current = chartDurationSeconds;
  }, [chartDurationSeconds]);

  useEffect(() => {
    if (accountStatus === 'idle' && token) {
      void dispatch(initializeDashboard());
    }
  }, [accountStatus, dispatch, token]);

  useEffect(() => {
    if (accountStatus === 'succeeded' && ordersState.status === 'idle' && token) {
      void dispatch(fetchOrders({ page: ordersState.page, pageSize: DASHBOARD_ORDERS_PAGE_SIZE }));
    }
  }, [accountStatus, dispatch, ordersState.page, ordersState.status, token]);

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
        return chartDurationSecondsRef.current;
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
            domCapable: direct.domCapable ?? fallback.domCapable ?? null,
            exchange: direct.exchange || fallback.exchange
          };
        }
        const base = direct ?? fallback ?? null;
        return base ?? null;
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
    return detail
      ? t('dashboard.market.waiting_subscription_detail', { defaultValue: 'Waiting for subscription: {{detail}}', detail })
      : t('dashboard.market.waiting_subscription', 'Waiting for real-time market subscription');
  }, [t]);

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
    if (!monitorActive || !effectiveSymbol || !chartTimeframe || chartViewportMeasured) return;
    dispatch(resetMarketHistory({
      requestKey: historyRequestKey,
      initialTargetBars: initialBarLoadPlan.targetBars,
      initialStatus: 'measuring'
    }));
  }, [
    chartTimeframe,
    chartViewportMeasured,
    dispatch,
    effectiveSymbol,
    historyRequestKey,
    initialBarLoadPlan.targetBars,
    monitorActive
  ]);

  useEffect(() => {
    if (!monitorActive || !effectiveSymbol || !chartTimeframe || !token || !chartViewportMeasured) {
      return;
    }
    dispatch(resetMarketHistory({
      requestKey: historyRequestKey,
      initialTargetBars: initialBarLoadPlan.targetBars
    }));
    void dispatch(
      fetchMarketSnapshot({
        symbol: effectiveSymbol,
        timeframe: chartTimeframe,
        durationSeconds: chartDurationSeconds,
        targetBars: initialBarLoadPlan.targetBars,
        minimumBars: minimumInitialBars,
        refreshAvailability: true,
        requireRealtime: true,
        requestKey: historyRequestKey
      })
    );
  }, [
    chartDurationSeconds,
    chartTimeframe,
    chartViewportMeasured,
    dispatch,
    historyRequestKey,
    initialBarLoadPlan.targetBars,
    minimumInitialBars,
    monitorActive,
    effectiveSymbol,
    token
  ]);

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
    void refreshWatchlist();
  }, [refreshWatchlist]);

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
      if (demoMode) {
        dispatch(addToast(buildDemoModeToast()));
        return;
      }
      void runWatchlistMutation((accessToken) => createWatchlistGroup(accessToken, name));
    },
    [demoMode, dispatch, runWatchlistMutation]
  );

  const handleRenameWatchlistGroup = useCallback(
    (groupId: string, name: string) => {
      if (demoMode) {
        dispatch(addToast(buildDemoModeToast()));
        return;
      }
      void runWatchlistMutation((accessToken) => renameWatchlistGroup(accessToken, groupId, name));
    },
    [demoMode, dispatch, runWatchlistMutation]
  );

  const handleDeleteWatchlistGroup = useCallback(
    (groupId: string) => {
      if (demoMode) {
        dispatch(addToast(buildDemoModeToast()));
        return;
      }
      void runWatchlistMutation((accessToken) => deleteWatchlistGroup(accessToken, groupId));
    },
    [demoMode, dispatch, runWatchlistMutation]
  );

  const handleReorderWatchlistGroups = useCallback(
    (groupIds: string[]) => {
      if (demoMode) {
        dispatch(addToast(buildDemoModeToast()));
        return;
      }
      void runWatchlistMutation((accessToken) => reorderWatchlistGroups(accessToken, groupIds));
    },
    [demoMode, dispatch, runWatchlistMutation]
  );

  const handleAddWatchlistItem = useCallback(
    (groupId: string, symbol: string) => {
      if (demoMode) {
        dispatch(addToast(buildDemoModeToast()));
        return;
      }
      void runWatchlistMutation((accessToken) => addWatchlistItem(accessToken, groupId, symbol));
    },
    [demoMode, dispatch, runWatchlistMutation]
  );

  const handleUpdateWatchlistItem = useCallback(
    (itemId: string, symbol: string) => {
      if (demoMode) {
        dispatch(addToast(buildDemoModeToast()));
        return;
      }
      void runWatchlistMutation((accessToken) => updateWatchlistItem(accessToken, itemId, symbol));
    },
    [demoMode, dispatch, runWatchlistMutation]
  );

  const handleDeleteWatchlistItem = useCallback(
    (itemId: string) => {
      if (demoMode) {
        dispatch(addToast(buildDemoModeToast()));
        return;
      }
      void runWatchlistMutation((accessToken) => deleteWatchlistItem(accessToken, itemId));
    },
    [demoMode, dispatch, runWatchlistMutation]
  );

  const handleMoveWatchlistItem = useCallback(
    (itemId: string, targetGroupId: string, targetIndex: number) => {
      if (demoMode) {
        dispatch(addToast(buildDemoModeToast()));
        return;
      }
      void runWatchlistMutation((accessToken) =>
        moveWatchlistItem(accessToken, { itemId, targetGroupId, targetIndex })
      );
    },
    [demoMode, dispatch, runWatchlistMutation]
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
      setChartViewportWidth(latestChartViewportWidthRef.current);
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
              targetBars: initialBarLoadPlan.targetBars,
              minimumBars: minimumInitialBars,
              refreshAvailability: true,
              requireRealtime: true,
              requestKey: historyRequestKey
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
      historyRequestKey,
      initialBarLoadPlan.targetBars,
      marketSubscription.status,
      minimumInitialBars,
      selectedSymbol,
      timeframes
    ]
  );

  useEffect(() => {
    if (marketStatus !== 'succeeded' || !requestedChartSymbol || openedRequestedSymbolRef.current) return;
    openedRequestedSymbolRef.current = true;
    handleSelectSymbol(requestedChartSymbol);
    window.requestAnimationFrame(() => {
      document.getElementById('market-monitor')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, [handleSelectSymbol, marketStatus, requestedChartSymbol]);

  const handleTimeframeChange = useCallback(
    (timeframe: string) => {
      setChartViewportWidth(latestChartViewportWidthRef.current);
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
    if (next && effectiveSymbol && chartTimeframe && chartViewportMeasured) {
      void dispatch(
        fetchMarketSnapshot({
          symbol: effectiveSymbol,
          timeframe: chartTimeframe,
          durationSeconds: chartDurationSeconds,
          targetBars: initialBarLoadPlan.targetBars,
          minimumBars: minimumInitialBars,
          refreshAvailability: true,
          requireRealtime: true,
          requestKey: historyRequestKey
        })
      );
    }
  }, [chartDurationSeconds, chartTimeframe, chartViewportMeasured, dispatch, effectiveSymbol, historyRequestKey, initialBarLoadPlan.targetBars, minimumInitialBars, monitorActive]);

  const handleRefreshMonitor = useCallback(() => {
    if (!effectiveSymbol || !chartTimeframe) {
      return;
    }
    void dispatch(
      fetchMarketSnapshot({
        symbol: effectiveSymbol,
        timeframe: chartTimeframe,
        durationSeconds: chartDurationSeconds,
        targetBars: initialBarLoadPlan.targetBars,
        minimumBars: minimumInitialBars,
        refreshAvailability: true,
        requireRealtime: true,
        requestKey: historyRequestKey,
        force: true
      })
    );
  }, [chartDurationSeconds, chartTimeframe, dispatch, effectiveSymbol, historyRequestKey, initialBarLoadPlan.targetBars, minimumInitialBars]);

  const handleLoadEarlier = useCallback(() => {
    if (
      !effectiveSymbol ||
      !chartTimeframe ||
      !(marketHistory.nextBefore ?? marketHistory.oldestTimestamp) ||
      marketHistory.requestKey !== historyRequestKey
    ) {
      return;
    }
    void dispatch(fetchEarlierMarketBars({
      symbol: effectiveSymbol,
      timeframe: chartTimeframe,
      intervalSeconds: chartAggregationWindow.intervalSeconds,
      before: marketHistory.nextBefore ?? marketHistory.oldestTimestamp!,
      requestKey: historyRequestKey
    }));
  }, [
    chartAggregationWindow.intervalSeconds,
    chartTimeframe,
    dispatch,
    historyRequestKey,
    marketHistory.oldestTimestamp,
    marketHistory.nextBefore,
    marketHistory.requestKey,
    effectiveSymbol
  ]);

  const handleLoadLater = useCallback(() => {
    const now = Date.now();
    if (
      !effectiveSymbol ||
      !chartTimeframe ||
      marketStatus === 'loading' ||
      now - latestBarsRefreshAtRef.current < 5000
    ) return;
    latestBarsRefreshAtRef.current = now;
    void dispatch(fetchMarketSnapshot({
      symbol: effectiveSymbol,
      timeframe: chartTimeframe,
      durationSeconds: chartDurationSeconds,
      targetBars: initialBarLoadPlan.targetBars,
      minimumBars: minimumInitialBars,
      refreshAvailability: false,
      requireRealtime: true,
      requestKey: historyRequestKey,
      force: true
    }));
  }, [
    chartDurationSeconds,
    chartTimeframe,
    dispatch,
    effectiveSymbol,
    historyRequestKey,
    initialBarLoadPlan.targetBars,
    marketStatus,
    minimumInitialBars
  ]);

  const handleChartViewportWidthChange = useCallback((width: number) => {
    if (!Number.isFinite(width) || width <= 0) return;
    latestChartViewportWidthRef.current = width;
    if (chartViewportMeasuredRef.current) return;
    chartViewportMeasuredRef.current = true;
    setChartViewportWidth(width);
    setChartViewportMeasured(true);
  }, []);

  const handleRetryRealtimeConnection = useCallback(() => {
    const client = marketRealtimeRef.current;
    if (!client) {
      return;
    }
    void client.connect({ force: true });
  }, []);

  const handleRefreshPositions = useCallback(() => {
    void dispatch(refreshAccountPositions());
  }, [dispatch]);

  const handleOpenExitEngineDetails = useCallback(() => {
    window.location.assign('/exit-engine');
  }, []);

  const handleExitItemsChange = useCallback(
    (items: Array<{ symbol: string; sl: number | null; tp: number | null; atr: number | null }>) => {
      setExitOverlayTargets((current) => {
        const next = mergeExitOverlayItems(current, {}, items).targets;
        if (sameExitOverlayTargets(current, next)) {
          return current;
        }
        return next;
      });
      setExitAtrValues((current) => {
        const nextAtr = mergeExitOverlayItems({}, current, items).atrValues;
        if (sameExitAtrValues(current, nextAtr)) {
          return current;
        }
        return nextAtr;
      });
    },
    []
  );

  const handleRefreshOrders = useCallback(() => {
    void dispatch(fetchOrders({ page: ordersState.page, pageSize: DASHBOARD_ORDERS_PAGE_SIZE }));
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
          adapterId: order.adapterId,
          adapterOrderId: order.adapterOrderId ?? null,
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
        setOrderDetailError(t('orders.detail.unauthenticated', 'This session is not authenticated. Sign in and try again.'));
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
        setOrderDetailError(error instanceof OrdersApiError ? error.message : t('orders.detail.load_failed', 'Failed to load order details'));
      } finally {
        if (orderDetailRequestRef.current === requestId) {
          setOrderDetailLoading(false);
        }
      }
    },
    [t, token]
  );

  const handleCloseOrderDetail = useCallback(() => {
    orderDetailRequestRef.current += 1;
    setOrderDetailOpen(false);
    setOrderDetailLoading(false);
    setOrderDetailError(null);
    setSelectedOrder(null);
  }, []);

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

  const handleCloseRiskRuleEditor = useCallback(() => {
    setRiskRuleEditorOpen(false);
    setEditingRiskRule(null);
    setRiskRuleDraft(null);
    setRiskRuleContext(null);
    dispatch(resetRiskRuleSave());
  }, [dispatch]);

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
      if (demoMode) {
        dispatch(addToast(buildDemoModeToast()));
        return;
      }
      if (strategy.status === 'running') {
        void dispatch(stopStrategy({ strategyId: strategy.id }));
      } else {
        void dispatch(startStrategy({ strategyId: strategy.id }));
      }
    },
    [demoMode, dispatch]
  );

  const handleDeleteStrategy = useCallback(
    (strategyId: string) => {
      if (demoMode) {
        dispatch(addToast(buildDemoModeToast()));
        return;
      }
      void dispatch(deleteStrategy({ strategyId }));
      setStrategyModalOpen(false);
      setStrategyDetailId(null);
    },
    [demoMode, dispatch]
  );

  const handleCreateStrategy = useCallback(() => {
    if (demoMode) {
      dispatch(addToast(buildDemoModeToast()));
      return;
    }
    dispatch(resetStrategySave());
    setEditingStrategy(null);
    setStrategyEditorOpen(true);
    if (strategyTemplatesStatus === 'idle') {
      void dispatch(loadStrategyTemplates());
    }
  }, [demoMode, dispatch, strategyTemplatesStatus]);

  const handleEditStrategy = useCallback(
    (strategy: typeof strategies[number]) => {
      if (demoMode) {
        dispatch(addToast(buildDemoModeToast()));
        return;
      }
      dispatch(resetStrategySave());
      setEditingStrategy(strategy);
      setStrategyEditorOpen(true);
      if (strategyTemplatesStatus === 'idle') {
        void dispatch(loadStrategyTemplates());
      }
    },
    [demoMode, dispatch, strategyTemplatesStatus]
  );

  const handleCloseStrategyEditor = useCallback(() => {
    setStrategyEditorOpen(false);
    setEditingStrategy(null);
    dispatch(resetStrategySave());
  }, [dispatch]);

  const handleSubmitStrategy = useCallback(
    (payload: SaveStrategyArgs) => {
      if (demoMode) {
        dispatch(addToast(buildDemoModeToast()));
        return;
      }
      if (payload.id) {
        void dispatch(updateStrategy(payload));
      } else {
        void dispatch(createStrategy(payload));
      }
    },
    [demoMode, dispatch]
  );

  const handleRefreshStrategyTemplates = useCallback(() => {
    void dispatch(loadStrategyTemplates());
  }, [dispatch]);

  const handleRefreshStrategyFiles = useCallback(() => {
    void dispatch(loadStrategyFiles());
  }, [dispatch]);

  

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
      {(() => {
        const item = notificationsState.items.find((n) => !n.read && (n.event === 'GLOBAL_TRADING_HALTED'));
        if (!item) return null;
        const content = resolveNotificationContent(item);
        return (
          <div className={styles.accountWarningBanner} role="alert">
            {content.title || t('dashboard.risk.global_halt', 'Global Trading Halt')}: {content.message}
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
            >{t('common.acknowledge', 'Acknowledge')}</button>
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
              activeAdapterId={activeBrokerAdapterId}
              accounts={supportsMultiAccount ? accountOptions : undefined}
              selectedAccountId={selectedAccountId}
              onSelectAccount={supportsMultiAccount ? handleSelectAccount : undefined}
            >
              <PositionsPanel
                positions={displayedPositions}
                positionAccounts={positionAccountOptions}
                selectedPositionAccountId={selectedPositionAccountId}
                onSelectPositionAccount={supportsMultiAccount ? setSelectedPositionAccountId : undefined}
                symbols={symbols}
                exitTargets={exitOverlayTargets}
                exitAtrValues={exitAtrValues}
                onSelectSymbol={handleSelectSymbol}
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
                watchlistTokenProvider={provideWatchlistToken}
              />
            </AccountSummaryCard>
          </div>
        </section>
        <section className={clsx(styles.panelSlide, styles.rightColumn)}>
          {monitorActive ? (
            <div id="market-monitor" className={styles.panelSlot}>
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
                    authToken={token}
                    builtinIndicators={builtinIndicators}
                    builtinIndicatorsError={builtinIndicatorsError}
                    marketNews={marketNews}
                    marketNewsError={marketNewsError}
                    onRefreshNews={refreshMarketNews}
                    position={selectedPosition}
                    riskRule={inlineRiskRule}
                    riskRuleSaving={riskRuleSaveStatus === 'loading'}
                    lastSavedRuleId={riskState.lastSavedRuleId}
                    onSymbolChange={handleSelectSymbol}
                    onTimeframeChange={handleTimeframeChange}
                    onToggleMonitor={handleToggleMonitor}
                    onRefresh={handleRefreshMonitor}
                    onLoadEarlier={handleLoadEarlier}
                    onLoadLater={handleLoadLater}
                    loadingEarlier={marketHistory.earlierStatus === 'loading'}
                    initialHistoryLoading={!chartViewportMeasured || marketHistory.initialStatus === 'loading' || marketHistory.initialStatus === 'measuring'}
                    historyEarlierStatus={marketHistory.earlierStatus}
                    historyBoundaryReason={marketHistory.boundaryReason}
                    historyError={marketHistory.error}
                    onChartViewportWidthChange={handleChartViewportWidthChange}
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
                  metricsById={strategyMetricsMap}
                  performanceById={strategyPerformanceSnapshots}
                  runtimeById={strategyRuntimeMap}
                  onSelectSymbol={handleSelectSymbol}
                />
              </Suspense>
            </LazyOnVisible>
          </div>
          {screenersVisible ? (
            <div className={styles.panelSlot}>
              <LazyOnVisible minHeight={280}>
                <Suspense fallback={null}>
                  <ScreenersPanel />
                </Suspense>
              </LazyOnVisible>
            </div>
          ) : null}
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

import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'react-redux';
import LiveChartPane from '@features/workbench/LiveChartPane';
import StrategyInspector from '@features/workbench/StrategyInspector';
import {CopilotConversation} from '@features/copilot/CopilotPanel';
import CopilotDock from '@features/copilot/CopilotDock';
import type { SpecStrategyCardView, StrategyDetailTarget } from '@features/dashboard/components/SpecStrategiesPanel';
import AccountSummaryCard from '@features/dashboard/components/AccountSummaryCard';
import {useWorkspacePage, useWorkspacePageHeader} from '@features/workbench/WorkspacePageContext';
import WatchlistChartTabs from '@features/workbench/WatchlistChartTabs';
import WorkbenchBlotter, {type BlotterTab,type BlotterScope} from '@features/workbench/WorkbenchBlotter';
import Modal from '@components/modals/Modal';
import SymbolCombobox from '@features/dashboard/components/SymbolCombobox';
import WorkspaceIcon from '@features/workbench/WorkspaceIcon';
import PanelResizeHandle from '@features/workbench/PanelResizeHandle';
import type {CSSProperties} from 'react';
import type {
  PositionItem,
  RiskRuleItem,

  WatchlistGroup
} from '@features/dashboard/types';
import PositionsPanel from '@features/dashboard/components/PositionsPanel';
import OrdersPanel from '@features/dashboard/components/OrdersPanel';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import type { RiskRuleEditorContext } from '@components/modals/RiskRuleEditorModal';
import { AccountRealtimeClient } from '@services/accountRealtime';
import { MarketRealtimeClient } from '@services/marketRealtime';
import {
  fetchBuiltInIndicators,

  resolveAggregationWindow
} from '@services/marketApi';
import { RiskRealtimeClient } from '@services/riskRealtime';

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

  setSelectedSymbol,
  setSelectedTimeframe,
  updateDepthSnapshot
} from '@store/slices/marketSlice';
import { resolveInitialBarLoadPlan } from '@features/market/history/initialBarLoadPolicy';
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
  submitOrder
} from '@store/thunks/orders';
import { DASHBOARD_ORDERS_PAGE_SIZE } from '@utils/constants';
import type { CreateOrderArgs } from '@store/thunks/orders';
import {
  saveRiskRule,
  type SaveRiskRuleArgs
} from '@store/thunks/riskRules';

import styles from './DashboardPage.module.css';
import { resetOrderCreation, setOrderPanelFilters } from '@store/slices/ordersSlice';
import { resetRiskRuleSave } from '@store/slices/riskSlice';

import { addToast } from '@store/slices/toastSlice';
import { setMonitorActive as setMonitorActiveAction } from '@store/slices/monitorSlice';
import { fetchRiskRules, mapRiskRules, updatePositionExitLevel, type PositionExitField, type StrategyPositionExitSummary } from '@services/riskApi';
import { setRiskRules } from '@store/slices/riskSlice';
import type { UpsertRiskRuleInput } from '@services/riskApi';
import { computeRiskTargets } from '../utils/riskDefaults';
import { resolveTickSize } from '@features/dashboard/utils/priceFormatting';
import useOrdersRealtime from '../hooks/useOrdersRealtime';
import {useOrderDeploymentNames} from '../hooks/useOrderDeploymentNames';
import { useAuthenticatedScope } from '../hooks/useAuthenticatedScope';
import { useWatchlistRealtime } from '../hooks/useWatchlistRealtime';
import { useTranslation } from 'react-i18next';
import { buildDemoModeToast } from '@utils/demoMode';
import {
  mergeExitOverlayItems,
  positionExitTargetKey,
  resolveChartPosition,
  resolveNativePositionAccount,
  resolveVerifiedPositionExitTarget,
  type ExitOverlayItem,
  type PositionExitScope,
  sameExitOverlayTargets,
  type ExitOverlayTarget
} from './dashboardExitTargets';


const OrderDetailModal = lazy(() => import('@components/modals/OrderDetailModal'));
const OrderEntryModal = lazy(() => import('@components/modals/OrderEntryModal'));
const RiskRuleEditorModal = lazy(() => import('@components/modals/RiskRuleEditorModal'));
const PositionTrailControl = lazy(() => import('@components/modals/PositionTrailControl'));
const ExitEngineCompactPanel = lazy(() => import('@features/dashboard/components/ExitEngineCompactPanel'));
const MarketMonitorPanel = lazy(() => import('@features/dashboard/components/MarketMonitorPanel'));
const SpecStrategiesPanel = lazy(() => import('@features/dashboard/components/SpecStrategiesPanel'));



function DashboardPage() {
  useWorkbenchLocale();
  const { t, i18n } = useTranslation();
  const dispatch = useAppDispatch();
  const {copilotEnabled,copilotOpen,setCopilotOpen} = useWorkspacePage();
  const closeCopilot = () => setCopilotOpen(false);
  const [currentStrategy, setCurrentStrategy] = useState<SpecStrategyCardView | null>(null);
  const [strategyDetailRequest, setStrategyDetailRequest] = useState(0);
  const [strategyDetailTab,setStrategyDetailTab]=useState<StrategyDetailTarget>('overview');
  const chartWorkspaceRef = useRef<HTMLElement>(null);
  const [workspaceChartHeight, setWorkspaceChartHeight] = useState(360);
  const [chartCount, setChartCount] = useState<1 | 2 | 4>(1);
  const [chartLocked, setChartLocked] = useState(false);
  const [inspectorOpen,setInspectorOpen]=useState(true);
  const [railMinimized,setRailMinimized]=useState(false);
  const [blotterMinimized,setBlotterMinimized]=useState(false);
  const [railWidth,setRailWidth]=useState(266);
  const [blotterHeight,setBlotterHeight]=useState(260);
  const workbenchRef=useRef<HTMLDivElement>(null);
  const [blotterMaximum,setBlotterMaximum]=useState(400);
  useEffect(()=>{
    const measure=()=>{const height=workbenchRef.current?.getBoundingClientRect().height??window.innerHeight;const max=Math.max(80,window.innerWidth>1000?height-120:window.innerHeight*.6);setBlotterMaximum(max);setBlotterHeight(value=>Math.min(value,max));};
    measure();const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);
    if(workbenchRef.current)observer?.observe(workbenchRef.current);
    window.addEventListener('resize',measure);return()=>{observer?.disconnect();window.removeEventListener('resize',measure);};
  },[]);
  const [watchlistOpen,setWatchlistOpen]=useState(false);
  const [blotterTab,setBlotterTab]=useState<BlotterTab>('overview');
  const [blotterScope,setBlotterScope]=useState<BlotterScope>('account');
  useEffect(() => {
    const node = chartWorkspaceRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const workbench = node.parentElement;
    const measure = () => {
      if (workbench) {
        const top = `${Math.round(workbench.getBoundingClientRect().top + window.scrollY)}px`;
        if (workbench.style.getPropertyValue('--workbench-top') !== top) workbench.style.setProperty('--workbench-top', top);
      }
      setWorkspaceChartHeight(Math.max(200, (node.getBoundingClientRect().height - 150) / (chartCount === 4 ? 2 : 1)));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    if (workbench?.previousElementSibling) observer.observe(workbench.previousElementSibling);
    if (workbench?.parentElement) observer.observe(workbench.parentElement);
    window.addEventListener('resize', measure);
    measure();
    return () => {observer.disconnect(); window.removeEventListener('resize', measure);};
  }, [chartCount]);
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
  const orderDeploymentNames = useOrderDeploymentNames(orders);
  const riskState = useAppSelector((state) => state.risk);
  const riskRules = riskState.rules;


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

  const monitorActive = useAppSelector((state) => state.monitor.active);
  const token = useAppSelector((state) => state.auth.token);
  const { scopeKey, getToken } = useAuthenticatedScope();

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
  const applyWatchlistGroups = useWatchlistRealtime({
    scopeKey, getToken,
    onSnapshot: (groups) => {
      setWatchlistGroups(groups);
      setWatchlistStatus('succeeded');
      setWatchlistError(null);
      setWatchlistLoaded(true);
    }
  });
  const [exitSource, setExitSource] = useState<{ key: string; targets: Record<string, ExitOverlayTarget> }>();
  const [positionRefreshRevision, setPositionRefreshRevision] = useState(0);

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
  const copilotScope = useMemo(() => ({domain:'chart',instrument:effectiveSymbol,timeframe:chartTimeframe,
    ...(currentStrategy ? {deploymentId:currentStrategy.deployment.deploymentId} : {})}),
    [effectiveSymbol,chartTimeframe,currentStrategy]);
  const accountDetails = useMemo(() => accountSummary ? <AccountSummaryCard
    account={accountSummary} activeAdapterId={activeBrokerAdapterId}
    accounts={supportsMultiAccount ? accountOptions : undefined} selectedAccountId={selectedAccountId}
    onSelectAccount={supportsMultiAccount ? handleSelectAccount : undefined}/> : undefined,
    [accountSummary,activeBrokerAdapterId,supportsMultiAccount,accountOptions,selectedAccountId,handleSelectAccount]);
  useWorkspacePageHeader(copilotScope, accountDetails);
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
  const positionExitScope = useMemo<PositionExitScope | null>(() => {
    const brokerAccountId = activeBrokerProfile?.brokerAccountId;
    const brokerProfileId = activeBrokerProfile?.profileId;
    const environment = activeBrokerProfile?.environment;
    const nativeAccountId = resolveNativePositionAccount(displayedPositions, accountSummary?.accountId, selectedPositionAccountId ?? selectedAccountId);
    return brokerAccountId && brokerProfileId && environment && nativeAccountId ? {brokerAccountId, brokerProfileId, environment, nativeAccountId} : null;
  }, [accountSummary?.accountId, activeBrokerProfile?.brokerAccountId, activeBrokerProfile?.environment, activeBrokerProfile?.profileId, displayedPositions, selectedAccountId, selectedPositionAccountId]);
  const verifiedScopePositions = useMemo(
    () => displayedPositions.filter(row=>row.accountId===positionExitScope?.nativeAccountId && row.quantity!==0),
    [displayedPositions, positionExitScope]);
  const positionScopeIdentity = scopeKey && positionExitScope
    ? JSON.stringify([scopeKey, positionExitScope, selectedPositionAccountId,
        verifiedScopePositions.map(row=>JSON.stringify([row.id,row.contractId,row.quantity])).sort()]) : null;
  // If a net position disappears then reopens with the same conid and size, an
  // earlier read may not be reused under the same apparent account row.
  const positionView = useRef({identity:positionScopeIdentity,generation:0});
  if (positionView.current.identity!==positionScopeIdentity) positionView.current={
    identity:positionScopeIdentity,generation:positionView.current.generation+1,
  };
  const positionScopeKey = positionScopeIdentity
    ? JSON.stringify([positionScopeIdentity,positionView.current.generation]) : null;
  const currentPositionScope = useRef(positionScopeKey);
  currentPositionScope.current = positionScopeKey;
  const { targets: exitOverlayTargets, atrValues: exitAtrValues } = useMemo(() => {
    const targets: Record<string, ExitOverlayTarget> = {};
    const atrValues: Record<string, number | null> = {};
    if (!positionScopeKey || exitSource?.key !== positionScopeKey || !positionExitScope) return { targets, atrValues };
    for (const position of verifiedScopePositions) {
      if (verifiedScopePositions.filter(row=>row.contractId===position.contractId).length!==1) continue;
      const target = resolveVerifiedPositionExitTarget(position, exitSource.targets, positionExitScope);
      if (!target) continue;
      const key = positionExitTargetKey(position);
      targets[key] = target;
      targets[`CONTRACT:${position.contractId}`] = target;
      atrValues[key] = target.strategyPositions?.length===1 ? target.strategyPositions[0].atr_value : null;
    }
    return { targets, atrValues };
  }, [exitSource, positionScopeKey, positionExitScope, verifiedScopePositions]);
  const selectedPosition = useMemo(
    () => resolveChartPosition(displayedPositions, effectiveSymbol),
    [displayedPositions, effectiveSymbol]
  );
  const selectedExitTarget = selectedPosition?.contractId != null && selectedPosition.accountId===positionExitScope?.nativeAccountId
    ? exitOverlayTargets[positionExitTargetKey(selectedPosition)] ?? null : null;
  const inlineRiskRule = useMemo(() => {
    const symbol = selectedPosition?.symbol.trim().toUpperCase();
    return symbol ? riskRules.find(rule => rule.symbol?.trim().toUpperCase() === symbol) ?? null : null;
  }, [riskRules, selectedPosition]);

  const ordersReady = ordersState.status === 'succeeded' || ordersState.status === 'loading';
  useOrdersRealtime({ enabled: ordersReady });

  const chartTimeframeRef = useRef<string | null>(chartTimeframe || null);
  const chartDurationSecondsRef = useRef<number | null>(chartDurationSeconds);
  const latestBarsRefreshAtRef = useRef(0);
  const marketRealtimeRef = useRef<MarketRealtimeClient | null>(null);
  const riskRealtimeRef = useRef<RiskRealtimeClient | null>(null);


  const [selectedOrder, setSelectedOrder] = useState<typeof orders[number] | null>(null);
  const [orderDetailOpen, setOrderDetailOpen] = useState(false);
  const [orderDetailLoading, setOrderDetailLoading] = useState(false);
  const [orderDetailError, setOrderDetailError] = useState<string | null>(null);
  const orderDetailRequestRef = useRef(0);
  const [riskRuleEditorOpen, setRiskRuleEditorOpen] = useState(false);
  const [editingRiskRule, setEditingRiskRule] = useState<typeof riskRules[number] | null>(null);
  const [riskRuleDraft, setRiskRuleDraft] = useState<Partial<UpsertRiskRuleInput> | null>(null);
  const [riskRuleContext, setRiskRuleContext] = useState<RiskRuleEditorContext | null>(null);
  const [savedRiskReference, setSavedRiskReference] = useState<{
    positionKey: string;
    positionScopeKey: string | null;
    sessionScope: typeof scopeKey;
    ruleId: string;
  } | null>(null);
  const showDisabledRiskReference = Boolean(
    savedRiskReference && selectedPosition && inlineRiskRule &&
    savedRiskReference.sessionScope === scopeKey && savedRiskReference.positionScopeKey === positionScopeKey &&
    savedRiskReference.positionKey === positionExitTargetKey(selectedPosition) &&
    savedRiskReference.ruleId === inlineRiskRule.id
  );


  const [orderEntryOpen, setOrderEntryOpen] = useState(false);
  const [orderEntrySymbol, setOrderEntrySymbol] = useState<string>('');
  const orderEntrySubmissionRef = useRef(false);
  const [subscriptionNotice, setSubscriptionNotice] = useState<string | null>(null);
  const [builtinIndicatorsError, setBuiltinIndicatorsError] = useState<string | null>(null);


  const orderCreationStatus = ordersState.submitStatus;
  const orderCreationError = ordersState.submitError ?? null;
  const positionCloseStatus = ordersState.positionCloseStatus;
  const positionCloseError = ordersState.positionCloseError ?? null;
  const positionReverseStatus = ordersState.positionReverseStatus;
  const positionReverseError = ordersState.positionReverseError ?? null;
  const riskRuleSaveStatus = riskState.saveStatus;
  const riskRuleSaveError = riskState.saveError ?? null;


  useEffect(() => {
    const accessToken = getToken();
    if (!accessToken || !effectiveSymbol || !chartTimeframe) return;
    let active = true;
    setBuiltinIndicatorsError(null);

    void fetchBuiltInIndicators(accessToken, effectiveSymbol, chartTimeframe)
      .then((indicators) => {
        if (active) dispatch(setBuiltinIndicatorSnapshot(indicators));
      })
      .catch((reason) => {
        if (active) setBuiltinIndicatorsError(reason instanceof Error ? reason.message : String(reason));
      });

    return () => { active = false; };
  }, [chartTimeframe, dispatch, effectiveSymbol, getToken]);

  useEffect(() => {
    chartTimeframeRef.current = chartTimeframe || null;
  }, [chartTimeframe]);

  useEffect(() => {
    chartDurationSecondsRef.current = chartDurationSeconds;
  }, [chartDurationSeconds]);

  useEffect(() => {
    if (accountStatus === 'idle' && scopeKey) {
      void dispatch(initializeDashboard());
    }
  }, [accountStatus, dispatch, scopeKey]);

  useEffect(() => {
    if (accountStatus !== 'succeeded' || !scopeKey) {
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
  }, [accountStatus, dispatch, store, scopeKey]);

  useEffect(() => {
    if (marketStatus !== 'succeeded' || !scopeKey || !monitorActive) {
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
  }, [dispatch, marketStatus, monitorActive, store, scopeKey]);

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
    if (accountStatus !== 'succeeded' || !scopeKey) {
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
  }, [accountStatus, dispatch, store, scopeKey]);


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
    if (!monitorActive || !effectiveSymbol || !chartTimeframe || !scopeKey || !chartViewportMeasured) {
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
    scopeKey
  ]);

  const refreshWatchlist = useCallback(async () => {
    const accessToken = getToken();
    if (!accessToken) {
      setWatchlistGroups([]);
      setWatchlistStatus('idle');
      setWatchlistError(null);
      setWatchlistLoaded(false);
      return;
    }
    if (watchlistStatus !== 'idle' || watchlistLoaded) {
      return;
    }
    setWatchlistStatus('loading');
    try {
      const groups = await fetchWatchlist(accessToken);
      if (!getToken()) return;
      applyWatchlistGroups(groups, scopeKey);
    } catch (error) {
      if (!getToken()) return;
      const message =
        error instanceof WatchlistApiError
          ? error.message
          : error instanceof Error
            ? error.message
            : t('dashboard.positions.watchlist.load_failed', '加载自选股失败');
      setWatchlistStatus('failed');
      setWatchlistError(message);
    }
  }, [t, getToken, scopeKey, applyWatchlistGroups, watchlistLoaded, watchlistStatus]);

  useEffect(() => {
    void refreshWatchlist();
  }, [refreshWatchlist]);

  useEffect(() => {
    setWatchlistGroups([]);
    setWatchlistStatus('idle');
    setWatchlistError(null);
    setWatchlistLoaded(false);
  }, [scopeKey]);

  const runWatchlistMutation = useCallback(
    async (operation: (accessToken: string) => Promise<WatchlistGroup[] | void>) => {
      const accessToken = getToken();
      if (!accessToken) {
        return;
      }
      const expectedScope = scopeKey;
      setWatchlistSaving(true);
      try {
        const groups = await operation(accessToken);
        if (groups) applyWatchlistGroups(groups, expectedScope);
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
    [t, getToken, scopeKey, applyWatchlistGroups]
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
    const symbol = currentStrategy?.symbol;
    if (marketStatus === 'succeeded' && !selectedSymbol && !requestedChartSymbol && symbol && symbol !== '—') dispatch(setSelectedSymbol(symbol));
  }, [currentStrategy?.symbol, dispatch, marketStatus, requestedChartSymbol, selectedSymbol]);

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

  const handleOpenPositionDetail = useCallback(() => {
    setPositionRefreshRevision(revision=>revision+1);
  }, []);

  const latestProtectionTargets = useRef(exitOverlayTargets);
  latestProtectionTargets.current = exitOverlayTargets;
  const savingProtection = useRef(new Set<string>());
  const savePositionProtection = useCallback(async (
    position: PositionItem, row: StrategyPositionExitSummary, field: PositionExitField, price: number
  ) => {
    const account = positionExitScope?.brokerAccountId;
    const accessToken = getToken();
    const sameScope = () => currentPositionScope.current === positionScopeKey;
    const exact = () => sameScope() &&
      latestProtectionTargets.current[positionExitTargetKey(position)]?.strategyPositions?.find(candidate =>
        candidate.position_id === row.position_id && candidate.owner_id === row.owner_id &&
        candidate.position_opened_at === row.position_opened_at && candidate.contract_id === row.contract_id &&
        candidate.price_editable === true);
    const contractId = position.contractId;
    if (!positionScopeKey || !account || !accessToken || contractId == null ||
        row.contract_id!==contractId || !exact())
      throw new Error(t('dashboard.positions.protection_unavailable'));
    if (!Number.isFinite(price) || price <= 0) throw new Error(t('dashboard.positions.protection_positive_price'));
    const instrument = symbols.find(item=>item.symbol===position.localSymbol) ?? symbols.find(item=>item.symbol===position.symbol);
    const tick = resolveTickSize(position.symbol, instrument?.tickSize ?? (position.secType === 'STK' ? .01 : null));
    if (tick && Number.isFinite(tick) && Math.abs(price-Math.round(price/tick)*tick)>1e-8)
      throw new Error(t('dashboard.positions.protection_invalid_tick',{tick}));
    const key = JSON.stringify([positionScopeKey,row.position_id,field]);
    if (savingProtection.current.has(key)) throw new Error(t('dashboard.positions.protection_in_flight'));
    savingProtection.current.add(key);
    try {
      const receipt = await updatePositionExitLevel(accessToken, account, {
        symbol: position.symbol, contract_id: contractId, position_id: row.position_id, field, price
      });
      // A save receipt is separate from confirmed protection readback.
      if (!exact()) throw new Error(t('dashboard.positions.protection_unavailable'));
      if (receipt.position_id !== row.position_id ||
          receipt.field !== field || !Number.isFinite(receipt.desired_price))
        throw new Error(t('dashboard.positions.protection_verification_required'));
      // Existing Risk rules may tighten a trailing stop. Don't silently mark a
      // different price as the user's requested change.
      if (Math.abs(receipt.desired_price-price)>1e-8)
        throw new Error(t('dashboard.positions.protection_risk_adjusted',{price:receipt.desired_price}));
      return receipt.desired_price;
    } catch (reason) {
      const errors:Record<string,string> = {
        position_lifecycle_closed:'protection_unavailable',
        position_account_changed:'protection_unavailable',
        position_protection_edit_not_allowed:'protection_unavailable',
        position_quantity_changed:'protection_position_changed',
        position_protection_ownership_unavailable:'protection_ownership_unavailable',
        position_protection_single_manual_lifecycle_required:'protection_ownership_unavailable',
        fresh_position_market_price_required:'protection_market_unavailable',
        exit_level_on_wrong_side_of_market:'protection_wrong_market_side',
      };
      const message=reason instanceof Error ? reason.message : '';
      if (Object.prototype.hasOwnProperty.call(errors,message))
        throw new Error(t('dashboard.positions.'+errors[message]));
      throw reason;
    } finally {
      savingProtection.current.delete(key);
      if (currentPositionScope.current===positionScopeKey) setPositionRefreshRevision(revision=>revision+1);
    }
  }, [getToken, positionExitScope?.brokerAccountId, positionScopeKey, symbols, t]);

  const pendingExitLevelEdits = useRef(new Map<string, { price: number }>());
  const handleChangeExitLevel = useCallback(async (
    row: StrategyPositionExitSummary, field: PositionExitField, price: number
  ) => {
    if (!selectedPosition || !positionScopeKey) return;
    const key = JSON.stringify([positionScopeKey,row.position_id,field]);
    const pending = pendingExitLevelEdits.current.get(key);
    if (pending) { pending.price = price; return; }
    const edit = { price };
    pendingExitLevelEdits.current.set(key, edit);
    try {
      let submittedPrice: number;
      do {
        submittedPrice = edit.price;
        try {
          await savePositionProtection(selectedPosition,row,field,submittedPrice);
        } catch (reason) {
          if (currentPositionScope.current === positionScopeKey)
            dispatch(addToast({ message: reason instanceof Error ? reason.message : t('dashboard.positions.protection_edit_failed'), variant: 'error' }));
        }
      } while (edit.price !== submittedPrice && currentPositionScope.current === positionScopeKey);
    } finally {
      pendingExitLevelEdits.current.delete(key);
    }
  }, [dispatch, positionScopeKey, savePositionProtection, selectedPosition, t]);

  const handleOpenExitEngineDetails = useCallback(() => {
    window.location.assign('/exit-engine');
  }, []);

  const handleExitItemsChange = useCallback((items: ExitOverlayItem[]) => {
    if (!positionScopeKey || currentPositionScope.current!==positionScopeKey) return;
    setExitSource(current => {
      const targets = mergeExitOverlayItems({}, {}, items).targets;
      return current?.key===positionScopeKey && sameExitOverlayTargets(current.targets, targets) ? current : { key: positionScopeKey, targets };
    });
  }, [positionScopeKey]);

  const blotterDeploymentId=blotterScope==='strategy'?currentStrategy?.deployment.deploymentId:null;
  useEffect(()=>{
    if(accountStatus!=='succeeded'||!scopeKey||!['overview','orders','fills'].includes(blotterTab))return;
    const deploymentId=blotterDeploymentId;
    if(blotterScope==='strategy'&&deploymentId==null)return;
    dispatch(setOrderPanelFilters({scope:blotterTab==='fills'?'all':'active',symbol:'',strategy:'',status:blotterTab==='fills'?['filled']:[],deploymentId}));
    void dispatch(fetchOrders({page:1,pageSize:DASHBOARD_ORDERS_PAGE_SIZE}));
  },[accountStatus,blotterTab,blotterScope,blotterDeploymentId,dispatch,scopeKey]);
  const scopedPositionCount=blotterScope==='account'?displayedPositions.filter(p=>p.quantity!==0).length:
    new Set(Object.values(exitOverlayTargets).flatMap(target=>target.strategyPositions??[]).filter(row=>row.deployment_id===currentStrategy?.deployment.deploymentId&&row.position_qty!==0).map(row=>row.position_id)).size;

  const handleOpenOrderEntry = useCallback(() => {
    if (ordersState.submitStatus === 'succeeded') dispatch(resetOrderCreation());
    setOrderEntrySymbol(selectedSymbol ?? symbols[0]?.symbol ?? '');
    setOrderEntryOpen(true);
  }, [dispatch, ordersState.submitStatus, selectedSymbol, symbols]);

  const handleCloseOrderEntry = useCallback(() => {
    setOrderEntryOpen(false);
  }, []);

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

  const riskEditorRequest = useRef(0);
  useEffect(() => {
    const accessToken = getToken();
    if (!scopeKey || !accessToken) return;
    let current = true;
    const request = riskEditorRequest.current;
    void fetchRiskRules(accessToken).then(response => {
      if (current && request === riskEditorRequest.current) {
        dispatch(setRiskRules(mapRiskRules(response.items ?? [], undefined)));
      }
    }).catch(() => {
      // Opening the editor retries the read and reports any error there.
    });
    return () => { current = false; };
  }, [dispatch, getToken, scopeKey]);

  const handleConfigureRiskRule = useCallback(
    async (position: typeof positions[number]) => {
      const latestPosition = positions.find(item => item.id === position.id && item.accountId === position.accountId) ?? position;
      dispatch(resetRiskRuleSave());
      const request = ++riskEditorRequest.current;
      const accessToken = getToken();
      if (!accessToken) return;
      let loadedRules: RiskRuleItem[];
      try {
        const response = await fetchRiskRules(accessToken);
        if (request !== riskEditorRequest.current || !getToken() || currentPositionScope.current !== positionScopeKey) return;
        loadedRules = mapRiskRules(response.items ?? [], undefined);
        dispatch(setRiskRules(loadedRules));
      } catch (reason) {
        dispatch(addToast({message: reason instanceof Error ? reason.message : wt("无法读取当前风控配置"), variant:'error'}));
        return;
      }
      const symbol = latestPosition.symbol.trim().toUpperCase();
      const existingRule = loadedRules.find(rule => rule.symbol?.trim().toUpperCase() === symbol) ?? null;
      const computed = computeRiskTargets({
        symbol: latestPosition.symbol,
        avgPrice: latestPosition.avgPrice,
        direction: latestPosition.direction
      });

      setRiskRuleContext({
        symbol: latestPosition.symbol,
        positionKey: positionExitTargetKey(latestPosition),
        positionScopeKey,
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
      setPositionRefreshRevision(revision => revision + 1);
    },
    [dispatch, getToken, positionScopeKey, positions]
  );

  const handleCloseRiskRuleEditor = useCallback(() => {
    riskEditorRequest.current += 1;
    setRiskRuleEditorOpen(false);
    setEditingRiskRule(null);
    setRiskRuleDraft(null);
    setRiskRuleContext(null);
    dispatch(resetRiskRuleSave());
  }, [dispatch]);

  const riskEditorPositions = riskRuleContext?.positionKey && riskRuleContext.positionScopeKey === positionScopeKey
    ? exitOverlayTargets[riskRuleContext.positionKey]?.strategyPositions : undefined;
  const riskEditorPosition = riskEditorPositions?.length === 1 ? riskEditorPositions[0] : undefined;

  const handleSubmitRiskRule = useCallback(
    (payload: SaveRiskRuleArgs) => {
      const positionKey = riskRuleContext?.positionKey;
      const request = riskEditorRequest.current;
      void dispatch(saveRiskRule(payload)).then(result => {
        if (!positionKey || riskEditorRequest.current !== request ||
            currentPositionScope.current !== positionScopeKey || !saveRiskRule.fulfilled.match(result)) return;
        const rule = result.payload;
        setSavedRiskReference(rule.type === 'fixed' && !rule.enabled
          ? { positionKey, positionScopeKey, sessionScope: scopeKey, ruleId: rule.id }
          : null);
      });
    },
    [dispatch, positionScopeKey, riskRuleContext, scopeKey]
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
        accountId: target.accountId,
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


  return (
    <div className={styles.page}>
      {accountWarning ? (
        <div className={styles.accountWarningBanner} role="status">
          {t('dashboard.account_warning_prefix')}{accountWarning}
        </div>
      ) : null}
      <div ref={workbenchRef} className={styles.workbench} data-inspector={inspectorOpen} data-copilot={copilotOpen&&copilotEnabled} data-rail-minimized={railMinimized} data-blotter-minimized={blotterMinimized} style={{'--ati-rail-width':`${railWidth}px`,'--ati-blotter-height':`${blotterHeight}px`} as CSSProperties}>
        <aside className={styles.strategyRail} aria-label={wt("策略与扫描器")}>
          <header className={styles.panelHeading}><span hidden={railMinimized}>{wt('策略与扫描器')}</span><button type="button" className={styles.iconButton} aria-label={railMinimized?wt('恢复策略列表'):wt('最小化策略列表')} title={railMinimized?wt('恢复策略列表'):wt('最小化策略列表')} aria-expanded={!railMinimized} onClick={()=>setRailMinimized(v=>!v)}><WorkspaceIcon name={railMinimized?'strategies':'minimize'} size={16}/></button></header>
          <div className={styles.railContent} hidden={railMinimized}>
          <Suspense fallback={<LoadingIndicator message={t('common.loading')} />}>
            <SpecStrategiesPanel
              compact selectedId={currentStrategy?.deployment.deploymentId}
              positions={verifiedScopePositions} exitTargets={exitOverlayTargets}
              detailRequest={strategyDetailRequest}
              detailTab={strategyDetailTab}
              onSelect={(strategy) => {
                setCurrentStrategy(strategy);
                if (!chartLocked && strategy.symbol !== '—') {
                  handleSelectSymbol(strategy.symbol);
                  const timeframe = strategy.deployment.subscriptionBindings.find((binding) => binding.timeframe)?.timeframe;
                  if (typeof timeframe === 'string') handleTimeframeChange(timeframe);
                }
              }}
              onSelectionUpdated={setCurrentStrategy}
            />
          </Suspense>
          </div>
          {!railMinimized?<PanelResizeHandle axis="x" label={wt('调整策略列表宽度')} value={railWidth} min={200} max={480} onChange={setRailWidth}/>:null}
        </aside>
        <section data-chart-workspace ref={chartWorkspaceRef} className={styles.chartWorkspace} aria-label={wt("行情工作区")}>
          <div className={styles.workspaceBar}>
            <WatchlistChartTabs groups={watchlistGroups} selectedSymbol={effectiveSymbol} onSelect={handleSelectSymbol} onManage={()=>setWatchlistOpen(true)}/>
            <div className={styles.toolbar}>
              <div className={styles.symbolPicker}><SymbolCombobox value={effectiveSymbol} symbols={symbols} onChange={handleSelectSymbol}/></div>
              <button type="button" className={styles.iconButton} aria-label={inspectorOpen?wt('收起详情栏'):wt('显示详情栏')} aria-pressed={inspectorOpen} onClick={()=>setInspectorOpen(value=>!value)}><WorkspaceIcon name="eye" size={15}/></button>
              {!monitorActive?<button type="button" className={styles.secondaryButton} onClick={handleToggleMonitor}>{wt('打开行情')}</button>:null}
            </div>
          </div>
          <div data-chart-grid className={styles.chartGrid} data-count={chartCount}>
          {monitorActive ? (
            <div id="market-monitor" className={styles.panelSlot}>

                <Suspense fallback={null}>
                  <MarketMonitorPanel viewportHeight={workspaceChartHeight}
                    workspaceControls={<div className={styles.chartTools}>
                      <button type="button" className={styles.followButton} aria-pressed={chartLocked} onClick={()=>setChartLocked(value=>!value)} title={wt('锁定后切换策略不改变当前图表')}>{chartLocked?wt('已锁定图表'):wt('跟随当前策略')}</button>
                      <div className={styles.layoutButtons} role="group" aria-label={wt('图表布局')}>{([1,2,4] as const).map(count=><button key={count} type="button" aria-label={wt('图表数量',{count})} title={wt('图表数量',{count})} aria-pressed={chartCount===count} onClick={()=>setChartCount(count)}><span className={styles.layoutIcon} data-count={count}>{Array.from({length:count},(_,i)=><i key={i}/>)}</span></button>)}</div>
                    </div>}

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
                    authToken={token}
                    builtinIndicators={builtinIndicators}
                    builtinIndicatorsError={builtinIndicatorsError}


                    position={selectedPosition}
                    riskRule={inlineRiskRule}
                    showDisabledRiskReference={showDisabledRiskReference}
                    riskRuleSaving={riskRuleSaveStatus === 'loading'}
                    lastSavedRuleId={riskState.lastSavedRuleId}
                    onSymbolChange={handleSelectSymbol}
                    onTimeframeChange={handleTimeframeChange}
                    onRefresh={handleRefreshMonitor}
                    onLoadEarlier={handleLoadEarlier}
                    onLoadLater={handleLoadLater}
                    loadingEarlier={marketHistory.earlierStatus === 'loading'}
                    initialHistoryLoading={!chartViewportMeasured || marketHistory.initialStatus === 'loading' || marketHistory.initialStatus === 'measuring'}
                    historyEarlierStatus={marketHistory.earlierStatus}
                    historyBoundaryReason={marketHistory.boundaryReason}
                    historyError={marketHistory.error ?? (marketStatus === 'failed' ? marketError : null)}
                    onChartViewportWidthChange={handleChartViewportWidthChange}
                    onSaveRiskRule={handleSubmitRiskRule}
                    onToggleRiskRule={handleToggleInlineRiskRule}
                    onRetryConnection={handleRetryRealtimeConnection}
                    exitTarget={selectedExitTarget}
                    onChangeExitLevel={activeBrokerProfile?.brokerAccountId && token ? handleChangeExitLevel : undefined}
                  />
                </Suspense>

            </div>
          ) : null}

          {monitorActive && chartCount > 1 ? Array.from({length: chartCount - 1}, (_, index) => <LiveChartPane fitViewport key={index} initialSymbol={effectiveSymbol} symbols={symbols} height={workspaceChartHeight} />) : null}
          </div>
          {!monitorActive ? <div className={styles.empty}>{wt("行情已收起。打开后读取当前品种并订阅实时推送。")}</div> : null}
        </section>
        <div className={styles.strategyInspectorSlot}><StrategyInspector strategy={currentStrategy} positions={displayedPositions} orders={orders}
          onOpenDetail={(target='overview') => {setStrategyDetailTab(target);setStrategyDetailRequest(value=>value+1);}} /></div>
        <WorkbenchBlotter minimized={blotterMinimized} onToggleMinimized={()=>setBlotterMinimized(v=>!v)} resizeHandle={<PanelResizeHandle axis="y" reverse label={wt('调整持仓面板高度')} value={blotterHeight} min={80} max={blotterMaximum} onChange={setBlotterHeight}/>} tab={blotterTab} onTabChange={setBlotterTab} scope={blotterScope} onScopeChange={setBlotterScope}
          deploymentId={currentStrategy?.deployment.deploymentId} strategyName={currentStrategy?.displayName}
          positionsCount={scopedPositionCount} ordersCount={ordersState.total} ordersPage={ordersState.page} ordersHasNext={ordersState.hasNext}
          onOrdersPage={page=>void dispatch(fetchOrders({page,pageSize:DASHBOARD_ORDERS_PAGE_SIZE}))}
          ordersLoading={ordersState.status==='loading'} ordersError={ordersState.error}
          onCreateOrder={handleOpenOrderEntry}
          positions={
              <PositionsPanel compact exactExitTargets
                onOpenPositionDetail={handleOpenPositionDetail}
                positions={displayedPositions.filter(position=>position.quantity!==0)}
                deploymentId={blotterScope==='strategy'?currentStrategy?.deployment.deploymentId:null}
                positionAccounts={positionAccountOptions}
                selectedPositionAccountId={selectedPositionAccountId}
                onSelectPositionAccount={supportsMultiAccount ? setSelectedPositionAccountId : undefined}
                symbols={symbols}
                exitTargets={exitOverlayTargets}
                exitAtrValues={exitAtrValues}
                onSelectSymbol={handleSelectSymbol}
                onConfigureRiskRule={handleConfigureRiskRule}
                onQuickClosePosition={blotterScope==='account' ? handleQuickClosePosition : undefined}
                onQuickReversePosition={handleQuickReversePosition}
                quickCloseStatus={positionCloseStatus}
                quickCloseError={positionCloseError}
                quickReverseStatus={positionReverseStatus}
                quickReverseError={positionReverseError}
              />
          }
          orders={<OrdersPanel compact orders={orders} deploymentNames={orderDeploymentNames} onSelectSymbol={handleSelectSymbol} onViewDetail={handleViewOrderDetail} onCancel={handleCancelOrder} onCreateOrder={handleOpenOrderEntry}/>}
        />
        <CopilotDock id="dashboard-copilot" open={copilotEnabled&&copilotOpen} onClose={closeCopilot} className={styles.copilotDock}>
          <CopilotConversation scope={copilotScope} embedded followChart/>
        </CopilotDock>
      </div>
      <Modal open={watchlistOpen} onClose={()=>setWatchlistOpen(false)} title={wt('管理自选列表')} size="lg">
        {watchlistOpen?<PositionsPanel watchlistOnly positions={[]} symbols={symbols} onSelectSymbol={symbol=>{handleSelectSymbol(symbol);setWatchlistOpen(false);}} onConfigureRiskRule={handleConfigureRiskRule}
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
        />:null}
      </Modal>
      {/* Asset exit prices come from the SPEC runtime. */}
      {token && positionScopeKey && accountStatus==='succeeded' ? (
        <Suspense fallback={null}>
          <ExitEngineCompactPanel
            key={positionScopeKey}
            hidden
            token={token}
            sessionScope={positionScopeKey}
            positionRefreshRevision={positionRefreshRevision}
            tokenProvider={getToken}
            onOpenDetails={handleOpenExitEngineDetails}
            onSelectSymbol={handleSelectSymbol}
            onItemsChange={handleExitItemsChange}
          />
        </Suspense>
      ) : null}
      <Suspense fallback={null}>
        <OrderEntryModal
            open={orderEntryOpen}
            symbols={orderEntrySymbols}
            defaultSymbol={orderEntrySymbol || effectiveSymbol || orderEntrySymbols[0]?.symbol}
            submitting={orderCreationStatus === 'loading'}
            error={orderCreationError}
            onSubmit={handleSubmitOrder}
            onClose={handleCloseOrderEntry}
          />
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
            fixedTrailControl={riskRuleContext?.symbol ? (
              <PositionTrailControl key={`${positionScopeKey}/${riskEditorPosition?.position_id}`}
                symbol={riskRuleContext.symbol} position={riskEditorPosition}
                account={positionExitScope?.brokerAccountId}
                getToken={() => currentPositionScope.current === riskRuleContext.positionScopeKey ? getToken() : null}
                refresh={handleOpenPositionDetail} />
            ) : null}
            submitting={riskRuleSaveStatus === 'loading'}
            error={riskRuleSaveError}
            onSubmit={handleSubmitRiskRule}
            onClose={handleCloseRiskRuleEditor}
          />
        ) : null}


      </Suspense>
    </div>
  );
}

function AuthenticatedDashboardPage() {
  const { scopeKey } = useAuthenticatedScope();
  return <DashboardPage key={scopeKey ?? 'signed-out'} />;
}

export default AuthenticatedDashboardPage;




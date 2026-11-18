import StrategyIdentity from '@components/strategy/StrategyIdentity';
import { dailyMetricsIssueCodes } from '@services/specApi';
import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { useAuthenticatedScope } from '../../../hooks/useAuthenticatedScope';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent } from 'react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import PanelCard from './PanelCard';
import FocusedStrategyWorkspace from '../../workbench/FocusedStrategyWorkspace';
import WorkspaceIcon from '../../workbench/WorkspaceIcon';
import AppErrorBoundary from '@components/layout/AppErrorBoundary';
import {
  fetchSpecDeployments,
  mapSpecDeploymentSummary,
  startSpecDeployment,
  stopSpecDeployment,
  updateSpecDeployment,
  SpecApiError,
  type SpecRuntimeEventSummary,
  type SpecRuntimeLogGroupsResponse,
  type SpecDeploymentSummary
} from '@services/specApi';
import { clearTradingMetrics, readTradingMetrics, readTradingSnapshot, updateTradingMetric, updateTradingSnapshot } from '@services/tradingSnapshots';
import { subscribeWebSocket } from '@services/websocketHub';
import { useTranslation } from '@i18n';
import styles from './SpecStrategiesPanel.module.css';
import { describeExitSignalObservation } from '@utils/exitSignalObservation';
import { resolveSpecStrategyAlert, specSubscriptionHealth } from '@utils/specStrategyHealth';
import { StrategyAlertIcon } from '@components/modals/SpecStrategyAlert';
import { today } from '@features/reports/PeriodNavigator';
import {strategyCardPosition, strategyCardSymbol} from '../strategyCardMetrics';
import type {PositionItem} from '../types';
import type {ExitOverlayTarget} from '@pages/dashboardExitTargets';

const SpecStrategyDetailModal = lazy(() => import('@components/modals/SpecStrategyDetailModal'));
const MlSpecStrategyDetailModal = lazy(() => import('@components/modals/MlSpecStrategyDetailModal'));
const SpecPerformanceModal = lazy(() => import('./SpecPerformanceModal'));

export type SpecStrategyCardView = {
  deployment: SpecDeploymentSummary;
  packageSummary: null;
  displayName: string;
  symbol: string;
  status: 'running' | 'stopped' | 'starting' | 'error';
  orderKeys: string[];
  tradingDate?: string | null;
  dailyPnl?: number | null;
  dailyTrades?: number | null;
  metricsError?: string | null;
  qualityIssueCodes?: string[];
};

type SpecRuntimeLogGroups = SpecRuntimeLogGroupsResponse;

type CardLogTone = 'neutral' | 'success' | 'warning' | 'error' | 'info';

type CardLogSummary = {
  label: string;
  message?: string | null;
  timestamp?: string | null;
  tone: CardLogTone;
};

type SpecDailyMetrics = {
  tradingDate?: string | null;
  dailyPnl: number | null;
  dailyTrades: number | null;
  qualityIssueCodes?: string[];
};

const ProLockIcon = () => {
  const { t } = useTranslation();
  return (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-label={t('topbar.locked.requires_pro')} role="img">
    <path d="M4.5 7V5.2a3.5 3.5 0 0 1 7 0V7M3.2 7h9.6v7H3.2zM8 10v1.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
  );
};

const formatDailyPnl = (value: number | null): string => {
  if (value === null || Number.isNaN(value)) {
    return '—';
  }
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
};

const formatDailyTrades = (value: number | null): string => {
  if (value === null || Number.isNaN(value)) {
    return '—';
  }
  return String(value);
};

const mapRuntimeLogGroups = (value: unknown): SpecRuntimeLogGroups | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const readGroup = (key: keyof SpecRuntimeLogGroups): SpecRuntimeEventSummary[] =>
    Array.isArray(record[key]) ? (record[key] as SpecRuntimeEventSummary[]) : [];
  return {
    subscription: readGroup('subscription'),
    processing: readGroup('processing'),
    signal: readGroup('signal'),
    risk: readGroup('risk'),
    order: readGroup('order')
  };
};

const formatTimestamp = (value?: string | null): string => {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
};

const hasFreshHeartbeat = (value?: string | null, maxAgeMs = 90_000): boolean => {
  if (!value) {
    return false;
  }
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) {
    return false;
  }
  return Date.now() - timestamp <= maxAgeMs;
};

const normalizeOrderKey = (value: string | null | undefined): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  return normalized || null;
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const asString = (value: unknown): string | null => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
};

const formatDurationCompact = (value: number | null | undefined): string | null => {
  if (value == null || !Number.isFinite(value)) {
    return null;
  }
  const seconds = Math.max(0, Math.round(value));
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const remainderSeconds = seconds % 60;
  if (minutes < 60) {
    return remainderSeconds > 0 ? `${minutes}m ${remainderSeconds}s` : `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  const remainderMinutes = minutes % 60;
  return remainderMinutes > 0 ? `${hours}h ${remainderMinutes}m` : `${hours}h`;
};

const eventToneForLabel = (label: string | null | undefined): CardLogTone => {
  const normalized = (label ?? '').trim().toLowerCase();
  if (!normalized) return 'neutral';
  if (/(blocked|reject|denied|fail|error|stop)/.test(normalized)) return 'error';
  if (/^(hold|skip|skipped|no_signal)$/.test(normalized)) return 'neutral';
  if (/(warn|guard|pending)/.test(normalized)) return 'warning';
  if (/(permit|allow|pass|buy|sell|long|short|ok|success)/.test(normalized)) return 'success';
  return 'info';
};

const stripLeadingLabel = (message: string | null, label: string): string | null => {
  if (!message) {
    return null;
  }
  const pattern = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b[:\\s-]*`, 'i');
  const stripped = message.trim().replace(pattern, '').trim();
  return stripped || message;
};

const summarizeRuntimeEvent = (
  event: SpecRuntimeEventSummary | null | undefined,
  kind: 'risk' | 'signal'
): CardLogSummary | null => {
  if (!event) {
    return null;
  }
  const observation = kind === 'signal' ? describeExitSignalObservation(event) : null;
  if (observation) return {...observation, timestamp: event.occurredAt ?? null, tone: 'info'};
  const payload = asRecord(event.payload) ?? {};
  const decision = asRecord(payload.decision) ?? {};
  const summary = asRecord(payload.summary) ?? {};
  const label =
    asString(
      (kind === 'risk' ? payload.riskDecision : null) ??
        payload.status ??
        payload.result ??
        payload.action ??
        payload.signalAction ??
        payload.signal_action ??
        payload.side ??
        decision.action ??
        decision.status ??
        summary.action ??
        summary.status
    ) ??
    (kind === 'risk' ? event.severity : event.eventName);
  const message =
    asString(
      payload.reason ??
        payload.statusReason ??
        payload.status_reason ??
        payload.message ??
        decision.reason ??
        summary.reason ??
        summary.message
    ) ??
    (kind === 'signal' ? stripLeadingLabel(event.eventName, label) : null);
  return {
    label: label.toUpperCase(),
    message,
    timestamp: event.occurredAt ?? null,
    tone: eventToneForLabel(label)
  };
};

export type StrategyDetailTarget = 'overview' | 'events' | 'configuration';

interface SpecStrategiesPanelProps {
  positions?: PositionItem[];
  exitTargets?: Record<string, ExitOverlayTarget>;
  reloadRequest?: number;
  onChart?: (symbol: string) => void;
  compact?: boolean;
  focused?: boolean;
  table?: boolean;
  packageIds?: number[];
  onManage?: () => void;
  selectedId?: number;
  detailRequest?: number;
  detailTab?: StrategyDetailTarget;
  onSelect?: (strategy: SpecStrategyCardView) => void;
  onSelectionUpdated?: (strategy: SpecStrategyCardView | null) => void;
}

const noPositions: PositionItem[] = [];
const noExitTargets: Record<string, ExitOverlayTarget> = {};

const upsertDeployment = (rows: SpecDeploymentSummary[], deployment: SpecDeploymentSummary) => {
  if (!rows.some(row => row.deploymentId === deployment.deploymentId)) return [...rows, deployment];
  return rows.map(row => row.deploymentId === deployment.deploymentId ? deployment : row);
};

function SpecStrategiesPanel({ positions = noPositions, exitTargets = noExitTargets, compact = false, focused = false, table = false, packageIds, onManage, selectedId, detailRequest = 0, detailTab = 'overview', onSelect, onSelectionUpdated, reloadRequest = 0, onChart }: SpecStrategiesPanelProps) {
  useWorkbenchLocale();
  const [initialDetailTab, setInitialDetailTab] = useState<StrategyDetailTarget>('overview');
  const { t } = useTranslation();
  const navigate = useNavigate();
  const reportsLocked = false;
  const { scopeKey, getToken } = useAuthenticatedScope();
  const [deployments, setDeployments] = useState<SpecDeploymentSummary[]>([]);
  const [statusScope, setStatusScope] = useState<'running' | 'all' | 'stopped' | 'attention'>(compact || focused || table ? 'all' : 'running');
  const [tablePage,setTablePage]=useState(1);
  const [search, setSearch] = useState('');
  const [focusId, setFocusId] = useState<number | null>(null);
  const handledDetailRequest = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);
  const [metricsRevision, setMetricsRevision] = useState(0);
  const [busyDeploymentIds, setBusyDeploymentIds] = useState<ReadonlySet<number>>(new Set());
  const inFlightOperations = useRef(new Set<number>());
  const [selectedDeploymentId, setSelectedDeploymentId] = useState<number | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [performanceOpen, setPerformanceOpen] = useState(false);
  const [runtimeLogGroupsByDeploymentId, setRuntimeLogGroupsByDeploymentId] = useState<Record<number, SpecRuntimeLogGroups | null>>({});
  const lastMetricUpdate = useRef<Record<number,string>>({});
  const metricRevisions = useRef<Record<number, number>>({});
  const runtimeRevisions = useRef<Record<number, number>>({});
  const logRevisions = useRef<Record<number, number>>({});
  const refreshRequest = useRef(0);
  const [dailyMetricsByDeploymentId, setDailyMetricsByDeploymentId] = useState<
    Record<number, SpecDailyMetrics>
  >({});

  const lastReload = useRef(reloadRequest);
  const refresh = useCallback(async (force = false) => {
    const accessToken = getToken();
    if (!accessToken || !scopeKey) {
      return;
    }
    const request = ++refreshRequest.current;
    const revisionsAtStart = { ...runtimeRevisions.current };
    const logsAtStart = { ...logRevisions.current };
    let nextDeployments: SpecDeploymentSummary[];
    try {
      nextDeployments = await readTradingSnapshot(scopeKey, 'deployments', () => fetchSpecDeployments(accessToken), force);
    } catch (error) {
      if (!getToken() || request !== refreshRequest.current) return;
      throw error;
    }
    if (!getToken() || request !== refreshRequest.current) return;
    if (force) clearTradingMetrics(scopeKey);
    setDeployments((current) => {
      const newer = new Map(current.filter((item) =>
        runtimeRevisions.current[item.deploymentId] !== revisionsAtStart[item.deploymentId]
      ).map((item) => [item.deploymentId, item]));
      const merged = nextDeployments.map((item) => {
        const pushed = newer.get(item.deploymentId);
        newer.delete(item.deploymentId);
        return pushed ?? item;
      });
      return [...merged, ...newer.values()];
    });
    setMetricsRevision((revision) => revision + 1);
    setRuntimeLogGroupsByDeploymentId((current) => {
      const next = { ...current };
      nextDeployments.forEach((deployment) => {
        if (logRevisions.current[deployment.deploymentId] !== logsAtStart[deployment.deploymentId]) return;
        const runtimeLogGroups = mapRuntimeLogGroups(deployment.runtimeLogGroups);
        if (runtimeLogGroups) {
          next[deployment.deploymentId] = runtimeLogGroups;
        }
      });
      return next;
    });
    setError(null);
  }, [getToken, scopeKey]);

  useEffect(() => {
    if (!scopeKey) {
      return;
    }
    const force = lastReload.current !== reloadRequest;
    lastReload.current = reloadRequest;
    void refresh(force).catch((nextError) => {
      setError(nextError instanceof Error ? nextError.message : t('spec_panel.errors.load'));
    });
  }, [refresh, t, scopeKey, reloadRequest]);

  useEffect(() => {
    if (!scopeKey) {
      return;
    }
    const runtimeTopic = 'strategy_spec.runtime';
    const subscriptionStatusTopic = 'strategy_spec.subscription_status';
    const dailyMetricsTopic = 'strategy_spec.metrics';
    const topics = [runtimeTopic, subscriptionStatusTopic, dailyMetricsTopic];
    let active = true;
    let subscribed = false;
    let opened = false;
    const subscription = subscribeWebSocket({
      name: 'spec-strategies-panel',
      path: '/ws/events',
      tokenProvider: getToken,
      onOpen: () => {
        if (!active) return;
        subscribed = subscription.send({ action: 'subscribe', topics });
        if (opened) void refresh(true).catch(() => undefined);
        opened = true;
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
        if (envelope.type !== 'event' || !topics.includes(String(envelope.event ?? ''))) {
          return;
        }
        const payload =
          envelope.payload && typeof envelope.payload === 'object' && !Array.isArray(envelope.payload)
            ? (envelope.payload as Record<string, unknown>)
            : null;
        if (!active || !payload) {
          return;
        }
        if (envelope.event === dailyMetricsTopic) {
          if (payload.tradingDate && payload.tradingDate !== today()) return;
          const deploymentId = Number(payload.deploymentId ?? payload.deployment_id);
          const rawPnl = payload.dailyPnl ?? payload.daily_pnl;
          const dailyPnl = rawPnl == null ? null : Number(rawPnl);
          const quality = payload.quality as {status?: string} | undefined;
          const rawTrades = payload.dailyTrades ?? payload.daily_trades;
          const dailyTrades = rawTrades == null || quality?.status === 'INCOMPLETE' ? null : Number(rawTrades);
          if (
            Number.isInteger(deploymentId) &&
            deploymentId > 0 &&
            (dailyPnl === null || Number.isFinite(dailyPnl)) &&
            (dailyTrades === null || Number.isFinite(dailyTrades))
          ) {
            const updatedAt = String(payload.updatedAt ?? '');
            if (updatedAt && updatedAt < (lastMetricUpdate.current[deploymentId] ?? '')) return;
            if (updatedAt) lastMetricUpdate.current[deploymentId] = updatedAt;
            metricRevisions.current[deploymentId] = (metricRevisions.current[deploymentId] ?? 0) + 1;
            const metric = { deploymentId, tradingDate: typeof payload.tradingDate === 'string' ? payload.tradingDate : undefined,
              dailyPnl, dailyTrades: dailyTrades === null ? null : Math.round(dailyTrades), qualityIssueCodes: dailyMetricsIssueCodes(payload.quality) };
            updateTradingMetric(scopeKey, today(), metric);
            setMetricsError(null);
            setDailyMetricsByDeploymentId((current) => ({
              ...current,
              [deploymentId]: metric
            }));
          }
          return;
        }
        if (envelope.event === subscriptionStatusTopic) {
          const deploymentIdRaw = payload.deploymentId ?? payload.deployment_id;
          const deploymentId =
            typeof deploymentIdRaw === 'number'
              ? deploymentIdRaw
              : typeof deploymentIdRaw === 'string' && deploymentIdRaw.trim()
                ? Number(deploymentIdRaw)
                : NaN;
          const runtimeLogGroups = mapRuntimeLogGroups(payload.runtimeLogGroups);
          if (Number.isFinite(deploymentId) && runtimeLogGroups) {
            logRevisions.current[deploymentId] = (logRevisions.current[deploymentId] ?? 0) + 1;
            setRuntimeLogGroupsByDeploymentId((current) => ({
              ...current,
              [deploymentId]: runtimeLogGroups
            }));
          }
          return;
        }
        const updated = mapSpecDeploymentSummary(payload?.deployment);
        if (!active || !updated) {
          return;
        }
        const runtimeLogGroups = mapRuntimeLogGroups(payload?.runtimeLogGroups);
        runtimeRevisions.current[updated.deploymentId] = (runtimeRevisions.current[updated.deploymentId] ?? 0) + 1;
        updateTradingSnapshot<SpecDeploymentSummary[]>(scopeKey, 'deployments', current => current && upsertDeployment(current, updated));
        setDeployments(current => upsertDeployment(current, updated));
        if (runtimeLogGroups) {
          logRevisions.current[updated.deploymentId] = (logRevisions.current[updated.deploymentId] ?? 0) + 1;
          setRuntimeLogGroupsByDeploymentId((current) => ({
            ...current,
            [updated.deploymentId]: runtimeLogGroups
          }));
        }
      }
    });
    return () => {
      active = false;
      if (subscribed) {
        subscription.send({ action: 'unsubscribe', topics });
      }
      subscription.dispose();
    };
  }, [refresh, scopeKey, getToken]);

  const specStrategies = useMemo<SpecStrategyCardView[]>(() => {
    return deployments.filter(deployment => !packageIds || packageIds.includes(deployment.packageId)).map((deployment) => {
      const displayName =
        deployment.packageName?.trim() || deployment.packageKey || `SPEC #${deployment.deploymentId}`;
      const symbol = strategyCardSymbol(deployment) === '—'
        ? strategyCardPosition(deployment.deploymentId, positions, exitTargets).symbol ?? '—'
        : strategyCardSymbol(deployment);
      const orderKeys = [
        displayName,
        deployment.packageKey
      ]
        .map((item) => normalizeOrderKey(item ?? null))
        .filter((item): item is string => Boolean(item));
      return {
        deployment: {...deployment, runtimeLogGroups: runtimeLogGroupsByDeploymentId[deployment.deploymentId] ?? deployment.runtimeLogGroups},
        ...dailyMetricsByDeploymentId[deployment.deploymentId],
        metricsError,
        displayName,
        symbol,
        status:
          deployment.status === 'running'
            ? 'running'
            : deployment.status === 'draft'
            ? 'stopped'
            : deployment.status === 'failed'
            ? 'error'
            : 'stopped',
        orderKeys,
        packageSummary: null
      };
    });
  }, [dailyMetricsByDeploymentId, deployments, runtimeLogGroupsByDeploymentId, positions, exitTargets, metricsError, packageIds]);

  const strategyStats = useMemo(() => {
    const stats = new Map<number, SpecDailyMetrics>();
    for (const item of specStrategies) {
      // Server totals include matched entry lots across all pages of orders.
      stats.set(item.deployment.deploymentId,
        dailyMetricsByDeploymentId[item.deployment.deploymentId] ?? {
          dailyPnl: null,
          dailyTrades: null
        });
    }
    return stats;
  }, [dailyMetricsByDeploymentId, specStrategies]);

  const selectedStrategy = useMemo(
    () =>
      selectedDeploymentId == null
        ? null
        : specStrategies.find((item) => item.deployment.deploymentId === selectedDeploymentId) ?? null,
    [selectedDeploymentId, specStrategies]
  );

  useEffect(() => {
    if (detailRequest > handledDetailRequest.current && selectedId != null) {
      handledDetailRequest.current = detailRequest;
      setInitialDetailTab(detailTab);
      setSelectedDeploymentId(selectedId);
      setModalOpen(true);
    }
  }, [detailRequest, detailTab, selectedId]);

  useEffect(() => {
    if (!onSelectionUpdated || selectedId == null) return;
    const item = specStrategies.find((row) => row.deployment.deploymentId === selectedId);
    onSelectionUpdated(item ? {...item, ...dailyMetricsByDeploymentId[selectedId], deployment: {...item.deployment, runtimeLogGroups: runtimeLogGroupsByDeploymentId[selectedId]}} : null);
  }, [dailyMetricsByDeploymentId, onSelectionUpdated, runtimeLogGroupsByDeploymentId, selectedId, specStrategies]);

  useEffect(() => {
    if (onSelect && selectedId == null && specStrategies[0]) onSelect(specStrategies[0]);
  }, [onSelect, selectedId, specStrategies]);

  const handleOpenDetail = useCallback((deploymentId: number) => {
    setInitialDetailTab('overview');
    setSelectedDeploymentId(deploymentId);
    const strategy = specStrategies.find((item) => item.deployment.deploymentId === deploymentId);
    if (onSelect && strategy) onSelect(strategy);
    else setModalOpen(true);
  }, [onSelect, specStrategies]);

  const runDeploymentOperation = useCallback(async (
    id: number,
    operation: (accessToken: string) => Promise<SpecDeploymentSummary>
  ) => {
    const accessToken = getToken();
    if (!accessToken || !scopeKey || inFlightOperations.current.has(id)) return;
    inFlightOperations.current.add(id);
    setBusyDeploymentIds(new Set(inFlightOperations.current));
    setError(null);
    try {
      const updated = await operation(accessToken);
      if (!getToken()) return;
      updateTradingSnapshot<SpecDeploymentSummary[]>(scopeKey, 'deployments', current => current && upsertDeployment(current, updated));
      setDeployments(current => upsertDeployment(current, updated));
      return updated;
    } catch (nextError) {
      if (getToken()) setError(nextError instanceof Error ? nextError.message : t('spec_panel.errors.update_status'));
      throw nextError;
    } finally {
      inFlightOperations.current.delete(id);
      setBusyDeploymentIds(new Set(inFlightOperations.current));
    }
  }, [getToken, scopeKey, t]);

  const handleToggle = useCallback((deployment: SpecDeploymentSummary) =>
    runDeploymentOperation(deployment.deploymentId, (accessToken) => deployment.status === 'running'
      ? stopSpecDeployment(accessToken, deployment.deploymentId)
      : startSpecDeployment(accessToken, deployment.deploymentId)), [runDeploymentOperation]);

  const handleSave = useCallback(async (id: number, changes: Parameters<typeof updateSpecDeployment>[2]) => {
    const updated = await runDeploymentOperation(id, (accessToken) => updateSpecDeployment(accessToken, id, changes));
    if (!updated) throw new Error(t('spec_panel.errors.update_status'));
    return updated;
  }, [runDeploymentOperation, t]);

  const visibleStrategies = useMemo(() => {
    if (statusScope === 'all') {
      return specStrategies;
    }
    if (statusScope === 'stopped') return specStrategies.filter(item => item.deployment.status === 'stopped');
    if (statusScope === 'attention') return specStrategies.filter(item => Boolean(resolveSpecStrategyAlert(item.deployment, item.deployment.runtimeLogGroups)));
    return specStrategies.filter(
      (item) => item.deployment.status === 'running' || item.deployment.status === 'starting'
    );
  }, [specStrategies, statusScope]);

  // Request only the cards in the selected view, including runtime status changes.
  const searchedStrategies = visibleStrategies.filter((item) => `${item.displayName} ${item.symbol}`.toLowerCase().includes(search.toLowerCase()));
  const focusedStrategy = searchedStrategies.find((item) => item.deployment.deploymentId === focusId) ?? searchedStrategies[0];
  const effectiveTablePage=Math.min(tablePage,Math.max(1,Math.ceil(searchedStrategies.length/10)));
  const displayedStrategies = focused ? (focusedStrategy ? [focusedStrategy] : []) : table ? searchedStrategies.slice((effectiveTablePage-1)*10,effectiveTablePage*10) : searchedStrategies;
  const strategyNavigation = <select aria-label={wt("切换策略")} value={selectedDeploymentId ?? ''} onChange={(event) => {const id = Number(event.target.value); setSelectedDeploymentId(id); const item = specStrategies.find((row) => row.deployment.deploymentId === id); if(item) onSelect?.(item);}}>
    {specStrategies.map((item) => <option key={item.deployment.deploymentId} value={item.deployment.deploymentId}>{item.displayName} · {item.symbol}</option>)}
  </select>;

  const metricsIdsKey = JSON.stringify([...new Set([...displayedStrategies.map((item) => item.deployment.deploymentId), ...(selectedId != null && specStrategies.some(item => item.deployment.deploymentId === selectedId) ? [selectedId] : [])])].sort((a, b) => a - b));
  useEffect(() => {
    const accessToken = getToken();
    if (!accessToken || !scopeKey) return;
    let active = true;
    const ids = JSON.parse(metricsIdsKey) as number[];
    const metricUpdatesAtStart = { ...metricRevisions.current };
    setMetricsError(null);
    if (ids.length === 0) return;
    void readTradingMetrics(scopeKey, today(), accessToken, ids).then((metrics) => {
      if (!active) return;
      setDailyMetricsByDeploymentId((current) => {
        const next = { ...current };
        metrics.forEach((item) => {
          if (!ids.includes(item.deploymentId)) return;
          if (item.tradingDate && item.tradingDate !== today()) return;
          if (metricRevisions.current[item.deploymentId] !== metricUpdatesAtStart[item.deploymentId]) return;
          next[item.deploymentId] = { tradingDate: item.tradingDate, dailyPnl: item.dailyPnl, dailyTrades: item.dailyTrades, qualityIssueCodes: item.qualityIssueCodes };
        });
        return next;
      });
    }).catch((nextError) => {
      if (!active) return;
      // Never retain another account's totals when the current scope is unavailable.
      setDailyMetricsByDeploymentId({});
      const detail = nextError instanceof SpecApiError ? asRecord(nextError.detail) : null;
      const code = detail?.code;
      const messageKey = code === 'DAILY_METRICS_NOT_READY' || code === 'ACCOUNT_SCOPE_CHANGED'
          ? 'spec_panel.errors.metrics_not_ready'
          : code === 'ACCOUNT_SCOPE_UNAVAILABLE'
            ? 'spec_panel.errors.metrics_unavailable'
            : null;
      setMetricsError(messageKey ? t(messageKey) : nextError instanceof Error ? nextError.message : String(nextError));
    });
    return () => { active = false; };
  }, [getToken, scopeKey, metricsIdsKey, metricsRevision, t]);

  return (
    <>
      {table?<div className={styles.pageCounts}>{[[wt('全部'),specStrategies.length],[t('spec_panel.filters.running'),specStrategies.filter(s=>s.status==='running').length],[wt('需关注'),specStrategies.filter(s=>Boolean(resolveSpecStrategyAlert(s.deployment,s.deployment.runtimeLogGroups))).length],[wt('已停止'),specStrategies.filter(s=>s.deployment.status==='stopped').length]].map(([label,count])=><span key={label}><strong>{count}</strong>{label}</span>)}</div>:null}
      <PanelCard
        className={compact ? styles.compactPanel : focused ? styles.focusedPanel : table ? styles.tablePanel : undefined}
        title={compact?undefined:t('spec_panel.title')}
        headerMeta={
          compact?undefined:focused ? <div className={styles.focusControls}>
            <select aria-label={t('spec_panel.title')} value={statusScope} onChange={event => setStatusScope(event.target.value as typeof statusScope)}>
              <option value="running">{t('spec_panel.filters.running')} ({specStrategies.filter(item => item.status === 'running').length})</option>
              <option value="all">{t('spec_panel.filters.all')} ({specStrategies.length})</option>
              <option value="stopped">{wt('已停止')}</option><option value="attention">{wt('需关注')}</option>
            </select>
            <button type="button" aria-label={wt('策略库')} onClick={onManage ?? (() => navigate('/strategies'))}><WorkspaceIcon name="strategies"/></button>
            <button type="button" aria-label={t('settings.refresh')} onClick={() => void refresh(true).catch(reason => setError(String(reason)))}><WorkspaceIcon name="refresh"/></button>
            <button type="button" aria-label={wt('创建策略')} onClick={onManage ?? (() => navigate('/strategies'))}><WorkspaceIcon name="plus"/></button>
          </div> : <div className={styles.headerControls}>
            <div className={styles.filterGroup}>
              <div className={styles.tagGroup}>
                {[
                  { key: 'running', label: t('spec_panel.filters.running') },
                  { key: 'all', label: t('spec_panel.filters.all') },
                  ...((compact || table) ? [{key:'attention',label:wt("需关注")},{key:'stopped',label:wt("已停止")}] : [])
                ].map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={`${styles.tag} ${statusScope === item.key ? styles.tagSelected : ''}`}
                    onClick={() => setStatusScope(item.key as 'running' | 'all' | 'stopped' | 'attention')}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.actionGroup}>
              <button type="button" className={styles.actionButton} onClick={() => navigate('/exit-engine')}>
                EE
              </button>
              {!onManage && <button type="button" className={styles.actionButton} onClick={() => navigate('/strategies')}>
                {t('spec_panel.actions.specs')}
              </button>}
              <button
                type="button"
                className={styles.actionButton}
                onClick={() => navigate('/reports')}
                title={reportsLocked ? t('spec_panel.actions.reports_locked') : undefined}
              >
                {t('spec_panel.actions.reports')} {reportsLocked ? <ProLockIcon /> : null}
              </button>
              <button type="button" className={styles.actionButton} onClick={() => setPerformanceOpen(true)}>
                {t('spec_panel.actions.performance')}
              </button>
            </div>
          </div>
        }
      >
        {!compact?<input type="search" className={styles.search} aria-label={wt("搜索策略名称或品种")} placeholder={wt("搜索名称 / 品种")} value={search} onChange={(event) => setSearch(event.target.value)} />:null}
        {compact?<div className={styles.compactFilters}>{([{key:'all',label:t('spec_panel.filters.all')},{key:'running',label:t('spec_panel.filters.running')},{key:'attention',label:wt('需关注')},{key:'stopped',label:wt('已停止')}] as const).map(item=><button key={item.key} type="button" aria-pressed={statusScope===item.key} onClick={()=>setStatusScope(item.key)}>{item.label}</button>)}</div>:null}
        {focused && focusedStrategy ? <div className={styles.focusSwitcher}>
          <button type="button" aria-label={wt("上一策略")} onClick={() => setFocusId(searchedStrategies[(searchedStrategies.indexOf(focusedStrategy) - 1 + searchedStrategies.length) % searchedStrategies.length].deployment.deploymentId)}>‹</button>
          <div><strong>{focusedStrategy.displayName}</strong><div className={styles.focusSelection}><StrategyIdentity deployment={focusedStrategy.deployment} symbol={focusedStrategy.symbol}/><select aria-label={wt("当前策略")} value={focusedStrategy.deployment.deploymentId} onChange={(event) => setFocusId(Number(event.target.value))}>{searchedStrategies.map((item) => <option key={item.deployment.deploymentId} value={item.deployment.deploymentId}>{item.displayName} · {item.symbol}</option>)}</select></div></div>
          <button type="button" aria-label={wt("下一策略")} onClick={() => setFocusId(searchedStrategies[(searchedStrategies.indexOf(focusedStrategy) + 1) % searchedStrategies.length].deployment.deploymentId)}>›</button>
        </div> : null}
        {(error || metricsError) ? <div className={styles.errorBanner}>{error || metricsError}</div> : null}
        {visibleStrategies.length === 0 ? (
          <div className={styles.empty}>
            {statusScope === 'running' ? t('spec_panel.empty.running') : t('spec_panel.empty.all')}
          </div>
        ) : focused && focusedStrategy ? <FocusedStrategyWorkspace dailyMetric={{deploymentId: focusedStrategy.deployment.deploymentId, dailyPnl: strategyStats.get(focusedStrategy.deployment.deploymentId)?.dailyPnl ?? null, tradingDate: strategyStats.get(focusedStrategy.deployment.deploymentId)?.tradingDate}} key={focusedStrategy.deployment.deploymentId} strategy={focusedStrategy} revision={metricsRevision} onChart={() => onChart?.(focusedStrategy.symbol)} onPerformance={() => setPerformanceOpen(true)} onLogs={() => {handleOpenDetail(focusedStrategy.deployment.deploymentId);setInitialDetailTab('events');}} onOpen={() => handleOpenDetail(focusedStrategy.deployment.deploymentId)} onToggle={() => void handleToggle(focusedStrategy.deployment).catch(() => undefined)} busy={busyDeploymentIds.has(focusedStrategy.deployment.deploymentId)}/> : table ? <>
          <div className={styles.tableScroll}><table className={styles.strategyTable}><thead><tr><th>{wt("策略 / 合约")}</th><th>{wt("运行状态")}</th><th>{wt("当前执行决定")}</th><th>{wt("持仓浮盈亏")}</th><th>{wt("交易轮次")}</th><th>{wt("待处理")}</th><th>{wt("操作")}</th></tr></thead><tbody>
            {displayedStrategies.map(item=>{const d=item.deployment,stats=strategyStats.get(d.deploymentId),pnl=strategyCardPosition(d.deploymentId,positions,exitTargets).unrealizedPnl,logs=runtimeLogGroupsByDeploymentId[d.deploymentId],alert=resolveSpecStrategyAlert(d,logs),decision=summarizeRuntimeEvent(logs?.signal?.[0],'signal');return <tr key={d.deploymentId}><td><button type="button" onClick={()=>handleOpenDetail(d.deploymentId)}>{item.displayName}</button><StrategyIdentity deployment={d} symbol={item.symbol}/></td><td><span data-status={item.status}>{t(item.status==='running'?'spec_panel.status.running':item.status==='error'?'spec_panel.status.error':'spec_panel.status.stopped')}</span></td><td>{decision?.label??(d.status==='running'?wt("等待信号"):wt("未运行"))}</td><td className={pnl==null||pnl===0?styles.valueNeutral:pnl>0?styles.valuePositive:styles.valueNegative}>{formatDailyPnl(pnl)}</td><td>{formatDailyTrades(stats?.dailyTrades??null)}</td><td>{alert?<button type="button" title={alert.detail} onClick={()=>handleOpenDetail(d.deploymentId)}>{alert.title}</button>:'—'}</td><td><button type="button" onClick={()=>handleOpenDetail(d.deploymentId)}>{wt("详情")}</button><button type="button" disabled={busyDeploymentIds.has(d.deploymentId)} onClick={()=>void handleToggle(d).catch(()=>undefined)}>{t(d.status==='running'?'spec_panel.actions.stop':'spec_panel.actions.start')}</button></td></tr>;})}
          </tbody></table></div>
          <div className={styles.tablePagination}><span>{searchedStrategies.length} {wt("个策略 ·")}{effectiveTablePage} / {Math.max(1,Math.ceil(searchedStrategies.length/10))}</span><div><button type="button" disabled={effectiveTablePage<=1} onClick={()=>setTablePage(effectiveTablePage-1)}>{wt("上一页")}</button><button type="button" disabled={effectiveTablePage*10>=searchedStrategies.length} onClick={()=>setTablePage(effectiveTablePage+1)}>{wt("下一页")}</button></div></div>
        </> : (
          <div className={styles.grid}>
            {displayedStrategies.map((item) => {
              const deployment = item.deployment;
              const stats = strategyStats.get(deployment.deploymentId) ?? {
                dailyPnl: null,
                dailyTrades: null
              };
              const isBusy = busyDeploymentIds.has(deployment.deploymentId);
              const statusClass =
                item.status === 'running'
                  ? styles.statusRunning
                  : item.status === 'error'
                  ? styles.statusError
                  : styles.statusStopped;
              const statusLabel =
                item.status === 'running' ? t('spec_panel.status.running') : item.status === 'error' ? t('spec_panel.status.error') : t('spec_panel.status.stopped');
              const subscriptionBindings = Array.isArray(deployment.subscriptionBindings)
                ? deployment.subscriptionBindings
                : [];
              const streamLabel = subscriptionBindings.some((binding) => binding?.stream === 'bars')
                ? 'Bar'
                : subscriptionBindings.some((binding) => binding?.stream === 'dom')
                  ? 'Dom'
                  : subscriptionBindings.length
                    ? String(subscriptionBindings[0]?.stream ?? 'Data')
                    : 'Data';
              const runtimeLogGroups = runtimeLogGroupsByDeploymentId[deployment.deploymentId] ?? null;
              const alert = resolveSpecStrategyAlert(deployment, runtimeLogGroups);
              const subscriptions = specSubscriptionHealth(deployment, runtimeLogGroups);
              const primarySubscription = subscriptions.find((row) => row.binding.stream === 'bars') ?? subscriptions[0];
              const subscriptionAge = formatDurationCompact(primarySubscription?.ageSeconds);
              const subscriptionStaleness = {
                text: primarySubscription && subscriptionAge ? `${primarySubscription.label} ${subscriptionAge}` : null,
                healthy: subscriptions.some((row) => row.warning) ? false
                  : subscriptions.some((row) => row.status === 'active' || row.status === 'idle') ? true : null
              };
              const receivingStatus =
                deployment.status !== 'running'
                  ? 'Off'
                  : subscriptionStaleness.healthy === true
                    ? 'On'
                    : subscriptionStaleness.healthy === false
                      ? 'Linking'
                      : hasFreshHeartbeat(deployment.lastHeartbeatAt)
                        ? 'On'
                        : 'Linking';
              const receivingStatusClass =
                receivingStatus === 'On'
                  ? styles.runtimeStatusOn
                  : receivingStatus === 'Off'
                    ? styles.runtimeStatusOff
                    : styles.runtimeStatusLinking;
              const subscriptionStalenessClass =
                subscriptionStaleness.healthy === true
                  ? styles.runtimeStalenessHealthy
                  : subscriptionStaleness.healthy === false
                    ? styles.runtimeStalenessStale
                    : '';
              const riskLogSummary = summarizeRuntimeEvent(runtimeLogGroups?.risk?.[0], 'risk');
              const signalLogSummary = summarizeRuntimeEvent(runtimeLogGroups?.signal?.[0], 'signal');
              const signalLogTimeText = formatTimestamp(signalLogSummary?.timestamp ?? null);
              const signalLogMessageText =
                signalLogSummary
                  ? [signalLogSummary.message ?? '—', signalLogSummary.timestamp ? signalLogTimeText : null]
                      .filter(Boolean)
                      .join(' ')
                  : null;
              const signalLogTitle =
                signalLogSummary
                  ? [signalLogSummary.label, signalLogSummary.message, signalLogSummary.timestamp ? signalLogTimeText : null]
                      .filter(Boolean)
                      .join(' ')
                  : undefined;

              const handleCardKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
                if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                  event.preventDefault();
                  handleOpenDetail(deployment.deploymentId);
                }
              };

              const handleToggleClick = (event: MouseEvent<HTMLButtonElement>) => {
                event.stopPropagation();
                void handleToggle(deployment).catch(() => undefined);
              };

              const holding = strategyCardPosition(deployment.deploymentId, positions, exitTargets);
              const cardPnl = holding.unrealizedPnl;
              const cardPnlClass = cardPnl == null || cardPnl === 0 ? styles.valueNeutral : cardPnl > 0 ? styles.valuePositive : styles.valueNegative;
              const cardPnlTitle = wt('持仓浮盈亏');

              if(compact) return <div key={deployment.deploymentId} role="button" tabIndex={0} aria-pressed={selectedId===deployment.deploymentId} className={`${styles.compactRow} ${selectedId===deployment.deploymentId?styles.compactRowSelected:''}`} onClick={()=>handleOpenDetail(deployment.deploymentId)} onKeyDown={handleCardKeyDown}>
                <div className={styles.compactRowTitle}><strong title={item.displayName}>{item.displayName}</strong><span data-status={item.status}>{statusLabel}</span></div>
                <StrategyIdentity deployment={deployment} symbol={item.symbol}/><div className={styles.compactRowNumbers}><span>{holding.quantity > 0 ? wt('持仓 {{quantity}}', {quantity: holding.quantity}) : '—'}</span><strong className={cardPnlClass} title={cardPnlTitle}>{cardPnl != null && cardPnl > 0 ? '+' : ''}{formatDailyPnl(cardPnl)}</strong></div>
                <div className={styles.compactDecision} data-tone={alert?.tone}><span title={alert?.detail??signalLogTitle}>{alert?`△ ${alert.title}`:signalLogSummary?.label??(deployment.status==='running'?wt("等待信号"):wt("未运行"))}</span><button type="button" onClick={handleToggleClick} disabled={isBusy||deployment.status==='starting'} aria-label={`${deployment.status==='running'?wt("停止"):wt("启动")} ${item.displayName}`}>{deployment.status==='running'?wt("停止"):wt("启动")}</button></div>
              </div>;

              return (
                <div
                  key={deployment.deploymentId}
                  className={`${styles.card} ${selectedId === deployment.deploymentId ? styles.cardSelected : ''}`}
                  aria-pressed={selectedId === deployment.deploymentId}
                  onClick={(event) => {
                    event.currentTarget.focus();
                    handleOpenDetail(deployment.deploymentId);
                  }}
                  onKeyDown={handleCardKeyDown}
                  role="button"
                  tabIndex={0}
                >
                  <div className={styles.cardHeader}>
                    <div className={styles.titleGroup}>
                      <span className={styles.name} title={item.displayName}>{item.displayName}</span>
                      <div className={styles.meta}>
                        <StrategyIdentity deployment={deployment} symbol={item.symbol}/>
                      </div>
                    </div>
                    <span className={`${styles.statusBadge} ${statusClass}`}>{statusLabel}</span>
                  </div>
                  {alert ? (
                    <div className={styles.cardAlert} data-tone={alert.tone} title={[alert.title, alert.detail].filter(Boolean).join(' — ')}>
                      <StrategyAlertIcon />
                      <span>{alert.title}</span>
                    </div>
                  ) : null}
                  <div className={styles.metrics}>
                    <div className={styles.metricItem}>
                      <span className={styles.metricLabel}>{wt('持仓浮盈亏')}</span>
                      <span className={`${styles.metricValue} ${cardPnlClass}`}>
                        {formatDailyPnl(cardPnl)}
                      </span>
                    </div>
                    <div className={styles.metricItem}>
                      <span className={styles.metricLabel}>{t('spec_panel.metrics.daily_trades')}</span>
                      <span className={styles.metricValue}>{formatDailyTrades(stats.dailyTrades)}</span>
                    </div>
                  </div>
                  <div className={styles.runtimeRow}>
                    <div className={styles.runtimeStatusGroup}>
                      <span className={`${styles.runtimeLabel} ${receivingStatusClass}`}>
                        {streamLabel}: {receivingStatus}
                      </span>
                      <span className={styles.runtimeTime}>@ {formatTimestamp(deployment.lastHeartbeatAt)}</span>
                    </div>
                    {subscriptionStaleness.text ? (
                      <span className={`${styles.runtimeStaleness} ${subscriptionStalenessClass}`}>
                        {subscriptionStaleness.text}
                      </span>
                    ) : null}
                  </div>
                  <div className={styles.actionsRow}>
                    <div className={styles.logSummaryGroup}>
                      <div className={styles.logSummaryLine}>
                        {riskLogSummary ? (
                          <>
                            <span className={`${styles.logStatusChip} ${styles[`logTone${riskLogSummary.tone.charAt(0).toUpperCase()}${riskLogSummary.tone.slice(1)}`]}`}>
                              {riskLogSummary.label}
                            </span>
                            {riskLogSummary.timestamp ? (
                              <span className={styles.logSummaryText}>{formatTimestamp(riskLogSummary.timestamp)}</span>
                            ) : null}
                          </>
                        ) : (
                          <span className={styles.logSummaryEmpty}>{t('spec_panel.logs.risk')} —</span>
                        )}
                      </div>
                      <div className={styles.logSummaryLine}>
                        {signalLogSummary ? (
                        <>
                          <span className={`${styles.logStatusChip} ${styles[`logTone${signalLogSummary.tone.charAt(0).toUpperCase()}${signalLogSummary.tone.slice(1)}`]}`}>
                            {signalLogSummary.label}
                          </span>
                            <span className={styles.logSummaryText} title={signalLogTitle}>
                              {signalLogMessageText ?? '—'}
                            </span>
                        </>
                      ) : (
                          <span className={styles.logSummaryEmpty}>{t('spec_panel.logs.signal')} —</span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`${styles.actionButton} ${styles.primaryButton}`}
                      onClick={handleToggleClick}
                      disabled={isBusy || deployment.status === 'starting'}
                    >
                      {isBusy ? t('spec_panel.actions.processing') : deployment.status === 'running' ? t('spec_panel.actions.stop') : t('spec_panel.actions.start')}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </PanelCard>
      <Suspense fallback={null}>
        {modalOpen ? (
          <AppErrorBoundary compact onDismiss={() => setModalOpen(false)} resetKeys={[selectedStrategy?.deployment.deploymentId]}>
            {selectedStrategy?.deployment.packageType === 'ML_STRATEGY_PACKAGE' ? (
              <MlSpecStrategyDetailModal
                initialTab={initialDetailTab==='events'?'logs':initialDetailTab==='configuration'?'runtime':'overview'}
                open={modalOpen}
                strategy={selectedStrategy}
                strategyNavigation={strategyNavigation}
                onClose={() => setModalOpen(false)}
                dashboardAlert={selectedStrategy ? resolveSpecStrategyAlert(selectedStrategy.deployment,
                  runtimeLogGroupsByDeploymentId[selectedStrategy.deployment.deploymentId]) : null}
              />
            ) : (
              <SpecStrategyDetailModal
                dailyMetric={selectedStrategy ? {deploymentId: selectedStrategy.deployment.deploymentId, dailyPnl: strategyStats.get(selectedStrategy.deployment.deploymentId)?.dailyPnl ?? null, tradingDate: strategyStats.get(selectedStrategy.deployment.deploymentId)?.tradingDate} : null}
                initialTab={initialDetailTab}
                open={modalOpen}
                strategy={selectedStrategy}
                strategyNavigation={strategyNavigation}
                onClose={() => setModalOpen(false)}
                dashboardLogGroups={selectedStrategy ? runtimeLogGroupsByDeploymentId[selectedStrategy.deployment.deploymentId] ?? null : null}
                toggleBusy={selectedStrategy ? busyDeploymentIds.has(selectedStrategy.deployment.deploymentId) : false}
                onToggle={handleToggle}
                onSave={handleSave}
                onRefresh={refresh}
                onDeploymentUpdated={(updated) => {
                  setDeployments((current) =>
                    current.map((item) => (item.deploymentId === updated.deploymentId ? updated : item))
                  );
                }}
              />
            )}
          </AppErrorBoundary>
        ) : null}
        {performanceOpen ? <SpecPerformanceModal open={performanceOpen} onClose={() => setPerformanceOpen(false)} /> : null}
      </Suspense>
    </>
  );
}

function AuthenticatedSpecStrategiesPanel(props: SpecStrategiesPanelProps) {
  const { scopeKey } = useAuthenticatedScope();
  return <SpecStrategiesPanel key={scopeKey ?? 'signed-out'} {...props} />;
}

export default AuthenticatedSpecStrategiesPanel;





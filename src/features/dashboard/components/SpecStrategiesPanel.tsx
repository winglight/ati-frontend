import { useAuthenticatedScope } from '../../../hooks/useAuthenticatedScope';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent } from 'react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import PanelCard from './PanelCard';
import AppErrorBoundary from '@components/layout/AppErrorBoundary';
import { useAppSelector } from '@store/hooks';
import { isCloudAdminRuntimeLease } from '@services/licenseApi';
import {
  fetchSpecDeployments,
  fetchSpecDeploymentDailyMetrics,
  mapSpecDeploymentSummary,
  startSpecDeployment,
  stopSpecDeployment,
  SpecApiError,
  type SpecRuntimeEventSummary,
  type SpecRuntimeLogGroupsResponse,
  type SpecDeploymentSummary
} from '@services/specApi';
import { subscribeWebSocket } from '@services/websocketHub';
import { useTranslation } from '@i18n';
import styles from './SpecStrategiesPanel.module.css';
import { describeExitSignalObservation } from '@utils/exitSignalObservation';
import { instrumentDisplayLabel } from '@utils/instruments';
import { today, performanceRange } from '@features/reports/PeriodNavigator';

const SpecStrategyDetailModal = lazy(() => import('@components/modals/SpecStrategyDetailModal'));
const MlSpecStrategyDetailModal = lazy(() => import('@components/modals/MlSpecStrategyDetailModal'));
const SpecPerformanceModal = lazy(() => import('./SpecPerformanceModal'));
const LocalLlmProviderModal = lazy(() => import('@components/modals/LocalLlmProviderModal'));

type SpecStrategyCardView = {
  deployment: SpecDeploymentSummary;
  packageSummary: null;
  displayName: string;
  symbol: string;
  status: 'running' | 'stopped' | 'starting' | 'error';
  orderKeys: string[];
};

type SpecRuntimeLogGroups = SpecRuntimeLogGroupsResponse;

type CardLogTone = 'neutral' | 'success' | 'warning' | 'error' | 'info';

type CardLogSummary = {
  label: string;
  message?: string | null;
  timestamp?: string | null;
  tone: CardLogTone;
};

type SubscriptionStalenessSummary = {
  text: string | null;
  healthy: boolean | null;
};

type SpecDailyMetrics = {
  dailyPnl: number | null;
  dailyTrades: number | null;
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

const calcStalenessSeconds = (value: string | null): number | null => {
  if (!value) {
    return null;
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return Math.max(0, Math.round((Date.now() - parsed) / 1000));
};

const timeframeSeconds = (value: string | null | undefined): number | null => {
  const token = String(value ?? '').trim().toLowerCase().replace(/^bar_/, '');
  const match = token.match(/^(\d+)([smhdw])$/);
  if (!match) {
    return null;
  }
  const amount = Number.parseInt(match[1], 10);
  const factor = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 }[match[2] as 's' | 'm' | 'h' | 'd' | 'w'];
  return Number.isFinite(amount) && amount > 0 ? amount * factor : null;
};

const isSubscriptionStale = (
  stream: string | null | undefined,
  timeframe: string | null | undefined,
  stalenessSeconds: number | null | undefined
): boolean => {
  if (typeof stalenessSeconds !== 'number' || !Number.isFinite(stalenessSeconds)) {
    return false;
  }
  if (stream === 'bars') {
    const expectedSeconds = timeframeSeconds(timeframe);
    return expectedSeconds != null ? stalenessSeconds > expectedSeconds : stalenessSeconds > 120;
  }
  return stalenessSeconds > 120;
};

const normalizeTimeframe = (value: unknown): string | null => {
  const text = asString(value)?.toLowerCase().replace(/^bar_/, '') ?? null;
  if (!text) {
    return null;
  }
  const match = text.match(/^(\d+)\s*([smhdw])$/);
  return match ? `${Number(match[1])}${match[2]}` : text;
};

const pickLatestTimestamp = (...values: Array<string | null | undefined>): string | null => {
  return values
    .filter((value): value is string => Boolean(value))
    .sort((left, right) => Date.parse(right) - Date.parse(left))[0] ?? null;
};

const eventToneForLabel = (label: string | null | undefined): CardLogTone => {
  const normalized = (label ?? '').trim().toLowerCase();
  if (!normalized) return 'neutral';
  if (/(blocked|reject|denied|fail|error|stop)/.test(normalized)) return 'error';
  if (/(hold|warn|guard|skip|pending)/.test(normalized)) return 'warning';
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

const resolveSubscriptionStalenessText = (
  deployment: SpecDeploymentSummary,
  groups: SpecRuntimeLogGroups | null | undefined
): SubscriptionStalenessSummary => {
  const bindings = Array.isArray(deployment.subscriptionBindings) ? deployment.subscriptionBindings : [];
  const primaryBinding =
    bindings.find((binding) => asString(binding.stream)?.toLowerCase() === 'bars') ??
    bindings[0] ??
    null;
  const primaryTimeframe = normalizeTimeframe(
    primaryBinding?.timeframe ?? primaryBinding?.interval ?? primaryBinding?.barTimeframe
  );
  const primaryStream = asString(primaryBinding?.stream)?.toLowerCase() ?? null;
  const events = groups?.subscription ?? [];
  const subscriptionStateEvents = events.filter((event) => {
    const traceType = asString(event.traceType)?.toLowerCase();
    const eventName = asString(event.eventName)?.toLowerCase();
    const payload = asRecord(event.payload) ?? {};
    return (
      traceType === 'subscription_state' ||
      eventName?.startsWith('subscription.') ||
      Boolean(payload.subscriptionId ?? payload.subscription_id)
    );
  });
  const matchingEvent =
    subscriptionStateEvents.find((event) => {
      const payload = asRecord(event.payload) ?? {};
      const eventTimeframe = normalizeTimeframe(payload.timeframe ?? payload.interval);
      const eventStream = asString(payload.stream)?.toLowerCase() ?? null;
      if (primaryTimeframe && eventTimeframe && eventTimeframe !== primaryTimeframe) {
        return false;
      }
      if (primaryStream && eventStream && eventStream !== primaryStream) {
        return false;
      }
      return (
        (!primaryTimeframe || Boolean(eventTimeframe)) &&
        (!primaryStream || Boolean(eventStream))
      );
    }) ??
    subscriptionStateEvents[0] ??
    null;
  if (!matchingEvent) {
    return { text: null, healthy: null };
  }
  const payload = asRecord(matchingEvent.payload) ?? {};
  const timeframe = normalizeTimeframe(payload.timeframe ?? payload.interval) ?? primaryTimeframe;
  const stream = asString(payload.stream)?.toLowerCase() ?? primaryStream;
  const status = asString(payload.status)?.toLowerCase() ?? null;
  const processedUpdateDue = payload.processedUpdateDue ?? payload.processed_update_due;
  const historyUpdateDue = payload.historyUpdateDue ?? payload.history_update_due;
  const stalenessValue = payload.stalenessSeconds ?? payload.staleness_seconds;
  const explicitStaleness =
    typeof stalenessValue === 'number' || typeof stalenessValue === 'string'
      ? Number(stalenessValue)
      : null;
  const processingLagValue = payload.processingLagSeconds ?? payload.processing_lag_seconds;
  const explicitProcessingLag =
    typeof processingLagValue === 'number' || typeof processingLagValue === 'string'
      ? Number(processingLagValue)
      : null;
  let stalenessSeconds: number | null = null;
  if (typeof explicitStaleness === 'number' && Number.isFinite(explicitStaleness)) {
    stalenessSeconds = explicitStaleness;
  } else {
    const latestPush = pickLatestTimestamp(
      asString(payload.lastProcessedBarAt),
      asString(payload.last_processed_bar_at),
      asString(payload.lastPushedAt),
      asString(payload.last_pushed_at),
      asString(payload.pushedAt),
      asString(payload.pushed_at),
      asString(payload.refreshedAt),
      asString(payload.refreshed_at),
      asString(payload.subscribedAt),
      asString(payload.subscribed_at)
    );
    stalenessSeconds = calcStalenessSeconds(latestPush);
  }
  const processingLagSeconds =
    typeof explicitProcessingLag === 'number' && Number.isFinite(explicitProcessingLag)
      ? explicitProcessingLag
      : null;
  const explicitlyCurrent =
    status === 'active' ||
    (processedUpdateDue === false && historyUpdateDue === false);
  const displayStalenessSeconds =
    processingLagSeconds != null || stalenessSeconds != null
      ? Math.max(stalenessSeconds ?? 0, processingLagSeconds ?? 0)
      : explicitlyCurrent
        ? 0
        : null;
  const staleness = formatDurationCompact(displayStalenessSeconds);
  return {
    text: timeframe && staleness ? `${timeframe} ${staleness}` : null,
    healthy:
      typeof displayStalenessSeconds === 'number' && Number.isFinite(displayStalenessSeconds)
        ? !isSubscriptionStale(stream, timeframe, displayStalenessSeconds)
        : explicitlyCurrent
          ? true
          : null
  };
};

function SpecStrategiesPanel() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const licenseSnapshot = useAppSelector((state) => state.license.snapshot);
  const reportsLocked = Boolean(
    licenseSnapshot
    && !isCloudAdminRuntimeLease(licenseSnapshot.runtime_lease)
    && licenseSnapshot.runtime_lease?.entitlements?.['local_trading.reports.enabled'] !== true
  );
  const token = useAppSelector((state) => state.auth.token);
  const { scopeKey, getToken } = useAuthenticatedScope();
  const isAdmin = useAppSelector((state) => state.auth.user?.roles?.includes('admin') ?? false);
  const [deployments, setDeployments] = useState<SpecDeploymentSummary[]>([]);
  const [statusScope, setStatusScope] = useState<'running' | 'all'>('running');
  const [error, setError] = useState<string | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);
  const [metricsRevision, setMetricsRevision] = useState(0);
  const [busyDeploymentId, setBusyDeploymentId] = useState<number | null>(null);
  const [selectedDeploymentId, setSelectedDeploymentId] = useState<number | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [performanceOpen, setPerformanceOpen] = useState(false);
  const [providerOpen, setProviderOpen] = useState(false);
  const [runtimeLogGroupsByDeploymentId, setRuntimeLogGroupsByDeploymentId] = useState<Record<number, SpecRuntimeLogGroups | null>>({});
  const lastMetricUpdate = useRef<Record<number,string>>({});
  const runtimeRevisions = useRef<Record<number, number>>({});
  const logRevisions = useRef<Record<number, number>>({});
  const refreshRequest = useRef(0);
  const [dailyMetricsByDeploymentId, setDailyMetricsByDeploymentId] = useState<
    Record<number, SpecDailyMetrics>
  >({});

  const refresh = useCallback(async () => {
    const accessToken = getToken();
    if (!accessToken) {
      return;
    }
    const request = ++refreshRequest.current;
    const revisionsAtStart = { ...runtimeRevisions.current };
    const logsAtStart = { ...logRevisions.current };
    let nextDeployments: SpecDeploymentSummary[];
    try {
      nextDeployments = await fetchSpecDeployments(accessToken);
    } catch (error) {
      if (!getToken() || request !== refreshRequest.current) return;
      throw error;
    }
    if (!getToken() || request !== refreshRequest.current) return;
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
  }, [getToken]);

  useEffect(() => {
    if (!scopeKey) {
      return;
    }
    void refresh().catch((nextError) => {
      setError(nextError instanceof Error ? nextError.message : t('spec_panel.errors.load'));
    });
  }, [refresh, t, scopeKey]);

  useEffect(() => {
    if (!scopeKey) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const schedule = () => {
      const end = performanceRange({grain:'day',anchorDate:today()}).endTime;
      timer = setTimeout(() => {
        setDailyMetricsByDeploymentId({}); lastMetricUpdate.current = {};
        void refresh().catch(() => undefined);
        if (!stopped) schedule();
      }, Math.max(1000, Date.parse(end)-Date.now()+500));
    };
    schedule();
    return () => { stopped=true; clearTimeout(timer); };
  }, [refresh, scopeKey]);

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
        if (opened) void refresh().catch(() => undefined);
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
            setMetricsError(null);
            setDailyMetricsByDeploymentId((current) => ({
              ...current,
              [deploymentId]: { dailyPnl, dailyTrades: dailyTrades === null ? null : Math.round(dailyTrades) }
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
        setDeployments((current) => {
          const index = current.findIndex((item) => item.deploymentId === updated.deploymentId);
          if (index < 0) {
            return [...current, updated];
          }
          const next = [...current];
          next[index] = updated;
          return next;
        });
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
    return deployments.map((deployment) => {
      const displayName =
        deployment.packageName?.trim() || deployment.packageKey || `SPEC #${deployment.deploymentId}`;
      const symbol =
        deployment.symbol?.trim() ||
        deployment.symbolOverride?.trim() ||
        (typeof deployment.deploymentValidation?.symbolOverride === 'string'
          ? deployment.deploymentValidation.symbolOverride.trim()
          : '') ||
        '—';
      const orderKeys = [
        displayName,
        deployment.packageKey
      ]
        .map((item) => normalizeOrderKey(item ?? null))
        .filter((item): item is string => Boolean(item));
      return {
        deployment,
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
  }, [deployments]);

  const strategyStats = useMemo(() => {
    const stats = new Map<number, { dailyPnl: number | null; dailyTrades: number | null }>();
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

  const handleOpenDetail = useCallback((deploymentId: number) => {
    setSelectedDeploymentId(deploymentId);
    setModalOpen(true);
  }, []);

  const handleToggle = useCallback(
    async (deployment: SpecDeploymentSummary) => {
      if (!token) {
        return;
      }
      setBusyDeploymentId(deployment.deploymentId);
      try {
        const updated =
          deployment.status === 'running'
            ? await stopSpecDeployment(token, deployment.deploymentId)
            : await startSpecDeployment(token, deployment.deploymentId);
        setDeployments((current) =>
          current.map((item) => (item.deploymentId === updated.deploymentId ? updated : item))
        );
      } catch (nextError) {
        setError(nextError instanceof Error ? nextError.message : t('spec_panel.errors.update_status'));
      } finally {
        setBusyDeploymentId(null);
      }
    },
    [t, token]
  );

  const visibleStrategies = useMemo(() => {
    if (statusScope === 'all') {
      return specStrategies;
    }
    return specStrategies.filter(
      (item) => item.deployment.status === 'running' || item.deployment.status === 'starting'
    );
  }, [specStrategies, statusScope]);

  // Request only the cards in the selected view, including runtime status changes.
  const metricsIdsKey = JSON.stringify(visibleStrategies.map((item) => item.deployment.deploymentId).sort((a, b) => a - b));
  useEffect(() => {
    const accessToken = getToken();
    if (!accessToken) return;
    let active = true;
    const ids = JSON.parse(metricsIdsKey) as number[];
    const metricUpdatesAtStart = { ...lastMetricUpdate.current };
    setMetricsError(null);
    if (ids.length === 0) return;
    void fetchSpecDeploymentDailyMetrics(accessToken, ids).then((metrics) => {
      if (!active) return;
      setDailyMetricsByDeploymentId((current) => {
        const next = { ...current };
        metrics.forEach((item) => {
          if (!ids.includes(item.deploymentId)) return;
          if (item.tradingDate && item.tradingDate !== today()) return;
          if (lastMetricUpdate.current[item.deploymentId] !== metricUpdatesAtStart[item.deploymentId]) return;
          next[item.deploymentId] = { dailyPnl: item.dailyPnl, dailyTrades: item.dailyTrades };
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
  }, [getToken, metricsIdsKey, metricsRevision, t]);

  return (
    <>
      <PanelCard
        title={t('spec_panel.title')}
        headerMeta={
          <div className={styles.headerControls}>
            <div className={styles.filterGroup}>
              <div className={styles.tagGroup}>
                {[
                  { key: 'running', label: t('spec_panel.filters.running') },
                  { key: 'all', label: t('spec_panel.filters.all') }
                ].map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={`${styles.tag} ${statusScope === item.key ? styles.tagSelected : ''}`}
                    onClick={() => setStatusScope(item.key as 'running' | 'all')}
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
              {isAdmin ? (
                <button
                  type="button"
                  className={styles.actionButton}
                  onClick={() => setProviderOpen(true)}
                >
                  {t('spec_panel.actions.ai_provider')}
                </button>
              ) : null}
              <button type="button" className={styles.actionButton} onClick={() => navigate('/spec-runtime')}>
                {t('spec_panel.actions.specs')}
              </button>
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
        {(error || metricsError) ? <div className={styles.errorBanner}>{error || metricsError}</div> : null}
        {visibleStrategies.length === 0 ? (
          <div className={styles.empty}>
            {statusScope === 'running' ? t('spec_panel.empty.running') : t('spec_panel.empty.all')}
          </div>
        ) : (
          <div className={styles.grid}>
            {visibleStrategies.map((item) => {
              const deployment = item.deployment;
              const stats = strategyStats.get(deployment.deploymentId) ?? {
                dailyPnl: null,
                dailyTrades: null
              };
              const isBusy = busyDeploymentId === deployment.deploymentId;
              const pnlClass =
                stats.dailyPnl === null
                  ? ''
                  : stats.dailyPnl >= 0
                  ? styles.valuePositive
                  : styles.valueNegative;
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
              const subscriptionStaleness = resolveSubscriptionStalenessText(deployment, runtimeLogGroups);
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
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  handleOpenDetail(deployment.deploymentId);
                }
              };

              const handleToggleClick = (event: MouseEvent<HTMLButtonElement>) => {
                event.stopPropagation();
                void handleToggle(deployment);
              };

              return (
                <div
                  key={deployment.deploymentId}
                  className={styles.card}
                  onClick={() => handleOpenDetail(deployment.deploymentId)}
                  onKeyDown={handleCardKeyDown}
                  role="button"
                  tabIndex={0}
                >
                  <div className={styles.cardHeader}>
                    <div className={styles.titleGroup}>
                      <span className={styles.name} title={item.displayName}>{item.displayName}</span>
                      <div className={styles.meta}>
                        <span className={styles.symbol}>{instrumentDisplayLabel(item.symbol, deployment.instrumentType, i18n.language)}</span>
                        <span className={styles.versionBadge}>{deployment.versionLabel}</span>
                      </div>
                    </div>
                    <span className={`${styles.statusBadge} ${statusClass}`}>{statusLabel}</span>
                  </div>
                  <div className={styles.metrics}>
                    <div className={styles.metricItem}>
                      <span className={styles.metricLabel}>{t('spec_panel.metrics.daily_pnl')}</span>
                      <span className={`${styles.metricValue} ${pnlClass}`}>
                        {formatDailyPnl(stats.dailyPnl)}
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
                      disabled={isBusy}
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
                open={modalOpen}
                strategy={selectedStrategy}
                onClose={() => setModalOpen(false)}
              />
            ) : (
              <SpecStrategyDetailModal
                open={modalOpen}
                strategy={selectedStrategy}
                onClose={() => setModalOpen(false)}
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
        {providerOpen ? <LocalLlmProviderModal open={providerOpen} onClose={() => setProviderOpen(false)} /> : null}
      </Suspense>
    </>
  );
}

function AuthenticatedSpecStrategiesPanel() {
  const { scopeKey } = useAuthenticatedScope();
  return <SpecStrategiesPanel key={scopeKey ?? 'signed-out'} />;
}

export default AuthenticatedSpecStrategiesPanel;




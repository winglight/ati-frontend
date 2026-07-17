import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent } from 'react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatDailyPnl, formatDailyTrades, getStrategyDailyStats } from '@features/strategies/utils/dailyStats';
import { useTranslation } from '@i18n';
import { isCloudAdminRuntimeLease } from '@services/licenseApi';
import PanelCard from './PanelCard';
import styles from './StrategiesPanel.module.css';
import specStyles from './SpecStrategiesPanel.module.css';
import type {
  StrategyItem,
  StrategyMetricsSnapshot,
  StrategyPerformanceSnapshot,
  StrategyRiskLogEntry,
  StrategyRuntimeDetail
} from '../types';
import { resolveStrategyKind, isScreenerStrategy } from '../../strategies/utils/strategyKind';
import { buildDomRuntimeMetrics, buildKlineRuntimeMetrics } from '@features/strategies/components/runtimeMetrics';
import { DEFAULT_MARKET_TIMEZONE, formatWithTimezone } from '../../../utils/timezone.js';
import {
  formatNextOpenAt,
  formatNextOpenCountdown,
  resolveRuntimeNextOpenAt
} from '@features/strategies/utils/nextOpen';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { loadStrategyRiskLogs, resyncStrategySubscription } from '@store/thunks/strategies';
import { addToast } from '@store/slices/toastSlice';
 
import type { RequestStatus } from '@store/slices/strategiesSlice';

const StrategyPerformanceModal = lazy(() => import('@features/strategies/components/StrategyPerformanceModal'));

const DISPLAY_LOCALE = 'zh-CN';

type CardLogTone = 'neutral' | 'success' | 'warning' | 'error' | 'info';

interface CardLogSummary {
  label: string;
  message?: string | null;
  timestamp?: string | null;
  tone: CardLogTone;
}

interface StrategiesPanelResyncController {
  statusById: Record<string, RequestStatus>;
  errorById: Record<string, string | undefined>;
  resync: (strategy: StrategyItem) => Promise<void>;
}

function useStrategiesResyncController(): StrategiesPanelResyncController {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const subscriptionResyncStatus = useAppSelector((state) => state.strategies.subscriptionResyncStatus);
  const subscriptionResyncError = useAppSelector((state) => state.strategies.subscriptionResyncError);
  const subscriptionResyncErrorRef = useRef(subscriptionResyncError);

  useEffect(() => {
    subscriptionResyncErrorRef.current = subscriptionResyncError;
  }, [subscriptionResyncError]);

  const handleResync = useCallback<StrategiesPanelResyncController['resync']>(
    async (strategy: StrategyItem) => {
      try {
        const result = await dispatch(resyncStrategySubscription({ strategyId: strategy.id })).unwrap();
        if (result.refreshed) {
          dispatch(
            addToast({
              message: result.message ?? t('strategies.subscription.resync_success', { defaultValue: '{{name}} subscription resynchronized', name: strategy.name ?? 'Strategy' }),
              variant: 'success',
              preventDuplicates: true
            })
          );
        } else {
          const message =
            result.message ??
            subscriptionResyncErrorRef.current?.[strategy.id] ??
            t('strategies.subscription.resync_not_updated', { defaultValue: '{{name}} subscription status was not updated. Try again later.', name: strategy.name ?? 'Strategy' });
          dispatch(
            addToast({
              message,
              variant: 'error',
              preventDuplicates: true
            })
          );
        }
      } catch (error) {
        const message =
          typeof error === 'string'
            ? error
            : error instanceof Error && error.message
            ? error.message
            : t('strategies.subscription.resync_failed', { defaultValue: 'Failed to resynchronize {{name}} subscription', name: strategy.name ?? 'Strategy' });
        dispatch(
          addToast({
            message,
            variant: 'error',
            preventDuplicates: true
          })
        );
      }
    },
    [dispatch, t]
  );

  return {
    statusById: subscriptionResyncStatus,
    errorById: subscriptionResyncError,
    resync: handleResync
  };
}

interface StrategiesPanelProps {
  strategies: StrategyItem[];
  onInspect: (strategy: StrategyItem) => void;
  onEdit: (strategy: StrategyItem) => void;
  onToggle: (strategy: StrategyItem) => void;
  onCreate: () => void;
  onRefresh?: () => void;
  metricsById?: Record<string, StrategyMetricsSnapshot | null | undefined>;
  performanceById?: Record<string, StrategyPerformanceSnapshot | null | undefined>;
  runtimeById?: Record<string, StrategyRuntimeDetail | null | undefined>;
  onSelectSymbol?: (symbol: string) => void;
}

const ProLockIcon = () => (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-label="Requires Pro" role="img">
    <path d="M4.5 7V5.2a3.5 3.5 0 0 1 7 0V7M3.2 7h9.6v7H3.2zM8 10v1.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const statusClassMap: Record<StrategyItem['status'], string> = {
  running: styles.statusRunning,
  stopped: styles.statusStopped,
  error: styles.statusError,
  starting: styles.statusStarting
};

const buildStatusLabelMap = (t: (key: string) => string): Record<StrategyItem['status'], string> => ({
  running: t('dashboard_strategies.card.status.running'),
  stopped: t('dashboard_strategies.card.status.stopped'),
  error: t('dashboard_strategies.card.status.error'),
  starting: t('dashboard_strategies.card.status.starting')
});

const buildModeLabelMap = (t: (key: string) => string): Record<StrategyItem['mode'], string> => ({
  live: t('dashboard_strategies.card.mode.live'),
  paper: t('dashboard_strategies.card.mode.paper'),
  backtest: t('dashboard_strategies.card.mode.backtest')
});

const normalizeIntervalText = (value: unknown): string | null => {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value % 60 === 0 ? `${Math.floor(value / 60)}m` : `${value}s`;
  }
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    if (!text) return null;
    let m = text.match(/^([0-9]+)\s*m(?:in(?:ute)?s?)?$/);
    if (m) return `${Number(m[1])}m`;
    m = text.match(/^([0-9]+)\s*s(?:ec(?:ond)?s?)?$/);
    if (m) return `${Number(m[1])}s`;
    m = text.match(/^([0-9]+)\s*h(?:our)?s?$/);
    if (m) return `${Number(m[1])}h`;
    m = text.match(/^(?:bar|candle|kline)[_\-\s]?([0-9]+)m$/);
    if (m) return `${Number(m[1])}m`;
    m = text.match(/^pt([0-9]+)m$/);
    if (m) return `${Number(m[1])}m`;
    m = text.match(/^pt([0-9]+)s$/);
    if (m) return `${Number(m[1])}s`;
    m = text.match(/^([0-9]+)$/);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > 0) return n % 60 === 0 ? `${Math.floor(n / 60)}m` : `${n}s`;
    }
    m = text.match(/^([0-9]+)m$/);
    if (m) return `${Number(m[1])}m`;
    m = text.match(/^([0-9]+)s$/);
    if (m) return `${Number(m[1])}s`;
  }
  return null;
};

const normalizeIntervalList = (values: Array<unknown>): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const normalized = normalizeIntervalText(value);
    const candidate =
      normalized ??
      (typeof value === 'string'
        ? value.trim()
        : typeof value === 'number' && Number.isFinite(value)
        ? `${value}`
        : '');
    if (!candidate) continue;
    const key = candidate.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(candidate);
  }
  return result;
};

const coerceIntervalList = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return normalizeIntervalList(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? normalizeIntervalList(parsed) : [];
      } catch {
        return [];
      }
    }
    const parts = trimmed.split(/[,/|]+|\s+/).map((part) => part.trim());
    return normalizeIntervalList(parts.filter(Boolean));
  }
  return [];
};

const extractIntervalsFromSubscriptions = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const intervals: Array<unknown> = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const candidate =
      record.interval ??
      record.timeframe ??
      record.interval_label ??
      record.intervalLabel ??
      record.subscription_interval ??
      record.subscriptionInterval;
    if (candidate) {
      intervals.push(candidate);
    }
  }
  return normalizeIntervalList(intervals);
};

const toRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const toStringValue = (value: unknown): string | null => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
};

const toNumberValue = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const formatClockTime = (value: string | null | undefined): string | null => {
  if (!value) {
    return null;
  }
  const clockMatch = value.match(/(\d{1,2}:\d{2}:\d{2})/);
  if (clockMatch?.[1]) {
    return clockMatch[1].padStart(8, '0');
  }
  const timestamp = Date.parse(value);
  if (!Number.isNaN(timestamp)) {
    return new Date(timestamp).toLocaleTimeString(DISPLAY_LOCALE, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: DEFAULT_MARKET_TIMEZONE
    });
  }
  return value;
};

const formatDurationCompact = (value: number | null | undefined): string | null => {
  if (value === null || value === undefined || !Number.isFinite(value)) {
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

const resolvePrimarySubscriptionStaleness = (
  runtimeSnapshot: Record<string, unknown> | null | undefined,
  primaryInterval: string | null
): string | null => {
  const subscriptions = Array.isArray(runtimeSnapshot?.subscriptions)
    ? runtimeSnapshot.subscriptions
    : [];
  if (!subscriptions.length) {
    return null;
  }
  const normalizedPrimary = normalizeIntervalText(primaryInterval) ?? primaryInterval;
  const subscriptionRecords = subscriptions
    .map(toRecord)
    .filter((entry): entry is Record<string, unknown> => Boolean(entry));
  const matchingRecord =
    subscriptionRecords.find((entry) => {
      if (!normalizedPrimary) {
        return false;
      }
      const candidate = normalizeIntervalText(
        entry.timeframe ??
          entry.interval ??
          entry.interval_label ??
          entry.subscription_interval
      );
      return candidate === normalizedPrimary;
    }) ??
    subscriptionRecords[0] ??
    null;
  if (!matchingRecord) {
    return null;
  }
  const timeframe =
    normalizeIntervalText(
      matchingRecord.timeframe ??
        matchingRecord.interval ??
        matchingRecord.interval_label ??
        matchingRecord.subscription_interval
    ) ??
    normalizedPrimary ??
    null;
  const staleness = formatDurationCompact(
    toNumberValue(
      matchingRecord.staleness_seconds ??
        matchingRecord.stalenessSeconds ??
        matchingRecord.staleness ??
        matchingRecord.age_seconds ??
        matchingRecord.ageSeconds
    )
  );
  return timeframe && staleness ? `${timeframe} ${staleness}` : null;
};

const cardToneForLabel = (label: string | null | undefined): CardLogTone => {
  const normalized = (label ?? '').trim().toLowerCase();
  if (!normalized) return 'neutral';
  if (/(blocked|reject|denied|fail|error|stop)/.test(normalized)) return 'error';
  if (/(degrad|hold|warn|guard|skip|pending)/.test(normalized)) return 'warning';
  if (/(permit|allow|pass|buy|sell|long|short|ok|success)/.test(normalized)) return 'success';
  return 'info';
};

const RISK_DECISION_KEYS = [
  'decision',
  'risk_decision',
  'riskDecision',
  'risk_status',
  'riskStatus',
  'status',
  'result',
  'outcome'
] as const;

const normalizeRiskDecisionLabel = (value: unknown): string | null => {
  const raw = toStringValue(value);
  if (!raw) {
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized || normalized === 'unknown') {
    return null;
  }
  if (normalized === 'buy' || normalized === 'sell' || normalized === 'long' || normalized === 'short') {
    return null;
  }
  if (normalized === 'degrade' || normalized === 'degraded') {
    return 'DEGRADE';
  }
  return raw.toUpperCase();
};

const extractRiskDecisionLabelFromRecord = (
  record: Record<string, unknown> | null | undefined,
  depth = 0
): string | null => {
  if (!record || depth > 3) {
    return null;
  }
  for (const key of RISK_DECISION_KEYS) {
    const label = normalizeRiskDecisionLabel(record[key]);
    if (label) {
      return label;
    }
  }
  const nestedCandidates = [
    record.context,
    record.payload,
    record.detail,
    record.details,
    record.risk,
    record.risk_log,
    record.riskLog
  ];
  for (const candidate of nestedCandidates) {
    const nestedRecord = toRecord(candidate);
    const label = extractRiskDecisionLabelFromRecord(nestedRecord, depth + 1);
    if (label) {
      return label;
    }
  }
  return null;
};

const pickLatestRecord = (values: unknown[]): Record<string, unknown> | null => {
  const records = values
    .flatMap((value) => (Array.isArray(value) ? value : value ? [value] : []))
    .map(toRecord)
    .filter((entry): entry is Record<string, unknown> => Boolean(entry))
    .map((entry, index) => {
      const timestamp = toStringValue(entry.timestamp ?? entry.time ?? entry.created_at ?? entry.logged_at);
      const parsed = timestamp ? Date.parse(timestamp) : Number.NaN;
      return { entry, index, parsed: Number.isNaN(parsed) ? null : parsed };
    });
  if (!records.length) {
    return null;
  }
  records.sort((left, right) => {
    if (left.parsed !== null && right.parsed !== null && left.parsed !== right.parsed) {
      return right.parsed - left.parsed;
    }
    if (left.parsed !== null) return -1;
    if (right.parsed !== null) return 1;
    return right.index - left.index;
  });
  return records[0]?.entry ?? null;
};

const extractRiskLogSummary = (
  runtimeSnapshot: Record<string, unknown> | null | undefined
): CardLogSummary | null => {
  if (!runtimeSnapshot) {
    return null;
  }
  const riskRecord = toRecord(runtimeSnapshot.risk) ?? toRecord(runtimeSnapshot.risk_pipeline);
  const riskPipelineRecord = toRecord(runtimeSnapshot.riskPipeline) ?? toRecord(runtimeSnapshot.risk_phase);
  const latest = pickLatestRecord([
    runtimeSnapshot.risk_logs,
    runtimeSnapshot.riskLogs,
    runtimeSnapshot.risk_events,
    riskRecord?.logs,
    riskRecord?.events,
    riskPipelineRecord?.logs,
    riskPipelineRecord?.events,
    Array.isArray(runtimeSnapshot.logs)
      ? runtimeSnapshot.logs.filter((item) => {
          const record = toRecord(item);
          const event = toStringValue(record?.event ?? record?.kind ?? record?.message)?.toLowerCase() ?? '';
          return event.includes('risk') || event.includes('blocked') || event.includes('permitted');
        })
      : null
  ]);
  if (!latest) {
    return null;
  }
  const label =
    extractRiskDecisionLabelFromRecord(latest) ??
    normalizeRiskDecisionLabel(latest.level) ??
    'RISK';
  const timestamp = toStringValue(latest.timestamp ?? latest.time ?? latest.created_at ?? latest.logged_at);
  return {
    label,
    timestamp,
    tone: cardToneForLabel(label)
  };
};

const summarizeRiskLogEntry = (entry: StrategyRiskLogEntry | null | undefined): CardLogSummary | null => {
  if (!entry) {
    return null;
  }
  const entryRecord = entry as unknown as Record<string, unknown>;
  const label =
    extractRiskDecisionLabelFromRecord(entryRecord) ??
    normalizeRiskDecisionLabel(entry.level) ??
    'RISK';
  return {
    label,
    timestamp: entry.timestamp,
    tone: cardToneForLabel(label)
  };
};

const extractMessageWithoutLabel = (message: string | null, label: string): string | null => {
  if (!message) {
    return null;
  }
  const trimmed = message.trim();
  const pattern = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b[:\\s-]*`, 'i');
  const stripped = trimmed.replace(pattern, '').trim();
  return stripped || trimmed;
};

const extractSignalLogSummary = (
  klineMetrics: ReturnType<typeof buildKlineRuntimeMetrics> | null
): CardLogSummary | null => {
  const signalPhase = klineMetrics?.phases.find((phase) => phase.key === 'signal_generation') ?? null;
  const latest = signalPhase?.stageSignals[0] ?? signalPhase?.logs[0] ?? null;
  if (!latest) {
    return null;
  }
  const raw = latest.raw ?? {};
  const label =
    toStringValue(
      raw.action ??
        raw.signal_action ??
        raw.signalAction ??
        raw.side ??
        raw.signal_side ??
        raw.signalSide ??
        raw.status
    ) ??
    (() => {
      const firstToken = latest.message.trim().match(/^([A-Z][A-Z0-9_-]{1,})\b/);
      return firstToken?.[1] ?? latest.level;
    })();
  const message =
    toStringValue(raw.reason ?? raw.status_reason ?? raw.message_detail ?? raw.detail) ??
    extractMessageWithoutLabel(latest.message, label);
  return {
    label: label.toUpperCase(),
    message,
    timestamp: latest.timestamp,
    tone: cardToneForLabel(label)
  };
};

const resolveIntervalList = (options: {
  parameters?: StrategyItem['parameters'];
  runtimeSnapshot?: Record<string, unknown> | null | undefined;
  klineMetrics?: ReturnType<typeof buildKlineRuntimeMetrics> | null;
  metricsRecord?: Record<string, unknown> | undefined;
  metricsFromItem?: Record<string, unknown> | undefined;
}): string[] => {
  const runtimeSnapshot = options.runtimeSnapshot ?? null;
  const summary = runtimeSnapshot?.summary as Record<string, unknown> | undefined;
  const dataPush = runtimeSnapshot?.data_push as Record<string, unknown> | undefined;
  const subscription = runtimeSnapshot?.subscription as Record<string, unknown> | undefined;
  const paramsValue = Array.isArray(options.parameters)
    ? options.parameters.find((p) => p?.name === 'intervals')?.value
    : null;
  const listCandidates: Array<unknown> = [
    summary?.['intervals'],
    summary?.['target_intervals'],
    summary?.['subscription_intervals'],
    dataPush?.['intervals'],
    subscription?.['intervals'],
    options.metricsRecord?.['intervals'],
    options.metricsFromItem?.['intervals'],
    paramsValue
  ];
  for (const candidate of listCandidates) {
    const intervals = coerceIntervalList(candidate);
    if (intervals.length) {
      return intervals;
    }
  }
  const fromSubscriptions = extractIntervalsFromSubscriptions(runtimeSnapshot?.subscriptions);
  if (fromSubscriptions.length) {
    return fromSubscriptions;
  }
  return [];
};

function StrategiesPanel({
  strategies,
  onInspect,
  onEdit,
  onToggle,
  onCreate,
  onRefresh,
  metricsById,
  performanceById,
  runtimeById,
  onSelectSymbol
}: StrategiesPanelProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [performanceOpen, setPerformanceOpen] = useState<boolean>(false);
  const [statusScope, setStatusScope] = useState<'running' | 'all'>('running');
  const [selectedFilter, setSelectedFilter] = useState<'__ALL__' | 'DOM' | 'Bar' | 'AI' | 'Screener'>('__ALL__');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const { statusById: subscriptionResyncStatus, resync } = useStrategiesResyncController();
  const dispatch = useAppDispatch();
  const authToken = useAppSelector((state) => (state as { auth?: { token?: string | null } }).auth?.token ?? null);
  const licenseSnapshot = useAppSelector((state) => state.license.snapshot);
  const simulationLocked = Boolean(
    licenseSnapshot
    && !isCloudAdminRuntimeLease(licenseSnapshot.runtime_lease)
    && licenseSnapshot.runtime_lease?.entitlements?.['local_trading.simulation.enabled'] !== true
  );
  const riskLogsById = useAppSelector((state) => state.strategies.riskLogs);
  const riskLogsStatusById = useAppSelector((state) => state.strategies.riskLogsStatus);
  const statusLabelMap = buildStatusLabelMap(t);
  const modeLabelMap = buildModeLabelMap(t);

  const actionOptions = useMemo(
    () =>
      [
        { value: 'ee', label: 'EE', onClick: () => navigate('/exit-engine') },
        { value: 'sim', label: 'Sim', onClick: () => navigate('/simulation') },
        { value: 'add', label: t('dashboard_strategies.actions.add'), onClick: onCreate },
        onRefresh ? { value: 'refresh', label: t('dashboard_strategies.actions.refresh'), onClick: onRefresh } : null,
        { value: 'performance', label: t('dashboard_strategies.actions.performance'), onClick: () => setPerformanceOpen(true) }
      ].filter(Boolean) as Array<{ value: string; label: string; onClick?: () => void }>,
    [navigate, onCreate, onRefresh, t]
  );

  const visibleStrategies = useMemo(() => {
    const scopedStrategies =
      statusScope === 'running'
        ? strategies.filter((strategy) => strategy.status === 'running' || strategy.status === 'starting')
        : strategies;
    if (selectedFilter === '__ALL__') {
      return scopedStrategies;
    }
    return scopedStrategies.filter((strategy) => resolveStrategyKind(strategy) === selectedFilter);
  }, [strategies, selectedFilter, statusScope]);
  const shouldUpdateRuntimeCountdown = useMemo(
    () =>
      visibleStrategies.some((strategy) => {
        const runtime = runtimeById?.[strategy.id] ?? null;
        return runtime?.status?.active !== true && Boolean(resolveRuntimeNextOpenAt(runtime));
      }),
    [runtimeById, visibleStrategies]
  );

  useEffect(() => {
    if (!shouldUpdateRuntimeCountdown) {
      return;
    }
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [shouldUpdateRuntimeCountdown]);

  useEffect(() => {
    if (!authToken) {
      return;
    }
    visibleStrategies.forEach((strategy) => {
      const id = strategy.id;
      const status = riskLogsStatusById[id] ?? 'idle';
      const cachedLogs = riskLogsById[id];
      if (status === 'idle' && !cachedLogs) {
        void dispatch(loadStrategyRiskLogs({ strategyId: id, limit: 1 }));
      }
    });
  }, [authToken, dispatch, riskLogsById, riskLogsStatusById, visibleStrategies]);

  const formatTimestamp = (value: string | null | undefined): string => {
    if (!value) {
      return '—';
    }
    const formatted = formatWithTimezone(
      value,
      {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      },
      DISPLAY_LOCALE,
      DEFAULT_MARKET_TIMEZONE
    );
    return formatted ?? value;
  };
  return (
    <>
      <PanelCard
        title={t('dashboard_strategies.title')}
        headerMeta={
          <div className={specStyles.headerControls}>
            <div className={specStyles.filterGroup}>
              <div className={specStyles.tagGroup}>
                {[
                  { key: 'running', label: t('dashboard_strategies.scope.running') },
                  { key: 'all', label: t('dashboard_strategies.scope.all') }
                ].map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={`${specStyles.tag} ${statusScope === item.key ? specStyles.tagSelected : ''}`}
                    onClick={() => setStatusScope(item.key as 'running' | 'all')}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className={specStyles.tagGroup}>
                {[{ key: '__ALL__', label: t('strategies.filters.all') }, ...['DOM', 'Bar', 'AI', 'Screener'].map((label) => ({ key: label, label }))].map(
                  (item) => (
                    <button
                      key={item.key}
                      type="button"
                      className={`${specStyles.tag} ${selectedFilter === item.key ? specStyles.tagSelected : ''}`}
                      onClick={() => setSelectedFilter(item.key as '__ALL__' | 'DOM' | 'Bar' | 'AI' | 'Screener')}
                    >
                      {item.label}
                    </button>
                  )
                )}
              </div>
            </div>
            <div className={specStyles.actionGroup}>
              {actionOptions.map((action) => (
                <button
                  key={action.value}
                  type="button"
                  className={specStyles.actionButton}
                  onClick={action.onClick}
                  title={action.value === 'sim' && simulationLocked ? 'Runtime simulation requires Pro. Click to upgrade.' : undefined}
                >
                  {action.label}
                  {action.value === 'sim' && simulationLocked ? <ProLockIcon /> : null}
                </button>
              ))}
            </div>
          </div>
        }
      >
      {visibleStrategies.length === 0 ? (
        <div className={styles.empty}>{t('dashboard_strategies.empty')}</div>
      ) : (
        <div className={styles.grid}>
          {visibleStrategies.map((strategy) => {
            const statusClass = statusClassMap[strategy.status];
            const statusLabel = statusLabelMap[strategy.status];
            const isScreener = isScreenerStrategy(strategy);
            const { dailyPnl, dailyTrades } = isScreener
              ? { dailyPnl: null, dailyTrades: null }
              : getStrategyDailyStats(strategy, {
                  metrics: metricsById?.[strategy.id],
                  performance: performanceById?.[strategy.id]
                });
            const pnlClass =
              dailyPnl === null
                ? ''
                : dailyPnl >= 0
                ? styles.valuePositive
                : styles.valueNegative;

            const runtime: StrategyRuntimeDetail | null = (runtimeById?.[strategy.id] ?? null) as StrategyRuntimeDetail | null;
            const normalizedTemplateId =
              typeof strategy.templateId === 'string'
                ? strategy.templateId.trim().toLowerCase()
                : null;
            const strategyKind = resolveStrategyKind(strategy);
            const domMetricsList = strategyKind === 'DOM' ? buildDomRuntimeMetrics(runtime) : null;
            const domMetrics = (() => {
              if (!domMetricsList || !domMetricsList.length) {
                return null;
              }
              const preferredSymbol =
                typeof strategy.symbol === 'string' ? strategy.symbol.trim() : '';
              if (preferredSymbol) {
                const matched = domMetricsList.find(
                  (metrics) => (metrics.dataPushSymbol ?? '').trim() === preferredSymbol
                );
                if (matched) {
                  return matched;
                }
              }
              return domMetricsList[0];
            })();
            const klineMetrics =
              strategyKind === 'Bar'
                ? buildKlineRuntimeMetrics(runtime, normalizedTemplateId)
                : null;
            const runtimeSnapshot = runtime?.snapshot as Record<string, unknown> | null | undefined;
            const metricsRecord = metricsById?.[strategy.id]?.metrics as Record<string, unknown> | undefined;
            const metricsFromItem = strategy.metricsSnapshot?.metrics as Record<string, unknown> | undefined;
            const intervalListForCard = resolveIntervalList({
              parameters: strategy.parameters,
              runtimeSnapshot,
              klineMetrics,
              metricsRecord,
              metricsFromItem
            });
            const primaryIntervalForCard =
              intervalListForCard[0] ??
              klineMetrics?.intervalLabel ??
              klineMetrics?.interval ??
              null;
            const subscriptionStalenessText = resolvePrimarySubscriptionStaleness(
              runtimeSnapshot,
              primaryIntervalForCard
            );
            const riskLogSummary =
              summarizeRiskLogEntry(riskLogsById[strategy.id]?.[0]) ??
              extractRiskLogSummary(runtimeSnapshot);
            const signalLogSummary = extractSignalLogSummary(klineMetrics);
            const signalLogTimeText = formatClockTime(signalLogSummary?.timestamp ?? null);
            const signalLogMessageText =
              signalLogSummary
                ? [signalLogSummary.message ?? '—', signalLogTimeText].filter(Boolean).join(' ')
                : null;
            const signalLogTitle =
              signalLogSummary
                ? [signalLogSummary.label, signalLogSummary.message, signalLogTimeText]
                    .filter(Boolean)
                    .join(' ')
                : undefined;
            const hasSubscriptionData = !!(domMetrics || klineMetrics);
            const receivingInfo = (() => {
              // Desired format: "Dom/Bar: On/Off/Linking"
              const makeLabel = (kind: 'DOM' | 'Bar' | 'AI' | 'Screener' | null): string => {
                if (kind === 'DOM') return 'Dom';
                if (kind === 'Bar') return 'Bar';
                if (kind === 'Screener') return 'Screener';
                return '';
              };

              const label = makeLabel(strategyKind);
              if (domMetrics) {
                const status: 'On' | 'Off' | 'Linking' =
                  domMetrics.isReceivingData === true
                    ? 'On'
                    : domMetrics.awaitingData
                    ? 'Linking'
                    : 'Off';
                return { label, status } as const;
              }

              if (klineMetrics) {
                const phases = klineMetrics.phases || [];
                // Check if all phases are in a healthy state (success tone)
                // We treat "active", "running", "connected" as success (mapped in runtimeMetrics)
                const allSuccess = phases.length > 0 && phases.every((p) => p.statusTone === 'success');
                const anyError = phases.some((p) => p.statusTone === 'error' || p.statusTone === 'warning');

                let status: 'On' | 'Off' | 'Linking';
                if (allSuccess) {
                  status = 'On';
                } else if (anyError) {
                  status = 'Off';
                } else {
                  status = 'Linking';
                }
                return { label, status } as const;
              }

              return { label: label || '—', status: 'Off' as const };
            })();
            const receivingStatusText = `${receivingInfo.label}: ${receivingInfo.status}`;
            const receivingStatusClass =
              receivingInfo.status === 'On'
                ? styles.runtimeStatusOn
                : receivingInfo.status === 'Off'
                ? styles.runtimeStatusOff
                : styles.runtimeStatusLinking;
            const runtimeRefreshedAt = runtime?.snapshot?.refreshedAt ?? null;
            const nextOpenAt = resolveRuntimeNextOpenAt(runtime);
            const nextOpenCountdown = formatNextOpenCountdown(nextOpenAt, nowMs);
            const nextOpenText = formatNextOpenAt(nextOpenAt, DISPLAY_LOCALE, DEFAULT_MARKET_TIMEZONE);
            const showNextOpen =
              Boolean(nextOpenAt) &&
              runtime?.status?.active !== true &&
              Boolean(nextOpenText) &&
              Boolean(nextOpenCountdown);
            const resyncStatus = subscriptionResyncStatus?.[strategy.id] ?? 'idle';
            const resyncPending = resyncStatus === 'loading';

            const handleRuntimeResync = async (event: MouseEvent<HTMLButtonElement>) => {
              event.stopPropagation();
              if (resyncPending) {
                return;
              }
              await resync(strategy);
            };

            const handleInspect = () => {
              onInspect(strategy);
            };

            const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
              if (event.currentTarget !== event.target) {
                return;
              }
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                handleInspect();
              }
            };

            const handleEdit = (event: MouseEvent<HTMLButtonElement>) => {
              event.stopPropagation();
              onEdit(strategy);
            };

            const handleToggle = (event: MouseEvent<HTMLButtonElement>) => {
              event.stopPropagation();
              onToggle(strategy);
            };

            const handleSymbolClick = (event: MouseEvent<HTMLButtonElement>) => {
              event.stopPropagation();
              const symbol = (strategy.symbol ?? '').trim();
              if (symbol) {
                onSelectSymbol?.(symbol);
              }
            };

            return (
              <div
                key={strategy.id}
                className={styles.card}
                onClick={handleInspect}
                onKeyDown={handleKeyDown}
                role="button"
                tabIndex={0}
              >
                <div className={styles.cardHeader}>
                  <div className={styles.titleGroup}>
                    <span className={styles.name}>{strategy.name}</span>
                    <div className={styles.meta}>
                      <button
                        type="button"
                        className={`${styles.symbol} ${styles.symbolLink}`}
                        onClick={handleSymbolClick}
                      >
                        {strategy.symbol ?? ''}
                      </button>
                      {(() => {
                            const runtimeSnapshot = runtime?.snapshot as Record<string, unknown> | null | undefined;
                            const summary = runtimeSnapshot?.summary as Record<string, unknown> | undefined;
                            const dataPush = runtimeSnapshot?.data_push as Record<string, unknown> | undefined;
                            const subscription = runtimeSnapshot?.subscription as Record<string, unknown> | undefined;
                            const metricsRecord = metricsById?.[strategy.id]?.metrics as Record<string, unknown> | undefined;
                            const metricsFromItem = strategy.metricsSnapshot?.metrics as Record<string, unknown> | undefined;
                            const intervalList = resolveIntervalList({
                              parameters: strategy.parameters,
                              runtimeSnapshot,
                              klineMetrics,
                              metricsRecord,
                              metricsFromItem
                            });
                            const fromParametersInterval = Array.isArray(strategy.parameters)
                              ? (strategy.parameters.find((p) => p?.name === 'interval')?.value as string | null)
                              : null;
                            const fromParametersTimeframe = Array.isArray(strategy.parameters)
                              ? (strategy.parameters.find((p) => p?.name === 'timeframe')?.value as string | null)
                              : null;
                            const fromParametersBarMinutes = Array.isArray(strategy.parameters)
                              ? (strategy.parameters.find((p) => p?.name === 'barMinutes' || p?.name === 'bar_minutes')?.value as number | string | null)
                              : null;
                            const fromParametersIntervalSeconds = Array.isArray(strategy.parameters)
                              ? (strategy.parameters.find((p) => p?.name === 'intervalSeconds')?.value as number | string | null)
                              : null;

                            const candidates: Array<unknown> = [
                              klineMetrics?.intervalLabel,
                              klineMetrics?.interval,
                              summary?.['interval_label'],
                              summary?.['interval'],
                              summary?.['candle_interval'],
                              summary?.['kline_interval'],
                              summary?.['timeframe'],
                              dataPush?.['interval_label'],
                              dataPush?.['interval'],
                              dataPush?.['subscription_interval'],
                              dataPush?.['timeframe'],
                              subscription?.['interval_label'],
                              subscription?.['interval'],
                              subscription?.['subscription_interval'],
                              subscription?.['timeframe'],
                              metricsRecord?.['interval_label'],
                              metricsRecord?.['interval'],
                              metricsRecord?.['candle_interval'],
                              metricsRecord?.['subscription_interval'],
                              metricsRecord?.['timeframe'],
                              metricsFromItem?.['interval_label'],
                              metricsFromItem?.['interval'],
                              metricsFromItem?.['candle_interval'],
                              metricsFromItem?.['subscription_interval'],
                              metricsFromItem?.['timeframe'],
                              fromParametersInterval,
                              fromParametersTimeframe
                            ];

                            let label: string | null = null;
                            for (const v of candidates) {
                              const normalized = normalizeIntervalText(v);
                              if (normalized) {
                                label = normalized;
                                break;
                              }
                              if (typeof v === 'string') {
                                const trimmed = v.trim();
                                if (trimmed) {
                                  label = trimmed;
                                  break;
                                }
                              }
                            }

                            if (!label) {
                              const minutesCandidates: Array<unknown> = [
                                metricsRecord?.['bar_minutes'],
                                summary?.['bar_minutes'],
                                dataPush?.['bar_minutes'],
                                subscription?.['bar_minutes'],
                                fromParametersBarMinutes,
                                metricsFromItem?.['bar_minutes']
                              ];
                              for (const mv of minutesCandidates) {
                                if (typeof mv === 'number' && Number.isFinite(mv) && mv > 0) {
                                  label = `${mv}m`;
                                  break;
                                }
                                if (typeof mv === 'string') {
                                  const trimmed = mv.trim();
                                  if (!trimmed) continue;
                                  const asNum = Number(trimmed);
                                  if (Number.isFinite(asNum) && asNum > 0) {
                                    label = `${asNum}m`;
                                    break;
                                  }
                                }
                              }
                            }

                            if (!label) {
                              const secondsCandidates: Array<unknown> = [
                                metricsRecord?.['intervalSeconds'],
                                summary?.['intervalSeconds'],
                                dataPush?.['intervalSeconds'],
                                subscription?.['intervalSeconds'],
                                fromParametersIntervalSeconds,
                                metricsFromItem?.['intervalSeconds']
                              ];
                              for (const sv of secondsCandidates) {
                                const toNum = (v: unknown): number | null => {
                                  if (typeof v === 'number' && Number.isFinite(v)) return v;
                                  if (typeof v === 'string') {
                                    const n = Number(v.trim());
                                    return Number.isFinite(n) ? n : null;
                                  }
                                  return null;
                                };
                                const val = toNum(sv);
                                if (val && val > 0) {
                                  label = val % 60 === 0 ? `${val / 60}m` : `${val}s`;
                                  break;
                                }
                              }
                            }

                            if (!label) {
                              const stageCache = (summary?.['stage_cache'] ?? summary?.['stages']) as unknown;
                              const toStageMinutes = (entry: unknown): number | null => {
                                if (!entry || typeof entry !== 'object') return null;
                                const rec = entry as Record<string, unknown>;
                                const min = rec['minutes'];
                                if (typeof min === 'number' && Number.isFinite(min) && min > 0) return min;
                                if (typeof min === 'string') {
                                  const n = Number(min.trim());
                                  return Number.isFinite(n) && n > 0 ? n : null;
                                }
                                return null;
                              };
                              if (stageCache && typeof stageCache === 'object') {
                                const entries: Array<[string, unknown]> = Object.entries(stageCache as Record<string, unknown>);
                                let candidateMinutes: number | null = null;
                                for (const [key, value] of entries) {
                                  const mv = toStageMinutes(value);
                                  if (mv && mv > 0) {
                                    candidateMinutes = mv;
                                    break;
                                  }
                                  if (typeof key === 'string') {
                                    const m = key.match(/ORB(\d+)/i);
                                    if (m && m[1]) {
                                      const num = Number(m[1]);
                                      if (Number.isFinite(num) && num > 0) {
                                        candidateMinutes = num;
                                        break;
                                      }
                                    }
                                  }
                                }
                                if (candidateMinutes && candidateMinutes > 0) {
                                  label = `${candidateMinutes}m`;
                                }
                              }
                            }

                            const badgeItems = intervalList.length ? intervalList : label ? [label] : [];
                            if (badgeItems.length) {
                              return (
                                <span className={styles.intervalBadgeGroup}>
                                  {badgeItems.map((item) => (
                                    <span key={item} className={styles.intervalBadge}>
                                      {item}
                                    </span>
                                  ))}
                                </span>
                              );
                            }
                            return (
                              <span className={styles.mode}>{modeLabelMap[strategy.mode]}</span>
                            );
                        })()}
                    </div>
                  </div>
                  <span className={`${styles.statusBadge} ${statusClass}`}>{statusLabel}</span>
                </div>
                <div className={styles.metrics}>
                  <div className={styles.metricItem}>
                    <span className={styles.metricLabel}>{t('dashboard_strategies.card.metrics.daily_pnl')}</span>
                    <span className={`${styles.metricValue} ${pnlClass}`}>
                      {formatDailyPnl(dailyPnl)}
                    </span>
                  </div>
                  <div className={styles.metricItem}>
                    <span className={styles.metricLabel}>{t('dashboard_strategies.card.metrics.daily_trades')}</span>
                    <span className={styles.metricValue}>{formatDailyTrades(dailyTrades)}</span>
                  </div>
                </div>
                <div className={styles.runtimeRow}>
                  <div className={styles.runtimeStatusGroup}>
                    {hasSubscriptionData && (
                      receivingInfo.status === 'Off' ? (
                      <button
                        type="button"
                        className={`${styles.runtimeLabel} ${styles.runtimeStatusButton} ${receivingStatusClass}`}
                        onClick={handleRuntimeResync}
                        disabled={resyncPending}
                      >
                        {resyncPending ? t('strategies.runtime.ui.refreshing') : receivingStatusText}
                      </button>
                    ) : (
                      <span className={`${styles.runtimeLabel} ${receivingStatusClass}`}>
                        {receivingStatusText}
                      </span>
                      )
                    )}
                    <span className={styles.runtimeTime}>@ {formatTimestamp(runtimeRefreshedAt)}</span>
                  </div>
                  {subscriptionStalenessText ? (
                    <span className={styles.runtimeStaleness}>{subscriptionStalenessText}</span>
                  ) : null}
                  {showNextOpen ? (
                    <span className={styles.runtimeNextOpen}>
                      {t('strategies.runtime.next_open', 'Next open')} {nextOpenText} ({nextOpenCountdown})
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
                            <span className={styles.logSummaryText}>{formatClockTime(riskLogSummary.timestamp)}</span>
                          ) : null}
                        </>
                      ) : (
                        <span className={styles.logSummaryEmpty}>{t('strategies.runtime.risk', 'Risk')} —</span>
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
                        <span className={styles.logSummaryEmpty}>{t('strategies.runtime.signal', 'Signal')} —</span>
                      )}
                    </div>
                  </div>
                  <div className={styles.actionButtonsColumn}>
                    <button
                      type="button"
                      className={`${styles.actionButton} ${styles.subtleButton}`}
                      onClick={handleEdit}
                    >
                      {t('dashboard_strategies.card.actions.edit')}
                    </button>
                    <button
                      type="button"
                      className={`${styles.actionButton} ${styles.primaryButton}`}
                      onClick={handleToggle}
                    >
                      {strategy.status === 'running' ? t('dashboard_strategies.card.actions.stop') : t('dashboard_strategies.card.actions.start')}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      </PanelCard>
      {performanceOpen ? (
        <Suspense fallback={null}>
          <StrategyPerformanceModal open={performanceOpen} onClose={() => setPerformanceOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}

export default StrategiesPanel;

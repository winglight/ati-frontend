import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import Modal from './Modal';
import LocalBarsPanel from './LocalBarsPanel';
import styles from './MarketDataModal.module.css';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import type { SymbolInfo } from '@features/dashboard/types';
import { addToast } from '@store/slices/toastSlice';
import {
  fetchMarketDirectory,
  refreshMarketDirectory,
  type MarketDirectoryResult
} from '@services/marketDirectoryApi';
import {
  fetchMarketDataRangeEntries,
  deleteMarketDataCacheSymbols,
  requestMarketDataCacheCompleteness,
  requestMarketDataCacheScan,
  fetchMarketHistoryCacheStatus,
  mapCacheCompleteness,
  mapCacheScanEvent,
  mapHistoricalBackfillLogEvent,
  requestHistoricalBackfill,
  type HistoricalBackfillScriptResponse,
  type HistoricalBackfillLogEvent,
  type MarketDataCacheCompleteness,
  type MarketDataCacheScanEvent,
  type MarketDataCacheSummary,
  type MarketDataCacheSymbol,
  type MarketDataCacheTimeframe,
  type MarketDataCatalogEntry,
  type MarketHistoryCacheTarget
} from '@services/marketDataAdminApi';
import {
  stopMarketSubscription,
  listActiveSubscriptions,
  resubscribeMarketSubscriptions,
  type ActiveSubscriptionSummaryPayload,
  type MarketSubscriptionStreamDiagnosticsPayload,
  type MarketSubscriptionStreamPayload,
  type MarketSubscriptionStreamSubscriberPayload,
  type MarketSubscriptionStreamType
} from '@services/marketApi';
import {
  setMarketDataSubscriptions,
  setMarketDataSubscriptionsStatus,
  setMarketDataSubscriptionsStreamingEnabled
} from '@store/slices/marketSubscriptionsSlice';
import { subscribeWebSocket, type WebSocketSubscription } from '@services/websocketHub';
import { buildDemoModeToast } from '@utils/demoMode';
import i18n, { useTranslation } from '@i18n';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

const SUBSCRIPTION_SOURCE_MAX_LENGTH = 10;

const truncateSubscriptionSource = (source: string): string => {
  const characters = Array.from(source);
  if (characters.length <= SUBSCRIPTION_SOURCE_MAX_LENGTH) {
    return source;
  }
  return `${characters.slice(0, SUBSCRIPTION_SOURCE_MAX_LENGTH).join('')}…`;
};

interface MarketDataModalProps {
  open: boolean;
  onClose: () => void;
}

type CoverageTreeNode = {
  id: string;
  label: string;
  items?: CoverageTreeLeaf[];
  children?: CoverageTreeNode[];
};

type CoverageTreeLeaf = {
  id: string;
  label: string;
  dataType: string;
  symbol: string;
  groupLabel: string;
  detailLabel: string;
};

type CoverageSelection = {
  nodeId: string;
  dataType: string;
  symbol: string;
  label: string;
  detailLabel: string;
};

type SubscriptionSortKey = 'type' | 'symbol' | 'timeframe' | 'updatedAt';

type SubscriptionSort = {
  key: SubscriptionSortKey;
  direction: 'asc' | 'desc';
};

type SubscriptionDisplayRow = {
  key: string;
  type: string;
  symbol: string;
  timeframe: string | null;
  updatedAt: string | null;
  stream: MarketSubscriptionStreamPayload;
  streamType: MarketSubscriptionStreamType;
  subscriber: MarketSubscriptionStreamSubscriberPayload | null;
};

type SubscriptionTableConfig = {
  streamType: MarketSubscriptionStreamType;
  title: string;
  rows: SubscriptionDisplayRow[];
};

const STOCK_TYPES = new Set(['STK', 'ETF', 'CFD']);
const FUTURES_TYPES = new Set(['FUT', 'FOP', 'FWD', 'CMDTY']);
const BAR_TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M', '1y'];
const BACKFILL_TIMEFRAME_OPTIONS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1d', '1w'];
const LTB_DATA_COVERAGE_MODAL_LABEL = 'LTB coverage modal data coverage';
const MARKET_CACHE_COVERAGE_TOPIC = 'market_data.cache_coverage';
const MARKET_CACHE_SCAN_TOPIC = 'market_data.cache_scan';
const MARKET_BACKFILL_LOG_TOPIC = 'market_data.backfill_log';

const TIMEFRAME_ORDER = new Map(BAR_TIMEFRAMES.map((timeframe, index) => [timeframe, index]));
const INDEX_FUTURE_ROOTS = new Set(['ES', 'MES', 'NQ', 'MNQ', 'YM', 'MYM', 'RTY', 'M2K']);

const compareTimeframes = (left: string, right: string): number => {
  const leftOrder = TIMEFRAME_ORDER.get(left) ?? Number.MAX_SAFE_INTEGER;
  const rightOrder = TIMEFRAME_ORDER.get(right) ?? Number.MAX_SAFE_INTEGER;
  if (leftOrder !== rightOrder) {
    return leftOrder - rightOrder;
  }
  return left.localeCompare(right);
};

const formatTimestamp = (value: string | null | undefined): string => {
  if (!value) {
    return '—';
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value;
  }
  return new Date(parsed).toLocaleString();
};

const formatFileSize = (value: number | null | undefined): string => {
  if (value == null || !Number.isFinite(value)) {
    return '—';
  }
  if (value <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let size = value;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  const display = index >= 2 ? size.toFixed(2) : size.toFixed(1);
  return `${display} ${units[index]}`;
};

const fileNameFromPath = (path: string | null | undefined): string | null => {
  if (!path) {
    return null;
  }
  const normalized = path.replace(/\\+/g, '/');
  const segments = normalized.split('/').filter(Boolean);
  return segments.length ? segments[segments.length - 1] : null;
};

const extractDateFromPath = (path: string | null | undefined): string | null => {
  if (!path) {
    return null;
  }
  const normalized = path.replace(/\\+/g, '/');
  const structured = normalized.match(/(\d{4})[/-](\d{2})[/-](\d{2})/);
  if (structured) {
    return `${structured[1]}-${structured[2]}-${structured[3]}`;
  }
  const compact = normalized.match(/(\d{4})(\d{2})(\d{2})/);
  if (compact) {
    return `${compact[1]}-${compact[2]}-${compact[3]}`;
  }
  return null;
};

const formatDomEntryLabel = (entry: MarketDataCatalogEntry): string => {
  return (
    extractDateFromPath(entry.path) ??
    fileNameFromPath(entry.path) ??
    '—'
  );
};

const formatRelativeDuration = (value: string | null | undefined): string => {
  if (!value) {
    return '—';
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return '—';
  }
  const now = Date.now();
  if (!Number.isFinite(now)) {
    return '—';
  }
  const diffMs = now - parsed;
  if (!Number.isFinite(diffMs) || diffMs < 0) {
    return '—';
  }
  const totalSeconds = Math.floor(diffMs / 1000);
  if (totalSeconds < 60) {
    return l(`${totalSeconds} seconds ago`, `${totalSeconds} 秒前`);
  }
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) {
    return l(`${totalMinutes} minutes ago`, `${totalMinutes} 分钟前`);
  }
  const totalHours = Math.floor(totalMinutes / 60);
  if (totalHours < 24) {
    return l(`${totalHours} hours ago`, `${totalHours} 小时前`);
  }
  const totalDays = Math.floor(totalHours / 24);
  return l(`${totalDays} days ago`, `${totalDays} 天前`);
};

// 安全读取 metadata.source 字段，避免 any 类型
const getMetadataSource = (metadata: unknown): string => {
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    const candidate = (metadata as Record<string, unknown>)['source'];
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  return '';
};

const formatOwnerId = (value: string | null | undefined): string => {
  if (!value) {
    return '';
  }
  return value;
};

const formatRelativeOrDash = (value: string | null | undefined): string =>
  formatRelativeDuration(value);


type BackfillWindowUnit = 'year' | 'month';

interface BackfillWindow {
  value: number;
  unit: BackfillWindowUnit;
}

const resolveBackfillWindow = (secType: string | null | undefined): BackfillWindow => {
  const fallback: BackfillWindow = { value: 1, unit: 'year' };
  if (!secType) {
    return fallback;
  }
  const normalized = secType.trim().toUpperCase();
  if (STOCK_TYPES.has(normalized)) {
    return { value: 10, unit: 'year' };
  }
  if (FUTURES_TYPES.has(normalized)) {
    return { value: 3, unit: 'month' };
  }
  return fallback;
};

const formatBackfillWindow = (window: BackfillWindow): string => {
  const unitLabel = window.unit === 'year' ? l('years', '年') : l('months', '个月');
  return `${window.value} ${unitLabel}`;
};

const toTimeframe = (interval: string): string => {
  if (interval.startsWith('bar_')) {
    return interval;
  }
  if (interval === '1M') {
    return 'bar_1mo';
  }
  return `bar_${interval}`;
};

const normalizeBackfillTimeframe = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }
  const match = /^(?:bar_)?(\d+)([smhdw])$/i.exec(trimmed);
  if (!match) {
    return null;
  }
  return `bar_${match[1]}${match[2].toLowerCase()}`;
};

const formatDateInputValue = (date: Date): string => date.toISOString().slice(0, 10);

const buildDefaultBackfillRange = () => {
  const end = new Date(Date.now());
  const start = new Date(end);
  start.setUTCFullYear(end.getUTCFullYear() - 1);
  return {
    start: formatDateInputValue(start),
    end: formatDateInputValue(end)
  };
};

const resolveSymbolRoot = (symbol: string): string => symbol.trim().toUpperCase().replace(/^FUT:/, '').replace(/\d+.*$/, '');

const isIndexFutureSymbol = (symbol: string): boolean => INDEX_FUTURE_ROOTS.has(resolveSymbolRoot(symbol));

const buildFutureHistoryLimit = () => {
  const max = new Date(Date.now());
  const min = new Date(max);
  min.setUTCFullYear(max.getUTCFullYear() - 2);
  return {
    min: formatDateInputValue(min),
    max: formatDateInputValue(max)
  };
};

const isBackfillFailureLogLine = (line: string): boolean => {
  const trimmed = line.trim();
  return (
    /^Backfill result:\s*(FAILED|PARTIAL)\b/i.test(trimmed) ||
    /\bstatus=(FAILED|PARTIAL)\b/i.test(trimmed) ||
    /^ERROR:\s*Backfill job .* returned 0 records\b/i.test(trimmed) ||
    /^Failed to backfill\b/i.test(trimmed) ||
    /^Backfill script failed\b/i.test(trimmed) ||
    /No contract details returned for historical request/i.test(trimmed)
  );
};

type BackfillChunkProgress = {
  current: number;
  total: number;
};

const BACKFILL_CHUNK_PROGRESS_PATTERN = /(?:^|\b)(?:for\s+)?chunk\s+(\d+)\s*\/\s*(\d+)\b/i;

const extractBackfillChunkProgress = (line: string): BackfillChunkProgress | null => {
  const match = BACKFILL_CHUNK_PROGRESS_PATTERN.exec(line);
  if (!match) {
    return null;
  }
  const current = Number.parseInt(match[1] ?? '', 10);
  const total = Number.parseInt(match[2] ?? '', 10);
  if (!Number.isFinite(current) || !Number.isFinite(total) || current <= 0 || total <= 0) {
    return null;
  }
  return {
    current: Math.min(current, total),
    total
  };
};

const toIsoRangeBoundary = (value: string, type: 'start' | 'end'): string => {
  if (!value) {
    return '';
  }
  const suffix = type === 'start' ? 'T00:00:00Z' : 'T23:59:59Z';
  return `${value}${suffix}`;
};

const buildClientIdFallbacks = (clientId: number): number[] =>
  Array.from({ length: 5 }, (_, index) => clientId + index + 1);

const describeSubscriptionTelemetry = (telemetry?: Record<string, unknown>): string => {
  if (!telemetry) {
    return '—';
  }

  const normalizeValue = (value: unknown): string | null => {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      return trimmed ? trimmed : null;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    return null;
  };

  const resolvePreferredKey = (key: string): string | null => normalizeValue(telemetry[key]);

  const preferred =
    resolvePreferredKey('source') ??
    resolvePreferredKey('origin') ??
    resolvePreferredKey('channel');
  if (preferred) {
    return preferred;
  }

  const MAX_LABEL_LENGTH = 80;
  const truncateSummary = (value: string): string => {
    const normalized = value.replace(/\s+/g, ' ').trim();
    if (!normalized) {
      return '—';
    }
    if (normalized.length <= MAX_LABEL_LENGTH) {
      return normalized;
    }
    return `${normalized.slice(0, MAX_LABEL_LENGTH - 1)}…`;
  };

  const fallbackKeys = ['stream', 'status', 'message'];
  for (const key of fallbackKeys) {
    const candidate = resolvePreferredKey(key);
    if (candidate) {
      return truncateSummary(candidate);
    }
  }

  return '—';
};

const normalizeValueForSerialization = (value: unknown): unknown => {
  if (value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => normalizeValueForSerialization(entry));
  }
  if (typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        acc[key] = normalizeValueForSerialization(
          (value as Record<string, unknown>)[key]
        );
        return acc;
      }, {});
  }
  return value;
};

const serializeRecord = (value?: Record<string, unknown> | null): string => {
  if (!value) {
    return '';
  }
  return JSON.stringify(normalizeValueForSerialization(value));
};

const areSubscribersEqual = (
  left: MarketSubscriptionStreamSubscriberPayload[],
  right: MarketSubscriptionStreamSubscriberPayload[]
): boolean => {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (
      a.ownerId !== b.ownerId ||
      a.source !== b.source ||
      a.referenceCount !== b.referenceCount ||
      a.name !== b.name ||
      a.subscribedAt !== b.subscribedAt ||
      a.pushedAt !== b.pushedAt ||
      serializeRecord(a.metadata) !== serializeRecord(b.metadata) ||
      serializeRecord(a.features as Record<string, unknown> | null) !==
        serializeRecord(b.features as Record<string, unknown> | null)
    ) {
      return false;
    }
  }
  return true;
};

const toRequestToken = (requestId: string | number | null | undefined): string => {
  if (requestId === null || requestId === undefined) {
    return '';
  }
  return typeof requestId === 'string' ? requestId : String(requestId);
};

const areStreamsEqual = (
  left: MarketSubscriptionStreamPayload[],
  right: MarketSubscriptionStreamPayload[]
): boolean => {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (
      a.streamType !== b.streamType ||
      (a.subscriptionId ?? '') !== (b.subscriptionId ?? '') ||
      (a.enabled ?? false) !== (b.enabled ?? false) ||
      (a.ownerCount ?? null) !== (b.ownerCount ?? null) ||
      (a.totalReferences ?? null) !== (b.totalReferences ?? null) ||
      toRequestToken(a.requestId ?? null) !== toRequestToken(b.requestId ?? null) ||
      serializeRecord(a.metadata) !== serializeRecord(b.metadata) ||
      serializeRecord(a.diagnostics as Record<string, unknown> | null) !==
        serializeRecord(b.diagnostics as Record<string, unknown> | null) ||
      serializeRecord(a.features as Record<string, unknown> | null) !==
        serializeRecord(b.features as Record<string, unknown> | null) ||
      !areSubscribersEqual(a.subscribers ?? [], b.subscribers ?? [])
    ) {
      return false;
    }
  }
  return true;
};

const areSubscriptionsEqual = (
  left: ActiveSubscriptionSummaryPayload,
  right: ActiveSubscriptionSummaryPayload
): boolean => {
  if (left === right) {
    return true;
  }
  if (left.subscriptionId !== right.subscriptionId) {
    return false;
  }
  if ((left.symbol ?? '') !== (right.symbol ?? '')) {
    return false;
  }
  if ((left.secType ?? null) !== (right.secType ?? null)) {
    return false;
  }
  return areStreamsEqual(left.streams ?? [], right.streams ?? []);
};

function MarketDataModal({ open, onClose }: MarketDataModalProps) {
  useTranslation();
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token);
  const demoMode = useAppSelector((state) => Boolean(state.system.info?.demoMode));
  const [activeTab, setActiveTab] = useState<'cache' | 'subscriptions' | 'history' | 'local'>('subscriptions');
  const [symbols, setSymbols] = useState<SymbolInfo[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState<string>('');
  const [coverageSelection, setCoverageSelection] = useState<CoverageSelection | null>(null);
  const [coverageEntries, setCoverageEntries] = useState<MarketDataCatalogEntry[]>([]);
  const [coverageLoading, setCoverageLoading] = useState(false);
  const [coverageLastRefreshed, setCoverageLastRefreshed] = useState<string | null>(null);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [backfillCommand, setBackfillCommand] = useState<string>('');
  const [backfillPid, setBackfillPid] = useState<number | null>(null);
  const [backfillStatus, setBackfillStatus] = useState<'idle' | 'running' | 'completed' | 'failed'>('idle');
  const [backfillLogs, setBackfillLogs] = useState<string[]>([]);
  const [ibClientId, setIbClientId] = useState<number>(101);
  const [backfillSymbolInput, setBackfillSymbolInput] = useState<string>('');
  const [backfillStartDate, setBackfillStartDate] = useState<string>('');
  const [backfillEndDate, setBackfillEndDate] = useState<string>('');
  const [selectedBackfillTimeframe, setSelectedBackfillTimeframe] = useState<string>('bar_1m');
  const [error, setError] = useState<string | null>(null);
  const [cacheSummary, setCacheSummary] = useState<MarketDataCacheSummary | null>(null);
  const [cacheLoading, setCacheLoading] = useState(false);
  const [cacheDeleting, setCacheDeleting] = useState(false);
  const [cacheSelectedSymbols, setCacheSelectedSymbols] = useState<string[]>([]);
  const [activeCacheSymbol, setActiveCacheSymbol] = useState<string>('');
  const [activeCacheTimeframe, setActiveCacheTimeframe] = useState<string>('');
  const [activeCacheYear, setActiveCacheYear] = useState<number | null>(null);
  const [cacheScanKeys, setCacheScanKeys] = useState<Set<string>>(new Set());
  const [cacheSocketReady, setCacheSocketReady] = useState(false);
  const cacheCompletenessRequestedRef = useRef<Set<string>>(new Set());
  const cacheScanRequestedRef = useRef<Set<string>>(new Set());
  const cacheTimeframeUserSelectedRef = useRef(false);
  const cacheSocketRef = useRef<WebSocketSubscription | null>(null);
  const backfillPidRef = useRef<number | null>(null);
  const backfillFailureRef = useRef(false);
  const [subscriptionSort, setSubscriptionSort] = useState<SubscriptionSort>({
    key: 'type',
    direction: 'asc'
  });
  const {
    items: subscriptionItems,
    status: subscriptionStatus,
    error: subscriptionError,
    updatedAt: subscriptionUpdatedAt,
    telemetry: subscriptionTelemetry
  } = useAppSelector((state) => state.marketSubscriptions);
  // File-backed cache management and product backfill were removed.  Redis
  // history status remains available on the Historical Cache tab.
  const showCacheTab = false;

  useEffect(() => {
    if (!showCacheTab && activeTab === 'cache') {
      setActiveTab('subscriptions');
    }
  }, [activeTab, showCacheTab]);
  const [stoppingKey, setStoppingKey] = useState<string | null>(null);
  const [resubscribingKey, setResubscribingKey] = useState<string | null>(null);
  const subscriptionsInitialRefreshKeyRef = useRef<string>('');
  const [historyCacheItems, setHistoryCacheItems] = useState<MarketHistoryCacheTarget[]>([]);
  const [historyCacheLoading, setHistoryCacheLoading] = useState(false);
  const [historyCacheError, setHistoryCacheError] = useState<string | null>(null);
  const stopKeyFor = useCallback(
    (
      subscriptionId: string,
      streamType: MarketSubscriptionStreamType,
      ownerId?: string | null
    ) => `${subscriptionId}:${streamType}:${ownerId ?? ''}`,
    []
  );

  const applyDirectoryResult = useCallback((result: MarketDirectoryResult) => {
    setSymbols(result.symbols);
    setError(null);
  }, []);

  const refreshDirectory = useCallback(async () => {
    if (!token) {
      setError(l('Authentication is missing from the current session', '当前会话缺少认证信息'));
      return;
    }
    setDirectoryLoading(true);
    try {
      const result = await refreshMarketDirectory(token);
      applyDirectoryResult(result);
    } catch (refreshError) {
      try {
        const fallbackResult = await fetchMarketDirectory(token);
        applyDirectoryResult(fallbackResult);
      } catch (fallbackError) {
        const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : null;
        const refreshMessage = refreshError instanceof Error ? refreshError.message : null;
        setError(fallbackMessage ?? refreshMessage ?? l('Failed to refresh market directory', '刷新行情目录失败'));
      }
    } finally {
      setDirectoryLoading(false);
    }
  }, [applyDirectoryResult, token]);

  const cacheScanKeyFor = useCallback(
    (params: { symbol?: string | null; timeframe?: string | null; year?: number | null; refresh?: boolean } = {}) =>
      `${params.symbol ?? '*'}:${params.timeframe ?? '*'}:${params.year ?? '*'}:${params.refresh ? 'refresh' : 'cache'}`,
    []
  );

  const requestCacheScan = useCallback(
    async (params: { refresh?: boolean; symbol?: string | null; timeframe?: string | null; year?: number | null } = {}) => {
      if (demoMode) {
        dispatch(addToast(buildDemoModeToast()));
        return;
      }
      if (!token) {
        setError(l('Authentication is missing from the current session', '当前会话缺少认证信息'));
        return;
      }
      const key = cacheScanKeyFor(params);
      if (cacheScanRequestedRef.current.has(key)) {
        return;
      }
      cacheScanRequestedRef.current.add(key);
      setCacheScanKeys((previous) => new Set(previous).add(key));
      setCacheLoading(true);
      try {
        await requestMarketDataCacheScan(token, params);
        setError(null);
      } catch (cacheError) {
        cacheScanRequestedRef.current.delete(key);
        setCacheScanKeys((previous) => {
          const next = new Set(previous);
          next.delete(key);
          return next;
        });
        const message = cacheError instanceof Error ? cacheError.message : l('Failed to start cache scan', '启动缓存扫描失败');
        setError(message);
        setCacheLoading(false);
      }
    },
    [cacheScanKeyFor, demoMode, dispatch, token]
  );

  const applyCacheScanEvent = useCallback((event: MarketDataCacheScanEvent) => {
    if (event.phase === 'started') {
      setCacheLoading(true);
      setCacheScanKeys((previous) => new Set(previous).add(cacheScanKeyFor(event)));
      setError(null);
      setCacheSummary((previous) => previous ?? { symbols: [], lastRefreshed: null });
      return;
    }
    if (event.phase === 'error') {
      setCacheScanKeys(new Set());
      setCacheLoading(false);
      setError(event.message ?? l('Cache scan failed', '缓存扫描失败'));
      return;
    }
    if (event.phase === 'complete') {
      const completedKey = cacheScanKeyFor(event);
      cacheScanRequestedRef.current.delete(completedKey);
      cacheScanRequestedRef.current.delete(cacheScanKeyFor({ symbol: event.symbol, timeframe: event.timeframe }));
      cacheScanRequestedRef.current.delete(cacheScanKeyFor({ symbol: event.symbol, timeframe: event.timeframe, year: event.year }));
      cacheScanRequestedRef.current.delete(cacheScanKeyFor({ symbol: event.symbol, timeframe: event.timeframe, year: event.year, refresh: true }));
      setCacheScanKeys((previous) => {
        const next = new Set(previous);
        next.delete(completedKey);
        next.delete(cacheScanKeyFor({ symbol: event.symbol, timeframe: event.timeframe }));
        next.delete(cacheScanKeyFor({ symbol: event.symbol, timeframe: event.timeframe, year: event.year }));
        next.delete(cacheScanKeyFor({ symbol: event.symbol, timeframe: event.timeframe, year: event.year, refresh: true }));
        return next;
      });
      setCacheLoading(false);
      setCacheSummary((previous) =>
        previous ? { ...previous, lastRefreshed: event.lastRefreshed ?? previous.lastRefreshed } : previous
      );
      return;
    }
    if (event.phase === 'symbol' && event.symbol) {
      const symbol = event.symbol;
      setCacheSummary((previous) => {
        const base = previous ?? { symbols: [], lastRefreshed: null };
        if (base.symbols.some((item) => item.symbol === symbol)) {
          return base;
        }
        return {
          ...base,
          symbols: [
            ...base.symbols,
            {
              symbol,
              timeframes: [],
              fileCount: event.fileCount,
              totalSize: event.totalSize
            }
          ].sort((a, b) => a.symbol.localeCompare(b.symbol))
        };
      });
      return;
    }
    if (event.phase === 'timeframe' && event.symbol && event.timeframe) {
      const symbol = event.symbol;
      const timeframe = event.timeframe;
      setCacheSummary((previous) => {
        const base = previous ?? { symbols: [], lastRefreshed: null };
        const symbolsNext = [...base.symbols];
        let symbolIndex = symbolsNext.findIndex((item) => item.symbol === symbol);
        if (symbolIndex < 0) {
          symbolsNext.push({ symbol, timeframes: [], fileCount: 0, totalSize: 0 });
          symbolsNext.sort((a, b) => a.symbol.localeCompare(b.symbol));
          symbolIndex = symbolsNext.findIndex((item) => item.symbol === symbol);
        }
        const symbolItem = symbolsNext[symbolIndex];
        const timeframes = [...symbolItem.timeframes];
        const existingIndex = timeframes.findIndex((item) => item.timeframe === timeframe);
        const timeframeItem: MarketDataCacheTimeframe = {
          timeframe,
          years: existingIndex >= 0 ? timeframes[existingIndex].years : [],
          fileCount: event.fileCount,
          totalSize: event.totalSize
        };
        if (existingIndex >= 0) {
          timeframes[existingIndex] = timeframeItem;
        } else {
          timeframes.push(timeframeItem);
        }
        timeframes.sort((a, b) => compareTimeframes(a.timeframe, b.timeframe));
        symbolsNext[symbolIndex] = {
          ...symbolItem,
          timeframes,
          fileCount: Math.max(symbolItem.fileCount, event.fileCount),
          totalSize: Math.max(symbolItem.totalSize, event.totalSize)
        };
        return { ...base, symbols: symbolsNext };
      });
      return;
    }
    if (event.phase === 'days' && event.symbol && event.timeframe && event.year != null) {
      const symbol = event.symbol;
      const timeframe = event.timeframe;
      const year = event.year;
      setCacheSummary((previous) => {
        const base = previous ?? { symbols: [], lastRefreshed: null };
        const symbolsNext = [...base.symbols];
        let symbolIndex = symbolsNext.findIndex((item) => item.symbol === symbol);
        if (symbolIndex < 0) {
          symbolsNext.push({ symbol, timeframes: [], fileCount: 0, totalSize: 0 });
          symbolsNext.sort((a, b) => a.symbol.localeCompare(b.symbol));
          symbolIndex = symbolsNext.findIndex((item) => item.symbol === symbol);
        }
        const symbolItem = symbolsNext[symbolIndex];
        const timeframes = [...symbolItem.timeframes];
        let timeframeIndex = timeframes.findIndex((item) => item.timeframe === timeframe);
        if (timeframeIndex < 0) {
          timeframes.push({ timeframe, years: [], fileCount: 0, totalSize: 0 });
          timeframes.sort((a, b) => compareTimeframes(a.timeframe, b.timeframe));
          timeframeIndex = timeframes.findIndex((item) => item.timeframe === timeframe);
        }
        const timeframeItem = timeframes[timeframeIndex];
        const years = [...timeframeItem.years];
        const yearIndex = years.findIndex((item) => item.year === year);
        const yearItem = {
          year,
          // A days scan is a complete snapshot for this year. Replace rather than
          // merge so a corrected scan clears any previously inferred dates.
          days: [...event.days].sort((a, b) => a.date.localeCompare(b.date))
        };
        if (yearIndex >= 0) {
          years[yearIndex] = yearItem;
        } else {
          years.push(yearItem);
        }
        years.sort((a, b) => b.year - a.year);
        timeframes[timeframeIndex] = {
          ...timeframeItem,
          years,
          fileCount: event.fileCount,
          totalSize: event.totalSize
        };
        symbolsNext[symbolIndex] = {
          ...symbolItem,
          timeframes,
          fileCount: Math.max(symbolItem.fileCount, event.fileCount),
          totalSize: Math.max(symbolItem.totalSize, event.totalSize)
        };
        return { ...base, symbols: symbolsNext };
      });
    }
  }, [cacheScanKeyFor]);

  const applyCacheCompleteness = useCallback((payload: MarketDataCacheCompleteness) => {
    setCacheSummary((previous) => {
      if (!previous) {
        return previous;
      }
      return {
        ...previous,
        symbols: previous.symbols.map((symbolItem) => {
          if (symbolItem.symbol !== payload.symbol) {
            return symbolItem;
          }
          return {
            ...symbolItem,
            timeframes: symbolItem.timeframes.map((timeframeItem) => {
              if (timeframeItem.timeframe !== payload.timeframe) {
                return timeframeItem;
              }
              const incomingDays = new Map(payload.days.map((day) => [day.date, day.status]));
              return {
                ...timeframeItem,
                years: timeframeItem.years.map((yearItem) => {
                  if (yearItem.year !== payload.year) {
                    return yearItem;
                  }
                  return {
                    ...yearItem,
                    days: yearItem.days.map((day) => ({
                      ...day,
                      status: incomingDays.get(day.date) ?? day.status
                    }))
                  };
                })
              };
            })
          };
        })
      };
    });
  }, []);

  const applyBackfillLogEvent = useCallback((payload: HistoricalBackfillLogEvent) => {
    if (payload.pid == null || payload.pid !== backfillPidRef.current) {
      return;
    }
    const timestamp = payload.updatedAt ? formatTimestamp(payload.updatedAt) : formatTimestamp(new Date().toISOString());
    if (payload.event === 'started') {
      backfillFailureRef.current = false;
      setBackfillStatus('running');
      setBackfillLogs((previous) => [
        ...previous,
        `[${timestamp}] ${payload.message ?? 'run_backfill started'}`
      ]);
      return;
    }
    if (payload.event === 'line') {
      const line = payload.line?.trimEnd();
      if (!line) {
        return;
      }
      if (isBackfillFailureLogLine(line)) {
        backfillFailureRef.current = true;
      }
      setBackfillLogs((previous) => [...previous.slice(-299), line]);
      return;
    }
    if (payload.event === 'exit') {
      const ok = payload.returnCode === 0 && !backfillFailureRef.current;
      setBackfilling(false);
      setBackfillStatus(ok ? 'completed' : 'failed');
      const message =
        payload.message && ok
          ? payload.message
          : ok
            ? 'run_backfill completed'
            : 'run_backfill failed';
      setBackfillLogs((previous) => [
        ...previous,
        `[${timestamp}] ${message} (exit=${payload.returnCode ?? 'unknown'})`
      ]);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    dispatch(setMarketDataSubscriptionsStreamingEnabled(true));
  }, [dispatch, open]);

  useEffect(() => {
    if (open && showCacheTab && activeTab === 'cache') void refreshDirectory();
  }, [activeTab, open, refreshDirectory, showCacheTab]);

  useEffect(() => {
    if (!open || !token || !showCacheTab || activeTab !== 'cache') {
      cacheSocketRef.current?.dispose();
      cacheSocketRef.current = null;
      setCacheSocketReady(false);
      return;
    }
    const subscription = subscribeWebSocket({
      name: 'market-data-cache',
      tokenProvider: () => token,
      onOpen: () => {
        setCacheSocketReady(true);
        subscription.send({
          action: 'subscribe',
          topics: [MARKET_CACHE_COVERAGE_TOPIC, MARKET_CACHE_SCAN_TOPIC, MARKET_BACKFILL_LOG_TOPIC]
        });
      },
      onMessage: (data) => {
        try {
          const envelope = JSON.parse(data) as {
            type?: string;
            event?: string;
            payload?: unknown;
          };
          if (envelope.type !== 'event') {
            return;
          }
          const payload =
            envelope.payload && typeof envelope.payload === 'object' ? envelope.payload : {};
          if (envelope.event === MARKET_CACHE_COVERAGE_TOPIC) {
            const completeness = mapCacheCompleteness(
              payload as Parameters<typeof mapCacheCompleteness>[0]
            );
            if (completeness) {
              applyCacheCompleteness(completeness);
            }
            return;
          }
          if (envelope.event === MARKET_CACHE_SCAN_TOPIC) {
            const scanEvent = mapCacheScanEvent(
              payload as Parameters<typeof mapCacheScanEvent>[0]
            );
            if (scanEvent) {
              applyCacheScanEvent(scanEvent);
            }
            return;
          }
          if (envelope.event === MARKET_BACKFILL_LOG_TOPIC) {
            const logEvent = mapHistoricalBackfillLogEvent(payload);
            if (logEvent) {
              applyBackfillLogEvent(logEvent);
            }
          }
        } catch (_error) {
          void _error;
        }
      }
    });
    cacheSocketRef.current = subscription;
    return () => {
      subscription.dispose();
      if (cacheSocketRef.current === subscription) {
        cacheSocketRef.current = null;
        setCacheSocketReady(false);
      }
    };
  }, [activeTab, applyBackfillLogEvent, applyCacheCompleteness, applyCacheScanEvent, open, showCacheTab, token]);

  useEffect(() => {
    if (!open || activeTab !== 'cache' || !cacheSocketReady || !token) {
      return;
    }
    void requestCacheScan();
  }, [activeTab, cacheSocketReady, open, requestCacheScan, token]);

  useEffect(() => {
    if (!open) {
      return;
    }
    if (!symbols.length) {
      setSelectedSymbol('');
      return;
    }
    setSelectedSymbol((previous) => {
      if (previous && symbols.some((item) => item.symbol === previous)) {
        return previous;
      }
      return symbols[0]?.symbol ?? '';
    });
  }, [open, symbols]);

  useEffect(() => {
    if (!coverageSelection) {
      return;
    }
    const stillExists = symbols.some((item) => item.symbol === coverageSelection.symbol);
    if (stillExists) {
      return;
    }
    setCoverageSelection(null);
    setCoverageEntries([]);
    setCoverageLastRefreshed(null);
  }, [coverageSelection, symbols]);

  const currentSymbol = useMemo(
    () => symbols.find((item) => item.symbol === selectedSymbol) ?? null,
    [symbols, selectedSymbol]
  );

  const derivedBackfillWindow = useMemo(
    () => resolveBackfillWindow(currentSymbol?.secType ?? null),
    [currentSymbol?.secType]
  );

  const derivedTimeframeDescription = useMemo(() => {
    if (!currentSymbol?.secType) {
      return l('Default: 1 year', '默认 1 年');
    }
    const recommended = formatBackfillWindow(derivedBackfillWindow);
    return l(`Default: 1 year (${currentSymbol.secType} recommended: ${recommended})`, `默认 1 年（${currentSymbol.secType} 推荐：${recommended}）`);
  }, [currentSymbol?.secType, derivedBackfillWindow]);

  const sortedSymbols = useMemo(
    () => [...symbols].sort((a, b) => a.symbol.localeCompare(b.symbol)),
    [symbols]
  );

  const coverageTreeNodes = useMemo<CoverageTreeNode[]>(() => {
    const buildGroupItems = (
      groupLabel: string,
      dataType: string,
      labelBuilder: (symbol: string) => string
    ): CoverageTreeLeaf[] =>
      sortedSymbols.map((item) => {
        const detailLabel = labelBuilder(item.symbol);
        return {
          id: `${dataType}:${item.symbol}`,
          label: detailLabel,
          dataType,
          symbol: item.symbol,
          groupLabel,
          detailLabel
        };
      });

    const barIntervalNodes: CoverageTreeNode[] = BAR_TIMEFRAMES.map((timeframe) => {
      const items: CoverageTreeLeaf[] = sortedSymbols.map((item) => {
        const detailLabel = `${timeframe} · ${item.symbol}`;
        return {
          id: `bars:${timeframe}:${item.symbol}`,
          label: item.symbol,
          dataType: toTimeframe(timeframe),
          symbol: item.symbol,
          groupLabel: l('Candles', 'K 线'),
          detailLabel
        };
      });
      return {
        id: `bars:${timeframe}`,
        label: timeframe,
        items
      };
    });

    return [
      { id: 'bars', label: l('Candles', 'K 线'), children: barIntervalNodes },
      {
        id: 'dom',
        label: 'DOM',
        items: buildGroupItems('DOM', 'dom', (symbol) => symbol)
      },
      {
        id: 'dom_metrics',
        label: 'DOM Metrics',
        items: buildGroupItems('DOM Metrics', 'dom_metrics', (symbol) => symbol)
      }
    ];
  }, [sortedSymbols]);

  const coverageEntriesSorted = useMemo(() => {
    const withSortValue = (entry: MarketDataCatalogEntry): number => {
      const candidate = entry.end ?? entry.start;
      if (!candidate) {
        return Number.NEGATIVE_INFINITY;
      }
      const parsed = Date.parse(candidate);
      if (Number.isNaN(parsed)) {
        return Number.NEGATIVE_INFINITY;
      }
      return parsed;
    };
    return [...coverageEntries].sort((a, b) => withSortValue(b) - withSortValue(a));
  }, [coverageEntries]);

  const coverageSelectionLabel = useMemo(() => {
    if (!coverageSelection) {
      return l('Select a node on the left to scan data coverage', '请选择左侧节点进行 data coverage 扫描');
    }
    return `${coverageSelection.label} · ${coverageSelection.detailLabel}`;
  }, [coverageSelection]);

  const isDomCoverage = useMemo(
    () => coverageSelection?.dataType === 'dom' || coverageSelection?.dataType === 'dom_metrics',
    [coverageSelection?.dataType]
  );

  const canRunBackfill = Boolean(coverageSelection?.dataType?.startsWith('bar_'));

  const backfillTimeframe = useMemo(() => {
    if (coverageSelection?.dataType) {
      return toTimeframe(coverageSelection.dataType);
    }
    return 'bar_1m';
  }, [coverageSelection?.dataType]);

  const backfillFallbacks = useMemo(() => {
    const normalized = Number.isFinite(ibClientId) ? Math.max(0, Math.floor(ibClientId)) : 101;
    return buildClientIdFallbacks(normalized);
  }, [ibClientId]);

  const lastRefreshedText = useMemo(
    () => formatTimestamp(coverageLastRefreshed ?? null),
    [coverageLastRefreshed]
  );

  const confirmButtonLabel = useMemo(() => {
    if (backfilling) {
      return l('Running…', '运行中…');
    }
    if (backfillStatus === 'completed') {
      return l('Returned', '返回');
    }
    if (backfillCommand && backfillStatus !== 'failed') {
      return l('Waiting for logs', '等待日志');
    }
    return l('Run', '运行');
  }, [backfillCommand, backfillStatus, backfilling]);

  const cacheBackfillSymbol = activeCacheSymbol;
  const cacheBackfillTimeframe = activeCacheTimeframe;
  const activeBackfillSymbol = backfillSymbolInput.trim();
  const activeBackfillTimeframe = selectedBackfillTimeframe || 'bar_1m';
  const activeBackfillIsIndexFuture = isIndexFutureSymbol(activeBackfillSymbol);
  const futureHistoryLimit = useMemo(() => buildFutureHistoryLimit(), []);
  const backfillDateWarning = activeBackfillIsIndexFuture
    ? l(`IB futures historical candles are limited to the last two years. The start date cannot be earlier than ${futureHistoryLimit.min}.`, `IB 期货历史 K 线只支持最近两年，起始日期不能早于 ${futureHistoryLimit.min}。`)
    : null;

  const backfillCommandPreview = useMemo(() => {
    if (backfillCommand) {
      return backfillCommand;
    }
    const symbol = activeBackfillSymbol;
    if (!symbol) {
      return '';
    }
    const start = toIsoRangeBoundary(backfillStartDate, 'start') || '...';
    const end = toIsoRangeBoundary(backfillEndDate, 'end') || '...';
    const timeframe = activeBackfillTimeframe;
    return [
      'python',
      '-u',
      'scripts/data/run_backfill.py',
      '--direct-ib',
      '--ib-host',
      '...',
      '--ib-port',
      '...',
      '--symbol',
      symbol,
      '--timeframe',
      timeframe,
      '--start',
      start,
      '--end',
      end,
      '--ib-client-id',
      String(Math.max(0, Math.floor(ibClientId || 0)) || 101),
      '--ib-client-id-fallbacks',
      backfillFallbacks.join(','),
      '--ib-historical-timeout',
      '180',
      '--ib-contract-details-timeout',
      '30',
      '--ib-request-pause',
      '10',
      '--ib-sub-span-days',
      '3',
      '--ib-retry-attempts',
      '5',
      '--ib-retry-delay',
      '10',
      '--ib-retry-backoff',
      '2',
      '--skip-if-cached',
      '--max-span-days',
      '7'
    ].join(' ');
  }, [
    backfillCommand,
    backfillEndDate,
    backfillFallbacks,
    backfillStartDate,
    activeBackfillTimeframe,
    activeBackfillSymbol,
    ibClientId
  ]);

  const backfillChunkProgress = useMemo<BackfillChunkProgress | null>(() => {
    let latest: BackfillChunkProgress | null = null;
    for (const line of backfillLogs) {
      const parsed = extractBackfillChunkProgress(line);
      if (parsed) {
        latest = parsed;
      }
    }
    return latest;
  }, [backfillLogs]);

  const backfillProgressPercent = useMemo(() => {
    if (backfillStatus === 'completed') {
      return 100;
    }
    if (!backfillChunkProgress) {
      return 0;
    }
    return Math.max(
      0,
      Math.min(100, (backfillChunkProgress.current / backfillChunkProgress.total) * 100)
    );
  }, [backfillChunkProgress, backfillStatus]);

  const backfillProgressLabel = useMemo(() => {
    if (backfillStatus === 'completed') {
      return '100%';
    }
    if (!backfillChunkProgress) {
      return '0%';
    }
    return `${Math.round(backfillProgressPercent)}%`;
  }, [backfillChunkProgress, backfillProgressPercent, backfillStatus]);

  const backfillProgressDetail = useMemo(() => {
    if (backfillChunkProgress) {
      return `chunk ${backfillChunkProgress.current}/${backfillChunkProgress.total}`;
    }
    if (backfillStatus === 'running') {
      return l('Waiting for chunk logs', '等待分块日志');
    }
    return l('No chunk progress yet', '尚无分块进度');
  }, [backfillChunkProgress, backfillStatus]);

  const cacheSymbols = useMemo(() => cacheSummary?.symbols ?? [], [cacheSummary?.symbols]);

  const activeCacheSymbolItem = useMemo<MarketDataCacheSymbol | null>(() => {
    if (!cacheSymbols.length) {
      return null;
    }
    const selected = activeCacheSymbol
      ? cacheSymbols.find((item) => item.symbol === activeCacheSymbol)
      : null;
    return selected ?? cacheSymbols[0] ?? null;
  }, [activeCacheSymbol, cacheSymbols]);

  useEffect(() => {
    const nextSymbol = activeCacheSymbolItem?.symbol ?? '';
    if (nextSymbol !== activeCacheSymbol) {
      cacheTimeframeUserSelectedRef.current = false;
      setActiveCacheSymbol(nextSymbol);
    }
  }, [activeCacheSymbol, activeCacheSymbolItem?.symbol]);

  useEffect(() => {
    if (!open || activeTab !== 'cache' || !cacheSocketReady || !activeCacheSymbolItem?.symbol) {
      return;
    }
    if (activeCacheSymbolItem.timeframes.length > 0) {
      return;
    }
    void requestCacheScan({ symbol: activeCacheSymbolItem.symbol });
  }, [
    activeCacheSymbolItem?.symbol,
    activeCacheSymbolItem?.timeframes.length,
    activeTab,
    cacheSocketReady,
    open,
    requestCacheScan
  ]);

  const activeCacheTimeframes = useMemo(
    () => activeCacheSymbolItem?.timeframes ?? [],
    [activeCacheSymbolItem?.timeframes]
  );

  const activeCacheTimeframeItem = useMemo<MarketDataCacheTimeframe | null>(() => {
    if (!activeCacheTimeframes.length) {
      return null;
    }
    const preferred = activeCacheTimeframes.find((item) => item.timeframe === '5m');
    const selected = activeCacheTimeframe
      ? activeCacheTimeframes.find((item) => item.timeframe === activeCacheTimeframe)
      : null;
    if (cacheTimeframeUserSelectedRef.current) {
      return selected ?? preferred ?? activeCacheTimeframes[0] ?? null;
    }
    return preferred ?? selected ?? activeCacheTimeframes[0] ?? null;
  }, [activeCacheTimeframe, activeCacheTimeframes]);

  useEffect(() => {
    const nextTimeframe = activeCacheTimeframeItem?.timeframe ?? '';
    if (nextTimeframe !== activeCacheTimeframe) {
      setActiveCacheTimeframe(nextTimeframe);
    }
  }, [activeCacheTimeframe, activeCacheTimeframeItem?.timeframe]);

  useEffect(() => {
    if (
      !open ||
      activeTab !== 'cache' ||
      !cacheSocketReady ||
      !activeCacheSymbolItem?.symbol ||
      !activeCacheTimeframeItem?.timeframe
    ) {
      return;
    }
    if (activeCacheTimeframeItem.years.length > 0) {
      return;
    }
    void requestCacheScan({
      symbol: activeCacheSymbolItem.symbol,
      timeframe: activeCacheTimeframeItem.timeframe,
      year: activeCacheYear
    });
  }, [
    activeCacheSymbolItem?.symbol,
    activeCacheTimeframeItem?.timeframe,
    activeCacheTimeframeItem?.years.length,
    activeCacheYear,
    activeTab,
    cacheSocketReady,
    open,
    requestCacheScan
  ]);

  const activeCacheYearItem = useMemo(() => {
    const years = activeCacheTimeframeItem?.years ?? [];
    if (!years.length) {
      return null;
    }
    const selected = activeCacheYear
      ? years.find((item) => item.year === activeCacheYear)
      : null;
    return selected ?? years[0] ?? null;
  }, [activeCacheTimeframeItem?.years, activeCacheYear]);

  useEffect(() => {
    const nextYear = activeCacheYearItem?.year ?? null;
    if (nextYear !== activeCacheYear) {
      setActiveCacheYear(nextYear);
    }
  }, [activeCacheYear, activeCacheYearItem?.year]);

  const activeCacheScanKey = cacheScanKeyFor({
    symbol: activeCacheSymbolItem?.symbol ?? null,
    timeframe: activeCacheTimeframeItem?.timeframe ?? null,
    year: activeCacheYearItem?.year ?? activeCacheYear
  });
  const activeCachePairScanKey = cacheScanKeyFor({
    symbol: activeCacheSymbolItem?.symbol ?? null,
    timeframe: activeCacheTimeframeItem?.timeframe ?? null
  });
  const activeCacheRefreshing =
    cacheScanKeys.has(activeCacheScanKey) ||
    cacheScanKeys.has(activeCachePairScanKey) ||
    cacheScanKeys.has(cacheScanKeyFor({
      symbol: activeCacheSymbolItem?.symbol ?? null,
      timeframe: activeCacheTimeframeItem?.timeframe ?? null,
      year: activeCacheYearItem?.year ?? activeCacheYear,
      refresh: true
    }));

  const canRunCacheBackfill = Boolean(activeCacheSymbolItem?.symbol && activeCacheTimeframeItem?.timeframe);

  useEffect(() => {
    if (!open || activeTab !== 'cache' || !token) {
      return;
    }
    const symbol = activeCacheSymbolItem?.symbol;
    const timeframe = activeCacheTimeframeItem?.timeframe;
    const year = activeCacheYearItem?.year;
    if (!symbol || !timeframe || !year) {
      return;
    }
    const key = `${symbol}:${timeframe}:${year}`;
    if (cacheCompletenessRequestedRef.current.has(key)) {
      return;
    }
    cacheCompletenessRequestedRef.current.add(key);
    void requestMarketDataCacheCompleteness(token, { symbol, timeframe, year }).catch(() => {
      cacheCompletenessRequestedRef.current.delete(key);
    });
  }, [
    activeCacheSymbolItem?.symbol,
    activeCacheTimeframeItem?.timeframe,
    activeCacheYearItem?.year,
    activeTab,
    open,
    token
  ]);

  const previousSubscriptionsRef = useRef<ActiveSubscriptionSummaryPayload[]>(
    subscriptionItems
  );
  const memoizedSubscriptions = useMemo(() => {
    const previous = previousSubscriptionsRef.current;
    const shouldRetainPrevious =
      subscriptionStatus === 'updating' &&
      subscriptionItems.length === 0 &&
      previous.length > 0;
    if (shouldRetainPrevious) {
      return previous;
    }
    const previousById = new Map(
      previous.map((entry) => [entry.subscriptionId, entry])
    );
    const nextItems = subscriptionItems.map((entry) => {
      const previousEntry = previousById.get(entry.subscriptionId);
      if (previousEntry && areSubscriptionsEqual(previousEntry, entry)) {
        return previousEntry;
      }
      return entry;
    });
    previousSubscriptionsRef.current = nextItems;
    return nextItems;
  }, [subscriptionItems, subscriptionStatus]);

  const streamCounts = useMemo(() => {
    const counts = { dom: 0, bars: 0, ticker: 0, latest_price: 0 };
    for (const item of memoizedSubscriptions) {
      const streams = Array.isArray(item.streams) ? item.streams : [];
      for (const stream of streams) {
        if (stream.streamType === 'dom') {
          counts.dom += 1;
        } else if (stream.streamType === 'bars') {
          counts.bars += 1;
        } else if (stream.streamType === 'latest_price') {
          counts.latest_price += 1;
        } else if (stream.streamType === 'ticker') {
          counts.ticker += 1;
        }
      }
    }
    return counts;
  }, [memoizedSubscriptions]);

  const subscriptionRows = useMemo(() => {
    type Row = {
      key: string;
      symbol: string;
      stream: MarketSubscriptionStreamPayload;
      streamType: MarketSubscriptionStreamPayload['streamType'];
      subscriber: MarketSubscriptionStreamSubscriberPayload | null;
    };
    const rows: Row[] = [];
    const seen = new Set<string>();
    const normalizeToken = (value: string | null | undefined): string => {
      if (value == null) {
        return '';
      }
      if (typeof value === 'string') {
        return value.trim();
      }
      return String(value).trim();
    };

    const buildSubscriberKey = (
      subscriber: MarketSubscriptionStreamSubscriberPayload | null,
      stream: MarketSubscriptionStreamPayload
    ): string => {
      if (!subscriber) {
        return '__empty_subscriber__';
      }
      const subscriberSource =
        normalizeToken(subscriber.source ?? null) ||
        normalizeToken(getMetadataSource(subscriber.metadata ?? null) || '') ||
        normalizeToken(getMetadataSource(stream.metadata));
      const subscriberName = normalizeToken(subscriber.name ?? null);
      const subscriberSubscribedAt = normalizeToken(subscriber.subscribedAt ?? null);
      const subscriberStreamTag = normalizeToken(subscriber.stream ?? null);
      const tokens = [
        subscriberSource,
        subscriberName,
        subscriberSubscribedAt,
        subscriberStreamTag
      ].filter((token) => token);
      if (tokens.length === 0) {
        return '__anonymous_subscriber__';
      }
      return tokens.join('#');
    };

    for (const item of memoizedSubscriptions) {
      const streams = Array.isArray(item.streams) ? item.streams : [];
      for (const stream of streams) {
        const subscriptionIdForStream = stream.subscriptionId || item.subscriptionId;
        const requestToken = stream.requestId != null ? String(stream.requestId).trim() : '';
        if (!stream.subscribers.length) {
          const key = `${item.symbol}:${subscriptionIdForStream}:${stream.streamType}:__empty__:${requestToken}`;
          if (seen.has(key)) {
            continue;
          }
          rows.push({
            key,
            symbol: item.symbol,
            stream: { ...stream, subscriptionId: subscriptionIdForStream },
            streamType: stream.streamType,
            subscriber: null
          });
          seen.add(key);
          continue;
        }
        for (const subscriber of stream.subscribers) {
          const ownerToken = subscriber.ownerId ?? '';
          const subscriberDiscriminator = buildSubscriberKey(subscriber, stream);
          const key = `${item.symbol}:${subscriptionIdForStream}:${stream.streamType}:${ownerToken}:${requestToken}:${subscriberDiscriminator}`;
          if (seen.has(key)) {
            continue;
          }
          rows.push({
            key,
            symbol: item.symbol,
            stream: { ...stream, subscriptionId: subscriptionIdForStream },
            streamType: stream.streamType,
            subscriber
          });
          seen.add(key);
        }
      }
    }
    rows.sort((a, b) => {
      const symbolCompare = a.symbol.localeCompare(b.symbol);
      if (symbolCompare !== 0) {
        return symbolCompare;
      }
      const streamCompare = a.streamType.localeCompare(b.streamType);
      if (streamCompare !== 0) {
        return streamCompare;
      }
      const ownerA = a.subscriber?.ownerId ?? '';
      const ownerB = b.subscriber?.ownerId ?? '';
      const ownerCompare = ownerA.localeCompare(ownerB);
      if (ownerCompare !== 0) {
        return ownerCompare;
      }
      const reqA = a.stream.requestId != null ? String(a.stream.requestId) : '';
      const reqB = b.stream.requestId != null ? String(b.stream.requestId) : '';
      if (reqA !== reqB) {
        return reqA.localeCompare(reqB);
      }
      const srcA = (a.subscriber?.source ?? '') || getMetadataSource(a.stream.metadata) || '';
      const srcB = (b.subscriber?.source ?? '') || getMetadataSource(b.stream.metadata) || '';
      return String(srcA).localeCompare(String(srcB));
    });
    return rows;
  }, [memoizedSubscriptions]);

  const formatStreamLabel = useCallback((stream: MarketSubscriptionStreamPayload) => {
    let baseLabel: string;
    if (stream.streamType === 'bars') {
      baseLabel = 'Bars';
    } else if (stream.streamType === 'latest_price') {
      baseLabel = 'Latest Price';
    } else if (stream.streamType === 'ticker') {
      baseLabel = 'Ticker';
    } else {
      baseLabel = 'DOM';
    }
    const requestToken =
      typeof stream.requestId === 'string'
        ? stream.requestId.trim()
        : stream.requestId != null
          ? String(stream.requestId)
          : '';
    if (requestToken) {
      return `${baseLabel}_${requestToken}`;
    }
    return baseLabel;
  }, []);

  const formatSubscriberSubscribedAt = useCallback(
    (subscriber: MarketSubscriptionStreamSubscriberPayload | null) =>
      formatRelativeDuration(subscriber?.subscribedAt ?? null),
    []
  );

  const formatSubscriberPushedAt = useCallback(
    (
      subscriber: MarketSubscriptionStreamSubscriberPayload | null,
      stream: MarketSubscriptionStreamPayload
    ) =>
      formatRelativeDuration(stream.diagnostics?.lastPushedAt ?? subscriber?.pushedAt ?? null),
    []
  );

  const subscriptionDisplayRows = useMemo<SubscriptionDisplayRow[]>(() => {
    const rows = subscriptionRows.map((row) => {
      const updatedAt = row.stream.diagnostics?.lastPushedAt ?? row.subscriber?.pushedAt ?? null;
      return {
        key: row.key,
        type: formatStreamLabel(row.stream),
        symbol: row.symbol,
        timeframe: row.stream.streamType === 'bars' ? row.stream.timeframe ?? row.stream.requestId ?? null : null,
        updatedAt,
        stream: row.stream,
        streamType: row.streamType,
        subscriber: row.subscriber
      };
    });
    const compareText = (left: string | null, right: string | null) =>
      (left ?? '').localeCompare(right ?? '');
    const compareTime = (left: string | null, right: string | null) => {
      const leftTime = left ? Date.parse(left) : Number.NEGATIVE_INFINITY;
      const rightTime = right ? Date.parse(right) : Number.NEGATIVE_INFINITY;
      return (Number.isNaN(leftTime) ? Number.NEGATIVE_INFINITY : leftTime) -
        (Number.isNaN(rightTime) ? Number.NEGATIVE_INFINITY : rightTime);
    };
    rows.sort((a, b) => {
      let result = 0;
      if (subscriptionSort.key === 'type') {
        result = compareText(a.type, b.type) || compareText(a.symbol, b.symbol) || compareText(a.timeframe, b.timeframe);
      } else if (subscriptionSort.key === 'symbol') {
        result = compareText(a.symbol, b.symbol) || compareText(a.type, b.type) || compareText(a.timeframe, b.timeframe);
      } else if (subscriptionSort.key === 'timeframe') {
        result = compareText(a.timeframe, b.timeframe) || compareText(a.symbol, b.symbol) || compareText(a.type, b.type);
      } else {
        result = compareTime(a.updatedAt, b.updatedAt);
      }
      return subscriptionSort.direction === 'asc' ? result : -result;
    });
    return rows;
  }, [formatStreamLabel, subscriptionRows, subscriptionSort.direction, subscriptionSort.key]);

  const subscriptionTables = useMemo<SubscriptionTableConfig[]>(() => {
    const definitions: Array<{ streamType: MarketSubscriptionStreamType; title: string }> = [
      { streamType: 'latest_price', title: l('Latest Price', '最新价格') },
      { streamType: 'ticker', title: 'Ticker' },
      { streamType: 'bars', title: 'Bars' },
      { streamType: 'dom', title: 'DOM' }
    ];
    return definitions.map((definition) => ({
      ...definition,
      rows: subscriptionDisplayRows.filter((row) => row.streamType === definition.streamType)
    }));
  }, [subscriptionDisplayRows]);

  const handleSubscriptionSort = useCallback((key: SubscriptionSortKey) => {
    setSubscriptionSort((previous) => ({
      key,
      direction: previous.key === key && previous.direction === 'asc' ? 'desc' : 'asc'
    }));
  }, []);

  const renderSubscriberCell = useCallback(
    (subscriber: MarketSubscriptionStreamSubscriberPayload | null) => {
      if (!subscriber) {
        return '—';
      }
      return (
        <div className={styles.subscriberCell}>
          <div className={styles.subscriberOwner}>{formatOwnerId(subscriber.ownerId)}</div>
          {subscriber.name ? (
            <div className={styles.subscriberName}>{subscriber.name}</div>
          ) : null}
        </div>
      );
    },
    []
  );

  const extractStreamSource = useCallback((stream: MarketSubscriptionStreamPayload) => {
    const metadata = stream.metadata;
    if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
      const candidate = (metadata as Record<string, unknown>)['source'];
      if (typeof candidate === 'string' && candidate.trim()) {
        return candidate.trim();
      }
    }
    return '';
  }, []);

  const formatSubscriberSource = useCallback(
    (
      subscriber: MarketSubscriptionStreamSubscriberPayload | null,
      stream: MarketSubscriptionStreamPayload
    ) => {
      const streamSource = extractStreamSource(stream);
      const sourceToken = subscriber?.source ? subscriber.source : streamSource;
      const normalized = sourceToken.trim().toLowerCase();
      if (!normalized) {
        return l('Market Data Service', '行情服务');
      }
      if (normalized === 'account-service') {
        return l('Account Service', '账户服务');
      }
      if (normalized === 'market-data-service') {
        return l('Market Data Service', '行情服务');
      }
      return sourceToken;
    },
    [extractStreamSource]
  );

  const renderSubscriberSource = useCallback(
    (
      subscriber: MarketSubscriptionStreamSubscriberPayload | null,
      stream: MarketSubscriptionStreamPayload
    ) => {
      const source = formatSubscriberSource(subscriber, stream);
      const isTruncated = Array.from(source).length > SUBSCRIPTION_SOURCE_MAX_LENGTH;
      return (
        <span
          className={styles.subscriberSource}
          data-testid="market-data-subscriber-source"
          title={isTruncated ? source : undefined}
        >
          {truncateSubscriptionSource(source)}
        </span>
      );
    },
    [formatSubscriberSource]
  );

  const formatReferenceCountDisplay = useCallback(
    (
      subscriber: MarketSubscriptionStreamSubscriberPayload | null,
      stream: MarketSubscriptionStreamPayload
    ) => {
      if (subscriber && subscriber.referenceCount != null) {
        return subscriber.referenceCount;
      }
      if (stream.totalReferences != null) {
        return stream.totalReferences;
      }
      if (stream.ownerCount != null) {
        return stream.ownerCount;
      }
      return '—';
    },
    []
  );

  const describeStreamStatus = useCallback((stream: MarketSubscriptionStreamPayload) => {
    const active = stream.diagnostics?.active;
    const enabled = stream.enabled;
    if (active === true) {
      return l('Active', '活跃');
    }
    if (enabled === true) {
      return l('Enabled', '已启用');
    }
    if (enabled === false) {
      return l('Disabled', '已停用');
    }
    return l('Unknown', '未知');
  }, []);

  const renderRecoveryCell = useCallback((stream: MarketSubscriptionStreamPayload) => {
    const diagnostics: MarketSubscriptionStreamDiagnosticsPayload | null =
      stream.diagnostics ?? null;
    return (
      <div className={styles.recoveryCell}>
        <div className={styles.recoveryLine}>{`${l('Status:', '状态:')} ${describeStreamStatus(stream)}`}</div>
        <div className={styles.recoveryLine}>{`${l('Restarts:', '重启:')} ${diagnostics?.restartCount ?? 0}`}</div>
        <div className={styles.recoveryLine}>{`${l('Pending recovery:', '待恢复:')} ${diagnostics?.pendingRestartAttempts ?? 0}`}</div>
        <div className={styles.recoveryLine}>{`${l('Last push:', '最近 push:')} ${formatRelativeOrDash(diagnostics?.lastPushedAt ?? null)}`}</div>
        <div className={styles.recoveryLine}>{`${l('Last recovery:', '最近恢复:')} ${formatRelativeOrDash(diagnostics?.lastRestartedAt ?? null)}`}</div>
      </div>
    );
  }, [describeStreamStatus]);

  const subscriptionStatusText = subscriptionStatus === 'updating' ? l('Syncing…', '同步中…') : l('Synced', '已同步');
  const subscriptionUpdatedAtLabel = useMemo(
    () => formatTimestamp(subscriptionUpdatedAt ?? null),
    [subscriptionUpdatedAt]
  );
  const subscriptionTelemetryLabel = useMemo(
    () => describeSubscriptionTelemetry(subscriptionTelemetry),
    [subscriptionTelemetry]
  );
  const subscriptionsSummaryText = useMemo(
    () =>
      `DOM ${streamCounts.dom} · Bars ${streamCounts.bars} · Ticker ${streamCounts.ticker} · Latest Price ${streamCounts.latest_price}`,
    [streamCounts.bars, streamCounts.dom, streamCounts.latest_price, streamCounts.ticker]
  );
  const isSubscriptionsEmpty = subscriptionRows.length === 0;
  const showSubscriptionsLoadingBanner = subscriptionStatus === 'updating';

  const refreshSubscriptions = useCallback(async () => {
    if (!token) {
      dispatch(setMarketDataSubscriptionsStatus({ status: 'idle', error: l('Authentication is missing from the current session', '当前会话缺少认证信息') }));
      return;
    }
    dispatch(setMarketDataSubscriptionsStatus({ status: 'updating', error: null }));
    try {
      const items = await listActiveSubscriptions(token);
      const updatedAt = new Date().toISOString();
      dispatch(
        setMarketDataSubscriptions({
          items,
          updatedAt,
          telemetry: { source: 'rest' },
          error: null
        })
      );
      dispatch(setMarketDataSubscriptionsStatus({ status: 'idle', error: null }));
    } catch (err) {
      const message = err instanceof Error ? err.message : l('Failed to refresh subscriptions', '刷新订阅列表失败');
      dispatch(setMarketDataSubscriptionsStatus({ status: 'idle', error: message }));
    }
  }, [dispatch, token]);

  useEffect(() => {
    if (!open || activeTab !== 'subscriptions' || !token) {
      if (!open) {
        subscriptionsInitialRefreshKeyRef.current = '';
      }
      return;
    }
    const refreshKey = token;
    if (subscriptionsInitialRefreshKeyRef.current === refreshKey) {
      return;
    }
    subscriptionsInitialRefreshKeyRef.current = refreshKey;
    void refreshSubscriptions();
  }, [activeTab, open, refreshSubscriptions, token]);

  const refreshHistoryCache = useCallback(async () => {
    if (!token) {
      setHistoryCacheError(l('Authentication is missing from the current session', '当前会话缺少认证信息'));
      return;
    }
    setHistoryCacheLoading(true);
    setHistoryCacheError(null);
    try {
      setHistoryCacheItems(await fetchMarketHistoryCacheStatus(token));
    } catch (err) {
      setHistoryCacheError(err instanceof Error ? err.message : l('Failed to refresh historical cache status', '刷新历史缓存状态失败'));
    } finally {
      setHistoryCacheLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (!open || activeTab !== 'history') {
      return;
    }
    void refreshHistoryCache();
  }, [activeTab, open, refreshHistoryCache]);

  useEffect(() => {
    if (!open) {
      setConfirmOpen(false);
      setBackfilling(false);
      setBackfillCommand('');
      setBackfillPid(null);
      setCoverageSelection(null);
      setCoverageEntries([]);
      setCoverageLastRefreshed(null);
      setError(null);
    }
  }, [open]);

  // 订阅列表改为手动刷新：移除自动刷新

  useEffect(() => {
    if (!confirmOpen) {
      setBackfillCommand('');
      setBackfillPid(null);
    }
  }, [confirmOpen]);

  const loadCoverageRange = useCallback(
    async (selection: CoverageSelection, refresh = false) => {
      if (!token) {
        setError(l('Authentication is missing from the current session', '当前会话缺少认证信息'));
        setCoverageEntries([]);
        setCoverageLastRefreshed(null);
        return;
      }
      setCoverageLoading(true);
      if (!refresh) {
        setCoverageEntries([]);
        setCoverageLastRefreshed(null);
      }
      try {
        const result = await fetchMarketDataRangeEntries(token, {
          symbol: selection.symbol,
          dataType: selection.dataType,
          refresh
        });
        setCoverageEntries(result.entries);
        setCoverageLastRefreshed(result.lastRefreshed);
        setError(null);
      } catch (err) {
        const message = err instanceof Error ? err.message : l('Failed to load market-data coverage', '获取行情覆盖范围失败');
        setError(message);
        setCoverageEntries([]);
        setCoverageLastRefreshed(null);
      } finally {
        setCoverageLoading(false);
      }
    },
    [token]
  );

  const handleCoverageSelect = useCallback(
    (selection: CoverageSelection) => {
      setCoverageSelection(selection);
      setSelectedSymbol(selection.symbol);
      void loadCoverageRange(selection);
    },
    [loadCoverageRange]
  );

  const handleCoverageRefresh = useCallback(() => {
    if (!coverageSelection) {
      return;
    }
    void loadCoverageRange(coverageSelection, true);
  }, [coverageSelection, loadCoverageRange]);

  const renderCoverageItems = useCallback(
    (items: CoverageTreeLeaf[]) => {
      if (!items.length) {
        return <div className={styles.coverageTreeEmpty}>{l('No symbols', '暂无标的')}</div>;
      }
      return items.map((item) => {
        const isActive = coverageSelection?.nodeId === item.id;
        return (
          <button
            type="button"
            key={item.id}
            data-testid="coverageTreeSymbol"
            className={clsx(styles.coverageTreeItem, isActive && styles.coverageTreeItemActive)}
            onClick={() =>
              handleCoverageSelect({
                nodeId: item.id,
                dataType: item.dataType,
                symbol: item.symbol,
                label: item.groupLabel,
                detailLabel: item.detailLabel
              })
            }
          >
            {item.label}
          </button>
        );
      });
    },
    [coverageSelection?.nodeId, handleCoverageSelect]
  );

  const handleStopSubscription = useCallback(
    async (
      subscriptionId: string,
      symbol: string,
      streamType: MarketSubscriptionStreamType,
      ownerId?: string | null,
      source?: string | null
    ) => {
      if (!token) {
        dispatch(
          addToast({
            message: l('Authentication is missing from the current session', '当前会话缺少认证信息'),
            variant: 'error'
          })
        );
        return;
      }
      const stopKey = stopKeyFor(subscriptionId, streamType, ownerId);
      try {
        setStoppingKey(stopKey);
        await stopMarketSubscription(token, {
          subscriptionId,
          symbol,
          ownerId: ownerId ?? null,
          source: source ?? undefined,
          streams: [streamType]
        });
        dispatch(
          addToast({
            message: l(`Subscription stopped: ${subscriptionId}`, `已停止订阅：${subscriptionId}`),
            variant: 'success'
          })
        );
        // Refresh current subscriptions list to reflect the change
        await refreshSubscriptions();
      } catch (err) {
        const message = err instanceof Error ? err.message : l('Failed to stop subscription', '停止订阅失败');
        dispatch(
          addToast({
            message: l(`Failed to stop subscription: ${message}`, `停止订阅失败：${message}`),
            variant: 'error'
          })
        );
      } finally {
        setStoppingKey(null);
      }
    },
    [dispatch, stopKeyFor, token, refreshSubscriptions]
  );

  const handleResubscribe = useCallback(
    async (subscriptionId: string, symbol: string) => {
      if (!token) {
        dispatch(
          addToast({
            message: l('Authentication is missing from the current session', '当前会话缺少认证信息'),
            variant: 'error'
          })
        );
        return;
      }
      const key = `${subscriptionId}:resubscribe`;
      try {
        setResubscribingKey(key);
        const result = await resubscribeMarketSubscriptions(token, {
          subscriptionId,
          symbol
        });
        const ok = Number.isFinite(result?.active) && Number.isFinite(result?.restarted);
        const message = ok
          ? l(`Resubscribed: restarted ${result.restarted ?? 0} / active ${result.active ?? 0}`, `已重新订阅：重启 ${result.restarted ?? 0} / 活跃 ${result.active ?? 0}`)
          : l('Resubscription triggered', '已触发重新订阅');
        dispatch(
          addToast({
            message,
            variant: 'success'
          })
        );
        await refreshSubscriptions();
      } catch (err) {
        const message = err instanceof Error ? err.message : l('Resubscription failed', '重新订阅失败');
        dispatch(
          addToast({
            message: l(`Resubscription failed: ${message}`, `重新订阅失败：${message}`),
            variant: 'error'
          })
        );
      } finally {
        setResubscribingKey(null);
      }
    },
    [dispatch, token, refreshSubscriptions]
  );

  const renderSubscriptionTable = useCallback(
    (table: SubscriptionTableConfig) => {
      const isBars = table.streamType === 'bars';
      return (
        <section className={styles.subsTableSection} key={table.streamType}>
          <div className={styles.subsTableTitleRow}>
            <h3 className={styles.subsTableTitle}>{table.title}</h3>
            <span className={styles.subsTableCount}>{table.rows.length}</span>
          </div>
          <div className={styles.subsTableWrap}>
            <div
              className={clsx(
                styles.subsTableHeader,
                isBars ? styles.subsTableHeaderBars : styles.subsTableHeaderDefault
              )}
            >
              {isBars ? (
                <>
                  <button type="button" className={styles.subsSortButton} onClick={() => handleSubscriptionSort('symbol')}>
                    Symbol{subscriptionSort.key === 'symbol' ? (subscriptionSort.direction === 'asc' ? ' ↑' : ' ↓') : ''}
                  </button>
                  <button type="button" className={styles.subsSortButton} onClick={() => handleSubscriptionSort('timeframe')}>
                    Timeframe{subscriptionSort.key === 'timeframe' ? (subscriptionSort.direction === 'asc' ? ' ↑' : ' ↓') : ''}
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className={styles.subsSortButton} onClick={() => handleSubscriptionSort('symbol')}>
                    Symbol{subscriptionSort.key === 'symbol' ? (subscriptionSort.direction === 'asc' ? ' ↑' : ' ↓') : ''}
                  </button>
                  <span>{l('Type', '类型')}</span>
                </>
              )}
              <span>{l('Source', '来源')}</span>
              <span>{l('Subscriber', '订阅者')}</span>
              <span>{l('References', '引用')}</span>
              <span>{l('Status / Recovery', '状态 / 恢复')}</span>
              <span>{l('Request ID', '请求标识')}</span>
              <button type="button" className={styles.subsSortButton} onClick={() => handleSubscriptionSort('updatedAt')}>
                {l('Updated At', '更新时间')}{subscriptionSort.key === 'updatedAt' ? (subscriptionSort.direction === 'asc' ? ' ↑' : ' ↓') : ''}
              </button>
              <span>{l('Actions', '操作')}</span>
            </div>
            {table.rows.length === 0 ? (
              <div className={styles.subsTableEmpty}>{l('No subscriptions', '暂无订阅')}</div>
            ) : (
              table.rows.map((row) => {
                const stopKey = stopKeyFor(
                  row.stream.subscriptionId,
                  row.streamType,
                  row.subscriber?.ownerId ?? null
                );
                const resubscribeKey = `${row.stream.subscriptionId}:resubscribe`;
                return (
                  <div
                    className={clsx(
                      styles.subsTableRow,
                      isBars ? styles.subsTableHeaderBars : styles.subsTableHeaderDefault
                    )}
                    data-testid="market-data-subs-row"
                    key={row.key}
                  >
                    {isBars ? (
                      <>
                        <div className={styles.subsStrongCell}>{row.symbol}</div>
                        <div>{row.timeframe ?? '—'}</div>
                      </>
                    ) : (
                      <>
                        <div className={styles.subsStrongCell}>{row.symbol}</div>
                        <div>{row.type}</div>
                      </>
                    )}
                    <div>{renderSubscriberSource(row.subscriber, row.stream)}</div>
                    <div>{renderSubscriberCell(row.subscriber)}</div>
                    <div>{formatReferenceCountDisplay(row.subscriber, row.stream)}</div>
                    <div>{renderRecoveryCell(row.stream)}</div>
                    <div>{row.stream.requestId ?? '—'}</div>
                    <div>{formatRelativeDuration(row.updatedAt)}</div>
                    <div className={styles.subsActions}>
                      <button
                        type="button"
                        className={styles.subsActionButton}
                        onClick={() => void handleStopSubscription(
                          row.stream.subscriptionId,
                          row.symbol,
                          row.streamType,
                          row.subscriber?.ownerId ?? null,
                          row.subscriber?.source ?? null
                        )}
                        disabled={stoppingKey === stopKey || !token}
                      >
                        {stoppingKey === stopKey ? l('Stopping…', '停止中…') : l('Stop', '停止')}
                      </button>
                      <button
                        type="button"
                        className={styles.subsActionButton}
                        onClick={() => void handleResubscribe(row.stream.subscriptionId, row.symbol)}
                        disabled={resubscribingKey === resubscribeKey || !token}
                      >
                        {resubscribingKey === resubscribeKey ? l('Reconnecting…', '重连中…') : l('Reconnect', '重连')}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      );
    },
    [
      formatReferenceCountDisplay,
      handleResubscribe,
      handleStopSubscription,
      handleSubscriptionSort,
      renderRecoveryCell,
      renderSubscriberSource,
      renderSubscriberCell,
      resubscribingKey,
      stopKeyFor,
      stoppingKey,
      subscriptionSort.direction,
      subscriptionSort.key,
      token
    ]
  );

  const handleDirectoryRefresh = useCallback(() => {
    void refreshDirectory();
  }, [refreshDirectory]);

  const handleCacheRefresh = useCallback(() => {
    if (demoMode) {
      dispatch(addToast(buildDemoModeToast()));
      return;
    }
    cacheCompletenessRequestedRef.current.clear();
    cacheScanRequestedRef.current.clear();
    if (activeCacheSymbolItem?.symbol && activeCacheTimeframeItem?.timeframe) {
      void requestCacheScan({
        refresh: true,
        symbol: activeCacheSymbolItem.symbol,
        timeframe: activeCacheTimeframeItem.timeframe,
        year: activeCacheYearItem?.year ?? activeCacheYear
      });
      return;
    }
    setCacheSummary({ symbols: [], lastRefreshed: null });
    setActiveCacheSymbol('');
    setActiveCacheTimeframe('');
    setActiveCacheYear(null);
    void requestCacheScan({ refresh: true });
  }, [
    activeCacheSymbolItem?.symbol,
    activeCacheTimeframeItem?.timeframe,
    activeCacheYear,
    activeCacheYearItem?.year,
    demoMode,
    dispatch,
    requestCacheScan
  ]);

  const handleCacheSymbolToggle = useCallback((symbol: string) => {
    setCacheSelectedSymbols((previous) =>
      previous.includes(symbol)
        ? previous.filter((item) => item !== symbol)
        : [...previous, symbol]
    );
    cacheTimeframeUserSelectedRef.current = false;
    setActiveCacheSymbol(symbol);
  }, []);

  const handleCacheDelete = useCallback(async () => {
    if (demoMode) {
      dispatch(addToast(buildDemoModeToast()));
      return;
    }
    if (!token || cacheSelectedSymbols.length === 0) {
      return;
    }
    setCacheDeleting(true);
    try {
      await deleteMarketDataCacheSymbols(token, cacheSelectedSymbols);
      cacheCompletenessRequestedRef.current.clear();
      cacheScanRequestedRef.current.clear();
      setCacheSummary({ symbols: [], lastRefreshed: null });
      setCacheSelectedSymbols([]);
      setActiveCacheSymbol('');
      setActiveCacheTimeframe('');
      setActiveCacheYear(null);
      void requestCacheScan({ refresh: true });
      dispatch(
        addToast({
          message: l(`Deleted cache for ${cacheSelectedSymbols.length} symbols`, `已删除 ${cacheSelectedSymbols.length} 个 symbol 的缓存`),
          variant: 'success'
        })
      );
      setError(null);
    } catch (deleteError) {
      const message = deleteError instanceof Error ? deleteError.message : l('Failed to delete cache', '删除缓存失败');
      setError(message);
      dispatch(addToast({ message: l(`Failed to delete cache: ${message}`, `删除缓存失败：${message}`), variant: 'error' }));
    } finally {
      setCacheDeleting(false);
    }
  }, [cacheSelectedSymbols, demoMode, dispatch, requestCacheScan, token]);

  const handleConfirmModalClose = useCallback(() => {
    if (backfilling) {
      return;
    }
    setConfirmOpen(false);
  }, [backfilling]);

  const handleBackfillConfirm = useCallback(() => {
    if (demoMode) {
      dispatch(addToast(buildDemoModeToast()));
      return;
    }
    if (backfillStatus === 'completed') {
      setConfirmOpen(false);
      return;
    }
    if ((backfillCommand && backfillStatus !== 'failed') || backfilling) {
      return;
    }
    const targetSymbol = activeBackfillSymbol;
    const targetTimeframe = activeBackfillTimeframe;
    const canRun = activeTab === 'cache' ? canRunCacheBackfill : canRunBackfill;
    if (!token || !targetSymbol || !targetTimeframe || !canRun) {
      return;
    }
    const start = toIsoRangeBoundary(backfillStartDate, 'start');
    const end = toIsoRangeBoundary(backfillEndDate, 'end');
    if (!start || !end) {
      setError(l('Enter a valid date range', '请填写有效的日期范围'));
      return;
    }
    if (activeBackfillIsIndexFuture && backfillStartDate < futureHistoryLimit.min) {
      setError(l(`IB futures historical candles are limited to the last two years. Select a start date on or after ${futureHistoryLimit.min}.`, `IB 期货历史 K 线只支持最近两年，请选择 ${futureHistoryLimit.min} 之后的起始日期`));
      return;
    }
    const payload: Parameters<typeof requestHistoricalBackfill>[1] = {
      symbol: targetSymbol,
      timeframe: targetTimeframe,
      start,
      end,
      ibClientId,
      ibClientIdFallbacks: backfillFallbacks
    };
    setBackfilling(true);
    setBackfillStatus('running');
    setError(null);
    setBackfillCommand('');
    setBackfillPid(null);
    backfillPidRef.current = null;
    backfillFailureRef.current = false;
    setBackfillLogs([l('Starting scripts/data/run_backfill.py ...', '正在启动 scripts/data/run_backfill.py ...')]);
    void requestHistoricalBackfill(token, payload)
      .then((response: HistoricalBackfillScriptResponse) => {
        dispatch(
          addToast({
            message: l(`Triggered run_backfill for ${targetSymbol} ${targetTimeframe}`, `已触发 ${targetSymbol} ${targetTimeframe} 的 run_backfill 脚本`),
            variant: 'success',
            preventDuplicates: true
          })
        );
        setBackfillCommand(response.command ?? '');
        setBackfillPid(response.pid ?? null);
        backfillPidRef.current = response.pid ?? null;
        setBackfillLogs((previous) => [
          ...previous,
          response.pid != null ? l(`Process started, PID=${response.pid}`, `进程已启动，PID=${response.pid}`) : l('Process started; waiting for log output', '进程已启动，等待日志输出')
        ]);
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : l('Backfill request failed', '补录请求失败');
        setError(message);
        setBackfilling(false);
        setBackfillStatus('failed');
        setBackfillCommand('');
        setBackfillPid(null);
        backfillPidRef.current = null;
        backfillFailureRef.current = false;
        setBackfillLogs((previous) => [...previous, l(`Request failed: ${message}`, `请求失败：${message}`)]);
        dispatch(
          addToast({
            message: l(`Backfill failed: ${message}`, `补录失败：${message}`),
            variant: 'error'
          })
        );
      });
  }, [
    backfillEndDate,
    backfillFallbacks,
    backfillStartDate,
    backfillCommand,
    backfillStatus,
    backfilling,
    activeBackfillTimeframe,
    activeBackfillIsIndexFuture,
    activeBackfillSymbol,
    activeTab,
    canRunCacheBackfill,
    canRunBackfill,
    demoMode,
    dispatch,
    futureHistoryLimit.min,
    ibClientId,
    token
  ]);

  const handleBackfillOpen = useCallback(() => {
    if (demoMode) {
      dispatch(addToast(buildDemoModeToast()));
      return;
    }
    const canRun = activeTab === 'cache' ? canRunCacheBackfill : canRunBackfill;
    const targetSymbol = activeTab === 'cache' ? cacheBackfillSymbol : coverageSelection?.symbol ?? selectedSymbol;
    if (!token || !targetSymbol || !canRun) {
      return;
    }
    setError(null);
    setBackfillCommand('');
    setBackfillPid(null);
    backfillPidRef.current = null;
    backfillFailureRef.current = false;
    setBackfillStatus('idle');
    setBackfillLogs([]);
    setBackfillSymbolInput(targetSymbol);
    const initialTimeframe = activeTab === 'cache' ? cacheBackfillTimeframe : backfillTimeframe;
    setSelectedBackfillTimeframe(normalizeBackfillTimeframe(initialTimeframe) ?? 'bar_1m');
    const defaults = buildDefaultBackfillRange();
    setBackfillStartDate((previous) => previous || defaults.start);
    setBackfillEndDate((previous) => previous || defaults.end);
    setConfirmOpen(true);
  }, [
    activeTab,
    backfillTimeframe,
    cacheBackfillSymbol,
    cacheBackfillTimeframe,
    canRunCacheBackfill,
    canRunBackfill,
    coverageSelection,
    demoMode,
    dispatch,
    selectedSymbol,
    token
  ]);

  void LTB_DATA_COVERAGE_MODAL_LABEL;
  void formatFileSize;
  void formatDomEntryLabel;
  void coverageLoading;
  void directoryLoading;
  void stoppingKey;
  void resubscribingKey;
  void coverageTreeNodes;
  void coverageEntriesSorted;
  void coverageSelectionLabel;
  void isDomCoverage;
  void lastRefreshedText;
  void formatSubscriberSubscribedAt;
  void formatSubscriberPushedAt;
  void renderSubscriberCell;
  void formatSubscriberSource;
  void formatReferenceCountDisplay;
  void renderRecoveryCell;
  void subscriptionStatusText;
  void subscriptionsSummaryText;
  void handleCoverageRefresh;
  void renderCoverageItems;
  void handleStopSubscription;
  void handleResubscribe;
  void handleDirectoryRefresh;
  void handleBackfillOpen;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={l('Market Data', '行情数据')}
      size="lg"
    >
      <div className={styles.container}>
        <div className={styles.tabs}>
          <button type="button" className={activeTab === 'local' ? styles.tabButtonActive : styles.tabButton} onClick={() => setActiveTab('local')}>{l('Local Bar Data', '本地 K 线数据')}</button>
          {showCacheTab ? (
            <button
              type="button"
              className={activeTab === 'cache' ? styles.tabButtonActive : styles.tabButton}
              onClick={() => setActiveTab('cache')}
            >
              {l('Cache Management', '缓存管理')}
            </button>
          ) : null}
          <button
            type="button"
            className={activeTab === 'subscriptions' ? styles.tabButtonActive : styles.tabButton}
            onClick={() => setActiveTab('subscriptions')}
          >
            {l('Live Subscriptions', '实时订阅')}
          </button>
          <button
            type="button"
            className={activeTab === 'history' ? styles.tabButtonActive : styles.tabButton}
            onClick={() => setActiveTab('history')}
          >
            {l('Historical Cache', '历史缓存')}
          </button>
        </div>
        {activeTab === 'local' ? null : showCacheTab && activeTab === 'cache' ? (
          <div className={styles.controls}>
            <div className={styles.coverageIntro}>
              <div className={styles.coverageIntroTitle}>{l('Cached Data', '缓存数据')}</div>
              <div className={styles.coverageIntroSubtitle}>
                {l('Manage historical candlestick cache by symbol. The calendar shows years that contain data.', '按 symbol 管理历史 K 线缓存，日历仅显示已有数据的年份。')}
              </div>
            </div>
            <div className={styles.buttonGroup}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={handleCacheRefresh}
                disabled={activeCacheRefreshing || !token}
              >
                {activeCacheRefreshing ? l('Scanning…', '扫描中…') : l('Refresh Cache', '刷新缓存')}
              </button>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={handleBackfillOpen}
                disabled={!canRunCacheBackfill || backfilling || !token}
              >
                Backfill
              </button>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => void handleCacheDelete()}
                disabled={cacheDeleting || cacheSelectedSymbols.length === 0 || !token}
              >
                {cacheDeleting ? l('Deleting…', '删除中…') : l('Delete Selected', '删除选中')}
              </button>
            </div>
          </div>
        ) : activeTab === 'subscriptions' ? (
          <div className={clsx(styles.controls, styles.subsControls)}>
            <div className={styles.subsMeta} data-testid="market-data-subs-meta">
              <div className={styles.subsMetaRow}>
                <span className={styles.subsMetaLabel}>{l('Last Updated', '最近更新')}</span>
                <span className={styles.subsMetaValue} data-testid="market-data-subs-updated-at">
                  {subscriptionUpdatedAtLabel}
                </span>
              </div>
              <div className={styles.subsMetaRow}>
                <span className={styles.subsMetaLabel}>{l('Source', '来源')}</span>
                <span className={styles.subsMetaValue} data-testid="market-data-subs-source">
                  {subscriptionTelemetryLabel}
                </span>
              </div>
            </div>
            <div className={styles.buttonGroup}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => void refreshSubscriptions()}
                disabled={subscriptionStatus === 'updating' || !token}
              >
                {subscriptionStatus === 'updating' ? l('Syncing…', '同步中…') : l('Refresh Subscriptions', '刷新订阅')}
              </button>
            </div>
          </div>
        ) : (
          <div className={clsx(styles.controls, styles.subsControls)}>
            <div className={styles.subsMeta} data-testid="market-data-history-cache-meta">
              <div className={styles.subsMetaRow}>
                <span className={styles.subsMetaLabel}>{l('Cache Entries', '缓存项')}</span>
                <span className={styles.subsMetaValue}>{historyCacheItems.length}</span>
              </div>
              <div className={styles.subsMetaRow}>
                <span className={styles.subsMetaLabel}>{l('Target Window', '目标窗口')}</span>
                <span className={styles.subsMetaValue}>
                  {`${historyCacheItems.reduce((maximum, item) => Math.max(maximum, item.maxBars ?? 0), 0) || 1000} bars`}
                </span>
              </div>
            </div>
            <div className={styles.buttonGroup}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => void refreshHistoryCache()}
                disabled={historyCacheLoading || !token}
              >
                {historyCacheLoading ? l('Refreshing…', '刷新中…') : l('Refresh Historical Cache', '刷新历史缓存')}
              </button>
            </div>
          </div>
        )}
        {activeTab === 'local' ? (open ? <LocalBarsPanel token={token} /> : null) : showCacheTab && activeTab === 'cache' ? (
          <>
            {error ? <div className={styles.errorBanner}>{error}</div> : null}
            <div className={styles.refreshRow}>
              <span className={styles.refreshLabel}>{l('Cache Refreshed At', '缓存刷新时间')}</span>
              <span className={styles.refreshValue}>{formatTimestamp(cacheSummary?.lastRefreshed ?? null)}</span>
            </div>
            {cacheLoading ? (
              <div className={styles.coverageLoading}>{l('Scanning cache…', '缓存扫描中…')}</div>
            ) : null}
            {!cacheLoading && cacheSymbols.length === 0 ? (
              <div className={styles.coverageEmpty}>{l('No candle cache detected.', '未检测到 K 线缓存。')}</div>
            ) : null}
            {cacheSymbols.length > 0 ? (
              <div className={styles.cacheLayout}>
                <div className={styles.cacheSymbolList}>
                  {cacheSymbols.map((item) => {
                    const selected = cacheSelectedSymbols.includes(item.symbol);
                    const active = activeCacheSymbolItem?.symbol === item.symbol;
                    return (
                      <button
                        type="button"
                        key={item.symbol}
                        className={clsx(styles.cacheSymbolRow, active && styles.cacheSymbolRowActive)}
                        onClick={() => handleCacheSymbolToggle(item.symbol)}
                        aria-pressed={selected}
                      >
                        <span className={styles.cacheSymbolCheck}>{selected ? '✓' : ''}</span>
                        <span className={styles.cacheSymbolText}>{item.symbol}</span>
                      </button>
                    );
                  })}
                </div>
                <div className={styles.cacheCalendarPanel}>
                  <div className={styles.cacheTimeframeTabs}>
                    {activeCacheTimeframes.map((item) => {
                      const timeframeRefreshing =
                        cacheScanKeys.has(cacheScanKeyFor({
                          symbol: activeCacheSymbolItem?.symbol ?? null,
                          timeframe: item.timeframe,
                          year: activeCacheYearItem?.year ?? activeCacheYear
                        })) ||
                        cacheScanKeys.has(cacheScanKeyFor({
                          symbol: activeCacheSymbolItem?.symbol ?? null,
                          timeframe: item.timeframe,
                          year: activeCacheYearItem?.year ?? activeCacheYear,
                          refresh: true
                        })) ||
                        cacheScanKeys.has(cacheScanKeyFor({
                          symbol: activeCacheSymbolItem?.symbol ?? null,
                          timeframe: item.timeframe
                        }));
                      return (
                        <button
                          type="button"
                          key={item.timeframe}
                          className={activeCacheTimeframeItem?.timeframe === item.timeframe ? styles.cacheTimeframeTabActive : styles.cacheTimeframeTab}
                          disabled={timeframeRefreshing}
                          onClick={() => {
                            cacheTimeframeUserSelectedRef.current = true;
                            setActiveCacheTimeframe(item.timeframe);
                          }}
                        >
                          {timeframeRefreshing ? `${item.timeframe}…` : item.timeframe}
                        </button>
                      );
                    })}
                  </div>
                  {activeCacheYearItem ? (
                    <div className={styles.cacheCalendarShell}>
                      <div className={styles.cacheCalendarFrame}>
                        {activeCacheRefreshing ? (
                          <div className={styles.cacheCalendarLoading}>
                            <span className={styles.cacheSpinner} />
                            <span>
                              {l('Scanning', '正在扫描')} {activeCacheSymbolItem?.symbol ?? ''} {activeCacheTimeframeItem?.timeframe ?? ''} {activeCacheYearItem.year}
                            </span>
                          </div>
                        ) : null}
                        <div className={clsx(styles.cacheCalendar, activeCacheRefreshing && styles.cacheCalendarDimmed)}>
                          {Array.from({ length: 12 }, (_, monthIndex) => {
                            const monthDate = new Date(Date.UTC(activeCacheYearItem.year, monthIndex, 1));
                            const monthLabel = monthDate.toLocaleString(undefined, { month: 'short', timeZone: 'UTC' });
                            const daysInMonth = new Date(Date.UTC(activeCacheYearItem.year, monthIndex + 1, 0)).getUTCDate();
                            const firstWeekdayOffset = (monthDate.getUTCDay() + 6) % 7;
                            const dayMap = new Map(activeCacheYearItem.days.map((day) => [day.date, day.status]));
                            return (
                              <div className={styles.cacheMonth} key={monthIndex}>
                                <div className={styles.cacheMonthLabel}>{monthLabel}</div>
                                <div className={styles.cacheWeekdayGrid} aria-hidden="true">
                                  <span>M</span>
                                  <span />
                                  <span />
                                  <span>T</span>
                                  <span />
                                  <span />
                                  <span>S</span>
                                </div>
                                <div className={styles.cacheDayGrid}>
                                  {Array.from({ length: firstWeekdayOffset }, (_, emptyIndex) => (
                                    <span
                                      key={`empty-${monthIndex}-${emptyIndex}`}
                                      className={styles.cacheDayPlaceholder}
                                    />
                                  ))}
                                  {Array.from({ length: daysInMonth }, (_, dayIndex) => {
                                    const day = dayIndex + 1;
                                    const dateKey = `${activeCacheYearItem.year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                                    const status = dayMap.get(dateKey) ?? 'empty';
                                    return (
                                      <span
                                        key={dateKey}
                                        className={clsx(styles.cacheDay, {
                                          [styles.cacheDayComplete]: status === 'complete',
                                          [styles.cacheDayPartial]: status === 'partial'
                                        })}
                                        title={`${dateKey} ${status}`}
                                      />
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                      <div className={styles.cacheYears}>
                        {(activeCacheTimeframeItem?.years ?? []).map((year) => (
                          <button
                            type="button"
                            key={year.year}
                            className={activeCacheYearItem.year === year.year ? styles.cacheYearActive : styles.cacheYear}
                            onClick={() => setActiveCacheYear(year.year)}
                          >
                            {year.year}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  <div className={styles.cacheLegend}>
                    <span>{l('Complete', '完整')}</span><span className={clsx(styles.cacheDay, styles.cacheDayComplete)} />
                    <span>{l('Partial', '不完整')}</span><span className={clsx(styles.cacheDay, styles.cacheDayPartial)} />
                    <span>{l('No Data', '无数据')}</span><span className={styles.cacheDay} />
                  </div>
                </div>
              </div>
            ) : null}
          </>
        ) : activeTab === 'subscriptions' ? (
          <>
            {subscriptionError ? (
              <div className={styles.errorBanner} data-testid="market-data-subs-error">
                {subscriptionError}
              </div>
            ) : null}
            {showSubscriptionsLoadingBanner ? (
              <div className={styles.subsLoading} data-testid="market-data-subs-loading">
                <span className={styles.subsLoadingSpinner} />
                {l('Syncing…', '同步中…')}
              </div>
            ) : null}
            {!subscriptionError && !showSubscriptionsLoadingBanner && isSubscriptionsEmpty ? (
              <div className={styles.subsEmpty} data-testid="market-data-subs-empty">
                {l('No live subscriptions', '当前没有实时订阅')}
              </div>
            ) : null}
            {!subscriptionError && !isSubscriptionsEmpty ? (
              <div className={styles.subsTables}>
                {subscriptionTables.map(renderSubscriptionTable)}
              </div>
            ) : null}
          </>
        ) : (
          <>
            {historyCacheError ? (
              <div className={styles.errorBanner} data-testid="market-data-history-cache-error">
                {historyCacheError}
              </div>
            ) : null}
            {historyCacheLoading ? (
              <div className={styles.subsLoading} data-testid="market-data-history-cache-loading">
                <span className={styles.subsLoadingSpinner} />
                {l('Refreshing…', '刷新中…')}
              </div>
            ) : null}
            {!historyCacheLoading && !historyCacheError && historyCacheItems.length === 0 ? (
              <div className={styles.subsEmpty} data-testid="market-data-history-cache-empty">
                {l('No strategy historical-candle cache targets', '当前没有策略历史 K 线缓存目标')}
              </div>
            ) : null}
            {historyCacheItems.length > 0 ? (
              <>
                <div className={styles.subsHeaderSimple}>
                  <span>Symbol</span>
                  <span>Timeframe</span>
                  <span>Status</span>
                  <span>Bars</span>
                </div>
                <div className={styles.subsScroll}>
                  {historyCacheItems.map((item) => (
                    <div className={styles.subsRowSimple} data-testid="market-data-history-cache-row" key={item.key}>
                      <div>{item.symbol}</div>
                      <div>{item.timeframe.replace(/^bar_/, '')}</div>
                      <div title={item.reason ?? undefined}>{item.status ?? '—'}</div>
                      <div>{item.barCount}/{item.maxBars || 1000}</div>
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </>
        )}
      </div>
      <Modal
        open={confirmOpen}
        onClose={handleConfirmModalClose}
        title={l('Backfill Historical Candles', 'Backfill 历史 K 线')}
        size="md"
      >
        <div className={styles.confirmContent}>
          <div className={styles.confirmMessage}>
            {l('Start a historical backfill for', '确认为')} <span className={styles.confirmSymbol}>{activeBackfillSymbol || '—'}</span>
            <span className={styles.confirmHighlight}> run_backfill </span>
            {l('?', '历史补录？')}
          </div>
          <div className={styles.confirmDetails}>
            <div className={styles.confirmDetailRow}>
              <span className={styles.confirmDetailLabel}>Symbol</span>
              <div className={styles.confirmDetailControl}>
                <input
                  type="text"
                  className={styles.confirmInput}
                  value={backfillSymbolInput}
                  onChange={(event) => setBackfillSymbolInput(event.target.value.toUpperCase())}
                  disabled={backfilling}
                  aria-label="Backfill symbol"
                  placeholder={l('Enter a symbol', '请输入 symbol')}
                />
              </div>
            </div>
            <div className={styles.confirmDetailRow}>
              <span className={styles.confirmDetailLabel}>Timeframe</span>
              <div className={styles.confirmDetailControl}>
                <select
                  className={styles.confirmSelect}
                  value={activeBackfillTimeframe}
                  onChange={(event) => setSelectedBackfillTimeframe(event.target.value)}
                  disabled={backfilling}
                  aria-label="Backfill timeframe"
                >
                  {BACKFILL_TIMEFRAME_OPTIONS.map((timeframe) => {
                    const value = `bar_${timeframe}`;
                    return (
                      <option key={value} value={value}>
                        {timeframe}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>
            <div className={styles.confirmDetailRow}>
              <span className={styles.confirmDetailLabel}>ib-client-id</span>
              <div className={styles.confirmDetailControl}>
                <input
                  type="number"
                  min={1}
                  className={styles.confirmInput}
                  value={ibClientId}
                  onChange={(event) => setIbClientId(Number.parseInt(event.target.value, 10) || 0)}
                  disabled={backfilling}
                />
              </div>
            </div>
            <div className={styles.confirmDetailRow}>
              <span className={styles.confirmDetailLabel}>{l('Date Range', '日期范围')}</span>
              <div className={styles.confirmDetailRange}>
                <input
                  type="date"
                  className={styles.confirmInput}
                  value={backfillStartDate}
                  min={activeBackfillIsIndexFuture ? futureHistoryLimit.min : undefined}
                  max={futureHistoryLimit.max}
                  onChange={(event) => setBackfillStartDate(event.target.value)}
                  disabled={backfilling}
                />
                <span className={styles.confirmDetailRangeDivider}>→</span>
                <input
                  type="date"
                  className={styles.confirmInput}
                  value={backfillEndDate}
                  min={activeBackfillIsIndexFuture ? futureHistoryLimit.min : undefined}
                  max={futureHistoryLimit.max}
                  onChange={(event) => setBackfillEndDate(event.target.value)}
                  disabled={backfilling}
                />
              </div>
            </div>
            <div className={styles.confirmDetailRow}>
              <span className={styles.confirmDetailLabel}>ib-client-id-fallbacks</span>
              <span className={styles.confirmDetailValue}>{backfillFallbacks.join(', ')}</span>
            </div>
            <div className={styles.confirmDetailRow}>
              <span className={styles.confirmDetailLabel}>{l('Script', '脚本')}</span>
              <span className={styles.confirmDetailValue}>
                scripts/data/run_backfill.py (run_backfill)
              </span>
            </div>
            <div className={styles.confirmDetailHint}>
              {backfillDateWarning ?? derivedTimeframeDescription}
            </div>
          </div>
          {backfillPid != null ? (
            <div className={styles.confirmDetailRow}>
              <span className={styles.confirmDetailLabel}>PID</span>
              <span className={styles.confirmDetailValue}>{backfillPid}</span>
            </div>
          ) : null}
          {backfillCommandPreview ? (
            <div className={styles.commandPreview} data-testid="backfill-command">
              {backfillCommandPreview}
            </div>
          ) : null}
          <div className={styles.backfillOutputPanel}>
            <div className={styles.backfillOutputHeader}>
              <span>{l('Backfill Status', '回填状态')}</span>
              <span className={styles.backfillStatusValue}>
                {backfillStatus === 'running'
                  ? l('Running', '运行中')
                  : backfillStatus === 'completed'
                    ? l('Completed', '完成')
                    : backfillStatus === 'failed'
                      ? l('Failed', '失败')
                      : l('Not Started', '未启动')}
              </span>
            </div>
            <div className={styles.progressStatusRow}>
              <span className={styles.progressStatusText}>{backfillProgressDetail}</span>
              <span className={styles.progressPercent}>{backfillProgressLabel}</span>
            </div>
            <div className={clsx(styles.progressBar, backfillStatus === 'running' && styles.progressBarActive)}>
              <span
                className={styles.progressIndicator}
                style={{ width: `${backfillProgressPercent}%` }}
              />
            </div>
            <div className={styles.backfillLogBox}>
              {backfillLogs.length ? (
                backfillLogs.map((line, index) => (
                  <div key={`${index}:${line}`} className={styles.backfillLogLine}>
                    {line}
                  </div>
                ))
              ) : (
                <div className={styles.backfillLogEmpty}>{l('run_backfill output will appear here after the job starts.', '启动后将在这里显示 run_backfill 输出日志。')}</div>
              )}
            </div>
          </div>
          <div className={styles.confirmActions}>
            <button
              type="button"
              className={styles.confirmCancelButton}
              onClick={handleConfirmModalClose}
              disabled={backfilling}
            >
              {l('Cancel', '取消')}
            </button>
              <button
                type="button"
                className={styles.confirmSubmitButton}
                onClick={handleBackfillConfirm}
                disabled={
                  backfilling ||
                  (backfillStatus !== 'completed' &&
                    (Boolean(backfillCommand) ||
                      !backfillStartDate ||
                      !backfillEndDate ||
                      !activeBackfillSymbol ||
                      !activeBackfillTimeframe ||
                      (activeBackfillIsIndexFuture && backfillStartDate < futureHistoryLimit.min) ||
                      (activeTab === 'cache' ? !canRunCacheBackfill : !canRunBackfill)))
                }
              >
              {confirmButtonLabel}
            </button>
          </div>
        </div>
      </Modal>
    </Modal>
  );
}

export default MarketDataModal;

export const __TESTING__ = {
  resolveBackfillWindow,
  formatBackfillWindow,
  toTimeframe,
  extractBackfillChunkProgress
};

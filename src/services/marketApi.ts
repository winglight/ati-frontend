import type {
  MarketAvailability,
  MarketBar,
  MarketKlineSnapshot,
  MarketTickerSnapshot
} from '@features/dashboard/types';
import {
  buildGetRequestCoalesceKey,
  coalesceGetJsonRequest,
  isCoalescableGetRequest,
  resolveRequestUrl
} from './config.js';
import { normalizeTimestampToUtc } from '../utils/timezone.js';

export interface MarketDataBarPayload {
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number | null;
}

export interface MarketDataRangeResponsePayload {
  symbol: string;
  timeframe: string;
  count: number;
  items: MarketDataBarPayload[];
  start?: string | null;
  end?: string | null;
}

export interface MarketDataKlineResponsePayload {
  symbol: string;
  timeframe: string;
  interval_seconds: number;
  duration_seconds: number;
  count: number;
  items: MarketDataBarPayload[];
  end?: string | null;
}

export interface MarketDataAvailabilityPayload {
  symbol: string;
  data_type: string;
  file_count: number;
  total_size: number;
  start?: string | null;
  end?: string | null;
  status?: string | null;
  suggested_start?: string | null;
  suggested_end?: string | null;
  pending_backfill?: boolean;
  backfill_job_id?: string | null;
}

export interface BuiltInIndicatorPoint {
  time: number;
  value: number | null;
}

export interface BuiltInIndicatorSeries {
  id: 'ema3' | 'rsi14' | 'cvd' | string;
  title: string;
  placement: 'overlay' | 'separate';
  paneKey: string;
  style: 'line' | 'area' | 'histogram';
  color: string;
  points: BuiltInIndicatorPoint[];
  horizontalLines?: Array<{ price: number; title: string; color: string }>;
  method?: string;
  resetPolicy?: string;
}

export interface BuiltInIndicatorSnapshot {
  schemaVersion: 'market_indicator_series.v1';
  symbol: string;
  timeframe: string;
  revision: number;
  asOf: string;
  series: BuiltInIndicatorSeries[];
}

export interface MarketNewsItem {
  id: string;
  source: string;
  title: string;
  summary: string | null;
  publishedAt: string;
  url: string;
  labels: string[];
  matchedSymbol?: string;
  matchReason?: string;
}

export interface MarketNewsList {
  schemaVersion: 'market_news_list.v1';
  symbol: string;
  revision: number;
  asOf: string;
  items: MarketNewsItem[];
  activeProvider?: string | null;
  lastError?: string | null;
}

export interface FinancialJuiceSettings {
  enabled: boolean;
  mode: 'auto' | 'api' | 'rss';
  apiUrl: string;
  credentialConfigured: boolean;
  credentialMask: string | null;
  pollIntervalSeconds: number;
  activeProvider: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
}

export interface MarketSubscriptionStartPayload {
  symbol: string;
  enableDom?: boolean;
  enableTicker?: boolean;
  enableLatestPrice?: boolean;
  enableBars?: boolean;
  timeframe?: string | null;
  durationSeconds?: number | null;
  ownerId?: string | null;
  source?: string | null;
}

export type MarketSubscriptionStreamType = 'dom' | 'ticker' | 'latest_price' | 'bars';

export interface MarketSubscriptionStopPayload {
  subscriptionId?: string | null;
  symbol: string;
  timeframe?: string | null;
  ownerId?: string | null;
  source?: string | null;
  streams?: MarketSubscriptionStreamType[];
}

export interface MarketSubscriptionSnapshotEntryPayload {
  stream?: string | null;
  payload?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface MarketSubscriptionHistoricalSnapshotPayload {
  bars?: Record<string, unknown>[] | null;
  metadata?: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface MarketSubscriptionSnapshotsPayload {
  historical?: MarketSubscriptionHistoricalSnapshotPayload | null;
  bars?: MarketSubscriptionSnapshotEntryPayload | null;
  ticker?: MarketSubscriptionSnapshotEntryPayload | null;
  dom?: MarketSubscriptionSnapshotEntryPayload | null;
  metadata?: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface MarketSubscriptionSymbolStatePayload {
  symbol: string;
  simplified?: string | null;
  source?: string | null;
  status?: string | null;
  secType?: string | null;
  sec_type?: string | null;
  exchange?: string | null;
  currency?: string | null;
  localSymbol?: string | null;
  local_symbol?: string | null;
  [key: string]: unknown;
}

export interface MarketSubscriptionResponsePayload {
  subscription_id: string;
  status: string;
  symbol?: string | null;
  symbol_state?: MarketSubscriptionSymbolStatePayload | null;
  enable_dom?: boolean | null;
  enable_ticker?: boolean | null;
  enable_latest_price?: boolean | null;
  enable_bars?: boolean | null;
  stop_allowed?: boolean;
  snapshots?: MarketSubscriptionSnapshotsPayload | null;
  subscribers?: Record<string, unknown>[] | null;
  dom_subscribers?: Record<string, unknown>[] | null;
  ticker_subscribers?: Record<string, unknown>[] | null;
  latest_price_subscribers?: Record<string, unknown>[] | null;
  bar_subscribers?: Record<string, unknown>[] | null;
  features?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  streams?: Record<string, unknown> | null;
}

export interface MarketResubscribeResponsePayload {
  active: number;
  restarted: number;
  status?: string | null;
  message?: string | null;
}

export class MarketApiError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'MarketApiError';
  }
}

const fetchJson = async <T>(path: string, token: string, init?: RequestInit): Promise<T> => {
  const url = resolveRequestUrl(path);
  const headers: HeadersInit = {
    Accept: 'application/json',
    ...(init?.headers ?? {}),
    Authorization: `Bearer ${token}`
  };
  if (init?.body && !(headers as Record<string, string>)['Content-Type']) {
    (headers as Record<string, string>)['Content-Type'] = 'application/json';
  }

  const execute = async (): Promise<T> => {
    const response = await fetch(url, {
      ...init,
      headers
    });

    if (response.status === 401) {
      throw new MarketApiError('认证已失效，请重新登录', response.status);
    }
    if (!response.ok) {
      let detail = '请求行情服务失败';
      try {
        const payload = await response.json();
        if (payload && typeof payload === 'object' && typeof payload.detail === 'string') {
          detail = payload.detail;
        }
      } catch (_error) {
        void _error;
      }
      throw new MarketApiError(detail, response.status);
    }

    const text = await response.text();
    if (!text) {
      throw new MarketApiError('行情服务返回空响应', response.status);
    }

    try {
      return JSON.parse(text) as T;
    } catch (_error) {
      throw new MarketApiError('解析行情服务响应失败', response.status);
    }
  };

  if (isCoalescableGetRequest(init)) {
    return coalesceGetJsonRequest<T>(buildGetRequestCoalesceKey(url, token), execute);
  }
  return execute();
};

const DEFAULT_MARKET_SUBSCRIPTION_SOURCE = 'frontend';

const normalizeSnapshotTimeframe = (
  value: string | null | undefined
): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.startsWith('bar_')) {
    return trimmed;
  }
  if (trimmed === '1M') {
    return 'bar_1mo';
  }
  return `bar_${trimmed}`;
};

const normalizeTrimmedString = (
  value: string | null | undefined
): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

const formatBarDuration = (durationSeconds: number | null | undefined): string | null => {
  if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return null;
  }
  return `${Math.max(1, Math.round(durationSeconds))} S`;
};

export const fetchMarketHistorical = async (
  token: string,
  params: {
    symbol: string;
    timeframe?: string | null;
    start?: string | null;
    end?: string | null;
  }
): Promise<MarketDataRangeResponsePayload> => {
  const searchParams = new URLSearchParams();
  searchParams.set('symbol', params.symbol);
  if (params.timeframe) {
    searchParams.set(
      'timeframe',
      normalizeSnapshotTimeframe(params.timeframe) ?? params.timeframe
    );
  }
  if (params.start) {
    searchParams.set('start', params.start);
  }
  if (params.end) {
    searchParams.set('end', params.end);
  }
  const query = searchParams.toString();
  const endpoint = query ? `/market/historical?${query}` : '/market/historical';
  return fetchJson<MarketDataRangeResponsePayload>(endpoint, token, { method: 'GET' });
};

export const fetchMarketKline = async (
  token: string,
  params: {
    symbol: string;
    intervalSeconds: number;
    durationSeconds: number;
    timeframe?: string | null;
    end?: string | null;
  }
): Promise<MarketDataKlineResponsePayload> => {
  const searchParams = new URLSearchParams();
  searchParams.set('symbol', params.symbol);
  searchParams.set('interval_seconds', params.intervalSeconds.toString());
  searchParams.set('duration_seconds', params.durationSeconds.toString());
  if (params.timeframe) {
    searchParams.set(
      'timeframe',
      normalizeSnapshotTimeframe(params.timeframe) ?? params.timeframe
    );
  }
  if (params.end) {
    searchParams.set('end', params.end);
  }
  const query = searchParams.toString();
  const endpoint = query ? `/market/kline?${query}` : '/market/kline';
  return fetchJson<MarketDataKlineResponsePayload>(endpoint, token, { method: 'GET' });
};

export const fetchMarketAvailability = async (
  token: string,
  params: { symbol: string; timeframe?: string | null; refresh?: boolean }
): Promise<MarketDataAvailabilityPayload> => {
  const searchParams = new URLSearchParams();
  searchParams.set('symbol', params.symbol);
  if (params.timeframe) {
    searchParams.set('timeframe', params.timeframe);
  }
  if (params.refresh) {
    searchParams.set('refresh', 'true');
  }
  const query = searchParams.toString();
  const endpoint = query ? `/market/availability?${query}` : '/market/availability';
  return fetchJson<MarketDataAvailabilityPayload>(endpoint, token, { method: 'GET' });
};

export const startMarketSubscription = async (
  token: string,
  payload: MarketSubscriptionStartPayload
): Promise<MarketSubscriptionResponsePayload> => {
  const symbol = typeof payload.symbol === 'string' ? payload.symbol.trim() : '';
  if (!symbol) {
    throw new MarketApiError('订阅请求缺少合法的标的符号');
  }

  const normalizeToggle = (value: boolean | undefined): boolean =>
    value === undefined ? false : Boolean(value);

  const ownerId = normalizeTrimmedString(payload.ownerId ?? DEFAULT_MARKET_SUBSCRIPTION_SOURCE);
  const source =
    normalizeTrimmedString(payload.source ?? DEFAULT_MARKET_SUBSCRIPTION_SOURCE) ?? DEFAULT_MARKET_SUBSCRIPTION_SOURCE;

  const body: Record<string, unknown> = {
    symbol,
    enable_dom: normalizeToggle(payload.enableDom),
    enable_ticker: normalizeToggle(payload.enableTicker),
    enable_latest_price: normalizeToggle(payload.enableLatestPrice),
    enable_bars: normalizeToggle(payload.enableBars),
    source
  };

  const timeframe = normalizeTrimmedString(payload.timeframe ?? null);
  if (timeframe && normalizeToggle(payload.enableBars)) {
    body.bar_timeframe = timeframe;
  }

  const barDuration = formatBarDuration(payload.durationSeconds ?? null);
  if (barDuration && normalizeToggle(payload.enableBars)) {
    body.bar_duration = barDuration;
  }

  if (ownerId) {
    body.owner_id = ownerId;
  }

  return fetchJson<MarketSubscriptionResponsePayload>(
    '/market/subscription/start',
    token,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
};

export const resubscribeMarketSubscriptions = async (
  token: string,
  params?: { subscriptionId?: string | null; symbol?: string | null }
): Promise<MarketResubscribeResponsePayload> => {
  const body: Record<string, unknown> = {};
  const subId = normalizeTrimmedString(params?.subscriptionId ?? null);
  const sym = normalizeTrimmedString(params?.symbol ?? null);
  if (subId) body.subscription_id = subId;
  if (sym) body.symbol = sym;
  return fetchJson<MarketResubscribeResponsePayload>('/market/subscription/resubscribe', token, {
    method: 'POST',
    body: JSON.stringify(body)
  });
};

export const dedupeMarketBars = (bars: MarketBar[]): MarketBar[] => {
  if (!Array.isArray(bars) || bars.length <= 1) {
    return Array.isArray(bars) ? [...bars] : [];
  }

  const merged = new Map<string, MarketBar>();

  for (const bar of bars) {
    if (!bar || typeof bar.timestamp !== 'string') {
      continue;
    }
    const existing = merged.get(bar.timestamp);
    merged.set(bar.timestamp, existing && bar.volume == null && existing.volume != null
      ? { ...bar, volume: existing.volume }
      : bar);
  }

  return Array.from(merged.values()).sort(
    (left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp)
  );
};

const buildKlineFromHistoricalBars = (
  symbol: string,
  timeframe: string | null,
  intervalSeconds: number,
  durationSeconds: number,
  bars: unknown
): MarketKlineSnapshot | null => {
  if (!Array.isArray(bars) || bars.length === 0) {
    return null;
  }
  const normalizedBars = dedupeMarketBars(
    bars
      .map((item) => mapMarketBar(item as MarketDataBarPayload))
      .filter((bar): bar is MarketBar => Boolean(bar))
  );
  if (!normalizedBars.length) {
    return null;
  }
  return {
    symbol,
    timeframe: timeframe ?? '',
    intervalSeconds,
    durationSeconds,
    bars: normalizedBars,
    end: normalizedBars[normalizedBars.length - 1]?.timestamp ?? null
  };
};

export const mapMarketBar = (payload: MarketDataBarPayload): MarketBar | null => {
  const timestamp = normalizeTimestampToUtc(payload.timestamp);
  if (!timestamp) {
    return null;
  }
  return {
    timestamp,
    open: Number(payload.open ?? 0),
    high: Number(payload.high ?? payload.open ?? 0),
    low: Number(payload.low ?? payload.open ?? 0),
    close: Number(payload.close ?? payload.open ?? 0),
    volume: payload.volume ?? null
  };
};

export const mapMarketKline = (payload: MarketDataKlineResponsePayload): MarketKlineSnapshot => {
  const bars = dedupeMarketBars(
    (payload.items ?? [])
      .map(mapMarketBar)
      .filter((bar): bar is MarketBar => Boolean(bar))
  );
  return {
    symbol: payload.symbol,
    timeframe: payload.timeframe,
    intervalSeconds: payload.interval_seconds,
    durationSeconds: payload.duration_seconds,
    bars,
    end: normalizeTimestampToUtc(payload.end) ?? (bars.length ? bars[bars.length - 1]!.timestamp : null)
  };
};

export const mapMarketAvailability = (
  payload: MarketDataAvailabilityPayload,
  refreshedAt: Date
): MarketAvailability => ({
  symbol: payload.symbol,
  timeframe: payload.data_type,
  fileCount: payload.file_count,
  totalSize: payload.total_size,
  start: normalizeTimestampToUtc(payload.start) ?? null,
  end: normalizeTimestampToUtc(payload.end) ?? null,
  refreshedAt: refreshedAt.toISOString(),
  status: (payload.status ?? 'ready') as MarketAvailability['status'],
  suggestedStart: normalizeTimestampToUtc(payload.suggested_start) ?? null,
  suggestedEnd: normalizeTimestampToUtc(payload.suggested_end) ?? null,
  pendingBackfill: payload.pending_backfill ?? false,
  backfillJobId: payload.backfill_job_id ?? null
});

export const deriveTickerFromKline = (
  snapshot: MarketKlineSnapshot
): MarketTickerSnapshot | null => {
  if (!snapshot.bars.length) {
    return null;
  }
  const lastBar = snapshot.bars[snapshot.bars.length - 1];
  const previous = snapshot.bars.length > 1 ? snapshot.bars[snapshot.bars.length - 2] : undefined;
  const reference = previous?.close ?? lastBar.open;
  const last = lastBar.close;
  const change = reference !== undefined ? last - reference : null;
  const changePercent = change !== null && reference ? (change / reference) * 100 : null;
  return {
    symbol: snapshot.symbol,
    last,
    close: reference ?? null,
    change,
    changePercent,
    updatedAt: lastBar.timestamp
  };
};

export interface MarketSnapshotResult {
  kline: MarketKlineSnapshot | null;
  availability: MarketAvailability | null;
  ticker: MarketTickerSnapshot | null;
}

const SNAPSHOT_REQUEST_COOLDOWN_MS = 5000;
const SNAPSHOT_EMPTY_COOLDOWN_MS = 60000;
const snapshotCache = new Map<
  string,
  {
    requestedAt: number;
    result?: MarketSnapshotResult;
    inflight?: Promise<MarketSnapshotResult>;
  }
>();

const buildSnapshotKey = (params: {
  symbol: string;
  timeframe?: string | null;
  durationSeconds?: number;
  targetBars?: number;
  minimumBars?: number;
  refreshAvailability?: boolean;
  requireRealtime?: boolean;
}): string =>
  [
    params.symbol,
    params.timeframe ?? '',
    params.durationSeconds ?? '',
    params.targetBars ?? '',
    params.minimumBars ?? '',
    params.refreshAvailability ? 'refresh' : 'default',
    params.requireRealtime ? 'realtime' : 'historical'
  ].join('__');

const isSnapshotEmpty = (snapshot: MarketSnapshotResult): boolean =>
  !snapshot.kline && !snapshot.ticker;

const timeframeWindow: Record<string, { intervalSeconds: number; durationSeconds: number }> = {
  '1m': { intervalSeconds: 60, durationSeconds: 60 * 60 },
  '5m': { intervalSeconds: 300, durationSeconds: 6 * 60 * 60 },
  '15m': { intervalSeconds: 900, durationSeconds: 24 * 60 * 60 },
  '30m': { intervalSeconds: 1800, durationSeconds: 3 * 24 * 60 * 60 },
  '1h': { intervalSeconds: 3600, durationSeconds: 7 * 24 * 60 * 60 },
  '4h': { intervalSeconds: 4 * 3600, durationSeconds: 30 * 24 * 60 * 60 },
  '1d': { intervalSeconds: 24 * 3600, durationSeconds: 180 * 24 * 60 * 60 }
};

const durationPresetSeconds: Record<string, number> = {
  '1d': 24 * 60 * 60,
  '1w': 7 * 24 * 60 * 60,
  '1M': 30 * 24 * 60 * 60,
  '1y': 365 * 24 * 60 * 60,
  '1H': 60 * 60,
  '3H': 3 * 60 * 60,
  '1D': 24 * 60 * 60,
  '1W': 7 * 24 * 60 * 60,
  '1Y': 365 * 24 * 60 * 60
};

export const resolveDurationSeconds = (value: string | null | undefined): number | null => {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  return durationPresetSeconds[trimmed] ?? durationPresetSeconds[trimmed.toUpperCase()] ?? null;
};

export const resolveAggregationWindow = (
  timeframe: string | null | undefined
): { intervalSeconds: number; durationSeconds: number } => {
  if (!timeframe) {
    return timeframeWindow['5m'];
  }
  return timeframeWindow[timeframe] ?? timeframeWindow['5m'];
};

export const resolveKlineSourceTimeframe = (intervalSeconds: number): string => {
  if (!Number.isFinite(intervalSeconds) || intervalSeconds <= 0) {
    return 'bar_1m';
  }
  const seconds = Math.floor(intervalSeconds);
  if (seconds % (365 * 24 * 60 * 60) === 0) {
    return `bar_${seconds / (365 * 24 * 60 * 60)}y`;
  }
  if (seconds % (30 * 24 * 60 * 60) === 0) {
    return `bar_${seconds / (30 * 24 * 60 * 60)}mo`;
  }
  if (seconds % (7 * 24 * 60 * 60) === 0) {
    return `bar_${seconds / (7 * 24 * 60 * 60)}w`;
  }
  if (seconds % (24 * 60 * 60) === 0) {
    return `bar_${seconds / (24 * 60 * 60)}d`;
  }
  if (seconds % (60 * 60) === 0) {
    return `bar_${seconds / (60 * 60)}h`;
  }
  if (seconds % 60 === 0) {
    return `bar_${seconds / 60}m`;
  }
  return `bar_${seconds}s`;
};

export const loadMarketSnapshot = async (
  token: string,
  params: {
    symbol: string;
    timeframe?: string | null;
    intervalSeconds?: number;
    durationSeconds?: number;
    targetBars?: number;
    minimumBars?: number;
    refreshAvailability?: boolean;
    requireRealtime?: boolean;
  }
): Promise<MarketSnapshotResult> => {
  const cacheKey = buildSnapshotKey(params);
  const now = Date.now();
  const cached = snapshotCache.get(cacheKey);
  if (cached) {
    const cooldown =
      cached.result && isSnapshotEmpty(cached.result)
        ? SNAPSHOT_EMPTY_COOLDOWN_MS
        : SNAPSHOT_REQUEST_COOLDOWN_MS;
    if (cached.inflight) {
      return cached.inflight;
    }
    if (cached.result && now - cached.requestedAt < cooldown) {
      return cached.result;
    }
  }

  const inFlightPromise = (async () => {
    const window = resolveAggregationWindow(params.timeframe ?? null);
    const intervalSeconds = params.intervalSeconds ?? window.intervalSeconds;
    const durationSeconds = params.durationSeconds ?? window.durationSeconds;
    const timeframe = params.timeframe ?? null;
    const sourceTimeframe =
      normalizeSnapshotTimeframe(timeframe) ?? resolveKlineSourceTimeframe(intervalSeconds);
    const endAt = new Date();
    const startAt = new Date(endAt.getTime() - durationSeconds * 1000);
    const availabilityCheckedAt = new Date();

    let datasetMissing = false;
    let kline: MarketKlineSnapshot | null = null;
    let availability: MarketAvailability | null = null;

    try {
      const availabilityPayload = await fetchMarketAvailability(token, {
        symbol: params.symbol,
        timeframe: sourceTimeframe,
        refresh: params.refreshAvailability ?? false
      });
      availability = mapMarketAvailability(availabilityPayload, availabilityCheckedAt);
      const availabilityStatus = String(availabilityPayload.status ?? '').trim().toLowerCase();
      const fileCount =
        typeof availabilityPayload.file_count === 'number' ? availabilityPayload.file_count : 0;
      if (
        fileCount <= 0 ||
        availabilityStatus === 'missing' ||
        availabilityStatus === 'empty' ||
        availabilityStatus === 'unavailable'
      ) {
        datasetMissing = true;
      }
    } catch (error) {
      if (!(error instanceof MarketApiError) || error.status !== 503) {
        throw error;
      }
    }

    if (!datasetMissing) {
      try {
        const historicalPayload = await fetchMarketHistorical(token, {
          symbol: params.symbol,
          timeframe: sourceTimeframe,
          start: startAt.toISOString(),
          end: endAt.toISOString()
        });
        kline = buildKlineFromHistoricalBars(
          params.symbol,
          timeframe,
          intervalSeconds,
          durationSeconds,
          historicalPayload.items
        );
      } catch (error) {
        if (error instanceof MarketApiError) {
          if (error.status === 404) {
            datasetMissing = !availability || availability.fileCount <= 0;
          } else if (error.status === 503) {
            // service unavailable, fall through with empty snapshot
          } else {
            throw error;
          }
        } else {
          throw error;
        }
      }
    }

    const minimumBars = Math.max(0, Math.floor(params.minimumBars ?? 0));
    if (!datasetMissing && minimumBars > 0 && (kline?.bars.length ?? 0) < minimumBars) {
      let expandedBars = kline?.bars ?? [];
      let windowEndMs = startAt.getTime() - 1;
      const availabilityStartMs = availability?.start ? Date.parse(availability.start) : Number.NaN;
      for (let expansion = 0; expansion < 3 && expandedBars.length < minimumBars; expansion += 1) {
        const windowStartMs = windowEndMs - durationSeconds * 1000;
        try {
          const payload = await fetchMarketHistorical(token, {
            symbol: params.symbol,
            timeframe: sourceTimeframe,
            start: new Date(windowStartMs).toISOString(),
            end: new Date(windowEndMs).toISOString()
          });
          const olderBars = (payload.items ?? [])
            .map(mapMarketBar)
            .filter((bar): bar is MarketBar => Boolean(bar));
          expandedBars = dedupeMarketBars([...olderBars, ...expandedBars]);
        } catch (error) {
          if (!(error instanceof MarketApiError) || error.status !== 404) throw error;
        }
        if (Number.isFinite(availabilityStartMs) && windowStartMs <= availabilityStartMs) break;
        windowEndMs = windowStartMs - 1;
      }
      if (expandedBars.length) {
        const bars = params.targetBars && params.targetBars > 0
          ? expandedBars.slice(-Math.floor(params.targetBars))
          : expandedBars;
        kline = {
          symbol: params.symbol,
          timeframe: timeframe ?? '',
          intervalSeconds,
          durationSeconds,
          bars,
          end: bars[bars.length - 1]?.timestamp ?? null
        };
      }
    }

    if (!kline) {
      try {
        const klinePayload = await fetchMarketKline(token, {
          symbol: params.symbol,
          intervalSeconds,
          durationSeconds,
          timeframe: sourceTimeframe,
          end: endAt.toISOString()
        });
        const mappedKline = mapMarketKline({
          ...klinePayload,
          symbol: params.symbol,
          timeframe: timeframe ?? klinePayload.timeframe,
          interval_seconds: intervalSeconds,
          duration_seconds: durationSeconds
        });
        if (mappedKline.bars.length) {
          kline = mappedKline;
        }
      } catch (error) {
        if (error instanceof MarketApiError) {
          if (error.status !== 404 && error.status !== 503) {
            throw error;
          }
        } else {
          throw error;
        }
      }
    }

    let realtimeTicker: MarketTickerSnapshot | null = null;

    if (params.requireRealtime) {
      try {
        realtimeTicker = await fetchLatestPrice(token, params.symbol);
      } catch (error) {
        if (!(error instanceof MarketApiError) || (error.status !== 404 && error.status !== 503)) {
          throw error;
        }
      }
    }

    if (!kline && params.requireRealtime) {
      try {
        const latestBar = await fetchLatestBar(token, {
          symbol: params.symbol,
          timeframe
        });
        if (latestBar) {
          kline = {
            symbol: params.symbol,
            timeframe: timeframe ?? '',
            intervalSeconds,
            durationSeconds,
            bars: [latestBar],
            end: latestBar.timestamp
          };
        }
      } catch (error) {
        if (!(error instanceof MarketApiError) || (error.status !== 404 && error.status !== 503)) {
          throw error;
        }
      }
    }

    if (datasetMissing && !availability) {
      availability = {
        symbol: params.symbol,
        timeframe: params.timeframe ?? (kline?.timeframe ?? sourceTimeframe),
        fileCount: 0,
        totalSize: 0,
        start: null,
        end: null,
        refreshedAt: availabilityCheckedAt.toISOString(),
        status: 'missing' as const,
        suggestedStart: null,
        suggestedEnd: null,
        pendingBackfill: false,
        backfillJobId: null
      };
    }
    if (kline && params.targetBars && params.targetBars > 0 && kline.bars.length > params.targetBars) {
      const bars = kline.bars.slice(-Math.floor(params.targetBars));
      kline = {
        ...kline,
        bars,
        end: bars[bars.length - 1]?.timestamp ?? kline.end
      };
    }
    const ticker = realtimeTicker ?? (kline ? deriveTickerFromKline(kline) : null);
    return { kline, availability, ticker };
  })();

  snapshotCache.set(cacheKey, { requestedAt: now, inflight: inFlightPromise });
  try {
    const result = await inFlightPromise;
    snapshotCache.set(cacheKey, { requestedAt: Date.now(), result });
    return result;
  } catch (error) {
    snapshotCache.delete(cacheKey);
    throw error;
  }
};

export interface MarketSubscriptionStreamSubscriberPayload {
  ownerId: string;
  referenceCount: number | null;
  metadata?: Record<string, unknown> | null;
  source?: string;
  name?: string | null;
  subscribedAt?: string | null;
  pushedAt?: string | null;
  features?: Record<string, boolean> | null;
  stream?: string | null;
}

export interface MarketSubscriptionStreamDiagnosticsPayload {
  active?: boolean | null;
  runningForSeconds?: number | null;
  lastPushedAt?: string | null;
  lastRestartedAt?: string | null;
  restartCount?: number | null;
  pendingRestartAttempts?: number | null;
}

export interface MarketSubscriptionStreamPayload {
  subscriptionId: string;
  streamType: 'dom' | 'ticker' | 'latest_price' | 'bars';
  enabled?: boolean | null;
  ownerCount: number;
  totalReferences?: number | null;
  metadata?: Record<string, unknown> | null;
  subscribers: MarketSubscriptionStreamSubscriberPayload[];
  timeframe?: string | null;
  requestId?: string | null;
  features?: Record<string, unknown> | null;
  diagnostics?: MarketSubscriptionStreamDiagnosticsPayload | null;
}

export interface ActiveSubscriptionSummaryPayload {
  subscriptionId: string;
  symbol: string;
  secType?: string | null;
  exchange?: string | null;
  currency?: string | null;
  localSymbol?: string | null;
  timeframe?: string | null;
  enableDom?: boolean | null;
  enableTicker?: boolean | null;
  enableLatestPrice?: boolean | null;
  enableBars?: boolean | null;
  startedAt?: string | null;
  ownerCount?: number | null;
  owners?: string[] | null;
  metadata?: Record<string, unknown> | null;
  sources?: string[] | null;
  streams: MarketSubscriptionStreamPayload[];
  features?: Record<string, unknown> | null;
  symbolState?: MarketSubscriptionSymbolStatePayload | null;
  stopAllowed?: boolean | null;
}

export interface StrategyMarketDataEventPayload {
  subscriptions?: ActiveSubscriptionSummaryPayload[] | null;
  telemetry?: Record<string, unknown> | null;
  updated_at?: string | null;
  updatedAt?: string | null;
  status?: 'idle' | 'updating' | string;
  error?: string | null;
  message?: string | null;
}

// Precise payload type for the backend response of active subscriptions
interface ActiveSubscriptionResponseSubscriberItem {
  owner_id?: string | null;
  reference_count?: number | null;
  metadata?: Record<string, unknown> | null;
  source?: string | null;
  name?: string | null;
  subscribed_at?: string | number | null;
  features?: Record<string, unknown> | null;
}

interface ActiveSubscriptionResponseStreamItem {
  subscription_id?: string | null;
  stream_type?: string | null;
  timeframe?: string | null;
  enabled?: boolean | null;
  owner_count?: number | null;
  total_references?: number | null;
  metadata?: Record<string, unknown> | null;
  subscribers?: ActiveSubscriptionResponseSubscriberItem[] | null;
  request_id?: string | number | null;
  features?: Record<string, unknown> | null;
  diagnostics?: Record<string, unknown> | null;
}

const normalizeSubscriberTimestamp = (value: unknown): string | null => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const millis = value > 1e12 ? value : value * 1000;
    return new Date(millis).toISOString();
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) {
      const millis = numeric > 1e12 ? numeric : numeric * 1000;
      return new Date(millis).toISOString();
    }
    return normalizeTimestampToUtc(trimmed);
  }
  return null;
};

const normalizeOptionalNumber = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const normalizeOptionalBoolean = (value: unknown): boolean | null => {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value !== 0 : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (!trimmed) {
      return null;
    }
    if (['true', '1', 'yes'].includes(trimmed)) {
      return true;
    }
    if (['false', '0', 'no'].includes(trimmed)) {
      return false;
    }
  }
  return null;
};

interface ActiveSubscriptionResponseItem {
  subscription_id: string;
  symbol: string;
  sec_type?: string | null;
  exchange?: string | null;
  currency?: string | null;
  local_symbol?: string | null;
  timeframe?: string | null;
  enable_dom?: boolean | null;
  enable_ticker?: boolean | null;
  enable_latest_price?: boolean | null;
  enable_bars?: boolean | null;
  started_at?: string | null;
  owner_count?: number | null;
  owners?: string[] | null;
  metadata?: Record<string, unknown> | null;
  subscribers?: ActiveSubscriptionResponseSubscriberItem[] | null;
  dom_subscribers?: ActiveSubscriptionResponseSubscriberItem[] | null;
  ticker_subscribers?: ActiveSubscriptionResponseSubscriberItem[] | null;
  latest_price_subscribers?: ActiveSubscriptionResponseSubscriberItem[] | null;
  bar_subscribers?: ActiveSubscriptionResponseSubscriberItem[] | null;
  // Optional sources from backend; normalize below if present
  sources?: unknown[] | null;
  features?: Record<string, unknown> | null;
  streams?: ActiveSubscriptionResponseStreamItem[] | null;
  stream_diagnostics?: Record<string, unknown> | null;
  symbol_state?: Record<string, unknown> | null;
  stop_allowed?: boolean | null;
}

export const listActiveSubscriptions = async (
  token: string
): Promise<ActiveSubscriptionSummaryPayload[]> => {
  const raw = await fetchJson<ActiveSubscriptionResponseItem[]>(
    '/market/subscription/active',
    token,
    { method: 'GET' }
  );
  if (!Array.isArray(raw)) {
    return [];
  }

  const isRecord = (value: unknown): value is Record<string, unknown> =>
    Boolean(value) && typeof value === 'object' && !Array.isArray(value);

  const tryNormalizeStreamType = (
    value: unknown
  ): 'dom' | 'ticker' | 'latest_price' | 'bars' | null => {
    if (typeof value !== 'string') {
      return null;
    }
    const token = value.trim().toLowerCase();
    if (token.startsWith('bars_')) {
      return 'bars';
    }
    if (
      token === 'latest_price' ||
      token === 'latest-price' ||
      token === 'market.price.latest' ||
      token === 'market_price_latest'
    ) {
      return 'latest_price';
    }
    if (token === 'ticker' || token === 'bars') {
      return token;
    }
    if (token === 'dom' || token === 'depth' || token === 'orderbook') {
      return 'dom';
    }
    return null;
  };

  const normalizeStreamType = (
    value: unknown
  ): 'dom' | 'ticker' | 'latest_price' | 'bars' => {
    const normalized = tryNormalizeStreamType(value);
    return normalized === 'latest_price' ? normalized : normalized ?? 'dom';
  };

  const parseBarsStreamToken = (value: unknown): string | null => {
    if (typeof value !== 'string') {
      return null;
    }
    const token = value.trim();
    if (!token.toLowerCase().startsWith('bars_')) {
      return null;
    }
    const suffix = token.slice(5);
    return suffix ? suffix : null;
  };

  const formatBarsRequestId = (value: unknown): string | null => {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
    return null;
  };

  const toBarsRequestId = (timeframe: unknown): string | null => {
    if (typeof timeframe !== 'string' || !timeframe.trim()) {
      return null;
    }
    const token = timeframe.trim().toLowerCase().replace('bar_', '');
    if (token.endsWith('mo') && token.length > 2) {
      const prefix = token.slice(0, -2);
      if (/^\d+$/.test(prefix)) {
        return `${prefix}M`;
      }
    }
    return token;
  };

  const toSubscriber = (
    subscriber: unknown,
    streamHint?: 'dom' | 'ticker' | 'latest_price' | 'bars'
  ): MarketSubscriptionStreamSubscriberPayload | null => {
    if (!subscriber || typeof subscriber !== 'object') {
      return null;
    }
    const record = subscriber as Record<string, unknown>;
    const ownerCandidate =
      typeof record['owner_id'] === 'string'
        ? record['owner_id'].trim()
        : typeof record['ownerId'] === 'string'
          ? record['ownerId'].trim()
          : record['owner_id'] != null
            ? String(record['owner_id'])
            : record['ownerId'] != null
              ? String(record['ownerId'])
              : '';
    if (!ownerCandidate) {
      return null;
    }
    let referenceCount: number | null = null;
    const referenceRaw =
      record['reference_count'] ?? record['referenceCount'] ?? record['references'];
    if (typeof referenceRaw === 'number' && Number.isFinite(referenceRaw)) {
      referenceCount = referenceRaw;
    } else if (typeof referenceRaw === 'string') {
      const parsed = Number(referenceRaw);
      if (!Number.isNaN(parsed)) {
        referenceCount = parsed;
      }
    }
    const metadataRaw = record['metadata'];
    const metadata =
      metadataRaw && typeof metadataRaw === 'object' && !Array.isArray(metadataRaw)
        ? (metadataRaw as Record<string, unknown>)
        : undefined;
    let nameCandidate =
      typeof record['name'] === 'string' && record['name'].trim()
        ? record['name'].trim()
        : undefined;
    const subscribedAt = normalizeSubscriberTimestamp(
      record['subscribed_at'] ?? record['subscribedAt']
    );
    const pushedAt = normalizeSubscriberTimestamp(
      record['pushed_at'] ?? record['pushedAt']
    );
    let source: string | undefined;
    if (typeof record['source'] === 'string' && record['source'].trim()) {
      source = record['source'].trim();
    } else if (metadata && typeof metadata['source'] === 'string') {
      const candidate = String(metadata['source']).trim();
      source = candidate || undefined;
    }
    if (!nameCandidate) {
      const metaKeys = ['name', 'display_name', 'owner_name'];
      for (const k of metaKeys) {
        const v = metadata && typeof (metadata as Record<string, unknown>)[k] === 'string'
          ? String((metadata as Record<string, unknown>)[k]).trim()
          : '';
        if (v) {
          nameCandidate = v;
          break;
        }
      }
      if (!nameCandidate && typeof source === 'string' && source.trim()) {
        nameCandidate = source.trim();
      }
    }
    const featuresRaw = record['features'];
    let features: Record<string, boolean> | null = null;
    if (featuresRaw && typeof featuresRaw === 'object' && !Array.isArray(featuresRaw)) {
      const normalized: Record<string, boolean> = {};
      for (const [key, value] of Object.entries(featuresRaw)) {
        if (typeof key === 'string') {
          normalized[key] = Boolean(value);
        }
      }
      features = Object.keys(normalized).length > 0 ? normalized : null;
    }
    let stream =
      tryNormalizeStreamType(record['stream']) ??
      tryNormalizeStreamType(record['stream_type']) ??
      tryNormalizeStreamType(metadata?.['stream']) ??
      streamHint ?? null;

    if (!stream && streamHint) {
      stream = streamHint;
    }

    return {
      ownerId: ownerCandidate,
      referenceCount,
      metadata,
      source,
      name: nameCandidate ?? null,
      subscribedAt,
      pushedAt,
      features: features ?? undefined,
      stream: stream ?? null
    };
  };

  const parseSubscriberCollection = (
    collection: unknown,
    streamType?: 'dom' | 'ticker' | 'latest_price' | 'bars'
  ): MarketSubscriptionStreamSubscriberPayload[] => {
    if (!Array.isArray(collection)) {
      return [];
    }
    return collection
      .map((entry) => toSubscriber(entry, streamType))
      .filter(
        (entry): entry is MarketSubscriptionStreamSubscriberPayload => entry !== null
      );
  };

  const parseStreamDiagnostics = (
    value: unknown
  ): MarketSubscriptionStreamDiagnosticsPayload | null => {
    if (!isRecord(value)) {
      return null;
    }
    const diagnostics: MarketSubscriptionStreamDiagnosticsPayload = {
      active: normalizeOptionalBoolean(value['active']),
      runningForSeconds: normalizeOptionalNumber(
        value['running_for_seconds'] ?? value['runningForSeconds']
      ),
      lastPushedAt: normalizeSubscriberTimestamp(
        value['last_pushed_at'] ?? value['lastPushedAt']
      ),
      lastRestartedAt: normalizeSubscriberTimestamp(
        value['last_restarted_at'] ?? value['lastRestartedAt']
      ),
      restartCount: normalizeOptionalNumber(
        value['restart_count'] ?? value['restartCount']
      ),
      pendingRestartAttempts: normalizeOptionalNumber(
        value['pending_restart_attempts'] ?? value['pendingRestartAttempts']
      )
    };
    return Object.values(diagnostics).some((entry) => entry !== null && entry !== undefined)
      ? diagnostics
      : null;
  };

  const resolveSubscribersKey = (
    streamType: 'dom' | 'ticker' | 'latest_price' | 'bars'
  ):
    | 'dom_subscribers'
    | 'ticker_subscribers'
    | 'latest_price_subscribers'
    | 'bar_subscribers' => {
    switch (streamType) {
      case 'dom':
        return 'dom_subscribers';
      case 'ticker':
        return 'ticker_subscribers';
      case 'latest_price':
        return 'latest_price_subscribers';
      case 'bars':
      default:
        return 'bar_subscribers';
    }
  };

  const collectStreamSubscribers = (
    item: ActiveSubscriptionResponseItem,
    streamType: 'dom' | 'ticker' | 'latest_price' | 'bars'
  ): MarketSubscriptionStreamSubscriberPayload[] => {
    const direct = parseSubscriberCollection(
      item[resolveSubscribersKey(streamType)],
      streamType
    );
    if (direct.length > 0) {
      return direct;
    }
    const streamEntries = Array.isArray(item.streams) ? item.streams : [];
    for (const entry of streamEntries) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const streamRecord = entry as ActiveSubscriptionResponseStreamItem;
      const streamKey = normalizeStreamType(streamRecord.stream_type);
      if (streamKey !== streamType) {
        continue;
      }
      return parseSubscriberCollection(streamRecord.subscribers, streamType);
    }
    return [];
  };

  const parseItemStreamDiagnostics = (
    item: ActiveSubscriptionResponseItem,
    streamType: 'dom' | 'ticker' | 'latest_price' | 'bars'
  ): MarketSubscriptionStreamDiagnosticsPayload | null => {
    const diagnostics = item.stream_diagnostics;
    if (!isRecord(diagnostics)) {
      return null;
    }
    const streamDiagnostics = diagnostics[streamType];
    return parseStreamDiagnostics(streamDiagnostics);
  };

  const parseSymbolState = (
    value: unknown
  ): MarketSubscriptionSymbolStatePayload | null => {
    if (!isRecord(value)) {
      return null;
    }
    const symbolRaw = value['symbol'];
    if (typeof symbolRaw !== 'string' || !symbolRaw.trim()) {
      return null;
    }
    const normalized: MarketSubscriptionSymbolStatePayload = {
      symbol: symbolRaw.trim()
    };

    const assignOptional = (
      targetKey: keyof MarketSubscriptionSymbolStatePayload,
      ...sourceKeys: string[]
    ) => {
      for (const key of sourceKeys) {
        const candidate = value[key];
        if (typeof candidate === 'string' && candidate.trim()) {
          (normalized as Record<string, unknown>)[targetKey] = candidate.trim();
          return;
        }
      }
    };

    assignOptional('simplified', 'simplified');
    assignOptional('source', 'source');
    assignOptional('status', 'status');
    assignOptional('secType', 'secType', 'sec_type');
    assignOptional('exchange', 'exchange');
    assignOptional('currency', 'currency');
    assignOptional('localSymbol', 'localSymbol', 'local_symbol');

    for (const [key, rawValue] of Object.entries(value)) {
      if (!(key in normalized)) {
        (normalized as Record<string, unknown>)[key] = rawValue;
      }
    }

    return normalized;
  };

  return raw.map((item) => {
    const subscriptionId = String(item.subscription_id ?? '');
    const symbol = String(item.symbol ?? '');
    const streamEntries = Array.isArray(item.streams) ? item.streams : [];
    const streams: MarketSubscriptionStreamPayload[] = [];
    const buildStreamPayload = (
      streamType: 'dom' | 'ticker' | 'latest_price' | 'bars',
      subscribers: MarketSubscriptionStreamSubscriberPayload[],
      enabledFlag: boolean | null | undefined,
      requestId: string | null,
      timeframe: string | null,
      streamSubscriptionId?: string | null,
      diagnostics?: MarketSubscriptionStreamDiagnosticsPayload | null,
      metadata?: Record<string, unknown> | null,
      features?: Record<string, unknown> | null
    ): MarketSubscriptionStreamPayload | null => {
      const ownerIds = new Set(subscribers.map((entry) => entry.ownerId));
      let totalReferences: number | null = null;
      let sum = 0;
      for (const entry of subscribers) {
        if (entry.referenceCount != null) {
          sum += entry.referenceCount;
        }
      }
      if (sum > 0) {
        totalReferences = sum;
      }
      const enabled =
        typeof enabledFlag === 'boolean'
          ? enabledFlag
          : subscribers.length > 0
            ? true
            : null;
      if (!enabled && ownerIds.size === 0 && subscribers.length === 0) {
        return null;
      }
      return {
        subscriptionId: streamSubscriptionId ?? subscriptionId,
        streamType,
        enabled,
        ownerCount: ownerIds.size,
        totalReferences,
        metadata: metadata ?? undefined,
        subscribers,
        timeframe,
        requestId,
        features: features ?? undefined,
        diagnostics: diagnostics ?? undefined
      };
    };

    if (streamEntries.length > 0) {
      for (const entry of streamEntries) {
        if (!entry || typeof entry !== 'object') {
          continue;
        }
        const streamRecord = entry as ActiveSubscriptionResponseStreamItem;
        const streamType = normalizeStreamType(streamRecord.stream_type);
        const subscribers = parseSubscriberCollection(
          streamRecord.subscribers,
          streamType
        );
        const streamTimeframe =
          typeof streamRecord.timeframe === 'string' && streamRecord.timeframe.trim()
            ? streamRecord.timeframe.trim()
            : null;
        const streamSubscriptionId =
          typeof streamRecord.subscription_id === 'string' &&
          streamRecord.subscription_id.trim()
            ? streamRecord.subscription_id.trim()
            : null;
        let requestId = formatBarsRequestId(streamRecord.request_id);
        if (!requestId) {
          requestId = parseBarsStreamToken(streamRecord.stream_type);
        }
        if (!requestId && streamType === 'bars') {
          requestId = toBarsRequestId(streamTimeframe ?? item.timeframe);
        }
        const payload = buildStreamPayload(
          streamType,
          subscribers,
          streamRecord.enabled,
          requestId ?? null,
          streamTimeframe,
          streamSubscriptionId,
          parseStreamDiagnostics(streamRecord.diagnostics),
          isRecord(streamRecord.metadata) ? streamRecord.metadata : null,
          isRecord(streamRecord.features) ? streamRecord.features : null
        );
        if (payload) {
          streams.push(payload);
        }
      }
    }

    if (streams.length === 0) {
      const domSubscribers = collectStreamSubscribers(item, 'dom');
      const tickerSubscribers = collectStreamSubscribers(item, 'ticker');
      const latestPriceSubscribers = collectStreamSubscribers(item, 'latest_price');
      const barSubscribers = collectStreamSubscribers(item, 'bars');
      const fallbackRequestId = toBarsRequestId(item.timeframe);
      const fallbackDefinitions: Array<{
        type: 'dom' | 'ticker' | 'latest_price' | 'bars';
        subscribers: MarketSubscriptionStreamSubscriberPayload[];
        flag: boolean | null | undefined;
        requestId: string | null;
        timeframe: string | null;
      }> = [
        {
          type: 'dom',
          subscribers: domSubscribers,
          flag: item.enable_dom,
          requestId: null,
          timeframe: null
        },
        {
          type: 'ticker',
          subscribers: tickerSubscribers,
          flag: item.enable_ticker,
          requestId: null,
          timeframe: null
        },
        {
          type: 'latest_price',
          subscribers: latestPriceSubscribers,
          flag: item.enable_latest_price,
          requestId: null,
          timeframe: null
        },
        {
          type: 'bars',
          subscribers: barSubscribers,
          flag: item.enable_bars,
          requestId: fallbackRequestId,
          timeframe: item.timeframe ?? null
        }
      ];
      for (const def of fallbackDefinitions) {
        const payload = buildStreamPayload(
          def.type,
          def.subscribers,
          def.flag,
          def.requestId,
          def.timeframe,
          null,
          parseItemStreamDiagnostics(item, def.type)
        );
        if (payload) {
          streams.push(payload);
        }
      }
    }

    const subscriberSources = new Set<string>();
    const subscriberOwners = new Set<string>();
    for (const stream of streams) {
      for (const subscriber of stream.subscribers) {
        subscriberOwners.add(subscriber.ownerId);
        if (subscriber.source && subscriber.source.trim()) {
          subscriberSources.add(subscriber.source.trim());
        }
      }
    }

    const sourcesRaw: unknown[] = Array.isArray(item.sources) ? item.sources : [];
    for (const value of sourcesRaw) {
      if (typeof value === 'string' && value.trim()) {
        subscriberSources.add(value.trim());
      }
    }

    const ownerList = Array.isArray(item.owners)
      ? item.owners
          .map((value) => String(value))
          .filter((value) => Boolean(value))
      : Array.from(subscriberOwners);
    const ownerCount =
      typeof item.owner_count === 'number' && Number.isFinite(item.owner_count)
        ? item.owner_count
        : ownerList.length || subscriberOwners.size || null;
    const metadata = isRecord(item.metadata) ? item.metadata : null;
    const features = isRecord(item.features) ? item.features : null;
    const symbolState = parseSymbolState(item.symbol_state ?? null);

    const resolveString = (
      value: unknown,
      fallback?: string | null
    ): string | null => {
      if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed || null;
      }
      return fallback ?? null;
    };

    const secType =
      resolveString(item.sec_type) ?? resolveString(symbolState?.secType);
    const exchange =
      resolveString(item.exchange) ?? resolveString(symbolState?.exchange);
    const currency =
      resolveString(item.currency) ?? resolveString(symbolState?.currency);
    const localSymbol =
      resolveString(item.local_symbol) ??
      resolveString(symbolState?.localSymbol ?? symbolState?.local_symbol);

    const enableDom = streams.find((stream) => stream.streamType === 'dom')?.enabled ?? null;
    const enableTicker =
      streams.find((stream) => stream.streamType === 'ticker')?.enabled ?? null;
    const enableLatestPrice =
      streams.find((stream) => stream.streamType === 'latest_price')?.enabled ?? null;
    const enableBars = streams.find((stream) => stream.streamType === 'bars')?.enabled ?? null;

    const sourceList =
      subscriberSources.size > 0 ? Array.from(subscriberSources) : ['market-data-service'];

    return {
      subscriptionId,
      symbol,
      secType,
      exchange,
      currency,
      localSymbol,
      timeframe: resolveString(item.timeframe),
      enableDom,
      enableTicker,
      enableLatestPrice,
      enableBars,
      startedAt: resolveString(item.started_at),
      ownerCount,
      owners: ownerList.length > 0 ? ownerList : null,
      metadata: metadata ?? null,
      sources: sourceList,
      streams,
      features: features ?? null,
      symbolState,
      stopAllowed:
        typeof item.stop_allowed === 'boolean' ? item.stop_allowed : null
    };
  });
};

export const stopMarketSubscription = async (
  token: string,
  payload: MarketSubscriptionStopPayload
): Promise<{ subscriptionId: string }> => {
  const symbol = normalizeTrimmedString(payload.symbol);
  if (!symbol) {
    throw new MarketApiError('停止订阅请求缺少合法的标的符号');
  }

  const ownerId = normalizeTrimmedString(payload.ownerId ?? null);
  const source =
    normalizeTrimmedString(payload.source ?? null) ?? DEFAULT_MARKET_SUBSCRIPTION_SOURCE;

  const selectedStreams = Array.isArray(payload.streams) && payload.streams.length > 0
    ? Array.from(new Set(payload.streams))
    : (['dom', 'ticker', 'latest_price', 'bars'] as MarketSubscriptionStreamType[]);

  const body: Record<string, unknown> = {
    symbol,
    source
  };

  const subscriptionId = normalizeTrimmedString(payload.subscriptionId ?? null);
  if (subscriptionId) {
    body.subscription_id = subscriptionId;
  }

  const timeframe = normalizeTrimmedString(payload.timeframe ?? null);
  if (timeframe && selectedStreams.includes('bars')) {
    body.bar_timeframe = timeframe;
  }

  if (ownerId) {
    body.owner_id = ownerId;
  }

  if (selectedStreams.includes('dom')) {
    body.enable_dom = false;
  }
  if (selectedStreams.includes('ticker')) {
    body.enable_ticker = false;
  }
  if (selectedStreams.includes('latest_price')) {
    body.enable_latest_price = false;
  }
  if (selectedStreams.includes('bars')) {
    body.enable_bars = false;
  }

  const raw = await fetchJson<{ subscription_id?: string }>(
    '/market/subscription/stop',
    token,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );

  const acknowledged = normalizeTrimmedString(raw?.subscription_id ?? null);
  const fallback = subscriptionId ?? payload.subscriptionId ?? symbol;
  return { subscriptionId: acknowledged ?? String(fallback) };
};

export const fetchLatestPrice = async (
  token: string,
  symbol: string
): Promise<MarketTickerSnapshot | null> => {
  const normalizedSymbol = normalizeTrimmedString(symbol);
  if (!normalizedSymbol) {
    return null;
  }
  const asFinite = (value: unknown): number | null => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  };
  const raw = await fetchJson<Record<string, unknown>>(
    `/market/price/latest?${new URLSearchParams({ symbol: normalizedSymbol }).toString()}`,
    token,
    { method: 'GET' }
  );
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const price =
    asFinite(raw.price) ??
    asFinite(raw.last) ??
    asFinite(raw.close) ??
    asFinite(raw.mid_price) ??
    asFinite(raw.midPrice);
  return {
    symbol: String(raw.symbol ?? normalizedSymbol),
    bid: asFinite(raw.bid),
    ask: asFinite(raw.ask),
    last: price,
    lastSize: null,
    close: asFinite(raw.close),
    midPrice: asFinite(raw.mid_price) ?? asFinite(raw.midPrice),
    spread: null,
    change: null,
    changePercent: null,
    updatedAt:
      typeof raw.timestamp === 'string' ? normalizeTrimmedString(raw.timestamp) ?? undefined : undefined
  };
};

export const fetchLatestBar = async (
  token: string,
  params: { symbol: string; timeframe?: string | null }
): Promise<MarketBar | null> => {
  const normalizedSymbol = normalizeTrimmedString(params.symbol);
  if (!normalizedSymbol) {
    return null;
  }
  const searchParams = new URLSearchParams({ symbol: normalizedSymbol });
  if (params.timeframe) {
    searchParams.set(
      'timeframe',
      normalizeSnapshotTimeframe(params.timeframe) ?? params.timeframe
    );
  }
  const raw = await fetchJson<Record<string, unknown>>(
    `/market/bar/latest?${searchParams.toString()}`,
    token,
    { method: 'GET' }
  );
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  return mapMarketBar({
    timestamp: String(raw.timestamp ?? raw.end ?? raw.time ?? ''),
    open: Number(raw.open ?? raw.close ?? 0),
    high: Number(raw.high ?? raw.open ?? raw.close ?? 0),
    low: Number(raw.low ?? raw.open ?? raw.close ?? 0),
    close: Number(raw.close ?? raw.open ?? 0),
    volume:
      typeof raw.volume === 'number'
        ? raw.volume
        : typeof raw.volume === 'string' && raw.volume.trim()
          ? Number(raw.volume)
          : null
  });
};

export const fetchBuiltInIndicators = async (
  token: string,
  symbol: string,
  timeframe: string
): Promise<BuiltInIndicatorSnapshot> => {
  const params = new URLSearchParams({ symbol, timeframe });
  return fetchJson<BuiltInIndicatorSnapshot>(`/market/indicators/snapshot?${params}`, token, { method: 'GET' });
};

export const fetchMarketNews = async (
  token: string,
  symbol: string,
  options: { refresh?: boolean } = {}
): Promise<MarketNewsList> => {
  const params = new URLSearchParams({ symbol, limit: '10' });
  if (options.refresh) params.set('refresh', 'true');
  return fetchJson<MarketNewsList>(`/market/news?${params}`, token, { method: 'GET' });
};

export const fetchMarketNewsDetail = async (
  token: string,
  newsId: string
): Promise<MarketNewsItem> => fetchJson<MarketNewsItem>(
  `/market/news/${encodeURIComponent(newsId)}`,
  token,
  { method: 'GET' }
);

export const fetchFinancialJuiceSettings = async (
  token: string
): Promise<FinancialJuiceSettings> => fetchJson<FinancialJuiceSettings>(
  '/market/news/settings',
  token,
  { method: 'GET' }
);

export const saveFinancialJuiceSettings = async (
  token: string,
  payload: {
    enabled: boolean;
    mode: 'auto' | 'api' | 'rss';
    apiUrl: string;
    apiToken?: string;
    pollIntervalSeconds: number;
  }
): Promise<FinancialJuiceSettings> => fetchJson<FinancialJuiceSettings>(
  '/market/news/settings',
  token,
  { method: 'PUT', body: JSON.stringify(payload) }
);

export const deleteFinancialJuiceCredential = async (
  token: string
): Promise<FinancialJuiceSettings> => fetchJson<FinancialJuiceSettings>(
  '/market/news/settings/credential',
  token,
  { method: 'DELETE' }
);

export const testFinancialJuiceConnection = async (
  token: string
): Promise<FinancialJuiceSettings & { ok: boolean; itemCount: number }> => fetchJson(
  '/market/news/settings/test',
  token,
  { method: 'POST', body: '{}' }
);

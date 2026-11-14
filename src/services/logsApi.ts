import { resolveRequestUrl } from './config.js';
import i18n from '@i18n';

export class LogsApiError extends Error {
  constructor(message: string, public readonly status?: number, public readonly availableModules: string[] = []) {
    super(message);
    this.name = 'LogsApiError';
  }
}

const requestJson = async <T>(path: string): Promise<T> => {
  const url = resolveRequestUrl(path);
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json'
    }
  });

  if (!response.ok) {
    let detail = '获取系统日志失败';
    let availableModules: string[] = [];
    try {
      const payload = await response.json();
      if (payload && typeof payload === 'object' && typeof payload.detail === 'string') {
        detail = payload.detail;
      }
      if (payload?.detail && typeof payload.detail === 'object') {
        availableModules = Array.isArray(payload.detail.available_modules)
          ? payload.detail.available_modules.filter((value: unknown): value is string => typeof value === 'string' && Boolean(value.trim())) : [];
        if (payload.detail.code === 'log_query_scan_limit') {
          detail = (i18n.resolvedLanguage ?? i18n.language).startsWith('en')
            ? 'Log scan limit reached. Select one module and try again. Date filters do not reduce archive scanning; no partial results are shown.'
            : '日志扫描达到读取上限，请选择一个模块后重试。日期过滤不会减少归档扫描量；当前未展示部分结果。';
        }
      }
    } catch (_error) {
      void _error;
    }
    throw new LogsApiError(detail, response.status, availableModules);
  }

  try {
    return (await response.json()) as T;
  } catch (_error) {
    throw new LogsApiError('解析系统日志响应失败', response.status);
  }
};

export interface LogEntryPayload {
  log_id?: string | null;
  timestamp?: string | null;
  level?: string | null;
  message?: string | null;
  logger?: string | null;
  module?: string | null;
  request_id?: string | null;
  context?: unknown;
  raw?: string | null;
  sequence?: number | null;
}

export interface LogsPaginationPayload {
  page?: number | null;
  page_size?: number | null;
  total?: number | null;
  has_next?: boolean | null;
}

export interface LogsFiltersPayload {
  levels?: string[] | null;
  start?: string | null;
  end?: string | null;
  search?: string | null;
}

export interface LogsResponsePayload {
  query_status?: { complete?: boolean; indexing?: boolean; coverage?: string; error?: string | null };
  entries?: LogEntryPayload[] | null;
  pagination?: LogsPaginationPayload | null;
  available_levels?: string[] | null;
  available_modules?: string[] | null;
  filters?: LogsFiltersPayload | null;
  source?: { path?: string | null; paths?: string[] | null; updated_at?: string | null } | null;
  generated_at?: string | null;
  latest_sequence?: number | null;
}

export interface LogEntry {
  logId?: string | null;
  sequence: number;
  timestamp: string | null;
  level: string;
  message: string;
  logger: string | null;
  module?: string | null;
  requestId: string | null;
  context: Record<string, unknown>;
  raw: string | null;
}

export interface LogQueryResult {
  totalKnown?: boolean;
  indexFailed?: boolean;
  entries: LogEntry[];
  page: number;
  pageSize: number;
  total: number;
  hasNext: boolean;
  availableLevels: string[];
  availableModules: string[];
  filters: {
    levels: string[];
    start: string | null;
    end: string | null;
    search: string;
  };
  sourcePath: string | null;
  sourcePaths: string[];
  sourceUpdatedAt: string | null;
  generatedAt: string | null;
  latestSequence: number | null;
}

export interface LogQueryParams {
  requestId?: string;
  page?: number;
  pageSize?: number;
  levels?: string[];
  start?: string | null;
  end?: string | null;
  search?: string | null;
  module?: string;
}

export interface LogStreamParams {
  afterSequence?: number | null;
  after?: string | null;
  limit?: number;
  levels?: string[];
  start?: string | null;
  end?: string | null;
  search?: string | null;
  module?: string;
}

export interface LogStreamResult {
  entries: LogEntry[];
  latestSequence: number | null;
  hasMore: boolean;
  availableLevels: string[];
  availableModules: string[];
  sourcePath: string | null;
  sourcePaths: string[];
  sourceUpdatedAt: string | null;
  generatedAt: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const normalizeString = (value: unknown, fallback: string | null = null): string | null => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed) {
      return trimmed;
    }
  }
  return fallback;
};

const normalizeLevel = (value: unknown): string => {
  const normalized = normalizeString(value, 'INFO');
  return normalized ? normalized.toUpperCase() : 'INFO';
};

const mapEntry = (payload: LogEntryPayload): LogEntry => {
  const sequence =
    typeof payload.sequence === 'number' && Number.isFinite(payload.sequence)
      ? payload.sequence
      : Date.now();
  const context = isRecord(payload.context) ? payload.context : {};
  return {
    sequence,
    logId: normalizeString(payload.log_id),
    timestamp: normalizeString(payload.timestamp),
    level: normalizeLevel(payload.level),
    message: normalizeString(payload.message, '') ?? '',
    logger: normalizeString(payload.logger),
    module: normalizeString(payload.module),
    requestId: normalizeString(payload.request_id),
    context,
    raw: normalizeString(payload.raw)
  };
};

type FilterParams = Pick<LogQueryParams, 'levels' | 'start' | 'end' | 'search'>;

const applyFilterParams = (searchParams: URLSearchParams, params: Partial<FilterParams>): void => {
  if (Array.isArray(params.levels) && params.levels.length > 0) {
    params.levels
      .map((level) => level.toUpperCase())
      .forEach((level) => searchParams.append('level', level));
  }
  if (params.start) {
    searchParams.set('start', params.start);
  }
  if (params.end) {
    searchParams.set('end', params.end);
  }
  if (params.search) {
    searchParams.set('search', params.search.trim());
  }
};

const buildQuery = (params: LogQueryParams): string => {
  const searchParams = new URLSearchParams({ summary_only: 'true' });
  if (params.page && Number.isFinite(params.page)) {
    searchParams.set('page', String(params.page));
  }
  if (params.pageSize && Number.isFinite(params.pageSize)) {
    searchParams.set('page_size', String(params.pageSize));
  }
  if (params.module) {
    searchParams.set('module', params.module);
  }
  if (params.requestId?.trim()) searchParams.set('request_id', params.requestId.trim());
  applyFilterParams(searchParams, params);
  const query = searchParams.toString();
  return query ? `?${query}` : '';
};

const extractModuleName = (value: string | null | undefined): string | null => {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  const normalized = trimmed.replace(/\\+/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length === 0) {
    return null;
  }
  const last = parts[parts.length - 1];
  if (last.toLowerCase().endsWith('.log')) {
    const stem = last.slice(0, -4).trim();
    if (stem) {
      return stem;
    }
  }
  const fallback = last.trim();
  return fallback || null;
};

const collectModules = (
  sourcePaths: string[],
  sourcePath: string | null,
  entries: LogEntry[]
): string[] => {
  const modules = new Set<string>();
  sourcePaths.forEach((path) => {
    const moduleName = extractModuleName(path);
    if (moduleName) {
      modules.add(moduleName);
    }
  });
  if (modules.size === 0 && sourcePath) {
    const moduleName = extractModuleName(sourcePath);
    if (moduleName) {
      modules.add(moduleName);
    }
  }
  if (modules.size === 0) {
    entries
      .map((entry) => extractModuleName(entry.logger))
      .filter((moduleName): moduleName is string => Boolean(moduleName))
      .forEach((moduleName) => modules.add(moduleName));
  }
  return Array.from(modules.values()).sort((a, b) => a.localeCompare(b));
};

export const fetchLogs = async (params: LogQueryParams = {}): Promise<LogQueryResult> => {
  const query = buildQuery(params);
  const payload = await requestJson<LogsResponsePayload>(`/system/logs${query}`);
  const pagination = payload.pagination ?? {};
  const entries = Array.isArray(payload.entries) ? payload.entries : [];
  const sourcePaths = Array.isArray(payload.source?.paths)
    ? payload.source?.paths.filter(
        (value): value is string => typeof value === 'string' && value.trim().length > 0
      )
    : [];
  const availableLevels = Array.isArray(payload.available_levels)
    ? payload.available_levels.map((level) => level.toUpperCase()).sort()
    : [];
  const filters = payload.filters ?? {};
  const latestSequence =
    typeof payload.latest_sequence === 'number' && Number.isFinite(payload.latest_sequence)
      ? payload.latest_sequence
      : null;

  const normalizedEntries = entries.map(mapEntry);
  const computedLatestSequence =
    latestSequence ?? (normalizedEntries.length > 0 ? normalizedEntries[0].sequence : null);
  const availableModules = collectModules(
    Array.isArray(payload.available_modules)
      ? payload.available_modules.filter(
          (value): value is string => typeof value === 'string' && value.trim().length > 0
        )
      : sourcePaths,
    normalizeString(payload.source?.path),
    normalizedEntries
  );

  return {
    entries: normalizedEntries,
    totalKnown: payload.query_status?.complete !== false && typeof pagination.total === 'number',
    indexFailed: Boolean(payload.query_status?.error),
    page: typeof pagination.page === 'number' && pagination.page > 0 ? pagination.page : params.page ?? 1,
    pageSize:
      typeof pagination.page_size === 'number' && pagination.page_size > 0
        ? pagination.page_size
        : params.pageSize ?? 100,
    total: typeof pagination.total === 'number' && pagination.total >= 0 ? pagination.total : entries.length,
    hasNext: Boolean(pagination.has_next),
    availableLevels,
    availableModules,
    filters: {
      levels: Array.isArray(filters.levels) ? filters.levels.map((level) => level.toUpperCase()) : [],
      start: normalizeString(filters.start),
      end: normalizeString(filters.end),
      search: normalizeString(filters.search, '') ?? ''
    },
    sourcePath: normalizeString(payload.source?.path),
    sourcePaths,
    sourceUpdatedAt: normalizeString(payload.source?.updated_at),
    generatedAt: normalizeString(payload.generated_at),
    latestSequence: computedLatestSequence
  };
};

export const buildLogsDownloadUrl = (params: LogQueryParams = {}): string => {
  const query = buildQuery(params);
  return resolveRequestUrl(`/system/logs${query}`);
};

const buildStreamQuery = (params: LogStreamParams): string => {
  const searchParams = new URLSearchParams({ summary_only: 'true' });
  if (params.afterSequence !== undefined && params.afterSequence !== null && Number.isFinite(params.afterSequence)) {
    searchParams.set('after_sequence', String(params.afterSequence));
  }
  if (params.after) {
    searchParams.set('after', params.after);
  }
  if (params.limit && Number.isFinite(params.limit)) {
    searchParams.set('limit', String(params.limit));
  }
  if (params.module) {
    searchParams.set('module', params.module);
  }
  applyFilterParams(searchParams, params);
  const query = searchParams.toString();
  return query ? `?${query}` : '';
};

interface LogStreamResponsePayload {
  entries?: LogEntryPayload[] | null;
  latest_sequence?: number | null;
  has_more?: boolean | null;
  available_levels?: string[] | null;
  available_modules?: string[] | null;
  filters?: LogsFiltersPayload | null;
  source?: { path?: string | null; paths?: string[] | null; updated_at?: string | null } | null;
  generated_at?: string | null;
}

const mapStreamPayload = (payload: LogStreamResponsePayload): LogStreamResult => {
  const entries = Array.isArray(payload.entries) ? payload.entries : [];
  const sourcePaths = Array.isArray(payload.source?.paths)
    ? payload.source?.paths.filter(
        (value): value is string => typeof value === 'string' && value.trim().length > 0
      )
    : [];
  const availableLevels = Array.isArray(payload.available_levels)
    ? payload.available_levels.map((level) => level.toUpperCase()).sort()
    : [];
  const latestSequence =
    typeof payload.latest_sequence === 'number' && Number.isFinite(payload.latest_sequence)
      ? payload.latest_sequence
      : null;
  const normalizedEntries = entries.map(mapEntry);
  const availableModules = collectModules(
    Array.isArray(payload.available_modules)
      ? payload.available_modules.filter(
          (value): value is string => typeof value === 'string' && value.trim().length > 0
        )
      : sourcePaths,
    normalizeString(payload.source?.path),
    normalizedEntries
  );

  return {
    entries: normalizedEntries,
    latestSequence,
    hasMore: Boolean(payload.has_more),
    availableLevels,
    availableModules,
    sourcePath: normalizeString(payload.source?.path),
    sourcePaths,
    sourceUpdatedAt: normalizeString(payload.source?.updated_at),
    generatedAt: normalizeString(payload.generated_at)
  };
};

export const subscribeLogs = async (
  params: LogStreamParams,
  token: string,
  signal: AbortSignal,
  onEntries: (result: LogStreamResult) => void
): Promise<void> => {
  const response = await fetch(resolveRequestUrl(`/system/logs/events${buildStreamQuery(params)}`), {
    headers: { Accept: 'text/event-stream', Authorization: `Bearer ${token}` },
    signal
  });
  if (!response.ok || !response.body) throw new Error(`Log stream failed: HTTP ${response.status}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let boundary: number;
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = frame.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
        if (data) onEntries(mapStreamPayload(JSON.parse(data) as LogStreamResponsePayload));
      }
    }
    if (!signal.aborted) throw new Error('Log stream disconnected. Reopen live logs to reconnect.');
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
};



export interface LogDetailsResult {
  logId: string;
  stacktrace: string | null;
  stacktraceStatus: 'available' | 'not_recorded';
  context: Record<string, unknown>;
  truncated: boolean;
  redacted: boolean;
}

// Defense in depth for rendered/copied text; the service remains the primary
// redaction boundary and never returns raw records through this endpoint.
const redactDetailText = (value: string): string => value
  .replace(/((?:^|\n)[ \t]*(?:cookie|set-cookie|authorization|proxy-authorization)[ \t]*:[ \t]*)[^\r\n]*/gi, '$1[REDACTED]')
  .replace(/(bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, '$1[REDACTED]')
  .replace(/((?:password|passwd|secret|access[_-]?token|refresh[_-]?token|api[_-]?key|authorization|cookie)\s*[=:]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi, '$1[REDACTED]');
const sanitizeDetail = (value: unknown, depth = 0): unknown => {
  if (depth > 20) return '[TRUNCATED]';
  if (typeof value === 'string') return redactDetailText(value);
  if (Array.isArray(value)) return value.map(item => sanitizeDetail(item, depth + 1));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
    /(?:password|passwd|secret|token|api.?key|authorization|cookie)/i.test(key) ? '[REDACTED]' : sanitizeDetail(item, depth + 1)]));
  return value;
};

export const fetchLogDetails = async (logId: string, token: string, signal: AbortSignal): Promise<LogDetailsResult> => {
  if (!logId || !token) throw new LogsApiError('Log details unavailable', 401);
  const response = await fetch(resolveRequestUrl(`/system/logs/details/${encodeURIComponent(logId)}`), {
    method: 'GET', signal, cache: 'no-store',
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }
  });
  // Error bodies can contain raw exception text. Do not show or cache them.
  if (!response.ok) throw new LogsApiError('Log details unavailable', response.status);
  const payload: unknown = await response.json();
  if (!isRecord(payload) || payload.log_id !== logId ||
    !['available', 'not_recorded'].includes(String(payload.stacktrace_status)) ||
    (payload.stacktrace !== null && typeof payload.stacktrace !== 'string') ||
    !isRecord(payload.context)) throw new LogsApiError('Invalid log details response');
  return {
    logId,
    stacktrace: typeof payload.stacktrace === 'string' ? redactDetailText(payload.stacktrace) : null,
    stacktraceStatus: payload.stacktrace_status as LogDetailsResult['stacktraceStatus'],
    context: sanitizeDetail(payload.context) as Record<string, unknown>,
    truncated: payload.truncated === true,
    redacted: payload.redacted === true
  };
};


import { resolveRequestUrl } from './config.js';

export interface AuditFunnelStage {
  stage: string;
  total: number;
  errors: number;
  conversionRate: number | null;
  events: Array<{ eventName: string; total: number; errors: number }>;
}

export interface AuditFunnelResult {
  from: string | null;
  to: string | null;
  totalEvents: number;
  stages: AuditFunnelStage[];
}

export interface AuditStageRouteMetric {
  service: string;
  route: string;
  total: number;
}

export interface AuditSubscriptionFanout {
  available: boolean;
  strategyCount: number;
  uniqueSymbolCount: number;
  subscriptionLinks: number;
  avgStrategiesPerSymbol: number | null;
  maxSymbol: string | null;
  maxSymbolStrategies: number;
  detail: string | null;
}

export interface AuditFunnelExplainResult {
  from: string | null;
  to: string | null;
  strategyTotal: number;
  marketDataTotal: number;
  strategyVsMarketRatio: number | null;
  strategyUniqueRoutes: number;
  marketDataUniqueRoutes: number;
  strategyTopRoutes: AuditStageRouteMetric[];
  marketDataTopRoutes: AuditStageRouteMetric[];
  subscriptionFanout: AuditSubscriptionFanout | null;
  insight: string | null;
}

export interface AuditIssue {
  id: string;
  detectedAt: string;
  stage: string;
  severity: string;
  title: string;
  status: string;
  eventId: string | null;
  resolvedAt: string | null;
  details: Record<string, unknown>;
}

export interface AuditEventItem {
  eventId: string;
  eventName: string;
  eventTime: string;
  service: string;
  stage: string;
  level: string;
  correlationId: string | null;
  upstreamEventId: string | null;
  strategyId: string | null;
  symbols: string[];
  params: Record<string, unknown>;
}

export interface AuditAiReport {
  id: string;
  createdAt: string;
  from: string | null;
  to: string | null;
  strategyId: string | null;
  summary: string;
  suggestions: string[];
}

export interface AuditAiPromptTemplate {
  id: string;
  name: string;
  template: string;
  description?: string | null;
  outputSchemaHint?: string | null;
  enabled: boolean;
  updatedAt?: string | null;
}

export interface AuditAiTemplateResponse {
  templates: AuditAiPromptTemplate[];
  updatedAt?: string | null;
}

interface LlmPromptTemplatePayload {
  id: string;
  module: string;
  name: string;
  template: string;
  description?: string | null;
  outputSchemaHint?: string | null;
  enabled: boolean;
  updatedAt?: string | null;
}

export interface AuditAiLogEntry {
  id: string;
  timestamp: string;
  module: string;
  templateId?: string | null;
  status: string;
  durationMs?: number | null;
  requestPayload?: Record<string, unknown> | null;
  responsePayload?: Record<string, unknown> | null;
  error?: string | null;
  model?: string | null;
  requestId?: string | null;
}

export interface AuditAiLogsResponse {
  items: AuditAiLogEntry[];
  total: number;
  day?: string | null;
}

export interface AuditAiReportDeleteResponse {
  deleted: boolean;
}

export interface AuditCollectorStats {
  available: boolean;
  collectorUrl: string | null;
  requestCount: number;
  accepted: number;
  dropped: number;
  forwarded: number;
  forwardFailures: number;
  queueSize: number;
  restored: number;
  lastForwardAt: string | null;
  collectorEnabled: boolean | null;
  auditIngestUrl: string | null;
  recentForwardFailures: Array<{
    at: string | null;
    reason: string | null;
    method: string | null;
    operation: string | null;
    targetUrl: string | null;
    timeoutSeconds: number | null;
    statusCode: number | null;
    errorType: string | null;
    errorMessage: string | null;
    batchSize: number;
    sampleEvents: Array<{
      eventId: string | null;
      eventName: string;
      service: string;
      stage: string;
      route: string | null;
    }>;
  }>;
  detail: string | null;
}

export interface AuditToolDefinition {
  id: string;
  title: string;
  description: string;
  category: string;
  defaultParams: Record<string, unknown>;
}

export interface AuditToolRunResult {
  toolId: string;
  status: string;
  success: boolean;
  startedAt: string;
  finishedAt: string;
  summary: string;
  outputLines: string[];
  result: Record<string, unknown>;
}

export interface AuditMonitorAiAnalyzeRequest {
  promptId?: string;
  variables: Record<string, unknown>;
}

export interface AuditMonitorAiAnalyzeResult {
  ok: boolean;
  text: string | null;
  json: Record<string, unknown> | null;
  error: string | null;
  durationMs: number | null;
  model: string | null;
  logId: string | null;
}

export interface AuditSignalMonitorStatus {
  running: boolean;
  monitor_started_at: string | null;
  monitor_last_pushed_at: string | null;
  monitor_push_count: number;
  strategy_filter: string;
  summary: Record<string, unknown>;
  strategies: Array<Record<string, unknown>>;
}

export class AuditServiceError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'AuditServiceError';
  }
}

interface RequestOptions {
  errorMessage?: string;
}

const resolveAuditUrl = (path: string): string => {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return resolveRequestUrl(normalizedPath);
};

const toRecord = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
};

const sleep = async (ms: number): Promise<void> => {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
};

const sanitizeErrorDetail = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }
  const index = trimmed.toLowerCase().indexOf('traceback');
  if (index >= 0) {
    const prefix = trimmed.slice(0, index).trim();
    if (prefix) {
      return prefix.slice(0, 500);
    }
    const firstLine = trimmed
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0);
    return (firstLine ?? trimmed).slice(0, 500);
  }
  return trimmed.slice(0, 500);
};

const extractErrorDetail = (payload: Record<string, unknown>): string | null => {
  const direct = payload.detail;
  if (typeof direct === 'string' && direct.trim()) {
    return sanitizeErrorDetail(direct);
  }
  if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
    const detailRecord = direct as Record<string, unknown>;
    if (typeof detailRecord.message === 'string' && detailRecord.message.trim()) {
      return sanitizeErrorDetail(detailRecord.message);
    }
    if (typeof detailRecord.reason === 'string' && detailRecord.reason.trim()) {
      return sanitizeErrorDetail(detailRecord.reason);
    }
  }
  return null;
};

const requestJson = async <T>(
  path: string,
  token: string,
  init: RequestInit = {},
  options: RequestOptions = {}
): Promise<T> => {
  const url = resolveAuditUrl(path);
  const headers: HeadersInit = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
    ...(init.headers ?? {})
  };

  if (init.body && !(headers as Record<string, string>)['Content-Type']) {
    (headers as Record<string, string>)['Content-Type'] = 'application/json';
  }

  const method = (init.method ?? 'GET').toUpperCase();
  const retryableMethod = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
  const maxRetryAttempts = retryableMethod ? 2 : 0;
  let response: Response | null = null;
  for (let attempt = 0; attempt <= maxRetryAttempts; attempt += 1) {
    response = await fetch(url, { ...init, headers, credentials: 'include' });
    if (response.ok || ![502, 503, 504].includes(response.status) || attempt >= maxRetryAttempts) {
      break;
    }
    await sleep(200 * 2 ** attempt);
  }
  if (response == null) {
    throw new AuditServiceError(options.errorMessage ?? '审计服务请求失败');
  }

  if (!response.ok) {
    let detail = options.errorMessage ?? '审计服务请求失败';
    try {
      const payload = (await response.json()) as Record<string, unknown>;
      const extracted = extractErrorDetail(payload);
      if (typeof extracted === 'string' && extracted.trim()) {
        detail = extracted;
      }
    } catch (_error) {
      // ignore JSON parse failure
    }
    throw new AuditServiceError(detail, response.status);
  }

  if (response.status === 204) {
    return {} as T;
  }

  return (await response.json()) as T;
};

const asString = (value: unknown): string | null => {
  if (typeof value === 'string' && value.trim()) {
    return value;
  }
  return null;
};

const asNumber = (value: unknown, fallback = 0): number => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
};

const asStringArray = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0);
};

const mapFunnelStage = (payload: Record<string, unknown>): AuditFunnelStage => ({
  stage: asString(payload.stage) ?? 'unknown',
  total: asNumber(payload.total),
  errors: asNumber(payload.errors),
  conversionRate: (() => {
    if (payload.conversion_rate == null) {
      return null;
    }
    const converted = asNumber(payload.conversion_rate, Number.NaN);
    return Number.isFinite(converted) ? converted : null;
  })(),
  events: Array.isArray(payload.events)
    ? payload.events
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
        .map((item) => ({
          eventName: asString(item.event_name) ?? 'unknown_event',
          total: asNumber(item.total),
          errors: asNumber(item.errors)
        }))
    : []
});

const mapRouteMetric = (payload: Record<string, unknown>): AuditStageRouteMetric => ({
  service: asString(payload.service) ?? 'unknown',
  route: asString(payload.route) ?? '(unknown)',
  total: asNumber(payload.total)
});

const mapSubscriptionFanout = (payload: Record<string, unknown>): AuditSubscriptionFanout => ({
  available: Boolean(payload.available),
  strategyCount: asNumber(payload.strategy_count),
  uniqueSymbolCount: asNumber(payload.unique_symbol_count),
  subscriptionLinks: asNumber(payload.subscription_links),
  avgStrategiesPerSymbol:
    payload.avg_strategies_per_symbol == null ? null : asNumber(payload.avg_strategies_per_symbol, Number.NaN),
  maxSymbol: asString(payload.max_symbol),
  maxSymbolStrategies: asNumber(payload.max_symbol_strategies),
  detail: asString(payload.detail)
});

const mapIssue = (payload: Record<string, unknown>): AuditIssue => ({
  id: asString(payload.id) ?? '',
  detectedAt: asString(payload.detected_at) ?? '',
  stage: asString(payload.stage) ?? 'infra',
  severity: asString(payload.severity) ?? 'medium',
  title: asString(payload.title) ?? 'Unknown issue',
  status: asString(payload.status) ?? 'open',
  eventId: asString(payload.event_id),
  resolvedAt: asString(payload.resolved_at),
  details: toRecord(payload.details)
});

const mapAuditEvent = (payload: Record<string, unknown>): AuditEventItem => ({
  eventId: asString(payload.event_id) ?? '',
  eventName: asString(payload.event_name) ?? 'unknown_event',
  eventTime: asString(payload.event_time) ?? '',
  service: asString(payload.service) ?? 'unknown',
  stage: asString(payload.stage) ?? 'infra',
  level: asString(payload.level) ?? 'info',
  correlationId: asString(payload.correlation_id),
  upstreamEventId: asString(payload.upstream_event_id),
  strategyId: asString(payload.strategy_id),
  symbols: asStringArray(payload.symbols),
  params: toRecord(payload.params)
});

const mapAiReport = (payload: Record<string, unknown>): AuditAiReport => ({
  id: asString(payload.id) ?? '',
  createdAt: asString(payload.created_at) ?? '',
  from: asString(payload.from),
  to: asString(payload.to),
  strategyId: asString(payload.strategy_id),
  summary: asString(payload.summary) ?? '',
  suggestions: asStringArray(payload.suggestions)
});

const mapLlmPromptTemplatePayload = (payload: Record<string, unknown>): LlmPromptTemplatePayload => ({
  id: asString(payload.id) ?? '',
  module: (asString(payload.module) ?? '').toLowerCase(),
  name: asString(payload.name) ?? '',
  template: asString(payload.template) ?? '',
  description: asString(payload.description),
  outputSchemaHint: asString(payload.output_schema_hint) ?? asString(payload.outputSchemaHint),
  enabled: payload.enabled == null ? true : Boolean(payload.enabled),
  updatedAt: asString(payload.updated_at) ?? asString(payload.updatedAt)
});

const mapAiLogEntry = (payload: Record<string, unknown>): AuditAiLogEntry => ({
  id: asString(payload.id) ?? '',
  timestamp: asString(payload.timestamp) ?? '',
  module: asString(payload.module) ?? 'audit',
  templateId: asString(payload.template_id) ?? asString(payload.templateId),
  status: asString(payload.status) ?? 'unknown',
  durationMs: (() => {
    if (payload.duration_ms == null) {
      return null;
    }
    const converted = asNumber(payload.duration_ms, Number.NaN);
    return Number.isFinite(converted) ? converted : null;
  })(),
  requestPayload: toRecord(payload.request_payload),
  responsePayload: toRecord(payload.response_payload),
  error: asString(payload.error),
  model: asString(payload.model),
  requestId: asString(payload.request_id)
});

const mapCollectorStats = (payload: Record<string, unknown>): AuditCollectorStats => ({
  available: Boolean(payload.available),
  collectorUrl: asString(payload.collector_url),
  requestCount: asNumber(payload.request_count),
  accepted: asNumber(payload.accepted),
  dropped: asNumber(payload.dropped),
  forwarded: asNumber(payload.forwarded),
  forwardFailures: asNumber(payload.forward_failures),
  queueSize: asNumber(payload.queue_size),
  restored: asNumber(payload.restored),
  lastForwardAt: asString(payload.last_forward_at),
  collectorEnabled: payload.collector_enabled == null ? null : Boolean(payload.collector_enabled),
  auditIngestUrl: asString(payload.audit_ingest_url),
  recentForwardFailures: Array.isArray(payload.recent_forward_failures)
    ? payload.recent_forward_failures
        .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry))
        .map((entry) => ({
          at: asString(entry.at),
          reason: asString(entry.reason),
          method: asString(entry.method),
          operation: asString(entry.operation),
          targetUrl: asString(entry.target_url),
          timeoutSeconds: entry.timeout_seconds == null ? null : asNumber(entry.timeout_seconds),
          statusCode: entry.status_code == null ? null : asNumber(entry.status_code),
          errorType: asString(entry.error_type),
          errorMessage: asString(entry.error_message),
          batchSize: asNumber(entry.batch_size),
          sampleEvents: Array.isArray(entry.sample_events)
            ? entry.sample_events
                .filter(
                  (sample): sample is Record<string, unknown> =>
                    Boolean(sample) && typeof sample === 'object' && !Array.isArray(sample)
                )
                .map((sample) => ({
                  eventId: asString(sample.event_id),
                  eventName: asString(sample.event_name) ?? 'watchdog.event',
                  service: asString(sample.service) ?? 'unknown',
                  stage: asString(sample.stage) ?? 'infra',
                  route: asString(sample.route)
                }))
            : []
        }))
    : [],
  detail: asString(payload.detail)
});

const mapToolDefinition = (payload: Record<string, unknown>): AuditToolDefinition => ({
  id: asString(payload.id) ?? '',
  title: asString(payload.title) ?? 'Unknown Tool',
  description: asString(payload.description) ?? '',
  category: asString(payload.category) ?? 'diagnostics',
  defaultParams: toRecord(payload.default_params)
});

const mapToolRunResult = (payload: Record<string, unknown>): AuditToolRunResult => ({
  toolId: asString(payload.tool_id) ?? '',
  status: asString(payload.status) ?? 'failed',
  success: Boolean(payload.success),
  startedAt: asString(payload.started_at) ?? '',
  finishedAt: asString(payload.finished_at) ?? '',
  summary: asString(payload.summary) ?? '',
  outputLines: Array.isArray(payload.output_lines)
    ? payload.output_lines.filter((line): line is string => typeof line === 'string')
    : [],
  result: toRecord(payload.result)
});

interface FunnelQuery {
  from?: string;
  to?: string;
  strategyId?: string;
}

const buildQuery = (query?: FunnelQuery): string => {
  if (!query) {
    return '';
  }
  const params = new URLSearchParams();
  if (query.from) {
    params.set('from', query.from);
  }
  if (query.to) {
    params.set('to', query.to);
  }
  if (query.strategyId) {
    params.set('strategy_id', query.strategyId);
  }
  const encoded = params.toString();
  return encoded ? `?${encoded}` : '';
};

export const fetchAuditFunnel = async (token: string, query?: FunnelQuery): Promise<AuditFunnelResult> => {
  const payload = await requestJson<Record<string, unknown>>(
    `/audit/funnel${buildQuery(query)}`,
    token,
    {},
    { errorMessage: '获取审计漏斗失败' }
  );

  const stagesPayload = Array.isArray(payload.stages) ? payload.stages : [];
  const stages = stagesPayload
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    .map(mapFunnelStage);

  return {
    from: asString(payload.from),
    to: asString(payload.to),
    totalEvents: asNumber(payload.total_events),
    stages
  };
};

export const fetchAuditFunnelExplain = async (token: string, query?: FunnelQuery): Promise<AuditFunnelExplainResult> => {
  const payload = await requestJson<Record<string, unknown>>(
    `/audit/funnel/explain${buildQuery(query)}`,
    token,
    {},
    { errorMessage: '获取审计漏斗解释失败' }
  );
  const strategyTopRoutes = Array.isArray(payload.strategy_top_routes)
    ? payload.strategy_top_routes
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
        .map(mapRouteMetric)
    : [];
  const marketDataTopRoutes = Array.isArray(payload.market_data_top_routes)
    ? payload.market_data_top_routes
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
        .map(mapRouteMetric)
    : [];
  const subscriptionFanout =
    payload.subscription_fanout && typeof payload.subscription_fanout === 'object' && !Array.isArray(payload.subscription_fanout)
      ? mapSubscriptionFanout(payload.subscription_fanout as Record<string, unknown>)
      : null;

  return {
    from: asString(payload.from),
    to: asString(payload.to),
    strategyTotal: asNumber(payload.strategy_total),
    marketDataTotal: asNumber(payload.market_data_total),
    strategyVsMarketRatio:
      payload.strategy_vs_market_ratio == null ? null : asNumber(payload.strategy_vs_market_ratio, Number.NaN),
    strategyUniqueRoutes: asNumber(payload.strategy_unique_routes),
    marketDataUniqueRoutes: asNumber(payload.market_data_unique_routes),
    strategyTopRoutes,
    marketDataTopRoutes,
    subscriptionFanout,
    insight: asString(payload.insight)
  };
};

export interface AuditIssueQuery {
  status?: string;
  severity?: string;
  stage?: string;
}

export interface AuditEventQuery {
  from?: string;
  to?: string;
  strategyId?: string;
  correlationId?: string;
  stage?: string;
  eventName?: string;
  eventId?: string;
  upstreamEventId?: string;
  limit?: number;
}

export const fetchAuditIssues = async (token: string, query?: AuditIssueQuery): Promise<AuditIssue[]> => {
  const params = new URLSearchParams();
  if (query?.status) {
    params.set('status', query.status);
  }
  if (query?.severity) {
    params.set('severity', query.severity);
  }
  if (query?.stage) {
    params.set('stage', query.stage);
  }
  const queryString = params.toString();
  const path = queryString ? `/audit/issues?${queryString}` : '/audit/issues';

  const payload = await requestJson<Record<string, unknown>>(path, token, {}, { errorMessage: '获取审计问题列表失败' });
  const itemsPayload = Array.isArray(payload.items) ? payload.items : [];
  return itemsPayload
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    .map(mapIssue)
    .filter((item) => item.id.length > 0);
};

export const resolveAuditIssue = async (token: string, issueId: string): Promise<AuditIssue> => {
  const payload = await requestJson<Record<string, unknown>>(
    `/audit/issues/${encodeURIComponent(issueId)}/resolve`,
    token,
    { method: 'POST' },
    { errorMessage: '处理审计问题失败' }
  );
  const issuePayload = toRecord(payload.issue);
  return mapIssue(issuePayload);
};

export const resolveAllAuditIssues = async (token: string): Promise<AuditIssue[]> => {
  const payload = await requestJson<Record<string, unknown>>(
    '/audit/issues/resolve-all',
    token,
    { method: 'POST' },
    { errorMessage: '批量处理审计问题失败' }
  );
  const itemsPayload = Array.isArray(payload.items) ? payload.items : [];
  return itemsPayload
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    .map(mapIssue)
    .filter((item) => item.id.length > 0);
};

export const fetchAuditEvents = async (token: string, query: AuditEventQuery = {}): Promise<AuditEventItem[]> => {
  const params = new URLSearchParams();
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  if (query.strategyId) params.set('strategy_id', query.strategyId);
  if (query.correlationId) params.set('correlation_id', query.correlationId);
  if (query.stage) params.set('stage', query.stage);
  if (query.eventName) params.set('event_name', query.eventName);
  if (query.eventId) params.set('event_id', query.eventId);
  if (query.upstreamEventId) params.set('upstream_event_id', query.upstreamEventId);
  if (typeof query.limit === 'number' && Number.isFinite(query.limit) && query.limit > 0) {
    params.set('limit', String(Math.floor(query.limit)));
  }
  const path = `/audit/events${params.toString() ? `?${params.toString()}` : ''}`;
  const payload = await requestJson<Record<string, unknown>>(path, token, {}, { errorMessage: '获取审计事件链路失败' });
  const itemsPayload = Array.isArray(payload.items) ? payload.items : [];
  return itemsPayload
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    .map(mapAuditEvent)
    .filter((item) => item.eventId.length > 0);
};

export interface AuditAnalyzeRequest {
  from?: string;
  to?: string;
  strategyId?: string;
  promptId?: string;
}

export const analyzeAudit = async (token: string, request: AuditAnalyzeRequest = {}): Promise<AuditAiReport> => {
  const payload = await requestJson<Record<string, unknown>>(
    '/audit/ai/analyze',
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        from: request.from,
        to: request.to,
        strategy_id: request.strategyId,
        prompt_id: request.promptId
      })
    },
    { errorMessage: '触发审计 AI 分析失败' }
  );
  return mapAiReport(payload);
};

export const fetchAuditReports = async (token: string): Promise<AuditAiReport[]> => {
  const payload = await requestJson<Record<string, unknown>>(
    '/audit/ai/reports',
    token,
    {},
    { errorMessage: '获取审计 AI 报告失败' }
  );
  const itemsPayload = Array.isArray(payload.items) ? payload.items : [];
  return itemsPayload
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    .map(mapAiReport)
    .filter((item) => item.id.length > 0);
};

export const deleteAuditReport = async (token: string, reportId: string): Promise<AuditAiReportDeleteResponse> => {
  const payload = await requestJson<Record<string, unknown>>(
    `/audit/ai/reports/${encodeURIComponent(reportId)}`,
    token,
    { method: 'DELETE' },
    { errorMessage: '删除审计 AI 报告失败' }
  );
  return {
    deleted: Boolean(payload.deleted)
  };
};

export const fetchAuditAiTemplates = async (token: string): Promise<AuditAiTemplateResponse> => {
  const payload = await requestJson<Record<string, unknown>>(
    '/llm/templates',
    token,
    {},
    { errorMessage: '获取审计 AI 模板失败' }
  );
  const itemsPayload = Array.isArray(payload.templates) ? payload.templates : [];
  const allTemplates = itemsPayload
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    .map(mapLlmPromptTemplatePayload)
    .filter((item) => item.id.length > 0 && item.module.length > 0);
  const auditTemplates = allTemplates.filter((item) => item.module === 'audit').map((item) => ({
    id: item.id,
    name: item.name,
    template: item.template,
    description: item.description,
    outputSchemaHint: item.outputSchemaHint,
    enabled: item.enabled,
    updatedAt: item.updatedAt
  }));
  return {
    templates: auditTemplates,
    updatedAt: asString(payload.updated_at) ?? asString(payload.updatedAt)
  };
};

export const saveAuditAiTemplates = async (
  token: string,
  templates: AuditAiPromptTemplate[]
): Promise<AuditAiTemplateResponse> => {
  const existingPayload = await requestJson<Record<string, unknown>>(
    '/llm/templates',
    token,
    {},
    { errorMessage: '获取审计 AI 模板失败' }
  );
  const existingItems = Array.isArray(existingPayload.templates) ? existingPayload.templates : [];
  const existingTemplates = existingItems
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    .map(mapLlmPromptTemplatePayload)
    .filter((item) => item.id.length > 0 && item.module.length > 0);
  const preserved = existingTemplates.filter((item) => item.module !== 'audit');
  const auditTemplates: LlmPromptTemplatePayload[] = templates.map((item) => ({
    id: item.id,
    module: 'audit',
    name: item.name,
    template: item.template,
    description: item.description ?? null,
    outputSchemaHint: item.outputSchemaHint ?? null,
    enabled: item.enabled,
    updatedAt: item.updatedAt ?? null
  }));
  const payload = await requestJson<Record<string, unknown>>(
    '/llm/templates',
    token,
    {
      method: 'PUT',
      body: JSON.stringify({
        templates: [...preserved, ...auditTemplates].map((item) => ({
          id: item.id,
          module: item.module,
          name: item.name,
          template: item.template,
          description: item.description ?? null,
          output_schema_hint: item.outputSchemaHint ?? null,
          enabled: item.enabled,
          updated_at: item.updatedAt ?? null
        }))
      })
    },
    { errorMessage: '保存审计 AI 模板失败' }
  );
  const itemsPayload = Array.isArray(payload.templates) ? payload.templates : [];
  const savedTemplates = itemsPayload
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    .map(mapLlmPromptTemplatePayload)
    .filter((item) => item.id.length > 0 && item.module.length > 0);
  const auditSaved = savedTemplates.filter((item) => item.module === 'audit').map((item) => ({
    id: item.id,
    name: item.name,
    template: item.template,
    description: item.description,
    outputSchemaHint: item.outputSchemaHint,
    enabled: item.enabled,
    updatedAt: item.updatedAt
  }));
  return {
    templates: auditSaved,
    updatedAt: asString(payload.updated_at) ?? asString(payload.updatedAt)
  };
};

export const fetchAuditAiLogs = async (
  token: string,
  params: { limit?: number; day?: string | null; templateId?: string | null } = {}
): Promise<AuditAiLogsResponse> => {
  const query = new URLSearchParams();
  if (params.limit) {
    query.set('limit', String(params.limit));
  }
  if (params.day) {
    query.set('day', params.day);
  }
  if (params.templateId) {
    query.set('template_id', params.templateId);
  }
  query.set('module', 'audit');
  const suffix = query.toString() ? `?${query.toString()}` : '';
  const payload = await requestJson<Record<string, unknown>>(
    `/llm/logs${suffix}`,
    token,
    {},
    { errorMessage: '获取审计 AI 日志失败' }
  );
  const itemsPayload = Array.isArray(payload.items) ? payload.items : [];
  return {
    items: itemsPayload
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
      .map(mapAiLogEntry)
      .filter((item) => item.id.length > 0),
    total: asNumber(payload.total),
    day: asString(payload.day)
  };
};

export const fetchAuditCollectorStats = async (token: string): Promise<AuditCollectorStats> => {
  const payload = await requestJson<Record<string, unknown>>(
    '/audit/collector/stats',
    token,
    {},
    { errorMessage: '获取 watchdog collector 统计失败' }
  );
  return mapCollectorStats(payload);
};

export const fetchAuditToolboxTools = async (token: string): Promise<AuditToolDefinition[]> => {
  const payload = await requestJson<Record<string, unknown>>(
    '/audit/toolbox/tools',
    token,
    {},
    { errorMessage: '获取审计工具箱列表失败' }
  );
  const items = Array.isArray(payload.items) ? payload.items : [];
  return items
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    .map(mapToolDefinition)
    .filter((item) => item.id.length > 0);
};

export const runAuditToolboxTool = async (
  token: string,
  toolId: string,
  params: Record<string, unknown> = {}
): Promise<AuditToolRunResult> => {
  const payload = await requestJson<Record<string, unknown>>(
    '/audit/toolbox/run',
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        tool_id: toolId,
        params
      })
    },
    { errorMessage: '执行审计工具失败' }
  );
  return mapToolRunResult(payload);
};

const mapSignalMonitorStatus = (payload: Record<string, unknown>): AuditSignalMonitorStatus => {
  const data = toRecord(payload.data);
  const strategiesRaw = data.strategies;
  const strategies = Array.isArray(strategiesRaw)
    ? strategiesRaw.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    : [];
  return {
    running: Boolean(data.running),
    monitor_started_at: asString(data.monitor_started_at),
    monitor_last_pushed_at: asString(data.monitor_last_pushed_at),
    monitor_push_count: asNumber(data.monitor_push_count, 0),
    strategy_filter: asString(data.strategy_filter) ?? 'active',
    summary: toRecord(data.summary),
    strategies
  };
};

export const fetchAuditSignalMonitorStatus = async (token: string): Promise<AuditSignalMonitorStatus> => {
  const payload = await requestJson<Record<string, unknown>>(
    '/audit/signal-monitor/status',
    token,
    {},
    { errorMessage: '获取策略监控状态失败' }
  );
  return mapSignalMonitorStatus(payload);
};

export const startAuditSignalMonitor = async (
  token: string,
  strategyFilter: 'active' | 'enabled'
): Promise<AuditSignalMonitorStatus> => {
  const payload = await requestJson<Record<string, unknown>>(
    '/audit/signal-monitor/start',
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        strategy_filter: strategyFilter
      })
    },
    { errorMessage: '启动策略监控失败' }
  );
  return mapSignalMonitorStatus(payload);
};

export const stopAuditSignalMonitor = async (token: string): Promise<AuditSignalMonitorStatus> => {
  const payload = await requestJson<Record<string, unknown>>(
    '/audit/signal-monitor/stop',
    token,
    {
      method: 'POST'
    },
    { errorMessage: '停止策略监控失败' }
  );
  return mapSignalMonitorStatus(payload);
};

export const runAuditMonitorAiAnalyze = async (
  token: string,
  request: AuditMonitorAiAnalyzeRequest
): Promise<AuditMonitorAiAnalyzeResult> => {
  const payload = await requestJson<Record<string, unknown>>(
    '/llm/run',
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        module: 'audit',
        template_id: request.promptId || 'audit-signal-monitor-default',
        variables: request.variables
      })
    },
    { errorMessage: '调用 AI 分析监控信息失败' }
  );
  return {
    ok: Boolean(payload.ok),
    text: asString(payload.text),
    json: (() => {
      const candidate = payload.json;
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        return candidate as Record<string, unknown>;
      }
      return null;
    })(),
    error: asString(payload.error),
    durationMs: payload.duration_ms == null ? null : asNumber(payload.duration_ms, Number.NaN),
    model: asString(payload.model),
    logId: asString(payload.log_id)
  };
};

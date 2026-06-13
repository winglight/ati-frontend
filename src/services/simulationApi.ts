import {
  buildGetRequestCoalesceKey,
  coalesceGetJsonRequest,
  isCoalescableGetRequest,
  resolveRequestUrl
} from './config.js';

export interface SimulationEstimateRequest {
  correlation_id: string;
  decision_trace_id?: string | null;
  run_mode?: 'sync' | 'async';
  timeout_ms?: number | null;
  budget?: Record<string, unknown>;
  model_versions?: Record<string, string>;
  trade_candidate?: Record<string, unknown>;
  payoff_spec?: Record<string, unknown>;
}

export interface SimulationEstimateResponse {
  status: string;
  sim_run_id: string;
  cache_hit?: boolean;
  summary?: Record<string, unknown>;
  recommendations?: Record<string, unknown>;
  diagnostics?: Record<string, unknown>;
  exec_plan_id?: string | null;
}

export interface SimulationRunStatus {
  sim_run_id: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface SimulationRunQuery {
  limit?: number;
  sim_run_id?: string;
  decision_trace_id?: string;
  status?: string;
  symbol?: string;
  strategy_id?: string;
  created_from?: string;
  created_to?: string;
}

export interface SimulationRunResult {
  sim_run_id: string;
  status: string;
  result?: SimulationEstimateResponse | null;
}

export interface SimulationRunDetail {
  sim_run_id: string;
  status: string;
  created_at: string;
  updated_at: string;
  decision_trace_id?: string | null;
  exec_plan_id?: string | null;
  trade_candidate?: Record<string, unknown>;
  result?: SimulationEstimateResponse | null;
}

export interface SimulationTemplate {
  template_id: string;
  name: string;
  enabled: boolean;
  config: Record<string, unknown>;
}

export interface SimulationCounterfactualRow {
  id: string;
  decision_trace_id: string;
  symbol: string;
  delta_expected_pnl?: number | null;
  delta_expected_slippage?: number | null;
  delta_fill_prob?: number | null;
  market_fallback?: boolean;
  created_at?: string;
}

export interface SimulationDryRunMetrics {
  delta_expected_pnl?: number | null;
  delta_expected_slippage?: number | null;
  fill_prob_gap?: number | null;
  risk_reduction_score?: number | null;
  would_use_market_fallback?: number;
  would_reduce?: number;
  would_block?: number;
  would_accelerate_exit?: number;
}

export interface SimulationDryRunRow {
  time?: string;
  symbol: string;
  decision_trace_id: string;
  sim_run_id: string;
  exec_plan_id: string;
  mode: string;
  order_status: string;
  expected_value?: number | null;
  p_loss?: number | null;
}

export interface SimulationAuditRow {
  sim_run_id: string;
  decision_trace_id: string;
  exec_plan_id: string;
  mode: string;
  status: string;
  audit_status: string;
  created_at?: string;
}

export interface StrategyRuntimeSimulationRun {
  id: string;
  scope: 'strategy_runtime';
  assetScope?: string;
  simRunId?: string | null;
  execPlanId?: string | null;
  decisionTraceId?: string | null;
  workflowId?: string | null;
  specHash?: string | null;
  strategy?: string | null;
  strategyName?: string | null;
  symbol?: string | null;
  side?: string | null;
  quantity?: number | string | null;
  orderType?: string | null;
  orderStatus?: string | null;
  status?: string | null;
  action?: string | null;
  reason?: string | null;
  enforcementMode?: string | null;
  createdAt?: string | null;
  evaluatedAt?: string | null;
  summary?: Record<string, unknown>;
  recommendations?: Record<string, unknown>;
  breaches?: Array<Record<string, unknown>>;
  logs?: Array<Record<string, unknown>>;
  trace?: Record<string, unknown>;
}

export interface StrategyRuntimeSimulationRunsResponse {
  scope: 'strategy_runtime';
  items: StrategyRuntimeSimulationRun[];
  total: number;
  ordersScanned: number;
  source: string;
}

export interface CounterfactualJobCreateRequest {
  from?: string;
  to?: string;
  strategy_id?: string;
  symbol?: string;
  limit?: number;
  scenario?: string;
}

export interface CounterfactualJobSummary {
  job_id: string;
  status: string;
  scenario: string;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
  requested_by?: string | null;
  rows_count?: number;
  error?: string | null;
}

export interface CounterfactualJobResult {
  job: CounterfactualJobSummary;
  summary: Record<string, unknown>;
  items: SimulationCounterfactualRow[];
}

export class SimulationApiError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'SimulationApiError';
  }
}

const toRecord = (value: unknown): Record<string, unknown> | null => {
  if (!value || typeof value !== 'object') {
    return null;
  }
  return value as Record<string, unknown>;
};

const parseErrorDetail = (payload: unknown): string | null => {
  const record = toRecord(payload);
  if (!record) {
    return null;
  }
  const detail = record.detail;
  if (typeof detail === 'string' && detail.trim()) {
    const stacktrace = record.stacktrace ?? record.traceback;
    if (typeof stacktrace === 'string' && stacktrace.trim()) {
      return `${detail.trim()}\n${stacktrace.trim()}`;
    }
    return detail.trim();
  }
  const detailRecord = toRecord(detail);
  if (detailRecord) {
    const message = detailRecord.message ?? detailRecord.detail ?? detailRecord.error;
    if (typeof message === 'string' && message.trim()) {
      const stacktrace = detailRecord.stacktrace ?? detailRecord.traceback ?? record.stacktrace ?? record.traceback;
      if (typeof stacktrace === 'string' && stacktrace.trim()) {
        return `${message.trim()}\n${stacktrace.trim()}`;
      }
      return message.trim();
    }
  }
  const message = record.message ?? record.error;
  if (typeof message === 'string' && message.trim()) {
    return message.trim();
  }
  return null;
};

const requestJson = async <T>(
  path: string,
  token: string,
  init: RequestInit = {},
  options: { errorMessage?: string } = {}
): Promise<T> => {
  const url = resolveRequestUrl(path);
  const headers: HeadersInit = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
    ...(init.headers ?? {})
  };
  if (init.body && !(headers as Record<string, string>)['Content-Type']) {
    (headers as Record<string, string>)['Content-Type'] = 'application/json';
  }

  const execute = async (): Promise<T> => {
    const response = await fetch(url, { ...init, headers });
    if (response.status === 401) {
      throw new SimulationApiError('认证状态已失效，请重新登录', response.status);
    }
    if (!response.ok) {
      let detail = options.errorMessage ?? '请求概率仿真服务失败';
      try {
        const payload = await response.json();
        const parsed = parseErrorDetail(payload);
        if (parsed) {
          detail = parsed;
        }
      } catch (_error) {
        void _error;
      }
      throw new SimulationApiError(detail, response.status);
    }
    const text = await response.text();
    if (!text) {
      return JSON.parse('{}') as T;
    }
    try {
      return JSON.parse(text) as T;
    } catch (_error) {
      throw new SimulationApiError('解析概率仿真服务响应失败', response.status);
    }
  };

  if (isCoalescableGetRequest(init)) {
    return coalesceGetJsonRequest<T>(buildGetRequestCoalesceKey(url, token), execute);
  }
  return execute();
};

export const estimateSimulation = async (
  token: string,
  input: SimulationEstimateRequest
): Promise<SimulationEstimateResponse> => {
  return requestJson<SimulationEstimateResponse>('/sim/estimate', token, {
    method: 'POST',
    body: JSON.stringify(input)
  });
};

export const fetchSimulationRun = async (
  token: string,
  simRunId: string
): Promise<SimulationRunStatus> => {
  return requestJson<SimulationRunStatus>(`/sim/runs/${encodeURIComponent(simRunId)}`, token, {
    method: 'GET'
  });
};

export const listSimulationRuns = async (
  token: string,
  query: number | SimulationRunQuery = 20
): Promise<SimulationRunStatus[]> => {
  const params = new URLSearchParams();
  if (typeof query === 'number') {
    params.set('limit', String(query));
  } else {
    params.set('limit', String(query.limit ?? 20));
    if (query.sim_run_id) params.set('sim_run_id', query.sim_run_id);
    if (query.decision_trace_id) params.set('decision_trace_id', query.decision_trace_id);
    if (query.status) params.set('status', query.status);
    if (query.symbol) params.set('symbol', query.symbol);
    if (query.strategy_id) params.set('strategy_id', query.strategy_id);
    if (query.created_from) params.set('created_from', query.created_from);
    if (query.created_to) params.set('created_to', query.created_to);
  }
  const payload = await requestJson<SimulationRunStatus[]>(
    `/sim/runs?${params.toString()}`,
    token,
    { method: 'GET' }
  );
  return Array.isArray(payload) ? payload : [];
};

export const listSimulationRunDetails = async (
  token: string,
  query: number | SimulationRunQuery = 20
): Promise<SimulationRunDetail[]> => {
  const params = new URLSearchParams();
  if (typeof query === 'number') {
    params.set('limit', String(query));
  } else {
    params.set('limit', String(query.limit ?? 20));
    if (query.sim_run_id) params.set('sim_run_id', query.sim_run_id);
    if (query.decision_trace_id) params.set('decision_trace_id', query.decision_trace_id);
    if (query.status) params.set('status', query.status);
    if (query.symbol) params.set('symbol', query.symbol);
    if (query.strategy_id) params.set('strategy_id', query.strategy_id);
    if (query.created_from) params.set('created_from', query.created_from);
    if (query.created_to) params.set('created_to', query.created_to);
  }
  const payload = await requestJson<SimulationRunDetail[]>(
    `/sim/runs/detailed?${params.toString()}`,
    token,
    { method: 'GET' }
  );
  return Array.isArray(payload) ? payload : [];
};

export const listStrategyRuntimeSimulationRuns = async (
  token: string,
  query: { limit?: number; symbol?: string; strategy?: string; status?: string } = {}
): Promise<StrategyRuntimeSimulationRunsResponse> => {
  const params = new URLSearchParams();
  params.set('limit', String(query.limit ?? 50));
  if (query.symbol) params.set('symbol', query.symbol);
  if (query.strategy) params.set('strategy', query.strategy);
  if (query.status) params.set('status', query.status);
  const payload = await requestJson<StrategyRuntimeSimulationRunsResponse>(
    `/sim/strategy-runtime/runs?${params.toString()}`,
    token,
    { method: 'GET' }
  );
  return {
    scope: 'strategy_runtime',
    items: Array.isArray(payload.items) ? payload.items : [],
    total: Number.isFinite(payload.total) ? payload.total : 0,
    ordersScanned: Number.isFinite(payload.ordersScanned) ? payload.ordersScanned : 0,
    source: payload.source || 'orders.pricing_trace_json'
  };
};

export const fetchSimulationRunResult = async (
  token: string,
  simRunId: string
): Promise<SimulationRunResult> => {
  return requestJson<SimulationRunResult>(
    `/sim/runs/${encodeURIComponent(simRunId)}/result`,
    token,
    { method: 'GET' }
  );
};

export const fetchSimulationCounterfactual = async (
  token: string,
  limit = 20
): Promise<SimulationCounterfactualRow[]> => {
  const payload = await requestJson<{ items?: SimulationCounterfactualRow[] }>(
    `/sim/analytics/counterfactual?limit=${encodeURIComponent(String(limit))}`,
    token,
    { method: 'GET' }
  );
  return Array.isArray(payload.items) ? payload.items : [];
};

export const fetchSimulationDryRunAnalytics = async (
  token: string,
  limit = 20
): Promise<{ metrics: SimulationDryRunMetrics; items: SimulationDryRunRow[] }> => {
  const payload = await requestJson<{ metrics?: SimulationDryRunMetrics; items?: SimulationDryRunRow[] }>(
    `/sim/analytics/dry-run?limit=${encodeURIComponent(String(limit))}`,
    token,
    { method: 'GET' }
  );
  return {
    metrics: payload.metrics ?? {},
    items: Array.isArray(payload.items) ? payload.items : []
  };
};

export const fetchSimulationAuditAnalytics = async (
  token: string,
  limit = 20
): Promise<{ summary: Record<string, number>; items: SimulationAuditRow[] }> => {
  const payload = await requestJson<{ summary?: Record<string, number>; items?: SimulationAuditRow[] }>(
    `/sim/analytics/audit?limit=${encodeURIComponent(String(limit))}`,
    token,
    { method: 'GET' }
  );
  return {
    summary: payload.summary ?? {},
    items: Array.isArray(payload.items) ? payload.items : []
  };
};

export const createCounterfactualJob = async (
  token: string,
  input: CounterfactualJobCreateRequest
): Promise<CounterfactualJobSummary> => {
  return requestJson<CounterfactualJobSummary>('/audit/counterfactual/jobs', token, {
    method: 'POST',
    body: JSON.stringify(input)
  });
};

export const fetchCounterfactualJob = async (
  token: string,
  jobId: string
): Promise<CounterfactualJobSummary> => {
  return requestJson<CounterfactualJobSummary>(`/audit/counterfactual/jobs/${encodeURIComponent(jobId)}`, token, {
    method: 'GET'
  });
};

export const fetchCounterfactualJobResult = async (
  token: string,
  jobId: string
): Promise<CounterfactualJobResult> => {
  const payload = await requestJson<CounterfactualJobResult>(
    `/audit/counterfactual/jobs/${encodeURIComponent(jobId)}/result`,
    token,
    { method: 'GET' }
  );
  return {
    job: payload.job,
    summary: payload.summary ?? {},
    items: Array.isArray(payload.items) ? payload.items : []
  };
};

export const listSimulationTemplates = async (
  token: string
): Promise<SimulationTemplate[]> => {
  const payload = await requestJson<SimulationTemplate[]>('/sim/templates', token, {
    method: 'GET'
  });
  return Array.isArray(payload) ? payload : [];
};

export const saveSimulationTemplate = async (
  token: string,
  input: SimulationTemplate
): Promise<SimulationTemplate> => {
  return requestJson<SimulationTemplate>('/sim/templates', token, {
    method: 'POST',
    body: JSON.stringify(input)
  });
};

export const deleteSimulationTemplate = async (
  token: string,
  templateId: string
): Promise<void> => {
  await requestJson<Record<string, never>>(`/sim/templates/${encodeURIComponent(templateId)}`, token, {
    method: 'DELETE'
  });
};

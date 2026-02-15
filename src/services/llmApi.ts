import { resolveRequestUrl } from './config.js';

export interface LlmProviderConfig {
  url: string;
  token: string;
  model: string;
  timeout_seconds: number;
  is_new_session: boolean;
}

export interface LlmPromptTemplate {
  id: string;
  module: string;
  name: string;
  template: string;
  description?: string | null;
  output_schema_hint?: string | null;
  enabled: boolean;
  updated_at?: string | null;
}

export interface LlmLogEntry {
  id: string;
  timestamp: string;
  module: string;
  template_id?: string | null;
  status: string;
  duration_ms?: number | null;
  request_payload?: Record<string, unknown> | null;
  response_payload?: Record<string, unknown> | null;
  error?: string | null;
  model?: string | null;
  request_id?: string | null;
}

export interface LlmConfigResponse {
  config: LlmProviderConfig;
  updated_at?: string | null;
}

export interface LlmTemplateResponse {
  templates: LlmPromptTemplate[];
  updated_at?: string | null;
}

export interface LlmLogsResponse {
  items: LlmLogEntry[];
  total: number;
  day?: string | null;
}

export interface TradeLogAiGenerateResponse {
  payload: Record<string, unknown>;
  llm: {
    ok: boolean;
    error?: string | null;
    log_id?: string | null;
    model?: string | null;
    duration_ms?: number | null;
  };
}

export class LlmApiError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'LlmApiError';
  }
}

const requestJson = async <T>(
  path: string,
  token: string,
  init: RequestInit = {}
): Promise<T> => {
  const response = await fetch(resolveRequestUrl(path), {
    ...init,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {})
    }
  });

  if (response.status === 401) {
    throw new LlmApiError('认证已过期，请重新登录', response.status);
  }

  if (!response.ok) {
    const text = await response.text();
    throw new LlmApiError(text || '请求失败', response.status);
  }

  return (await response.json()) as T;
};

const buildQuery = (params: Record<string, string | number | null | undefined>): string => {
  const entries = Object.entries(params)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  return entries.length ? `?${entries.join('&')}` : '';
};

export const fetchLlmConfig = async (token: string): Promise<LlmConfigResponse> =>
  requestJson<LlmConfigResponse>('/strategies/llm/config', token);

export const saveLlmConfig = async (
  token: string,
  config: LlmProviderConfig
): Promise<LlmConfigResponse> =>
  requestJson<LlmConfigResponse>('/strategies/llm/config', token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config })
  });

export const fetchLlmTemplates = async (token: string): Promise<LlmTemplateResponse> =>
  requestJson<LlmTemplateResponse>('/strategies/llm/templates', token);

export const saveLlmTemplates = async (
  token: string,
  templates: LlmPromptTemplate[]
): Promise<LlmTemplateResponse> =>
  requestJson<LlmTemplateResponse>('/strategies/llm/templates', token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ templates })
  });

export const fetchLlmLogs = async (
  token: string,
  params: { limit?: number; day?: string | null; module?: string | null; template_id?: string | null } = {}
): Promise<LlmLogsResponse> => {
  const query = buildQuery({
    limit: params.limit ?? 20,
    day: params.day ?? undefined,
    module: params.module ?? undefined,
    template_id: params.template_id ?? undefined
  });
  return requestJson<LlmLogsResponse>(`/strategies/llm/logs${query}`, token);
};

export const generateTradeLogByAi = async (
  token: string,
  payload: {
    period_type: 'daily' | 'weekly' | 'monthly' | 'yearly';
    date: string;
    current_log?: Record<string, unknown> | null;
  }
): Promise<TradeLogAiGenerateResponse> =>
  requestJson<TradeLogAiGenerateResponse>('/trade_logs/ai/generate', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

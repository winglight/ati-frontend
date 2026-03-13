import { resolveRequestUrl } from './config.js';

export interface NewsLlmSymbolConfig {
  symbol: string;
  intervalSeconds: number;
  enabled: boolean;
}

export interface NewsLlmPromptTemplate {
  id: string;
  name: string;
  template: string;
  updatedAt?: string | null;
}

export interface NewsLlmConfig {
  symbols: NewsLlmSymbolConfig[];
  llm: {
    url: string;
    token: string;
    model: string;
    timeoutSeconds: number;
  };
  prompts: NewsLlmPromptTemplate[];
  activePromptId: string | null;
  marketData: Record<string, unknown> | null;
  positionData: Record<string, unknown> | null;
}

export interface NewsLlmConfigResponse {
  config: NewsLlmConfig;
  updatedAt?: string | null;
}

export interface NewsLlmTestResult {
  ok: boolean;
  message: string;
  responseSnippet?: string | null;
}

export interface NewsLlmLogEntry {
  id: string;
  status: string;
  createdAt: string;
  model?: string | null;
  durationMs?: number | null;
  promptId?: string | null;
  symbol?: string | null;
  request?: string | null;
  response?: string | null;
  error?: string | null;
}

export interface NewsLlmLogsResponse {
  items: NewsLlmLogEntry[];
  total: number;
}

export interface NewsLlmSignalEntry {
  id: string;
  symbol: string;
  rating: number;
  confidence: number;
  status: string;
  createdAt: string;
  strategy?: string | null;
  orderId?: string | null;
  executionStatus?: string | null;
  executionMessage?: string | null;
}

export interface NewsLlmSignalsResponse {
  items: NewsLlmSignalEntry[];
  total: number;
}

type RequestInitOverrides = Omit<RequestInit, 'headers'> & {
  headers?: HeadersInit;
};

const requestJson = async <T>(path: string, token: string, init: RequestInitOverrides = {}): Promise<T> => {
  const url = resolveRequestUrl(path);
  const headers: HeadersInit = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
    ...(init.headers ?? {})
  };

  const response = await fetch(url, {
    ...init,
    headers
  });

  if (response.status === 401) {
    throw new Error('认证信息已过期，请重新登录');
  }

  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || '请求失败，请稍后重试');
  }

  return (await response.json()) as T;
};

const NEWS_LLM_BASE = '/news-service/news-llm';
export const fetchNewsLlmConfig = async (token: string): Promise<NewsLlmConfigResponse> => {
  return requestJson<NewsLlmConfigResponse>(`${NEWS_LLM_BASE}/config`, token);
};

export const saveNewsLlmConfig = async (token: string, config: NewsLlmConfig): Promise<NewsLlmConfigResponse> => {
  return requestJson<NewsLlmConfigResponse>(`${NEWS_LLM_BASE}/config`, token, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ config })
  });
};

export const testNewsLlmPrompt = async (
  token: string,
  payload: { promptId: string | null; sample: string }
): Promise<NewsLlmTestResult> => {
  return requestJson<NewsLlmTestResult>(`${NEWS_LLM_BASE}/prompts/test`, token, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
};

const buildQuery = (params: Record<string, string | number | null | undefined>): string => {
  const entries = Object.entries(params)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  return entries.length ? `?${entries.join('&')}` : '';
};

export const fetchNewsLlmLogs = async (
  token: string,
  params: {
    status?: string | null;
    start?: string | null;
    end?: string | null;
    page?: number;
    pageSize?: number;
  }
): Promise<NewsLlmLogsResponse> => {
  const query = buildQuery({
    status: params.status ?? undefined,
    start: params.start ?? undefined,
    end: params.end ?? undefined,
    page: params.page ?? 1,
    page_size: params.pageSize ?? 50
  });
  const payload = await requestJson<{
    items?: Array<{
      id: string;
      timestamp: string;
      status: string;
      model?: string | null;
      duration_ms?: number | null;
      template_id?: string | null;
      request_payload?: unknown;
      response_payload?: unknown;
      error?: string | null;
    }>;
  }>(`/news-service/llm/logs${query}`, token);
  const statusFilter = (params.status ?? '').trim().toLowerCase();
  const start = params.start ? Date.parse(params.start) : null;
  const end = params.end ? Date.parse(params.end) : null;
  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  const filtered = rawItems.filter((item) => {
    if (statusFilter && !String(item.status || '').toLowerCase().includes(statusFilter)) {
      return false;
    }
    const ts = Date.parse(item.timestamp);
    if (Number.isNaN(ts)) {
      return false;
    }
    if (start != null && ts < start) {
      return false;
    }
    if (end != null && ts > end) {
      return false;
    }
    return true;
  });
  const page = Math.max(params.page ?? 1, 1);
  const pageSize = Math.max(params.pageSize ?? 20, 1);
  const offset = (page - 1) * pageSize;
  const paged = filtered.slice(offset, offset + pageSize);
  const toText = (value: unknown): string | null => {
    if (value == null) {
      return null;
    }
    if (typeof value === 'string') {
      return value;
    }
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  };
  return {
    total: filtered.length,
    items: paged.map((item) => ({
      id: item.id,
      status: item.status,
      createdAt: item.timestamp,
      model: item.model ?? null,
      durationMs: item.duration_ms ?? null,
      promptId: item.template_id ?? null,
      request: toText(item.request_payload),
      response: toText(item.response_payload),
      error: item.error ?? null
    }))
  };
};

export const fetchNewsLlmSignals = async (
  token: string,
  params: {
    status?: string | null;
    executionStatus?: string | null;
    symbol?: string | null;
    page?: number;
    pageSize?: number;
  }
): Promise<NewsLlmSignalsResponse> => {
  const query = buildQuery({
    status: params.status ?? undefined,
    execution_status: params.executionStatus ?? undefined,
    symbol: params.symbol ?? undefined,
    page: params.page ?? undefined,
    page_size: params.pageSize ?? undefined
  });
  return requestJson<NewsLlmSignalsResponse>(`${NEWS_LLM_BASE}/signals${query}`, token);
};

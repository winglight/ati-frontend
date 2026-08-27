import { resolveRequestUrl } from './config.js';

export interface LlmProviderConfig {
  providerId?: string;
  provider?: string;
  name?: string;
  enabled?: boolean;
  url: string;
  baseUrl?: string;
  token: string;
  model: string;
  timeout_seconds: number;
  is_new_session: boolean;
}

export interface LlmProviderRegistryResponse {
  providers: LlmProviderConfig[];
  activeProviderId?: string | null;
  updated_at?: string | null;
}

export interface LlmProviderResponse {
  provider: LlmProviderConfig;
  updated_at?: string | null;
}

export interface LlmPromptTemplate {
  id: string;
  module: string;
  group?: string | null;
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

export interface LlmHealthResponse {
  ok: boolean;
  status_code?: number | null;
  url?: string | null;
  message?: string | null;
  payload?: unknown;
}

export interface LlmLogsResponse {
  items: LlmLogEntry[];
  total: number;
  day?: string | null;
}

export interface LlmRunResponse {
  ok: boolean;
  text?: string | null;
  json_payload?: Record<string, unknown> | null;
  error?: string | null;
  log_id?: string | null;
  model?: string | null;
  duration_ms?: number | null;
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

export interface TradeLogAiCreditEstimateItem {
  code: string;
  label: string;
  credits: number;
  minCredits?: number | null;
  maxCredits?: number | null;
  description?: string | null;
  source?: string | null;
}

export interface TradeLogAiCreditEstimateResponse {
  estimate: TradeLogAiCreditEstimateItem | null;
}

export interface TradeLogAiProcessingEvent {
  type: 'processing';
  message?: string;
  stage?: string;
}

export interface TradeLogAiResultEvent {
  type: 'result';
  payload: Record<string, unknown>;
  llm?: {
    ok?: boolean;
    error?: string | null;
    log_id?: string | null;
    model?: string | null;
    duration_ms?: number | null;
  } | null;
}

export interface TradeLogAiErrorEvent {
  type: 'error';
  message: string;
}

export type TradeLogAiStreamEvent =
  | TradeLogAiProcessingEvent
  | TradeLogAiResultEvent
  | TradeLogAiErrorEvent;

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
  requestJson<LlmConfigResponse>('/llm/config', token);

export const saveLlmConfig = async (
  token: string,
  config: LlmProviderConfig
): Promise<LlmConfigResponse> =>
  requestJson<LlmConfigResponse>('/llm/config', token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config })
  });

export const testLlmHealth = async (
  token: string,
  config: Pick<LlmProviderConfig, 'url' | 'token' | 'timeout_seconds'> & Partial<Pick<LlmProviderConfig, 'baseUrl'>>
): Promise<LlmHealthResponse> =>
  requestJson<LlmHealthResponse>('/llm/healthz', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config })
  });

export const fetchLlmProviders = async (token: string): Promise<LlmProviderRegistryResponse> =>
  requestJson<LlmProviderRegistryResponse>('/llm/providers', token);

export const saveLlmProviders = async (
  token: string,
  payload: {
    providers: LlmProviderConfig[];
    activeProviderId?: string | null;
  }
): Promise<LlmProviderRegistryResponse> =>
  requestJson<LlmProviderRegistryResponse>('/llm/providers', token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const createLlmProvider = async (
  token: string,
  provider: LlmProviderConfig
): Promise<LlmProviderResponse> =>
  requestJson<LlmProviderResponse>('/llm/providers', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(provider)
  });

export const updateLlmProvider = async (
  token: string,
  providerId: string,
  provider: LlmProviderConfig
): Promise<LlmProviderResponse> =>
  requestJson<LlmProviderResponse>(`/llm/providers/${encodeURIComponent(providerId)}`, token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(provider)
  });

export const deleteLlmProvider = async (
  token: string,
  providerId: string
): Promise<LlmProviderRegistryResponse> =>
  requestJson<LlmProviderRegistryResponse>(`/llm/providers/${encodeURIComponent(providerId)}`, token, {
    method: 'DELETE'
  });

export const fetchLlmTemplates = async (token: string): Promise<LlmTemplateResponse> =>
  requestJson<LlmTemplateResponse>('/llm/templates', token);

export const saveLlmTemplates = async (
  token: string,
  templates: LlmPromptTemplate[]
): Promise<LlmTemplateResponse> =>
  requestJson<LlmTemplateResponse>('/llm/templates', token, {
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
  return requestJson<LlmLogsResponse>(`/llm/logs${query}`, token);
};

export const fetchLlmLog = async (token: string, logId: string): Promise<LlmLogEntry> =>
  requestJson<LlmLogEntry>(`/llm/logs/${encodeURIComponent(logId)}`, token);

export const fetchTradeLogAiCreditEstimate = async (
  token: string
): Promise<TradeLogAiCreditEstimateResponse> =>
  requestJson<TradeLogAiCreditEstimateResponse>('/trade_logs/ai/credit-estimate', token);

export const runLlmPrompt = async (
  token: string,
  payload: {
    module: string;
    template_id?: string | null;
    variables?: Record<string, unknown>;
    request_id?: string | null;
  }
): Promise<LlmRunResponse> =>
  requestJson<LlmRunResponse>('/llm/run', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const generateTradeLogByAi = async (
  token: string,
  payload: {
    period_type: 'daily' | 'weekly' | 'monthly' | 'yearly';
    date: string;
    current_log?: Record<string, unknown> | null;
  }
): Promise<TradeLogAiGenerateResponse> =>
  new Promise<TradeLogAiGenerateResponse>((resolve, reject) => {
    let settled = false;
    streamTradeLogByAiGenerate(token, payload, {
      onEvent: (event) => {
        if (event.type === 'result' && !settled) {
          settled = true;
          resolve({
            payload: event.payload,
            llm: {
              ok: Boolean(event.llm?.ok),
              error: event.llm?.error ?? null,
              log_id: event.llm?.log_id ?? null,
              model: event.llm?.model ?? null,
              duration_ms: event.llm?.duration_ms ?? null
            }
          });
        }
        if (event.type === 'error' && !settled) {
          settled = true;
          reject(new LlmApiError(event.message));
        }
      }
    }).catch((error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });

const parseTradeLogAiStreamLine = (line: string): TradeLogAiStreamEvent | null => {
  try {
    const payload = JSON.parse(line) as Record<string, unknown>;
    const type = String(payload.type ?? '').trim().toLowerCase();
    if (type === 'processing') {
      return {
        type: 'processing',
        message: typeof payload.message === 'string' ? payload.message : undefined,
        stage: typeof payload.stage === 'string' ? payload.stage : undefined
      };
    }
    if (type === 'result') {
      return {
        type: 'result',
        payload:
          payload.payload && typeof payload.payload === 'object'
            ? (payload.payload as Record<string, unknown>)
            : {},
        llm: payload.llm && typeof payload.llm === 'object' ? (payload.llm as TradeLogAiResultEvent['llm']) : null
      };
    }
    if (type === 'error') {
      return {
        type: 'error',
        message: typeof payload.message === 'string' ? payload.message : 'AI 生成失败'
      };
    }
    return null;
  } catch {
    return null;
  }
};

export const streamTradeLogByAiGenerate = async (
  token: string,
  payload: {
    period_type: 'daily' | 'weekly' | 'monthly' | 'yearly';
    date: string;
    current_log?: Record<string, unknown> | null;
  },
  options: {
    onEvent: (event: TradeLogAiStreamEvent) => void;
  }
): Promise<void> => {
  const response = await fetch(resolveRequestUrl('/trade_logs/ai/generate'), {
    method: 'POST',
    headers: {
      Accept: 'application/x-ndjson',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  if (response.status === 401) {
    throw new LlmApiError('认证已过期，请重新登录', response.status);
  }
  if (!response.ok) {
    const text = await response.text();
    throw new LlmApiError(text || 'AI 生成请求失败', response.status);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new LlmApiError('浏览器不支持流式响应');
  }

  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (!value) {
      continue;
    }
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const text = line.trim();
      if (!text) {
        continue;
      }
      const event = parseTradeLogAiStreamLine(text);
      if (event) {
        options.onEvent(event);
      }
    }
  }

  const tail = buffer.trim();
  if (tail) {
    const event = parseTradeLogAiStreamLine(tail);
    if (event) {
      options.onEvent(event);
    }
  }
};

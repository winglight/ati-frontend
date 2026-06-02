import {
  buildGetRequestCoalesceKey,
  coalesceGetJsonRequest,
  isCoalescableGetRequest,
  resolveRequestUrl
} from './config.js';

export interface OrderFlowNodeConfig {
  params: Record<string, unknown>;
}

export interface OrderFlowConfigPayload {
  version: number;
  updated_at?: string | null;
  updated_by?: string | null;
  config: Record<string, OrderFlowNodeConfig>;
}

export interface OrderFlowConfigSnapshot {
  version: number;
  updated_at?: string | null;
  updated_by?: string | null;
  config: Record<string, OrderFlowNodeConfig>;
}

export interface OrderFlowValidateResponse {
  ok: boolean;
  errors: string[];
  warnings: string[];
  validated_at: string;
}

export interface OrderFlowDryRunPayload {
  symbol: string;
  side: string;
  quantity: number;
  strategy_id: string;
  reason: string;
  scenario_preset?: string;
  mark_price?: number | null;
  entry_price?: number | null;
}

export interface OrderFlowDryRunResponse {
  report_id?: string | null;
  mode: string;
  highlighted_stage: string;
  path_replay: Array<Record<string, unknown>>;
  scenario_matrix: Array<Record<string, unknown>>;
  execution_plan_preview: Record<string, unknown>;
  experiment_report?: Record<string, unknown>;
  evaluated_at: string;
}

export interface OrderFlowReportListItem {
  report_id: string;
  symbol?: string;
  side?: string;
  quantity?: number;
  strategy_id?: string;
  scenario_preset?: string;
  evaluated_at?: string;
  expected_pnl_mean?: number | null;
  p_loss_mean?: number | null;
  fill_probability_mean?: number | null;
  recommended_action?: string | null;
}

export class OrderFlowConfigApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrderFlowConfigApiError';
  }
}

const fetchJson = async <T>(path: string, token: string, init?: RequestInit): Promise<T> => {
  const url = resolveRequestUrl(path);
  const headers: HeadersInit = {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {})
  };

  const send = async (): Promise<T> => {
    const response = await fetch(url, {
      ...init,
      headers
    });

    if (response.status === 401) {
      throw new OrderFlowConfigApiError('认证状态已失效，请重新登录');
    }
    if (!response.ok) {
      const text = await response.text();
      throw new OrderFlowConfigApiError(text || `请求订单流配置失败 (${response.status})`);
    }

    const text = await response.text();
    if (!text) {
      throw new OrderFlowConfigApiError('订单流配置接口返回空响应');
    }
    return JSON.parse(text) as T;
  };

  if (isCoalescableGetRequest(init)) {
    return coalesceGetJsonRequest(buildGetRequestCoalesceKey(url, token), send);
  }
  return send();
};

export const fetchOrderFlowConfig = async (
  token: string
): Promise<OrderFlowConfigPayload> => {
  return fetchJson<OrderFlowConfigPayload>('/config/order-flow', token, { method: 'GET' });
};

export const saveOrderFlowConfig = async (
  token: string,
  payload: OrderFlowConfigPayload
): Promise<OrderFlowConfigPayload> => {
  return fetchJson<OrderFlowConfigPayload>('/config/order-flow', token, {
    method: 'PUT',
    body: JSON.stringify(payload)
  });
};

export const validateOrderFlowConfig = async (
  token: string
): Promise<OrderFlowValidateResponse> => {
  return fetchJson<OrderFlowValidateResponse>('/config/order-flow/validate', token, {
    method: 'POST'
  });
};

export const dryRunOrderFlowConfig = async (
  token: string,
  payload: OrderFlowDryRunPayload
): Promise<OrderFlowDryRunResponse> => {
  return fetchJson<OrderFlowDryRunResponse>('/config/order-flow/dry-run', token, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
};

export const fetchOrderFlowSnapshots = async (
  token: string
): Promise<OrderFlowConfigSnapshot[]> => {
  const payload = await fetchJson<OrderFlowConfigSnapshot[]>('/config/order-flow/snapshots', token, {
    method: 'GET'
  });
  return Array.isArray(payload) ? payload : [];
};

export const fetchOrderFlowReports = async (
  token: string
): Promise<OrderFlowReportListItem[]> => {
  const payload = await fetchJson<OrderFlowReportListItem[]>('/config/order-flow/reports', token, {
    method: 'GET'
  });
  return Array.isArray(payload) ? payload : [];
};

export const fetchOrderFlowReport = async (
  token: string,
  reportId: string
): Promise<OrderFlowDryRunResponse> => {
  return fetchJson<OrderFlowDryRunResponse>(`/config/order-flow/reports/${encodeURIComponent(reportId)}`, token, {
    method: 'GET'
  });
};

import { resolveRequestUrl } from './config.js';

export interface OrderFlowNodeConfig {
  params: Record<string, unknown>;
}

export interface OrderFlowConfigPayload {
  version: number;
  updated_at?: string | null;
  updated_by?: string | null;
  config: Record<string, OrderFlowNodeConfig>;
}

export class OrderFlowConfigApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrderFlowConfigApiError';
  }
}

const fetchJson = async <T>(path: string, token: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(resolveRequestUrl(path), {
    ...init,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {})
    }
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

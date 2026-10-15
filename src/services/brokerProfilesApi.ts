import { resolveRequestUrl } from './config.js';

export interface BrokerAdapterType {
  adapter_type: string;
  display_name: string;
  management_mode: 'api_multi_account' | 'deployment_singleton';
  release_tier: 'public' | 'controlled';
  available: boolean;
  config_schema_json?: {
    properties?: Record<string, { type?: string; title?: string; writeOnly?: boolean }>;
    required?: string[];
    secret_fields?: string[];
    'x-secret-fields'?: string[];
  };
}

export interface BrokerAccountProfile {
  profile_id: string;
  adapter_type: string;
  display_name: string;
  environment: string;
  management_mode: 'api_multi_account' | 'deployment_singleton';
  enabled: boolean;
  installed: boolean;
  configured: boolean;
  active: boolean;
  lifecycle_status: string;
  configuration_status: string;
  config?: Record<string, unknown>;
  revision: number;
  credentials: { configured: boolean };
  broker_account?: {
    id: string;
    masked?: string | null;
    currency?: string | null;
    status?: string | null;
    last_snapshot_at?: string | null;
  } | null;
  fund_state?: {
    equity?: string | number | null;
    buying_power?: string | number | null;
    currency?: string | null;
    quality?: string | null;
    broker_observed_at?: string | null;
  } | null;
}

export interface BrokerAccountsSnapshot {
  active_profile_id: string | null;
  profiles: BrokerAccountProfile[];
}

export interface BrokerEquityPoint {
  equity: string | number;
  currency: string;
  broker_observed_at: string;
  quality: string;
}

export class BrokerProfilesApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null = null) {
    super(message);
    this.name = 'BrokerProfilesApiError';
  }
}

export const requestBrokerProfile = async <T>(path: string, token: string, init?: RequestInit): Promise<T> => {
  const headers = new Headers(init?.headers);
  headers.set('Accept', 'application/json');
  headers.set('Authorization', `Bearer ${token}`);
  if (init?.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(resolveRequestUrl(path), { ...init, headers });
  const text = await response.text();
  const payload = text ? JSON.parse(text) as unknown : null;
  if (!response.ok) {
    const root = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
    const detail = root.detail && typeof root.detail === 'object'
      ? root.detail as Record<string, unknown>
      : root;
    const validationMessage = Array.isArray(root.detail) ? root.detail.map((issue: unknown) => {
      if (!issue || typeof issue !== 'object') return '';
      const item = issue as { loc?: unknown; msg?: unknown };
      const path = Array.isArray(item.loc) ? item.loc.filter(part => part !== 'body').join('.') : '';
      return typeof item.msg === 'string' ? `${path ? `${path}: ` : ''}${item.msg}` : '';
    }).filter(Boolean).join('; ') : '';
    throw new BrokerProfilesApiError(
      typeof root.detail === 'string' ? root.detail : validationMessage || String(detail.message || 'Broker account request failed'),
      response.status,
      typeof detail.code === 'string' ? detail.code : null
    );
  }
  return payload as T;
};

const request = requestBrokerProfile;

export const fetchBrokerAdapterTypes = (token: string): Promise<BrokerAdapterType[]> =>
  request('/runtime/broker-adapter-types?installed=true', token);

export const fetchBrokerAccounts = (token: string): Promise<BrokerAccountsSnapshot> =>
  request('/runtime/broker-accounts', token);

export const fetchBrokerAccountEquity = (
  token: string,
  profileId: string
): Promise<{ profile_id: string; items: BrokerEquityPoint[] }> => request(
  `/runtime/broker-accounts/${encodeURIComponent(profileId)}/equity`,
  token
);

export const createBrokerAccount = (
  token: string,
  payload: Record<string, unknown>
): Promise<BrokerAccountProfile> => request('/runtime/broker-accounts', token, {
  method: 'POST',
  headers: { 'Idempotency-Key': crypto.randomUUID() },
  body: JSON.stringify(payload)
});

export const validateBrokerAccount = (
  token: string,
  profileId: string
): Promise<BrokerAccountProfile> => request(
  `/runtime/broker-accounts/${encodeURIComponent(profileId)}/validate`,
  token,
  { method: 'POST' }
);

export const updateBrokerAccount = (
  token: string,
  profileId: string,
  revision: number,
  payload: Record<string, unknown>
): Promise<BrokerAccountProfile> => request(
  `/runtime/broker-accounts/${encodeURIComponent(profileId)}`,
  token,
  {
    method: 'PATCH',
    headers: {
      'If-Match': `"${revision}"`,
      'Idempotency-Key': crypto.randomUUID()
    },
    body: JSON.stringify(payload)
  }
);

export const activateBrokerAccount = (
  token: string,
  profileId: string
): Promise<Record<string, unknown>> => request(
  `/runtime/broker-accounts/${encodeURIComponent(profileId)}/activate`,
  token,
  { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() } }
);

export const refreshBrokerAccountFunds = (token: string, profileId: string): Promise<BrokerAccountProfile> => request(
  `/runtime/broker-accounts/${encodeURIComponent(profileId)}/fund-state/refresh`, token, { method: 'POST' }
);

export const configureBrokerAccountFlex = (
  token: string,
  profileId: string,
  revision: number,
  payload: {
    config: { ib_flex_query_id: string; ib_flex_accounts: string };
    secret_action: 'keep' | 'replace' | 'clear';
    secrets?: { ib_flex_token: string };
  }
): Promise<BrokerAccountProfile> => request(
  `/runtime/broker-accounts/${encodeURIComponent(profileId)}/flex`, token,
  {
    method: 'PATCH',
    headers: { 'If-Match': `"${revision}"`, 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload)
  }
);

export const deleteBrokerAccount = (
  token: string,
  profileId: string,
  revision: number
): Promise<void> => request(
  `/runtime/broker-accounts/${encodeURIComponent(profileId)}`,
  token,
  {
    method: 'DELETE',
    headers: {
      'If-Match': `"${revision}"`,
      'Idempotency-Key': crypto.randomUUID()
    }
  }
);

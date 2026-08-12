import { resolveRequestUrl } from './config.js';

export class LicenseApiError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'LicenseApiError';
  }
}

const withJson = async <T>(response: Response): Promise<T> => {
  const text = await response.text();
  if (!text) {
    throw new LicenseApiError('Empty response from license service', response.status);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new LicenseApiError('Failed to parse license response', response.status);
  }
};

const authHeaders = (token?: string | null): HeadersInit =>
  token
    ? {
        Authorization: `Bearer ${token}`
      }
    : {};

const requestJson = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
  const response = await fetch(resolveRequestUrl(path), {
    credentials: 'include',
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {})
    }
  });

  if (!response.ok) {
    let detail = 'License request failed';
    try {
      const payload = await response.json();
      if (payload && typeof payload === 'object' && typeof payload.detail === 'string') {
        detail = payload.detail;
      }
    } catch {
      // ignore
    }
    throw new LicenseApiError(detail, response.status);
  }
  return withJson<T>(response);
};

export interface AvailablePlan {
  code: string;
  name: string;
  default_trial_days: number;
  monthly_price: number;
  yearly_price: number;
  annual_discount_percent: number;
  allowed_services: string[];
}

export interface SubscriptionSnapshot {
  status: string;
  plan_code: string | null;
  billing_interval: 'monthly' | 'yearly';
  trial_days: number;
  trial_ends_at: string | null;
  current_period_end: string | null;
  auto_convert_to_billing_interval: 'monthly' | 'yearly';
}

export interface LicenseSnapshot {
  license_state: string;
  onboarding_reason: 'membership_expired' | 'cloud_membership_unbound' | 'trial_ended' | null;
  environment_id: string | null;
  install_id: string | null;
  installed_at?: string | null;
  binding_grace_expires_at?: string | null;
  machine_fingerprint_hash: string | null;
  activation_required: boolean;
  activation_session_id: string | null;
  allowed_services: string[];
  service_policies: Record<string, { enabled?: boolean; nav_visible?: boolean }>;
  features?: {
    screeners?: {
      enabled?: boolean;
      visible?: boolean;
    };
  } | null;
  subscription: SubscriptionSnapshot;
  available_plans: AvailablePlan[];
  cloud_authorization?: {
    enabled?: boolean;
    gateway_url?: string | null;
    environment_id?: string | null;
    runtime_lease_id?: string | null;
    session_token_present?: boolean;
    runtime_access_token_present?: boolean;
    runtime_access_token_expires_at?: string | null;
    last_sync_at?: string | null;
    last_heartbeat_at?: string | null;
    last_error?: string | null;
  } | null;
  runtime_lease?: {
    user_id?: string | null;
    tenant_id?: string | null;
    is_admin?: boolean;
    plan_code?: string | null;
    expires_at?: string | null;
    offline_hard_deadline_at?: string | null;
    entitlements?: Record<string, unknown>;
  } | null;
  runtime_recovery?: {
    service?: string;
    attempted?: boolean;
    succeeded?: boolean;
    reason?: string;
    detail?: string;
    status_code?: number;
    watchdog?: Record<string, unknown>;
    services?: Array<{
      service?: string;
      attempted?: boolean;
      succeeded?: boolean;
      reason?: string;
      detail?: string;
      status_code?: number;
      watchdog?: Record<string, unknown>;
    }>;
  } | null;
}

export type LicenseStartupAction = 'binding' | 'membership' | null;

export const hasCloudEnvironmentBinding = (
  snapshot: LicenseSnapshot | null | undefined
): boolean => Boolean(
  snapshot?.environment_id
  || snapshot?.runtime_lease
  || snapshot?.cloud_authorization?.enabled
  || snapshot?.cloud_authorization?.environment_id
);

export const resolveLicenseStartupAction = (
  snapshot: LicenseSnapshot | null | undefined
): LicenseStartupAction => {
  if (!snapshot?.activation_required) return null;
  return hasCloudEnvironmentBinding(snapshot) ? 'membership' : 'binding';
};

export interface EulaPayload {
  version: string;
  document_path: string;
  content: string;
}

export interface CloudAccountSummary {
  gateway_url: string;
  local_environment_binding?: {
    environment_id?: string | null;
    status: string;
    active: boolean;
  };
  license_snapshot?: LicenseSnapshot;
  user: {
    id: string;
    email: string;
    display_name: string;
  };
  credits: {
    balance: number;
    purchased: number;
    spent: number;
  };
}

export const isCloudAdminRuntimeLease = (lease: LicenseSnapshot['runtime_lease']): boolean =>
  lease?.is_admin === true || (lease?.user_id === 'user_admin' && lease?.tenant_id === 'tenant_admin');

export interface OnboardingStartResponse {
  activation_session_id: string;
  login_or_checkout_url: string;
  session: Record<string, unknown>;
}

export const fetchLicenseSnapshot = async (): Promise<LicenseSnapshot> =>
  requestJson<LicenseSnapshot>('/api/license/environment/current');

export const startOnboarding = async (
  payload: {
    selected_plan_code?: string | null;
    selected_billing_interval?: 'monthly' | 'yearly';
    return_url?: string;
  }
): Promise<OnboardingStartResponse> =>
  requestJson<OnboardingStartResponse>('/api/license/onboarding/start', {
    method: 'POST',
    body: JSON.stringify(payload)
  });

export const fetchOnboardingSession = async (
  sessionId: string
): Promise<Record<string, unknown>> => requestJson(`/api/license/onboarding/${encodeURIComponent(sessionId)}`);

export const checkoutSubscription = async (
  token: string,
  payload: {
    activation_session_id?: string | null;
    plan_code?: string | null;
    billing_interval?: 'monthly' | 'yearly';
    use_trial: boolean;
  }
): Promise<Record<string, unknown>> =>
  requestJson('/api/app/subscription/checkout', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(payload)
  });

export const completeOnboarding = async (
  token: string,
  activationSessionId?: string | null
): Promise<LicenseSnapshot> =>
  requestJson<LicenseSnapshot>('/api/license/onboarding/complete', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ activation_session_id: activationSessionId ?? null })
  });

export const syncCloudLicense = async (
  token: string,
  payload: {
    cloud_session_token: string;
    cloud_runtime_token?: string | null;
    cloud_runtime_token_expires_at?: string | null;
  }
): Promise<LicenseSnapshot> =>
  requestJson<LicenseSnapshot>('/api/license/cloud/sync', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(payload)
  });

export interface LicenseRecoveryProgress {
  type: 'progress' | 'complete' | 'error';
  phase: 'binding' | 'license_ready' | 'restarting' | 'ready' | 'complete' | 'failed';
  progress: number;
  service?: string;
  completed?: number;
  total?: number;
  detail?: string;
  snapshot?: LicenseSnapshot;
}

export const syncCloudLicenseWithProgress = async (
  token: string,
  payload: {
    cloud_session_token: string;
    cloud_runtime_token?: string | null;
    cloud_runtime_token_expires_at?: string | null;
  },
  onProgress: (progress: LicenseRecoveryProgress) => void
): Promise<LicenseSnapshot> => {
  const response = await fetch(resolveRequestUrl('/api/license/cloud/sync-stream'), {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/x-ndjson',
      'Content-Type': 'application/json',
      ...authHeaders(token)
    },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    let detail = 'Cloud license recovery failed';
    try {
      const errorPayload = await response.json() as { detail?: string };
      detail = errorPayload.detail || detail;
    } catch {
      // Keep the stable error when the response is not JSON.
    }
    throw new LicenseApiError(detail, response.status);
  }
  if (!response.body) {
    throw new LicenseApiError('Cloud license recovery stream is unavailable', response.status);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let snapshot: LicenseSnapshot | null = null;
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const event = JSON.parse(trimmed) as LicenseRecoveryProgress;
      onProgress(event);
      if (event.type === 'error') {
        throw new LicenseApiError(event.detail || 'Local services failed to recover');
      }
      if (event.type === 'complete' && event.snapshot) {
        snapshot = event.snapshot;
      }
    }
    if (done) break;
  }
  if (!snapshot) {
    throw new LicenseApiError('Cloud license recovery completed without a license snapshot');
  }
  return snapshot;
};

export const fetchCloudAccountSummary = async (token: string): Promise<CloudAccountSummary> =>
  requestJson<CloudAccountSummary>('/api/license/cloud/account-summary', {
    headers: authHeaders(token)
  });

export const revalidateCloudBinding = async (token: string): Promise<LicenseSnapshot> =>
  requestJson<LicenseSnapshot>('/api/license/cloud/revalidate', {
    method: 'POST',
    headers: authHeaders(token)
  });

export const changeBillingInterval = async (
  token: string,
  billingInterval: 'monthly' | 'yearly'
): Promise<LicenseSnapshot> =>
  requestJson<LicenseSnapshot>('/api/app/subscription/change-billing-interval', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ billing_interval: billingInterval })
  });

export const fetchCurrentEula = async (): Promise<EulaPayload> =>
  requestJson<EulaPayload>('/api/license/eula/current');

export const acceptCurrentEula = async (token: string): Promise<EulaPayload> =>
  requestJson<EulaPayload>('/api/license/eula/accept', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ agreed: true })
  });

export const joinLicenseWaitingList = async (payload: {
  email: string;
  requested_plan_code?: string | null;
  note?: string;
}): Promise<Record<string, unknown>> =>
  requestJson('/api/license/waiting-list', {
    method: 'POST',
    body: JSON.stringify(payload)
  });

export const fetchLicenseAdminOverview = async (token: string): Promise<Record<string, unknown>> =>
  requestJson('/api/admin/license/overview', {
    headers: authHeaders(token)
  });

export const updateLicensePlan = async (
  token: string,
  planCode: string,
  payload: {
    trial_days?: number;
    allowed_services?: string[];
    monthly_price?: number;
    yearly_price?: number;
    annual_discount_percent?: number;
  }
): Promise<Record<string, unknown>> =>
  requestJson(`/api/admin/plans/${encodeURIComponent(planCode)}`, {
    method: 'PUT',
    headers: authHeaders(token),
    body: JSON.stringify(payload)
  });

export const fetchStripeSettings = async (token: string): Promise<Record<string, unknown>> =>
  requestJson('/api/admin/stripe/settings', {
    headers: authHeaders(token)
  });

export const updateStripeSettings = async (
  token: string,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> =>
  requestJson('/api/admin/stripe/settings', {
    method: 'PUT',
    headers: authHeaders(token),
    body: JSON.stringify(payload)
  });

export const grantCurrentLicense = async (
  token: string,
  payload: { plan_code: string; billing_interval: 'monthly' | 'yearly'; use_trial: boolean }
): Promise<LicenseSnapshot> =>
  requestJson<LicenseSnapshot>('/api/admin/users/current/grant-license', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(payload)
  });

export const revokeCurrentLicense = async (token: string): Promise<LicenseSnapshot> =>
  requestJson<LicenseSnapshot>('/api/admin/users/current/revoke-license', {
    method: 'POST',
    headers: authHeaders(token)
  });

export const notifyWaitingListEntry = async (
  token: string,
  entryId: string
): Promise<Record<string, unknown>> =>
  requestJson(`/api/admin/waiting-list/${encodeURIComponent(entryId)}/notify`, {
    method: 'POST',
    headers: authHeaders(token)
  });

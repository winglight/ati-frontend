import { resolveRequestUrl } from '@services/config';
import type { IndicatorDefinition, IndicatorSummary, IndicatorWriteInput } from '../types';

export const OPTIONAL_INDICATOR_RESTORE_HEADER = 'X-ATI-Optional-Indicator-Restore';

export class IndicatorApiError extends Error {
  constructor(public readonly response: { status: number; data: unknown }) {
    super(`Indicator request failed (HTTP ${response.status})`);
    this.name = 'IndicatorApiError';
  }
}

// Use the application's guarded fetch transport so indicator reads participate
// in the same session renewal and account-change protection as other APIs.
const request = async <T>(path: string, token: string | null | undefined, init: RequestInit = {}): Promise<T> => {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body != null) headers.set('Content-Type', 'application/json');
  const response = await fetch(resolveRequestUrl(path), { ...init, headers });
  const data: unknown = response.status === 204 ? undefined : await response.json().catch(() => null);
  if (!response.ok) throw new IndicatorApiError({ status: response.status, data });
  return data as T;
};

export const listIndicators = async (token: string | null | undefined, query = ''): Promise<IndicatorSummary[]> => {
  try {
    const params = new URLSearchParams({ q: query, limit: '10' });
    const data = await request<{ items: IndicatorSummary[] }>(`/api/indicators?${params}`, token);
    return data.items;
  } catch (error) {
    // Older deployments use 404 for an empty library; detail errors still fail.
    if (error instanceof IndicatorApiError && error.response.status === 404) return [];
    throw error;
  }
};

export const getIndicator = (token: string | null | undefined, id: string, markLoaded = false): Promise<IndicatorDefinition> =>
  request(`/api/indicators/${encodeURIComponent(id)}?markLoaded=${markLoaded}`, token);

export const restoreActiveIndicator = (token: string | null | undefined, id: string): Promise<IndicatorDefinition> =>
  request(`/api/indicators/${encodeURIComponent(id)}?markLoaded=true`, token, {
    headers: { [OPTIONAL_INDICATOR_RESTORE_HEADER]: 'true' }
  });

export const createIndicator = (token: string | null | undefined, value: IndicatorWriteInput): Promise<IndicatorDefinition> =>
  request('/api/indicators', token, { method: 'POST', body: JSON.stringify(value) });

export const updateIndicator = (token: string | null | undefined, id: string, revision: number, value: IndicatorWriteInput): Promise<IndicatorDefinition> =>
  request(`/api/indicators/${encodeURIComponent(id)}`, token, {
    method: 'PUT', headers: { 'If-Match': String(revision) }, body: JSON.stringify(value)
  });

export const deleteIndicator = async (token: string | null | undefined, id: string): Promise<void> => {
  await request(`/api/indicators/${encodeURIComponent(id)}`, token, { method: 'DELETE' });
};

import { resolveRequestUrl } from './config.js';
import type {
  ScreenerCapabilityProfile,
  ScreenerCandidateCalendar,
  ScreenerDefinition,
  ScreenerPage,
  ScreenerSummaryItem
} from '@features/screeners/types';

export class ScreenersApiError extends Error {
  constructor(message: string, public readonly status?: number, public readonly code?: string) {
    super(message);
    this.name = 'ScreenersApiError';
  }
}

const request = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
  const response = await fetch(resolveRequestUrl(path), {
    credentials: 'include',
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {})
    }
  });
  const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok) {
    const detail = payload?.detail;
    const record = detail && typeof detail === 'object' ? detail as Record<string, unknown> : null;
    const code = String(record?.code ?? payload?.code ?? 'screeners_request_failed');
    throw new ScreenersApiError(code, response.status, code);
  }
  if (!payload || typeof payload !== 'object') {
    throw new ScreenersApiError('screeners_invalid_response', response.status, 'screeners_invalid_response');
  }
  return payload as T;
};

const unwrapDefinition = (value: unknown): ScreenerDefinition => {
  const record = value as Record<string, unknown>;
  return (record.definition ?? record) as ScreenerDefinition;
};

const normalizeScreenerSummaries = (payload: unknown): { items: ScreenerSummaryItem[] } | null => {
  const record = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : null;
  const candidates = Array.isArray(payload)
    ? payload
    : Array.isArray(record?.items)
      ? record.items
      : Array.isArray(record?.definitions)
        ? record.definitions
        : null;
  if (!candidates) {
    return null;
  }

  const items = candidates.flatMap((candidate): ScreenerSummaryItem[] => {
    if (!candidate || typeof candidate !== 'object') {
      return [];
    }
    const candidateRecord = candidate as Record<string, unknown>;
    const definitionValue = candidateRecord.definition ?? candidateRecord;
    if (!definitionValue || typeof definitionValue !== 'object' || Array.isArray(definitionValue)) {
      return [];
    }
    const definition = definitionValue as ScreenerDefinition;
    const id = String(
      definition.id ?? definition.screener_id ?? candidateRecord.screener_id ?? ''
    ).trim();
    if (!id) {
      return [];
    }
    const runtime = candidateRecord.definition
      ? candidateRecord.runtime as ScreenerSummaryItem['runtime']
      : null;
    return [{
      definition: { ...definition, id },
      runtime: runtime && typeof runtime === 'object' ? runtime : null
    }];
  });
  return { items };
};

export const fetchScreenerSummaries = async (
  signal?: AbortSignal
): Promise<{ items: ScreenerSummaryItem[] }> => {
  try {
    const summary = normalizeScreenerSummaries(await request('/screeners/summary', { signal }));
    if (summary) {
      return summary;
    }
  } catch (error) {
    const recoverable = error instanceof ScreenersApiError && (
      error.code === 'screeners_invalid_response'
      || [404, 405].includes(error.status ?? 0)
    );
    if (!recoverable) {
      throw error;
    }
  }

  const definitions = normalizeScreenerSummaries(
    await request('/screeners/definitions', { signal })
  );
  if (!definitions) {
    throw new ScreenersApiError('screeners_invalid_response', 200, 'screeners_invalid_response');
  }
  return definitions;
};

export const fetchScreenerDefinition = async (id: string, signal?: AbortSignal): Promise<ScreenerDefinition> =>
  unwrapDefinition(await request(`/screeners/definitions/${encodeURIComponent(id)}`, { signal }));

export const fetchScreenerCapability = (signal?: AbortSignal): Promise<ScreenerCapabilityProfile> =>
  request('/screeners/adapters/current/capability', { signal });

interface ScreenerCandidateQuery {
  offset?: number;
  limit?: number;
  signal?: AbortSignal;
  sessionDate?: string | null;
  cycleId?: string | null;
}

export const fetchScreenerCandidates = (
  id: string,
  query: ScreenerCandidateQuery = {}
): Promise<ScreenerPage> => {
  const params = new URLSearchParams({
    offset: String(query.offset ?? 0),
    limit: String(query.limit ?? 50)
  });
  if (query.sessionDate) params.set('session_date', query.sessionDate);
  if (query.cycleId) params.set('cycle_id', query.cycleId);
  return request(
    `/screeners/definitions/${encodeURIComponent(id)}/runtime/candidates?${params.toString()}`,
    { signal: query.signal }
  );
};

export const fetchScreenerCandidateCalendar = (
  id: string,
  month: string,
  signal?: AbortSignal
): Promise<ScreenerCandidateCalendar> => request(
  `/screeners/definitions/${encodeURIComponent(id)}/runtime/candidate-calendar?month=${encodeURIComponent(`${month}-01`)}`,
  { signal }
);

export const fetchScreenerEvents = (
  id: string,
  offset = 0,
  limit = 50,
  signal?: AbortSignal
): Promise<ScreenerPage> => request(
  `/screeners/definitions/${encodeURIComponent(id)}/runtime/events?offset=${offset}&limit=${limit}`,
  { signal }
);

export const fetchScreenerLogs = (
  id: string,
  offset = 0,
  limit = 50,
  signal?: AbortSignal
): Promise<ScreenerPage> => request(
  `/screeners/definitions/${encodeURIComponent(id)}/runtime/logs?offset=${offset}&limit=${limit}`,
  { signal }
);

export const searchScreenerCatalog = (
  query: string,
  kind: string,
  signal?: AbortSignal
): Promise<ScreenerPage> => request(
  `/screeners/catalog/items?q=${encodeURIComponent(query)}&kind=${encodeURIComponent(kind)}&limit=20`,
  { signal }
);

export const fetchScreenerCatalogItems = (
  kind: string,
  signal?: AbortSignal
): Promise<ScreenerPage> => request(
  `/screeners/catalog/items?kind=${encodeURIComponent(kind)}&limit=1000`,
  { signal }
);

export const createSmallCapHodScreener = (
  payload: Record<string, unknown>,
  signal?: AbortSignal
): Promise<ScreenerDefinition> => request('/screeners/presets/small-cap-hod', {
  method: 'POST',
  body: JSON.stringify(payload),
  signal
}).then(unwrapDefinition);

export const createScreenerDefinition = async (
  definition: ScreenerDefinition,
  signal?: AbortSignal
): Promise<ScreenerDefinition> => unwrapDefinition(await request('/screeners/definitions', {
  method: 'POST',
  body: JSON.stringify(definition),
  signal
}));

export const updateScreenerDefinition = (
  definition: ScreenerDefinition,
  signal?: AbortSignal
): Promise<ScreenerDefinition> => request(`/screeners/definitions/${encodeURIComponent(definition.id)}`, {
  method: 'PATCH',
  headers: { 'If-Match': String(definition.revision) },
  body: JSON.stringify(definition),
  signal
}).then(unwrapDefinition);

export type ScreenerRuntimeCommand = 'start' | 'pause' | 'resume' | 'stop';

export const controlScreenerRuntime = (
  id: string,
  command: ScreenerRuntimeCommand,
  token: string | null,
  signal?: AbortSignal
): Promise<Record<string, unknown>> => request(
  `/screeners/definitions/${encodeURIComponent(id)}/runtime/${command}`,
  {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    signal
  }
);

export const createScreenerPreview = (
  id: string,
  revision: number,
  throughStage: string,
  signal?: AbortSignal
): Promise<Record<string, unknown>> => request(
  `/screeners/definitions/${encodeURIComponent(id)}/previews`,
  { method: 'POST', body: JSON.stringify({ revision, throughStage }), signal }
);

export const createScreenerDraftPreview = (
  definition: ScreenerDefinition,
  throughStage: string,
  maxSymbols = 10,
  signal?: AbortSignal
): Promise<Record<string, unknown>> => request('/screeners/previews', {
  method: 'POST',
  body: JSON.stringify({ definition, throughStage, maxSymbols }),
  signal
});

export const cancelScreenerPreview = (
  runId: string,
  signal?: AbortSignal
): Promise<Record<string, unknown>> => request(
  `/screeners/previews/${encodeURIComponent(runId)}/cancel`,
  { method: 'POST', signal, keepalive: true }
);

import { coalesceGetJsonRequest, resolveRequestUrl } from './config.js';
import type {
  ScreenerCapabilityProfile,
  ScreenerCandidateCalendar,
  ScreenerDefinition,
  ScreenerDefinitionSummary,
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

// Definition-list rows are compact repository summaries, not full definitions.
const definitionSummary = (value: unknown): ScreenerDefinitionSummary => {
  if (!value || typeof value !== 'object') {
    throw new ScreenersApiError('screeners_invalid_response');
  }
  const row = value as Record<string, unknown>;
  const id = row.id ?? row.screener_id;
  if (typeof id !== 'string' || !id.trim() || id === 'undefined' || id === 'null'
      || (row.id != null && row.screener_id != null && row.id !== row.screener_id)) {
    throw new ScreenersApiError('screeners_invalid_response');
  }
  return { ...row, id } as unknown as ScreenerDefinitionSummary;
};

export const fetchScreenerSummaries = async (
  signal?: AbortSignal,
  options?: {summaryOnly?: boolean; definitionsOnly?: boolean}
): Promise<{ items: ScreenerSummaryItem[] }> => {
  // The gateway summary aggregates runtime reads sequentially. The workspace
  // needs only the selector first; fetch the selected atomic dashboard separately.
  if (options?.definitionsOnly) {
    const definitions = await request<{ items: unknown[] }>('/screeners/definitions', { signal });
    return { items: definitions.items.map(row => ({ definition: definitionSummary(row), runtime: null })) };
  }
  const snapshot = await request<{ items: ScreenerSummaryItem[] }>('/screeners/summary' + (options?.summaryOnly ? '?view=mobile' : ''), { signal });
  if (options?.summaryOnly) return snapshot;
  const items = await Promise.all(snapshot.items.map(async (item) => {
    try {
      const [page, candidateDefinition] = await Promise.all([
        fetchScreenerCandidates(item.definition.id, { lifecycle: 'CANDIDATE', limit: 100, signal }),
        fetchScreenerDefinition(item.definition.id, signal)
      ]);
      const latestCycleId = page.items[0]?.cycle_id;
      const latestItems = page.items.filter((candidate) => candidate.cycle_id === latestCycleId);
      const recentCandidates = {
        ...page, items: latestItems, candidateCount: latestItems.length,
        cycleId: latestCycleId == null ? null : String(latestCycleId),
        cycleAt: page.items[0]?.cycle_at == null ? null : String(page.items[0].cycle_at)
      };
      return { ...item, recentCandidates, candidateDefinition };
    } catch (error) {
      if (signal?.aborted) throw error;
      return { ...item, recentCandidatesError: error instanceof Error ? error.message : 'screeners_request_failed' };
    }
  }));
  return { items };
};

export const fetchScreenerDefinition = async (id: string, signal?: AbortSignal): Promise<ScreenerDefinition> =>
  unwrapDefinition(await request(`/screeners/definitions/${encodeURIComponent(id)}`, { signal }));

export const fetchScreenerConditions = (
  id: string, signal?: AbortSignal
): Promise<Pick<ScreenerDefinition, 'filters'>> => request(
  `/screeners/definitions/${encodeURIComponent(id)}?view=conditions`, {signal}
);

export const fetchScreenerDashboardSnapshot = (
  id: string, signal?: AbortSignal
): Promise<Record<string, unknown>> => {
  // Reject corrupt selection state before it can become a literal URL segment.
  const validId = definitionSummary({ id }).id;
  signal?.throwIfAborted();
  const path = `/screeners/definitions/${encodeURIComponent(validId)}/runtime/dashboard`;
  // A selection and a missed push may request the same projection together.
  // Cancelling one caller must not start a second HTTP read for the other.
  return coalesceGetJsonRequest(resolveRequestUrl(path), () => request<Record<string, unknown>>(path)).then(snapshot => {
    signal?.throwIfAborted();
    return snapshot;
  });
};

export const fetchScreenerCapability = (signal?: AbortSignal): Promise<ScreenerCapabilityProfile> =>
  request('/screeners/adapters/current/capability', { signal });

interface ScreenerCandidateQuery {
  view?: 'mobile';
  offset?: number;
  limit?: number;
  lifecycle?: string;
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
  if (query.lifecycle) params.set('lifecycle', query.lifecycle);
  if (query.view) params.set('view', query.view);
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

export const fetchScreenerPreview = (
  runId: string,
  signal?: AbortSignal,
  waitSeconds = 0
): Promise<Record<string, unknown>> => request(
  `/screeners/previews/${encodeURIComponent(runId)}?wait_seconds=${encodeURIComponent(String(waitSeconds))}`,
  { signal }
);

export const cancelScreenerPreview = (
  runId: string,
  signal?: AbortSignal
): Promise<Record<string, unknown>> => request(
  `/screeners/previews/${encodeURIComponent(runId)}/cancel`,
  { method: 'POST', signal, keepalive: true }
);


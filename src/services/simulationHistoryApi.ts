import { resolveRequestUrl } from './config';

export type HistoricalRun = {
  archiveId: string;
  sim_run_id: string;
  status: string;
  symbol?: string;
  created_at: string | null;
  trade_candidate_json?: { symbol?: string; strategy_id?: string } | string | null;
  [key: string]: unknown;
};
export type ArchiveSource = 'service' | 'strategy';
export type HistoricalRunPage = { items: HistoricalRun[]; nextOffset: number | null };
export type HistoricalRunDetail = {
  run: HistoricalRun;
  result: Record<string, unknown> | null;
  executionPlans: Record<string, unknown>[];
};

async function get<T>(token: string, path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(resolveRequestUrl(`/api/reports/simulation-history${path}`), {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal
  });
  if (!response.ok) throw new Error(`Historical evidence: HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

export const fetchSimulationHistory = (token: string, offset: number, signal: AbortSignal, source: ArchiveSource = 'service') =>
  get<HistoricalRunPage>(token, `?limit=25&offset=${offset}&source=${source}`, signal);

export const fetchSimulationHistoryDetail = (token: string, runId: string, signal: AbortSignal, source: ArchiveSource = 'service') =>
  get<HistoricalRunDetail>(token, `/${encodeURIComponent(runId)}?source=${source}`, signal);

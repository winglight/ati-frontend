import { resolveRequestUrl } from '@services/config';
import type { Period } from './PeriodNavigator';

export interface Metrics {
  netRealizedPnl: string | null; grossRealizedPnl: string | null; fees: string | null;
  tradeCount: number; winRate: number | null; currency: string | null;
  profitFactor: number | null; maxDrawdown?: string | null; sharpe?: number | null;
}
export interface ReportExclusion {
  fillId: string; reason: string;
  /** Unmatched remainder, not the full quantity of the execution. */
  quantity: string;
  // Older snapshots may lack execution metadata. Do not infer it from IDs.
  symbol?: string | null; side?: string | null; at?: string | null;
  fillQuantity?: string | null; price?: string | null; currency?: string | null;
  orderId?: string | null; strategyName?: string | null; versionId?: number | string | null;
}
export interface ReportingScope {
  policy: 'paper_matched_only'; mode: 'PAPER'; hasMatchedTrades: boolean;
  matchedExecutionCount: number; excludedExecutionCount: number; excludedQuantity: string;
  exclusions: ReportExclusion[];
}
export interface Contribution extends Metrics {
  ownerId: string; name: string; packageId: number | null; versionId: number | null;
  deploymentId: number | null; quality?: string;
}
export interface Strategy extends Metrics {
  strategyId: string; packageId: number | null; name: string; versions: Contribution[];
  quality?: { status: string; metricStatus?: string }; reportingScope?: ReportingScope;
}
export interface AccountSnapshot {
  schemaVersion: number; ledgerRevision: string; calculationVersion: string;
  metrics: Metrics; scope: { from: string; toExclusive: string; asOf: string };
  byDay: Array<Metrics & { date: string; cumulativePnl: string | null }>;
  contributions: Contribution[]; strategies: Strategy[];
  reportingScope?: ReportingScope;
  quality: { status: string; metricStatus?: string; issues: Array<{ code: string; fillId: string }> };
  reconciliation: { manualAndUnattributed: string | null; status: string; brokerDelta: string | null };
}
export interface Combination extends Metrics {
  comboId: string; screenerId: string; screenerName: string; packageId: number; strategyName: string;
  versionLabel: string; autoUpdate: boolean; autoUpdateAvailable: boolean; autoUpdateUnavailableReason?: string; revision: number; dataState: string;
  lifetimeBacktestDays: number; completeDays: number; targetDays: number;
  historyStart: string | null; targetDate: string | null; updatedAt: string;
  priceView?: string | null;
  days?: Array<{ date: string; state: string; reason: string | null; jobId?: string | null }>;
}
export interface InitialBackfillRequest {
  startDate: string; endDate: string; expectedRevision: number; requestId: string;
}
export interface InitialBackfillResult {
  comboId: string; startDate: string; endDate: string; reused: boolean;
  jobs: Array<{ jobId: string; sessionDate: string; state: string; reason?: string | null }>;
}
export interface ReportOptions {
  screeners: Array<{ screenerId: string; name: string }>;
  strategies: Array<{ packageId: number; name: string; versionLabel: string; autoUpdateAvailable?: boolean; autoUpdateUnavailableReason?: string }>;
}
export class ReportRequestError extends Error {
  constructor(message:string,public readonly status:number){super(message);this.name="ReportRequestError";}
}
export async function reportRequest<T>(path: string, token: string, signal?: AbortSignal, body?: unknown, method?: string): Promise<T> {
  const response = await fetch(resolveRequestUrl(`/spec/reports/v2${path}`), {
    signal, method: method ?? (body ? 'POST' : 'GET'),
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type':'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    let message = `请求失败 (${response.status})`;
    try { const error = await response.json(); message = typeof error.detail === 'string' ? error.detail : error.detail?.message ?? error.detail?.code ?? message; } catch { /* non-JSON gateway error */ }
    throw new ReportRequestError(message,response.status);
  }
  return response.json() as Promise<T>;
}
export const accountRequest = (period: Period, token: string, signal?: AbortSignal) => reportRequest<AccountSnapshot>(`/account?${new URLSearchParams({...period})}`, token, signal);

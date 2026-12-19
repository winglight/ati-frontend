import i18n from '@i18n';
import { resolveRequestUrl } from '@services/config';
import type { Period } from './PeriodNavigator';

export interface Metrics {
  netRealizedPnl: string | null; grossRealizedPnl: string | null; fees: string | null;
  tradeCount: number; realizedTradeCount?: number; completedTradeCount?: number; fillCount?: number; filledOrderCount?: number; winRate: number | null; currency: string | null;
  profitFactor: number | null; returnPercent?: number | null; selectedCount?: number | null; equityCurve?: Array<{at: string; equity: string}> | null; maxDrawdown?: string | null; sharpe?: number | null;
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
  attribution: { manualAndUnattributed: string | null; status: string };
}
export interface CombinationDay {
  date: string; state: string; reason: string | null; jobId?: string | null;
  selectedCount?: number | null; tradeCount?: number | null; netRealizedPnl?: string | null;
  scanCoverage?: { complete: boolean; archivedScans: number; partialScans: number; missingScans: number; unknownRows: number } | null;
  instrumentReferences?: Array<{instrumentId: string; symbol: string; tickSize: number; observedAt: string; source: string; historicalValidity: string}>;
}
export const COMBINATION_DAYS_PAGE_SIZE = 10;
export interface CombinationDaysPage {
  items: CombinationDay[]; page: number; pageSize: number; total: number;
}
export interface Combination extends Metrics {
  versionId?: number; dailyRealizedMaxDrawdown?: string | null; profitableDays?: number; losingDays?: number;
  instrumentSpecPolicy?: 'historical-only' | 'verified-current-fallback';
  comboId: string; screenerId: string; screenerName: string; packageId: number; strategyName: string;
  versionLabel: string; autoUpdate: boolean; autoUpdateAvailable: boolean; autoUpdateUnavailableReason?: string; revision: number; dataState: string;
  lifetimeBacktestDays: number; completeDays: number; targetDays: number; excludedDays?: number;
  historyStart: string | null; targetDate: string | null; updatedAt: string;
  priceView?: string | null;
  /** Summary snapshots include only the first page; read /days for report detail. */
  days?: CombinationDay[];
}
export interface CalculationRequest { expectedRevision: number; requestId: string }
export interface CalculationResult {
  combination?: Combination;
  comboId: string; reused: boolean; eligibleDays: number; historyStart: string | null;
  skipped: Array<{sessionDate: string; reason: string}>;
  jobs: Array<{jobId: string; sessionDate: string; state: string; reason?: string | null}>;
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
  strategies: Array<{ packageId: number; versionId?: number; name: string; versionLabel: string; autoUpdateAvailable?: boolean; autoUpdateUnavailableReason?: string }>;
}
export class ReportRequestError extends Error {
  constructor(message:string,public readonly status:number,public readonly code?:string){super(message);this.name="ReportRequestError";}
}
export async function reportRequest<T>(path: string, token: string, signal?: AbortSignal, body?: unknown, method?: string): Promise<T> {
  const response = await fetch(resolveRequestUrl(`/spec/reports/v2${path}`), {
    signal, method: method ?? (body ? 'POST' : 'GET'),
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type':'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    let message = i18n.t('reports.requestFailed', { status: response.status });
    let code:string|undefined;
    try { const error = await response.json(); const detail=error.detail; const candidate=typeof detail==='string'?detail:detail?.code; if(typeof candidate==='string'&&(/^[A-Z][A-Z0-9_]{1,127}$/.test(candidate)||['cloud_binding_required','cloud_membership_expired','cloud_subscription_upgrade_required'].includes(candidate)))code=candidate; message = typeof error.detail === 'string' ? error.detail : (error.detail?.code && i18n.exists(`reports.combinations.reasons.${error.detail.code}`)) ? error.detail.code : error.detail?.message ?? error.detail?.code ?? message; } catch { /* non-JSON gateway error */ }
    message = i18n.t(`reports.combinations.reasons.${message}`, { defaultValue: /^[A-Z][A-Z0-9_]+$/.test(message) ? i18n.t('reports.combinations.reasonUnavailable') : message });
    throw new ReportRequestError(message,response.status,code);
  }
  return response.json() as Promise<T>;
}
export const accountRequest = (period: Period, token: string, signal?: AbortSignal) => reportRequest<AccountSnapshot>(`/account?${new URLSearchParams({...period})}`, token, signal);
export const combinationDaysRequest = (comboId: string, page: number, token: string, signal?: AbortSignal) =>
  reportRequest<CombinationDaysPage>(`/combinations/${encodeURIComponent(comboId)}/days?${new URLSearchParams({page:String(page),page_size:String(COMBINATION_DAYS_PAGE_SIZE)})}`, token, signal);

export interface OptimizationTask {
  route?:'local';planDraft?:OptimizationTask['plan'];parentTaskId?:string;
  versionLabels?:Record<number,string>;
  audit?:{title?:string;branchTitle?:string;projectId:string;branchId:string;deploymentId:number;draftId?:string;runId?:string;createdHere:boolean;campaignId?:string};
  lastRejectedOperation?:{code:string;name:string};

  tradeCounts?: {realized:number|null;completed:number|null};
  id: string; name: string; packageId: number; revision: number; state: string; kind: string;
  evidenceHash: string; previewHash: string; createdAt: string;
  evidence: { scope: {from: string; toExclusive: string;asOf?:string}; ledger: { metrics: Metrics; quality: AccountSnapshot['quality']; reportingScope?: ReportingScope; ledgerRevision: string }; specHash: string | null; latestVersionId: number | null; configurations: Array<{deploymentId: number; deploymentVersion: number; versionId: number}> };
  plan?: {objective: string; axis: string; economicTolerance: number; reviewMonths: number; maxCandidates: number | null; stopCondition: string};
  studyId?: string; nativeStudy?: unknown; nativeReadAt?:string; lastNativeResult?: unknown; pendingNative?: {requestId: string; tool: string};
  candidate?: {candidateHash:string; deploymentId:number};
  comparison?: {status:string;economicGate?:string; actualNetPnl:string|null; baselineNetPnl:string; candidateNetPnl:string; executionGap:string|null; candidateIncrement:string; conditions:unknown};
  forward?: {state:string; protocol:unknown; sessions:Array<{date:string;state:string;observedBars?:number;reason?:string}>;verdict:{status:string;sessions?:number;trades?:number;netPnl?:string;maxDrawdown?:string}};
  forwardAttempts?: unknown[];
  loopIntent?: {name:string}; operationError?:{code:string};
  applyPreview?: {previewHash:string;deploymentVersion:number;rollback:boolean;deploymentId?:number;expiresAt?:string;currentVersionId?:number;targetVersionId?:number|null;content?:{currentHash:string;targetHash:string;changes:Array<{path:string;before?:unknown;after?:unknown}>}};
  applicationWaiting?: {openPositionCount:number;pendingOrderCount:number};
  application?: {rollback?:boolean;versionId?:number;status?:string;id:string;savedAt:string;runtimeAcknowledgedAt:string;activationAt:string|null;reviewDueAt?:string};
  effect?: {snapshot:{metrics:Metrics}};
  applicationHistory?:Array<{application:{id:string;versionId:number;activationAt:string|null;savedAt:string};effect?:{snapshot:{metrics:Metrics}}}>;
  reviews?:Array<{id:string;from:string;toExclusive:string;reviewTaskId:string;decision?:{outcome:string;rationale:string}}>;
  decision?: {outcome: string; rationale: string}; allowedActions?: string[];
  timeline?: Array<{event: string; at: string; tool?: string; result?: unknown; details?: unknown}>;
}


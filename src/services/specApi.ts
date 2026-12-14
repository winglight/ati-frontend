import {
  buildGetRequestCoalesceKey,
  coalesceGetJsonRequest,
  isCoalescableGetRequest,
  resolveRequestUrl
} from './config';
import { resolveInstrumentTypeHint } from '@utils/instruments';

export interface SpecPackageSummary {
  id: number;
  packageKey: string;
  name: string;
  description?: string | null;
  schemaVersion: string;
  packageType: string;
  lifecycleStatus: string;
  sourceType: string;
  usage?: 'GENERAL' | 'SCREENER';
  latestVersionId?: number | null;
  latestVersionNo?: number | null;
  latestVersionLabel?: string | null;
  latestRemoteVersionLabel?: string | null;
  latestSpecHash?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface SpecVersionSummary {
  id: number;
  packageId: number;
  packageKey: string;
  packageName: string;
  versionNo: number;
  versionLabel: string;
  state: string;
  schemaVersion: string;
  specHash: string;
  compilerVersion?: string | null;
  importSource: string;
  importBundleHash: string;
  importedAt?: string | null;
  importedBy?: string | null;
  remotePackageKey?: string | null;
  remoteVersionLabel?: string | null;
  remotePublishedAt?: string | null;
  updateChannel?: string | null;
  installedFromReleaseUri?: string | null;
  importDiagnostics: Record<string, unknown>;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface SpecStrategyMetadata {
  usage?: 'GENERAL' | 'SCREENER' | null;
  workflowId: string;
  name: string;
  schemaVersion: string;
  owner?: string | null;
  tags: string[];
  generatedAt?: string | null;
}

export interface ScreenerStrategyContract {
  schemaVersion: 'ati-screener-strategy.v1';
  name: string; description: string; usage: 'SCREENER';
  pattern: 'ORB15' | 'VWAP_FIRST_PULLBACK' | 'CONSOLIDATION_BREAKOUT';
  timeframe: '5m'; timezone: 'America/New_York'; semantics: string;
  parameters: {entryStart: string; entryEnd: string; stopAtrBuffer: number | string; targetR: number | string;
    riseAtr?: number | string; consolidationAtr?: number | string; breakoutVolumeMultiple?: number | string; flattenMinutesBeforeClose: number};
  risk: {perTradeLoss: number | string; maxNotional: number | string; maxPositions: number; dailyEntries: number;
    cooldownSeconds: number; lossCountStop: number; accountDailyLoss: number | string; maxStopAtr: number | string; maxChaseAtr: number | string};
}

export interface SpecStrategyDocument {
  apiVersion: string;
  kind: 'StrategySpec';
  metadata: SpecStrategyMetadata;
  dataSubscriptionSpec?: Record<string, unknown>;
  historicalStorageSpec?: Record<string, unknown>;
  realtimeCacheSpec?: Record<string, unknown>;
  codeInjectionSpec?: Record<string, unknown>;
  stageGraphSpec?: Record<string, unknown>;
  riskManagementSpec?: Record<string, unknown>;
  exitEngineSpec?: Record<string, unknown> | null;
  orderSpec?: Record<string, unknown>;
  simulationSpec?: Record<string, unknown>;
  executionWiringSpec?: Record<string, unknown>;
  specHash?: string | null;
  screenerStrategySpec?: ScreenerStrategyContract | null;
}

export interface SpecBundle {
  manifest: Record<string, unknown>;
  normalizedSpec: SpecStrategyDocument;
  compiledSpec: Record<string, unknown>;
  uiLayout: Record<string, unknown>;
  compileDiagnostics: Record<string, unknown>;
  simulationSummary: Record<string, unknown>;
  releaseMetadata: Record<string, unknown>;
  compatibilityReports: Array<Record<string, unknown>>;
}

export type LocalLlmProviderType = 'local_agent' | 'openai' | 'openai_compatible';

export interface LocalLlmProviderStatus {
  agentSessionDeviceId?: string | null;
  revision?: number;
  configState?: 'configured' | 'setup_required';
  healthState?: 'unknown' | 'unavailable';
  providerType: LocalLlmProviderType | 'web_ai';
  name: string;
  baseUrl: string;
  model: string;
  enabled: boolean;
  timeoutSeconds: number;
  apiKeyConfigured: boolean;
  configured: boolean;
}

export interface LocalLlmProviderWrite {
  agentSessionDeviceId?: string | null;
  expectedRevision?: number;
  providerType: LocalLlmProviderType;
  name: string;
  baseUrl: string;
  model: string;
  enabled: boolean;
  timeoutSeconds: number;
  apiKey?: string;
}

export interface LocalLlmProviderTestResult {
  ok: boolean;
  model: string;
  durationMs: number;
  error?: string | null;
}

export interface SpecPackageDetailResponse {
  package: SpecPackageSummary;
  agentStrategy: boolean;
  agentProviderRequired: boolean;
  screenerStrategy?: ScreenerStrategyContract | null;
}

export interface SpecUpdateCheckItem {
  packageId: number;
  packageKey: string;
  localVersionLabel?: string | null;
  currentVersionLabel?: string | null;
  currentWorkflowVersion?: number | null;
  remoteVersionLabel?: string | null;
  remoteWorkflowVersion?: number | null;
  localSpecHash?: string | null;
  remoteSpecHash?: string | null;
  updateReason?: 'remote_version_newer' | 'spec_content_changed' | null;
  remotePublishedAt?: string | null;
  hasUpdate: boolean;
  downloadUrl?: string | null;
  releaseNotes?: string | null;
  error?: string | null;
  upgradeGuidance?: SpecUpgradeGuidance | null;
}

export interface SpecUpgradeStep {
  stepId: string;
  title: string;
  titleZh: string;
  description: string;
  descriptionZh: string;
}

export interface SpecUpgradeGuidance {
  schemaVersion: 'spec-upgrade-guidance.v1';
  code: 'spec_upgrade_required';
  message: string;
  messageZh: string;
  retryable: boolean;
  workflowId?: string | null;
  workflowVersion?: number | null;
  packageId?: number | null;
  deploymentId?: number | null;
  currentContract?: string | null;
  requiredContract?: string | null;
  technicalReason?: string | null;
  steps: SpecUpgradeStep[];
}

export interface SpecBrokerCompatibility {
  adapterId: string;
  environment: string;
  supportedAssetClasses: string[];
  requestedAssetClasses: string[];
  requestedSymbols: string[];
  compatible: boolean | null;
  requiresSymbolChange: boolean;
  defaultAssetClass?: string | null;
  recommendedSymbols: string[];
}

export interface SpecCloudWorkflowSummary {
  workflowId: string;
  name: string;
  description?: string | null;
  category?: string | null;
  tags: string[];
  status?: string | null;
  publishable: boolean;
  boundStrategyId?: string | null;
  boundStrategyName?: string | null;
  online: boolean;
  symbol?: string | null;
  timeframe?: string | null;
  versionNumber?: number | null;
  sourceType?: string | null;
  sourceAuditId?: string | null;
  sourceAuditTitle?: string | null;
  sourceBranchTitle?: string | null;
  latestBacktest?: {
    totalPnl: number | null;
    annualizedReturn: number | null;
    sharpeRatio: number | null;
  } | null;
  updatedAt?: string | null;
  requestedSymbols: string[];
  requestedAssetClasses: string[];
  adapterCompatibility?: SpecBrokerCompatibility | null;
}

export interface SpecDeploymentSummary {
  deploymentId: number;
  packageId: number;
  versionId: number;
  packageKey: string;
  packageName: string;
  packageType: 'STRATEGY_DEFINITION_PACKAGE' | 'ML_STRATEGY_PACKAGE' | string;
  deploymentVersion: number;
  versionNo: number;
  versionLabel: string;
  runtimeProfileKey: string;
  status: string;
  entriesPaused?: boolean;
  runId?: string | null;
  symbolOverride?: string | null;
  symbol?: string | null;
  instrumentType?: string | null;
  runtimeOverride?: Record<string, unknown>;
  runtimeState: Record<string, unknown>;
  subscriptionBindings: Array<Record<string, unknown>>;
  runtimeLogGroups?: SpecRuntimeLogGroupsResponse | null;
  compatibilitySnapshot: Record<string, unknown>;
  deploymentValidation: Record<string, unknown>;
  requiresDeploymentUpdate: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
  startedAt?: string | null;
  stoppedAt?: string | null;
  lastHeartbeatAt?: string | null;
  deploymentType?: 'FIXED_SYMBOL' | 'SCREENER_ONE_SHOT';
  oneShotState?: string | null;
  screenerId?: string | null;
  armedAt?: string | null;
  assignedSymbol?: string | null;
  assignedSymbolKey?: string | null;
  assignedContract?: Record<string, unknown>;
  oneShotVersion?: number;
}

export interface SpecDeploymentStartResponse {
  deploymentId: number;
  status: 'running';
  accepted: boolean;
}

export interface SpecDeploymentDailyMetrics {
  deploymentId: number;
  dailyPnl: number | null;
  dailyTrades: number | null;
  tradingDate?: string;
  qualityIssueCodes?: string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const asNumber = (value: unknown, fallback = 0): number => {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const asString = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback;

export const mapSpecRuntimeLogGroups = (value: unknown): SpecRuntimeLogGroupsResponse | null => {
  if (!isRecord(value)) {
    return null;
  }
  const mapGroup = (group: unknown): SpecRuntimeEventSummary[] =>
    Array.isArray(group)
      ? group.filter(isRecord).map((item) => item as unknown as SpecRuntimeEventSummary)
      : [];
  return {
    subscription: mapGroup(value.subscription),
    processing: mapGroup(value.processing),
    signal: mapGroup(value.signal),
    risk: mapGroup(value.risk),
    order: mapGroup(value.order)
  };
};

export const mapSpecDeploymentSummary = (value: unknown): SpecDeploymentSummary | null => {
  if (!isRecord(value)) {
    return null;
  }
  const deploymentId = asNumber(value.deploymentId, NaN);
  const packageId = asNumber(value.packageId, NaN);
  const versionId = asNumber(value.versionId, NaN);
  if (!Number.isFinite(deploymentId) || !Number.isFinite(packageId) || !Number.isFinite(versionId)) {
    return null;
  }
  return {
    deploymentId,
    packageId,
    versionId,
    packageKey: asString(value.packageKey),
    packageName: asString(value.packageName),
    packageType: asString(value.packageType, 'STRATEGY_DEFINITION_PACKAGE'),
    deploymentVersion: asNumber(value.deploymentVersion),
    versionNo: asNumber(value.versionNo),
    versionLabel: asString(value.versionLabel),
    runtimeProfileKey: asString(value.runtimeProfileKey),
    status: asString(value.status),
    entriesPaused: value.entriesPaused === true,
    runId: typeof value.runId === 'string' ? value.runId : null,
    symbolOverride: typeof value.symbolOverride === 'string' ? value.symbolOverride : null,
    symbol: typeof value.symbol === 'string' ? value.symbol : null,
    instrumentType: resolveInstrumentTypeHint(
      value,
      value.subscriptionBindings,
      value.deploymentValidation,
      value.runtimeOverride,
      value.runtimeState
    ),
    runtimeOverride: isRecord(value.runtimeOverride) ? value.runtimeOverride : {},
    runtimeState: isRecord(value.runtimeState) ? value.runtimeState : {},
    subscriptionBindings: Array.isArray(value.subscriptionBindings)
      ? value.subscriptionBindings.filter(isRecord)
      : [],
    runtimeLogGroups: mapSpecRuntimeLogGroups(value.runtimeLogGroups),
    compatibilitySnapshot: isRecord(value.compatibilitySnapshot) ? value.compatibilitySnapshot : {},
    deploymentValidation: isRecord(value.deploymentValidation) ? value.deploymentValidation : {},
    requiresDeploymentUpdate: value.requiresDeploymentUpdate === true,
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : null,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : null,
    startedAt: typeof value.startedAt === 'string' ? value.startedAt : null,
    stoppedAt: typeof value.stoppedAt === 'string' ? value.stoppedAt : null,
    lastHeartbeatAt: typeof value.lastHeartbeatAt === 'string' ? value.lastHeartbeatAt : null,
    deploymentType: value.deploymentType === 'SCREENER_ONE_SHOT' ? 'SCREENER_ONE_SHOT' : 'FIXED_SYMBOL',
    oneShotState: typeof value.oneShotState === 'string' ? value.oneShotState : null,
    screenerId: typeof value.screenerId === 'string' ? value.screenerId : null,
    armedAt: typeof value.armedAt === 'string' ? value.armedAt : null,
    assignedSymbol: typeof value.assignedSymbol === 'string' ? value.assignedSymbol : null,
    assignedSymbolKey: typeof value.assignedSymbolKey === 'string' ? value.assignedSymbolKey : null,
    assignedContract: isRecord(value.assignedContract) ? value.assignedContract : {},
    oneShotVersion: asNumber(value.oneShotVersion),
  };
};

export interface SpecRuntimeEventSummary {
  id: number;
  packageId?: number | null;
  versionId?: number | null;
  deploymentId?: number | null;
  runId?: string | null;
  eventScope: string;
  eventType: string;
  eventName: string;
  traceType?: string | null;
  traceId?: string | null;
  nodeId?: string | null;
  orderId?: number | null;
  positionGroupId?: number | null;
  correlationId?: string | null;
  severity: string;
  payload: Record<string, unknown>;
  occurredAt?: string | null;
}

export interface SpecRuntimeSummaryResponse {
  activeDeploymentCount: number;
  deploymentCount: number;
  packageCount: number;
  latestEvents: SpecRuntimeEventSummary[];
}

export interface SpecRuntimeEvaluationSettings {
  enabled: boolean;
  dailyReportTime: string;
  weeklyReportDay: string;
  monthlyReportDay: string;
  llmEnabled: boolean;
  minPaperTradesForJudgement: number;
  driftThresholds: {
    tradeCountDeviationWarning: number;
    winRateDeviationWarning: number;
    profitFactorDeviationWarning: number;
    slippageDeviationWarning: number;
    maxDrawdownWarningMultiplier: number;
  };
  baseline: {
    requireBacktestBaseline: boolean;
    allowManualBaseline: boolean;
  };
}

export interface SpecRuntimeBaseline {
  baselineId: string;
  deploymentId?: number | null;
  packageId?: string | null;
  versionId?: string | null;
  workflowId?: string | null;
  backtestRunId?: string | null;
  sourceId?: string | null;
  baseline: Record<string, unknown>;
  importedAt?: string | null;
}

export interface SpecRuntimeBaselinePayload {
  packageId?: string | null;
  versionId?: string | null;
  workflowId?: string | null;
  backtestRunId?: string | null;
  sourceId?: string | null;
  baseline: Record<string, unknown>;
}

export interface SpecRuntimeEvaluationReportSummary {
  reportId: string;
  deploymentId?: number | null;
  packageId?: string | null;
  versionId?: string | null;
  periodType: string;
  periodStart: string;
  periodEnd: string;
  recommendation: string;
  driftType?: string | null;
  llmLogId?: string | null;
  report: Record<string, unknown>;
  createdAt?: string | null;
}

export interface SpecRuntimeDriftResponse {
  deploymentId: number;
  driftType: string;
  summary: string;
  details: Record<string, unknown>;
}

export interface SpecRuntimeRecommendationResponse {
  deploymentId: number;
  recommendation: string;
  summary: string;
  report?: SpecRuntimeEvaluationReportSummary | null;
}

export type SpecRuntimeReportPeriod = 'daily' | 'weekly' | 'monthly';

export interface SpecRuntimePeriodReportListItem {
  reportId: string;
  periodType: SpecRuntimeReportPeriod | string;
  periodLabel?: string | null;
  status: string;
  dataStatus: string;
  tradeCount: number;
  strategyCount: number;
  netPnl: number;
  finalRecommendation?: string | null;
  llmStatus?: string | null;
  llmLogId?: string | null;
  period: Record<string, unknown>;
  strategies?: Array<Record<string, unknown>>;
  executionQuality?: Record<string, unknown>;
  createdAt?: string | null;
}

export interface SpecRuntimeReportCatalogItem {
  id: string;
  reportId: string;
  category: 'spec_runtime' | 'spec_evaluation' | 'daily_execution_quality' | 'weekly_execution_trend' | string;
  detailType: 'period' | 'evaluation' | string;
  periodType: SpecRuntimeReportPeriod | string;
  periodLabel?: string | null;
  title: string;
  subtitle?: string | null;
  metric?: string | null;
  createdAt?: string | null;
  strategyNames: string[];
}

export interface SpecRuntimeReportCatalogResponse {
  items: SpecRuntimeReportCatalogItem[];
  total: number;
  limit: number;
  offset: number;
  strategies: string[];
}

export interface SpecRuntimePeriodReportSummary {
  reportId?: string | null;
  schemaVersion: string;
  periodType: SpecRuntimeReportPeriod | string;
  period: Record<string, unknown>;
  periodLabel?: string | null;
  status: string;
  dataStatus: string;
  tradeCount: number;
  strategyCount: number;
  netPnl: number;
  finalRecommendation?: string | null;
  llmStatus?: string | null;
  llmLogId?: string | null;
  overall: Record<string, unknown>;
  strategies: Array<Record<string, unknown>>;
  comparison: Record<string, unknown>;
  localAnalysis: Record<string, unknown>;
  llmEvaluation: Record<string, unknown>;
  appendix: Record<string, unknown>;
  skipReason?: string | null;
  createdAt?: string | null;
}

export interface SpecRuntimePeriodReportPreview {
  periodType: SpecRuntimeReportPeriod | string;
  period: Record<string, unknown>;
  dataStatus: string;
  tradeCount: number;
  strategyCount: number;
  availableDeploymentIds: number[];
}

export interface SpecRuntimeManualLlmEvaluationPayload {
  summary: string;
  driftExplanation?: string | null;
  periodicPattern?: string | null;
  riskWarnings: string[];
  manualActionSuggestions: string[];
  recommendation: 'keep' | 'pause' | 'optimize' | 'retire' | 'observe';
  confidenceScore: number;
}

export interface SpecRuntimeReportTaskRun {
  runId: string;
  triggerType: string;
  status: string;
  startedAt?: string | null;
  completedAt?: string | null;
  generatedCount: number;
  skippedCount: number;
  errorCount: number;
  llmLogIds: string[];
  details: Record<string, unknown>;
  createdAt?: string | null;
}

export interface SpecRuntimeRuleIssue {
  severity: 'error' | 'warning';
  path: string;
  message: string;
}

export interface SpecRiskEESpecPayload {
  riskManagementSpec?: Record<string, unknown> | null;
  exitEngineSpec?: Record<string, unknown> | null;
}

export interface SpecRiskEEValidationResponse {
  ok: boolean;
  issues: SpecRuntimeRuleIssue[];
}

export interface SpecRuntimeRuleDisplaySection {
  title: string;
  status: string;
  lines: string[];
}

export interface SpecRiskEditableFields {
  riskSpecId?: string | null;
  mode?: string | null;
  maxRiskPerTrade?: number | null;
  dailyMaxLoss?: number | null;
}

export interface SpecEEEditableFields {
  eeSpecId?: string | null;
  timeframe?: string | null;
  hardStopValue?: number | null;
  takeProfitRR?: number | null;
  breakEvenMonitorTimeframe?: string | null;
  trailingMonitorTimeframe?: string | null;
}

export interface SpecRiskEEEditablePayload {
  risk: SpecRiskEditableFields;
  ee: SpecEEEditableFields;
  thresholds?: Array<{
    key: string; value: number; section?: 'risk' | 'ee'; rule?: string;
    parameter?: string; unit?: string; minimum?: number | null; exclusiveMinimum?: boolean; integer?: boolean;
  }>;
}

export interface SpecRiskEESummaryResponse {
  deploymentId: number;
  deploymentVersion: number;
  versionId: number;
  specHash?: string | null;
  source: 'base_spec' | 'deployment_overlay';
  supportsHotReload: boolean;
  requiresDeploymentUpdate: boolean;
  display: Record<string, SpecRuntimeRuleDisplaySection>;
  editable: SpecRiskEEEditablePayload;
  validation: SpecRiskEEValidationResponse;
  upgradeGuidance?: SpecUpgradeGuidance | null;
}

export interface SpecRiskEEApplyResponse {
  deployment: SpecDeploymentSummary;
  summary: SpecRiskEESummaryResponse;
}

export interface SpecPerformanceSummaryResponse {
  packageCount: number;
  versionCount: number;
  deploymentCount: number;
  activeDeploymentCount: number;
  totalRealizedPnl: number | null;
  totalUnrealizedPnl: number | null;
  totalTradeCount: number;
  quality?: { status: string; issues: Array<{ code: string }>; metricStatus?: string };
  reportingScope?: { policy: string; hasMatchedTrades: boolean; excludedExecutionCount?: number } | null;
}

export interface SpecDeploymentPerformanceSummary {
  deploymentId: number;
  packageId: number;
  versionId: number;
  packageKey: string;
  packageName: string;
  versionLabel: string;
  status: string;
  symbol?: string | null;
  runId?: string | null;
  netPnl: number | null;
  realizedPnl: number | null;
  unrealizedPnl: number | null;
  commission: number | null;
  tradeCount: number;
  filledOrderCount: number;
  winRate?: number | null;
  profitFactor?: number | null;
  maxDrawdown?: number | null;
  sharpe?: number | null;
  openPositionGroupCount: number;
  closedPositionGroupCount: number;
  lastHeartbeatAt?: string | null;
  ledgerRevision?: string | null;
  calculationVersion?: string | null;
  quality?: { status: string; issues: Array<{ code: string }> };
  updatedAt?: string | null;
  reportingScope?: { policy: string; hasMatchedTrades: boolean; excludedExecutionCount?: number } | null;
}

export interface SpecDeploymentPerformanceRangeSummary {
  deploymentCount: number;
  activeDeploymentCount: number;
  totalNetPnl: number | null;
  totalRealizedPnl: number | null;
  totalUnrealizedPnl: number | null;
  totalCommission: number | null;
  totalTradeCount: number;
  totalFilledOrderCount: number;
  quality?: { status: string; issues: Array<{ code: string }>; metricStatus?: string };
  reportingScope?: { policy: string; hasMatchedTrades: boolean; excludedExecutionCount?: number } | null;
}

export interface SpecPerformanceDayPoint {
  date: string;
  realizedPnl: number | null;
  unrealizedPnl: number | null;
  netPnl: number | null;
  tradeCount: number;
}

export interface SpecPerformanceOrderSummary {
  orderId: number;
  positionGroupId?: number | null;
  symbol: string;
  side?: string | null;
  status?: string | null;
  quantity?: number | null;
  filledQuantity?: number | null;
  avgFillPrice?: number | null;
  realizedPnl?: number | null;
  unrealizedPnl?: number | null;
  commission?: number | null;
  intentType?: string | null;
  intentId?: string | null;
  signalNodeId?: string | null;
  correlationId?: string | null;
  executedAt?: string | null;
  ledgerRevision?: string | null;
  calculationVersion?: string | null;
  quality?: { status: string; issues: Array<{ code: string }> };
  updatedAt?: string | null;
  metadata: Record<string, unknown>;
}

export interface SpecPositionGroupSummary {
  positionGroupId: number;
  groupKey?: string | null;
  symbol: string;
  status: string;
  netQuantity?: number | null;
  realizedPnl?: number | null;
  unrealizedPnl?: number | null;
  openedAt?: string | null;
  closedAt?: string | null;
  metadata: Record<string, unknown>;
}

export interface SpecCurrentPosition {
  positionId: string;
  ownerId: string;
  deploymentId: number;
  symbol: string;
  side: 'LONG' | 'SHORT';
  quantity: string;
  avgCost: string;
  openedAt: string;
  issues: string[];
}

export interface SpecPerformanceDetailResponse {
  scope: string;
  packageId?: number | null;
  versionId?: number | null;
  deploymentId?: number | null;
  packageKey?: string | null;
  packageName?: string | null;
  versionLabel?: string | null;
  deploymentStatus?: string | null;
  realizedPnl: number;
  unrealizedPnl: number;
  commission: number;
  netPnl: number;
  tradeCount: number;
  filledOrderCount: number;
  winRate?: number | null;
  profitFactor?: number | null;
  maxDrawdown?: number | null;
  sharpe?: number | null;
  openPositionGroupCount: number;
  closedPositionGroupCount: number;
  byDay: SpecPerformanceDayPoint[];
  recentOrders: SpecPerformanceOrderSummary[];
  /** Historical groups, never the current inventory projection. */
  positionGroups: SpecPositionGroupSummary[];
  currentPositions?: SpecCurrentPosition[] | null;
  currentPositionsQuality?: { status: 'AVAILABLE' | 'UNAVAILABLE'; code?: string };
  rangeStart?: string | null;
  rangeEnd?: string | null;
  ordersPage: number;
  ordersPageSize: number;
  ordersTotal: number;
  updatedAt?: string | null;
  quality?: { status: string; issues: Array<{ code: string }>; metricStatus?: string };
  reportingScope?: { policy: string; hasMatchedTrades: boolean; excludedExecutionCount?: number } | null;
}

interface SpecPackageListResponse {
  items: SpecPackageSummary[];
}

interface SpecUpdateCheckResponse {
  items: SpecUpdateCheckItem[];
}

interface SpecCloudWorkflowListResponse {
  items: SpecCloudWorkflowSummary[];
}

interface SpecDeploymentListResponse {
  items: SpecDeploymentSummary[];
}

interface SpecRuntimeEventListResponse {
  items: SpecRuntimeEventSummary[];
}

export interface SpecRuntimeLogGroupsResponse {
  subscription: SpecRuntimeEventSummary[];
  processing: SpecRuntimeEventSummary[];
  signal: SpecRuntimeEventSummary[];
  risk: SpecRuntimeEventSummary[];
  order: SpecRuntimeEventSummary[];
}

export interface SpecDeploymentDetailResponse {
  deployment: SpecDeploymentSummary;
  runtimeLogGroups: SpecRuntimeLogGroupsResponse;
  performance: SpecPerformanceDetailResponse;
  performanceError?: { status: number; detail: unknown };
  byDayPerformance: SpecPerformanceDetailResponse;
  riskEESummary: SpecRiskEESummaryResponse;
  bundle: SpecBundle;
}

export interface MlStrategyArtifactSummary {
  role: string;
  artifactType: string;
  schemaVersion: string;
  contentHash: string;
}

export interface MlStrategyDeploymentOverview {
  deployment: SpecDeploymentSummary;
  modelStrategyId: string;
  researchRunId: string;
  decisionContract: 'CANDIDATE_FILTER' | 'SIGNAL_SCORE' | 'TARGET_POSITION';
  researchTrack: 'SUPERVISED_TABULAR' | 'SUPERVISED_SEQUENCE' | 'OFFLINE_RL';
  packageStage: 'SHADOW_CANDIDATE' | 'PAPER_CANDIDATE' | 'RELEASED';
  executionMode: 'SHADOW' | 'PAPER';
  packageHash: string;
  quarantineStatus: 'VERIFIED' | 'BLOCKED';
  activation: {
    activeVersionId?: number | null;
    activePackageHash?: string | null;
    rollbackVersionId?: number | null;
    rollbackPackageHash?: string | null;
    switchedAt?: string | null;
  };
  observationThresholds: MlObservationGateThresholds;
  paperThresholds?: {
    minimumSessions: number;
    minimumDecisions: number;
    minimumOrdersSubmitted: number;
    maximumAbsPosition: number;
    maximumOrderRejectRate: number;
    maximumRuntimeErrors: number;
  } | null;
  runtime: {
    runtimeId: string;
    contractVersion: string;
    imageDigest: string;
    sourceRevision: string;
    supportedContracts: string[];
    isolation: 'container';
    networkExposure: 'internal-only';
    health: string;
    attestation?: Record<string, unknown> | null;
  };
  upstreamStrategy?: Record<string, unknown> | null;
  artifacts: MlStrategyArtifactSummary[];
  authorityBoundaries: string[];
}

export interface MlObservationGateThresholds {
  minimumSessions: number;
  minimumDecisions: number;
  maximumMissingRate: number;
  maximumErrorRate: number;
  maximumP95LatencyMs: number;
  requireZeroOrders?: true;
}

export interface MlObservationReportEnvelope {
  report: {
    schemaVersion: 'ml-observation-report.v1';
    reportId: string;
    modelStrategyId: string;
    researchRunId: string;
    deploymentId: number;
    packageHash: string;
    protocolHash: string;
    evidenceHash: string;
    gatePassed: boolean;
    sealedAt: string;
    metrics: Record<string, unknown>;
    thresholds: MlObservationGateThresholds;
    [key: string]: unknown;
  };
  signature: {
    algorithm: 'HMAC-SHA256';
    keyId: string;
    value: string;
  };
}

export interface MlPaperReportEnvelope {
  report: {
    schemaVersion: 'ml-offline-rl-paper-report.v1';
    reportId: string;
    modelStrategyId: string;
    researchRunId: string;
    deploymentId: number;
    candidatePackageHash: string;
    shadowReportHash: string;
    protocolHash: string;
    evidenceHash: string;
    gatePassed: boolean;
    sealedAt: string;
    metrics: Record<string, unknown>;
    [key: string]: unknown;
  };
  signature: { algorithm: 'HMAC-SHA256'; keyId: string; value: string };
}

interface SpecDeploymentPerformanceListResponse {
  items: SpecDeploymentPerformanceSummary[];
  summary: SpecDeploymentPerformanceRangeSummary;
}

interface InstallUpdateResponse {
  ok: boolean;
  package: SpecPackageSummary;
  version: SpecVersionSummary;
  importResult: SpecImportResponse;
}

export interface SpecBundleSaveResponse {
  ok: boolean;
  package: SpecPackageSummary;
  version: SpecVersionSummary;
  importResult: SpecImportResponse;
}

export interface SpecImportResponse {
  ok: boolean;
  accepted: boolean;
  summary: {
    packageKey: string;
    versionLabel: string;
    schemaVersion?: string;
    specHash?: string;
    workflowName?: string | null;
    compatibilityReportCount?: number;
  };
  issues: Array<{
    severity: 'error' | 'warning';
    path: string;
    message: string;
  }>;
}

type RequestInitWithJson = RequestInit & {
  body?: BodyInit | null;
};

export class SpecApiError extends Error {
  status: number;
  detail?: unknown;

  constructor(message: string, status: number, detail?: unknown) {
    super(message);
    this.name = 'SpecApiError';
    this.status = status;
    this.detail = detail;
  }
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

export const parseSpecUpgradeGuidance = (detail: unknown): SpecUpgradeGuidance | null => {
  const record = asRecord(detail);
  if (
    record?.schemaVersion !== 'spec-upgrade-guidance.v1'
    || record.code !== 'spec_upgrade_required'
    || typeof record.message !== 'string'
    || typeof record.messageZh !== 'string'
    || !Array.isArray(record.steps)
  ) {
    return null;
  }
  const steps = record.steps.flatMap((value): SpecUpgradeStep[] => {
    const step = asRecord(value);
    if (
      !step
      || typeof step.stepId !== 'string'
      || typeof step.title !== 'string'
      || typeof step.titleZh !== 'string'
      || typeof step.description !== 'string'
      || typeof step.descriptionZh !== 'string'
    ) {
      return [];
    }
    return [step as unknown as SpecUpgradeStep];
  });
  if (!steps.length) return null;
  return { ...(record as unknown as SpecUpgradeGuidance), steps };
};

export const formatSpecApiErrorDetail = (detail: unknown): string => {
  if (typeof detail === 'string') return detail;
  const record = asRecord(detail);
  if (!record) return '';
  for (const candidate of [record.message, record.detail, record.error, record.code]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  try {
    return JSON.stringify(detail);
  } catch {
    return '';
  }
};

export const isSpecCloudAuthRequiredError = (error: unknown): boolean => {
  if (error instanceof SpecApiError) {
    return error.status === 401 || error.detail === 'cloud_auth_required';
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  return message.includes('cloud_auth_required');
};

const buildHeaders = (token: string, contentType = true): HeadersInit => {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`
  };
  if (contentType) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
};

const requestJson = async <T>(path: string, token: string, init: RequestInitWithJson = {}, coalesce = true): Promise<T> => {
  const shouldSetContentType = !(init.body instanceof FormData) && (init.body !== undefined || init.method === 'POST' || init.method === 'PUT');
  const url = resolveRequestUrl(path);
  const execute = async (): Promise<T> => {
    const response = await fetch(url, {
      ...init,
      headers: {
        ...buildHeaders(token, shouldSetContentType),
        ...(init.headers ?? {})
      },
      credentials: 'include'
    });

    if (!response.ok) {
      let message = `SPEC request failed: ${response.status}`;
      let detail: unknown;
      try {
        const payload = (await response.json()) as { detail?: unknown };
        if (payload && Object.prototype.hasOwnProperty.call(payload, 'detail')) {
          detail = payload.detail;
          message = formatSpecApiErrorDetail(detail) || message;
        }
      } catch {
        // ignore malformed error payloads
      }
      throw new SpecApiError(message, response.status, detail);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  };

  if (coalesce && isCoalescableGetRequest(init)) {
    return coalesceGetJsonRequest<T>(buildGetRequestCoalesceKey(url, token), execute);
  }
  return execute();
};

export const fetchSpecPackages = async (token: string, signal?: AbortSignal): Promise<SpecPackageSummary[]> => {
  // A cancelable editor read must not reuse a previous editor's pending request.
  const payload = await requestJson<SpecPackageListResponse>('/specs/packages', token, { method: 'GET', signal }, !signal);
  return payload.items;
};

export const fetchSpecCloudWorkflows = async (token: string): Promise<SpecCloudWorkflowSummary[]> => {
  const payload = await requestJson<SpecCloudWorkflowListResponse>('/specs/cloud/workflows', token, { method: 'GET' });
  return payload.items;
};

export const importSpecCloudWorkflow = async (
  token: string,
  request: {
    workflowId: string;
    overwriteExisting?: boolean;
    acknowledgeAdapterCompatibility?: boolean;
  }
): Promise<SpecBundleSaveResponse> =>
  requestJson<SpecBundleSaveResponse>('/specs/cloud/workflows/import', token, {
    method: 'POST',
    body: JSON.stringify(request)
  });

export const fetchSpecPackageDetail = async (token: string, packageId: number): Promise<SpecPackageDetailResponse> =>
  requestJson<SpecPackageDetailResponse>(`/specs/packages/${packageId}`, token, { method: 'GET' });

export const fetchSpecVersionRiskEEEditable = async (
  token: string,
  versionId: number
): Promise<SpecRiskEEEditablePayload> =>
  requestJson<SpecRiskEEEditablePayload>(
    `/specs/versions/${versionId}/risk-ee/editable`,
    token,
    { method: 'GET' }
  );

export const resolveSpecVersionRiskEEEditable = async (
  token: string,
  versionId: number,
  editable: SpecRiskEEEditablePayload
): Promise<SpecRiskEESpecPayload> =>
  requestJson<SpecRiskEESpecPayload>(
    `/specs/versions/${versionId}/risk-ee/editable/resolve`,
    token,
    { method: 'POST', body: JSON.stringify(editable) }
  );

export const deleteSpecPackage = async (token: string, packageId: number): Promise<void> =>
  requestJson<void>(`/specs/packages/${packageId}`, token, { method: 'DELETE' });

export const createSpecPackageFromSpec = async (
  token: string,
  request: {
    packageKey: string;
    versionLabel: string;
    name: string;
    description?: string | null;
    tags?: string[];
    releaseNotes?: string | null;
    normalizedSpec: SpecStrategyDocument;
    compiledSpec?: Record<string, unknown>;
    uiLayout?: Record<string, unknown>;
    compileDiagnostics?: Record<string, unknown>;
    simulationSummary?: Record<string, unknown>;
    overwriteExisting?: boolean;
  }
): Promise<SpecBundleSaveResponse> =>
  requestJson<SpecBundleSaveResponse>('/specs/packages/from-spec', token, {
    method: 'POST',
    body: JSON.stringify(request)
  });

export const importSpecBundle = async (
  token: string,
  bundle: SpecBundle,
  source: 'manual_upload' | 'cloud_release' | 'inline_json' | 'local_user' = 'inline_json',
  overwriteExisting = false
): Promise<SpecImportResponse> =>
  requestJson<SpecImportResponse>(
    '/specs/packages/import',
    token,
    {
    method: 'POST',
    body: JSON.stringify({
      bundle,
      source,
      overwriteExisting
    })
    }
  );

export const importSpecBundleFile = async (
  token: string,
  file: File,
  overwriteExisting = false,
  source: 'manual_upload' | 'cloud_release' | 'inline_json' | 'local_user' = 'manual_upload'
): Promise<SpecImportResponse> => {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('source', source);
  formData.append('overwriteExisting', overwriteExisting ? 'true' : 'false');
  return requestJson<SpecImportResponse>('/specs/packages/import', token, {
    method: 'POST',
    body: formData,
    headers: {}
  });
};

export const checkSpecPackageUpdates = async (
  token: string,
  packageId: number,
  channel?: string
): Promise<SpecUpdateCheckItem[]> => {
  const params = new URLSearchParams();
  if (channel?.trim()) {
    params.set('channel', channel.trim());
  }
  const payload = await requestJson<SpecUpdateCheckResponse>(
    `/specs/packages/${packageId}/updates?${params.toString()}`,
    token,
    { method: 'GET' }
  );
  return payload.items;
};

export const installSpecPackageUpdate = async (
  token: string,
  packageId: number,
  request: {
    targetVersionLabel?: string;
    channel?: string;
    overwriteExisting?: boolean;
  }
): Promise<InstallUpdateResponse> =>
  requestJson<InstallUpdateResponse>(`/specs/packages/${packageId}/install-update`, token, {
    method: 'POST',
    body: JSON.stringify(request)
  });

export const fetchSpecDeployments = async (token: string): Promise<SpecDeploymentSummary[]> => {
  const payload = await requestJson<SpecDeploymentListResponse>('/specs/deployments', token, { method: 'GET' });
  return (Array.isArray(payload.items) ? payload.items : [])
    .map(mapSpecDeploymentSummary)
    .filter((item): item is SpecDeploymentSummary => item !== null);
};

// Carry only diagnostic codes into summaries, never raw ledger/account details.
export function dailyMetricsIssueCodes(quality: unknown): string[] {
  if (!isRecord(quality) || !Array.isArray(quality.issues)) return [];
  return [...new Set(quality.issues.flatMap(issue =>
    isRecord(issue) && typeof issue.code === 'string' && /^[A-Z][A-Z0-9_]{0,99}$/.test(issue.code)
      ? [issue.code] : []))];
}

export const fetchSpecDeploymentDailyMetrics = async (
  token: string,
  deploymentIds: number[]
): Promise<SpecDeploymentDailyMetrics[]> => {
  const ids = Array.from(new Set(deploymentIds.filter((value) => Number.isInteger(value) && value > 0)));
  if (ids.length === 0) {
    return [];
  }
  const params = new URLSearchParams();
  ids.forEach((deploymentId) => params.append('deployment_ids', String(deploymentId)));
  const payload = await requestJson<{ items?: unknown; tradingDate?: string }>(
    `/orders/spec-daily-metrics?${params.toString()}`,
    token,
    { method: 'GET' }
  );
  if (!Array.isArray(payload.items)) {
    return [];
  }
  return payload.items.flatMap((item): SpecDeploymentDailyMetrics[] => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return [];
    }
    const record = item as Record<string, unknown>;
    const deploymentId = Number(record.deploymentId);
    const dailyPnl = record.dailyPnl == null ? null : Number(record.dailyPnl);
    const quality = record.quality as {status?: string} | undefined;
    const dailyTrades = record.dailyTrades == null || quality?.status === 'INCOMPLETE' ? null : Number(record.dailyTrades);
    return Number.isInteger(deploymentId) && deploymentId > 0 && (dailyPnl === null || Number.isFinite(dailyPnl)) && (dailyTrades === null || Number.isFinite(dailyTrades))
      ? [{ deploymentId, dailyPnl, dailyTrades: dailyTrades === null ? null : Math.round(dailyTrades), qualityIssueCodes: dailyMetricsIssueCodes(record.quality), ...(payload.tradingDate ? {tradingDate:payload.tradingDate} : {}) }]
      : [];
  });
};

export const fetchSpecDeployment = async (token: string, deploymentId: number): Promise<SpecDeploymentSummary> =>
  requestJson<SpecDeploymentSummary>(`/specs/deployments/${deploymentId}`, token, { method: 'GET' });

export const fetchMlSpecDeploymentOverview = async (
  token: string,
  deploymentId: number
): Promise<MlStrategyDeploymentOverview> =>
  requestJson<MlStrategyDeploymentOverview>(
    `/specs/deployments/${deploymentId}/ml/overview`,
    token,
    { method: 'GET' }
  );

export const sealMlSpecObservationReport = async (
  token: string,
  deploymentId: number,
  researchRunId: string
): Promise<MlObservationReportEnvelope> => {
  const payload = await requestJson<{ envelope: MlObservationReportEnvelope }>(
    `/specs/deployments/${deploymentId}/ml/observation-report:seal`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({ researchRunId })
    }
  );
  return payload.envelope;
};

export const sealMlSpecPaperReport = async (
  token: string,
  deploymentId: number,
  researchRunId: string
): Promise<MlPaperReportEnvelope> => {
  const payload = await requestJson<{ envelope: MlPaperReportEnvelope }>(
    `/specs/deployments/${deploymentId}/ml/paper-report:seal`,
    token,
    { method: 'POST', body: JSON.stringify({ researchRunId }) }
  );
  return payload.envelope;
};

export type DeploymentViewSection = 'overview' | 'trades' | 'performance' | 'events' | 'configuration';
export const fetchSpecDeploymentView = async (token: string, deploymentId: number,
  section: DeploymentViewSection,
  options: {startTime?: string | null; endTime?: string | null; ordersPage?: number} = {}
): Promise<Pick<SpecDeploymentDetailResponse, 'deployment'> & Partial<Omit<SpecDeploymentDetailResponse, 'deployment'>>> => {
  const params = new URLSearchParams({section, orders_page_size: '10'});
  if (options.startTime) params.set('start_time', options.startTime);
  if (options.endTime) params.set('end_time', options.endTime);
  if (options.ordersPage) params.set('orders_page', String(options.ordersPage));
  const value = await requestJson<Pick<SpecDeploymentDetailResponse, 'deployment'> & Partial<Omit<SpecDeploymentDetailResponse, 'deployment'>>>(
    `/specs/deployments/${deploymentId}/view?${params}`, token, {method: 'GET'});
  if (value.performance) value.performance = {...value.performance, byDay: value.performance.byDay ?? [], recentOrders: value.performance.recentOrders ?? [], positionGroups: value.performance.positionGroups ?? []};
  return value;
};

export const fetchSpecDeploymentDetail = async (
  token: string,
  deploymentId: number,
  options: {
    startTime?: string | null;
    endTime?: string | null;
    ordersPage?: number;
    ordersPageSize?: number;
    runtimeLogLimit?: number;
  } = {}
): Promise<SpecDeploymentDetailResponse> => {
  const params = new URLSearchParams();
  if (options.startTime) {
    params.set('start_time', options.startTime);
  }
  if (options.endTime) {
    params.set('end_time', options.endTime);
  }
  if (options.ordersPage != null) {
    params.set('orders_page', String(options.ordersPage));
  }
  if (options.ordersPageSize != null) {
    params.set('orders_page_size', String(options.ordersPageSize));
  }
  if (options.runtimeLogLimit != null) {
    params.set('runtime_log_limit', String(options.runtimeLogLimit));
  }
  const query = params.toString();
  return requestJson<SpecDeploymentDetailResponse>(
    query ? `/specs/deployments/${deploymentId}/detail?${query}` : `/specs/deployments/${deploymentId}/detail`,
    token,
    { method: 'GET' }
  );
};

export const deleteSpecDeployment = async (token: string, deploymentId: number): Promise<void> =>
  requestJson<void>(`/specs/deployments/${deploymentId}`, token, { method: 'DELETE' });

export const updateSpecDeployment = async (
  token: string,
  deploymentId: number,
  request: {
    versionId?: number | null;
    runtimeProfileKey?: string | null;
    symbolOverride?: string | null;
    runtimeOverride?: Record<string, unknown> | null;
    expectedDeploymentVersion?: number | null;
    expectedSpecHash?: string | null;
  }
): Promise<SpecDeploymentSummary> =>
  requestJson<SpecDeploymentSummary>(`/specs/deployments/${deploymentId}`, token, {
    method: 'PUT',
    body: JSON.stringify(request)
  });

export const rollbackMlSpecDeployment = async (
  token: string,
  deploymentId: number,
  expectedDeploymentVersion: number
): Promise<SpecDeploymentSummary> =>
  requestJson<SpecDeploymentSummary>(`/specs/deployments/${deploymentId}/ml/rollback`, token, {
    method: 'POST',
    body: JSON.stringify({ expectedDeploymentVersion })
  });

export const createSpecDeployment = async (
  token: string,
  request: {
    packageId: number;
    versionId: number;
    runtimeProfileKey: string;
    symbolOverride?: string | null;
    runtimeOverride?: Record<string, unknown>;
    deploymentType?: 'FIXED_SYMBOL' | 'SCREENER_ONE_SHOT';
    screenerBinding?: {
      screenerId: string;
      screenerRevision: number;
      selectionPolicy: 'FIRST_QUALIFIED' | 'BEST_RANKED';
      deadlineAt?: string | null;
    };
  }
): Promise<SpecDeploymentSummary> =>
  requestJson<SpecDeploymentSummary>('/specs/deployments', token, {
    method: 'POST',
    body: JSON.stringify(request)
  });

export const startSpecDeployment = async (token: string, deploymentId: number): Promise<SpecDeploymentSummary> => {
  await requestJson<SpecDeploymentStartResponse>(`/specs/deployments/${deploymentId}/start`, token, { method: 'POST' });
  return fetchSpecDeployment(token, deploymentId);
};

export const stopSpecDeployment = async (token: string, deploymentId: number): Promise<SpecDeploymentSummary> =>
  requestJson<SpecDeploymentSummary>(`/specs/deployments/${deploymentId}/stop`, token, { method: 'POST' });

export const setSpecDeploymentEntriesPaused = (
  token: string, deployment: SpecDeploymentSummary, paused: boolean
): Promise<SpecDeploymentSummary> => requestJson<SpecDeploymentSummary>(
  `/specs/deployments/${deployment.deploymentId}/entries`, token, {
    method: 'POST',
    body: JSON.stringify({ paused, expectedDeploymentVersion: deployment.deploymentVersion })
  }
);

export const fetchSpecRiskEESummary = async (
  token: string,
  deploymentId: number
): Promise<SpecRiskEESummaryResponse> =>
  requestJson<SpecRiskEESummaryResponse>(`/specs/deployments/${deploymentId}/risk-ee/summary`, token, { method: 'GET' });

export const validateSpecRiskEEOverlay = async (
  token: string,
  deploymentId: number,
  payload: SpecRiskEESpecPayload & { note?: string | null }
): Promise<SpecRiskEEValidationResponse> =>
  requestJson<SpecRiskEEValidationResponse>(`/specs/deployments/${deploymentId}/risk-ee/validate`, token, {
    method: 'POST',
    body: JSON.stringify(payload)
  });

export const applySpecRiskEEOverlay = async (
  token: string,
  deploymentId: number,
  payload: SpecRiskEESpecPayload & { note?: string | null }
): Promise<SpecRiskEEApplyResponse> =>
  requestJson<SpecRiskEEApplyResponse>(`/specs/deployments/${deploymentId}/risk-ee/apply`, token, {
    method: 'POST',
    body: JSON.stringify(payload)
  });

export const applySpecRiskEEEditable = async (
  token: string,
  deploymentId: number,
  payload: { kind: 'risk' | 'ee'; editable: SpecRiskEEEditablePayload; note?: string | null }
): Promise<SpecRiskEEApplyResponse> =>
  requestJson<SpecRiskEEApplyResponse>(`/specs/deployments/${deploymentId}/risk-ee/editable/apply`, token, {
    method: 'POST',
    body: JSON.stringify(payload)
  });

export const fetchSpecRuntimeEvents = async (
  token: string,
  options: { deploymentId?: number | null; eventType?: string | null; limit?: number } = {}
): Promise<SpecRuntimeEventSummary[]> => {
  const params = new URLSearchParams();
  if (options.deploymentId != null) {
    params.set('deployment_id', String(options.deploymentId));
  }
  if (options.eventType) {
    params.set('event_type', options.eventType);
  }
  if (options.limit != null) {
    params.set('limit', String(options.limit));
  }
  const path = params.size > 0 ? `/specs/runtime/events?${params.toString()}` : '/specs/runtime/events';
  const payload = await requestJson<SpecRuntimeEventListResponse>(path, token, { method: 'GET' });
  return payload.items;
};

export type SpecWorkspaceEvent = Pick<SpecRuntimeEventSummary,'id'|'deploymentId'|'eventName'|'severity'|'occurredAt'>;
export const fetchSpecWorkspaceEvents = async (token:string, deploymentId?:number, limit=20):Promise<SpecWorkspaceEvent[]> => {
  const params=new URLSearchParams({view:'workspace',limit:String(limit)});
  if(deploymentId!=null)params.set('deployment_id',String(deploymentId));
  const response=await requestJson<{items:SpecWorkspaceEvent[]}>(`/specs/runtime/events?${params}`,token,{method:'GET'});
  return response.items;
};

export const fetchSpecRuntimeLogGroups = async (
  token: string,
  deploymentId: number,
  limit = 4
): Promise<SpecRuntimeLogGroupsResponse> =>
  requestJson<SpecRuntimeLogGroupsResponse>(
    `/specs/deployments/${deploymentId}/runtime-log-groups?limit=${encodeURIComponent(String(limit))}`,
    token,
    { method: 'GET' }
  );

export const fetchSpecRuntimeSummary = async (token: string): Promise<SpecRuntimeSummaryResponse> =>
  requestJson<SpecRuntimeSummaryResponse>('/specs/runtime/summary', token, { method: 'GET' });

export const fetchSpecPerformanceSummary = async (token: string): Promise<SpecPerformanceSummaryResponse> =>
  requestJson<SpecPerformanceSummaryResponse>('/specs/performance/summary', token, { method: 'GET' }, false);

export const fetchSpecDeploymentPerformanceList = async (
  token: string,
  options: { startTime?: string | null; endTime?: string | null; scopeKind?: "package" | "deployment" } = {}
): Promise<SpecDeploymentPerformanceListResponse> => {
  const params = new URLSearchParams();
  if (options.scopeKind) params.set("scope_kind", options.scopeKind);
  if (options.startTime) {
    params.set('start_time', options.startTime);
  }
  if (options.endTime) {
    params.set('end_time', options.endTime);
  }
  const payload = await requestJson<SpecDeploymentPerformanceListResponse>(
    params.size > 0 ? `/specs/performance/deployments?${params.toString()}` : '/specs/performance/deployments',
    token,
    { method: 'GET' },
    false // Account/profile may change while an identical URL is in flight.
  );
  return payload;
};

export const fetchSpecDeploymentPerformance = async (
  token: string,
  deploymentId: number,
  options: {
    startTime?: string | null;
    endTime?: string | null;
    ordersPage?: number;
    ordersPageSize?: number;
  } = {}
): Promise<SpecPerformanceDetailResponse> =>
  {
    const params = new URLSearchParams();
    if (options.startTime) {
      params.set('start_time', options.startTime);
    }
    if (options.endTime) {
      params.set('end_time', options.endTime);
    }
    if (options.ordersPage != null) {
      params.set('orders_page', String(options.ordersPage));
    }
    if (options.ordersPageSize != null) {
      params.set('orders_page_size', String(options.ordersPageSize));
    }
    const path =
      params.size > 0
        ? `/specs/deployments/${deploymentId}/performance?${params.toString()}`
        : `/specs/deployments/${deploymentId}/performance`;
    return requestJson<SpecPerformanceDetailResponse>(path, token, {
      method: 'GET'
    }, false);
  };

export const fetchSpecPackagePerformance = async (
  token: string,
  packageId: number,
  options: { startTime?: string | null; endTime?: string | null } = {}
): Promise<SpecPerformanceDetailResponse> => {
  const params = new URLSearchParams();
  if (options.startTime) params.set('start_time', options.startTime);
  if (options.endTime) params.set('end_time', options.endTime);
  params.set('orders_page_size', '1');
  const suffix = params.size > 0 ? `?${params.toString()}` : '';
  return requestJson<SpecPerformanceDetailResponse>(
    `/specs/packages/${packageId}/performance${suffix}`,
    token,
    { method: 'GET' },
    false
  );
};

export const fetchSpecRuntimeEvaluationSettings = async (
  token: string
): Promise<{ settings: SpecRuntimeEvaluationSettings; updatedAt?: string | null }> =>
  requestJson<{ settings: SpecRuntimeEvaluationSettings; updatedAt?: string | null }>(
    '/spec/runtime/evaluation/settings',
    token,
    { method: 'GET' }
  );

export const saveSpecRuntimeEvaluationSettings = async (
  token: string,
  settings: SpecRuntimeEvaluationSettings
): Promise<{ settings: SpecRuntimeEvaluationSettings; updatedAt?: string | null }> =>
  requestJson<{ settings: SpecRuntimeEvaluationSettings; updatedAt?: string | null }>(
    '/spec/runtime/evaluation/settings',
    token,
    { method: 'PUT', body: JSON.stringify(settings) }
  );

export const fetchSpecRuntimeBaseline = async (
  token: string,
  deploymentId: number
): Promise<SpecRuntimeBaseline | null> => {
  try {
    return await requestJson<SpecRuntimeBaseline>(`/spec/deployments/${deploymentId}/evaluation/baseline`, token, {
      method: 'GET'
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'Baseline not found') {
      return null;
    }
    throw error;
  }
};

export const saveSpecRuntimeBaseline = async (
  token: string,
  deploymentId: number,
  payload: SpecRuntimeBaselinePayload
): Promise<SpecRuntimeBaseline> =>
  requestJson<SpecRuntimeBaseline>(`/spec/deployments/${deploymentId}/evaluation/baseline`, token, {
    method: 'PUT',
    body: JSON.stringify(payload)
  });

export const fetchSpecRuntimeDrift = async (
  token: string,
  deploymentId: number
): Promise<SpecRuntimeDriftResponse> =>
  requestJson<SpecRuntimeDriftResponse>(`/spec/deployments/${deploymentId}/evaluation/drift`, token, {
    method: 'GET'
  });

export const fetchSpecRuntimeRecommendation = async (
  token: string,
  deploymentId: number
): Promise<SpecRuntimeRecommendationResponse> =>
  requestJson<SpecRuntimeRecommendationResponse>(`/spec/deployments/${deploymentId}/evaluation/recommendation`, token, {
    method: 'GET'
  });

export const fetchSpecRuntimeEvaluationReports = async (
  token: string,
  options: { deploymentId?: number | null; periodType?: string | null; limit?: number | null } = {}
): Promise<{ items: SpecRuntimeEvaluationReportSummary[]; total: number }> => {
  const params = new URLSearchParams();
  if (options.deploymentId != null) {
    params.set('deployment_id', String(options.deploymentId));
  }
  if (options.periodType) {
    params.set('period_type', options.periodType);
  }
  if (options.limit != null) {
    params.set('limit', String(options.limit));
  }
  return requestJson<{ items: SpecRuntimeEvaluationReportSummary[]; total: number }>(
    params.size > 0 ? `/spec/runtime/evaluation/reports?${params.toString()}` : '/spec/runtime/evaluation/reports',
    token,
    { method: 'GET' }
  );
};

export const fetchSpecRuntimeEvaluationReport = async (
  token: string,
  reportId: string
): Promise<SpecRuntimeEvaluationReportSummary> =>
  requestJson<SpecRuntimeEvaluationReportSummary>(`/spec/runtime/evaluation/reports/${encodeURIComponent(reportId)}`, token, {
    method: 'GET'
  });

export const evaluateSpecRuntimeEvaluationReportWithLlm = async (
  token: string,
  reportId: string
): Promise<SpecRuntimeEvaluationReportSummary> =>
  requestJson<SpecRuntimeEvaluationReportSummary>(
    `/spec/runtime/evaluation/reports/${encodeURIComponent(reportId)}/llm-evaluation`,
    token,
    { method: 'POST' }
  );

export const saveSpecRuntimeEvaluationReportManualLlmEvaluation = async (
  token: string,
  reportId: string,
  payload: SpecRuntimeManualLlmEvaluationPayload
): Promise<SpecRuntimeEvaluationReportSummary> =>
  requestJson<SpecRuntimeEvaluationReportSummary>(
    `/spec/runtime/evaluation/reports/${encodeURIComponent(reportId)}/manual-llm-evaluation`,
    token,
    {
      method: 'PUT',
      body: JSON.stringify(payload)
    }
  );

export const fetchSpecRuntimePeriodReports = async (
  token: string,
  options: { periodType?: string | null; limit?: number | null } = {}
): Promise<{ items: SpecRuntimePeriodReportListItem[]; total: number }> => {
  const params = new URLSearchParams();
  if (options.periodType) {
    params.set('period_type', options.periodType);
  }
  if (options.limit != null) {
    params.set('limit', String(options.limit));
  }
  return requestJson<{ items: SpecRuntimePeriodReportListItem[]; total: number }>(
    params.size > 0 ? `/spec/runtime/reports?${params.toString()}` : '/spec/runtime/reports',
    token,
    { method: 'GET' }
  );
};

export const fetchSpecRuntimeReportCatalog = async (
  token: string,
  options: {
    category?: string | null;
    periodType?: string | null;
    strategy?: string | null;
    limit?: number | null;
    offset?: number | null;
  } = {}
): Promise<SpecRuntimeReportCatalogResponse> => {
  const params = new URLSearchParams();
  if (options.category && options.category !== 'all') {
    params.set('category', options.category);
  }
  if (options.periodType && options.periodType !== 'all') {
    params.set('period_type', options.periodType);
  }
  if (options.strategy && options.strategy !== 'all') {
    params.set('strategy', options.strategy);
  }
  if (options.limit != null) {
    params.set('limit', String(options.limit));
  }
  if (options.offset != null) {
    params.set('offset', String(options.offset));
  }
  return requestJson<SpecRuntimeReportCatalogResponse>(
    params.size > 0 ? `/spec/runtime/report-catalog?${params.toString()}` : '/spec/runtime/report-catalog',
    token,
    { method: 'GET' }
  );
};

export const fetchSpecRuntimePeriodReport = async (
  token: string,
  reportId: string
): Promise<SpecRuntimePeriodReportSummary> =>
  requestJson<SpecRuntimePeriodReportSummary>(`/spec/runtime/reports/${encodeURIComponent(reportId)}`, token, {
    method: 'GET'
  });

export const evaluateSpecRuntimePeriodReportWithLlm = async (
  token: string,
  reportId: string
): Promise<SpecRuntimePeriodReportSummary> =>
  requestJson<SpecRuntimePeriodReportSummary>(
    `/spec/runtime/reports/${encodeURIComponent(reportId)}/llm-evaluation`,
    token,
    { method: 'POST' }
  );

export const saveSpecRuntimePeriodReportManualLlmEvaluation = async (
  token: string,
  reportId: string,
  payload: SpecRuntimeManualLlmEvaluationPayload
): Promise<SpecRuntimePeriodReportSummary> =>
  requestJson<SpecRuntimePeriodReportSummary>(
    `/spec/runtime/reports/${encodeURIComponent(reportId)}/manual-llm-evaluation`,
    token,
    {
      method: 'PUT',
      body: JSON.stringify(payload)
    }
  );

export const fetchSpecRuntimeReportTaskRuns = async (
  token: string,
  options: { limit?: number | null } = {}
): Promise<{ items: SpecRuntimeReportTaskRun[]; total: number }> => {
  const params = new URLSearchParams();
  if (options.limit != null) {
    params.set('limit', String(options.limit));
  }
  return requestJson<{ items: SpecRuntimeReportTaskRun[]; total: number }>(
    params.size > 0 ? `/spec/runtime/reports/task-runs?${params.toString()}` : '/spec/runtime/reports/task-runs',
    token,
    { method: 'GET' }
  );
};

export const previewSpecRuntimePeriodReport = async (
  token: string,
  options: { periodType: SpecRuntimeReportPeriod; periodStart?: string | null; periodEnd?: string | null }
): Promise<SpecRuntimePeriodReportPreview> => {
  const params = new URLSearchParams();
  params.set('period_type', options.periodType);
  if (options.periodStart) {
    params.set('period_start', options.periodStart);
  }
  if (options.periodEnd) {
    params.set('period_end', options.periodEnd);
  }
  return requestJson<SpecRuntimePeriodReportPreview>(`/spec/runtime/reports/preview?${params.toString()}`, token, {
    method: 'GET'
  });
};

export const fetchLocalLlmProvider = async (token: string): Promise<LocalLlmProviderStatus> =>
  requestJson<LocalLlmProviderStatus>('/ai/provider', token, { method: 'GET' });

export const fetchAgentSessionDevices = (token:string):Promise<{available:boolean;items:Array<{id:string;provider:string;generation:string}>;effectiveSelection?:string;reasonCode?:string}> =>
  requestJson('/agent/devices',token,{method:'GET'});

export const saveLocalLlmProvider = async (
  token: string,
  payload: LocalLlmProviderWrite
): Promise<LocalLlmProviderStatus> =>
  requestJson<LocalLlmProviderStatus>('/ai/provider', token, {
    method: 'PUT',
    body: JSON.stringify(payload)
  });

export const testLocalLlmProvider = async (
  token: string,
  payload: LocalLlmProviderWrite
): Promise<LocalLlmProviderTestResult> =>
  requestJson<LocalLlmProviderTestResult>('/ai/provider/test', token, {
    method: 'POST',
    body: JSON.stringify(payload)
  });

export const clearLocalLlmProvider = async (token: string): Promise<void> =>
  requestJson<void>('/ai/provider', token, { method: 'DELETE' });


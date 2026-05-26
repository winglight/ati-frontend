import { resolveRequestUrl } from './config.js';
import { subscribeWebSocket, type WebSocketSubscription } from './websocketHub';

export interface StrategyStudioWorkflowNode {
  nodeId: string;
  stageId: 'screener' | 'technical' | 'options' | 'signal';
  title: string;
  description?: string | null;
  enabled: boolean;
  promptTemplateId?: string | null;
  config: Record<string, unknown>;
}

export interface StrategyStudioBinding {
  strategyId?: string | null;
  strategyName?: string | null;
  templateId?: string | null;
  online: boolean;
  lastSyncedAt?: string | null;
}

export interface StrategyStudioNodeRunState {
  nodeId: string;
  stageId: 'screener' | 'technical' | 'options' | 'signal';
  ok?: boolean | null;
  updatedAt?: string | null;
  jsonPayload?: unknown;
  dataContext?: Record<string, unknown>;
  text?: string | null;
  error?: string | null;
  status?: string | null;
  durationMs?: number | null;
  model?: string | null;
  logId?: string | null;
  auditEventId?: string | null;
  logs?: StrategyStudioExecutionLogEntry[];
}

export interface StrategyStudioDagWorkflowNode {
  nodeId: string;
  type: string;
  title: string;
  description?: string | null;
  enabled: boolean;
  config: Record<string, unknown>;
}

export interface StrategyStudioWorkflowEdge {
  fromNodeId: string;
  toNodeId: string;
  toInputKey: string;
  fromPath?: string;
}

export interface StrategyStudioSubscriptionTarget {
  subscriptionId?: string | null;
  symbol: string;
  stream: 'bars' | 'ticker' | 'dom' | 'news' | 'calendar' | 'custom';
  timeframe?: string | null;
  historyLookback?: string | null;
  realtimeRequired?: boolean;
  metadata?: Record<string, unknown>;
}

export interface StrategyStudioStrategySpecSummary {
  apiVersion: string;
  kind: 'StrategySpec';
  metadata: Record<string, unknown>;
  dataSubscriptionSpec?: {
    subscriptions: StrategyStudioSubscriptionTarget[];
  };
  riskManagementSpec?: {
    strategyRules?: Array<Record<string, unknown>>;
    assetRules?: Array<Record<string, unknown>>;
    globalRules?: Array<Record<string, unknown>>;
  };
  stageGraphSpec?: {
    nodes: Array<Record<string, unknown>>;
    edges: Array<Record<string, unknown>>;
    outputNodeId?: string | null;
  };
}

export interface StrategyStudioSpecSubscriptionSummary {
  subscriptionId: string;
  symbol: string;
  stream: string;
  timeframe?: string | null;
  historyLookback?: string | null;
  realtimeRequired: boolean;
}

export interface StrategyStudioSpecNodeSummary {
  nodeId: string;
  nodeType: string;
  title: string;
  inputKeys: string[];
  outputObjectType: string;
  enabled: boolean;
}

export interface StrategyStudioMountedRiskSummary {
  strategyRuleCount: number;
  assetRuleCount: number;
  globalRuleCount: number;
  strategyRules: Array<Record<string, unknown>>;
  assetRules: Array<Record<string, unknown>>;
  globalRules: Array<Record<string, unknown>>;
}

export interface StrategyStudioSpecSummaryResponse {
  workspaceId: string;
  workflowId: string;
  workflowName: string;
  schemaVersion: string;
  specHash: string;
  generatedAt?: string | null;
  mappings: Record<string, unknown>;
  subscriptions: StrategyStudioSpecSubscriptionSummary[];
  nodes: StrategyStudioSpecNodeSummary[];
  mountedRisk: StrategyStudioMountedRiskSummary;
  executionWiring: Record<string, unknown>;
}

export interface StrategyStudioSpecDeploymentRecord {
  deploymentId: string;
  deployVersion: number;
  workspaceId: string;
  workflowId: string;
  workflowName: string;
  schemaVersion: string;
  specHash: string;
  deployedAt: string;
  specDeployTopic: string;
  changeNote?: string | null;
  published: boolean;
}

export interface StrategyStudioStrategySpecDeployResponse {
  ok: boolean;
  deployment: StrategyStudioSpecDeploymentRecord;
  normalizedSpec: Record<string, unknown>;
  summary: StrategyStudioSpecSummaryResponse;
}

export interface StrategyStudioSpecDeploymentListResponse {
  items: StrategyStudioSpecDeploymentRecord[];
}

export interface StrategyStudioRuntimeObjectSummary {
  nodeId: string;
  nodeType: string;
  objectType: string;
  status: string;
  preview: Record<string, unknown>;
  decisionTraceId?: string | null;
  simRunId?: string | null;
  execPlanId?: string | null;
  intentId?: string | null;
  exitId?: string | null;
  executionKind?: string | null;
}

export interface StrategyStudioRuntimeSummaryResponse {
  workspaceId: string;
  workflowId: string;
  runId?: string | null;
  status: string;
  dataStatus: Record<string, unknown>;
  latestDeployment?: StrategyStudioSpecDeploymentRecord | null;
  objectSummaries: StrategyStudioRuntimeObjectSummary[];
}

export interface StrategyStudioWorkflowDefinition {
  workflowId: string;
  name: string;
  category?: string;
  description?: string | null;
  tags: string[];
  status?: 'draft' | 'active' | 'archived';
  entryWorkflow?: boolean;
  executionProfile: {
    mode: 'research' | 'backtest' | 'paper' | 'live' | 'replay';
    symbol?: string | null;
    timeframe?: string | null;
    duration?: string | null;
    timezone?: string | null;
    maxConcurrency?: number | null;
    subscriptionTargets?: StrategyStudioSubscriptionTarget[];
  };
  outputContract?: {
    type: string;
    publishable: boolean;
  };
  nodes: StrategyStudioDagWorkflowNode[];
  edges: StrategyStudioWorkflowEdge[];
  outputNodeId?: string | null;
  layout?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface StrategyStudioWorkflowSummary {
  workflowId: string;
  name: string;
  category?: string;
  description?: string | null;
  tags: string[];
  status?: 'draft' | 'active' | 'archived';
  publishable: boolean;
  sourceWorkspaceId: string;
  boundStrategyId?: string | null;
  boundStrategyName?: string | null;
  online: boolean;
  updatedAt?: string | null;
}

export interface StrategyStudioWorkflowListResponse {
  items: StrategyStudioWorkflowSummary[];
  selectedWorkflowId?: string | null;
}

export interface StrategyStudioWorkflowDetailResponse {
  workflow: StrategyStudioWorkflowDefinition;
  sourceWorkspaceId: string;
  binding: StrategyStudioBinding;
  workflowRuns: Record<string, StrategyStudioWorkflowRunState>;
  updatedAt?: string | null;
}

export interface StrategyStudioWorkflowValidationIssue {
  severity: 'error' | 'warning';
  path: string;
  message: string;
}

export interface StrategyStudioWorkflowNodeRun {
  nodeId: string;
  nodeType: string;
  status: 'completed' | 'failed' | 'skipped';
  inputs: Record<string, unknown>;
  output?: unknown;
  metrics?: Record<string, unknown>;
  error?: string | null;
  durationMs?: number | null;
  startedAt?: string | null;
  finishedAt?: string | null;
}

export interface StrategyStudioWorkflowRunState {
  runId: string;
  workflowId: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'validated';
  startedAt: string;
  finishedAt?: string | null;
  outputNodeId?: string | null;
  output?: unknown;
  nodeRuns: StrategyStudioWorkflowNodeRun[];
  validationIssues: StrategyStudioWorkflowValidationIssue[];
  error?: string | null;
}

export interface StrategyStudioNodeDefinition {
  nodeType: string;
  title: string;
  category: string;
  description: string;
  inputKeys: string[];
  optionalInputKeys?: string[];
  configSchema: Record<string, unknown>;
  uiSchema?: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  inputContracts?: Record<string, Record<string, unknown>>;
  outputContract?: Record<string, unknown>;
}

export interface StrategyStudioExecutionLogEntry {
  timestamp: string;
  phase: string;
  level: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface StrategyStudioWorkspace {
  workspaceId: string;
  name: string;
  strategyName: string;
  notes?: string | null;
  watchlistSymbols: string[];
  screener: {
    instrument: string;
    locationCode: string;
    abnormalOptionsActivity: boolean;
    monthlyChangeThresholdPct: number;
    topCandidates: number;
    shortlistSize: number;
  };
  technical: {
    primaryInterval: string;
    executionInterval: string;
    holdingPeriodDays: number;
    allowLlmOverride: boolean;
  };
  options: {
    targetDteDays: number;
    maxDteDays: number;
    minOpenInterest: number;
    minVolume: number;
    requireGammaLevels: boolean;
  };
  signal: {
    channel: string;
    strategyTemplate: string;
    defaultQuantity: number;
    mode: 'paper' | 'live';
  };
  binding: StrategyStudioBinding;
  workflowNodes: StrategyStudioWorkflowNode[];
  stageRuns: Record<string, StrategyStudioNodeRunState>;
  workflowDefinitions?: StrategyStudioWorkflowDefinition[];
  selectedWorkflowId?: string | null;
  workflowRuns?: Record<string, StrategyStudioWorkflowRunState>;
  strategySpec?: StrategyStudioStrategySpecSummary | null;
  strategySpecHash?: string | null;
  strategySpecUpdatedAt?: string | null;
  specDeployments?: StrategyStudioSpecDeploymentRecord[];
}

export interface StrategyStudioWorkspaceSummary {
  workspaceId: string;
  name: string;
  strategyName: string;
  boundStrategyId?: string | null;
  boundStrategyName?: string | null;
  online: boolean;
  updatedAt?: string | null;
}

export interface StrategyStudioBlueprintStage {
  id: string;
  title: string;
  objective: string;
  llmModule?: string | null;
  auditStage: string;
  inputs: string[];
  outputs: string[];
  timeframeRule: string;
}

export interface StrategyStudioBlueprintResponse {
  sourcePromptSummary: string[];
  stages: StrategyStudioBlueprintStage[];
}

export interface StrategyStudioOptionsCapability {
  available: boolean;
  marketDataUrl?: string | null;
  contractSupport: boolean;
  optionChainSupport: boolean;
  greeksSnapshotSupport: boolean;
  readiness: 'ready' | 'partial' | 'blocked';
  missingCapabilities: string[];
  notes: string[];
  raw: Record<string, unknown>;
}

export interface StrategyStudioDraftResponse {
  strategyPayload: Record<string, unknown>;
  notes: string[];
}

export interface StrategyStudioSignalPublishResponse {
  published: boolean;
  channel: string;
  payload: Record<string, unknown>;
}

export interface StrategyStudioStageRunResponse {
  ok: boolean;
  stageId: 'screener' | 'technical' | 'options' | 'signal';
  llmModule: string;
  text?: string | null;
  jsonPayload?: unknown;
  dataContext?: Record<string, unknown>;
  error?: string | null;
  status?: string | null;
  durationMs?: number | null;
  model?: string | null;
  logId?: string | null;
  logs?: StrategyStudioExecutionLogEntry[];
}

export interface StrategyStudioStageJobStatusResponse {
  jobId: string;
  clientRequestId?: string | null;
  action: 'collect' | 'analyze';
  stageId: 'screener' | 'technical' | 'options' | 'signal';
  status: 'queued' | 'running' | 'completed' | 'failed';
  createdAt: string;
  updatedAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  error?: string | null;
  result?: StrategyStudioStageRunResponse | null;
}

export interface StrategyStudioWorkspaceListResponse {
  items: StrategyStudioWorkspaceSummary[];
  selectedWorkspaceId?: string | null;
}

export interface StrategyStudioNodeRegistryResponse {
  items: StrategyStudioNodeDefinition[];
}

export interface StrategyStudioWorkflowValidateResponse {
  ok: boolean;
  workflowId: string;
  issues: StrategyStudioWorkflowValidationIssue[];
  normalizedWorkflow: StrategyStudioWorkflowDefinition;
}

export interface StrategyStudioWorkflowRunResponse {
  run: StrategyStudioWorkflowRunState;
}

export interface StrategyStudioWorkflowNodeRunListResponse {
  runId: string;
  items: StrategyStudioWorkflowNodeRun[];
}

export interface StrategyStudioArtifactPreviewResponse {
  artifactId: string;
  type: string;
  preview: Record<string, unknown>;
}

export interface StrategyStudioArtifactPageResponse {
  artifactId: string;
  type: string;
  page: number;
  pageSize: number;
  total: number;
  columns: string[];
  rows: Array<Record<string, unknown>>;
}

export interface StrategyStudioArtifactChartResponse {
  artifactId: string;
  chart: Record<string, unknown>;
}

export interface StrategyStudioWorkflowRunEvent {
  runId: string;
  workflowId?: string;
  nodeId?: string;
  nodeType?: string;
  kind: string;
  status?: string;
  timestamp?: string;
  metrics?: Record<string, unknown>;
  error?: string | null;
}

export interface StrategyStudioWorkflowRunEventListResponse {
  runId: string;
  items: StrategyStudioWorkflowRunEvent[];
}

export interface StrategyStudioNodeDebugRunRequest {
  config: Record<string, unknown>;
  resolvedInputs?: Record<string, unknown>;
  runtimeMode?: 'research' | 'backtest' | 'paper' | 'live' | 'replay';
  workflowId?: string | null;
  variables?: Record<string, unknown>;
}

export interface StrategyStudioWorkflowBindingResolutionResponse {
  workflowId: string;
  items: Array<{
    nodeId: string;
    nodeType: string;
    inputs: Array<{
      inputKey: string;
      sourceType: string;
      sourceValue?: string | null;
      transform?: string | null;
    }>;
    configKeys: string[];
  }>;
}

export interface StrategyStudioPresetParameterField {
  name: string;
  label?: string | null;
  component?: string | null;
  default?: unknown;
  options?: unknown[];
}

export interface StrategyStudioPreset {
  presetId: string;
  version: string;
  name: string;
  category?: string;
  description?: string | null;
  lifecycle: Record<string, unknown>;
  tags: string[];
  parameters: {
    fields?: StrategyStudioPresetParameterField[];
  };
  workflow: StrategyStudioWorkflowDefinition;
  source?: string | null;
  createdBy?: string | null;
  updatedAt?: string | null;
  installCount: number;
}

export interface StrategyStudioPresetSummary {
  presetId: string;
  version: string;
  name: string;
  category?: string;
  description?: string | null;
  source?: string | null;
  status: string;
  requiresReview: boolean;
  tags: string[];
  updatedAt?: string | null;
  installCount: number;
}

export interface StrategyStudioPresetListResponse {
  items: StrategyStudioPresetSummary[];
}

export interface StrategyStudioPresetDetailResponse {
  preset: StrategyStudioPreset;
  presetYaml?: string | null;
  updatedAt?: string | null;
}

export interface StrategyStudioPresetValidateResponse {
  ok: boolean;
  presetId?: string | null;
  issues: StrategyStudioWorkflowValidationIssue[];
  normalizedPreset?: StrategyStudioPreset | null;
}

export interface StrategyStudioPresetImportResponse {
  preset: StrategyStudioPreset;
  created: boolean;
  updatedAt?: string | null;
}

export interface StrategyStudioWorkflowFromPresetResponse {
  presetId: string;
  workflow: StrategyStudioWorkflowDefinition;
  sourceWorkspaceId: string;
  updatedAt?: string | null;
}

class StrategyStudioApiError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'StrategyStudioApiError';
  }
}

const normaliseErrorText = (raw: string): string => {
  const text = raw.trim();
  if (!text) {
    return 'Strategy Studio request failed';
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object') {
      const detail = (parsed as { detail?: unknown }).detail;
      if (typeof detail === 'string' && detail.trim()) {
        return detail.trim();
      }
      if (detail && typeof detail === 'object') {
        const message = (detail as { message?: unknown }).message;
        if (typeof message === 'string' && message.trim()) {
          return message.trim();
        }
      }
    }
  } catch {
    return text;
  }
  return text;
};

const requestJson = async <T>(path: string, token: string, init: RequestInit = {}): Promise<T> => {
  const response = await fetch(resolveRequestUrl(path), {
    ...init,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {})
    }
  });

  if (!response.ok) {
    const text = await response.text();
    throw new StrategyStudioApiError(normaliseErrorText(text), response.status);
  }
  return (await response.json()) as T;
};

export const fetchStrategyStudioWorkspace = async (
  token: string
): Promise<{ workspace: StrategyStudioWorkspace; updatedAt?: string | null }> =>
  requestJson('/strategy-studio/workspace', token);

export const fetchStrategyStudioWorkspaces = async (
  token: string
): Promise<StrategyStudioWorkspaceListResponse> =>
  requestJson('/strategy-studio/workspaces', token);

export const fetchStrategyStudioWorkspaceById = async (
  token: string,
  workspaceId: string
): Promise<{ workspace: StrategyStudioWorkspace; updatedAt?: string | null }> =>
  requestJson(`/strategy-studio/workspaces/${encodeURIComponent(workspaceId)}`, token);

export const fetchStrategyStudioSpec = async (
  token: string,
  params: {
    workspaceId?: string | null;
    workflowId?: string | null;
  } = {}
): Promise<Record<string, unknown>> => {
  const searchParams = new URLSearchParams();
  if (params.workspaceId) {
    searchParams.set('workspace_id', params.workspaceId);
  }
  if (params.workflowId) {
    searchParams.set('workflow_id', params.workflowId);
  }
  const query = searchParams.toString();
  return requestJson(`/strategy-studio/spec${query ? `?${query}` : ''}`, token);
};

export const fetchStrategyStudioSpecSummary = async (
  token: string,
  params: {
    workspaceId?: string | null;
    workflowId?: string | null;
  } = {}
): Promise<StrategyStudioSpecSummaryResponse> => {
  const searchParams = new URLSearchParams();
  if (params.workspaceId) {
    searchParams.set('workspace_id', params.workspaceId);
  }
  if (params.workflowId) {
    searchParams.set('workflow_id', params.workflowId);
  }
  const query = searchParams.toString();
  return requestJson(`/strategy-studio/spec/summary${query ? `?${query}` : ''}`, token);
};

export const fetchStrategyStudioSpecDeployments = async (
  token: string,
  params: {
    workspaceId?: string | null;
    workflowId?: string | null;
  } = {}
): Promise<StrategyStudioSpecDeploymentListResponse> => {
  const searchParams = new URLSearchParams();
  if (params.workspaceId) {
    searchParams.set('workspace_id', params.workspaceId);
  }
  if (params.workflowId) {
    searchParams.set('workflow_id', params.workflowId);
  }
  const query = searchParams.toString();
  return requestJson(`/strategy-studio/spec/deployments${query ? `?${query}` : ''}`, token);
};

export const deployStrategyStudioSpec = async (
  token: string,
  payload: {
    workspace?: StrategyStudioWorkspace | null;
    workflowId?: string | null;
    changeNote?: string | null;
  } = {}
): Promise<StrategyStudioStrategySpecDeployResponse> =>
  requestJson('/strategy-studio/spec/deploy', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const fetchStrategyStudioRuntimeSummary = async (
  token: string,
  params: {
    workspaceId?: string | null;
    workflowId?: string | null;
  } = {}
): Promise<StrategyStudioRuntimeSummaryResponse> => {
  const searchParams = new URLSearchParams();
  if (params.workspaceId) {
    searchParams.set('workspace_id', params.workspaceId);
  }
  if (params.workflowId) {
    searchParams.set('workflow_id', params.workflowId);
  }
  const query = searchParams.toString();
  return requestJson(`/strategy-studio/runtime/summary${query ? `?${query}` : ''}`, token);
};

export const createStrategyStudioWorkspace = async (
  token: string,
  payload: { name?: string | null; strategyName?: string | null } = {}
): Promise<{ workspace: StrategyStudioWorkspace; updatedAt?: string | null }> =>
  requestJson('/strategy-studio/workspaces', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const saveStrategyStudioWorkspace = async (
  token: string,
  workspace: StrategyStudioWorkspace
): Promise<{ workspace: StrategyStudioWorkspace; updatedAt?: string | null }> =>
  requestJson('/strategy-studio/workspace', token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace })
  });

export const saveStrategyStudioWorkspaceById = async (
  token: string,
  workspaceId: string,
  workspace: StrategyStudioWorkspace
): Promise<{ workspace: StrategyStudioWorkspace; updatedAt?: string | null }> =>
  requestJson(`/strategy-studio/workspaces/${encodeURIComponent(workspaceId)}`, token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace })
  });

export const selectStrategyStudioWorkspace = async (
  token: string,
  workspaceId: string
): Promise<{ workspace: StrategyStudioWorkspace; updatedAt?: string | null }> =>
  requestJson(`/strategy-studio/workspaces/${encodeURIComponent(workspaceId)}/select`, token, {
    method: 'POST'
  });

export const deleteStrategyStudioWorkspace = async (
  token: string,
  workspaceId: string
): Promise<{ deleted: boolean }> =>
  requestJson(`/strategy-studio/workspaces/${encodeURIComponent(workspaceId)}`, token, {
    method: 'DELETE'
  });

export const updateStrategyStudioBinding = async (
  token: string,
  workspaceId: string,
  binding: StrategyStudioBinding
): Promise<{ workspace: StrategyStudioWorkspace; updatedAt?: string | null }> =>
  requestJson(`/strategy-studio/workspaces/${encodeURIComponent(workspaceId)}/binding`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ binding })
  });

export const fetchStrategyStudioWorkflows = async (
  token: string
): Promise<StrategyStudioWorkflowListResponse> =>
  requestJson('/strategy-studio/workflows', token);

export const fetchStrategyStudioWorkflowById = async (
  token: string,
  workflowId: string
): Promise<StrategyStudioWorkflowDetailResponse> =>
  requestJson(`/strategy-studio/workflows/${encodeURIComponent(workflowId)}`, token);

export const fetchStrategyStudioWorkflowBinding = async (
  token: string,
  workflowId: string
): Promise<StrategyStudioWorkflowDetailResponse> =>
  requestJson(`/strategy-studio/workflows/${encodeURIComponent(workflowId)}/binding`, token);

export const createStrategyStudioWorkflow = async (
  token: string,
  payload: {
    name?: string | null;
    description?: string | null;
    category?: string | null;
    cloneFromWorkflowId?: string | null;
  } = {}
): Promise<StrategyStudioWorkflowDetailResponse> =>
  requestJson('/strategy-studio/workflows', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const saveStrategyStudioWorkflowById = async (
  token: string,
  workflowId: string,
  workflow: StrategyStudioWorkflowDefinition,
  sourceWorkspaceId?: string | null
): Promise<StrategyStudioWorkflowDetailResponse> =>
  requestJson(`/strategy-studio/workflows/${encodeURIComponent(workflowId)}`, token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workflow, sourceWorkspaceId })
  });

export const deleteStrategyStudioWorkflow = async (
  token: string,
  workflowId: string
): Promise<{ deleted: boolean }> =>
  requestJson(`/strategy-studio/workflows/${encodeURIComponent(workflowId)}`, token, {
    method: 'DELETE'
  });

export const updateStrategyStudioWorkflowBinding = async (
  token: string,
  workflowId: string,
  binding: StrategyStudioBinding
): Promise<StrategyStudioWorkflowDetailResponse> =>
  requestJson(`/strategy-studio/workflows/${encodeURIComponent(workflowId)}/binding`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ binding })
  });

export const fetchStrategyStudioBlueprint = async (
  token: string
): Promise<StrategyStudioBlueprintResponse> =>
  requestJson('/strategy-studio/blueprints/default', token);

export const fetchStrategyStudioNodeRegistry = async (
  token: string
): Promise<StrategyStudioNodeRegistryResponse> =>
  requestJson('/strategy-studio/node-registry', token);

export const fetchStrategyStudioOptionsCapability = async (
  token: string
): Promise<StrategyStudioOptionsCapability> =>
  requestJson('/strategy-studio/options/capability', token);

export const buildStrategyStudioDraft = async (
  token: string,
  symbol?: string | null
): Promise<StrategyStudioDraftResponse> =>
  requestJson('/strategy-studio/strategies/draft', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: symbol ?? null })
  });

export const publishStrategyStudioSignal = async (
  token: string,
  payload: {
    strategyName?: string | null;
    strategyId?: string | number | null;
    symbol: string;
    action: 'BUY' | 'SELL' | 'CLOSE';
    quantity: number;
    reason: string;
    entryPrice?: number | null;
    takeProfit?: number | null;
    stopLoss?: number | null;
  }
): Promise<StrategyStudioSignalPublishResponse> =>
  requestJson('/strategy-studio/signals/publish', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const runStrategyStudioStage = async (
  token: string,
  payload: {
    stageId: 'screener' | 'technical' | 'options' | 'signal';
    symbol?: string | null;
    templateId?: string | null;
    workspace?: StrategyStudioWorkspace | null;
    variables?: Record<string, unknown>;
  }
): Promise<StrategyStudioStageRunResponse> =>
  requestJson('/strategy-studio/stages/run', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const startStrategyStudioStageJob = async (
  token: string,
  payload: {
    action: 'collect' | 'analyze';
    stageId: 'screener' | 'technical' | 'options' | 'signal';
    symbol?: string | null;
    templateId?: string | null;
    workspace?: StrategyStudioWorkspace | null;
    variables?: Record<string, unknown>;
  }
): Promise<StrategyStudioStageJobStatusResponse> =>
  requestJson('/strategy-studio/stages/jobs', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const fetchStrategyStudioStageJob = async (
  token: string,
  jobId: string
): Promise<StrategyStudioStageJobStatusResponse> =>
  requestJson(`/strategy-studio/stages/jobs/${encodeURIComponent(jobId)}`, token);

export const validateStrategyStudioWorkflow = async (
  token: string,
  payload: {
    workflowId?: string | null;
    workflow?: StrategyStudioWorkflowDefinition | null;
    workspace?: StrategyStudioWorkspace | null;
  }
): Promise<StrategyStudioWorkflowValidateResponse> =>
  requestJson('/strategy-studio/workflows/validate', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const validateStrategyStudioWorkflowById = async (
  token: string,
  workflowId: string,
  payload: {
    workflow?: StrategyStudioWorkflowDefinition | null;
    workspace?: StrategyStudioWorkspace | null;
  }
): Promise<StrategyStudioWorkflowValidateResponse> =>
  requestJson(`/strategy-studio/workflows/${encodeURIComponent(workflowId)}/validate`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const runStrategyStudioWorkflow = async (
  token: string,
  payload: {
    workflowId?: string | null;
    workflow?: StrategyStudioWorkflowDefinition | null;
    workspace?: StrategyStudioWorkspace | null;
    inputs?: Record<string, unknown>;
    variables?: Record<string, unknown>;
  }
): Promise<StrategyStudioWorkflowRunResponse> =>
  requestJson('/strategy-studio/workflows/run', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const runStrategyStudioWorkflowById = async (
  token: string,
  workflowId: string,
  payload: {
    workflow?: StrategyStudioWorkflowDefinition | null;
    workspace?: StrategyStudioWorkspace | null;
    inputs?: Record<string, unknown>;
    variables?: Record<string, unknown>;
  }
): Promise<StrategyStudioWorkflowRunResponse> =>
  requestJson(`/strategy-studio/workflows/${encodeURIComponent(workflowId)}/run`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const runStrategyStudioWorkflowByIdAsync = async (
  token: string,
  workflowId: string,
  payload: {
    workflow?: StrategyStudioWorkflowDefinition | null;
    workspace?: StrategyStudioWorkspace | null;
    inputs?: Record<string, unknown>;
    variables?: Record<string, unknown>;
  }
): Promise<StrategyStudioWorkflowRunResponse> =>
  requestJson(`/strategy-studio/workflows/${encodeURIComponent(workflowId)}/run-async`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const fetchStrategyStudioWorkflowRunNodes = async (
  token: string,
  runId: string
): Promise<StrategyStudioWorkflowNodeRunListResponse> =>
  requestJson(`/strategy-studio/runs/${encodeURIComponent(runId)}/nodes`, token);

export const fetchStrategyStudioWorkflowRunNode = async (
  token: string,
  runId: string,
  nodeId: string
): Promise<StrategyStudioWorkflowNodeRun> =>
  requestJson(`/strategy-studio/runs/${encodeURIComponent(runId)}/nodes/${encodeURIComponent(nodeId)}`, token);

export const fetchStrategyStudioWorkflowRunEvents = async (
  token: string,
  runId: string
): Promise<StrategyStudioWorkflowRunEventListResponse> =>
  requestJson(`/strategy-studio/runs/${encodeURIComponent(runId)}/events`, token);

export const debugRunStrategyStudioNode = async (
  token: string,
  nodeType: string,
  payload: StrategyStudioNodeDebugRunRequest
): Promise<StrategyStudioWorkflowNodeRun> =>
  requestJson(`/strategy-studio/nodes/${encodeURIComponent(nodeType)}/debug-run`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const resolveStrategyStudioWorkflowBindings = async (
  token: string,
  workflowId: string,
  workflow: StrategyStudioWorkflowDefinition
): Promise<StrategyStudioWorkflowBindingResolutionResponse> =>
  requestJson(`/strategy-studio/workflows/${encodeURIComponent(workflowId)}/resolve-bindings`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workflow })
  });

export const fetchStrategyStudioArtifactPreview = async (
  token: string,
  artifactId: string
): Promise<StrategyStudioArtifactPreviewResponse> =>
  requestJson(`/strategy-studio/artifacts/${encodeURIComponent(artifactId)}/preview`, token);

export const fetchStrategyStudioArtifactPage = async (
  token: string,
  artifactId: string,
  page = 1,
  pageSize = 20
): Promise<StrategyStudioArtifactPageResponse> =>
  requestJson(
    `/strategy-studio/artifacts/${encodeURIComponent(artifactId)}/page?page=${encodeURIComponent(String(page))}&page_size=${encodeURIComponent(String(pageSize))}`,
    token
  );

export const fetchStrategyStudioArtifactChart = async (
  token: string,
  artifactId: string
): Promise<StrategyStudioArtifactChartResponse> =>
  requestJson(`/strategy-studio/artifacts/${encodeURIComponent(artifactId)}/chart`, token);

export const fetchStrategyStudioWorkflowRun = async (
  token: string,
  runId: string
): Promise<StrategyStudioWorkflowRunState> =>
  requestJson(`/strategy-studio/runs/${encodeURIComponent(runId)}`, token);

export const fetchStrategyStudioPresets = async (
  token: string
): Promise<StrategyStudioPresetListResponse> =>
  requestJson('/strategy-studio/presets', token);

export const fetchStrategyStudioPreset = async (
  token: string,
  presetId: string
): Promise<StrategyStudioPresetDetailResponse> =>
  requestJson(`/strategy-studio/presets/${encodeURIComponent(presetId)}`, token);

export const validateStrategyStudioPreset = async (
  token: string,
  payload: {
    contentType: 'yaml' | 'json';
    content: string | Record<string, unknown>;
  }
): Promise<StrategyStudioPresetValidateResponse> =>
  requestJson('/strategy-studio/presets/validate', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const updateStrategyStudioPreset = async (
  token: string,
  presetId: string,
  payload: {
    contentType: 'yaml' | 'json';
    content: string | Record<string, unknown>;
    conflictPolicy?: 'reject' | 'overwrite' | 'version';
  }
): Promise<StrategyStudioPresetImportResponse> =>
  requestJson(`/strategy-studio/presets/${encodeURIComponent(presetId)}`, token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const deleteStrategyStudioPreset = async (
  token: string,
  presetId: string
): Promise<{ deleted: boolean }> =>
  requestJson(`/strategy-studio/presets/${encodeURIComponent(presetId)}`, token, {
    method: 'DELETE'
  });

export const installStrategyStudioPreset = async (
  token: string,
  payload: {
    presetId: string;
    version?: string | null;
    name?: string | null;
    parameters?: Record<string, unknown>;
    workspaceId?: string | null;
  }
): Promise<StrategyStudioWorkflowFromPresetResponse> =>
  requestJson(`/strategy-studio/presets/${encodeURIComponent(payload.presetId)}/install`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      version: payload.version,
      name: payload.name,
      parameters: payload.parameters,
      workspaceId: payload.workspaceId
    })
  });

export const createStrategyStudioWorkflowFromPreset = async (
  token: string,
  payload: {
    presetId: string;
    name?: string | null;
    parameters?: Record<string, unknown>;
    workspaceId?: string | null;
  }
): Promise<StrategyStudioWorkflowFromPresetResponse> =>
  requestJson('/strategy-studio/workflows/from-preset', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export interface StrategyStudioStageJobEvent {
  jobId: string;
  clientRequestId?: string | null;
  workspaceId?: string | null;
  nodeId?: string | null;
  action: 'collect' | 'analyze';
  stageId: 'screener' | 'technical' | 'options' | 'signal';
  status: 'queued' | 'running' | 'completed' | 'failed';
  createdAt: string;
  updatedAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  error?: string | null;
  result?: StrategyStudioStageRunResponse | null;
}

const toStageJobEvent = (value: unknown): StrategyStudioStageJobEvent | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  const jobId = typeof raw.jobId === 'string' ? raw.jobId : null;
  const action = raw.action === 'collect' || raw.action === 'analyze' ? raw.action : null;
  const stageId =
    raw.stageId === 'screener' || raw.stageId === 'technical' || raw.stageId === 'options' || raw.stageId === 'signal'
      ? raw.stageId
      : null;
  const status =
    raw.status === 'queued' || raw.status === 'running' || raw.status === 'completed' || raw.status === 'failed'
      ? raw.status
      : null;
  const createdAt = typeof raw.createdAt === 'string' ? raw.createdAt : null;
  const updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : null;
  if (!jobId || !action || !stageId || !status || !createdAt || !updatedAt) {
    return null;
  }
  return {
    jobId,
    clientRequestId: typeof raw.clientRequestId === 'string' ? raw.clientRequestId : null,
    workspaceId: typeof raw.workspaceId === 'string' ? raw.workspaceId : null,
    nodeId: typeof raw.nodeId === 'string' ? raw.nodeId : null,
    action,
    stageId,
    status,
    createdAt,
    updatedAt,
    startedAt: typeof raw.startedAt === 'string' ? raw.startedAt : null,
    finishedAt: typeof raw.finishedAt === 'string' ? raw.finishedAt : null,
    error: typeof raw.error === 'string' ? raw.error : null,
    result:
      raw.result && typeof raw.result === 'object' && !Array.isArray(raw.result)
        ? (raw.result as StrategyStudioStageRunResponse)
        : null
  };
};

export const subscribeStrategyStudioStageJobs = (options: {
  tokenProvider: () => string | null;
  clientRequestId: string;
  workspaceId?: string | null;
  nodeId?: string | null;
  onSubscribed?: () => void;
  onEvent: (event: StrategyStudioStageJobEvent) => void;
  onError?: (error: Error) => void;
  onClose?: (event: CloseEvent) => void;
}): WebSocketSubscription => {
  const topic = 'strategy_studio.job';
  let subscribed = false;
  let disposed = false;
  let readyNotified = false;

  const sendSubscribe = (handle: WebSocketSubscription) => {
    if (subscribed) {
      return;
    }
    if (handle.send({ action: 'subscribe', topics: [topic] })) {
      subscribed = true;
    }
  };

  const sendUnsubscribe = (handle: WebSocketSubscription) => {
    if (!subscribed) {
      return;
    }
    handle.send({ action: 'unsubscribe', topics: [topic] });
    subscribed = false;
  };

  const subscription = subscribeWebSocket({
    name: 'strategy-studio-jobs',
    path: '/ws/events',
    tokenProvider: options.tokenProvider,
    onOpen: () => {
      subscribed = false;
      sendSubscribe(subscription);
    },
    onMessage: (raw) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return;
      }
      const envelope = parsed as Record<string, unknown>;
      if (envelope.type === 'ack' && envelope.action === 'subscribe') {
        const topics = Array.isArray(envelope.topics) ? envelope.topics : [];
        if (!readyNotified && topics.includes(topic)) {
          readyNotified = true;
          options.onSubscribed?.();
        }
        return;
      }
      const payload =
        envelope.type === 'event' && envelope.event === topic
          ? toStageJobEvent(envelope.payload)
          : null;
      if (!payload) {
        return;
      }
      if (payload.clientRequestId !== options.clientRequestId) {
        return;
      }
      if (options.workspaceId && payload.workspaceId && payload.workspaceId !== options.workspaceId) {
        return;
      }
      if (options.nodeId && payload.nodeId && payload.nodeId !== options.nodeId) {
        return;
      }
      options.onEvent(payload);
    },
    onError: () => {
      options.onError?.(new Error('Strategy Studio WebSocket 推送通道异常'));
    },
    onClose: (event) => {
      subscribed = false;
      options.onClose?.(event);
    }
  });
  sendSubscribe(subscription);

  return {
    send: subscription.send,
    isOpen: subscription.isOpen,
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      sendUnsubscribe(subscription);
      subscription.dispose();
    }
  };
};

const toWorkflowRunEvent = (value: unknown): StrategyStudioWorkflowRunEvent | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  const runId = typeof raw.runId === 'string' ? raw.runId : null;
  const kind = typeof raw.kind === 'string' ? raw.kind : null;
  if (!runId || !kind) {
    return null;
  }
  return {
    runId,
    workflowId: typeof raw.workflowId === 'string' ? raw.workflowId : undefined,
    nodeId: typeof raw.nodeId === 'string' ? raw.nodeId : undefined,
    nodeType: typeof raw.nodeType === 'string' ? raw.nodeType : undefined,
    kind,
    status: typeof raw.status === 'string' ? raw.status : undefined,
    timestamp: typeof raw.timestamp === 'string' ? raw.timestamp : undefined,
    metrics: raw.metrics && typeof raw.metrics === 'object' && !Array.isArray(raw.metrics) ? (raw.metrics as Record<string, unknown>) : undefined,
    error: typeof raw.error === 'string' ? raw.error : null
  };
};

export const subscribeStrategyStudioWorkflowRunEvents = (options: {
  tokenProvider: () => string | null;
  runId: string;
  onSubscribed?: () => void;
  onEvent: (event: StrategyStudioWorkflowRunEvent) => void;
  onError?: (error: Error) => void;
  onClose?: (event: CloseEvent) => void;
}): WebSocketSubscription => {
  const topic = 'strategy_studio.run';
  let subscribed = false;
  let disposed = false;
  let readyNotified = false;

  const sendSubscribe = (handle: WebSocketSubscription) => {
    if (!subscribed && handle.send({ action: 'subscribe', topics: [topic] })) {
      subscribed = true;
    }
  };

  const sendUnsubscribe = (handle: WebSocketSubscription) => {
    if (!subscribed) {
      return;
    }
    handle.send({ action: 'unsubscribe', topics: [topic] });
    subscribed = false;
  };

  const subscription = subscribeWebSocket({
    name: 'strategy-studio-run-events',
    path: '/ws/events',
    tokenProvider: options.tokenProvider,
    onOpen: () => {
      subscribed = false;
      sendSubscribe(subscription);
    },
    onMessage: (raw) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return;
      }
      const envelope = parsed as Record<string, unknown>;
      if (envelope.type === 'ack' && envelope.action === 'subscribe') {
        const topics = Array.isArray(envelope.topics) ? envelope.topics : [];
        if (!readyNotified && topics.includes(topic)) {
          readyNotified = true;
          options.onSubscribed?.();
        }
        return;
      }
      const payload =
        envelope.type === 'event' && envelope.event === topic
          ? toWorkflowRunEvent(envelope.payload)
          : null;
      if (!payload || payload.runId !== options.runId) {
        return;
      }
      options.onEvent(payload);
    },
    onError: () => options.onError?.(new Error('Strategy Studio workflow run 实时通道异常')),
    onClose: (event) => {
      subscribed = false;
      options.onClose?.(event);
    }
  });
  sendSubscribe(subscription);

  return {
    send: subscription.send,
    isOpen: subscription.isOpen,
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      sendUnsubscribe(subscription);
      subscription.dispose();
    }
  };
};

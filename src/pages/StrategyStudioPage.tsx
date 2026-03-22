import { useCallback, useEffect, useMemo, useState } from 'react';
import PageHeader from './components/PageHeader';
import layoutStyles from './PageLayout.module.css';
import styles from './StrategyStudioPage.module.css';
import {
  buildStrategyStudioDraft,
  createStrategyStudioWorkflow,
  deleteStrategyStudioWorkflow,
  fetchStrategyStudioBlueprint,
  fetchStrategyStudioNodeRegistry,
  fetchStrategyStudioOptionsCapability,
  fetchStrategyStudioWorkflowById,
  fetchStrategyStudioWorkflowRun,
  fetchStrategyStudioWorkspaceById,
  fetchStrategyStudioWorkflows,
  publishStrategyStudioSignal,
  runStrategyStudioWorkflow,
  saveStrategyStudioWorkflowById,
  saveStrategyStudioWorkspaceById,
  startStrategyStudioStageJob,
  subscribeStrategyStudioStageJobs,
  updateStrategyStudioBinding,
  validateStrategyStudioWorkflow,
  type StrategyStudioDagWorkflowNode,
  type StrategyStudioBlueprintResponse,
  type StrategyStudioBinding,
  type StrategyStudioDraftResponse,
  type StrategyStudioExecutionLogEntry,
  type StrategyStudioNodeDefinition,
  type StrategyStudioStageJobEvent,
  type StrategyStudioNodeRunState,
  type StrategyStudioOptionsCapability,
  type StrategyStudioWorkflowDefinition,
  type StrategyStudioWorkflowRunState,
  type StrategyStudioWorkflowValidationIssue,
  type StrategyStudioWorkflowNode,
  type StrategyStudioWorkspace,
  type StrategyStudioWorkflowSummary
} from '@services/strategyStudioApi';
import {
  createStrategyRequest,
  fetchScreenerMetadata,
  listStrategiesMapped,
  type ScreenerMetadata,
  type ScreenerMetadataOption,
  startStrategyRequest,
  stopStrategyRequest,
  type StrategyMutationPayload
} from '@services/strategyApi';
import type { StrategyItem, StrategyParameterConfig } from '@features/dashboard/types';
import { fetchAuditEvents, fetchAuditIssues, type AuditEventItem, type AuditIssue } from '@services/auditService';
import { fetchLlmLogs, fetchLlmTemplates, saveLlmTemplates, type LlmLogEntry, type LlmPromptTemplate } from '@services/llmApi';
import { useAppSelector } from '@store/hooks';

type StageId = StrategyStudioWorkflowNode['stageId'];
type TabId = 'overview' | 'workflow' | 'binding' | 'runs' | 'prompts';
type NodeDetailTabId = 'config' | 'run';

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'overview', label: '工作流配置' },
  { id: 'workflow', label: '工作流' },
  { id: 'binding', label: '发布策略' },
  { id: 'runs', label: '运行记录' },
  { id: 'prompts', label: 'Prompt' }
];

const STAGE_META: Record<
  StageId,
  {
    label: string;
    module: string;
    description: string;
    defaultTemplateId: string;
    defaultConfig: () => Record<string, unknown>;
  }
> = {
  screener: {
    label: '选标的',
    module: 'strategy_studio_screener',
    description: '先准备结构化 market / option flow 数据，再由 AI 输出候选标的。',
    defaultTemplateId: 'strategy-studio-screener-default',
    defaultConfig: () => ({
      abnormal_options_activity: true,
      monthly_change_threshold_pct: 5,
      top_candidates: 10,
      shortlist_size: 3,
      measurement_limit: 5,
      scanner_subscription: {
        instrument: 'STK',
        location_code: 'STK.US.MAJOR',
        scan_code: 'TOP_PERC_GAIN',
        number_of_rows: 10
      }
    })
  },
  technical: {
    label: '技术面筛选',
    module: 'strategy_studio_technical',
    description: '先计算技术指标，再由 AI 对候选标的排序。',
    defaultTemplateId: 'strategy-studio-technical-default',
    defaultConfig: () => ({
      indicators: ['sma20', 'sma50', 'rsi14', 'macd', 'bollinger', 'atr14'],
      top_ranked: 3
    })
  },
  options: {
    label: '定价',
    module: 'strategy_studio_options',
    description: '准备期权链与标的数据上下文，再由 AI 输出 entry / TP / SL。',
    defaultTemplateId: 'strategy-studio-options-default',
    defaultConfig: () => ({
      target_dte_days: 7,
      use_gamma_levels: true,
      min_open_interest: 500,
      min_volume: 100
    })
  },
  signal: {
    label: '交易信号',
    module: 'strategy_studio_signal',
    description: '将 setup 归一化为标准交易信号。',
    defaultTemplateId: 'strategy-studio-signal-default',
    defaultConfig: () => ({
      emit_fields: ['action', 'entry_price', 'take_profit', 'stop_loss', 'reason', 'quantity']
    })
  }
};

const STAGE_SEQUENCE: StageId[] = ['screener', 'technical', 'options', 'signal'];
const STUDIO_MODULES = new Set(Object.values(STAGE_META).map((item) => item.module));

const createNodeId = (stageId: StageId): string =>
  `${stageId}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

const createWorkflowNode = (stageId: StageId): StrategyStudioWorkflowNode => ({
  nodeId: createNodeId(stageId),
  stageId,
  title: STAGE_META[stageId].label,
  description: STAGE_META[stageId].description,
  enabled: true,
  promptTemplateId: STAGE_META[stageId].defaultTemplateId,
  config: STAGE_META[stageId].defaultConfig()
});

const DEFAULT_WORKSPACE: StrategyStudioWorkspace = {
  workspaceId: 'strategy-studio-default',
  name: 'Strategy Studio',
  strategyName: 'Strategy Studio Workflow',
  notes: '',
  watchlistSymbols: [],
  screener: {
    instrument: 'STK',
    locationCode: 'STK.US.MAJOR',
    abnormalOptionsActivity: true,
    monthlyChangeThresholdPct: 5,
    topCandidates: 10,
    shortlistSize: 3
  },
  technical: {
    primaryInterval: '1d',
    executionInterval: '1h',
    holdingPeriodDays: 5,
    allowLlmOverride: true
  },
  options: {
    targetDteDays: 7,
    maxDteDays: 10,
    minOpenInterest: 500,
    minVolume: 100,
    requireGammaLevels: true
  },
  signal: {
    channel: 'strategy_studio.trade_signals',
    strategyTemplate: 'strategy_studio_signal',
    defaultQuantity: 1,
    mode: 'paper'
  },
  binding: {
    strategyId: null,
    strategyName: null,
    templateId: 'strategy_studio_signal',
    online: false,
    lastSyncedAt: null
  },
  workflowNodes: STAGE_SEQUENCE.map((stageId) => createWorkflowNode(stageId)),
  stageRuns: {}
};

const formatJson = (value: unknown): string => {
  try {
    return JSON.stringify(value ?? {}, null, 2);
  } catch {
    return '{}';
  }
};

const formatTimestamp = (value?: string | null): string => {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return `${parsed.toLocaleDateString()} ${parsed.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })}`;
};

const formatNumber = (value: unknown, digits = 2): string => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '—';
  }
  return value.toFixed(digits);
};

const createPendingNodeRunState = (
  node: StrategyStudioWorkflowNode,
  action: 'collect' | 'analyze',
  status: 'queued' | 'running'
): StrategyStudioNodeRunState => {
  const timestamp = new Date().toISOString();
  const isCollect = action === 'collect';
  const message =
    status === 'queued'
      ? `${isCollect ? '取数' : '生成结果'}任务已提交，正在等待后端开始处理。`
      : isCollect
        ? '正在准备本轮最新数据，上一次结果已暂时隐藏。'
        : '正在生成本轮结果，上一次输出已暂时隐藏。';
  return {
    nodeId: node.nodeId,
    stageId: node.stageId,
    ok: null,
    updatedAt: timestamp,
    jsonPayload: null,
    dataContext: {},
    text: message,
    error: null,
    status,
    durationMs: null,
    model: null,
    logId: null,
    auditEventId: null,
    logs: [
      {
        timestamp,
        phase: isCollect ? 'collect' : 'analyze',
        level: 'info',
        message
      }
    ]
  };
};

const applyStageJobEventToNodeRun = (
  node: StrategyStudioWorkflowNode,
  event: StrategyStudioStageJobEvent,
  current: StrategyStudioNodeRunState | null
): StrategyStudioNodeRunState => {
  const currentLogs = Array.isArray(current?.logs) ? current.logs : [];
  if (event.result) {
    return {
      nodeId: node.nodeId,
      stageId: node.stageId,
      ok: event.result.ok,
      updatedAt: event.updatedAt,
      jsonPayload: event.result.jsonPayload ?? null,
      dataContext: event.result.dataContext ?? {},
      text: event.result.text ?? null,
      error: event.result.error ?? event.error ?? null,
      status: event.result.status ?? event.status,
      durationMs: event.result.durationMs ?? null,
      model: event.result.model ?? null,
      logId: event.result.logId ?? null,
      auditEventId: current?.auditEventId ?? null,
      logs: event.result.logs ?? currentLogs
    };
  }

  const timestamp = event.updatedAt || new Date().toISOString();
  const isCollect = event.action === 'collect';
  const message =
    event.status === 'queued'
      ? `${isCollect ? '取数' : '生成结果'}任务已提交。`
      : event.status === 'running'
        ? isCollect
          ? '正在准备本轮最新数据，上一次结果已暂时隐藏。'
          : '正在生成本轮结果，上一次输出已暂时隐藏。'
        : event.status === 'failed'
          ? event.error || `${node.title} 执行失败。`
          : current?.text ?? null;

  const nextLogs =
    event.status === 'queued' || event.status === 'running'
      ? [
          ...currentLogs,
          {
            timestamp,
            phase: isCollect ? 'collect' : 'analyze',
            level: 'info',
            message: message ?? ''
          }
        ]
      : currentLogs;

  return {
    nodeId: node.nodeId,
    stageId: node.stageId,
    ok: event.status === 'failed' ? false : current?.ok ?? null,
    updatedAt: timestamp,
    jsonPayload: null,
    dataContext: {},
    text: message,
    error: event.status === 'failed' ? event.error ?? `${node.title} 执行失败。` : null,
    status: event.status,
    durationMs: current?.durationMs ?? null,
    model: current?.model ?? null,
    logId: current?.logId ?? null,
    auditEventId: current?.auditEventId ?? null,
    logs: nextLogs
  };
};

const toRecordList = (value: unknown): Array<Record<string, unknown>> =>
  Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    : [];

const toRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const toStringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

const parseJsonObject = (value: string, label: string): Record<string, unknown> => {
  if (!value.trim()) {
    return {};
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`${label} 必须是 JSON object`);
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof Error) {
      throw new Error(`${label} JSON 格式错误：${error.message}`);
    }
    throw new Error(`${label} JSON 格式错误`);
  }
};

const buildNodeConfigInputs = (nodes: StrategyStudioWorkflowNode[]): Record<string, string> =>
  Object.fromEntries(nodes.map((node) => [node.nodeId, formatJson(node.config)]));

const buildDagNodeConfigInputs = (nodes: StrategyStudioDagWorkflowNode[]): Record<string, string> =>
  Object.fromEntries(nodes.map((node) => [node.nodeId, formatJson(node.config)]));

const normaliseWorkflowDefinitions = (
  workflows: StrategyStudioWorkflowDefinition[] | null | undefined
): StrategyStudioWorkflowDefinition[] =>
  Array.isArray(workflows)
    ? workflows.map((workflow) => ({
        ...workflow,
        tags: Array.isArray(workflow.tags) ? workflow.tags : [],
        executionProfile: {
          mode: workflow.executionProfile?.mode ?? 'research',
          symbol: workflow.executionProfile?.symbol ?? '',
          timeframe: workflow.executionProfile?.timeframe ?? '',
          maxConcurrency: workflow.executionProfile?.maxConcurrency ?? 1
        },
        nodes: Array.isArray(workflow.nodes)
          ? workflow.nodes.map((node) => ({
              ...node,
              config: node.config ?? {}
            }))
          : [],
        edges: Array.isArray(workflow.edges) ? workflow.edges : [],
        metadata: workflow.metadata ?? {}
      }))
    : [];

const normaliseWorkspace = (workspace: StrategyStudioWorkspace | null | undefined): StrategyStudioWorkspace => {
  const source = workspace ?? DEFAULT_WORKSPACE;
  const nodes =
    Array.isArray(source.workflowNodes) && source.workflowNodes.length > 0
      ? source.workflowNodes
      : DEFAULT_WORKSPACE.workflowNodes;
  return {
    ...DEFAULT_WORKSPACE,
    ...source,
    watchlistSymbols: Array.isArray(source.watchlistSymbols)
      ? source.watchlistSymbols.filter((item): item is string => typeof item === 'string')
      : DEFAULT_WORKSPACE.watchlistSymbols,
    screener: {
      ...DEFAULT_WORKSPACE.screener,
      ...(source.screener ?? {})
    },
    technical: {
      ...DEFAULT_WORKSPACE.technical,
      ...(source.technical ?? {})
    },
    options: {
      ...DEFAULT_WORKSPACE.options,
      ...(source.options ?? {})
    },
    signal: {
      ...DEFAULT_WORKSPACE.signal,
      ...(source.signal ?? {})
    },
    binding: {
      ...DEFAULT_WORKSPACE.binding,
      ...(source.binding ?? {})
    },
    workflowNodes: nodes.map((node) => ({
      ...createWorkflowNode(node.stageId),
      ...node,
      config: node.config ?? STAGE_META[node.stageId].defaultConfig()
    })),
    stageRuns: source.stageRuns ?? {},
    workflowDefinitions: normaliseWorkflowDefinitions(source.workflowDefinitions),
    selectedWorkflowId: source.selectedWorkflowId ?? source.workflowDefinitions?.[0]?.workflowId ?? null,
    workflowRuns: source.workflowRuns ?? {}
  };
};

const findMetadataLabel = (options: ScreenerMetadataOption[], value: string | null | undefined): string => {
  const matched = options.find((item) => item.value === value);
  return matched?.label ?? value ?? '—';
};

const createPromptTemplate = (module: string): LlmPromptTemplate => ({
  id: `strategy-studio-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
  module,
  name: `${module}-template`,
  template: '请严格基于 data_context 分析并输出 JSON。',
  description: null,
  output_schema_hint: null,
  enabled: true,
  updated_at: new Date().toISOString()
});

const capabilityTone = (capability: StrategyStudioOptionsCapability | null): string => {
  if (!capability) return styles.badgeBlocked;
  if (capability.readiness === 'ready') return styles.badgeReady;
  if (capability.readiness === 'partial') return styles.badgePartial;
  return styles.badgeBlocked;
};

const workspaceStatusLabel = (workspace: StrategyStudioWorkspace): string => {
  if (workspace.binding.online) return '已上线';
  if (workspace.binding.strategyId) return '已绑定';
  return '未绑定';
};

const toStrategyMutationPayload = (draft: StrategyStudioDraftResponse): StrategyMutationPayload => {
  const payload = draft.strategyPayload ?? {};
  return {
    name: typeof payload.name === 'string' ? payload.name : 'Strategy Studio Strategy',
    symbol: typeof payload.symbol === 'string' ? payload.symbol : '',
    mode: payload.mode === 'live' || payload.mode === 'backtest' ? payload.mode : 'paper',
    templateId: typeof payload.templateId === 'string' ? payload.templateId : null,
    description: typeof payload.description === 'string' ? payload.description : null,
    enabled: payload.enabled !== false,
    active: payload.active === true,
    tags: Array.isArray(payload.tags) ? payload.tags.filter((item): item is string => typeof item === 'string') : null,
    parameters: Array.isArray(payload.parameters) ? (payload.parameters as StrategyParameterConfig[]) : null
  };
};

const filterWorkspaceLogs = (items: LlmLogEntry[], workspaceId: string | null): LlmLogEntry[] =>
  items.filter((item) => {
    if (!STUDIO_MODULES.has(item.module)) {
      return false;
    }
    if (!workspaceId) {
      return true;
    }
    if (typeof item.request_id === 'string' && item.request_id.includes(workspaceId)) {
      return true;
    }
    return JSON.stringify(item.request_payload ?? {}).includes(workspaceId);
  });

function StrategyStudioPage() {
  const token = useAppSelector((state) => state.auth.token);
  const [workflowCatalog, setWorkflowCatalog] = useState<StrategyStudioWorkflowSummary[]>([]);
  const [selectedWorkflowCatalogId, setSelectedWorkflowCatalogId] = useState<string | null>('trend-tracker-v1');
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(DEFAULT_WORKSPACE.workspaceId);
  const [workspace, setWorkspace] = useState<StrategyStudioWorkspace>(DEFAULT_WORKSPACE);
  const [nodeConfigInputs, setNodeConfigInputs] = useState<Record<string, string>>(
    buildNodeConfigInputs(DEFAULT_WORKSPACE.workflowNodes)
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string>(DEFAULT_WORKSPACE.workflowNodes[0].nodeId);
  const [workflowNodeConfigInputs, setWorkflowNodeConfigInputs] = useState<Record<string, string>>({});
  const [selectedWorkflowNodeId, setSelectedWorkflowNodeId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [nodeDetailTab, setNodeDetailTab] = useState<NodeDetailTabId>('config');
  const [blueprint, setBlueprint] = useState<StrategyStudioBlueprintResponse | null>(null);
  const [nodeRegistry, setNodeRegistry] = useState<StrategyStudioNodeDefinition[]>([]);
  const [screenerMetadata, setScreenerMetadata] = useState<ScreenerMetadata | null>(null);
  const [capability, setCapability] = useState<StrategyStudioOptionsCapability | null>(null);
  const [templates, setTemplates] = useState<LlmPromptTemplate[]>([]);
  const [llmLogs, setLlmLogs] = useState<LlmLogEntry[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventItem[]>([]);
  const [auditIssues, setAuditIssues] = useState<AuditIssue[]>([]);
  const [strategies, setStrategies] = useState<StrategyItem[]>([]);
  const [draft, setDraft] = useState<StrategyStudioDraftResponse | null>(null);
  const [workflowValidationIssues, setWorkflowValidationIssues] = useState<StrategyStudioWorkflowValidationIssue[]>([]);
  const [selectedWorkflowRunId, setSelectedWorkflowRunId] = useState<string>('');
  const [bindingStrategyId, setBindingStrategyId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyAction, setBusyAction] = useState<
    | 'create-workflow'
    | 'collect-node'
    | 'analyze-node'
    | 'binding'
    | 'deploy'
    | 'draft'
    | 'publish'
    | 'save-prompts'
    | 'validate-workflow'
    | 'run-workflow'
    | null
  >(null);
  const [, setBusyNodeId] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const updateNodeRunState = useCallback(
    (node: StrategyStudioWorkflowNode, nextRun: StrategyStudioNodeRunState) => {
      setWorkspace((previous) => ({
        ...previous,
        stageRuns: {
          ...previous.stageRuns,
          [node.nodeId]: nextRun
        }
      }));
    },
    []
  );

  const selectedNode = useMemo(
    () => workspace.workflowNodes.find((node) => node.nodeId === selectedNodeId) ?? workspace.workflowNodes[0] ?? null,
    [selectedNodeId, workspace.workflowNodes]
  );

  const studioTemplates = useMemo(
    () => templates.filter((template) => STUDIO_MODULES.has(template.module)),
    [templates]
  );

  const instrumentOptions = screenerMetadata?.instruments ?? [];
  const locationOptions = useMemo(() => {
    const options = screenerMetadata?.locations ?? [];
    const instrument = workspace.screener.instrument;
    const filtered = options.filter((item) => !item.instruments || item.instruments.length === 0 || item.instruments.includes(instrument));
    return filtered.length > 0 ? filtered : options;
  }, [screenerMetadata, workspace.screener.instrument]);

  const filteredLogs = useMemo(
    () => filterWorkspaceLogs(llmLogs, selectedWorkspaceId),
    [llmLogs, selectedWorkspaceId]
  );

  const filteredIssues = useMemo(() => {
    const eventIds = new Set(auditEvents.map((item) => item.eventId));
    return auditIssues.filter((item) => {
      if (item.eventId && eventIds.has(item.eventId)) {
        return true;
      }
      if (!selectedWorkspaceId) {
        return true;
      }
      return JSON.stringify(item.details ?? {}).includes(selectedWorkspaceId);
    });
  }, [auditEvents, auditIssues, selectedWorkspaceId]);

  const _selectedNodeTemplates = useMemo(() => {
    if (!selectedNode) return [];
    return studioTemplates.filter((template) => template.module === STAGE_META[selectedNode.stageId].module);
  }, [selectedNode, studioTemplates]);

  const selectedNodeRun = useMemo<StrategyStudioNodeRunState | null>(() => {
    if (!selectedNode) return null;
    return workspace.stageRuns[selectedNode.nodeId] ?? null;
  }, [selectedNode, workspace.stageRuns]);

  const activeWorkflow = useMemo<StrategyStudioWorkflowDefinition | null>(() => {
    const items = workspace.workflowDefinitions ?? [];
    if (items.length === 0) {
      return null;
    }
    return items.find((item) => item.workflowId === workspace.selectedWorkflowId) ?? items[0] ?? null;
  }, [workspace.workflowDefinitions, workspace.selectedWorkflowId]);

  const selectedWorkflowNode = useMemo<StrategyStudioDagWorkflowNode | null>(() => {
    if (!activeWorkflow) {
      return null;
    }
    return activeWorkflow.nodes.find((node) => node.nodeId === selectedWorkflowNodeId) ?? activeWorkflow.nodes[0] ?? null;
  }, [activeWorkflow, selectedWorkflowNodeId]);

  const selectedWorkflowRun = useMemo<StrategyStudioWorkflowRunState | null>(() => {
    const runs = workspace.workflowRuns ?? {};
    if (selectedWorkflowRunId && runs[selectedWorkflowRunId]) {
      return runs[selectedWorkflowRunId];
    }
    const items = Object.values(runs);
    if (items.length === 0) {
      return null;
    }
    return items
      .filter((item) => !activeWorkflow || item.workflowId === activeWorkflow.workflowId)
      .sort((left, right) => right.startedAt.localeCompare(left.startedAt))[0] ?? null;
  }, [workspace.workflowRuns, selectedWorkflowRunId, activeWorkflow]);

  const selectedWorkflowNodeRun = useMemo(() => {
    if (!selectedWorkflowNode || !selectedWorkflowRun) {
      return null;
    }
    return selectedWorkflowRun.nodeRuns.find((item) => item.nodeId === selectedWorkflowNode.nodeId) ?? null;
  }, [selectedWorkflowNode, selectedWorkflowRun]);

  const hydrateWorkspace = useCallback((nextWorkspace: StrategyStudioWorkspace) => {
    const normalized = normaliseWorkspace(nextWorkspace);
    setWorkspace(normalized);
    setSelectedWorkspaceId(normalized.workspaceId);
    setSelectedWorkflowCatalogId(normalized.selectedWorkflowId ?? normalized.workflowDefinitions?.[0]?.workflowId ?? null);
    setNodeConfigInputs(buildNodeConfigInputs(normalized.workflowNodes));
    const workflow = normalized.workflowDefinitions?.find((item) => item.workflowId === normalized.selectedWorkflowId) ?? normalized.workflowDefinitions?.[0] ?? null;
    setWorkflowNodeConfigInputs(buildDagNodeConfigInputs(workflow?.nodes ?? []));
    setSelectedNodeId((previous) =>
      normalized.workflowNodes.some((node) => node.nodeId === previous)
        ? previous
        : normalized.workflowNodes[0]?.nodeId ?? ''
    );
    setSelectedWorkflowNodeId((previous) =>
      workflow?.nodes.some((node) => node.nodeId === previous) ? previous : workflow?.nodes[0]?.nodeId ?? ''
    );
    setSelectedWorkflowRunId((previous) =>
      previous && normalized.workflowRuns && normalized.workflowRuns[previous]
        ? previous
        : Object.values(normalized.workflowRuns ?? {})
            .sort((left, right) => right.startedAt.localeCompare(left.startedAt))[0]?.runId ?? ''
    );
    setBindingStrategyId(normalized.binding.strategyId ?? '');
  }, []);

  const refreshObservability = useCallback(
    async (workspaceId: string) => {
      if (!token) return;
      const [events, issues, logs] = await Promise.all([
        fetchAuditEvents(token, { strategyId: workspaceId, limit: 40 }),
        fetchAuditIssues(token, { stage: 'strategy_studio_pipeline' }),
        fetchLlmLogs(token, { limit: 80 })
      ]);
      setAuditEvents(events);
      setAuditIssues(issues);
      setLlmLogs(logs.items ?? []);
    },
    [token]
  );

  const refreshPage = useCallback(
    async (preferredWorkflowId?: string | null) => {
      if (!token) {
        setError('当前尚未登录，无法读取 Strategy Studio。');
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const [workflowList, blueprintResponse, capabilityResponse, templateResponse, strategyItems, screenerMetadataResponse, nodeRegistryResponse] =
          await Promise.all([
            fetchStrategyStudioWorkflows(token),
            fetchStrategyStudioBlueprint(token),
            fetchStrategyStudioOptionsCapability(token),
            fetchLlmTemplates(token),
            listStrategiesMapped(token),
            fetchScreenerMetadata(token),
            fetchStrategyStudioNodeRegistry(token)
          ]);
        const resolvedWorkflowId =
          preferredWorkflowId ??
          workflowList.selectedWorkflowId ??
          workflowList.items[0]?.workflowId ??
          'trend-tracker-v1';
        const workflowDetail = await fetchStrategyStudioWorkflowById(token, resolvedWorkflowId);
        const workspaceResponse = await fetchStrategyStudioWorkspaceById(token, workflowDetail.sourceWorkspaceId);
        setWorkflowCatalog(workflowList.items ?? []);
        hydrateWorkspace({
          ...workspaceResponse.workspace,
          binding: workflowDetail.binding,
          workflowDefinitions: [workflowDetail.workflow],
          selectedWorkflowId: workflowDetail.workflow.workflowId,
          workflowRuns: workflowDetail.workflowRuns
        });
        setBlueprint(blueprintResponse);
        setCapability(capabilityResponse);
        setTemplates(templateResponse.templates ?? []);
        setStrategies(strategyItems);
        setScreenerMetadata(screenerMetadataResponse);
        setNodeRegistry(nodeRegistryResponse.items ?? []);
        await refreshObservability(workflowDetail.sourceWorkspaceId);
      } catch (refreshError) {
        setError(refreshError instanceof Error ? refreshError.message : '加载 Strategy Studio 失败');
      } finally {
        setLoading(false);
      }
    },
    [hydrateWorkspace, refreshObservability, token]
  );

  useEffect(() => {
    void refreshPage(selectedWorkflowCatalogId);
  }, [refreshPage, selectedWorkflowCatalogId]);

  const buildWorkspaceDraft = (): StrategyStudioWorkspace => {
    const nextNodes = workspace.workflowNodes.map((node) => ({
      ...node,
      config: parseJsonObject(nodeConfigInputs[node.nodeId] ?? '{}', `${node.title} 节点配置`)
    }));
    const nextWorkflowDefinitions = (workspace.workflowDefinitions ?? []).map((workflow) => ({
      ...workflow,
      nodes: workflow.nodes.map((node) => ({
        ...node,
        config: parseJsonObject(workflowNodeConfigInputs[node.nodeId] ?? formatJson(node.config ?? {}), `${node.title} DAG 节点配置`)
      }))
    }));
    return {
      ...workspace,
      watchlistSymbols: [],
      workflowNodes: nextNodes,
      workflowDefinitions: nextWorkflowDefinitions
    };
  };

  const handleWorkspaceSave = async () => {
    if (!token || !selectedWorkspaceId || !activeWorkflow) {
      setError('当前尚未登录，无法保存。');
      return;
    }
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const payload = buildWorkspaceDraft();
      const workflowToSave =
        payload.workflowDefinitions?.find((item) => item.workflowId === payload.selectedWorkflowId) ?? activeWorkflow;
      const workflowResponse = await saveStrategyStudioWorkflowById(
        token,
        workflowToSave.workflowId,
        workflowToSave,
        selectedWorkspaceId
      );
      const response = await saveStrategyStudioWorkspaceById(token, selectedWorkspaceId, {
        ...payload,
        binding: workflowResponse.binding,
        workflowDefinitions: [workflowResponse.workflow],
        selectedWorkflowId: workflowResponse.workflow.workflowId,
        workflowRuns: workflowResponse.workflowRuns
      });
      hydrateWorkspace(response.workspace);
      setStatus('工作流已保存。');
      await refreshPage(workflowResponse.workflow.workflowId);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '保存工作流失败');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateWorkflow = async () => {
    if (!token) {
      setError('当前尚未登录，无法新建工作流。');
      return;
    }
    setBusyAction('create-workflow');
    setError(null);
    setStatus(null);
    try {
      const created = await createStrategyStudioWorkflow(token, {});
      setStatus('已创建新的工作流。');
      setSelectedWorkflowCatalogId(created.workflow.workflowId);
      setActiveTab('overview');
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : '新建工作流失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSelectWorkflow = async (workflowId: string) => {
    setError(null);
    setStatus(null);
    try {
      setSelectedWorkflowCatalogId(workflowId);
    } catch (selectError) {
      setError(selectError instanceof Error ? selectError.message : '切换工作流失败');
    }
  };

  const handleDeleteWorkflow = async (workflowId: string) => {
    if (!token) return;
    setError(null);
    setStatus(null);
    try {
      await deleteStrategyStudioWorkflow(token, workflowId);
      setStatus('工作流已删除。');
      await refreshPage(null);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : '删除工作流失败');
    }
  };

  const handleSaveNodeConfig = async () => {
    setNodeDetailTab('config');
    await handleWorkspaceSave();
  };

  const updateNode = (nodeId: string, updates: Partial<StrategyStudioWorkflowNode>) => {
    setWorkspace((previous) => ({
      ...previous,
      workflowNodes: previous.workflowNodes.map((node) => (node.nodeId === nodeId ? { ...node, ...updates } : node))
    }));
  };

  const updateActiveWorkflow = (updater: (workflow: StrategyStudioWorkflowDefinition) => StrategyStudioWorkflowDefinition) => {
    setWorkspace((previous) => {
      const workflows = previous.workflowDefinitions ?? [];
      const selectedId = previous.selectedWorkflowId;
      return {
        ...previous,
        workflowDefinitions: workflows.map((workflow) =>
          workflow.workflowId === selectedId ? updater(workflow) : workflow
        )
      };
    });
  };

  const updateWorkflowNode = (nodeId: string, updates: Partial<StrategyStudioDagWorkflowNode>) => {
    updateActiveWorkflow((workflow) => ({
      ...workflow,
      nodes: workflow.nodes.map((node) => (node.nodeId === nodeId ? { ...node, ...updates } : node))
    }));
  };

  const patchNodeConfig = (nodeId: string, patch: Record<string, unknown>) => {
    const node = workspace.workflowNodes.find((item) => item.nodeId === nodeId);
    if (!node) {
      return;
    }
    let currentConfig: Record<string, unknown> = node.config ?? {};
    try {
      currentConfig = parseJsonObject(nodeConfigInputs[nodeId] ?? formatJson(node.config ?? {}), `${node.title} 节点配置`);
    } catch {
      currentConfig = node.config ?? {};
    }
    const nextConfig = { ...currentConfig, ...patch };
    updateNode(nodeId, { config: nextConfig });
    setNodeConfigInputs((previous) => ({
      ...previous,
      [nodeId]: formatJson(nextConfig)
    }));
  };

  const _addNode = (stageId: StageId) => {
    const nextNode = createWorkflowNode(stageId);
    setWorkspace((previous) => ({
      ...previous,
      workflowNodes: [...previous.workflowNodes, nextNode]
    }));
    setNodeConfigInputs((previous) => ({
      ...previous,
      [nextNode.nodeId]: formatJson(nextNode.config)
    }));
    setSelectedNodeId(nextNode.nodeId);
    setActiveTab('workflow');
  };

  const _deleteNode = (nodeId: string) => {
    const remaining = workspace.workflowNodes.filter((node) => node.nodeId !== nodeId);
    setWorkspace((previous) => ({
      ...previous,
      workflowNodes: remaining
    }));
    setNodeConfigInputs((previous) => {
      const next = { ...previous };
      delete next[nodeId];
      return next;
    });
    setSelectedNodeId((previous) => (previous === nodeId ? remaining[0]?.nodeId ?? '' : previous));
  };

  const _moveNode = (nodeId: string, direction: -1 | 1) => {
    setWorkspace((previous) => {
      const index = previous.workflowNodes.findIndex((node) => node.nodeId === nodeId);
      if (index < 0) return previous;
      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= previous.workflowNodes.length) {
        return previous;
      }
      const next = [...previous.workflowNodes];
      const [item] = next.splice(index, 1);
      next.splice(targetIndex, 0, item);
      return { ...previous, workflowNodes: next };
    });
  };

  const _handleStageAction = async (node: StrategyStudioWorkflowNode, action: 'collect' | 'analyze') => {
    if (!token || !selectedWorkspaceId) {
      setError('当前尚未登录，无法运行工作流节点。');
      return;
    }
    setBusyAction(action === 'collect' ? 'collect-node' : 'analyze-node');
    setBusyNodeId(node.nodeId);
    setError(null);
    setStatus(null);
    setNodeDetailTab('run');
    const clientRequestId = `studio-client-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    try {
      const payload = buildWorkspaceDraft();
      updateNodeRunState(node, createPendingNodeRunState(node, action, 'queued'));
      const jobEvent = await new Promise<StrategyStudioStageJobEvent>((resolve, reject) => {
        let settled = false;
        let jobStarted = false;
        const connectTimeoutId = window.setTimeout(() => {
          settleReject(new Error('等待 Strategy Studio WebSocket 订阅确认超时，请检查连接和后端推送通道。'));
        }, 15000);

        const settleResolve = (event: StrategyStudioStageJobEvent) => {
          if (settled) {
            return;
          }
          settled = true;
          window.clearTimeout(connectTimeoutId);
          subscription.dispose();
          resolve(event);
        };

        const settleReject = (error: Error) => {
          if (settled) {
            return;
          }
          settled = true;
          window.clearTimeout(connectTimeoutId);
          subscription.dispose();
          reject(error);
        };

        const subscription = subscribeStrategyStudioStageJobs({
          tokenProvider: () => token,
          clientRequestId,
          workspaceId: selectedWorkspaceId,
          nodeId: node.nodeId,
          onSubscribed: () => {
            if (jobStarted || settled) {
              return;
            }
            jobStarted = true;
            startStrategyStudioStageJob(token, {
              action,
              stageId: node.stageId,
              templateId: node.promptTemplateId ?? null,
              workspace: payload,
              variables: { nodeId: node.nodeId, clientRequestId }
            })
              .then((jobStatus) => {
                setStatus(action === 'collect' ? `${node.title} 正在取数...` : `${node.title} 正在调用 AI 分析...`);
                updateNodeRunState(
                  node,
                  createPendingNodeRunState(
                    node,
                    action,
                    jobStatus.status === 'queued' ? 'queued' : 'running'
                  )
                );
              })
              .catch((error) => {
                settleReject(error instanceof Error ? error : new Error('启动 Strategy Studio 任务失败'));
              });
          },
          onEvent: (event) => {
            setWorkspace((previous) => ({
              ...previous,
              stageRuns: {
                ...previous.stageRuns,
                [node.nodeId]: applyStageJobEventToNodeRun(node, event, previous.stageRuns[node.nodeId] ?? null)
              }
            }));
            if (event.status === 'completed' || event.status === 'failed') {
              settleResolve(event);
            }
          },
          onError: (error) => {
            settleReject(error);
          },
          onClose: () => {
            if (!settled) {
              settleReject(new Error('Strategy Studio WebSocket 连接已断开，请检查后端推送通道。'));
            }
          }
        });
      });
      const refreshed = await fetchStrategyStudioWorkspaceById(token, selectedWorkspaceId);
      hydrateWorkspace(refreshed.workspace);
      await refreshObservability(selectedWorkspaceId);
      if (jobEvent.result?.ok) {
        setStatus(action === 'collect' ? `${node.title} 数据已准备完成。` : `${node.title} 已生成结果。`);
      } else {
        setStatus(null);
        setError(jobEvent.result?.error ?? jobEvent.error ?? `${node.title} 执行失败。`);
      }
    } catch (runError) {
      updateNodeRunState(node, {
        nodeId: node.nodeId,
        stageId: node.stageId,
        ok: false,
        updatedAt: new Date().toISOString(),
        jsonPayload: null,
        dataContext: {},
        text: null,
        error: runError instanceof Error ? runError.message : '运行节点失败',
        status: 'failed',
        durationMs: null,
        model: null,
        logId: null,
        auditEventId: null,
        logs: []
      });
      setError(runError instanceof Error ? runError.message : '运行节点失败');
    } finally {
      setBusyNodeId(null);
      setBusyAction(null);
    }
  };

  const handleValidateWorkflow = async () => {
    if (!token || !activeWorkflow) {
      setError('当前尚未登录或没有可用工作流。');
      return;
    }
    setBusyAction('validate-workflow');
    setError(null);
    setStatus(null);
    try {
      const payload = buildWorkspaceDraft();
      const workflow = payload.workflowDefinitions?.find((item) => item.workflowId === payload.selectedWorkflowId) ?? activeWorkflow;
      const response = await validateStrategyStudioWorkflow(token, {
        workflow,
        workspace: payload
      });
      setWorkflowValidationIssues(response.issues ?? []);
      setStatus(response.ok ? '工作流校验通过。' : '工作流校验未通过，请先处理错误。');
    } catch (validationError) {
      setError(validationError instanceof Error ? validationError.message : '工作流校验失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunWorkflow = async () => {
    if (!token || !activeWorkflow) {
      setError('当前尚未登录或没有可用工作流。');
      return;
    }
    setBusyAction('run-workflow');
    setError(null);
    setStatus(null);
    setNodeDetailTab('run');
    try {
      const payload = buildWorkspaceDraft();
      const workflow = payload.workflowDefinitions?.find((item) => item.workflowId === payload.selectedWorkflowId) ?? activeWorkflow;
      const response = await runStrategyStudioWorkflow(token, {
        workflow,
        workspace: payload,
        variables: {
          symbol: workflow.executionProfile.symbol ?? null,
          timeframe: workflow.executionProfile.timeframe ?? null
        }
      });
      setWorkspace((previous) => ({
        ...previous,
        workflowRuns: {
          ...(previous.workflowRuns ?? {}),
          [response.run.runId]: response.run
        }
      }));
      setSelectedWorkflowRunId(response.run.runId);
      setWorkflowValidationIssues(response.run.validationIssues ?? []);
      const refreshedRun = await fetchStrategyStudioWorkflowRun(token, response.run.runId);
      setWorkspace((previous) => ({
        ...previous,
        workflowRuns: {
          ...(previous.workflowRuns ?? {}),
          [refreshedRun.runId]: refreshedRun
        }
      }));
      setSelectedWorkflowRunId(refreshedRun.runId);
      setStatus(refreshedRun.status === 'completed' ? '工作流已运行完成。' : '工作流运行失败。');
      if (refreshedRun.status !== 'completed' && refreshedRun.error) {
        setError(refreshedRun.error);
      }
      await refreshPage(selectedWorkspaceId);
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : '运行工作流失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveTemplates = async () => {
    if (!token) {
      setError('当前尚未登录，无法保存 Prompt 模板。');
      return;
    }
    setBusyAction('save-prompts');
    setError(null);
    setStatus(null);
    try {
      const current = await fetchLlmTemplates(token);
      const preserved = (current.templates ?? []).filter((item) => !STUDIO_MODULES.has(item.module));
      const response = await saveLlmTemplates(token, [...preserved, ...studioTemplates]);
      setTemplates(response.templates ?? []);
      setStatus('Prompt 模板已保存。');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '保存 Prompt 模板失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleBuildDraft = async () => {
    if (!token) {
      setError('当前尚未登录，无法生成策略草稿。');
      return;
    }
    setBusyAction('draft');
    setError(null);
    setStatus(null);
    try {
      await handleWorkspaceSave();
      const response = await buildStrategyStudioDraft(token, null);
      setDraft(response);
      setStatus('已生成策略草稿。');
      setActiveTab('binding');
    } catch (draftError) {
      setError(draftError instanceof Error ? draftError.message : '生成策略草稿失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateBoundStrategy = async () => {
    if (!token) {
      setError('当前尚未登录，无法创建绑定策略。');
      return;
    }
    setBusyAction('binding');
    setError(null);
    setStatus(null);
    try {
      const draftResponse = draft ?? (await buildStrategyStudioDraft(token, null));
      setDraft(draftResponse);
      const created = await createStrategyRequest(token, toStrategyMutationPayload(draftResponse));
      const nextBinding: StrategyStudioBinding = {
        ...workspace.binding,
        strategyId: String(created.strategy.id),
        strategyName: created.strategy.name,
        templateId: workspace.signal.strategyTemplate,
        online: false,
        lastSyncedAt: new Date().toISOString()
      };
      const response = await updateStrategyStudioBinding(token, workspace.workspaceId, nextBinding);
      hydrateWorkspace(response.workspace);
      setBindingStrategyId(String(created.strategy.id));
      setStatus(`已创建并绑定策略 ${created.strategy.name}。`);
      await refreshPage(workspace.workspaceId);
    } catch (bindingError) {
      setError(bindingError instanceof Error ? bindingError.message : '创建绑定策略失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleBindExistingStrategy = async () => {
    if (!token || !selectedWorkspaceId) {
      setError('当前尚未登录，无法绑定策略。');
      return;
    }
    const target = strategies.find((item) => item.id === bindingStrategyId);
    if (!target) {
      setError('请选择需要绑定的策略。');
      return;
    }
    setBusyAction('binding');
    setError(null);
    setStatus(null);
    try {
      const response = await updateStrategyStudioBinding(token, selectedWorkspaceId, {
        ...workspace.binding,
        strategyId: target.id,
        strategyName: target.name,
        templateId: workspace.signal.strategyTemplate,
        online: workspace.binding.online,
        lastSyncedAt: new Date().toISOString()
      });
      hydrateWorkspace(response.workspace);
      setStatus(`已绑定策略 ${target.name}。`);
      await refreshPage(selectedWorkspaceId);
    } catch (bindingError) {
      setError(bindingError instanceof Error ? bindingError.message : '绑定策略失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleOnline = async () => {
    if (!token || !selectedWorkspaceId) {
      setError('当前尚未登录，无法上下线。');
      return;
    }
    if (!workspace.binding.strategyId) {
      setError('请先绑定策略服务中的执行策略。');
      return;
    }
    setBusyAction('deploy');
    setError(null);
    setStatus(null);
    try {
      if (workspace.binding.online) {
        await stopStrategyRequest(token, { strategyId: workspace.binding.strategyId });
      } else {
        await startStrategyRequest(token, { strategyId: workspace.binding.strategyId });
      }
      const response = await updateStrategyStudioBinding(token, selectedWorkspaceId, {
        ...workspace.binding,
        online: !workspace.binding.online,
        lastSyncedAt: new Date().toISOString()
      });
      hydrateWorkspace(response.workspace);
      setStatus(response.workspace.binding.online ? '策略已上线。' : '策略已下线。');
      await refreshPage(selectedWorkspaceId);
    } catch (deployError) {
      setError(deployError instanceof Error ? deployError.message : '上下线操作失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePublishSelectedSignal = async () => {
    if (!token) {
      setError('当前尚未登录，无法发布信号。');
      return;
    }
    const workflowOutput = toRecord(selectedWorkflowRun?.output);
    const payload = workflowOutput?.latestSignal ?? selectedNodeRun?.jsonPayload;
    if (!payload || typeof payload !== 'object') {
      setError('当前没有可发布的交易信号结果。');
      return;
    }
    const signal = payload as Record<string, unknown>;
    if (typeof signal.symbol !== 'string' || typeof signal.action !== 'string') {
      setError('当前节点结果不是标准交易信号。');
      return;
    }
    setBusyAction('publish');
    setError(null);
    setStatus(null);
    try {
      await publishStrategyStudioSignal(token, {
        strategyId: workspace.binding.strategyId ?? null,
        strategyName: workspace.strategyName,
        symbol: signal.symbol,
        action: signal.action === 'SELL' || signal.action === 'CLOSE' ? signal.action : 'BUY',
        quantity:
          typeof signal.quantity === 'number' && Number.isFinite(signal.quantity)
            ? Math.max(1, Math.floor(signal.quantity))
            : workspace.signal.defaultQuantity,
        reason: typeof signal.reason === 'string' ? signal.reason : 'strategy_studio_signal',
        entryPrice:
          typeof signal.entry_price === 'number'
            ? signal.entry_price
            : typeof signal.entryPrice === 'number'
              ? signal.entryPrice
              : null,
        takeProfit:
          typeof signal.take_profit === 'number'
            ? signal.take_profit
            : typeof signal.takeProfit === 'number'
              ? signal.takeProfit
              : null,
        stopLoss:
          typeof signal.stop_loss === 'number'
            ? signal.stop_loss
            : typeof signal.stopLoss === 'number'
              ? signal.stopLoss
              : null
      });
      setStatus('交易信号已发布到策略总线。');
      await refreshObservability(workspace.workspaceId);
    } catch (publishError) {
      setError(publishError instanceof Error ? publishError.message : '发布交易信号失败');
    } finally {
      setBusyAction(null);
    }
  };

  const _renderExecutionLogs = (logs: StrategyStudioExecutionLogEntry[] | undefined, emptyText: string) => {
    if (!logs || logs.length === 0) {
      return <div className={styles.emptyState}>{emptyText}</div>;
    }
    return (
      <div className={styles.timeline}>
        {logs.map((entry, index) => (
          <div key={`${entry.timestamp}-${entry.phase}-${index}`} className={styles.timelineItem}>
            <div className={styles.timelineHeader}>
              <span className={styles.timelineTime}>{formatTimestamp(entry.timestamp)}</span>
              <span className={`${styles.badge} ${entry.level === 'error' ? styles.badgeBlocked : styles.badgeNeutral}`}>
                {entry.phase}
              </span>
            </div>
            <div className={styles.timelineMessage}>{entry.message}</div>
            {entry.details && Object.keys(entry.details).length > 0 ? (
              <details className={styles.detailsBlock}>
                <summary>查看详情</summary>
                <pre className={styles.preInline}>{formatJson(entry.details)}</pre>
              </details>
            ) : null}
          </div>
        ))}
      </div>
    );
  };

  const _renderStageDataSummary = (node: StrategyStudioWorkflowNode, runState: StrategyStudioNodeRunState | null) => {
    if (runState?.status === 'queued' || runState?.status === 'running') {
      return <div className={styles.emptyState}>{runState.text ?? '当前任务正在执行，请稍候。'}</div>;
    }
    const context = toRecord(runState?.dataContext);
    if (!context) {
      return <div className={styles.emptyState}>当前节点还没有数据上下文，先点击“取数”。</div>;
    }
    const rawNotes = Array.isArray(context.notes) ? context.notes.filter((item): item is string => typeof item === 'string') : [];
    if (node.stageId === 'screener') {
      const marketSnapshots = toRecordList(context.marketSnapshots);
      const measuredSymbols = toStringList(context.symbolsMeasured);
      const scannerResults = toRecordList(context.scannerResults);
      const eligibleSymbols = toRecordList(context.eligibleSymbols);
      const skippedSymbols = toRecordList(context.skippedSymbols);
      const scannerQuery = toRecord(context.scannerQuery);
      const screenerConfig = toRecord(node.config) ?? {};
      const universe = toRecord(context.universe);
      const universeInstrument = typeof universe?.instrument === 'string' ? universe.instrument : workspace.screener.instrument;
      const universeLocation = typeof universe?.locationCode === 'string' ? universe.locationCode : workspace.screener.locationCode;
      const scanCode = typeof scannerQuery?.scanCode === 'string' ? scannerQuery.scanCode : '—';
      const scannerRows = typeof scannerQuery?.numberOfRows === 'number' ? scannerQuery.numberOfRows : Number(scannerQuery?.numberOfRows ?? 0);
      const requireAbnormal = Boolean(context.abnormalOptionsActivityRequired);
      const measurementLimit =
        typeof context.measurementLimit === 'number' ? context.measurementLimit : Number(context.measurementLimit ?? 0);
      let rootCause = '';
      let nextAction = '';
      let conclusion = '程序已经成功完成取数。';
      if (measuredSymbols.length === 0) {
        conclusion = `程序已经完成 scanner 取数，但当前 Universe 下的 ${scanCode} 查询没有返回任何 symbol，因此没有进入后续筛选。`;
        rootCause = '当前没有任何可评估的 symbol 输入到选标流程。';
        nextAction = '先检查当前资产类型/市场范围和 scanner 查询是否合适；现在不是月涨跌幅阈值把标的过滤掉了，而是 scanner 候选池本身为空。';
      } else if (marketSnapshots.length === 0) {
        conclusion = `程序取数成功，但当前没有生成任何可用市场快照。已尝试处理 ${measuredSymbols.length} 个 symbol，其中 ${skippedSymbols.length} 个因为基础数据缺失被跳过。`;
        rootCause = '有候选 symbol，但历史 K 线或期权链等基础数据不完整。';
        nextAction = '先看下方“跳过的 symbol”列表，再决定是调整 Universe，还是补市场数据。';
      } else if (eligibleSymbols.length === 0) {
        conclusion = `程序取数成功，已评估 ${marketSnapshots.length} 个 symbol，但 0 个通过当前 Flow + Momentum 条件。`;
        rootCause = `候选 symbol 已评估完成，但都没有同时通过月涨跌幅${requireAbnormal ? '和异常期权活动' : ''}条件。`;
        nextAction = '这时再去调月涨跌幅阈值、异常期权活动要求、评估上限这些条件才有意义。';
      } else {
        conclusion = `程序取数成功，已评估 ${marketSnapshots.length} 个 symbol，其中 ${eligibleSymbols.length} 个满足当前筛选条件。`;
        rootCause = '流程正常，已有候选结果。';
        nextAction = '可以继续执行技术面分析。';
      }
      return (
        <div className={styles.stack}>
          <div className={styles.resultCard}>
            <div className={styles.smallCardHeader}>
              <strong>本次取数结论</strong>
              <span className={`${styles.badge} ${eligibleSymbols.length > 0 ? styles.badgeReady : styles.badgePartial}`}>
                {eligibleSymbols.length > 0 ? '已命中' : '未命中'}
              </span>
            </div>
            <div className={styles.metricLine}>{conclusion}</div>
            <div className={styles.inlineMeta}>
              <span className={styles.inlineTag}>universe: {findMetadataLabel(instrumentOptions, universeInstrument)}</span>
              <span className={styles.inlineTag}>scope: {findMetadataLabel(locationOptions, universeLocation)}</span>
              <span className={styles.inlineTag}>scan code: {scanCode}</span>
              <span className={styles.inlineTag}>rows: {scannerRows || scannerResults.length}</span>
              <span className={styles.inlineTag}>measure limit: {measurementLimit || measuredSymbols.length}</span>
              <span className={styles.inlineTag}>scanner: {scannerResults.length}</span>
              <span className={styles.inlineTag}>measured: {measuredSymbols.length}</span>
              <span className={styles.inlineTag}>eligible: {eligibleSymbols.length}</span>
            </div>
            <div className={styles.diagnosisGrid}>
              <div className={styles.keyValueCard}>
                <span>阻塞原因</span>
                <strong>{rootCause}</strong>
              </div>
              <div className={styles.keyValueCard}>
                <span>下一步</span>
                <strong>{nextAction}</strong>
              </div>
            </div>
          </div>
          <div className={styles.resultCard}>
            <div className={styles.smallCardHeader}>
              <strong>当前调试筛选条件</strong>
              <button type="button" className={styles.secondaryButton} onClick={() => void handleSaveNodeConfig()} disabled={saving}>
                {saving ? '保存中...' : '保存筛选条件'}
              </button>
            </div>
            <div className={styles.debugGrid}>
              <label className={styles.field}>
                <span className={styles.label}>异常期权活动</span>
                <select
                  className={styles.select}
                  value={String(Boolean(screenerConfig.abnormal_options_activity ?? true))}
                  onChange={(event) =>
                    patchNodeConfig(node.nodeId, {
                      abnormal_options_activity: event.target.value === 'true'
                    })
                  }
                >
                  <option value="true">需要</option>
                  <option value="false">不要求</option>
                </select>
              </label>
              <label className={styles.field}>
                <span className={styles.label}>月涨跌幅阈值 (%)</span>
                <input
                  className={styles.input}
                  type="number"
                  step="0.5"
                  value={String(screenerConfig.monthly_change_threshold_pct ?? 5)}
                  onChange={(event) =>
                    patchNodeConfig(node.nodeId, {
                      monthly_change_threshold_pct: Number(event.target.value) || 0
                    })
                  }
                />
              </label>
              <label className={styles.field}>
                <span className={styles.label}>评估上限</span>
                <input
                  className={styles.input}
                  type="number"
                  min={1}
                  value={String(screenerConfig.top_candidates ?? 10)}
                  onChange={(event) =>
                    patchNodeConfig(node.nodeId, {
                      top_candidates: Math.max(1, Number(event.target.value) || 1)
                    })
                  }
                />
              </label>
              <label className={styles.field}>
                <span className={styles.label}>Shortlist 数量</span>
                <input
                  className={styles.input}
                  type="number"
                  min={1}
                  value={String(screenerConfig.shortlist_size ?? 3)}
                  onChange={(event) =>
                    patchNodeConfig(node.nodeId, {
                      shortlist_size: Math.max(1, Number(event.target.value) || 1)
                    })
                  }
                />
              </label>
              <label className={styles.field}>
                <span className={styles.label}>取 K 线上限</span>
                <input
                  className={styles.input}
                  type="number"
                  min={1}
                  value={String(screenerConfig.measurement_limit ?? 5)}
                  onChange={(event) =>
                    patchNodeConfig(node.nodeId, {
                      measurement_limit: Math.max(1, Number(event.target.value) || 1)
                    })
                  }
                />
              </label>
            </div>
            <div className={styles.metricLine}>这些条件会直接用于下一次“取数”，即使你还没切回节点配置 JSON。</div>
          </div>
          <div className={styles.inlineMeta}>
            <span className={styles.inlineTag}>Universe: {findMetadataLabel(instrumentOptions, universeInstrument)}</span>
            <span className={styles.inlineTag}>范围: {findMetadataLabel(locationOptions, universeLocation)}</span>
            <span className={styles.inlineTag}>Scan Code: {scanCode}</span>
            <span className={styles.inlineTag}>异常期权活动: {requireAbnormal ? '需要' : '不要求'}</span>
            <span className={styles.inlineTag}>涨跌幅阈值: {formatNumber(context.monthlyChangeThresholdPct)}%</span>
            <span className={styles.inlineTag}>Shortlist: {String(context.shortlistSize ?? '—')}</span>
            <span className={styles.inlineTag}>Measured: {measuredSymbols.join(', ') || '—'}</span>
          </div>
          {rawNotes.length > 0 ? (
            <ul className={styles.noteList}>
              {rawNotes.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
          {skippedSymbols.length > 0 ? (
            <div className={styles.resultCard}>
              <div className={styles.smallCardHeader}>
                <strong>跳过的 Symbol</strong>
                <span className={`${styles.badge} ${styles.badgePartial}`}>{skippedSymbols.length}</span>
              </div>
              <div className={styles.tableWrapper}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th>步骤</th>
                      <th>原因</th>
                    </tr>
                  </thead>
                  <tbody>
                    {skippedSymbols.map((item, index) => (
                      <tr key={`${String(item.symbol ?? 'unknown')}-${index}`}>
                        <td>{String(item.symbol ?? '—')}</td>
                        <td>{String(item.step ?? '—')}</td>
                        <td>{String(item.reason ?? '—')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
          {marketSnapshots.length === 0 ? (
            <div className={styles.emptyState}>本次取数已完成，但当前没有筛出任何候选标的或期权流量快照。</div>
          ) : null}
          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>ROC%</th>
                  <th>Flow Premium</th>
                  <th>IV Rank</th>
                  <th>Flow</th>
                  <th>Rel Vol</th>
                  <th>期权活动</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {marketSnapshots.length === 0 ? (
                  <tr>
                    <td colSpan={8} className={styles.emptyCell}>
                      暂无候选数据。
                    </td>
                  </tr>
                ) : null}
                {marketSnapshots.map((item) => (
                  <tr key={String(item.symbol ?? Math.random())}>
                    <td>{String(item.symbol ?? '—')}</td>
                    <td>{formatNumber(item.monthly_roc_pct)}</td>
                    <td>{formatNumber(item.flow_premium)}</td>
                    <td>{formatNumber(item.iv_rank)}</td>
                    <td>{String(item.flow_direction ?? '—')}</td>
                    <td>{formatNumber(item.relative_volume)}</td>
                    <td>{item.abnormal_options_activity ? '异常' : '正常/未知'}</td>
                    <td>
                      {item.data_status === 'scanner_only' && item.momentum_source === 'scanner' ? (
                        <span className={`${styles.badge} ${styles.badgePartial}`}>scanner 代理</span>
                      ) : item.data_status === 'scanner_only' ? (
                        <span className={`${styles.badge} ${styles.badgeBlocked}`}>K线缺失</span>
                      ) : item.passes_momentum_filter ? (
                        item.passes_abnormal_options_filter || !requireAbnormal ? (
                          <span className={`${styles.badge} ${styles.badgeReady}`}>通过</span>
                        ) : (
                          <span className={`${styles.badge} ${styles.badgePartial}`}>未过期权活动</span>
                        )
                      ) : (
                        <span className={`${styles.badge} ${styles.badgeBlocked}`}>未过涨幅</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }
    if (node.stageId === 'technical') {
      const technicalSnapshots = toRecordList(context.technicalSnapshots);
      return (
        <div className={styles.stack}>
          {rawNotes.length > 0 ? (
            <ul className={styles.noteList}>
              {rawNotes.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Close</th>
                  <th>SMA20</th>
                  <th>SMA50</th>
                  <th>RSI14</th>
                  <th>MACD Hist</th>
                  <th>Rel Vol</th>
                  <th>ATR14</th>
                </tr>
              </thead>
              <tbody>
                {technicalSnapshots.length === 0 ? (
                  <tr>
                    <td colSpan={8} className={styles.emptyCell}>
                      本次取数已完成，但没有拿到技术面快照。
                    </td>
                  </tr>
                ) : null}
                {technicalSnapshots.map((item) => {
                  const macd = toRecord(item.macd);
                  return (
                    <tr key={String(item.symbol ?? Math.random())}>
                      <td>{String(item.symbol ?? '—')}</td>
                      <td>{formatNumber(item.close)}</td>
                      <td>{formatNumber(item.sma20)}</td>
                      <td>{formatNumber(item.sma50)}</td>
                      <td>{formatNumber(item.rsi14)}</td>
                      <td>{formatNumber(macd?.histogram)}</td>
                      <td>{formatNumber(item.relative_volume)}</td>
                      <td>{formatNumber(item.atr14)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      );
    }
    if (node.stageId === 'options') {
      const optionChains = toRecordList(context.optionChains);
      return (
        <div className={styles.stack}>
          {rawNotes.length > 0 ? (
            <ul className={styles.noteList}>
              {rawNotes.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
          {optionChains.length === 0 ? <div className={styles.emptyState}>本次取数已完成，但当前没有可展示的期权链数据。</div> : null}
          {optionChains.map((chain) => {
            const contracts = toRecordList(chain.contracts).slice(0, 8);
            return (
              <div key={String(chain.symbol ?? Math.random())} className={styles.resultCard}>
                <div className={styles.smallCardHeader}>
                  <strong>{String(chain.symbol ?? '—')}</strong>
                  <span className={`${styles.badge} ${chain.available ? styles.badgeReady : styles.badgeBlocked}`}>
                    {chain.available ? 'chain ready' : 'chain missing'}
                  </span>
                </div>
                <div className={styles.tableWrapper}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Contract</th>
                        <th>DTE</th>
                        <th>Strike</th>
                        <th>Right</th>
                        <th>Mid</th>
                        <th>Gamma</th>
                        <th>IV</th>
                        <th>OI</th>
                      </tr>
                    </thead>
                    <tbody>
                      {contracts.map((contract) => (
                        <tr key={String(contract.contract ?? Math.random())}>
                          <td>{String(contract.contract ?? '—')}</td>
                          <td>{formatNumber(contract.dte_days, 0)}</td>
                          <td>{formatNumber(contract.strike)}</td>
                          <td>{String(contract.right ?? '—')}</td>
                          <td>{formatNumber(contract.mid)}</td>
                          <td>{formatNumber(contract.gamma, 4)}</td>
                          <td>{formatNumber(contract.iv, 4)}</td>
                          <td>{formatNumber(contract.open_interest, 0)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      );
    }
    const selectedSetup = toRecord(context.selectedSetup);
    return (
      <div className={styles.stack}>
        {rawNotes.length > 0 ? (
          <ul className={styles.noteList}>
            {rawNotes.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
        <div className={styles.keyValueGrid}>
          <div className={styles.keyValueCard}>
            <span>Symbol</span>
            <strong>{String(context.symbol ?? selectedSetup?.symbol ?? '—')}</strong>
          </div>
          <div className={styles.keyValueCard}>
            <span>Mode</span>
            <strong>{String(context.mode ?? '—')}</strong>
          </div>
          <div className={styles.keyValueCard}>
            <span>Quantity</span>
            <strong>{String(context.defaultQuantity ?? '—')}</strong>
          </div>
        </div>
      </div>
    );
  };

  const _renderStageOutputSummary = (node: StrategyStudioWorkflowNode, runState: StrategyStudioNodeRunState | null) => {
    if (runState?.status === 'queued' || runState?.status === 'running') {
      return <div className={styles.emptyState}>{runState.text ?? '当前任务正在执行，请稍候。'}</div>;
    }
    const payload = toRecord(runState?.jsonPayload);
    if (!payload) {
      return <div className={styles.emptyState}>当前节点还没有 AI 输出结果。</div>;
    }
    const candidates = toRecordList(payload.candidates ?? payload.ranked_candidates ?? payload.opportunities);
    if (candidates.length > 0) {
      return (
        <div className={styles.stack}>
          <div className={styles.cardsGrid}>
            {candidates.slice(0, 6).map((item, index) => (
              <div key={`${String(item.symbol ?? item.contract ?? index)}`} className={styles.smallCard}>
                <div className={styles.smallCardHeader}>
                  <strong>{String(item.symbol ?? item.contract ?? `#${index + 1}`)}</strong>
                  {typeof item.score === 'number' ? <span className={`${styles.badge} ${styles.badgeNeutral}`}>Score {formatNumber(item.score)}</span> : null}
                </div>
                {typeof item.reason === 'string' ? <div className={styles.metricLine}>{item.reason}</div> : null}
                {typeof item.entry_price === 'number' ? <div className={styles.metricLine}>Entry: {formatNumber(item.entry_price)}</div> : null}
                {typeof item.take_profit === 'number' ? <div className={styles.metricLine}>TP: {formatNumber(item.take_profit)}</div> : null}
                {typeof item.stop_loss === 'number' ? <div className={styles.metricLine}>SL: {formatNumber(item.stop_loss)}</div> : null}
              </div>
            ))}
          </div>
        </div>
      );
    }
    return (
      <div className={styles.keyValueGrid}>
        {Object.entries(payload).slice(0, 6).map(([key, value]) => (
          <div key={key} className={styles.keyValueCard}>
            <span>{key}</span>
            <strong>{typeof value === 'object' ? '查看详情' : String(value)}</strong>
          </div>
        ))}
      </div>
    );
  };

  const renderWorkflowNodeOutputSummary = (output: unknown) => {
    const payload = toRecord(output);
    if (!payload) {
      return <div className={styles.emptyState}>当前节点还没有输出。</div>;
    }
    const signals = toRecordList(payload.signals);
    if (signals.length > 0) {
      return (
        <div className={styles.cardsGrid}>
          {signals.slice(-4).reverse().map((item, index) => (
            <div key={`${String(item.timestamp ?? index)}`} className={styles.smallCard}>
              <div className={styles.smallCardHeader}>
                <strong>{String(item.action ?? 'signal')}</strong>
                <span className={`${styles.badge} ${styles.badgeNeutral}`}>{String(item.symbol ?? '—')}</span>
              </div>
              <div className={styles.metricLine}>时间: {formatTimestamp(typeof item.timestamp === 'string' ? item.timestamp : null)}</div>
              <div className={styles.metricLine}>价格: {formatNumber(item.price)}</div>
              <div className={styles.metricLine}>止损: {formatNumber(item.stopLoss)}</div>
            </div>
          ))}
        </div>
      );
    }
    return (
      <div className={styles.keyValueGrid}>
        {Object.entries(payload).slice(0, 8).map(([key, value]) => (
          <div key={key} className={styles.keyValueCard}>
            <span>{key}</span>
            <strong>{typeof value === 'object' ? '查看详情' : String(value)}</strong>
          </div>
        ))}
      </div>
    );
  };

  const renderOverviewTab = () => (
    <div className={styles.tabContent}>
      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>策略概览</h2>
            <p className={styles.sectionHint}>当前页面以 workflow 为主对象；发布后才会生成对应策略绑定和运行记录。</p>
          </div>
          <span className={`${styles.badge} ${workspace.binding.online ? styles.badgeReady : styles.badgePartial}`}>
            {workspaceStatusLabel(workspace)}
          </span>
        </div>
        <div className={styles.formGrid}>
          <label className={styles.field}>
            <span className={styles.label}>策略显示名</span>
            <input
              className={styles.input}
              value={workspace.name}
              onChange={(event) => setWorkspace((prev) => ({ ...prev, name: event.target.value }))}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>执行策略名</span>
            <input
              className={styles.input}
              value={workspace.strategyName}
              onChange={(event) => setWorkspace((prev) => ({ ...prev, strategyName: event.target.value }))}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>运行模式</span>
            <select
              className={styles.select}
              value={workspace.signal.mode}
              onChange={(event) =>
                setWorkspace((prev) => ({
                  ...prev,
                  signal: {
                    ...prev.signal,
                    mode: event.target.value === 'live' ? 'live' : 'paper'
                  }
                }))
              }
            >
              <option value="paper">paper</option>
              <option value="live">live</option>
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>默认工作流</span>
            <select
              className={styles.select}
              value={workspace.selectedWorkflowId ?? ''}
              onChange={(event) => {
                const nextWorkflowId = event.target.value || null;
                setWorkspace((previous) => ({ ...previous, selectedWorkflowId: nextWorkflowId }));
                const nextWorkflow = (workspace.workflowDefinitions ?? []).find((item) => item.workflowId === nextWorkflowId);
                setWorkflowNodeConfigInputs(buildDagNodeConfigInputs(nextWorkflow?.nodes ?? []));
                setSelectedWorkflowNodeId(nextWorkflow?.nodes[0]?.nodeId ?? '');
              }}
            >
              {(workspace.workflowDefinitions ?? []).map((item) => (
                <option key={item.workflowId} value={item.workflowId}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>运行 Symbol</span>
            <input
              className={styles.input}
              value={activeWorkflow?.executionProfile.symbol ?? ''}
              onChange={(event) =>
                updateActiveWorkflow((workflow) => ({
                  ...workflow,
                  executionProfile: {
                    ...workflow.executionProfile,
                    symbol: event.target.value
                  }
                }))
              }
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>运行周期</span>
            <input
              className={styles.input}
              value={activeWorkflow?.executionProfile.timeframe ?? ''}
              onChange={(event) =>
                updateActiveWorkflow((workflow) => ({
                  ...workflow,
                  executionProfile: {
                    ...workflow.executionProfile,
                    timeframe: event.target.value
                  }
                }))
              }
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>资产类型</span>
            <select
              className={styles.select}
              value={workspace.screener.instrument}
              onChange={(event) =>
                setWorkspace((prev) => ({
                  ...prev,
                  screener: { ...prev.screener, instrument: event.target.value }
                }))
              }
            >
              {(instrumentOptions.length > 0 ? instrumentOptions : [{ value: 'STK', label: 'US Stocks', description: null }]).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>市场范围</span>
            <select
              className={styles.select}
              value={workspace.screener.locationCode}
              onChange={(event) =>
                setWorkspace((prev) => ({
                  ...prev,
                  screener: { ...prev.screener, locationCode: event.target.value }
                }))
              }
            >
              {(locationOptions.length > 0 ? locationOptions : [{ value: 'STK.US.MAJOR', label: 'Listed/NASDAQ', description: null }]).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>主分析周期</span>
            <input
              className={styles.input}
              value={workspace.technical.primaryInterval}
              onChange={(event) =>
                setWorkspace((prev) => ({
                  ...prev,
                  technical: { ...prev.technical, primaryInterval: event.target.value }
                }))
              }
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>执行周期</span>
            <input
              className={styles.input}
              value={workspace.technical.executionInterval}
              onChange={(event) =>
                setWorkspace((prev) => ({
                  ...prev,
                  technical: { ...prev.technical, executionInterval: event.target.value }
                }))
              }
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>持仓天数</span>
            <input
              className={styles.input}
              type="number"
              min={1}
              value={workspace.technical.holdingPeriodDays}
              onChange={(event) =>
                setWorkspace((prev) => ({
                  ...prev,
                  technical: { ...prev.technical, holdingPeriodDays: Math.max(1, Number(event.target.value) || 1) }
                }))
              }
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>目标 DTE</span>
            <input
              className={styles.input}
              type="number"
              min={1}
              value={workspace.options.targetDteDays}
              onChange={(event) =>
                setWorkspace((prev) => ({
                  ...prev,
                  options: { ...prev.options, targetDteDays: Math.max(1, Number(event.target.value) || 1) }
                }))
              }
            />
          </label>
          <label className={`${styles.field} ${styles.fieldSpanFull}`}>
            <span className={styles.label}>备注</span>
            <textarea
              className={styles.textarea}
              value={workspace.notes ?? ''}
              onChange={(event) => setWorkspace((prev) => ({ ...prev, notes: event.target.value }))}
            />
          </label>
        </div>
        <div className={styles.inlineMeta}>
          <span className={styles.inlineTag}>当前 Universe: {findMetadataLabel(instrumentOptions, workspace.screener.instrument)}</span>
          <span className={styles.inlineTag}>范围: {findMetadataLabel(locationOptions, workspace.screener.locationCode)}</span>
        </div>
      </section>

      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>工作流摘要</h2>
            <p className={styles.sectionHint}>Strategy Studio 的 setup 工作流是“取数/计算 -&gt; AI 分析 -&gt; 结果持久化/审计”。</p>
          </div>
        </div>
        <div className={styles.summaryList}>
          {(blueprint?.sourcePromptSummary ?? []).map((item) => (
            <div key={item} className={styles.summaryItem}>
              {item}
            </div>
          ))}
        </div>
      </section>

      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>期权数据能力</h2>
            <p className={styles.sectionHint}>定价节点优先依赖 market_data 的期权链与 Greeks 能力。</p>
          </div>
          <span className={`${styles.badge} ${capabilityTone(capability)}`}>{capability?.readiness ?? 'unknown'}</span>
        </div>
        <div className={styles.keyValueGrid}>
          <div className={styles.keyValueCard}>
            <span>Contract</span>
            <strong>{capability?.contractSupport ? 'Ready' : 'Missing'}</strong>
          </div>
          <div className={styles.keyValueCard}>
            <span>Option Chain</span>
            <strong>{capability?.optionChainSupport ? 'Ready' : 'Missing'}</strong>
          </div>
          <div className={styles.keyValueCard}>
            <span>Greeks</span>
            <strong>{capability?.greeksSnapshotSupport ? 'Ready' : 'Missing'}</strong>
          </div>
        </div>
        {capability?.notes?.length ? (
          <ul className={styles.noteList}>
            {capability.notes.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );

  const renderWorkflowTab = () => (
    <div className={styles.tabContent}>
      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>工作流节点</h2>
            <p className={styles.sectionHint}>当前页面优先展示 DAG 工作流定义，支持校验、运行，并查看每个节点的输入输出。</p>
          </div>
          <div className={styles.inlineActions}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => void handleValidateWorkflow()}
              disabled={busyAction === 'validate-workflow' || !activeWorkflow}
            >
              {busyAction === 'validate-workflow' ? '校验中...' : '校验工作流'}
            </button>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={() => void handleRunWorkflow()}
              disabled={busyAction === 'run-workflow' || !activeWorkflow}
            >
              {busyAction === 'run-workflow' ? '运行中...' : '运行工作流'}
            </button>
          </div>
        </div>
        {activeWorkflow ? (
          <div className={styles.stack}>
            <div className={styles.inlineMeta}>
              <span className={styles.inlineTag}>workflow: {activeWorkflow.name}</span>
              <span className={styles.inlineTag}>mode: {activeWorkflow.executionProfile.mode}</span>
              <span className={styles.inlineTag}>symbol: {activeWorkflow.executionProfile.symbol || '—'}</span>
              <span className={styles.inlineTag}>timeframe: {activeWorkflow.executionProfile.timeframe || '—'}</span>
              <span className={styles.inlineTag}>nodes: {activeWorkflow.nodes.length}</span>
              <span className={styles.inlineTag}>edges: {activeWorkflow.edges.length}</span>
            </div>
            {workflowValidationIssues.length > 0 ? (
              <div className={styles.stack}>
                {workflowValidationIssues.map((issue, index) => (
                  <div
                    key={`${issue.path}-${index}`}
                    className={issue.severity === 'error' ? styles.inlineError : styles.runStatusCard}
                  >
                    <strong>{issue.severity.toUpperCase()}</strong>
                    <div className={styles.metricLine}>{issue.path}</div>
                    <div className={styles.metricLine}>{issue.message}</div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <div className={styles.emptyState}>当前工作流还没有可编辑的 DAG 节点定义。</div>
        )}
        <div className={styles.workflowLayout}>
          <div className={styles.nodeRail}>
            {(activeWorkflow?.nodes ?? []).map((node, index) => {
              const runState = selectedWorkflowRun?.nodeRuns.find((item) => item.nodeId === node.nodeId) ?? null;
              return (
                <button
                  key={node.nodeId}
                  type="button"
                  className={`${styles.nodeRailItem} ${selectedWorkflowNode?.nodeId === node.nodeId ? styles.nodeRailItemActive : ''}`}
                  onClick={() => setSelectedWorkflowNodeId(node.nodeId)}
                >
                  <div className={styles.nodeRailMain}>
                    <span className={styles.nodeRailIndex}>{index + 1}</span>
                    <div>
                      <strong>{node.title}</strong>
                      <p>{node.description ?? node.type}</p>
                    </div>
                  </div>
                  <span
                    className={`${styles.badge} ${
                      runState?.status === 'completed'
                        ? styles.badgeReady
                        : runState?.status === 'failed'
                          ? styles.badgeBlocked
                          : styles.badgeNeutral
                    }`}
                  >
                    {runState?.status ?? '未执行'}
                  </span>
                </button>
              );
            })}
          </div>

          {selectedWorkflowNode ? (
            <div className={styles.nodeDetail}>
              <div className={styles.sectionHeader}>
                <div>
                  <h3 className={styles.sectionTitle}>{selectedWorkflowNode.title}</h3>
                  <p className={styles.sectionHint}>{selectedWorkflowNode.description ?? selectedWorkflowNode.type}</p>
                </div>
                <span className={`${styles.badge} ${styles.badgeNeutral}`}>{selectedWorkflowNode.type}</span>
              </div>
              <div className={styles.subTabBar}>
                <button
                  type="button"
                  className={`${styles.tabButton} ${nodeDetailTab === 'config' ? styles.tabButtonActive : ''}`}
                  onClick={() => setNodeDetailTab('config')}
                >
                  节点配置
                </button>
                <button
                  type="button"
                  className={`${styles.tabButton} ${nodeDetailTab === 'run' ? styles.tabButtonActive : ''}`}
                  onClick={() => setNodeDetailTab('run')}
                >
                  运行与结果
                </button>
              </div>

              {nodeDetailTab === 'config' ? (
                <div className={styles.stack}>
                  <div className={styles.inlineActions}>
                    <button
                      type="button"
                      className={styles.primaryButton}
                      onClick={() => void handleSaveNodeConfig()}
                      disabled={saving}
                    >
                      {saving ? '保存中...' : '保存节点设置'}
                    </button>
                  </div>
                  <div className={styles.formGrid}>
                    <label className={styles.field}>
                      <span className={styles.label}>节点标题</span>
                      <input
                        className={styles.input}
                        value={selectedWorkflowNode.title}
                        onChange={(event) => updateWorkflowNode(selectedWorkflowNode.nodeId, { title: event.target.value })}
                      />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.label}>节点类型</span>
                      <input className={styles.input} value={selectedWorkflowNode.type} readOnly />
                    </label>
                    <label className={`${styles.field} ${styles.fieldSpanFull}`}>
                      <span className={styles.label}>节点说明</span>
                      <textarea
                        className={styles.textarea}
                        value={selectedWorkflowNode.description ?? ''}
                        onChange={(event) => updateWorkflowNode(selectedWorkflowNode.nodeId, { description: event.target.value })}
                      />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.label}>输入键</span>
                      <input
                        className={styles.input}
                        value={
                          nodeRegistry.find((item) => item.nodeType === selectedWorkflowNode.type)?.inputKeys.join(', ') ?? '—'
                        }
                        readOnly
                      />
                    </label>
                    <label className={`${styles.field} ${styles.fieldSpanFull}`}>
                      <span className={styles.label}>节点配置 JSON</span>
                      <textarea
                        className={styles.codeArea}
                        value={workflowNodeConfigInputs[selectedWorkflowNode.nodeId] ?? '{}'}
                        onChange={(event) =>
                          setWorkflowNodeConfigInputs((previous) => ({
                            ...previous,
                            [selectedWorkflowNode.nodeId]: event.target.value
                          }))
                        }
                      />
                    </label>
                  </div>
                </div>
              ) : (
                <div className={styles.stack}>
                  <div className={selectedWorkflowNodeRun?.error ? styles.inlineError : styles.runStatusCard}>
                    <div className={styles.smallCardHeader}>
                      <strong>当前节点状态</strong>
                      <span
                        className={`${styles.badge} ${
                          selectedWorkflowNodeRun?.status === 'failed'
                            ? styles.badgeBlocked
                            : selectedWorkflowNodeRun?.status === 'completed'
                              ? styles.badgeReady
                              : styles.badgeNeutral
                        }`}
                      >
                        {selectedWorkflowNodeRun?.status ?? 'idle'}
                      </span>
                    </div>
                    <div className={styles.metricLine}>
                      {selectedWorkflowNodeRun?.error ??
                        (selectedWorkflowRun?.error && selectedWorkflowRun.outputNodeId === selectedWorkflowNode.nodeId
                          ? selectedWorkflowRun.error
                          : '先点击“校验工作流”，再点击“运行工作流”。')}
                    </div>
                    <div className={styles.inlineMeta}>
                      <span className={styles.inlineTag}>Run ID: {selectedWorkflowRun?.runId ?? '—'}</span>
                      <span className={styles.inlineTag}>开始: {formatTimestamp(selectedWorkflowNodeRun?.startedAt ?? null)}</span>
                      <span className={styles.inlineTag}>结束: {formatTimestamp(selectedWorkflowNodeRun?.finishedAt ?? null)}</span>
                      <span className={styles.inlineTag}>耗时: {formatNumber(selectedWorkflowNodeRun?.durationMs)}</span>
                    </div>
                  </div>

                  <div className={styles.resultGrid}>
                    <div className={styles.resultCard}>
                      <div className={styles.smallCardHeader}>
                        <h4 className={styles.resultTitle}>节点输入</h4>
                        <span className={`${styles.badge} ${selectedWorkflowNodeRun?.status === 'completed' ? styles.badgeReady : styles.badgeNeutral}`}>
                          {selectedWorkflowNodeRun?.status ?? 'idle'}
                        </span>
                      </div>
                      {selectedWorkflowNodeRun?.inputs && Object.keys(selectedWorkflowNodeRun.inputs).length > 0 ? (
                        <pre className={styles.preBlock}>{formatJson(selectedWorkflowNodeRun.inputs)}</pre>
                      ) : (
                        <div className={styles.emptyState}>当前节点没有上游输入，或本次运行尚未执行到该节点。</div>
                      )}
                    </div>
                    <div className={styles.resultCard}>
                      <h4 className={styles.resultTitle}>节点输出</h4>
                      {renderWorkflowNodeOutputSummary(selectedWorkflowNodeRun?.output)}
                      <details className={styles.detailsBlock}>
                        <summary>查看原始 JSON</summary>
                        <pre className={styles.preBlock}>{formatJson(selectedWorkflowNodeRun?.output ?? {})}</pre>
                      </details>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );

  const renderBindingTab = () => (
    <div className={styles.tabContent}>
      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>策略绑定</h2>
            <p className={styles.sectionHint}>Strategy Studio 只产出交易信号；真正执行的是策略服务中的绑定策略。</p>
          </div>
          <div className={styles.inlineActions}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => void handleBuildDraft()}
              disabled={busyAction === 'draft' || saving}
            >
              生成策略草稿
            </button>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={() => void handleCreateBoundStrategy()}
              disabled={busyAction === 'binding'}
            >
              创建并绑定
            </button>
          </div>
        </div>

        <div className={styles.formGrid}>
          <label className={styles.field}>
            <span className={styles.label}>已绑定策略</span>
            <input
              className={styles.input}
              value={workspace.binding.strategyName ?? workspace.binding.strategyId ?? ''}
              placeholder="尚未绑定"
              readOnly
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>选择已有策略</span>
            <select
              className={styles.select}
              value={bindingStrategyId}
              onChange={(event) => setBindingStrategyId(event.target.value)}
            >
              <option value="">请选择</option>
              {strategies.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({item.status})
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className={styles.inlineActions}>
          <button type="button" className={styles.secondaryButton} onClick={() => void handleBindExistingStrategy()}>
            绑定所选策略
          </button>
          <button type="button" className={styles.primaryButton} onClick={() => void handleToggleOnline()} disabled={busyAction === 'deploy'}>
            {workspace.binding.online ? '下线策略' : '上线策略'}
          </button>
        </div>

        {draft ? (
          <div className={styles.resultCard}>
            <h4 className={styles.resultTitle}>策略草稿</h4>
            <pre className={styles.preBlock}>{formatJson(draft.strategyPayload)}</pre>
            {draft.notes?.length ? (
              <ul className={styles.noteList}>
                {draft.notes.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );

  const renderRunsTab = () => (
    <div className={styles.tabContent}>
      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>工作流运行记录</h2>
            <p className={styles.sectionHint}>展示最近一次 DAG run 的节点状态，以及历史 run 列表。</p>
          </div>
          <div className={styles.inlineActions}>
            {selectedWorkflowRun?.output && toRecord(selectedWorkflowRun.output)?.latestSignal ? (
              <button type="button" className={styles.primaryButton} onClick={() => void handlePublishSelectedSignal()} disabled={busyAction === 'publish'}>
                发布当前信号
              </button>
            ) : null}
          </div>
        </div>
        <div className={styles.runSummaryGrid}>
          {(activeWorkflow?.nodes ?? []).map((node) => {
            const state = selectedWorkflowRun?.nodeRuns.find((item) => item.nodeId === node.nodeId);
            return (
              <div key={node.nodeId} className={styles.smallCard}>
                <div className={styles.smallCardHeader}>
                  <strong>{node.title}</strong>
                  <span
                    className={`${styles.badge} ${
                      state?.status === 'completed'
                        ? styles.badgeReady
                        : state?.status === 'failed'
                          ? styles.badgeBlocked
                          : styles.badgeNeutral
                    }`}
                  >
                    {state?.status ?? 'idle'}
                  </span>
                </div>
                <div className={styles.metricLine}>开始: {formatTimestamp(state?.startedAt)}</div>
                <div className={styles.metricLine}>结束: {formatTimestamp(state?.finishedAt)}</div>
                <div className={styles.metricLine}>耗时: {formatNumber(state?.durationMs)}</div>
                <div className={styles.metricLine}>{state?.error ?? node.type}</div>
              </div>
            );
          })}
        </div>
        <div className={styles.tableWrapper}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Run ID</th>
                <th>Workflow</th>
                <th>状态</th>
                <th>开始</th>
                <th>结束</th>
              </tr>
            </thead>
            <tbody>
              {Object.values(workspace.workflowRuns ?? {})
                .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
                .map((run) => (
                  <tr key={run.runId} onClick={() => setSelectedWorkflowRunId(run.runId)} className={styles.clickableRow}>
                    <td>{run.runId}</td>
                    <td>{run.workflowId}</td>
                    <td>{run.status}</td>
                    <td>{formatTimestamp(run.startedAt)}</td>
                    <td>{formatTimestamp(run.finishedAt)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        {selectedWorkflowRun ? (
          <div className={styles.resultCard}>
            <div className={styles.smallCardHeader}>
              <strong>选中 Run 输出</strong>
              <span
                className={`${styles.badge} ${
                  selectedWorkflowRun.status === 'completed' ? styles.badgeReady : selectedWorkflowRun.status === 'failed' ? styles.badgeBlocked : styles.badgeNeutral
                }`}
              >
                {selectedWorkflowRun.status}
              </span>
            </div>
            <pre className={styles.preBlock}>{formatJson(selectedWorkflowRun.output ?? {})}</pre>
          </div>
        ) : null}
      </section>

      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>Audit 事件</h2>
            <p className={styles.sectionHint}>上线后每一步都会提交到 audit，异常会被 audit issues 捕获。</p>
          </div>
        </div>
        <div className={styles.logList}>
          {auditEvents.length === 0 ? <div className={styles.emptyState}>暂无 audit 事件。</div> : null}
          {auditEvents.map((item) => (
            <div key={item.eventId} className={styles.logCard}>
              <div className={styles.smallCardHeader}>
                <strong>{item.eventName}</strong>
                <span className={`${styles.badge} ${item.level === 'error' ? styles.badgeBlocked : styles.badgeReady}`}>
                  {item.level}
                </span>
              </div>
              <div className={styles.logMetaRow}>
                <span>{formatTimestamp(item.eventTime)}</span>
                <span>{item.stage}</span>
                <span>{item.service}</span>
              </div>
              <details className={styles.detailsBlock}>
                <summary>查看参数</summary>
                <pre className={styles.preInline}>{formatJson(item.params)}</pre>
              </details>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>异常与 AI 日志</h2>
            <p className={styles.sectionHint}>同一策略下汇总展示 audit issues 和对应的 LLM 请求日志。</p>
          </div>
        </div>
        <div className={styles.splitGrid}>
          <div className={styles.subPanel}>
            <h3 className={styles.subTitle}>Audit Issues</h3>
            {filteredIssues.length === 0 ? <div className={styles.emptyState}>暂无异常。</div> : null}
            {filteredIssues.map((item) => (
              <div key={item.id} className={styles.logCard}>
                <div className={styles.smallCardHeader}>
                  <strong>{item.title}</strong>
                  <span className={`${styles.badge} ${item.severity === 'critical' || item.severity === 'high' ? styles.badgeBlocked : styles.badgePartial}`}>
                    {item.severity}
                  </span>
                </div>
                <div className={styles.logMetaRow}>
                  <span>{formatTimestamp(item.detectedAt)}</span>
                  <span>{item.stage}</span>
                  <span>{item.status}</span>
                </div>
                <details className={styles.detailsBlock}>
                  <summary>查看详情</summary>
                  <pre className={styles.preInline}>{formatJson(item.details)}</pre>
                </details>
              </div>
            ))}
          </div>
          <div className={styles.subPanel}>
            <h3 className={styles.subTitle}>LLM Logs</h3>
            {filteredLogs.length === 0 ? <div className={styles.emptyState}>暂无 AI 日志。</div> : null}
            {filteredLogs.slice(0, 20).map((item) => (
              <div key={item.id} className={styles.logCard}>
                <div className={styles.smallCardHeader}>
                  <strong>{item.module}</strong>
                  <span className={`${styles.badge} ${item.status === 'ok' ? styles.badgeReady : styles.badgeBlocked}`}>
                    {item.status}
                  </span>
                </div>
                <div className={styles.logMetaRow}>
                  <span>{formatTimestamp(item.timestamp)}</span>
                  <span>{item.template_id ?? 'no-template'}</span>
                  <span>{item.model ?? 'no-model'}</span>
                </div>
                <div className={styles.metricLine}>Request ID: {item.request_id ?? '-'}</div>
                <div className={styles.metricLine}>耗时: {item.duration_ms ? `${item.duration_ms} ms` : '—'}</div>
                {item.error ? <div className={styles.inlineError}>{item.error}</div> : null}
                <details className={styles.detailsBlock}>
                  <summary>查看请求/响应</summary>
                  <pre className={styles.preInline}>{formatJson(item.response_payload ?? item.request_payload ?? {})}</pre>
                </details>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );

  const renderPromptsTab = () => (
    <div className={styles.tabContent}>
      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>Prompt 模板维护</h2>
            <p className={styles.sectionHint}>每个 workflow 节点都绑定某个 module 下的 Prompt 模板，交互方式保持和 `/news-llm-trade` 一致。</p>
          </div>
          <div className={styles.inlineActions}>
            {selectedNode ? (
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setTemplates((previous) => [...previous, createPromptTemplate(STAGE_META[selectedNode.stageId].module)])}
              >
                新增当前节点模板
              </button>
            ) : null}
            <button type="button" className={styles.primaryButton} onClick={() => void handleSaveTemplates()} disabled={busyAction === 'save-prompts'}>
              保存模板
            </button>
          </div>
        </div>
        <div className={styles.templateList}>
          {studioTemplates.map((template) => (
            <div key={template.id} className={styles.templateCard}>
              <div className={styles.formGrid}>
                <label className={styles.field}>
                  <span className={styles.label}>名称</span>
                  <input
                    className={styles.input}
                    value={template.name}
                    onChange={(event) =>
                      setTemplates((previous) =>
                        previous.map((item) => (item.id === template.id ? { ...item, name: event.target.value } : item))
                      )
                    }
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>模块</span>
                  <input className={styles.input} value={template.module} readOnly />
                </label>
                <label className={`${styles.field} ${styles.fieldSpanFull}`}>
                  <span className={styles.label}>模板内容</span>
                  <textarea
                    className={styles.codeArea}
                    value={template.template}
                    onChange={(event) =>
                      setTemplates((previous) =>
                        previous.map((item) => (item.id === template.id ? { ...item, template: event.target.value } : item))
                      )
                    }
                  />
                </label>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );

  return (
    <div className={layoutStyles.page}>
      <PageHeader
        title="Strategy Studio"
        description="以 workflow 作为一等对象进行定义、运行和发布。每个节点都遵循“先准备结构化数据，再交给 AI 分析”的执行模式。"
        actions={[
          { label: '新建工作流', variant: 'outline', onClick: () => void handleCreateWorkflow(), disabled: busyAction === 'create-workflow' },
          { label: saving ? '保存中...' : '保存当前工作流', variant: 'primary', onClick: () => void handleWorkspaceSave(), disabled: saving }
        ]}
        headerMeta={
          <div className={styles.headerMeta}>
            <span className={`${styles.badge} ${workspace.binding.online ? styles.badgeReady : styles.badgeNeutral}`}>
              {workspaceStatusLabel(workspace)}
            </span>
            <span className={`${styles.badge} ${capabilityTone(capability)}`}>Options {capability?.readiness ?? 'unknown'}</span>
          </div>
        }
      />

      {status ? <div className={`${styles.message} ${styles.messageSuccess}`}>{status}</div> : null}
      {error ? <div className={`${styles.message} ${styles.messageError}`}>{error}</div> : null}

      <div className={styles.pageLayout}>
        <aside className={styles.sidebar}>
          <div className={styles.sidebarHeader}>
            <h2 className={styles.sidebarTitle}>工作流列表</h2>
            <span className={styles.sidebarHint}>{workflowCatalog.length} 个</span>
          </div>
          <div className={styles.workspaceList}>
            {workflowCatalog.map((item) => (
              <div key={item.workflowId} className={`${styles.workspaceItem} ${item.workflowId === selectedWorkflowCatalogId ? styles.workspaceItemActive : ''}`}>
                <button type="button" className={styles.workspaceButton} onClick={() => void handleSelectWorkflow(item.workflowId)}>
                  <strong>{item.name}</strong>
                  <span>{item.category ?? 'general'}</span>
                  <span className={styles.workspaceMeta}>{item.boundStrategyName ?? item.boundStrategyId ?? '未发布'}</span>
                </button>
                <button type="button" className={styles.iconButton} onClick={() => void handleDeleteWorkflow(item.workflowId)}>
                  删除
                </button>
              </div>
            ))}
          </div>
        </aside>

        <section className={styles.detailPane}>
          <div className={styles.detailHeader}>
            <div>
              <h2 className={styles.detailTitle}>{activeWorkflow?.name ?? workspace.strategyName}</h2>
              <p className={styles.detailHint}>Workflow ID: {activeWorkflow?.workflowId ?? workspace.selectedWorkflowId ?? '—'}</p>
            </div>
            {loading ? <span className={styles.loadingLabel}>加载中...</span> : null}
          </div>

          <nav className={styles.tabBar}>
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`${styles.tabButton} ${activeTab === tab.id ? styles.tabButtonActive : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {activeTab === 'overview' ? renderOverviewTab() : null}
          {activeTab === 'workflow' ? renderWorkflowTab() : null}
          {activeTab === 'binding' ? renderBindingTab() : null}
          {activeTab === 'runs' ? renderRunsTab() : null}
          {activeTab === 'prompts' ? renderPromptsTab() : null}
        </section>
      </div>
    </div>
  );
}

export default StrategyStudioPage;

import { useCallback, useEffect, useMemo, useState } from 'react';
import PageHeader from './components/PageHeader';
import layoutStyles from './PageLayout.module.css';
import styles from './StrategyStudioPage.module.css';
import {
  buildStrategyStudioDraft,
  createStrategyStudioWorkspace,
  deleteStrategyStudioWorkspace,
  fetchStrategyStudioBlueprint,
  fetchStrategyStudioOptionsCapability,
  fetchStrategyStudioWorkspaceById,
  fetchStrategyStudioWorkspaces,
  publishStrategyStudioSignal,
  runStrategyStudioStage,
  saveStrategyStudioWorkspaceById,
  selectStrategyStudioWorkspace,
  updateStrategyStudioBinding,
  type StrategyStudioBlueprintResponse,
  type StrategyStudioBinding,
  type StrategyStudioDraftResponse,
  type StrategyStudioNodeRunState,
  type StrategyStudioOptionsCapability,
  type StrategyStudioStageRunResponse,
  type StrategyStudioWorkflowNode,
  type StrategyStudioWorkspace,
  type StrategyStudioWorkspaceSummary
} from '@services/strategyStudioApi';
import {
  createStrategyRequest,
  listStrategiesMapped,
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

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'overview', label: '策略配置' },
  { id: 'workflow', label: '工作流' },
  { id: 'binding', label: '绑定上线' },
  { id: 'runs', label: '运行状态' },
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
      scanner_subscription: {
        instrument: 'STK',
        location_code: 'STK.US.MAJOR',
        scan_code: 'TOP_PERC_GAIN',
        number_of_rows: 15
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
  watchlistSymbols: ['NVDA', 'TSLA', 'META'],
  screener: {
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
    binding: {
      ...DEFAULT_WORKSPACE.binding,
      ...(source.binding ?? {})
    },
    workflowNodes: nodes.map((node) => ({
      ...createWorkflowNode(node.stageId),
      ...node,
      config: node.config ?? STAGE_META[node.stageId].defaultConfig()
    })),
    stageRuns: source.stageRuns ?? {}
  };
};

const toWatchlist = (value: string): string[] =>
  value
    .split(',')
    .map((item) => item.trim().toUpperCase())
    .filter(Boolean);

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
  const [workspaces, setWorkspaces] = useState<StrategyStudioWorkspaceSummary[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(DEFAULT_WORKSPACE.workspaceId);
  const [workspace, setWorkspace] = useState<StrategyStudioWorkspace>(DEFAULT_WORKSPACE);
  const [watchlistInput, setWatchlistInput] = useState(DEFAULT_WORKSPACE.watchlistSymbols.join(', '));
  const [nodeConfigInputs, setNodeConfigInputs] = useState<Record<string, string>>(
    buildNodeConfigInputs(DEFAULT_WORKSPACE.workflowNodes)
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string>(DEFAULT_WORKSPACE.workflowNodes[0].nodeId);
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [blueprint, setBlueprint] = useState<StrategyStudioBlueprintResponse | null>(null);
  const [capability, setCapability] = useState<StrategyStudioOptionsCapability | null>(null);
  const [templates, setTemplates] = useState<LlmPromptTemplate[]>([]);
  const [llmLogs, setLlmLogs] = useState<LlmLogEntry[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventItem[]>([]);
  const [auditIssues, setAuditIssues] = useState<AuditIssue[]>([]);
  const [strategies, setStrategies] = useState<StrategyItem[]>([]);
  const [draft, setDraft] = useState<StrategyStudioDraftResponse | null>(null);
  const [bindingStrategyId, setBindingStrategyId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyAction, setBusyAction] = useState<
    'create-workspace' | 'run-node' | 'binding' | 'deploy' | 'draft' | 'publish' | 'save-prompts' | null
  >(null);
  const [busyNodeId, setBusyNodeId] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedNode = useMemo(
    () => workspace.workflowNodes.find((node) => node.nodeId === selectedNodeId) ?? workspace.workflowNodes[0] ?? null,
    [selectedNodeId, workspace.workflowNodes]
  );

  const studioTemplates = useMemo(
    () => templates.filter((template) => STUDIO_MODULES.has(template.module)),
    [templates]
  );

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

  const selectedNodeTemplates = useMemo(() => {
    if (!selectedNode) return [];
    return studioTemplates.filter((template) => template.module === STAGE_META[selectedNode.stageId].module);
  }, [selectedNode, studioTemplates]);

  const selectedNodeRun = useMemo<StrategyStudioNodeRunState | null>(() => {
    if (!selectedNode) return null;
    return workspace.stageRuns[selectedNode.nodeId] ?? null;
  }, [selectedNode, workspace.stageRuns]);

  const hydrateWorkspace = useCallback((nextWorkspace: StrategyStudioWorkspace) => {
    const normalized = normaliseWorkspace(nextWorkspace);
    setWorkspace(normalized);
    setSelectedWorkspaceId(normalized.workspaceId);
    setWatchlistInput(normalized.watchlistSymbols.join(', '));
    setNodeConfigInputs(buildNodeConfigInputs(normalized.workflowNodes));
    setSelectedNodeId((previous) =>
      normalized.workflowNodes.some((node) => node.nodeId === previous)
        ? previous
        : normalized.workflowNodes[0]?.nodeId ?? ''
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
    async (preferredWorkspaceId?: string | null) => {
      if (!token) {
        setError('当前尚未登录，无法读取 Strategy Studio。');
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const [workspaceList, blueprintResponse, capabilityResponse, templateResponse, strategyItems] =
          await Promise.all([
            fetchStrategyStudioWorkspaces(token),
            fetchStrategyStudioBlueprint(token),
            fetchStrategyStudioOptionsCapability(token),
            fetchLlmTemplates(token),
            listStrategiesMapped(token)
          ]);
        const resolvedWorkspaceId =
          preferredWorkspaceId ??
          workspaceList.selectedWorkspaceId ??
          workspaceList.items[0]?.workspaceId ??
          DEFAULT_WORKSPACE.workspaceId;
        const workspaceResponse = await fetchStrategyStudioWorkspaceById(token, resolvedWorkspaceId);
        setWorkspaces(workspaceList.items ?? []);
        hydrateWorkspace(workspaceResponse.workspace);
        setBlueprint(blueprintResponse);
        setCapability(capabilityResponse);
        setTemplates(templateResponse.templates ?? []);
        setStrategies(strategyItems);
        await refreshObservability(workspaceResponse.workspace.workspaceId);
      } catch (refreshError) {
        setError(refreshError instanceof Error ? refreshError.message : '加载 Strategy Studio 失败');
      } finally {
        setLoading(false);
      }
    },
    [hydrateWorkspace, refreshObservability, token]
  );

  useEffect(() => {
    void refreshPage(selectedWorkspaceId);
  }, [refreshPage, selectedWorkspaceId]);

  const buildWorkspaceDraft = (): StrategyStudioWorkspace => {
    const nextNodes = workspace.workflowNodes.map((node) => ({
      ...node,
      config: parseJsonObject(nodeConfigInputs[node.nodeId] ?? '{}', `${node.title} 节点配置`)
    }));
    return {
      ...workspace,
      watchlistSymbols: toWatchlist(watchlistInput),
      workflowNodes: nextNodes
    };
  };

  const handleWorkspaceSave = async () => {
    if (!token || !selectedWorkspaceId) {
      setError('当前尚未登录，无法保存。');
      return;
    }
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const payload = buildWorkspaceDraft();
      const response = await saveStrategyStudioWorkspaceById(token, selectedWorkspaceId, payload);
      hydrateWorkspace(response.workspace);
      setStatus('策略配置已保存。');
      await refreshPage(response.workspace.workspaceId);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '保存策略失败');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateWorkspace = async () => {
    if (!token) {
      setError('当前尚未登录，无法新建策略。');
      return;
    }
    setBusyAction('create-workspace');
    setError(null);
    setStatus(null);
    try {
      const created = await createStrategyStudioWorkspace(token, {});
      await selectStrategyStudioWorkspace(token, created.workspace.workspaceId);
      setStatus('已创建新的 Strategy Studio 策略。');
      setSelectedWorkspaceId(created.workspace.workspaceId);
      setActiveTab('overview');
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : '新建策略失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSelectWorkspace = async (workspaceId: string) => {
    if (!token) return;
    setError(null);
    setStatus(null);
    try {
      await selectStrategyStudioWorkspace(token, workspaceId);
      setSelectedWorkspaceId(workspaceId);
    } catch (selectError) {
      setError(selectError instanceof Error ? selectError.message : '切换策略失败');
    }
  };

  const handleDeleteWorkspace = async (workspaceId: string) => {
    if (!token) return;
    setError(null);
    setStatus(null);
    try {
      await deleteStrategyStudioWorkspace(token, workspaceId);
      setStatus('策略已删除。');
      await refreshPage(null);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : '删除策略失败');
    }
  };

  const updateNode = (nodeId: string, updates: Partial<StrategyStudioWorkflowNode>) => {
    setWorkspace((previous) => ({
      ...previous,
      workflowNodes: previous.workflowNodes.map((node) => (node.nodeId === nodeId ? { ...node, ...updates } : node))
    }));
  };

  const addNode = (stageId: StageId) => {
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

  const deleteNode = (nodeId: string) => {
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

  const moveNode = (nodeId: string, direction: -1 | 1) => {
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

  const handleRunNode = async (node: StrategyStudioWorkflowNode) => {
    if (!token || !selectedWorkspaceId) {
      setError('当前尚未登录，无法运行工作流节点。');
      return;
    }
    setBusyAction('run-node');
    setBusyNodeId(node.nodeId);
    setError(null);
    setStatus(null);
    try {
      const payload = buildWorkspaceDraft();
      const result: StrategyStudioStageRunResponse = await runStrategyStudioStage(token, {
        stageId: node.stageId,
        templateId: node.promptTemplateId ?? null,
        workspace: payload,
        variables: { nodeId: node.nodeId }
      });
      const refreshed = await fetchStrategyStudioWorkspaceById(token, selectedWorkspaceId);
      hydrateWorkspace(refreshed.workspace);
      await refreshObservability(selectedWorkspaceId);
      if (result.ok) {
        setStatus(`${node.title} 已执行。`);
      } else {
        setStatus(null);
        setError(result.error ?? `${node.title} 执行失败。`);
      }
      setActiveTab('runs');
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : '运行节点失败');
    } finally {
      setBusyNodeId(null);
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
      const response = await buildStrategyStudioDraft(token, buildWorkspaceDraft().watchlistSymbols[0] ?? null);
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
      const draftResponse = draft ?? (await buildStrategyStudioDraft(token, buildWorkspaceDraft().watchlistSymbols[0] ?? null));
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
    const payload = selectedNodeRun?.jsonPayload;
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
        entryPrice: typeof signal.entry_price === 'number' ? signal.entry_price : null,
        takeProfit: typeof signal.take_profit === 'number' ? signal.take_profit : null,
        stopLoss: typeof signal.stop_loss === 'number' ? signal.stop_loss : null
      });
      setStatus('交易信号已发布到策略总线。');
      await refreshObservability(workspace.workspaceId);
    } catch (publishError) {
      setError(publishError instanceof Error ? publishError.message : '发布交易信号失败');
    } finally {
      setBusyAction(null);
    }
  };

  const renderOverviewTab = () => (
    <div className={styles.tabContent}>
      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>策略概览</h2>
            <p className={styles.sectionHint}>一个 Strategy Studio 策略对应一个 setup 工作流、一个绑定关系和一组运行结果。</p>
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
            <span className={styles.label}>Watchlist</span>
            <textarea className={styles.textarea} value={watchlistInput} onChange={(event) => setWatchlistInput(event.target.value)} />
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
            <p className={styles.sectionHint}>左侧选节点，右侧看当前节点的配置、输入数据上下文和输出结果。</p>
          </div>
          <div className={styles.inlineActions}>
            {STAGE_SEQUENCE.map((stageId) => (
              <button key={stageId} type="button" className={styles.secondaryButton} onClick={() => addNode(stageId)}>
                + {STAGE_META[stageId].label}
              </button>
            ))}
          </div>
        </div>
        <div className={styles.workflowLayout}>
          <div className={styles.nodeRail}>
            {workspace.workflowNodes.map((node, index) => {
              const runState = workspace.stageRuns[node.nodeId];
              return (
                <button
                  key={node.nodeId}
                  type="button"
                  className={`${styles.nodeRailItem} ${selectedNode?.nodeId === node.nodeId ? styles.nodeRailItemActive : ''}`}
                  onClick={() => setSelectedNodeId(node.nodeId)}
                >
                  <div className={styles.nodeRailMain}>
                    <span className={styles.nodeRailIndex}>{index + 1}</span>
                    <div>
                      <strong>{node.title}</strong>
                      <p>{node.description ?? STAGE_META[node.stageId].description}</p>
                    </div>
                  </div>
                  <span className={`${styles.badge} ${runState?.ok ? styles.badgeReady : runState?.error ? styles.badgeBlocked : styles.badgeNeutral}`}>
                    {runState?.ok ? '已执行' : runState?.error ? '异常' : '未执行'}
                  </span>
                </button>
              );
            })}
          </div>

          {selectedNode ? (
            <div className={styles.nodeDetail}>
              <div className={styles.sectionHeader}>
                <div>
                  <h3 className={styles.sectionTitle}>{selectedNode.title}</h3>
                  <p className={styles.sectionHint}>{STAGE_META[selectedNode.stageId].description}</p>
                </div>
                <div className={styles.inlineActions}>
                  <button type="button" className={styles.secondaryButton} onClick={() => moveNode(selectedNode.nodeId, -1)}>
                    上移
                  </button>
                  <button type="button" className={styles.secondaryButton} onClick={() => moveNode(selectedNode.nodeId, 1)}>
                    下移
                  </button>
                  <button type="button" className={styles.secondaryButton} onClick={() => deleteNode(selectedNode.nodeId)}>
                    删除
                  </button>
                  <button
                    type="button"
                    className={styles.primaryButton}
                    onClick={() => void handleRunNode(selectedNode)}
                    disabled={busyAction === 'run-node' && busyNodeId === selectedNode.nodeId}
                  >
                    {busyAction === 'run-node' && busyNodeId === selectedNode.nodeId ? '执行中...' : '生成结果'}
                  </button>
                </div>
              </div>

              <div className={styles.formGrid}>
                <label className={styles.field}>
                  <span className={styles.label}>节点标题</span>
                  <input
                    className={styles.input}
                    value={selectedNode.title}
                    onChange={(event) => updateNode(selectedNode.nodeId, { title: event.target.value })}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>Prompt 模板</span>
                  <select
                    className={styles.select}
                    value={selectedNode.promptTemplateId ?? ''}
                    onChange={(event) => updateNode(selectedNode.nodeId, { promptTemplateId: event.target.value || null })}
                  >
                    <option value="">未指定</option>
                    {selectedNodeTemplates.map((template) => (
                      <option key={template.id} value={template.id}>
                        {template.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={`${styles.field} ${styles.fieldSpanFull}`}>
                  <span className={styles.label}>节点说明</span>
                  <textarea
                    className={styles.textarea}
                    value={selectedNode.description ?? ''}
                    onChange={(event) => updateNode(selectedNode.nodeId, { description: event.target.value })}
                  />
                </label>
                <label className={`${styles.field} ${styles.fieldSpanFull}`}>
                  <span className={styles.label}>节点配置 JSON</span>
                  <textarea
                    className={styles.codeArea}
                    value={nodeConfigInputs[selectedNode.nodeId] ?? '{}'}
                    onChange={(event) =>
                      setNodeConfigInputs((previous) => ({
                        ...previous,
                        [selectedNode.nodeId]: event.target.value
                      }))
                    }
                  />
                </label>
              </div>

              <div className={styles.resultGrid}>
                <div className={styles.resultCard}>
                  <h4 className={styles.resultTitle}>输入数据上下文</h4>
                  <pre className={styles.preBlock}>{formatJson(selectedNodeRun?.dataContext ?? {})}</pre>
                </div>
                <div className={styles.resultCard}>
                  <h4 className={styles.resultTitle}>节点输出</h4>
                  <pre className={styles.preBlock}>{formatJson(selectedNodeRun?.jsonPayload ?? {})}</pre>
                </div>
              </div>
              <div className={styles.resultCard}>
                <h4 className={styles.resultTitle}>文本结果 / 错误</h4>
                <pre className={styles.preBlock}>{selectedNodeRun?.error ?? selectedNodeRun?.text ?? '暂无结果'}</pre>
              </div>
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
            <h2 className={styles.sectionTitle}>节点运行记录</h2>
            <p className={styles.sectionHint}>每条记录都挂在当前策略下，包含节点输入数据、输出结果和审计定位信息。</p>
          </div>
          <div className={styles.inlineActions}>
            {selectedNode?.stageId === 'signal' ? (
              <button type="button" className={styles.primaryButton} onClick={() => void handlePublishSelectedSignal()} disabled={busyAction === 'publish'}>
                发布当前信号
              </button>
            ) : null}
          </div>
        </div>
        <div className={styles.runSummaryGrid}>
          {workspace.workflowNodes.map((node) => {
            const state = workspace.stageRuns[node.nodeId];
            return (
              <div key={node.nodeId} className={styles.smallCard}>
                <div className={styles.smallCardHeader}>
                  <strong>{node.title}</strong>
                  <span className={`${styles.badge} ${state?.ok ? styles.badgeReady : state?.error ? styles.badgeBlocked : styles.badgeNeutral}`}>
                    {state?.ok ? 'ok' : state?.error ? 'error' : 'idle'}
                  </span>
                </div>
                <div className={styles.metricLine}>更新时间: {state?.updatedAt ?? '-'}</div>
                <div className={styles.metricLine}>LLM Log: {state?.logId ?? '-'}</div>
                <div className={styles.metricLine}>Audit Event: {state?.auditEventId ?? '-'}</div>
              </div>
            );
          })}
        </div>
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
              <div className={styles.metricLine}>时间: {item.eventTime}</div>
              <div className={styles.metricLine}>Stage: {item.stage}</div>
              <pre className={styles.preInline}>{formatJson(item.params)}</pre>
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
                <div className={styles.metricLine}>状态: {item.status}</div>
                <div className={styles.metricLine}>阶段: {item.stage}</div>
                <pre className={styles.preInline}>{formatJson(item.details)}</pre>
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
                <div className={styles.metricLine}>Request ID: {item.request_id ?? '-'}</div>
                <div className={styles.metricLine}>Model: {item.model ?? '-'}</div>
                <pre className={styles.preInline}>{formatJson(item.response_payload ?? item.request_payload ?? {})}</pre>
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
        description="用列表+详情+标签页管理 setup workflow。每个节点都遵循“先准备结构化数据，再交给 AI 分析”的执行模式。"
        actions={[
          { label: '新建策略', variant: 'outline', onClick: () => void handleCreateWorkspace(), disabled: busyAction === 'create-workspace' },
          { label: saving ? '保存中...' : '保存当前策略', variant: 'primary', onClick: () => void handleWorkspaceSave(), disabled: saving }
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
            <h2 className={styles.sidebarTitle}>策略列表</h2>
            <span className={styles.sidebarHint}>{workspaces.length} 个</span>
          </div>
          <div className={styles.workspaceList}>
            {workspaces.map((item) => (
              <div key={item.workspaceId} className={`${styles.workspaceItem} ${item.workspaceId === selectedWorkspaceId ? styles.workspaceItemActive : ''}`}>
                <button type="button" className={styles.workspaceButton} onClick={() => void handleSelectWorkspace(item.workspaceId)}>
                  <strong>{item.strategyName}</strong>
                  <span>{item.name}</span>
                  <span className={styles.workspaceMeta}>{item.boundStrategyName ?? item.boundStrategyId ?? '未绑定'}</span>
                </button>
                <button type="button" className={styles.iconButton} onClick={() => void handleDeleteWorkspace(item.workspaceId)}>
                  删除
                </button>
              </div>
            ))}
          </div>
        </aside>

        <section className={styles.detailPane}>
          <div className={styles.detailHeader}>
            <div>
              <h2 className={styles.detailTitle}>{workspace.strategyName}</h2>
              <p className={styles.detailHint}>Workspace ID: {workspace.workspaceId}</p>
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

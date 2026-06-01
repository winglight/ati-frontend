import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  Background,
  ConnectionLineType,
  Controls,
  MiniMap,
  MarkerType,
  Position,
  ReactFlow,
  type Connection,
  type Edge as ReactFlowEdge,
  type Node as ReactFlowNode,
  type NodeChange
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import EmbeddedAgentsPanel from '@components/agents/EmbeddedAgentsPanel';
import CandlestickChart from '@features/dashboard/components/CandlestickChart';
import Modal from '@components/modals/Modal';
import { dump as dumpYaml, load as loadYaml } from 'js-yaml';
import layoutStyles from './PageLayout.module.css';
import styles from './StrategyStudioPage.module.css';
import {
  fetchStrategyStudioArtifactChart,
  fetchStrategyStudioArtifactPage,
  fetchStrategyStudioArtifactPreview,
  buildStrategyStudioDraft,
  createStrategyStudioWorkflow,
  deleteStrategyStudioPreset,
  deployStrategyStudioSpec,
  debugRunStrategyStudioNode,
  deleteStrategyStudioWorkflow,
  fetchStrategyStudioNodeRegistry,
  fetchStrategyStudioPreset,
  fetchStrategyStudioPresets,
  installStrategyStudioPreset,
  fetchStrategyStudioRuntimeSummary,
  fetchStrategyStudioSpec,
  fetchStrategyStudioSpecDeployments,
  fetchStrategyStudioSpecSummary,
  fetchStrategyStudioWorkflowById,
  fetchStrategyStudioWorkflowRunEvents,
  fetchStrategyStudioWorkflowRunNode,
  fetchStrategyStudioWorkflowRunNodes,
  fetchStrategyStudioWorkflowRun,
  fetchStrategyStudioWorkspaceById,
  fetchStrategyStudioWorkflows,
  publishStrategyStudioSignal,
  resolveStrategyStudioWorkflowBindings,
  runStrategyStudioWorkflowByIdAsync,
  saveStrategyStudioWorkflowById,
  saveStrategyStudioWorkspaceById,
  startStrategyStudioStageJob,
  subscribeStrategyStudioStageJobs,
  subscribeStrategyStudioWorkflowRunEvents,
  updateStrategyStudioPreset,
  updateStrategyStudioWorkflowBinding,
  validateStrategyStudioPreset,
  validateStrategyStudioWorkflowById,
  type StrategyStudioDagWorkflowNode,
  type StrategyStudioBinding,
  type StrategyStudioDraftResponse,
  type StrategyStudioExecutionLogEntry,
  type StrategyStudioNodeDefinition,
  type StrategyStudioRuntimeSummaryResponse,
  type StrategyStudioStageJobEvent,
  type StrategyStudioNodeRunState,
  type StrategyStudioSpecDeploymentRecord,
  type StrategyStudioSpecSummaryResponse,
  type StrategyStudioSubscriptionTarget,
  type StrategyStudioPreset,
  type StrategyStudioPresetDetailResponse,
  type StrategyStudioPresetSummary,
  type StrategyStudioWorkflowDefinition,
  type StrategyStudioWorkflowBindingResolutionResponse,
  type StrategyStudioWorkflowRunEvent,
  type StrategyStudioWorkflowNodeRun,
  type StrategyStudioWorkflowRunState,
  type StrategyStudioWorkflowValidationIssue,
  type StrategyStudioWorkflowNode,
  type StrategyStudioWorkspace,
  type StrategyStudioWorkflowSummary
} from '@services/strategyStudioApi';
import {
  createStrategyRequest,
  fetchStrategyPerformanceOrders,
  getStrategyRuntimeSnapshot,
  listStrategiesMapped,
  mapStrategyRecord,
  type StrategyOrderPayload,
  type ScreenerMetadata,
  type ScreenerMetadataOption,
  startStrategyRequest,
  stopStrategyRequest,
  updateStrategyRequest,
  type StrategyMutationPayload
} from '@services/strategyApi';
import type { StrategyItem, StrategyParameterConfig, StrategyRuntimeDetail } from '@features/dashboard/types';
import type { MarketBar, TradeMarker } from '@features/dashboard/types';
import { fetchAuditEvents, fetchAuditIssues, type AuditEventItem, type AuditIssue } from '@services/auditService';
import { fetchLlmLogs, fetchLlmTemplates, runLlmPrompt, type LlmLogEntry, type LlmPromptTemplate } from '@services/llmApi';
import {
  fetchGlobalRiskSettings,
  fetchRiskSpecSummary,
  saveExitSettings,
  saveGlobalRiskSettings,
  type GlobalRiskSettingsPayload,
  type RiskSpecSummaryResponse
} from '@services/riskApi';
import {
  fetchDomGuardrailsConfig,
  saveDomGuardrailsConfig,
  type DomGuardrailsConfig
} from '@services/guardrailsApi';
import { useTranslation } from '@i18n';
import { useAppSelector } from '@store/hooks';

type StageId = StrategyStudioWorkflowNode['stageId'];
type TabId = 'workflows' | 'editor' | 'publish' | 'runs' | 'presets';
type NodeDetailTabId = 'definition' | 'config' | 'bindings' | 'run';

const TABS: Array<{ id: TabId; label: { zh: string; en: string } }> = [
  { id: 'workflows', label: { zh: '工作流', en: 'Workflows' } },
  { id: 'editor', label: { zh: '编辑器', en: 'Editor' } },
  { id: 'runs', label: { zh: '运行检查', en: 'Run Inspector' } },
  { id: 'publish', label: { zh: '发布', en: 'Publish' } }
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
const STRATEGY_STUDIO_RUNTIME_TEMPLATE_ID = 'stage_graph_spec';
const CODED_SIGNAL_NODE_TYPE = 'decision.coded_signal';
const CODED_SIGNAL_TEMPLATE_MODULE = 'strategy_studio_coded_signal_codegen';
const STUDIO_TEMPLATE_MODULES = new Set([...STUDIO_MODULES, CODED_SIGNAL_TEMPLATE_MODULE]);
const NODE_CATEGORY_LABELS: Record<string, string> = {
  source: 'Data Source',
  content: 'Content',
  analysis: 'Analysis',
  selector: 'Selector',
  feature: 'Feature',
  decision: 'Decision',
  risk: 'Risk',
  execution: 'Execution',
  strategy: 'Strategy',
  output: 'Output',
  workflow: 'Workflow'
};
const CODED_SIGNAL_SOURCE_TEMPLATE = `def generate_signal(inputs, config, helpers):
    features = inputs.get("features") or {}
    analysis = inputs.get("analysis") or {}
    bars = inputs.get("bars") or {}
    latest = dict(helpers.get("latest") or {})

    close = helpers["coerce_float"](latest.get("close")) or 0.0
    hma = helpers["coerce_float"](latest.get("hma")) or close
    rsi = helpers["coerce_float"](latest.get("rsi")) or 50.0

    action = "HOLD"
    confidence = 0.35
    reason = "coded_signal_default"

    if close >= hma and rsi >= 55:
        action = "BUY"
        confidence = 0.74
        reason = "price_above_hma_and_rsi_strong"
    elif close < hma and rsi <= 45:
        action = "SELL"
        confidence = 0.7
        reason = "price_below_hma_and_rsi_weak"

    result = helpers["decision_result"](
        action=action,
        confidence=confidence,
        latest=latest,
        reason=reason,
    )
    result["meta"]["engine"] = "coded_signal"
    result["trace"]["used_inputs"] = sorted(inputs.keys())
    return result
`;
const CODED_SIGNAL_DEVELOPMENT_GUIDE = `目标:
- 生成一个可在 Strategy Studio 的 Coded Signal 节点中直接执行的 Python 函数。

约定:
- 必须定义函数: generate_signal(inputs, config, helpers)
- 返回值必须是 dict
- 推荐直接返回 helpers["decision_result"](...) 生成的 decision_result
- 可读取的输入包括 inputs["features"] / inputs["analysis"] / inputs["bars"] / inputs["market"] / inputs["account"]
- helpers 可用键: decision_result, coerce_float, latest

要求:
- 不要导入外部包
- 不要访问网络、文件或系统资源
- 尽量只使用 inputs / config / helpers
- 如果条件不满足，返回 HOLD
- 输出 reason，便于审计和调试
`;
const DEFAULT_CODEGEN_TEMPLATE: LlmPromptTemplate = {
  id: 'strategy-studio-coded-signal-default',
  module: CODED_SIGNAL_TEMPLATE_MODULE,
  name: 'Coded Signal 代码生成',
  description: '根据自然语言需求、开发说明和代码模板生成可执行的 Coded Signal 节点代码。',
  template: [
    '你是 Strategy Studio 的 Python 策略节点开发助手。请只输出 Python 代码，不要输出 Markdown 包裹或额外解释。',
    '用户需求: {{user_request}}',
    '当前节点配置: {{node_config}}',
    '当前已有代码: {{current_code}}',
    '请严格遵守附件中的开发说明和代码模板，只返回一个完整的 generate_signal(inputs, config, helpers) 函数。'
  ].join('\n'),
  output_schema_hint: 'Python source code',
  enabled: true,
  updated_at: null
};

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
    strategyTemplate: STRATEGY_STUDIO_RUNTIME_TEMPLATE_ID,
    defaultQuantity: 1,
    mode: 'paper'
  },
  binding: {
    strategyId: null,
    strategyName: null,
    templateId: STRATEGY_STUDIO_RUNTIME_TEMPLATE_ID,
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

const formatYaml = (value: unknown): string => {
  try {
    return dumpYaml(value ?? {}, { noRefs: true, lineWidth: 120 });
  } catch {
    return '';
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

const summarizeLargeValue = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `array(${value.length})`;
  }
  if (value && typeof value === 'object') {
    const payload = value as Record<string, unknown>;
    if (Array.isArray(payload.bars)) {
      return `bars(${payload.bars.length})`;
    }
    if (Array.isArray(payload.signals)) {
      return `signals(${payload.signals.length})`;
    }
    return `object(${Object.keys(payload).length})`;
  }
  return String(value ?? '—');
};

const summarizeObjectPreview = (value: Record<string, unknown>): string => {
  if (Array.isArray(value.signals)) {
    return value.signals.length > 0 ? `signals(${value.signals.length})` : 'no signals';
  }
  if (Array.isArray(value.rows)) {
    return `rows(${value.rows.length})`;
  }
  if (Array.isArray(value.bars)) {
    return `bars(${value.bars.length})`;
  }
  const keys = Object.keys(value);
  if (!keys.length) {
    return 'empty object';
  }
  return keys.slice(0, 4).join(', ') + (keys.length > 4 ? ` +${keys.length - 4}` : '');
};

const summarizeNodeOutputCount = (value: unknown): string | null => {
  if (Array.isArray(value)) {
    if (!value.length) {
      return 'items(0)';
    }
    const first = value[0];
    if (first && typeof first === 'object' && !Array.isArray(first)) {
      const record = first as Record<string, unknown>;
      if (['open', 'high', 'low', 'close'].some((key) => key in record)) {
        return `bars(${value.length})`;
      }
      if ('action' in record) {
        return `signals(${value.length})`;
      }
    }
    return `items(${value.length})`;
  }
  const payload = toRecord(value);
  if (!payload) {
    return null;
  }
  if (Array.isArray(payload.bars)) {
    return `bars(${payload.bars.length})`;
  }
  if (Array.isArray(payload.signals)) {
    return `signals(${payload.signals.length})`;
  }
  if (Array.isArray(payload.rows)) {
    return `rows(${payload.rows.length})`;
  }
  if (Array.isArray(payload.items)) {
    return `items(${payload.items.length})`;
  }
  if (typeof payload.count === 'number' && Number.isFinite(payload.count)) {
    return `items(${payload.count})`;
  }
  return null;
};

const buildNodeStatusLabel = (status: string | null | undefined, output: unknown): string => {
  const normalizedStatus = status ?? '未执行';
  if (status !== 'completed') {
    return normalizedStatus;
  }
  const outputCount = summarizeNodeOutputCount(output);
  return outputCount ? `${normalizedStatus} · ${outputCount}` : normalizedStatus;
};

const renderExpandableSummaryValue = (value: unknown) => {
  if (!value || typeof value !== 'object') {
    return <strong>{String(value ?? '—')}</strong>;
  }
  const preview = Array.isArray(value)
    ? value.length > 0
      ? `array(${value.length})`
      : 'empty array'
    : summarizeObjectPreview(value as Record<string, unknown>);
  return (
    <>
      <strong>{summarizeLargeValue(value)}</strong>
      <span className={styles.metricLine}>{preview}</span>
    </>
  );
};

const buildArtifactId = (runId: string | null | undefined, nodeId: string | null | undefined, direction: 'input' | 'output'): string =>
  runId && nodeId ? `${runId}:${nodeId}:${direction}` : '';

const CANVAS_NODE_WIDTH = 220;
const CANVAS_NODE_HEIGHT = 92;
const WORKFLOW_CATEGORY_OPTIONS = ['general', 'signal', 'research', 'execution', 'template'];
const WORKFLOW_TIMEFRAME_OPTIONS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M', '1y'];
const WORKFLOW_DURATION_OPTIONS = ['1d', '3d', '5d', '10d', '20d', '1mo', '3mo', '6mo', '1y'];
const WORKFLOW_TIMEZONE_OPTIONS = ['America/New_York', 'UTC', 'Asia/Shanghai', 'Europe/London'];
const WORKFLOW_OUTPUT_TYPE_OPTIONS = ['generic_object', 'trade_signal', 'trade_signal_batch', 'analysis_report', 'table_preview'];
type ComboboxOption = {
  value: string;
  label: string;
  description?: string | null;
};

type FlowViewportHelper = {
  getViewport: () => { x: number; y: number; zoom: number };
  screenToFlowPosition: (position: { x: number; y: number }) => { x: number; y: number };
};

const filterComboboxOptions = (options: ComboboxOption[], query: string): ComboboxOption[] => {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return options.slice(0, 50);
  }
  return options
    .filter((option) => `${option.value} ${option.label} ${option.description ?? ''}`.toLowerCase().includes(normalized))
    .slice(0, 50);
};

const resolveNodePrimaryFromPath = (definition?: StrategyStudioNodeDefinition | null): string => {
  const outputContract = definition?.outputContract;
  const primary = outputContract && typeof outputContract.primaryFromPath === 'string'
    ? outputContract.primaryFromPath.trim()
    : '';
  return primary || '$';
};

function InputCombobox({
  value,
  options,
  placeholder,
  onChange
}: {
  value: string;
  options: ComboboxOption[];
  placeholder?: string;
  onChange: (nextValue: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [inputValue, setInputValue] = useState(value);

  useEffect(() => {
    setInputValue(value);
  }, [value]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleClickOutside = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
    };
  }, [open]);

  const filteredOptions = useMemo(() => filterComboboxOptions(options, inputValue), [options, inputValue]);

  return (
    <div className={styles.combobox} ref={containerRef}>
      <input
        className={styles.input}
        value={inputValue}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            setOpen(true);
          }
          if (event.key === 'Escape') {
            setOpen(false);
          }
          if (event.key === 'Enter') {
            onChange(inputValue.trim());
            setInputValue(inputValue.trim());
            setOpen(false);
          }
        }}
        onChange={(event) => {
          const nextValue = event.target.value;
          setInputValue(nextValue);
          setOpen(true);
        }}
        onBlur={() => {
          onChange(inputValue.trim());
          setInputValue(inputValue.trim());
        }}
      />
      {open ? (
        <div className={styles.comboboxList}>
          {filteredOptions.length ? (
            filteredOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                className={styles.comboboxItem}
                onClick={() => {
                  onChange(option.value);
                  setInputValue(option.value);
                  setOpen(false);
                }}
              >
                <span className={styles.comboboxLabel}>{option.label}</span>
                <span className={styles.comboboxValue}>{option.value}</span>
                {option.description ? <span className={styles.comboboxDescription}>{option.description}</span> : null}
              </button>
            ))
          ) : (
            <div className={styles.comboboxEmpty}>暂无匹配选项</div>
          )}
        </div>
      ) : null}
    </div>
  );
}

type EditorFlowNodeData = {
  title: string;
  statusLabel: string;
  statusTone: 'ready' | 'blocked' | 'neutral' | 'partial';
  summary: string[];
  label?: ReactNode;
};

const resolveNodeStatusTone = (status: string | null | undefined): 'ready' | 'blocked' | 'neutral' | 'partial' => {
  if (status === 'completed') {
    return 'ready';
  }
  if (status === 'failed') {
    return 'blocked';
  }
  if (status === 'running' || status === 'queued' || status === 'validated') {
    return 'partial';
  }
  return 'neutral';
};

const extractSubflowRunId = (value: unknown): string | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const runId = (value as Record<string, unknown>).subflowRunId;
  return typeof runId === 'string' && runId.trim() ? runId.trim() : null;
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

const toNumberValue = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const formatCurrency = (value: number | null | undefined): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(value);
};

const describeUnknownValue = (value: unknown): string => {
  if (value === null || value === undefined) {
    return '—';
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

type StrategyStudioExecutionMessage = {
  id: string;
  timestamp: string | null;
  level: string;
  message: string;
  details: Array<{ key: string; value: string }>;
  signalSide: string | null;
  workflowId: string | null;
};

type StrategyStudioOrderSummary = {
  id: string;
  symbol: string | null;
  side: string;
  quantity: number | null;
  price: number | null;
  status: string | null;
  executedAt: string | null;
  pnl: number | null;
  commission: number | null;
  notes: string | null;
  workflowId: string | null;
  signalSource: string | null;
};

const flattenRuntimeLogDetails = (details: unknown): Array<{ key: string; value: string }> => {
  if (Array.isArray(details)) {
    return details.flatMap((entry, index) => {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const record = entry as Record<string, unknown>;
        const key = typeof record.key === 'string' ? record.key : `detail_${index + 1}`;
        const value = 'value' in record ? describeUnknownValue(record.value) : describeUnknownValue(record);
        return [{ key, value }];
      }
      return [{ key: `detail_${index + 1}`, value: describeUnknownValue(entry) }];
    });
  }
  const record = toRecord(details);
  if (record) {
    return Object.entries(record).map(([key, value]) => ({
      key,
      value: describeUnknownValue(value)
    }));
  }
  return [];
};

const resolveDetailValue = (
  details: Array<{ key: string; value: string }>,
  candidates: string[]
): string | null => {
  const normalizedCandidates = candidates.map((item) => item.toLowerCase());
  const found = details.find((item) => normalizedCandidates.includes(item.key.toLowerCase()));
  return found?.value ?? null;
};

const collectStrategyStudioExecutionMessages = (
  runtimeDetail: StrategyRuntimeDetail | null,
  workflowId: string | null
): StrategyStudioExecutionMessage[] => {
  const logs = Array.isArray(runtimeDetail?.snapshot?.logs) ? runtimeDetail.snapshot.logs : [];
  const normalizedWorkflowId = typeof workflowId === 'string' ? workflowId.trim().toLowerCase() : '';
  const mapped = logs.map((entry, index) => {
    const details = flattenRuntimeLogDetails(entry.details);
    const workflowFromDetails = resolveDetailValue(details, ['workflow_id', 'workflowId']);
    const signalSide = resolveDetailValue(details, ['side', 'action', 'signal_side']);
    return {
      id: entry.id || `runtime-log-${index}`,
      timestamp: entry.timestamp ?? null,
      level: entry.level?.toUpperCase() ?? 'INFO',
      message: entry.message?.trim() || '—',
      details,
      signalSide: signalSide ? signalSide.toUpperCase() : null,
      workflowId: workflowFromDetails
    };
  });
  const filtered = mapped.filter((entry) => {
    const detailText = entry.details.map((item) => `${item.key}:${item.value}`).join(' ').toLowerCase();
    const haystack = `${entry.message} ${detailText}`.toLowerCase();
    if (normalizedWorkflowId && (entry.workflowId?.toLowerCase() === normalizedWorkflowId || haystack.includes(normalizedWorkflowId))) {
      return true;
    }
    return (
      haystack.includes('strategy_studio') ||
      haystack.includes('trade_signal') ||
      haystack.includes('signal push') ||
      haystack.includes('publish signal') ||
      haystack.includes('workflow')
    );
  });
  return (filtered.length > 0 ? filtered : mapped).slice(0, 8);
};

const mapStrategyStudioOrderSummary = (payload: StrategyOrderPayload, index: number): StrategyStudioOrderSummary => {
  const metadata = toRecord(payload.metadata);
  const workflowId =
    (typeof payload.workflow_id === 'string' ? payload.workflow_id : null) ??
    (typeof metadata?.workflow_id === 'string' ? metadata.workflow_id : null) ??
    null;
  const signalSource =
    (typeof payload.signal_source === 'string' ? payload.signal_source : null) ??
    (typeof metadata?.signal_source === 'string' ? metadata.signal_source : null) ??
    null;
  const pnl =
    toNumberValue(payload.realized_pnl) ??
    toNumberValue(payload.pnl) ??
    toNumberValue(metadata?.pnl) ??
    null;
  const commission =
    toNumberValue(payload.commission) ??
    toNumberValue(payload.fee) ??
    toNumberValue(payload.fees) ??
    null;
  const executedAt =
    typeof payload.executed_at === 'string'
      ? payload.executed_at
      : typeof payload.completed_at === 'string'
        ? payload.completed_at
        : typeof payload.timestamp === 'string'
          ? payload.timestamp
          : null;
  const notesSource =
    payload.notes ??
    metadata?.notes ??
    metadata?.reason ??
    metadata?.message ??
    null;
  return {
    id:
      (typeof payload.order_id === 'string' ? payload.order_id : null) ??
      (typeof payload.id === 'string' ? payload.id : null) ??
      `order-${index}`,
    symbol: typeof payload.symbol === 'string' ? payload.symbol : null,
    side: typeof payload.side === 'string' ? payload.side : 'UNKNOWN',
    quantity:
      toNumberValue(payload.filled_quantity) ??
      toNumberValue(payload.executed_quantity) ??
      toNumberValue(payload.executed_qty) ??
      toNumberValue(payload.quantity),
    price:
      toNumberValue(payload.avg_fill_price) ??
      toNumberValue(payload.fill_price) ??
      toNumberValue(payload.average_price) ??
      toNumberValue(payload.avg_price) ??
      toNumberValue(payload.price),
    status: typeof payload.status === 'string' ? payload.status : null,
    executedAt,
    pnl,
    commission,
    notes: typeof notesSource === 'string' ? notesSource : notesSource == null ? null : String(notesSource),
    workflowId,
    signalSource
  };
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

const parseWorkflowSourceObject = (value: string, format: 'json' | 'yaml'): Record<string, unknown> => {
  if (!value.trim()) {
    throw new Error('请输入 workflow 原始文本。');
  }
  try {
    const parsed = format === 'json' ? JSON.parse(value) as unknown : loadYaml(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('workflow 原始文本必须是 object。');
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof Error) {
      throw new Error(`${format.toUpperCase()} 解析失败：${error.message}`);
    }
    throw new Error(`${format.toUpperCase()} 解析失败`);
  }
};

const parsePresetSourceObject = (value: string, format: 'json' | 'yaml'): Record<string, unknown> => {
  if (!value.trim()) {
    throw new Error('请输入 preset 原始文本。');
  }
  try {
    const parsed = format === 'json' ? JSON.parse(value) as unknown : loadYaml(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('preset 原始文本必须是 object。');
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof Error) {
      throw new Error(`${format.toUpperCase()} 解析失败：${error.message}`);
    }
    throw new Error(`${format.toUpperCase()} 解析失败`);
  }
};

const normalizeWorkflowSourceDraft = (
  value: Record<string, unknown>,
  expectedWorkflowId: string
): StrategyStudioWorkflowDefinition => {
  if (typeof value.workflowId !== 'string' || !value.workflowId.trim()) {
    throw new Error('workflow.workflowId 必填。');
  }
  if (value.workflowId.trim() !== expectedWorkflowId) {
    throw new Error(`workflowId 必须保持为当前工作流 ID：${expectedWorkflowId}`);
  }
  if (typeof value.name !== 'string' || !value.name.trim()) {
    throw new Error('workflow.name 必填。');
  }
  if (!value.executionProfile || typeof value.executionProfile !== 'object' || Array.isArray(value.executionProfile)) {
    throw new Error('workflow.executionProfile 必须是 object。');
  }
  if (!Array.isArray(value.nodes)) {
    throw new Error('workflow.nodes 必须是 array。');
  }
  if (!Array.isArray(value.edges)) {
    throw new Error('workflow.edges 必须是 array。');
  }
  return value as unknown as StrategyStudioWorkflowDefinition;
};

const buildNodeConfigInputs = (nodes: StrategyStudioWorkflowNode[]): Record<string, string> =>
  Object.fromEntries(nodes.map((node) => [node.nodeId, formatJson(node.config)]));

const buildDagNodeConfigInputs = (nodes: StrategyStudioDagWorkflowNode[]): Record<string, string> =>
  Object.fromEntries(nodes.map((node) => [node.nodeId, formatJson(node.config)]));

const normalizeSubscriptionTarget = (
  target: StrategyStudioSubscriptionTarget,
  fallbackDuration?: string | null
): StrategyStudioSubscriptionTarget | null => {
  const symbol = typeof target.symbol === 'string' ? target.symbol.trim().toUpperCase() : '';
  const stream = typeof target.stream === 'string' ? target.stream.trim().toLowerCase() : '';
  const timeframe = typeof target.timeframe === 'string' ? target.timeframe.trim() : '';
  if (!symbol || !stream) {
    return null;
  }
  if (stream === 'bars' && !timeframe) {
    return null;
  }
  const subscriptionId = buildStudioSubscriptionId(stream, symbol, timeframe);
  return {
    subscriptionId,
    symbol,
    stream: stream as StrategyStudioSubscriptionTarget['stream'],
    timeframe: stream === 'bars' ? timeframe || null : null,
    historyLookback:
      typeof target.historyLookback === 'string' && target.historyLookback.trim()
        ? target.historyLookback.trim()
        : fallbackDuration ?? null,
    realtimeRequired: target.realtimeRequired !== false,
    metadata: target.metadata ?? {}
  };
};

const buildStudioSubscriptionId = (stream: string, symbol: string, timeframe?: string | null): string | null => {
  const normalizedStream = String(stream || '').trim().toLowerCase();
  const normalizedSymbol = String(symbol || '').trim().toUpperCase();
  const normalizedTimeframe = String(timeframe || '').trim().toLowerCase();
  if (!normalizedSymbol || !normalizedStream) {
    return null;
  }
  if (normalizedStream === 'bars') {
    const timeframeToken = normalizedTimeframe.startsWith('bar_')
      ? normalizedTimeframe
      : `bar_${normalizedTimeframe || 'unknown'}`;
    return `${normalizedSymbol}|${timeframeToken}`;
  }
  return `${normalizedSymbol}|${normalizedStream}`;
};

const dedupeSubscriptionTargets = (
  targets: StrategyStudioSubscriptionTarget[],
  fallbackDuration?: string | null
): StrategyStudioSubscriptionTarget[] => {
  const seen = new Set<string>();
  const deduped: StrategyStudioSubscriptionTarget[] = [];
  targets.forEach((target, index) => {
    const normalized = normalizeSubscriptionTarget(target, fallbackDuration);
    if (!normalized) {
      return;
    }
    const dedupeKey =
      normalized.subscriptionId ?? `${normalized.symbol}:${normalized.stream}:${normalized.timeframe ?? index}`;
    if (seen.has(dedupeKey)) {
      return;
    }
    seen.add(dedupeKey);
    deduped.push(normalized);
  });
  return deduped;
};

const getExecutionProfileSubscriptionTargets = (
  workflow: Pick<StrategyStudioWorkflowDefinition, 'executionProfile'> | null | undefined
): StrategyStudioSubscriptionTarget[] => {
  const profile = workflow?.executionProfile;
  const explicitTargets = Array.isArray(profile?.subscriptionTargets)
    ? dedupeSubscriptionTargets(profile.subscriptionTargets, profile?.duration ?? null)
    : [];
  if (explicitTargets.length > 0) {
    return explicitTargets;
  }
  const symbol = typeof profile?.symbol === 'string' ? profile.symbol.trim().toUpperCase() : '';
  const timeframe = typeof profile?.timeframe === 'string' ? profile.timeframe.trim() : '';
  if (!symbol || !timeframe) {
    return [];
  }
  return [
    {
      subscriptionId: buildStudioSubscriptionId('bars', symbol, timeframe),
      symbol,
      stream: 'bars',
      timeframe,
      historyLookback: profile?.duration ?? null,
      realtimeRequired: true,
      metadata: { source: 'execution_profile' }
    }
  ];
};

const getPrimaryBarsSubscriptionTarget = (
  workflow: Pick<StrategyStudioWorkflowDefinition, 'executionProfile'> | null | undefined
): StrategyStudioSubscriptionTarget | null =>
  getExecutionProfileSubscriptionTargets(workflow).find((target) => target.stream === 'bars') ?? null;

const getWorkflowRiskManagement = (
  workflow: Pick<StrategyStudioWorkflowDefinition, 'settings'> | null | undefined
): Record<string, unknown> => {
  const raw = workflow?.settings?.riskManagement;
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
};

const getWorkflowStrategyRiskRules = (
  workflow: Pick<StrategyStudioWorkflowDefinition, 'settings'> | null | undefined
): Array<Record<string, unknown>> => {
  const riskManagement = getWorkflowRiskManagement(workflow);
  return Array.isArray(riskManagement.strategyRules)
    ? riskManagement.strategyRules.filter(
        (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item)
      )
    : [];
};

const normaliseWorkflowDefinitions = (
  workflows: StrategyStudioWorkflowDefinition[] | null | undefined
): StrategyStudioWorkflowDefinition[] =>
  Array.isArray(workflows)
    ? workflows.map((workflow) => {
        const subscriptionTargets = getExecutionProfileSubscriptionTargets(workflow);
        const primaryBarsTarget = subscriptionTargets.find((target) => target.stream === 'bars') ?? null;
        return {
          ...workflow,
          tags: Array.isArray(workflow.tags) ? workflow.tags : [],
          executionProfile: {
            mode: workflow.executionProfile?.mode ?? 'research',
            symbol: primaryBarsTarget?.symbol ?? workflow.executionProfile?.symbol ?? '',
            timeframe: primaryBarsTarget?.timeframe ?? workflow.executionProfile?.timeframe ?? '',
            duration: workflow.executionProfile?.duration ?? '',
            timezone: workflow.executionProfile?.timezone ?? '',
            maxConcurrency: workflow.executionProfile?.maxConcurrency ?? 1,
            subscriptionTargets
          },
          nodes: Array.isArray(workflow.nodes)
            ? workflow.nodes.map((node) => ({
                ...node,
                config: node.config ?? {}
              }))
            : [],
          edges: Array.isArray(workflow.edges) ? workflow.edges : [],
          metadata: workflow.metadata ?? {}
        };
      })
    : [];

const normaliseWorkspace = (workspace: StrategyStudioWorkspace | null | undefined): StrategyStudioWorkspace => {
  const source = workspace ?? DEFAULT_WORKSPACE;
  const nodes =
    Array.isArray(source.workflowNodes) && source.workflowNodes.length > 0
      ? source.workflowNodes
      : DEFAULT_WORKSPACE.workflowNodes;
  const workflowDefinitions = normaliseWorkflowDefinitions(source.workflowDefinitions);
  const availableWorkflowIds = new Set(workflowDefinitions.map((item) => item.workflowId));
  const normalizedSelectedWorkflowId =
    source.selectedWorkflowId && availableWorkflowIds.has(source.selectedWorkflowId)
      ? source.selectedWorkflowId
      : null;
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
    workflowDefinitions,
    selectedWorkflowId: normalizedSelectedWorkflowId,
    workflowRuns: source.workflowRuns ?? {}
  };
};

const findMetadataLabel = (options: ScreenerMetadataOption[], value: string | null | undefined): string => {
  const matched = options.find((item) => item.value === value);
  return matched?.label ?? value ?? '—';
};

const isAutoBindablePreset = (preset: StrategyStudioPreset): boolean =>
  Boolean(
    preset.workflow.metadata &&
    typeof preset.workflow.metadata === 'object' &&
    (preset.workflow.metadata as { autoBindStrategyService?: unknown }).autoBindStrategyService
  );

const workspaceStatusLabel = (workspace: StrategyStudioWorkspace, isEnglish: boolean): string => {
  if (workspace.binding.online) return isEnglish ? 'Started' : '已启动';
  if (workspace.binding.strategyId) return isEnglish ? 'Bound' : '已绑定';
  return isEnglish ? 'Unbound' : '未绑定';
};

const workflowStatusLabel = (workflow: StrategyStudioWorkflowDefinition | null, isEnglish: boolean): string => {
  const status = workflow?.status ?? 'draft';
  if (status === 'active') return isEnglish ? 'Active' : '启用';
  if (status === 'archived') return isEnglish ? 'Archived' : '归档';
  return isEnglish ? 'Draft' : '草稿';
};

const deploymentRecordStatusLabel = (published: boolean, isEnglish: boolean): string =>
  published ? (isEnglish ? 'Published' : '已发布') : (isEnglish ? 'Saved' : '已保存');

const localizedBoolean = (value: boolean, isEnglish: boolean): string => {
  if (isEnglish) {
    return value ? 'Yes' : 'No';
  }
  return value ? '是' : '否';
};

const resolveWorkflowBindingSymbol = (workflow: StrategyStudioWorkflowDefinition | null): string => {
  if (!workflow) return '';
  const primaryTarget = getPrimaryBarsSubscriptionTarget(workflow);
  return (primaryTarget?.symbol ?? workflow.executionProfile.symbol ?? '').trim().toUpperCase();
};

const toStrategyMutationPayload = (draft: StrategyStudioDraftResponse): StrategyMutationPayload => {
  const payload = draft.strategyPayload ?? {};
  return {
    name: typeof payload.name === 'string' ? payload.name : 'Strategy Studio Strategy',
    symbol: typeof payload.symbol === 'string' ? payload.symbol : '',
    mode: payload.mode === 'live' || payload.mode === 'backtest' ? payload.mode : 'paper',
    templateId:
      typeof payload.templateId === 'string'
        ? payload.templateId
        : typeof payload.strategyType === 'string'
          ? payload.strategyType
          : typeof payload.strategy_type === 'string'
            ? payload.strategy_type
            : null,
    description: typeof payload.description === 'string' ? payload.description : null,
    enabled: payload.enabled !== false,
    active: payload.active === true,
    tags: Array.isArray(payload.tags) ? payload.tags.filter((item): item is string => typeof item === 'string') : null,
    parameters: Array.isArray(payload.parameters) ? (payload.parameters as StrategyParameterConfig[]) : null
  };
};

const filterWorkspaceLogs = (items: LlmLogEntry[], workspaceId: string | null): LlmLogEntry[] =>
  items.filter((item) => {
    if (!STUDIO_TEMPLATE_MODULES.has(item.module)) {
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

const mergeStrategyOption = (
  items: StrategyItem[],
  nextItem: StrategyItem | null | undefined
): StrategyItem[] => {
  if (!nextItem) {
    return items;
  }
  const existingIndex = items.findIndex((item) => item.id === nextItem.id);
  if (existingIndex < 0) {
    return [nextItem, ...items];
  }
  return items.map((item, index) => (index === existingIndex ? { ...item, ...nextItem } : item));
};

const normalizeStrategyMatchValue = (value: string | null | undefined): string =>
  typeof value === 'string' ? value.trim().toLowerCase() : '';

const buildUniqueStrategyName = (
  items: StrategyItem[],
  requestedName: string | null | undefined
): string => {
  const baseName = typeof requestedName === 'string' && requestedName.trim()
    ? requestedName.trim()
    : 'Strategy Studio Strategy';
  const existingNames = new Set(
    items
      .map((item) => normalizeStrategyMatchValue(item.name))
      .filter((item) => item.length > 0)
  );
  if (!existingNames.has(normalizeStrategyMatchValue(baseName))) {
    return baseName;
  }
  for (let index = 1; index < 1000; index += 1) {
    const candidate = `${baseName}-${index}`;
    if (!existingNames.has(normalizeStrategyMatchValue(candidate))) {
      return candidate;
    }
  }
  return `${baseName}-${Date.now()}`;
};

function StrategyStudioPage() {
  const { i18n } = useTranslation();
  const isEnglish = i18n.language === 'en';
  const sx = useCallback((zh: string, en: string) => (isEnglish ? en : zh), [isEnglish]);
  const token = useAppSelector((state) => state.auth.token);
  const [workflowCatalog, setWorkflowCatalog] = useState<StrategyStudioWorkflowSummary[]>([]);
  const [selectedWorkflowCatalogId, setSelectedWorkflowCatalogId] = useState<string | null>(null);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<StrategyStudioWorkspace>(DEFAULT_WORKSPACE);
  const [nodeConfigInputs, setNodeConfigInputs] = useState<Record<string, string>>(
    buildNodeConfigInputs(DEFAULT_WORKSPACE.workflowNodes)
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string>(DEFAULT_WORKSPACE.workflowNodes[0].nodeId);
  const [workflowNodeConfigInputs, setWorkflowNodeConfigInputs] = useState<Record<string, string>>({});
  const [selectedWorkflowNodeId, setSelectedWorkflowNodeId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<TabId>('workflows');
  const [nodeDetailTab, setNodeDetailTab] = useState<NodeDetailTabId>('definition');
  const [editorRegistryVisible, setEditorRegistryVisible] = useState(false);
  const [editorNodeDetailVisible, setEditorNodeDetailVisible] = useState(false);
  const [nodeRegistry, setNodeRegistry] = useState<StrategyStudioNodeDefinition[]>([]);
  const [workflowPresets, setWorkflowPresets] = useState<StrategyStudioPresetSummary[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [selectedPresetDetail, setSelectedPresetDetail] = useState<StrategyStudioPresetDetailResponse | null>(null);
  const [presetAgentModalOpen, setPresetAgentModalOpen] = useState(false);
  const [presetAgentMode, setPresetAgentMode] = useState<'create' | 'modify'>('create');
  const [presetAgentModalSessionKey, setPresetAgentModalSessionKey] = useState(0);
  const [presetMetadataModalOpen, setPresetMetadataModalOpen] = useState(false);
  const [presetMetadataNameInput, setPresetMetadataNameInput] = useState('');
  const [presetMetadataDescriptionInput, setPresetMetadataDescriptionInput] = useState('');
  const [presetMetadataError, setPresetMetadataError] = useState<string | null>(null);
  const [presetYamlModalOpen, setPresetYamlModalOpen] = useState(false);
  const [presetYamlFormat, setPresetYamlFormat] = useState<'yaml' | 'json'>('yaml');
  const [presetYamlInput, setPresetYamlInput] = useState('');
  const [presetYamlError, setPresetYamlError] = useState<string | null>(null);
  const [presetYamlValidationIssues, setPresetYamlValidationIssues] = useState<StrategyStudioWorkflowValidationIssue[]>([]);
  const [screenerMetadata, setScreenerMetadata] = useState<ScreenerMetadata | null>(null);
  const [templates, setTemplates] = useState<LlmPromptTemplate[]>([]);
  const [llmLogs, setLlmLogs] = useState<LlmLogEntry[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventItem[]>([]);
  const [auditIssues, setAuditIssues] = useState<AuditIssue[]>([]);
  const [strategies, setStrategies] = useState<StrategyItem[]>([]);
  const [draft, setDraft] = useState<StrategyStudioDraftResponse | null>(null);
  const [workflowValidationIssues, setWorkflowValidationIssues] = useState<StrategyStudioWorkflowValidationIssue[]>([]);
  const [selectedWorkflowRunId, setSelectedWorkflowRunId] = useState<string>('');
  const [selectedRunNodeId, setSelectedRunNodeId] = useState<string>('');
  const [selectedRunNodes, setSelectedRunNodes] = useState<StrategyStudioWorkflowNodeRun[]>([]);
  const [selectedRunEvents, setSelectedRunEvents] = useState<StrategyStudioWorkflowRunEvent[]>([]);
  const [selectedRunNodeDetail, setSelectedRunNodeDetail] = useState<StrategyStudioWorkflowNodeRun | null>(null);
  const [bindingResolution, setBindingResolution] = useState<StrategyStudioWorkflowBindingResolutionResponse | null>(null);
  const [debugNodeRun, setDebugNodeRun] = useState<StrategyStudioWorkflowNodeRun | null>(null);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string>('');
  const [artifactPageIndex, setArtifactPageIndex] = useState<number>(1);
  const [artifactPreview, setArtifactPreview] = useState<Record<string, unknown> | null>(null);
  const [artifactPage, setArtifactPage] = useState<{ columns: string[]; rows: Array<Record<string, unknown>>; total: number; page: number; pageSize: number } | null>(null);
  const [artifactChart, setArtifactChart] = useState<Record<string, unknown> | null>(null);
  const [bindingStrategyId, setBindingStrategyId] = useState<string>('');
  const [mountedRiskSpec, setMountedRiskSpec] = useState<RiskSpecSummaryResponse | null>(null);
  const [strategySpecDocument, setStrategySpecDocument] = useState<Record<string, unknown> | null>(null);
  const [specSummary, setSpecSummary] = useState<StrategyStudioSpecSummaryResponse | null>(null);
  const [runtimeSummary, setRuntimeSummary] = useState<StrategyStudioRuntimeSummaryResponse | null>(null);
  const [specDeployments, setSpecDeployments] = useState<StrategyStudioSpecDeploymentRecord[]>([]);
  const [boundStrategyRuntime, setBoundStrategyRuntime] = useState<StrategyRuntimeDetail | null>(null);
  const [boundStrategyOrderItems, setBoundStrategyOrderItems] = useState<StrategyOrderPayload[]>([]);
  const [loadingBoundStrategyExecution, setLoadingBoundStrategyExecution] = useState(false);
  const [boundStrategyExecutionError, setBoundStrategyExecutionError] = useState<string | null>(null);
  const [specChangeNote, setSpecChangeNote] = useState<string>('');
  const [specDeployFeedback, setSpecDeployFeedback] = useState<string | null>(null);
  const [lastPublishedDraftKey, setLastPublishedDraftKey] = useState<string | null>(null);
  const [loadingRiskSpec, setLoadingRiskSpec] = useState(false);
  const [strategyRiskRulesInput, setStrategyRiskRulesInput] = useState<string>('[]');
  const [assetRiskConfigInput, setAssetRiskConfigInput] = useState<string>('{}');
  const [globalRiskSettingsInput, setGlobalRiskSettingsInput] = useState<string>('{}');
  const [guardrailsSpecInput, setGuardrailsSpecInput] = useState<string>('{}');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const flowInstanceRef = useRef<FlowViewportHelper | null>(null);
  const lastRefreshRequestRef = useRef<string | null>(null);
  const refreshSequenceRef = useRef(0);
  const flowWrapperRef = useRef<HTMLDivElement | null>(null);
  const [codedSignalModalOpen, setCodedSignalModalOpen] = useState(false);
  const [codedSignalEditorMode, setCodedSignalEditorMode] = useState<'code' | 'ai'>('code');
  const [codedSignalSourceInput, setCodedSignalSourceInput] = useState(CODED_SIGNAL_SOURCE_TEMPLATE);
  const [codedSignalPromptInput, setCodedSignalPromptInput] = useState('');
  const [codedSignalTemplateId, setCodedSignalTemplateId] = useState(DEFAULT_CODEGEN_TEMPLATE.id);
  const [codedSignalGenerateMessage, setCodedSignalGenerateMessage] = useState<string | null>(null);
  const [workflowSourceModalOpen, setWorkflowSourceModalOpen] = useState(false);
  const [workflowSourceFormat, setWorkflowSourceFormat] = useState<'json' | 'yaml'>('json');
  const [workflowSourceInput, setWorkflowSourceInput] = useState('');
  const [workflowSourceError, setWorkflowSourceError] = useState<string | null>(null);
  const [workflowSourceValidationIssues, setWorkflowSourceValidationIssues] = useState<StrategyStudioWorkflowValidationIssue[]>([]);
  const [busyAction, setBusyAction] = useState<
    | 'create-workflow'
    | 'clone-workflow'
    | 'collect-node'
    | 'analyze-node'
    | 'binding'
    | 'deploy'
    | 'deploy-spec'
    | 'draft'
    | 'publish'
    | 'generate-coded-signal'
    | 'delete-preset'
    | 'save-preset-metadata'
    | 'save-preset-yaml'
    | 'save-workflow'
    | 'save-workflow-source'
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

  const studioTemplates = useMemo(() => {
    const next = templates.filter((template) => STUDIO_TEMPLATE_MODULES.has(template.module));
    if (next.some((template) => template.module === CODED_SIGNAL_TEMPLATE_MODULE)) {
      return next;
    }
    return [...next, DEFAULT_CODEGEN_TEMPLATE];
  }, [templates]);
  const codegenTemplates = useMemo(
    () => studioTemplates.filter((template) => template.module === CODED_SIGNAL_TEMPLATE_MODULE),
    [studioTemplates]
  );

  const sortedNodeRegistry = useMemo(() => {
    return [...nodeRegistry].sort((left, right) => {
      const categoryCompare = (left.category || 'general').localeCompare(right.category || 'general');
      if (categoryCompare !== 0) {
        return categoryCompare;
      }
      return left.title.localeCompare(right.title);
    });
  }, [nodeRegistry]);
  const groupedNodeRegistry = useMemo(() => {
    const groups = new Map<string, StrategyStudioNodeDefinition[]>();
    sortedNodeRegistry.forEach((definition) => {
      const key = definition.category || 'general';
      const current = groups.get(key) ?? [];
      current.push(definition);
      groups.set(key, current);
    });
    return Array.from(groups.entries()).map(([category, items]) => ({
      category,
      label: NODE_CATEGORY_LABELS[category] ?? category,
      items
    }));
  }, [sortedNodeRegistry]);

  useEffect(() => {
    if (templates.some((template) => template.module === CODED_SIGNAL_TEMPLATE_MODULE)) {
      return;
    }
    setTemplates((previous) =>
      previous.some((template) => template.module === CODED_SIGNAL_TEMPLATE_MODULE)
        ? previous
        : [...previous, DEFAULT_CODEGEN_TEMPLATE]
    );
  }, [templates]);

  const instrumentOptions = screenerMetadata?.instruments ?? [];
  const locationOptions = useMemo(() => {
    const options = screenerMetadata?.locations ?? [];
    const instrument = workspace.screener.instrument;
    const filtered = options.filter((item) => !item.instruments || item.instruments.length === 0 || item.instruments.includes(instrument));
    return filtered.length > 0 ? filtered : options;
  }, [screenerMetadata, workspace.screener.instrument]);

  const workflowCategoryOptions = useMemo(() => {
    const dynamic = (workspace.workflowDefinitions ?? [])
      .map((item) => item.category ?? 'general')
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
    return Array.from(new Set([...WORKFLOW_CATEGORY_OPTIONS, ...dynamic])).sort((left, right) => left.localeCompare(right));
  }, [workspace.workflowDefinitions]);

  const workflowTimeframeOptions = useMemo(() => {
    const dynamic = (workspace.workflowDefinitions ?? [])
      .flatMap((item) => getExecutionProfileSubscriptionTargets(item).map((target) => target.timeframe ?? ''))
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
    return Array.from(new Set([...WORKFLOW_TIMEFRAME_OPTIONS, ...dynamic]));
  }, [workspace.workflowDefinitions]);

  const workflowDurationOptions = useMemo(() => {
    const dynamic = (workspace.workflowDefinitions ?? [])
      .map((item) => item.executionProfile?.duration ?? '')
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
    return Array.from(new Set([...WORKFLOW_DURATION_OPTIONS, ...dynamic]));
  }, [workspace.workflowDefinitions]);

  useEffect(() => {
    if (!workflowPresets.length) {
      setSelectedPresetId(null);
      setSelectedPresetDetail(null);
      return;
    }
    setSelectedPresetId((previous) => {
      if (previous && workflowPresets.some((item) => item.presetId === previous)) {
        return previous;
      }
      return workflowPresets[0]?.presetId ?? null;
    });
  }, [workflowPresets]);

  useEffect(() => {
    if (!token || !selectedPresetId) {
      setSelectedPresetDetail(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const detail = await fetchStrategyStudioPreset(token, selectedPresetId);
        if (!cancelled) {
          setSelectedPresetDetail(detail);
        }
      } catch {
        if (!cancelled) {
          setSelectedPresetDetail(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedPresetId, token]);

  const selectedPresetSummary = useMemo(
    () => workflowPresets.find((item) => item.presetId === selectedPresetId) ?? null,
    [selectedPresetId, workflowPresets]
  );

  const presetAgentSessionContext = useMemo<Record<string, unknown>>(() => {
    if (presetAgentMode !== 'modify' || !selectedPresetDetail) {
      return {};
    }
    return {
      preset: {
        presetId: selectedPresetDetail.preset.presetId
      }
    };
  }, [presetAgentMode, selectedPresetDetail]);

  const refreshPresetDetail = useCallback(
    async (presetId: string) => {
      if (!token) {
        return null;
      }
      const detail = await fetchStrategyStudioPreset(token, presetId);
      setSelectedPresetDetail(detail);
      return detail;
    },
    [token]
  );

  const workflowTimezoneOptions = useMemo(() => {
    const dynamic = (workspace.workflowDefinitions ?? [])
      .map((item) => item.executionProfile?.timezone ?? '')
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
    return Array.from(new Set([...WORKFLOW_TIMEZONE_OPTIONS, ...dynamic]));
  }, [workspace.workflowDefinitions]);

  const workflowOutputTypeOptions = useMemo(() => {
    const dynamic = (workspace.workflowDefinitions ?? [])
      .map((item) => item.outputContract?.type ?? '')
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
    return Array.from(new Set([...WORKFLOW_OUTPUT_TYPE_OPTIONS, ...dynamic]));
  }, [workspace.workflowDefinitions]);

  const symbolComboboxOptions = useMemo<ComboboxOption[]>(() => {
    const values = new Set<string>();
    const selectedWorkflow =
      (workspace.workflowDefinitions ?? []).find((item) => item.workflowId === workspace.selectedWorkflowId)
      ?? null;
    const currentSymbol = getPrimaryBarsSubscriptionTarget(selectedWorkflow)?.symbol ?? selectedWorkflow?.executionProfile.symbol;
    if (typeof currentSymbol === 'string' && currentSymbol.trim()) {
      values.add(currentSymbol.trim());
    }
    (workspace.watchlistSymbols ?? []).forEach((item) => {
      if (typeof item === 'string' && item.trim()) {
        values.add(item.trim());
      }
    });
    strategies.forEach((item) => {
      if (typeof item.symbol === 'string' && item.symbol.trim()) {
        values.add(item.symbol.trim());
      }
    });
    (selectedWorkflow?.nodes ?? []).forEach((node) => {
      const symbol = node.config?.symbol;
      if (typeof symbol === 'string' && symbol.trim()) {
        values.add(symbol.trim());
      }
    });
    return Array.from(values)
      .sort((left, right) => left.localeCompare(right))
      .map((item) => ({ value: item, label: item }));
  }, [strategies, workspace.selectedWorkflowId, workspace.watchlistSymbols, workspace.workflowDefinitions]);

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
    return items.find((item) => item.workflowId === workspace.selectedWorkflowId) ?? null;
  }, [workspace.workflowDefinitions, workspace.selectedWorkflowId]);

  const activeWorkflowSubscriptionTargets = useMemo<StrategyStudioSubscriptionTarget[]>(
    () => getExecutionProfileSubscriptionTargets(activeWorkflow),
    [activeWorkflow]
  );

  const activePrimarySubscriptionTarget = useMemo<StrategyStudioSubscriptionTarget | null>(
    () => getPrimaryBarsSubscriptionTarget(activeWorkflow),
    [activeWorkflow]
  );

  const activeWorkflowBindingSymbol = useMemo(
    () => resolveWorkflowBindingSymbol(activeWorkflow),
    [activeWorkflow]
  );

  const strategyBindingOptions = useMemo(() => {
    let nextItems = [...strategies];
    const boundStrategyId = typeof workspace.binding.strategyId === 'string' ? workspace.binding.strategyId : '';
    if (boundStrategyId.trim()) {
      nextItems = mergeStrategyOption(nextItems, {
        id: boundStrategyId,
        name: workspace.binding.strategyName ?? boundStrategyId,
        symbol: activePrimarySubscriptionTarget?.symbol ?? activeWorkflow?.executionProfile.symbol ?? '',
        status: workspace.binding.online ? 'running' : 'stopped',
        mode: workspace.signal.mode === 'live' ? 'live' : 'paper',
        returnRate: 0,
        enabled: true,
        active: workspace.binding.online
      });
    }
    return nextItems;
  }, [
    strategies,
    workspace.binding.online,
    workspace.binding.strategyId,
    workspace.binding.strategyName,
    workspace.signal.mode,
    activePrimarySubscriptionTarget?.symbol,
    activeWorkflow?.executionProfile.symbol
  ]);

  const boundStrategyId = typeof workspace.binding.strategyId === 'string' ? workspace.binding.strategyId.trim() : '';
  const boundStrategyName = typeof workspace.binding.strategyName === 'string' ? workspace.binding.strategyName.trim() : '';
  const currentBoundStrategyLabel = boundStrategyName || boundStrategyId || '未绑定';
  const isWorkflowPublishable = Boolean(activeWorkflow?.outputContract?.publishable);
  const hasWorkflowBindingSymbol = Boolean(activeWorkflowBindingSymbol);
  const hasBoundStrategy = Boolean(boundStrategyId);
  const latestDeploymentVersion = runtimeSummary?.latestDeployment?.deployVersion ?? specDeployments[0]?.deployVersion ?? null;
  const hasDeployedSpec = latestDeploymentVersion !== null;
  const currentSpecHash = specSummary?.specHash ?? workspace.strategySpecHash ?? null;
  const latestDeployedSpecHash = runtimeSummary?.latestDeployment?.specHash ?? specDeployments[0]?.specHash ?? null;
  const currentPublishDraftKey = useMemo(
    () =>
      JSON.stringify({
        workflowId: activeWorkflow?.workflowId ?? null,
        workflow: activeWorkflow ?? null,
        workflowNodeConfigInputs,
        strategyRiskRulesInput,
        assetRiskConfigInput,
        globalRiskSettingsInput,
        guardrailsSpecInput
      }),
    [activeWorkflow, workflowNodeConfigInputs, strategyRiskRulesInput, assetRiskConfigInput, globalRiskSettingsInput, guardrailsSpecInput]
  );
  const isCurrentSpecAlreadyPublished =
    (Boolean(currentSpecHash) && Boolean(latestDeployedSpecHash) && currentSpecHash === latestDeployedSpecHash) ||
    (lastPublishedDraftKey !== null && lastPublishedDraftKey === currentPublishDraftKey);
  const canBindStrategy = Boolean(activeWorkflow && isWorkflowPublishable && hasWorkflowBindingSymbol && !hasBoundStrategy);
  const canStartBoundStrategy = Boolean(activeWorkflow && isWorkflowPublishable && hasBoundStrategy && hasDeployedSpec && !workspace.binding.online);
  const canStopBoundStrategy = Boolean(activeWorkflow && hasBoundStrategy && workspace.binding.online);
  const boundStrategyExecutionMessages = useMemo(
    () => collectStrategyStudioExecutionMessages(boundStrategyRuntime, activeWorkflow?.workflowId ?? null),
    [boundStrategyRuntime, activeWorkflow?.workflowId]
  );
  const boundStrategyRecentOrders = useMemo(
    () => boundStrategyOrderItems.map((item, index) => mapStrategyStudioOrderSummary(item, index)).slice(0, 8),
    [boundStrategyOrderItems]
  );
  const boundStrategySignalCount = useMemo(
    () => boundStrategyExecutionMessages.filter((item) => item.signalSide && item.signalSide !== 'HOLD').length,
    [boundStrategyExecutionMessages]
  );

  useEffect(() => {
    setStrategyRiskRulesInput(formatJson(getWorkflowStrategyRiskRules(activeWorkflow)));
  }, [activeWorkflow]);

  useEffect(() => {
    if (!token || !boundStrategyId || activeTab !== 'publish') {
      setBoundStrategyRuntime(null);
      setBoundStrategyOrderItems([]);
      setBoundStrategyExecutionError(null);
      setLoadingBoundStrategyExecution(false);
      return;
    }
    let cancelled = false;
    setLoadingBoundStrategyExecution(true);
    setBoundStrategyExecutionError(null);
    void (async () => {
      try {
        const [runtimeDetail, ordersResponse] = await Promise.all([
          getStrategyRuntimeSnapshot(token, { strategyId: boundStrategyId, refresh: true }),
          fetchStrategyPerformanceOrders(token, {
            strategyId: boundStrategyId,
            period: 'day',
            page: 1,
            pageSize: 8
          })
        ]);
        if (cancelled) {
          return;
        }
        setBoundStrategyRuntime(runtimeDetail);
        setBoundStrategyOrderItems(Array.isArray(ordersResponse.orders?.items) ? ordersResponse.orders.items : []);
      } catch (loadError) {
        if (cancelled) {
          return;
        }
        setBoundStrategyRuntime(null);
        setBoundStrategyOrderItems([]);
        setBoundStrategyExecutionError(loadError instanceof Error ? loadError.message : '加载绑定策略执行摘要失败。');
      } finally {
        if (!cancelled) {
          setLoadingBoundStrategyExecution(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTab, token, boundStrategyId, workspace.binding.online, workspace.binding.lastSyncedAt, activeWorkflow?.workflowId]);

  useEffect(() => {
    if (lastPublishedDraftKey !== null && lastPublishedDraftKey !== currentPublishDraftKey) {
      setSpecDeployFeedback(null);
    }
  }, [currentPublishDraftKey, lastPublishedDraftKey]);

  useEffect(() => {
    if (!token || !activeWorkflow || activeTab !== 'workflows') {
      setMountedRiskSpec(null);
      setAssetRiskConfigInput('{}');
      setGlobalRiskSettingsInput('{}');
      setGuardrailsSpecInput('{}');
      setLoadingRiskSpec(false);
      return;
    }
    const mountedSymbol = activePrimarySubscriptionTarget?.symbol ?? activeWorkflow?.executionProfile.symbol ?? null;
    let cancelled = false;
    setLoadingRiskSpec(true);
    void (async () => {
      try {
        const [specSummary, globalSettings, guardrailsResponse] = await Promise.all([
          fetchRiskSpecSummary(token, { symbol: mountedSymbol }),
          fetchGlobalRiskSettings(token),
          fetchDomGuardrailsConfig(token)
        ]);
        if (cancelled) {
          return;
        }
        setMountedRiskSpec(specSummary);
        const mountedAssetConfig =
          (specSummary.assetRules.find((item) => item.symbol === mountedSymbol)?.config as Record<string, unknown> | undefined)
          ?? {};
        setAssetRiskConfigInput(formatJson(mountedAssetConfig));
        setGlobalRiskSettingsInput(formatJson(globalSettings));
        setGuardrailsSpecInput(formatJson(guardrailsResponse.config ?? {}));
      } catch {
        if (cancelled) {
          return;
        }
        setMountedRiskSpec(null);
        setAssetRiskConfigInput('{}');
        setGlobalRiskSettingsInput('{}');
        setGuardrailsSpecInput('{}');
      } finally {
        if (!cancelled) {
          setLoadingRiskSpec(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activePrimarySubscriptionTarget?.symbol, activeTab, activeWorkflow, activeWorkflow?.executionProfile.symbol, token]);

  const refreshSpecPanels = useCallback(
    async (workspaceId: string | null | undefined, workflowId: string | null | undefined) => {
      if (!token || !workspaceId) {
        setStrategySpecDocument(null);
        setSpecSummary(null);
        setRuntimeSummary(null);
        setSpecDeployments([]);
        return;
      }
      const [specDocument, summaryResponse, runtimeResponse, deploymentResponse] = await Promise.all([
        fetchStrategyStudioSpec(token, { workspaceId, workflowId }),
        fetchStrategyStudioSpecSummary(token, { workspaceId, workflowId }),
        fetchStrategyStudioRuntimeSummary(token, { workspaceId, workflowId }),
        fetchStrategyStudioSpecDeployments(token, { workspaceId, workflowId })
      ]);
      setStrategySpecDocument(specDocument);
      setSpecSummary(summaryResponse);
      setRuntimeSummary(runtimeResponse);
      setSpecDeployments(deploymentResponse.items ?? []);
    },
    [token]
  );

  const selectedWorkflowNode = useMemo<StrategyStudioDagWorkflowNode | null>(() => {
    if (!activeWorkflow) {
      return null;
    }
    return activeWorkflow.nodes.find((node) => node.nodeId === selectedWorkflowNodeId) ?? activeWorkflow.nodes[0] ?? null;
  }, [activeWorkflow, selectedWorkflowNodeId]);

  useEffect(() => {
    if (!selectedWorkflowNode || selectedWorkflowNode.type !== CODED_SIGNAL_NODE_TYPE) {
      return;
    }
    const currentConfig = selectedWorkflowNode.config ?? {};
    setCodedSignalSourceInput(
      typeof currentConfig.sourceCode === 'string' && currentConfig.sourceCode.trim()
        ? currentConfig.sourceCode
        : CODED_SIGNAL_SOURCE_TEMPLATE
    );
    setCodedSignalTemplateId(
      typeof currentConfig.promptTemplateId === 'string' && currentConfig.promptTemplateId.trim()
        ? currentConfig.promptTemplateId
        : DEFAULT_CODEGEN_TEMPLATE.id
    );
    setCodedSignalGenerateMessage(null);
  }, [selectedWorkflowNode]);

  const selectedWorkflowNodeBindings = useMemo(
    () => bindingResolution?.items.find((item) => item.nodeId === selectedWorkflowNodeId) ?? null,
    [bindingResolution, selectedWorkflowNodeId]
  );

  const selectedWorkflowNodeDefinition = useMemo(
    () => nodeRegistry.find((item) => item.nodeType === selectedWorkflowNode?.type) ?? null,
    [nodeRegistry, selectedWorkflowNode]
  );
  const isSelectedCodedSignalNode = selectedWorkflowNode?.type === CODED_SIGNAL_NODE_TYPE;

  const selectedWorkflowRun = useMemo<StrategyStudioWorkflowRunState | null>(() => {
    const runs = workspace.workflowRuns ?? {};
    if (selectedWorkflowRunId && runs[selectedWorkflowRunId]) {
      return runs[selectedWorkflowRunId];
    }
    return null;
  }, [workspace.workflowRuns, selectedWorkflowRunId]);

  const selectedWorkflowNodeRun = useMemo(() => {
    if (!selectedWorkflowNode || !selectedWorkflowRun) {
      return null;
    }
    if (selectedRunNodeDetail && selectedRunNodeDetail.nodeId === selectedWorkflowNode.nodeId) {
      return selectedRunNodeDetail;
    }
    return selectedRunNodes.find((item) => item.nodeId === selectedWorkflowNode.nodeId)
      ?? selectedWorkflowRun.nodeRuns.find((item) => item.nodeId === selectedWorkflowNode.nodeId)
      ?? null;
  }, [selectedRunNodeDetail, selectedRunNodes, selectedWorkflowNode, selectedWorkflowRun]);

  const selectedRunTimeline = useMemo(
    () => selectedRunEvents.filter((item) => !selectedRunNodeId || item.nodeId === selectedRunNodeId || !item.nodeId),
    [selectedRunEvents, selectedRunNodeId]
  );

  const selectedRunAuditEvents = useMemo(
    () =>
      auditEvents.filter((item) => {
        const runId = typeof item.params?.run_id === 'string' ? item.params.run_id : null;
        const nodeId = typeof item.params?.node_id === 'string' ? item.params.node_id : null;
        if (!selectedWorkflowRunId || runId !== selectedWorkflowRunId) {
          return false;
        }
        if (!selectedRunNodeId) {
          return true;
        }
        return nodeId === selectedRunNodeId || nodeId === null;
      }),
    [auditEvents, selectedRunNodeId, selectedWorkflowRunId]
  );

  const clearSelectedWorkflowDetail = useCallback(() => {
    setWorkspace(
      normaliseWorkspace({
        ...DEFAULT_WORKSPACE,
        workflowDefinitions: [],
        selectedWorkflowId: null,
        workflowRuns: {}
      })
    );
    setSelectedWorkspaceId(null);
    setNodeConfigInputs(buildNodeConfigInputs(DEFAULT_WORKSPACE.workflowNodes));
    setSelectedNodeId(DEFAULT_WORKSPACE.workflowNodes[0]?.nodeId ?? '');
    setWorkflowNodeConfigInputs({});
    setSelectedWorkflowNodeId('');
    setSelectedWorkflowRunId('');
    setSelectedRunNodeId('');
    setSelectedRunNodes([]);
    setSelectedRunEvents([]);
    setSelectedRunNodeDetail(null);
    setWorkflowValidationIssues([]);
    setBindingResolution(null);
    setDebugNodeRun(null);
    setSelectedArtifactId('');
    setArtifactPageIndex(1);
    setArtifactPreview(null);
    setArtifactPage(null);
    setArtifactChart(null);
    setBindingStrategyId('');
    setMountedRiskSpec(null);
    setStrategySpecDocument(null);
    setSpecSummary(null);
    setRuntimeSummary(null);
    setSpecDeployments([]);
    setBoundStrategyRuntime(null);
    setBoundStrategyOrderItems([]);
    setLoadingBoundStrategyExecution(false);
    setBoundStrategyExecutionError(null);
    setLoadingRiskSpec(false);
    setAssetRiskConfigInput('{}');
    setGlobalRiskSettingsInput('{}');
    setGuardrailsSpecInput('{}');
    setAuditEvents([]);
    setAuditIssues([]);
    setLlmLogs([]);
  }, []);

  const hydrateWorkspace = useCallback((nextWorkspace: StrategyStudioWorkspace) => {
    const normalized = normaliseWorkspace(nextWorkspace);
    setWorkspace(normalized);
    setSelectedWorkspaceId(normalized.workspaceId);
    setNodeConfigInputs(buildNodeConfigInputs(normalized.workflowNodes));
    const workflow = normalized.workflowDefinitions?.find((item) => item.workflowId === normalized.selectedWorkflowId) ?? null;
    setWorkflowNodeConfigInputs(buildDagNodeConfigInputs(workflow?.nodes ?? []));
    setSelectedNodeId((previous) =>
      normalized.workflowNodes.some((node) => node.nodeId === previous)
        ? previous
        : normalized.workflowNodes[0]?.nodeId ?? ''
    );
    setSelectedWorkflowNodeId((previous) =>
      workflow?.nodes.some((node) => node.nodeId === previous) ? previous : workflow?.nodes[0]?.nodeId ?? ''
    );
    setSelectedWorkflowRunId('');
    setSelectedRunNodeId('');
    setSelectedRunNodes([]);
    setSelectedRunEvents([]);
    setSelectedRunNodeDetail(null);
    setDebugNodeRun(null);
    setBindingStrategyId(normalized.binding.strategyId ?? '');
    setEditorNodeDetailVisible(false);
  }, []);

  useEffect(() => {
    if (activeTab !== 'editor') {
      setEditorNodeDetailVisible(false);
    }
  }, [activeTab]);

  useEffect(() => {
    if (!token || !selectedWorkflowRunId) {
      setSelectedRunNodes([]);
      setSelectedRunEvents([]);
      setSelectedRunNodeId('');
      setSelectedRunNodeDetail(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [nodeResponse, eventResponse] = await Promise.all([
          fetchStrategyStudioWorkflowRunNodes(token, selectedWorkflowRunId),
          fetchStrategyStudioWorkflowRunEvents(token, selectedWorkflowRunId)
        ]);
        if (cancelled) return;
        setSelectedRunNodes(nodeResponse.items ?? []);
        setSelectedRunEvents(eventResponse.items ?? []);
        const nextNodeId = nodeResponse.items?.[0]?.nodeId ?? '';
        setSelectedRunNodeId((previous) =>
          previous && nodeResponse.items.some((item) => item.nodeId === previous) ? previous : nextNodeId
        );
      } catch {
        if (cancelled) return;
        setSelectedRunNodes([]);
        setSelectedRunEvents([]);
        setSelectedRunNodeId('');
        setSelectedRunNodeDetail(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedWorkflowRunId, token]);

  useEffect(() => {
    if (!token || !selectedWorkflowRunId || !selectedRunNodeId) {
      setSelectedRunNodeDetail(null);
      setDebugNodeRun(null);
      setSelectedArtifactId('');
      setArtifactPageIndex(1);
      setArtifactPreview(null);
      setArtifactPage(null);
      setArtifactChart(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetchStrategyStudioWorkflowRunNode(token, selectedWorkflowRunId, selectedRunNodeId);
        if (cancelled) return;
        setSelectedRunNodeDetail(response);
        setDebugNodeRun(null);
        const artifactId = buildArtifactId(selectedWorkflowRunId, selectedRunNodeId, 'output');
        setSelectedArtifactId(artifactId);
        setArtifactPageIndex(1);
      } catch {
        if (cancelled) return;
        setSelectedRunNodeDetail(null);
        setDebugNodeRun(null);
        setSelectedArtifactId('');
        setArtifactPageIndex(1);
        setArtifactPreview(null);
        setArtifactPage(null);
        setArtifactChart(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedRunNodeId, selectedWorkflowRunId, token]);

  useEffect(() => {
    if (!token || !selectedWorkflowRunId) {
      return;
    }
    const currentRun = workspace.workflowRuns?.[selectedWorkflowRunId];
    if (!currentRun || (currentRun.status !== 'queued' && currentRun.status !== 'running')) {
      return;
    }
    const subscription = subscribeStrategyStudioWorkflowRunEvents({
      tokenProvider: () => token,
      runId: selectedWorkflowRunId,
      onEvent: (event) => {
        setSelectedRunEvents((previous) => [...previous, event]);
        if (event.kind === 'node_completed' || event.kind === 'node_failed' || event.kind === 'node_skipped') {
          void (async () => {
            try {
              const [nodeResponse, runResponse] = await Promise.all([
                fetchStrategyStudioWorkflowRunNodes(token, selectedWorkflowRunId),
                fetchStrategyStudioWorkflowRun(token, selectedWorkflowRunId)
              ]);
              setSelectedRunNodes(nodeResponse.items ?? []);
              const nextNodeId = nodeResponse.items?.[0]?.nodeId ?? '';
              setSelectedRunNodeId((previous) =>
                previous && nodeResponse.items.some((item) => item.nodeId === previous) ? previous : nextNodeId
              );
              setWorkspace((previous) => ({
                ...previous,
                workflowRuns: {
                  ...(previous.workflowRuns ?? {}),
                  [runResponse.runId]: runResponse
                }
              }));
            } catch {
              return;
            }
          })();
        }
        if (event.kind === 'run_completed' || event.kind === 'run_failed') {
          void (async () => {
            try {
              const runResponse = await fetchStrategyStudioWorkflowRun(token, selectedWorkflowRunId);
              setWorkspace((previous) => ({
                ...previous,
                workflowRuns: {
                  ...(previous.workflowRuns ?? {}),
                  [runResponse.runId]: runResponse
                }
              }));
              void refreshSpecPanels(selectedWorkspaceId, runResponse.workflowId);
              setStatus(runResponse.status === 'completed' ? '工作流已运行完成。' : '工作流运行失败。');
              if (runResponse.status !== 'completed' && runResponse.error) {
                setError(runResponse.error);
              }
            } catch {
              return;
            }
          })();
        }
      }
    });
    return () => {
      subscription.dispose();
    };
  }, [refreshSpecPanels, selectedWorkflowRunId, selectedWorkspaceId, token, workspace.workflowRuns]);

  useEffect(() => {
    if (!token || !selectedArtifactId) {
      setArtifactPreview(null);
      setArtifactPage(null);
      setArtifactChart(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [previewResponse, pageResponse, chartResponse] = await Promise.all([
          fetchStrategyStudioArtifactPreview(token, selectedArtifactId),
          fetchStrategyStudioArtifactPage(token, selectedArtifactId, artifactPageIndex, 20),
          fetchStrategyStudioArtifactChart(token, selectedArtifactId)
        ]);
        if (cancelled) return;
        setArtifactPreview(previewResponse.preview ?? null);
        setArtifactPage({
          columns: pageResponse.columns ?? [],
          rows: pageResponse.rows ?? [],
          total: pageResponse.total ?? 0,
          page: pageResponse.page ?? 1,
          pageSize: pageResponse.pageSize ?? 20
        });
        setArtifactChart(chartResponse.chart ?? null);
      } catch {
        if (cancelled) return;
        setArtifactPreview(null);
        setArtifactPage(null);
        setArtifactChart(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [artifactPageIndex, selectedArtifactId, token]);

  useEffect(() => {
    if (!token || !activeWorkflow || activeTab !== 'editor') {
      setBindingResolution(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = await resolveStrategyStudioWorkflowBindings(token, activeWorkflow.workflowId, activeWorkflow);
        if (cancelled) return;
        setBindingResolution(response);
      } catch {
        if (cancelled) return;
        setBindingResolution(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTab, activeWorkflow, token]);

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
      const requestId = ++refreshSequenceRef.current;
      setLoading(true);
      setError(null);
      try {
        const [workflowList, presetResponse, templateResponse, nodeRegistryResponse] =
          await Promise.all([
            fetchStrategyStudioWorkflows(token),
            fetchStrategyStudioPresets(token),
            fetchLlmTemplates(token),
            fetchStrategyStudioNodeRegistry(token)
          ]);
        if (refreshSequenceRef.current !== requestId) {
          return;
        }
        setWorkflowCatalog(workflowList.items ?? []);
        setWorkflowPresets(presetResponse.items ?? []);
        setTemplates(templateResponse.templates ?? []);
        setNodeRegistry(nodeRegistryResponse.items ?? []);
        setScreenerMetadata(null);
        const availableWorkflowIds = new Set((workflowList.items ?? []).map((item) => item.workflowId));
        const resolvedPreferredId =
          preferredWorkflowId && availableWorkflowIds.has(preferredWorkflowId)
            ? preferredWorkflowId
            : null;
        const resolvedWorkflowId = resolvedPreferredId;
        if (!resolvedWorkflowId) {
          clearSelectedWorkflowDetail();
          return;
        }
        const workflowDetail = await fetchStrategyStudioWorkflowById(token, resolvedWorkflowId);
        if (refreshSequenceRef.current !== requestId) {
          return;
        }
        const workspaceResponse = await fetchStrategyStudioWorkspaceById(token, workflowDetail.sourceWorkspaceId);
        if (refreshSequenceRef.current !== requestId) {
          return;
        }
        const nextWorkflowDefinitions = (() => {
          const currentDefinitions = Array.isArray(workspaceResponse.workspace.workflowDefinitions)
            ? workspaceResponse.workspace.workflowDefinitions
            : [];
          const hasMatchedWorkflow = currentDefinitions.some(
            (item) => item.workflowId === workflowDetail.workflow.workflowId
          );
          if (!hasMatchedWorkflow) {
            return [...currentDefinitions, workflowDetail.workflow];
          }
          return currentDefinitions.map((item) =>
            item.workflowId === workflowDetail.workflow.workflowId ? workflowDetail.workflow : item
          );
        })();
        hydrateWorkspace({
          ...workspaceResponse.workspace,
          binding: workflowDetail.binding,
          workflowDefinitions: nextWorkflowDefinitions,
          selectedWorkflowId: workflowDetail.workflow.workflowId,
          workflowRuns: workflowDetail.workflowRuns
        });
      } catch (refreshError) {
        if (refreshSequenceRef.current !== requestId) {
          return;
        }
        setError(refreshError instanceof Error ? refreshError.message : '加载 Strategy Studio 失败');
      } finally {
        if (refreshSequenceRef.current === requestId) {
          setLoading(false);
        }
      }
    },
    [clearSelectedWorkflowDetail, hydrateWorkspace, token]
  );

  const createNewStrategyForDraft = useCallback(
    async (
      draftResponse: StrategyStudioDraftResponse
    ): Promise<StrategyItem> => {
      if (!token) {
        throw new Error('当前尚未登录，无法创建策略。');
      }
      const latestStrategies = await listStrategiesMapped(token);
      const mutationPayload = toStrategyMutationPayload(draftResponse);
      mutationPayload.name = buildUniqueStrategyName(latestStrategies, mutationPayload.name);
      const createdResponse = await createStrategyRequest(token, mutationPayload);
      const createdStrategy = mapStrategyRecord(createdResponse.strategy);
      setStrategies(mergeStrategyOption(latestStrategies, createdStrategy));
      return createdStrategy;
    },
    [token]
  );

  useEffect(() => {
    lastRefreshRequestRef.current = null;
    refreshSequenceRef.current += 1;
  }, [token]);

  useEffect(() => {
    const activeWorkflowId = activeWorkflow?.workflowId ?? null;
    if (!activeWorkflowId || !selectedWorkspaceId || (activeTab !== 'workflows' && activeTab !== 'publish')) {
      if (!activeWorkflowId) {
        setStrategySpecDocument(null);
        setSpecSummary(null);
        setRuntimeSummary(null);
        setSpecDeployments([]);
      }
      return;
    }
    void refreshSpecPanels(selectedWorkspaceId, activeWorkflowId);
  }, [activeTab, activeWorkflow?.workflowId, refreshSpecPanels, selectedWorkspaceId]);

  useEffect(() => {
    if (!selectedWorkspaceId || activeTab !== 'runs') {
      if (!selectedWorkspaceId) {
        setAuditEvents([]);
        setAuditIssues([]);
        setLlmLogs([]);
      }
      return;
    }
    void refreshObservability(selectedWorkspaceId);
  }, [activeTab, refreshObservability, selectedWorkspaceId]);

  useEffect(() => {
    if (!token) {
      return;
    }
    const requestKey = selectedWorkflowCatalogId ?? '__default__';
    if (lastRefreshRequestRef.current === requestKey) {
      return;
    }
    lastRefreshRequestRef.current = requestKey;
    void refreshPage(selectedWorkflowCatalogId);
  }, [refreshPage, selectedWorkflowCatalogId, token]);

  useEffect(() => {
    if (!token || activeTab !== 'publish' || strategies.length > 0) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const items = await listStrategiesMapped(token);
        if (cancelled) return;
        setStrategies(items);
      } catch {
        if (cancelled) return;
        setStrategies([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTab, strategies.length, token]);

  const buildWorkspaceDraft = useCallback((): StrategyStudioWorkspace => {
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
  }, [nodeConfigInputs, workflowNodeConfigInputs, workspace]);

  const handleWorkspaceSave = async () => {
    if (!token || !selectedWorkspaceId || !activeWorkflow) {
      setError('当前尚未登录，无法保存。');
      return false;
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
      const nextWorkflowDefinitions = (payload.workflowDefinitions ?? []).map((item) =>
        item.workflowId === workflowResponse.workflow.workflowId ? workflowResponse.workflow : item
      );
      const response = await saveStrategyStudioWorkspaceById(token, selectedWorkspaceId, {
        ...payload,
        binding: workflowResponse.binding,
        workflowDefinitions: nextWorkflowDefinitions,
        selectedWorkflowId: workflowResponse.workflow.workflowId,
        workflowRuns: workflowResponse.workflowRuns
      });
      hydrateWorkspace(response.workspace);
      setStatus('工作流已保存。');
      await refreshPage(workflowResponse.workflow.workflowId);
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '保存工作流失败');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const syncWorkflowSourceInput = useCallback((
    workflow: StrategyStudioWorkflowDefinition,
    format: 'json' | 'yaml'
  ) => {
    setWorkflowSourceInput(format === 'yaml' ? formatYaml(workflow) : formatJson(workflow));
  }, []);

  const handleOpenWorkflowSourceModal = useCallback(() => {
    if (!activeWorkflow) {
      setError('当前没有可编辑的 workflow。');
      return;
    }
    setWorkflowSourceError(null);
    setWorkflowSourceValidationIssues([]);
    syncWorkflowSourceInput(activeWorkflow, workflowSourceFormat);
    setWorkflowSourceModalOpen(true);
  }, [activeWorkflow, syncWorkflowSourceInput, workflowSourceFormat]);

  const handleWorkflowSourceFormatChange = useCallback((nextFormat: 'json' | 'yaml') => {
    if (nextFormat === workflowSourceFormat) {
      return;
    }
    try {
      const parsed = parseWorkflowSourceObject(workflowSourceInput, workflowSourceFormat);
      const normalized = activeWorkflow
        ? normalizeWorkflowSourceDraft(parsed, activeWorkflow.workflowId)
        : (parsed as unknown as StrategyStudioWorkflowDefinition);
      setWorkflowSourceInput(nextFormat === 'yaml' ? formatYaml(normalized) : formatJson(normalized));
      setWorkflowSourceFormat(nextFormat);
      setWorkflowSourceError(null);
    } catch (formatError) {
      setWorkflowSourceError(formatError instanceof Error ? formatError.message : '格式转换失败');
    }
  }, [activeWorkflow, workflowSourceFormat, workflowSourceInput]);

  const handleSaveWorkflowSource = useCallback(async () => {
    if (!token || !activeWorkflow || !selectedWorkspaceId) {
      setWorkflowSourceError('当前尚未登录或没有可用工作流。');
      return;
    }
    setBusyAction('save-workflow-source');
    setError(null);
    setStatus(null);
    setWorkflowSourceError(null);
    setWorkflowSourceValidationIssues([]);
    try {
      const parsed = parseWorkflowSourceObject(workflowSourceInput, workflowSourceFormat);
      const workflow = normalizeWorkflowSourceDraft(parsed, activeWorkflow.workflowId);
      const payload = buildWorkspaceDraft();
      const nextWorkspace: StrategyStudioWorkspace = {
        ...payload,
        workflowDefinitions: (payload.workflowDefinitions ?? []).map((item) =>
          item.workflowId === workflow.workflowId ? workflow : item
        ),
        selectedWorkflowId: workflow.workflowId
      };
      const validation = await validateStrategyStudioWorkflowById(token, workflow.workflowId, {
        workflow,
        workspace: nextWorkspace
      });
      const issues = validation.issues ?? [];
      setWorkflowValidationIssues(issues);
      setWorkflowSourceValidationIssues(issues);
      if (!validation.ok || issues.some((item) => item.severity === 'error')) {
        setWorkflowSourceError('校验未通过，请先修正错误后再保存。');
        return;
      }
      const response = await saveStrategyStudioWorkflowById(token, workflow.workflowId, workflow, selectedWorkspaceId);
      const nextWorkflowDefinitions = (nextWorkspace.workflowDefinitions ?? []).map((item) =>
        item.workflowId === response.workflow.workflowId ? response.workflow : item
      );
      const workspaceResponse = await saveStrategyStudioWorkspaceById(token, selectedWorkspaceId, {
        ...nextWorkspace,
        binding: response.binding,
        workflowDefinitions: nextWorkflowDefinitions,
        selectedWorkflowId: response.workflow.workflowId,
        workflowRuns: response.workflowRuns
      });
      hydrateWorkspace(workspaceResponse.workspace);
      setWorkflowSourceModalOpen(false);
      setStatus('workflow 原始文本已校验并保存。');
      await refreshPage(response.workflow.workflowId);
    } catch (saveError) {
      setWorkflowSourceError(saveError instanceof Error ? saveError.message : '保存 workflow 原始文本失败');
    } finally {
      setBusyAction(null);
    }
  }, [
    activeWorkflow,
    buildWorkspaceDraft,
    hydrateWorkspace,
    refreshPage,
    selectedWorkspaceId,
    token,
    workflowSourceFormat,
    workflowSourceInput
  ]);

  const createWorkflowFromPreset = useCallback(async (
    presetId: string | null,
    customName?: string
  ) => {
    if (!token) {
      setError('当前尚未登录，无法新建工作流。');
      return;
    }
    setBusyAction('create-workflow');
    setError(null);
    setStatus(null);
    try {
      let workflowId = '';
      let targetTab: TabId = 'editor';
      let presetName = customName ?? 'Workflow';
      if (!presetId) {
        const created = await createStrategyStudioWorkflow(token, {
          name: customName ?? 'Blank Workflow'
        });
        workflowId = created.workflow.workflowId;
        presetName = created.workflow.name;
      } else {
        const presetDetail = await fetchStrategyStudioPreset(token, presetId);
        const created = await installStrategyStudioPreset(token, {
          presetId,
          name: customName ?? presetDetail.preset.name,
          workspaceId: selectedWorkspaceId || undefined
        });
        workflowId = created.workflow.workflowId;
        presetName = presetDetail.preset.name;
        if (isAutoBindablePreset(presetDetail.preset)) {
          const draftResponse = await buildStrategyStudioDraft(token, null);
          setDraft(draftResponse);
          const resolvedStrategy = await createNewStrategyForDraft(draftResponse);
          const nextBinding: StrategyStudioBinding = {
            strategyId: String(resolvedStrategy.id),
            strategyName: resolvedStrategy.name,
            templateId: resolvedStrategy.templateId ?? STRATEGY_STUDIO_RUNTIME_TEMPLATE_ID,
            online: false,
            lastSyncedAt: new Date().toISOString()
          };
          const boundWorkflow = await updateStrategyStudioWorkflowBinding(token, workflowId, nextBinding);
          workflowId = boundWorkflow.workflow.workflowId;
          setBindingStrategyId(String(resolvedStrategy.id));
          targetTab = 'publish';
        }
      }
      setStatus(
        !presetId
          ? '已创建空白工作流。'
          : targetTab === 'publish'
            ? `已基于 preset「${presetName}」创建工作流，并自动创建新的 strategy_service 策略记录完成绑定。`
            : `已基于 preset「${presetName}」创建工作流。`
      );
      setSelectedWorkflowCatalogId(workflowId);
      setActiveTab(targetTab);
      await refreshPage(workflowId);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : '新建工作流失败');
    } finally {
      setBusyAction(null);
    }
  }, [createNewStrategyForDraft, refreshPage, selectedWorkspaceId, token]);

  const handleCloneWorkflow = async () => {
    if (!token || !activeWorkflow) {
      setError('当前没有可复制的工作流。');
      return;
    }
    setBusyAction('clone-workflow');
    setError(null);
    setStatus(null);
    try {
      const created = await createStrategyStudioWorkflow(token, {
        name: `${activeWorkflow.name} Copy`,
        cloneFromWorkflowId: activeWorkflow.workflowId
      });
      setStatus('已克隆当前工作流。');
      setSelectedWorkflowCatalogId(created.workflow.workflowId);
      setActiveTab('workflows');
    } catch (cloneError) {
      setError(cloneError instanceof Error ? cloneError.message : '克隆工作流失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSelectWorkflow = async (workflowId: string) => {
    setError(null);
    setStatus(null);
    try {
      setSelectedWorkflowCatalogId(workflowId);
      setActiveTab((previous) => (previous === 'presets' ? 'workflows' : previous));
    } catch (selectError) {
      setError(selectError instanceof Error ? selectError.message : '切换工作流失败');
    }
  };

  const handleSelectPreset = useCallback((presetId: string) => {
    setSelectedPresetId(presetId);
    setActiveTab('presets');
    setError(null);
    setStatus(null);
  }, []);

  const handleDeleteWorkflow = async (workflowId: string) => {
    if (!token) return;
    setError(null);
    setStatus(null);
    try {
      const response = await deleteStrategyStudioWorkflow(token, workflowId);
      if (!response.deleted) {
        throw new Error('工作流未删除，服务端没有返回删除成功。');
      }
      setStatus('工作流已删除。');
      await refreshPage(null);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : '删除工作流失败');
    }
  };

  const handleOpenCodedSignalEditor = () => {
    if (!isSelectedCodedSignalNode || !selectedWorkflowNode) {
      return;
    }
    setCodedSignalSourceInput(
      typeof selectedWorkflowNode.config?.sourceCode === 'string' && selectedWorkflowNode.config.sourceCode.trim()
        ? String(selectedWorkflowNode.config.sourceCode)
        : CODED_SIGNAL_SOURCE_TEMPLATE
    );
    setCodedSignalTemplateId(
      typeof selectedWorkflowNode.config?.promptTemplateId === 'string' && selectedWorkflowNode.config.promptTemplateId.trim()
        ? String(selectedWorkflowNode.config.promptTemplateId)
        : DEFAULT_CODEGEN_TEMPLATE.id
    );
    setCodedSignalPromptInput('');
    setCodedSignalGenerateMessage(null);
    setCodedSignalEditorMode('code');
    setCodedSignalModalOpen(true);
  };

  const handleSaveCodedSignalEditor = () => {
    if (!selectedWorkflowNode) {
      return;
    }
    const nextConfig = {
      ...(selectedWorkflowNode.config ?? {}),
      sourceCode: codedSignalSourceInput,
      entryFunction: typeof selectedWorkflowNode.config?.entryFunction === 'string'
        ? selectedWorkflowNode.config.entryFunction
        : 'generate_signal',
      promptTemplateId: codedSignalTemplateId
    };
    updateWorkflowNode(selectedWorkflowNode.nodeId, { config: nextConfig });
    setWorkflowNodeConfigInputs((previous) => ({
      ...previous,
      [selectedWorkflowNode.nodeId]: formatJson(nextConfig)
    }));
    setCodedSignalModalOpen(false);
    setStatus('Coded Signal 节点代码已更新。');
    setError(null);
  };

  const handleGenerateCodedSignalCode = async () => {
    if (!token || !selectedWorkflowNode) {
      setError('当前尚未登录或没有选中的 Coded Signal 节点。');
      return;
    }
    const template = codegenTemplates.find((item) => item.id === codedSignalTemplateId) ?? DEFAULT_CODEGEN_TEMPLATE;
    if (!codedSignalPromptInput.trim()) {
      setError('请先输入自然语言需求。');
      return;
    }
    setBusyAction('generate-coded-signal');
    setError(null);
    setCodedSignalGenerateMessage('正在调用 AI 生成代码...');
    try {
      const result = await runLlmPrompt(token, {
        module: CODED_SIGNAL_TEMPLATE_MODULE,
        template_id: template.id,
        request_id: `strategy-studio-coded-signal-${selectedWorkflowNode.nodeId}-${Date.now()}`,
        variables: {
          user_request: codedSignalPromptInput.trim(),
          current_code: codedSignalSourceInput,
          node_config: selectedWorkflowNode.config ?? {},
          files: [
            { name: 'coded_signal_development_guide.md', content: CODED_SIGNAL_DEVELOPMENT_GUIDE },
            { name: 'coded_signal_template.py', content: CODED_SIGNAL_SOURCE_TEMPLATE }
          ]
        }
      });
      if (!result.ok) {
        throw new Error(result.error || 'AI 代码生成失败');
      }
      const nextCode = String(result.text || result.json_payload?.code || '').trim();
      if (!nextCode) {
        throw new Error('AI 没有返回可用代码');
      }
      setCodedSignalSourceInput(nextCode);
      setCodedSignalEditorMode('code');
      setCodedSignalGenerateMessage(`代码生成完成${result.model ? ` · ${result.model}` : ''}`);
    } catch (generateError) {
      setError(generateError instanceof Error ? generateError.message : 'AI 生成代码失败');
      setCodedSignalGenerateMessage(null);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveNodeConfig = async () => {
    setNodeDetailTab('config');
    await handleWorkspaceSave();
  };

  const handleDebugWorkflowNode = async () => {
    if (!token || !selectedWorkflowNode || !activeWorkflow) {
      setError('当前没有可调试的工作流节点。');
      return;
    }
    setBusyAction('run-workflow');
    setError(null);
    setStatus(null);
    try {
      const currentConfig = parseJsonObject(
        workflowNodeConfigInputs[selectedWorkflowNode.nodeId] ?? formatJson(selectedWorkflowNode.config ?? {}),
        `${selectedWorkflowNode.title} 节点配置`
      );
      const resolvedInputs =
        selectedWorkflowNodeRun?.inputs && Object.keys(selectedWorkflowNodeRun.inputs).length > 0
          ? selectedWorkflowNodeRun.inputs
          : {};
      const response = await debugRunStrategyStudioNode(token, selectedWorkflowNode.type, {
        config: currentConfig,
        resolvedInputs,
        runtimeMode: activeWorkflow.executionProfile.mode,
        workflowId: activeWorkflow.workflowId,
        variables: {
          symbol: activePrimarySubscriptionTarget?.symbol ?? activeWorkflow.executionProfile.symbol ?? null,
          timeframe: activePrimarySubscriptionTarget?.timeframe ?? activeWorkflow.executionProfile.timeframe ?? null,
          subscriptionTargets: activeWorkflowSubscriptionTargets
        }
      });
      setDebugNodeRun(response);
      setNodeDetailTab('run');
      setStatus(`节点调试完成：${selectedWorkflowNode.title}`);
    } catch (debugError) {
      setError(debugError instanceof Error ? debugError.message : '节点调试失败');
      setDebugNodeRun(null);
    } finally {
      setBusyAction(null);
    }
  };

  const updateNode = (nodeId: string, updates: Partial<StrategyStudioWorkflowNode>) => {
    setWorkspace((previous) => ({
      ...previous,
      workflowNodes: previous.workflowNodes.map((node) => (node.nodeId === nodeId ? { ...node, ...updates } : node))
    }));
  };

  const updateActiveWorkflow = useCallback((updater: (workflow: StrategyStudioWorkflowDefinition) => StrategyStudioWorkflowDefinition) => {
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
  }, []);

  const syncExecutionProfilePrimary = (
    workflow: StrategyStudioWorkflowDefinition,
    subscriptionTargets: StrategyStudioSubscriptionTarget[]
  ): StrategyStudioWorkflowDefinition => {
    const primaryBarsTarget = subscriptionTargets.find((target) => target.stream === 'bars') ?? null;
    return {
      ...workflow,
      executionProfile: {
        ...workflow.executionProfile,
        symbol: primaryBarsTarget?.symbol ?? null,
        timeframe: primaryBarsTarget?.timeframe ?? null,
        subscriptionTargets
      }
    };
  };

  const updateSubscriptionTargets = (
    updater: (targets: StrategyStudioSubscriptionTarget[]) => StrategyStudioSubscriptionTarget[]
  ) => {
    updateActiveWorkflow((workflow) => {
      const nextTargets = dedupeSubscriptionTargets(
        updater(getExecutionProfileSubscriptionTargets(workflow)),
        workflow.executionProfile.duration ?? null
      );
      return syncExecutionProfilePrimary(workflow, nextTargets);
    });
  };

  const persistSubscriptionTargets = useCallback(async (
    updater: (targets: StrategyStudioSubscriptionTarget[]) => StrategyStudioSubscriptionTarget[]
  ) => {
    if (!token || !activeWorkflow) {
      setError('当前尚未登录或没有可用工作流。');
      return;
    }
    setBusyAction('save-workflow');
    setError(null);
    setStatus(null);
    try {
      const nextTargets = dedupeSubscriptionTargets(
        updater(getExecutionProfileSubscriptionTargets(activeWorkflow)),
        activeWorkflow.executionProfile.duration ?? null
      );
      const nextWorkflow = syncExecutionProfilePrimary(activeWorkflow, nextTargets);
      const response = await saveStrategyStudioWorkflowById(
        token,
        nextWorkflow.workflowId,
        nextWorkflow,
        selectedWorkspaceId
      );
      setWorkspace((previous) => ({
        ...previous,
        workflowDefinitions: (previous.workflowDefinitions ?? []).map((workflow) =>
          workflow.workflowId === response.workflow.workflowId ? response.workflow : workflow
        ),
        workflowRuns: response.workflowRuns
      }));
      setStatus('订阅项已保存。');
      void refreshSpecPanels(selectedWorkspaceId, response.workflow.workflowId);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '保存订阅项失败');
    } finally {
      setBusyAction(null);
    }
  }, [activeWorkflow, refreshSpecPanels, selectedWorkspaceId, token]);

  const handleApplyStrategyRiskRules = () => {
    try {
      const parsed = JSON.parse(strategyRiskRulesInput) as unknown;
      if (!Array.isArray(parsed)) {
        throw new Error('策略级风控规则必须是 JSON array');
      }
      updateActiveWorkflow((workflow) => ({
        ...workflow,
        settings: {
          ...(workflow.settings ?? {}),
          riskManagement: {
            ...getWorkflowRiskManagement(workflow),
            strategyRules: parsed
          }
        }
      }));
      setStatus('已更新工作流中的 strategy-level risk rules，保存工作区后会写入 StrategySpec。');
      setError(null);
    } catch (riskError) {
      setError(riskError instanceof Error ? riskError.message : '策略级风控规则格式错误');
    }
  };

  const handleSaveMountedAssetRisk = async () => {
    if (!token) {
      setError('当前尚未登录，无法保存资产级风控配置。');
      return;
    }
    const symbol = activePrimarySubscriptionTarget?.symbol ?? activeWorkflow?.executionProfile.symbol ?? '';
    if (!symbol.trim()) {
      setError('当前工作流未选择 symbol，无法保存资产级风控配置。');
      return;
    }
    try {
      const payload = parseJsonObject(assetRiskConfigInput, '资产级风控 Spec');
      await saveExitSettings(token, {
        symbol: symbol.trim().toUpperCase(),
        enabled: payload.enabled !== false,
        ...(payload as Record<string, unknown>)
      });
      const summary = await fetchRiskSpecSummary(token, { symbol });
      setMountedRiskSpec(summary);
      setStatus(`已保存 ${symbol.trim().toUpperCase()} 的资产级风控 Spec。`);
      setError(null);
    } catch (riskError) {
      setError(riskError instanceof Error ? riskError.message : '保存资产级风控配置失败');
    }
  };

  const handleSaveGlobalRiskSpec = async () => {
    if (!token) {
      setError('当前尚未登录，无法保存全局风控配置。');
      return;
    }
    try {
      const payload = parseJsonObject(globalRiskSettingsInput, '全局风控 Spec');
      await saveGlobalRiskSettings(token, payload as unknown as GlobalRiskSettingsPayload);
      const summary = await fetchRiskSpecSummary(token, {
        symbol: activePrimarySubscriptionTarget?.symbol ?? activeWorkflow?.executionProfile.symbol ?? null
      });
      setMountedRiskSpec(summary);
      setStatus('已保存全局风控 Spec。');
      setError(null);
    } catch (riskError) {
      setError(riskError instanceof Error ? riskError.message : '保存全局风控配置失败');
    }
  };

  const handleSaveGuardrailsSpec = async () => {
    if (!token) {
      setError('当前尚未登录，无法保存 guardrails 配置。');
      return;
    }
    try {
      const payload = parseJsonObject(guardrailsSpecInput, 'Guardrails Spec');
      await saveDomGuardrailsConfig(token, payload as unknown as DomGuardrailsConfig);
      const summary = await fetchRiskSpecSummary(token, {
        symbol: activePrimarySubscriptionTarget?.symbol ?? activeWorkflow?.executionProfile.symbol ?? null
      });
      setMountedRiskSpec(summary);
      setStatus('已保存 guardrails Spec。');
      setError(null);
    } catch (riskError) {
      setError(riskError instanceof Error ? riskError.message : '保存 guardrails 配置失败');
    }
  };

  const updateWorkflowNode = (nodeId: string, updates: Partial<StrategyStudioDagWorkflowNode>) => {
    updateActiveWorkflow((workflow) => ({
      ...workflow,
      nodes: workflow.nodes.map((node) => (node.nodeId === nodeId ? { ...node, ...updates } : node))
    }));
  };

  const patchWorkflowNodeConfigField = (nodeId: string, field: string, value: unknown) => {
    const node = activeWorkflow?.nodes.find((item) => item.nodeId === nodeId);
    if (!node) {
      return;
    }
    let currentConfig: Record<string, unknown> = node.config ?? {};
    try {
      currentConfig = parseJsonObject(
        workflowNodeConfigInputs[nodeId] ?? formatJson(node.config ?? {}),
        `${node.title} 节点配置`
      );
    } catch {
      currentConfig = node.config ?? {};
    }
    const nextConfig = { ...currentConfig, [field]: value };
    updateWorkflowNode(nodeId, { config: nextConfig });
    setWorkflowNodeConfigInputs((previous) => ({
      ...previous,
      [nodeId]: formatJson(nextConfig)
    }));
  };

  const getWorkflowNodePosition = useCallback(
    (nodeId: string, index: number) => {
      const layout = activeWorkflow?.layout as { nodes?: Record<string, { x?: number; y?: number }> } | undefined;
      const saved = layout?.nodes?.[nodeId];
      if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') {
        return { x: saved.x, y: saved.y };
      }
      return {
        x: 32 + (index % 3) * 250,
        y: 32 + Math.floor(index / 3) * 140
      };
    },
    [activeWorkflow]
  );

  const deleteWorkflowEdge = (edgeIndex: number) => {
    updateActiveWorkflow((workflow) => ({
      ...workflow,
      edges: workflow.edges.filter((_, index) => index !== edgeIndex)
    }));
  };

  const deleteWorkflowNode = useCallback((nodeId: string) => {
    if (!activeWorkflow) {
      return;
    }
    const remainingNodes = activeWorkflow.nodes.filter((node) => node.nodeId !== nodeId);
    if (remainingNodes.length === activeWorkflow.nodes.length) {
      return;
    }
    updateActiveWorkflow((workflow) => {
      const currentLayout = (workflow.layout as { nodes?: Record<string, { x?: number; y?: number }> }) ?? {};
      const nextLayoutNodes = { ...(currentLayout.nodes ?? {}) };
      delete nextLayoutNodes[nodeId];
      return {
        ...workflow,
        nodes: workflow.nodes.filter((node) => node.nodeId !== nodeId),
        edges: workflow.edges.filter((edge) => edge.fromNodeId !== nodeId && edge.toNodeId !== nodeId),
        layout: {
          ...currentLayout,
          nodes: nextLayoutNodes
        }
      };
    });
    setWorkflowNodeConfigInputs((previous) => {
      const next = { ...previous };
      delete next[nodeId];
      return next;
    });
    setSelectedWorkflowNodeId((previous) => (previous === nodeId ? remainingNodes[0]?.nodeId ?? '' : previous));
    setStatus(`已删除节点：${nodeId}`);
  }, [activeWorkflow, updateActiveWorkflow]);

  const createWorkflowEdge = useCallback((fromNodeId: string, toNodeId: string) => {
    if (!activeWorkflow || fromNodeId === toNodeId) {
      return;
    }
    const targetNode = activeWorkflow.nodes.find((node) => node.nodeId === toNodeId);
    const sourceNode = activeWorkflow.nodes.find((node) => node.nodeId === fromNodeId);
    if (!targetNode) {
      return;
    }
    const sourceDefinition = sourceNode ? nodeRegistry.find((item) => item.nodeType === sourceNode.type) : undefined;
    const definition = nodeRegistry.find((item) => item.nodeType === targetNode.type);
    const occupied = new Set(
      activeWorkflow.edges
        .filter((edge) => edge.toNodeId === toNodeId)
        .map((edge) => edge.toInputKey)
    );
    const inputKey = definition?.inputKeys.find((item) => !occupied.has(item)) ?? definition?.inputKeys[0] ?? 'input';
    const duplicate = activeWorkflow.edges.some(
      (edge) => edge.fromNodeId === fromNodeId && edge.toNodeId === toNodeId && edge.toInputKey === inputKey
    );
    if (duplicate) {
      return;
    }
    updateActiveWorkflow((workflow) => ({
      ...workflow,
      edges: [
        ...workflow.edges,
        {
          fromNodeId,
          toNodeId,
          toInputKey: inputKey,
          fromPath: resolveNodePrimaryFromPath(sourceDefinition)
        }
      ]
    }));
    setStatus(`已创建连线：${fromNodeId} -> ${toNodeId}.${inputKey}`);
  }, [activeWorkflow, nodeRegistry, updateActiveWorkflow]);

  const editorFlowNodes = useMemo<ReactFlowNode<EditorFlowNodeData>[]>(
    () =>
      (activeWorkflow?.nodes ?? []).map((node, index) => {
        const runState = selectedWorkflowRun?.nodeRuns.find((item) => item.nodeId === node.nodeId) ?? null;
        const position = getWorkflowNodePosition(node.nodeId, index);
        const summary: string[] = [];
        const configSymbol = node.config?.symbol;
        const configTimeframe = node.config?.timeframe;
        if (typeof configSymbol === 'string' && configSymbol.trim()) {
          summary.push(`Symbol: ${configSymbol.trim()}`);
        }
        if (typeof configTimeframe === 'string' && configTimeframe.trim()) {
          summary.push(`Timeframe: ${configTimeframe.trim()}`);
        }
        if (!summary.length && node.description) {
          summary.push(node.description);
        }
        return {
          id: node.nodeId,
          position,
          draggable: true,
          sourcePosition: Position.Right,
          targetPosition: Position.Left,
          data: {
            title: node.title,
            statusLabel: buildNodeStatusLabel(runState?.status, runState?.output),
            statusTone: resolveNodeStatusTone(runState?.status),
            summary
          },
          style: {
            width: CANVAS_NODE_WIDTH,
            minHeight: CANVAS_NODE_HEIGHT
          }
        };
      }),
    [activeWorkflow, getWorkflowNodePosition, selectedWorkflowRun]
  );

  const editorFlowEdges = useMemo<ReactFlowEdge[]>(
    () =>
      (activeWorkflow?.edges ?? []).map((edge, index) => ({
        id: `${edge.fromNodeId}-${edge.toNodeId}-${edge.toInputKey}-${index}`,
        source: edge.fromNodeId,
        target: edge.toNodeId,
        label: edge.toInputKey,
        type: 'smoothstep',
        markerEnd: { type: MarkerType.ArrowClosed }
      })),
    [activeWorkflow]
  );

  const handleFlowNodesChange = useCallback(
    (changes: Array<NodeChange<ReactFlowNode<EditorFlowNodeData>>>) => {
      const positionUpdates = changes
        .filter((change): change is NodeChange<ReactFlowNode<EditorFlowNodeData>> & { type: 'position'; position: { x: number; y: number } } => change.type === 'position' && !!change.position)
        .map((change) => ({ nodeId: change.id, position: change.position }));
      if (!positionUpdates.length) {
        return;
      }
      updateActiveWorkflow((workflow) => {
        const currentLayout = (workflow.layout as { nodes?: Record<string, { x?: number; y?: number }> }) ?? {};
        const currentNodes = { ...(currentLayout.nodes ?? {}) };
        positionUpdates.forEach((item) => {
          currentNodes[item.nodeId] = { x: item.position.x, y: item.position.y };
        });
        return {
          ...workflow,
          layout: {
            ...currentLayout,
            nodes: currentNodes
          }
        };
      });
    },
    [updateActiveWorkflow]
  );

  const handleFlowConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) {
        return;
      }
      createWorkflowEdge(connection.source, connection.target);
    },
    [createWorkflowEdge]
  );

  const _handleInsertSubflowNode = (subflowWorkflowId: string, subflowName: string) => {
    if (!activeWorkflow || subflowWorkflowId === activeWorkflow.workflowId) {
      return;
    }
    const existingIds = new Set(activeWorkflow.nodes.map((node) => node.nodeId));
    let index = 1;
    let nextNodeId = `subflow-${index}`;
    while (existingIds.has(nextNodeId)) {
      index += 1;
      nextNodeId = `subflow-${index}`;
    }
    const nextNode: StrategyStudioDagWorkflowNode = {
      nodeId: nextNodeId,
      type: 'workflow.subflow',
      title: `Subflow: ${subflowName}`,
      description: `复用工作流 ${subflowWorkflowId}`,
      enabled: true,
      config: {
        workflowId: subflowWorkflowId,
        inputMapping: {
          bars: '$.data.bars'
        },
        outputPath: '$'
      }
    };
    updateActiveWorkflow((workflow) => ({
      ...workflow,
      nodes: [...workflow.nodes, nextNode]
    }));
    setWorkflowNodeConfigInputs((previous) => ({
      ...previous,
      [nextNode.nodeId]: formatJson(nextNode.config)
    }));
    setSelectedWorkflowNodeId(nextNode.nodeId);
    setActiveTab('editor');
    setNodeDetailTab('config');
    setStatus(`已插入子工作流节点：${subflowName}`);
  };

  const clampFlowPosition = useCallback((position: { x: number; y: number }) => {
    const flowInstance = flowInstanceRef.current;
    if (!flowInstance || !flowWrapperRef.current) {
      return {
        x: Math.max(16, position.x),
        y: Math.max(16, position.y)
      };
    }
    const viewport = flowInstance.getViewport();
    const rect = flowWrapperRef.current.getBoundingClientRect();
    const minX = (-viewport.x) / viewport.zoom + 16;
    const minY = (-viewport.y) / viewport.zoom + 16;
    const maxX = minX + rect.width / viewport.zoom - CANVAS_NODE_WIDTH - 16;
    const maxY = minY + rect.height / viewport.zoom - CANVAS_NODE_HEIGHT - 16;
    return {
      x: Math.min(Math.max(position.x, minX), Math.max(minX, maxX)),
      y: Math.min(Math.max(position.y, minY), Math.max(minY, maxY))
    };
  }, []);

  const handleInsertRegistryNodeAt = useCallback((definition: StrategyStudioNodeDefinition, nextPosition?: { x: number; y: number }) => {
    if (!activeWorkflow) {
      return;
    }
    const existingIds = new Set(activeWorkflow.nodes.map((node) => node.nodeId));
    const base = definition.nodeType.split('.').pop() || 'node';
    let index = 1;
    let nextNodeId = `${base}-${index}`;
    while (existingIds.has(nextNodeId)) {
      index += 1;
      nextNodeId = `${base}-${index}`;
    }
    const requiredKeys = Array.isArray((definition.configSchema as { required?: unknown }).required)
      ? ((definition.configSchema as { required?: unknown }).required as unknown[]).filter((item): item is string => typeof item === 'string')
      : [];
    const config =
      definition.nodeType === CODED_SIGNAL_NODE_TYPE
        ? {
            sourceCode: CODED_SIGNAL_SOURCE_TEMPLATE,
            entryFunction: 'generate_signal',
            promptTemplateId: DEFAULT_CODEGEN_TEMPLATE.id
          }
        : Object.fromEntries(requiredKeys.map((key) => [key, '']));
    const nextNode: StrategyStudioDagWorkflowNode = {
      nodeId: nextNodeId,
      type: definition.nodeType,
      title: definition.title,
      description: definition.description,
      enabled: true,
      config
    };
    const viewport = flowInstanceRef.current?.getViewport();
    const wrapperRect = flowWrapperRef.current?.getBoundingClientRect();
    const fallbackPosition = viewport && wrapperRect
      ? {
          x: (-viewport.x) / viewport.zoom + 32 + (activeWorkflow.nodes.length % 3) * 44,
          y: (-viewport.y) / viewport.zoom + 56 + Math.floor(activeWorkflow.nodes.length / 3) * 30
        }
      : {
          x: 32 + (activeWorkflow.nodes.length % 3) * 250,
          y: 32 + Math.floor(activeWorkflow.nodes.length / 3) * 140
        };
    const resolvedPosition = clampFlowPosition(nextPosition ?? fallbackPosition);
    updateActiveWorkflow((workflow) => {
      const currentLayout = (workflow.layout as { nodes?: Record<string, { x?: number; y?: number }> }) ?? {};
      const currentNodes = currentLayout.nodes ?? {};
      return {
        ...workflow,
        nodes: [...workflow.nodes, nextNode],
        layout: {
          ...currentLayout,
          nodes: {
            ...currentNodes,
            [nextNodeId]: resolvedPosition
          }
        }
      };
    });
    setWorkflowNodeConfigInputs((previous) => ({
      ...previous,
      [nextNode.nodeId]: formatJson(nextNode.config)
    }));
    setSelectedWorkflowNodeId(nextNode.nodeId);
    setActiveTab('editor');
    setNodeDetailTab('definition');
    setStatus(`已插入节点：${definition.title}`);
  }, [activeWorkflow, clampFlowPosition, updateActiveWorkflow]);

  const handleInsertRegistryNode = useCallback((definition: StrategyStudioNodeDefinition) => {
    handleInsertRegistryNodeAt(definition);
  }, [handleInsertRegistryNodeAt]);

  const handleFlowDrop = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!activeWorkflow) {
      return;
    }
    const raw = event.dataTransfer.getData('application/strategy-studio-node');
    if (!raw) {
      return;
    }
    let payload: { kind?: string; nodeType?: string } = {};
    try {
      payload = JSON.parse(raw) as { kind?: string; nodeType?: string };
    } catch {
      return;
    }
    if (payload.kind !== 'registry' || !payload.nodeType) {
      return;
    }
    const definition = nodeRegistry.find((item) => item.nodeType === payload.nodeType);
    if (!definition) {
      return;
    }
    const projectedPosition = flowInstanceRef.current
      ? flowInstanceRef.current.screenToFlowPosition({ x: event.clientX, y: event.clientY })
      : { x: event.clientX, y: event.clientY };
    const nextPosition = clampFlowPosition({
      x: projectedPosition.x - CANVAS_NODE_WIDTH / 2,
      y: projectedPosition.y - CANVAS_NODE_HEIGHT / 2
    });
    handleInsertRegistryNodeAt(definition, nextPosition);
  }, [activeWorkflow, clampFlowPosition, handleInsertRegistryNodeAt, nodeRegistry]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Delete' && event.key !== 'Backspace') {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (!target) {
        return;
      }
      const tagName = target.tagName.toUpperCase();
      if (target.isContentEditable || tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
        return;
      }
      if (!selectedWorkflowNode?.nodeId) {
        return;
      }
      event.preventDefault();
      deleteWorkflowNode(selectedWorkflowNode.nodeId);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [deleteWorkflowNode, selectedWorkflowNode]);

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
    setActiveTab('editor');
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
      const response = await validateStrategyStudioWorkflowById(token, workflow.workflowId, {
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
      const response = await runStrategyStudioWorkflowByIdAsync(token, workflow.workflowId, {
        workflow,
        workspace: payload,
        variables: {
          symbol: getPrimaryBarsSubscriptionTarget(workflow)?.symbol ?? workflow.executionProfile.symbol ?? null,
          timeframe: getPrimaryBarsSubscriptionTarget(workflow)?.timeframe ?? workflow.executionProfile.timeframe ?? null,
          subscriptionTargets: getExecutionProfileSubscriptionTargets(workflow)
        }
      });
      setWorkspace((previous) => ({
        ...previous,
        workflowRuns: {
          ...(previous.workflowRuns ?? {}),
          [response.run.runId]: response.run
        }
      }));
      setSelectedRunNodes([]);
      setSelectedRunEvents([]);
      setSelectedRunNodeId('');
      setSelectedRunNodeDetail(null);
      setDebugNodeRun(null);
      setSelectedArtifactId('');
      setArtifactPageIndex(1);
      setArtifactPreview(null);
      setArtifactPage(null);
      setArtifactChart(null);
      setSelectedWorkflowRunId(response.run.runId);
      setWorkflowValidationIssues(response.run.validationIssues ?? []);
      setStatus('工作流已加入执行队列，正在实时更新运行状态。');
      void refreshSpecPanels(selectedWorkspaceId, workflow.workflowId);
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : '运行工作流失败');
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
      const saved = await handleWorkspaceSave();
      if (!saved) {
        return;
      }
      const response = await buildStrategyStudioDraft(token, null);
      setDraft(response);
      setStatus('已生成策略草稿。');
      setActiveTab('publish');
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
    if (!activeWorkflowBindingSymbol) {
      setError('当前 workflow 未指定 symbol，无法绑定策略。请先在 execution profile 中设置 symbol。');
      return;
    }
    setBusyAction('binding');
    setError(null);
    setStatus(null);
    try {
      const saved = await handleWorkspaceSave();
      if (!saved) {
        return;
      }
      const draftResponse = await buildStrategyStudioDraft(token, null);
      setDraft(draftResponse);
      const resolvedStrategy = await createNewStrategyForDraft(draftResponse);
      const nextBinding: StrategyStudioBinding = {
        ...workspace.binding,
        strategyId: String(resolvedStrategy.id),
        strategyName: resolvedStrategy.name,
        templateId: resolvedStrategy.templateId ?? STRATEGY_STUDIO_RUNTIME_TEMPLATE_ID,
        online: false,
        lastSyncedAt: new Date().toISOString()
      };
      const bindingWorkflowId = activeWorkflow?.workflowId ?? workspace.selectedWorkflowId ?? '';
      const response = await updateStrategyStudioWorkflowBinding(token, bindingWorkflowId, nextBinding);
      const workspaceResponse = await fetchStrategyStudioWorkspaceById(token, response.sourceWorkspaceId);
      hydrateWorkspace({
        ...workspaceResponse.workspace,
        binding: response.binding,
        workflowDefinitions: [response.workflow],
        selectedWorkflowId: response.workflow.workflowId,
        workflowRuns: response.workflowRuns
      });
      setBindingStrategyId(String(resolvedStrategy.id));
      setStatus(`已创建并绑定策略 ${resolvedStrategy.name}。`);
      await refreshPage(response.workflow.workflowId);
    } catch (bindingError) {
      setError(bindingError instanceof Error ? bindingError.message : '创建绑定策略失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleBindExistingStrategy = async () => {
    if (!token || !activeWorkflow) {
      setError('当前尚未登录，无法绑定策略。');
      return;
    }
    if (!activeWorkflowBindingSymbol) {
      setError('当前 workflow 未指定 symbol，无法绑定策略。请先在 execution profile 中设置 symbol。');
      return;
    }
    const target = strategyBindingOptions.find((item) => item.id === bindingStrategyId);
    if (!target) {
      setError('请选择需要绑定的策略。');
      return;
    }
    setBusyAction('binding');
    setError(null);
    setStatus(null);
    try {
      const saved = await handleWorkspaceSave();
      if (!saved) {
        return;
      }
      const draftResponse = await buildStrategyStudioDraft(token, null);
      setDraft(draftResponse);
      const mutationPayload = toStrategyMutationPayload(draftResponse);
      const updatedResponse = await updateStrategyRequest(token, {
        strategyId: String(target.id),
        payload: mutationPayload
      });
      const updatedStrategy = mapStrategyRecord(updatedResponse.strategy);
      const response = await updateStrategyStudioWorkflowBinding(token, activeWorkflow.workflowId, {
        ...workspace.binding,
        strategyId: String(updatedStrategy.id),
        strategyName: updatedStrategy.name,
        templateId: updatedStrategy.templateId ?? STRATEGY_STUDIO_RUNTIME_TEMPLATE_ID,
        online: workspace.binding.online,
        lastSyncedAt: new Date().toISOString()
      });
      const workspaceResponse = await fetchStrategyStudioWorkspaceById(token, response.sourceWorkspaceId);
      hydrateWorkspace({
        ...workspaceResponse.workspace,
        binding: response.binding,
        workflowDefinitions: [response.workflow],
        selectedWorkflowId: response.workflow.workflowId,
        workflowRuns: response.workflowRuns
      });
      setStrategies((previous) => mergeStrategyOption(previous, updatedStrategy));
      setStatus(`已绑定策略 ${updatedStrategy.name}，并已同步最新 Workflow Spec。`);
      await refreshPage(response.workflow.workflowId);
    } catch (bindingError) {
      setError(bindingError instanceof Error ? bindingError.message : '绑定策略失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUnbindStrategy = async () => {
    if (!token || !activeWorkflow) {
      setError('当前尚未登录，无法解绑策略。');
      return;
    }
    if (!hasBoundStrategy) {
      setError('当前 workflow 还没有绑定策略。');
      return;
    }
    setBusyAction('binding');
    setError(null);
    setStatus(null);
    try {
      const response = await updateStrategyStudioWorkflowBinding(token, activeWorkflow.workflowId, {
        ...workspace.binding,
        strategyId: null,
        strategyName: null,
        online: false,
        lastSyncedAt: new Date().toISOString()
      });
      const workspaceResponse = await fetchStrategyStudioWorkspaceById(token, response.sourceWorkspaceId);
      hydrateWorkspace({
        ...workspaceResponse.workspace,
        binding: response.binding,
        workflowDefinitions: [response.workflow],
        selectedWorkflowId: response.workflow.workflowId,
        workflowRuns: response.workflowRuns
      });
      setBindingStrategyId('');
      setDraft(null);
      setStatus('已解绑当前策略，可以重新绑定其他策略。');
      await refreshPage(response.workflow.workflowId);
    } catch (unbindError) {
      setError(unbindError instanceof Error ? unbindError.message : '解绑策略失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleOnline = async () => {
    if (!token || !activeWorkflow) {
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
      const response = await updateStrategyStudioWorkflowBinding(token, activeWorkflow.workflowId, {
        ...workspace.binding,
        online: !workspace.binding.online,
        lastSyncedAt: new Date().toISOString()
      });
      const workspaceResponse = await fetchStrategyStudioWorkspaceById(token, response.sourceWorkspaceId);
      hydrateWorkspace({
        ...workspaceResponse.workspace,
        binding: response.binding,
        workflowDefinitions: [response.workflow],
        selectedWorkflowId: response.workflow.workflowId,
        workflowRuns: response.workflowRuns
      });
      setStatus(response.binding.online ? '策略已启动。' : '策略已停止。');
      await refreshPage(response.workflow.workflowId);
    } catch (deployError) {
      setError(deployError instanceof Error ? deployError.message : '启动或停止策略失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeploySpec = async () => {
    if (!token || !activeWorkflow || !selectedWorkspaceId) {
      setError('当前尚未登录，无法发布运行时配置。');
      return;
    }
    if (isCurrentSpecAlreadyPublished) {
      setSpecDeployFeedback('当前配置与最近一次已发布版本一致，无需重复发布。');
      setStatus('当前运行时配置没有变化。');
      return;
    }
    setBusyAction('deploy-spec');
    setError(null);
    setStatus(null);
    setSpecDeployFeedback(null);
    try {
      const payload = buildWorkspaceDraft();
      const deployWorkflow =
        payload.workflowDefinitions?.find((item) => item.workflowId === activeWorkflow.workflowId) ?? activeWorkflow;
      const deployWorkspace: StrategyStudioWorkspace = {
        ...payload,
        workflowDefinitions: [deployWorkflow],
        selectedWorkflowId: deployWorkflow.workflowId
      };
      const response = await deployStrategyStudioSpec(token, {
        workspace: deployWorkspace,
        workflowId: deployWorkflow.workflowId,
        changeNote: specChangeNote.trim() || null
      });
      hydrateWorkspace({
        ...deployWorkspace,
        strategySpec: response.normalizedSpec as unknown as StrategyStudioWorkspace['strategySpec'],
        strategySpecHash: response.summary.specHash,
        strategySpecUpdatedAt: response.summary.generatedAt ?? new Date().toISOString(),
        specDeployments: [response.deployment, ...specDeployments]
      });
      await refreshSpecPanels(selectedWorkspaceId, deployWorkflow.workflowId);
      await refreshObservability(selectedWorkspaceId);
      setLastPublishedDraftKey(currentPublishDraftKey);
      setSpecDeployFeedback(`已发布运行时配置，当前版本为 v${response.deployment.deployVersion}。`);
      setStatus(`运行时配置已发布，版本 v${response.deployment.deployVersion}`);
      setSpecChangeNote('');
    } catch (deployError) {
      setError(deployError instanceof Error ? deployError.message : '发布运行时配置失败');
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
            {renderExpandableSummaryValue(value)}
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
    const subflowRunId = extractSubflowRunId(payload);
    if (subflowRunId) {
      const resultPayload = toRecord(payload.result);
      return (
        <div className={styles.stack}>
          <div className={styles.keyValueGrid}>
            <div className={styles.keyValueCard}>
              <span>subflowRunId</span>
              <strong>{subflowRunId}</strong>
            </div>
            <div className={styles.keyValueCard}>
              <span>subflowWorkflowId</span>
              <strong>{String(payload.subflowWorkflowId ?? '—')}</strong>
            </div>
            <div className={styles.keyValueCard}>
              <span>subflowStatus</span>
              <strong>{String(payload.subflowStatus ?? '—')}</strong>
            </div>
          </div>
          <div className={styles.inlineActions}>
            <button type="button" className={styles.secondaryButton} onClick={() => setSelectedWorkflowRunId(subflowRunId)}>
              跳转子工作流 Run
            </button>
          </div>
          {resultPayload ? (
            <div className={styles.keyValueGrid}>
              {Object.entries(resultPayload).slice(0, 6).map(([key, value]) => (
                <div key={key} className={styles.keyValueCard}>
                  <span>{key}</span>
                  {renderExpandableSummaryValue(value)}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      );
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
            {renderExpandableSummaryValue(value)}
          </div>
        ))}
      </div>
    );
  };

  const shouldShowRunNodeRawJson = (nodeRun: StrategyStudioWorkflowNodeRun) => {
    if (nodeRun.nodeId !== 'bars-source') {
      return true;
    }
    const payload = toRecord(nodeRun.output);
    const bars = payload?.bars;
    return !Array.isArray(bars) || bars.length === 0;
  };

  const isSignalArtifactPreview = artifactPreview?.type === 'signal_preview';

  const renderArtifactPageTable = () => {
    if (!artifactPage) {
      return null;
    }
    const totalPages = Math.max(1, Math.ceil((artifactPage.total || 0) / Math.max(1, artifactPage.pageSize || 20)));
    return (
      <div className={styles.stack}>
        <div className={styles.inlineActions}>
          <span className={`${styles.badge} ${styles.badgeNeutral}`}>
            第 {artifactPage.page} / {totalPages} 页
          </span>
          <span className={styles.metricLine}>总行数: {artifactPage.total}</span>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() => setArtifactPageIndex((previous) => Math.max(1, previous - 1))}
            disabled={artifactPage.page <= 1}
          >
            上一页
          </button>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() =>
              setArtifactPageIndex((previous) =>
                previous * Math.max(1, artifactPage.pageSize || 20) >= artifactPage.total ? previous : previous + 1
              )
            }
            disabled={artifactPage.page * Math.max(1, artifactPage.pageSize || 20) >= artifactPage.total}
          >
            下一页
          </button>
        </div>
        <div className={styles.tableWrapper}>
          <table className={styles.table}>
            <thead>
              <tr>
                {artifactPage.columns.map((column) => (
                  <th key={column}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {artifactPage.rows.map((row, index) => (
                <tr key={index}>
                  {artifactPage.columns.map((column) => (
                    <td key={column}>{typeof row[column] === 'object' ? summarizeLargeValue(row[column]) : String(row[column] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  const renderWorkflowSelectionEmptyState = () => (
    <div className={styles.tabContent}>
      <section className={styles.card}>
        <div className={styles.emptyState}>
          {sx('默认不会自动选中 workflow。请先从左侧列表选择一个 workflow，再按需加载当前标签页内容。', 'No workflow is selected by default. Choose one from the left list to load the current tab on demand.')}
        </div>
      </section>
    </div>
  );

  const renderWorkflowsTab = () => (
    <div className={styles.tabContent}>
      {!activeWorkflow ? (
        <section className={styles.card}>
          <div className={styles.emptyState}>
            {sx('默认不会自动选中 workflow。请先从左侧列表选择一个 workflow，再按需加载当前标签页内容。', 'No workflow is selected by default. Choose one from the left list to load the current tab on demand.')}
          </div>
        </section>
      ) : (
        <>
      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>{sx('工作流定义', 'Workflow Definition')}</h2>
            <p className={styles.sectionHint}>{sx('第一阶段已经切到 workflow-first。这里维护的是 workflow definition，本身不再保存节点运行状态。', 'The page is workflow-first now. This tab maintains workflow definitions only, without persisting node runtime state.')}</p>
          </div>
          <span className={`${styles.badge} ${activeWorkflow?.outputContract?.publishable ? styles.badgeReady : styles.badgeNeutral}`}>
            {activeWorkflow?.outputContract?.publishable ? sx('可发布', 'Publishable') : sx('仅分析', 'Analysis only')}
          </span>
        </div>
        <div className={styles.cardsGrid}>
          <div className={styles.keyValueCard}>
            <span>{sx('工作流 ID', 'Workflow ID')}</span>
            <strong>{activeWorkflow?.workflowId ?? '—'}</strong>
          </div>
          <div className={styles.keyValueCard}>
            <span>{sx('分类', 'Category')}</span>
            <strong>{activeWorkflow?.category ?? 'general'}</strong>
          </div>
          <div className={styles.keyValueCard}>
            <span>{sx('状态', 'Status')}</span>
            <strong>{workflowStatusLabel(activeWorkflow, isEnglish)}</strong>
          </div>
          <div className={styles.keyValueCard}>
            <span>{sx('输出契约', 'Output Contract')}</span>
            <strong>{activeWorkflow?.outputContract?.type ?? 'generic_object'}</strong>
          </div>
        </div>
        <div className={styles.formGrid}>
          <label className={styles.field}>
            <span className={styles.label}>{sx('工作流名称', 'Workflow Name')}</span>
            <input
              className={styles.input}
              value={activeWorkflow?.name ?? ''}
              onChange={(event) => updateActiveWorkflow((workflow) => ({ ...workflow, name: event.target.value }))}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>{sx('分类', 'Category')}</span>
            <select
              className={styles.select}
              value={activeWorkflow?.category ?? 'general'}
              onChange={(event) => updateActiveWorkflow((workflow) => ({ ...workflow, category: event.target.value || 'general' }))}
            >
              {workflowCategoryOptions.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>{sx('定义状态', 'Definition Status')}</span>
            <select
              className={styles.select}
              value={activeWorkflow?.status ?? 'draft'}
              onChange={(event) => updateActiveWorkflow((workflow) => ({ ...workflow, status: event.target.value as 'draft' | 'active' | 'archived' }))}
            >
              <option value="draft">draft</option>
              <option value="active">active</option>
              <option value="archived">archived</option>
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>{sx('入口工作流', 'Entry Workflow')}</span>
            <select
              className={styles.select}
              value={activeWorkflow?.entryWorkflow === false ? 'false' : 'true'}
              onChange={(event) => {
                updateActiveWorkflow((workflow) => ({
                  ...workflow,
                  entryWorkflow: event.target.value !== 'false'
                }));
              }}
            >
              <option value="true">true</option>
              <option value="false">false</option>
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>{sx('模式', 'Mode')}</span>
            <select
              className={styles.select}
              value={activeWorkflow?.executionProfile.mode ?? 'research'}
              onChange={(event) =>
                updateActiveWorkflow((workflow) => ({
                  ...workflow,
                  executionProfile: {
                    ...workflow.executionProfile,
                    mode: event.target.value as 'research' | 'backtest' | 'paper' | 'live' | 'replay'
                  }
                }))
              }
            >
              <option value="research">research</option>
              <option value="backtest">backtest</option>
              <option value="paper">paper</option>
              <option value="live">live</option>
              <option value="replay">replay</option>
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>{sx('主标的', 'Primary Symbol')}</span>
            <InputCombobox
              value={activePrimarySubscriptionTarget?.symbol ?? activeWorkflow?.executionProfile.symbol ?? ''}
              options={symbolComboboxOptions}
              placeholder={sx('输入或选择 symbol', 'Enter or select a symbol')}
              onChange={(event) =>
                updateSubscriptionTargets((targets) => {
                  const nextValue = event.trim().toUpperCase();
                  if (targets.length === 0) {
                    return nextValue
                      ? [{
                          subscriptionId: buildStudioSubscriptionId(
                            'bars',
                            nextValue,
                            activeWorkflow?.executionProfile.timeframe ?? '1m'
                          ),
                          symbol: nextValue,
                          stream: 'bars',
                          timeframe: activeWorkflow?.executionProfile.timeframe ?? '1m',
                          historyLookback: activeWorkflow?.executionProfile.duration ?? null,
                          realtimeRequired: true,
                          metadata: { source: 'execution_profile' }
                        }]
                      : [];
                  }
                  return targets.map((target, index) =>
                    index === 0
                      ? {
                          ...target,
                          symbol: nextValue,
                          subscriptionId: buildStudioSubscriptionId(
                            target.stream,
                            nextValue,
                            target.timeframe
                          )
                        }
                      : target
                  );
                })
              }
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>{sx('主周期', 'Primary Timeframe')}</span>
            <select
              className={styles.select}
              value={activePrimarySubscriptionTarget?.timeframe ?? activeWorkflow?.executionProfile.timeframe ?? ''}
              onChange={(event) =>
                updateSubscriptionTargets((targets) => {
                  const nextValue = event.target.value;
                  if (targets.length === 0) {
                    const symbol = (activeWorkflow?.executionProfile.symbol ?? '').trim().toUpperCase();
                    if (!symbol || !nextValue) {
                      return [];
                    }
                    return [{
                      subscriptionId: buildStudioSubscriptionId('bars', symbol, nextValue),
                      symbol,
                      stream: 'bars',
                      timeframe: nextValue,
                      historyLookback: activeWorkflow?.executionProfile.duration ?? null,
                      realtimeRequired: true,
                      metadata: { source: 'execution_profile' }
                    }];
                  }
                  return targets.map((target, index) =>
                    index === 0
                      ? {
                          ...target,
                          timeframe: nextValue || null,
                          subscriptionId: buildStudioSubscriptionId(
                            target.stream,
                            target.symbol,
                            nextValue
                          )
                        }
                      : target
                  );
                })
              }
            >
              <option value="">{sx('请选择', 'Select')}</option>
              {workflowTimeframeOptions.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>{sx('历史窗口', 'Duration')}</span>
            <select
              className={styles.select}
              value={activeWorkflow?.executionProfile.duration ?? ''}
              onChange={(event) =>
                updateActiveWorkflow((workflow) => ({
                  ...workflow,
                  executionProfile: {
                    ...workflow.executionProfile,
                    duration: event.target.value
                  }
                }))
              }
            >
              <option value="">{sx('请选择', 'Select')}</option>
              {workflowDurationOptions.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>{sx('时区', 'Timezone')}</span>
            <select
              className={styles.select}
              value={activeWorkflow?.executionProfile.timezone ?? ''}
              onChange={(event) =>
                updateActiveWorkflow((workflow) => ({
                  ...workflow,
                  executionProfile: {
                    ...workflow.executionProfile,
                    timezone: event.target.value
                  }
                }))
              }
            >
              <option value="">{sx('请选择', 'Select')}</option>
              {workflowTimezoneOptions.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>{sx('输出类型', 'Output Type')}</span>
            <select
              className={styles.select}
              value={activeWorkflow?.outputContract?.type ?? ''}
              onChange={(event) =>
                updateActiveWorkflow((workflow) => ({
                  ...workflow,
                  outputContract: {
                    type: event.target.value || 'generic_object',
                    publishable: workflow.outputContract?.publishable ?? false
                  }
                }))
              }
            >
              {workflowOutputTypeOptions.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>{sx('可发布', 'Publishable')}</span>
            <select
              className={styles.select}
              value={activeWorkflow?.outputContract?.publishable ? 'true' : 'false'}
              onChange={(event) =>
                updateActiveWorkflow((workflow) => ({
                  ...workflow,
                  outputContract: {
                    type: workflow.outputContract?.type ?? 'generic_object',
                    publishable: event.target.value === 'true'
                  }
                }))
              }
            >
              <option value="true">true</option>
              <option value="false">false</option>
            </select>
          </label>
          <label className={`${styles.field} ${styles.fieldSpanFull}`}>
            <span className={styles.label}>{sx('订阅目标', 'Subscription Targets')}</span>
            <div className={styles.stack}>
              {activeWorkflowSubscriptionTargets.length > 0 ? (
                activeWorkflowSubscriptionTargets.map((target, index) => (
                  <div key={`${target.subscriptionId ?? `${target.symbol}-${target.stream}-${target.timeframe ?? 'na'}`}-${index}`} className={styles.keyValueCard}>
                    <div className={styles.formGrid}>
                      <label className={styles.field}>
                        <span className={styles.label}>{sx('标的', 'Symbol')}</span>
                        <InputCombobox
                          value={target.symbol}
                          options={symbolComboboxOptions}
                          placeholder={sx('标的', 'Symbol')}
                          onChange={(value) =>
                            updateSubscriptionTargets((targets) =>
                              targets.map((item, itemIndex) =>
                                itemIndex === index ? { ...item, symbol: value.trim().toUpperCase() } : item
                              )
                            )
                          }
                        />
                      </label>
                      <label className={styles.field}>
                        <span className={styles.label}>{sx('数据流', 'Stream')}</span>
                        <select
                          className={styles.select}
                          value={target.stream}
                          onChange={(event) =>
                            updateSubscriptionTargets((targets) =>
                              targets.map((item, itemIndex) =>
                                itemIndex === index
                                  ? {
                                      ...item,
                                      stream: event.target.value as StrategyStudioSubscriptionTarget['stream'],
                                      timeframe: event.target.value === 'bars' ? (item.timeframe ?? activeWorkflow?.executionProfile.timeframe ?? '1m') : null
                                    }
                                  : item
                              )
                            )
                          }
                        >
                          <option value="bars">bars</option>
                          <option value="ticker">ticker</option>
                          <option value="dom">dom</option>
                          <option value="news">news</option>
                          <option value="custom">custom</option>
                        </select>
                      </label>
                      <label className={styles.field}>
                        <span className={styles.label}>{sx('周期', 'Timeframe')}</span>
                        <select
                          className={styles.select}
                          value={target.timeframe ?? ''}
                          disabled={target.stream !== 'bars'}
                          onChange={(event) =>
                            updateSubscriptionTargets((targets) =>
                              targets.map((item, itemIndex) =>
                                itemIndex === index ? { ...item, timeframe: event.target.value || null } : item
                              )
                            )
                          }
                        >
                          <option value="">{sx('请选择', 'Select')}</option>
                          {workflowTimeframeOptions.map((option) => (
                            <option key={option} value={option}>{option}</option>
                          ))}
                        </select>
                      </label>
                      <label className={styles.field}>
                        <span className={styles.label}>{sx('历史窗口', 'History')}</span>
                        <select
                          className={styles.select}
                          value={target.historyLookback ?? activeWorkflow?.executionProfile.duration ?? ''}
                          onChange={(event) =>
                            updateSubscriptionTargets((targets) =>
                              targets.map((item, itemIndex) =>
                                itemIndex === index ? { ...item, historyLookback: event.target.value || null } : item
                              )
                            )
                          }
                        >
                          <option value="">{sx('请选择', 'Select')}</option>
                          {workflowDurationOptions.map((option) => (
                            <option key={option} value={option}>{option}</option>
                          ))}
                        </select>
                      </label>
                      <label className={styles.field}>
                        <span className={styles.label}>{sx('实时订阅', 'Realtime')}</span>
                        <select
                          className={styles.select}
                          value={target.realtimeRequired === false ? 'false' : 'true'}
                          onChange={(event) =>
                            updateSubscriptionTargets((targets) =>
                              targets.map((item, itemIndex) =>
                                itemIndex === index ? { ...item, realtimeRequired: event.target.value !== 'false' } : item
                              )
                            )
                          }
                        >
                          <option value="true">true</option>
                          <option value="false">false</option>
                        </select>
                      </label>
                    </div>
                    <div className={styles.inlineActions}>
                      <span className={styles.inlineTag}>
                        id: {target.subscriptionId ?? `${target.symbol}:${target.stream}${target.timeframe ? `:${target.timeframe}` : ''}`}
                      </span>
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        onClick={() =>
                          void persistSubscriptionTargets((targets) => targets.filter((_, itemIndex) => itemIndex !== index))
                        }
                      >
                        {sx('删除', 'Delete')}
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <div className={styles.keyValueCard}>
                  <span>{sx('当前没有订阅项。策略服务在 Phase 2 下要求 bars 订阅显式声明 `symbol + timeframe`。', 'No subscriptions are configured. In Phase 2, the strategy service requires bars subscriptions to explicitly declare `symbol + timeframe`.')}</span>
                </div>
              )}
              <div className={styles.inlineActions}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() =>
                    void persistSubscriptionTargets((targets) => [
                      ...targets,
                      {
                        subscriptionId: null,
                        symbol: activePrimarySubscriptionTarget?.symbol ?? activeWorkflow?.executionProfile.symbol ?? '',
                        stream: 'bars',
                        timeframe: activePrimarySubscriptionTarget?.timeframe ?? activeWorkflow?.executionProfile.timeframe ?? '1m',
                        historyLookback: activeWorkflow?.executionProfile.duration ?? null,
                        realtimeRequired: true,
                        metadata: { source: 'execution_profile' }
                      }
                    ])
                  }
                >
                  {sx('新增订阅项', 'Add subscription')}
                </button>
              </div>
            </div>
          </label>
          <label className={`${styles.field} ${styles.fieldSpanFull}`}>
            <span className={styles.label}>{sx('说明', 'Description')}</span>
            <textarea
              className={styles.textarea}
              value={activeWorkflow?.description ?? ''}
              onChange={(event) => updateActiveWorkflow((workflow) => ({ ...workflow, description: event.target.value }))}
            />
          </label>
        </div>
        <div className={styles.inlineMeta}>
          <span className={styles.inlineTag}>{sx('来源工作区', 'Source workspace')}: {selectedWorkspaceId ?? '—'}</span>
          <span className={styles.inlineTag}>{sx('绑定状态', 'Binding')}: {workspaceStatusLabel(workspace, isEnglish)}</span>
          <span className={styles.inlineTag}>{sx('节点数', 'Nodes')}: {activeWorkflow?.nodes.length ?? 0}</span>
          <span className={styles.inlineTag}>{sx('连线数', 'Edges')}: {activeWorkflow?.edges.length ?? 0}</span>
          <span className={styles.inlineTag}>{sx('规范类型', 'Spec')}: {workspace.strategySpec?.kind ?? (strategySpecDocument ? 'StrategySpec' : '—')}</span>
          <span className={styles.inlineTag}>{sx('订阅数', 'Subscriptions')}: {specSummary?.subscriptions.length ?? workspace.strategySpec?.dataSubscriptionSpec?.subscriptions?.length ?? activeWorkflowSubscriptionTargets.length}</span>
        </div>
        {specSummary ? (
          <div className={styles.stack}>
            <div className={styles.inlineMeta}>
              <span className={styles.inlineTag}>spec hash: {specSummary.specHash ?? workspace.strategySpecHash ?? '—'}</span>
              <span className={styles.inlineTag}>schema: {specSummary.schemaVersion}</span>
              <span className={styles.inlineTag}>spec updated: {formatTimestamp(specSummary.generatedAt ?? workspace.strategySpecUpdatedAt ?? null)}</span>
            </div>
            <div className={styles.stack}>
              {specSummary.subscriptions.map((item, index) => (
                <div key={item.subscriptionId ?? `${item.symbol}-${item.stream}-${index}`} className={styles.keyValueCard}>
                  <strong>{item.symbol} / {item.stream}{item.timeframe ? ` / ${item.timeframe}` : ''}</strong>
                  <span>history: {item.historyLookback ?? '—'}</span>
                  <span>realtime: {item.realtimeRequired === false ? 'false' : 'true'}</span>
                </div>
              ))}
            </div>
            <div className={styles.sectionHeader}>
              <div>
                <h3 className={styles.subTitle}>StageGraph Spec</h3>
                <p className={styles.sectionHint}>节点输入输出类型以统一 Spec 摘要为准，用于核对 runtime 对象类型和工作流连接关系。</p>
              </div>
            </div>
            <div className={styles.cardsGrid}>
              {specSummary.nodes.map((node) => (
                <div key={node.nodeId} className={styles.keyValueCard}>
                  <strong>{node.title}</strong>
                  <span>nodeId: {node.nodeId}</span>
                  <span>type: {node.nodeType}</span>
                  <span>inputs: {node.inputKeys.length > 0 ? node.inputKeys.join(', ') : '—'}</span>
                  <span>output: {node.outputObjectType}</span>
                  <span>enabled: {node.enabled ? 'true' : 'false'}</span>
                </div>
              ))}
            </div>
            <details className={styles.detailsBlock}>
              <summary>查看规范化 StrategySpec JSON</summary>
              <pre className={styles.preBlock}>{formatJson(strategySpecDocument ?? workspace.strategySpec ?? {})}</pre>
            </details>
          </div>
        ) : null}
      </section>

      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>Risk Spec</h2>
            <p className={styles.sectionHint}>
              Strategy rules 写入当前 StrategySpec；资产级 Exit Engine、全局风控、guardrails 会按当前 symbol 自动挂载，并直接保存到对应服务。
            </p>
          </div>
          <div className={styles.inlineMeta}>
            <span className={styles.inlineTag}>mounted symbol: {activePrimarySubscriptionTarget?.symbol ?? activeWorkflow?.executionProfile.symbol ?? '—'}</span>
            <span className={styles.inlineTag}>strategy rules: {specSummary?.mountedRisk.strategyRuleCount ?? workspace.strategySpec?.riskManagementSpec?.strategyRules?.length ?? getWorkflowStrategyRiskRules(activeWorkflow).length}</span>
            <span className={styles.inlineTag}>asset rules: {specSummary?.mountedRisk.assetRuleCount ?? mountedRiskSpec?.assetRules?.length ?? 0}</span>
            <span className={styles.inlineTag}>global rules: {specSummary?.mountedRisk.globalRuleCount ?? mountedRiskSpec?.globalRules?.length ?? 0}</span>
            <span className={styles.inlineTag}>guardrails: {mountedRiskSpec?.guardrails ? 'loaded' : '—'}</span>
          </div>
        </div>
        <div className={styles.stack}>
          <label className={`${styles.field} ${styles.fieldSpanFull}`}>
            <span className={styles.label}>Strategy Rules (写入 StrategySpec.riskManagementSpec.strategyRules)</span>
            <textarea
              className={styles.textarea}
              rows={10}
              value={strategyRiskRulesInput}
              onChange={(event) => setStrategyRiskRulesInput(event.target.value)}
            />
            <div className={styles.inlineActions}>
              <button type="button" className={styles.secondaryButton} onClick={handleApplyStrategyRiskRules}>
                应用到当前工作流
              </button>
            </div>
          </label>
          <label className={`${styles.field} ${styles.fieldSpanFull}`}>
            <span className={styles.label}>Mounted Asset Risk Spec (Exit Engine)</span>
            <textarea
              className={styles.textarea}
              rows={12}
              value={assetRiskConfigInput}
              onChange={(event) => setAssetRiskConfigInput(event.target.value)}
            />
            <div className={styles.inlineActions}>
              <button type="button" className={styles.secondaryButton} onClick={() => setAssetRiskConfigInput(formatJson(mountedRiskSpec?.assetRules.find((item) => item.symbol === (activePrimarySubscriptionTarget?.symbol ?? activeWorkflow?.executionProfile.symbol ?? null))?.config ?? {}))}>
                还原挂载内容
              </button>
              <button type="button" className={styles.primaryButton} onClick={() => void handleSaveMountedAssetRisk()}>
                保存资产级风控
              </button>
            </div>
          </label>
          <label className={`${styles.field} ${styles.fieldSpanFull}`}>
            <span className={styles.label}>Global Risk Spec</span>
            <textarea
              className={styles.textarea}
              rows={8}
              value={globalRiskSettingsInput}
              onChange={(event) => setGlobalRiskSettingsInput(event.target.value)}
            />
            <div className={styles.inlineActions}>
              <button type="button" className={styles.secondaryButton} onClick={() => setGlobalRiskSettingsInput(formatJson(mountedRiskSpec?.globalSettings ?? {}))}>
                还原挂载内容
              </button>
              <button type="button" className={styles.primaryButton} onClick={() => void handleSaveGlobalRiskSpec()}>
                保存全局风控
              </button>
            </div>
          </label>
          <label className={`${styles.field} ${styles.fieldSpanFull}`}>
            <span className={styles.label}>Guardrails Spec</span>
            <textarea
              className={styles.textarea}
              rows={10}
              value={guardrailsSpecInput}
              onChange={(event) => setGuardrailsSpecInput(event.target.value)}
            />
            <div className={styles.inlineActions}>
              <button type="button" className={styles.secondaryButton} onClick={() => setGuardrailsSpecInput(formatJson(mountedRiskSpec?.guardrails ?? {}))}>
                还原挂载内容
              </button>
              <button type="button" className={styles.primaryButton} onClick={() => void handleSaveGuardrailsSpec()}>
                保存 Guardrails
              </button>
            </div>
          </label>
          <div className={styles.stack}>
            <div className={styles.inlineMeta}>
              <span className={styles.inlineTag}>spec version: {mountedRiskSpec?.specVersion ?? 'risk-spec/v0'}</span>
              <span className={styles.inlineTag}>generated: {formatTimestamp(mountedRiskSpec?.generatedAt ?? null)}</span>
              <span className={styles.inlineTag}>sim mode: {String(mountedRiskSpec?.simulationSettings?.effective_mode ?? '—')}</span>
              <span className={styles.inlineTag}>loading: {loadingRiskSpec ? 'true' : 'false'}</span>
            </div>
            {specSummary?.mountedRisk ? (
              <div className={styles.keyValueCard}>
                <strong>StrategySpec.riskManagementSpec</strong>
                <span>strategy rules: {specSummary.mountedRisk.strategyRuleCount}</span>
                <span>asset rules: {specSummary.mountedRisk.assetRuleCount}</span>
                <span>global rules: {specSummary.mountedRisk.globalRuleCount}</span>
              </div>
            ) : null}
          </div>
        </div>
      </section>
        </>
      )}
    </div>
  );

  const renderEditorTab = () => (
    <div className={styles.tabContent}>
      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>{sx('工作流节点', 'Workflow Nodes')}</h2>
            <p className={styles.sectionHint}>{sx('当前页面优先展示 DAG 工作流定义，支持校验、运行，并查看每个节点的输入输出。', 'This tab focuses on the DAG workflow definition. You can validate it, run it, and inspect inputs and outputs for each node.')}</p>
          </div>
          <div className={styles.inlineActions}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => void handleValidateWorkflow()}
              disabled={busyAction === 'validate-workflow' || !activeWorkflow}
            >
              {busyAction === 'validate-workflow' ? sx('校验中...', 'Validating...') : sx('校验工作流', 'Validate Workflow')}
            </button>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={() => void handleRunWorkflow()}
              disabled={busyAction === 'run-workflow' || !activeWorkflow}
            >
              {busyAction === 'run-workflow' ? sx('运行中...', 'Running...') : sx('运行工作流', 'Run Workflow')}
            </button>
          </div>
        </div>
        {activeWorkflow ? (
          <div className={styles.stack}>
            <div className={styles.inlineMeta}>
              <span className={styles.inlineTag}>workflow: {activeWorkflow.name}</span>
              <span className={styles.inlineTag}>mode: {activeWorkflow.executionProfile.mode}</span>
              <span className={styles.inlineTag}>primary symbol: {activePrimarySubscriptionTarget?.symbol || activeWorkflow.executionProfile.symbol || '—'}</span>
              <span className={styles.inlineTag}>primary timeframe: {activePrimarySubscriptionTarget?.timeframe || activeWorkflow.executionProfile.timeframe || '—'}</span>
              <span className={styles.inlineTag}>subscriptions: {activeWorkflowSubscriptionTargets.length}</span>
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
          <div className={styles.emptyState}>{sx('当前工作流还没有可编辑的 DAG 节点定义。', 'No editable DAG node definition is available for the current workflow yet.')}</div>
        )}
        <div className={styles.editorMainLayout}>
          {editorRegistryVisible ? (
          <div className={`${styles.resultCard} ${styles.editorRegistryPanel}`}>
            <div className={styles.smallCardHeader}>
              <h4 className={styles.resultTitle}>{sx('节点注册表', 'Node Registry')}</h4>
              <span className={`${styles.badge} ${styles.badgeNeutral}`}>{nodeRegistry.length} {sx('个节点', 'nodes')}</span>
            </div>
            <div className={styles.editorRegistryList}>
              {groupedNodeRegistry.map((group) => (
                <div key={group.category} className={styles.editorRegistryGroup}>
                  <div className={styles.editorRegistryGroupTitle}>{group.label}</div>
                  {group.items.map((definition) => (
                    <div
                      key={definition.nodeType}
                      className={`${styles.templateCard} ${styles.editorRegistryCard}`}
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData(
                          'application/strategy-studio-node',
                          JSON.stringify({ kind: 'registry', nodeType: definition.nodeType })
                        );
                      }}
                    >
                      <div className={styles.smallCardHeader}>
                        <strong>{definition.title}</strong>
                        <span className={`${styles.badge} ${styles.badgeNeutral}`}>{definition.category}</span>
                      </div>
                      <div className={styles.metricLine}>{definition.description}</div>
                      <div className={styles.inlineActions}>
                        <button type="button" className={styles.secondaryButton} onClick={() => handleInsertRegistryNode(definition)}>
                          {sx('插入节点', 'Insert Node')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
          ) : null}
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
                    {runState?.status ?? sx('未执行', 'Not run')}
                  </span>
                </button>
              );
            })}
            <div className={styles.resultCard}>
              <h4 className={styles.resultTitle}>{sx('连线', 'Edges')}</h4>
              {(activeWorkflow?.edges ?? []).length > 0 ? (
                <div className={styles.stack}>
                  {(activeWorkflow?.edges ?? []).map((edge, index) => (
                    <div key={`${edge.fromNodeId}-${edge.toNodeId}-${index}`} className={styles.smallCard}>
                      <div className={styles.metricLine}>{edge.fromNodeId} {edge.fromPath || '$'}</div>
                      <div className={styles.metricLine}>→ {edge.toNodeId}.{edge.toInputKey}</div>
                      <div className={styles.inlineActions}>
                        <button type="button" className={styles.secondaryButton} onClick={() => deleteWorkflowEdge(index)}>
                          {sx('删除连线', 'Delete Edge')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.emptyState}>{sx('当前工作流还没有连线。', 'The current workflow does not have any edges yet.')}</div>
              )}
            </div>
          </div>

          <div
            ref={flowWrapperRef}
            className={styles.workflowCanvas}
            onDragOver={(event) => event.preventDefault()}
            onDrop={handleFlowDrop}
          >
            <div className={styles.editorCanvasActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={handleOpenWorkflowSourceModal}
                disabled={!activeWorkflow || busyAction === 'save-workflow-source'}
              >
                {busyAction === 'save-workflow-source' ? sx('校验并保存中...', 'Validating & Saving...') : sx('编辑', 'Edit')}
              </button>
            </div>
            <button
              type="button"
              className={styles.editorCanvasToggle}
              onClick={() => setEditorRegistryVisible((previous) => !previous)}
              disabled={!activeWorkflow}
            >
              {editorRegistryVisible ? '×' : '+'}
            </button>
            <ReactFlow
              nodes={editorFlowNodes.map((node) => ({
                ...node,
                selected: selectedWorkflowNode?.nodeId === node.id,
                data: {
                  ...node.data,
                  label: (
                    <div className={styles.flowNodeLabel}>
                      <div className={styles.flowNodeHeader}>
                        <strong>{node.data.title}</strong>
                        <button
                          type="button"
                          className={styles.flowNodeDelete}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            deleteWorkflowNode(node.id);
                          }}
                        >
                          删除
                        </button>
                      </div>
                      {node.data.summary.slice(0, 2).map((item) => (
                        <span key={item} className={styles.flowNodeMeta}>{item}</span>
                      ))}
                      <span
                        className={`${styles.badge} ${
                          node.data.statusTone === 'ready'
                            ? styles.badgeReady
                            : node.data.statusTone === 'blocked'
                              ? styles.badgeBlocked
                              : node.data.statusTone === 'partial'
                                ? styles.badgePartial
                                : styles.badgeNeutral
                        }`}
                      >
                        {node.data.statusLabel}
                      </span>
                    </div>
                  )
                }
              }))}
              edges={editorFlowEdges}
              fitView
              onInit={(instance) => {
                flowInstanceRef.current = instance;
              }}
              onNodesChange={handleFlowNodesChange}
              onConnect={handleFlowConnect}
              onNodeClick={(_event: unknown, node: ReactFlowNode<EditorFlowNodeData>) => {
                setSelectedWorkflowNodeId(node.id);
              }}
              onNodeDoubleClick={(_event: unknown, node: ReactFlowNode<EditorFlowNodeData>) => {
                setSelectedWorkflowNodeId(node.id);
                setNodeDetailTab('definition');
                setEditorNodeDetailVisible(true);
              }}
              connectionLineType={ConnectionLineType.SmoothStep}
              defaultEdgeOptions={{ type: 'smoothstep', animated: false, markerEnd: { type: MarkerType.ArrowClosed } }}
              className={styles.reactFlowPane}
            >
              <Background gap={24} size={1} />
              <MiniMap pannable zoomable />
              <Controls />
            </ReactFlow>
            <div className={styles.canvasHint}>{sx('拖拽左侧注册表节点到画布生成工作流，直接从节点拖出连线到目标节点输入，拖动画布中的节点可调整布局。', 'Drag nodes from the registry onto the canvas to build a workflow. Drag edges from a node to a target input, and move nodes on the canvas to adjust layout.')}</div>
          </div>

          {editorNodeDetailVisible && selectedWorkflowNode ? (
            <div className={`${styles.nodeDetail} ${styles.editorNodeDetailPanel}`}>
              <button type="button" className={`${styles.iconButton} ${styles.editorCloseButton}`} onClick={() => setEditorNodeDetailVisible(false)}>
                ×
              </button>
              <div className={styles.sectionHeader}>
                <div>
                  <h3 className={styles.sectionTitle}>{selectedWorkflowNode.title}</h3>
                  <p className={styles.sectionHint}>{selectedWorkflowNode.description ?? selectedWorkflowNode.type}</p>
                </div>
                <div className={styles.inlineActions}>
                  <span className={`${styles.badge} ${styles.badgeNeutral}`}>{selectedWorkflowNode.type}</span>
                  <button type="button" className={styles.iconButton} onClick={() => setEditorNodeDetailVisible(false)}>
                    {sx('收起', 'Collapse')}
                  </button>
                </div>
              </div>
              <div className={styles.subTabBar}>
                <button
                  type="button"
                  className={`${styles.tabButton} ${nodeDetailTab === 'definition' ? styles.tabButtonActive : ''}`}
                  onClick={() => setNodeDetailTab('definition')}
                >
                  {sx('定义', 'Definition')}
                </button>
                <button
                  type="button"
                  className={`${styles.tabButton} ${nodeDetailTab === 'config' ? styles.tabButtonActive : ''}`}
                  onClick={() => setNodeDetailTab('config')}
                >
                  {sx('配置', 'Config')}
                </button>
                <button
                  type="button"
                  className={`${styles.tabButton} ${nodeDetailTab === 'bindings' ? styles.tabButtonActive : ''}`}
                  onClick={() => setNodeDetailTab('bindings')}
                >
                  {sx('绑定', 'Bindings')}
                </button>
                <button
                  type="button"
                  className={`${styles.tabButton} ${nodeDetailTab === 'run' ? styles.tabButtonActive : ''}`}
                  onClick={() => setNodeDetailTab('run')}
                >
                  {sx('调试', 'Debug')}
                </button>
              </div>

              {nodeDetailTab === 'definition' ? (
                <div className={styles.stack}>
                  <div className={styles.keyValueGrid}>
                    <div className={styles.keyValueCard}>
                      <span>nodeId</span>
                      <strong>{selectedWorkflowNode.nodeId}</strong>
                    </div>
                    <div className={styles.keyValueCard}>
                      <span>type</span>
                      <strong>{selectedWorkflowNode.type}</strong>
                    </div>
                    <div className={styles.keyValueCard}>
                      <span>inputKeys</span>
                      <strong>{selectedWorkflowNodeDefinition?.inputKeys.join(', ') ?? '—'}</strong>
                    </div>
                    <div className={styles.keyValueCard}>
                      <span>preferred fromPath</span>
                      <strong>{resolveNodePrimaryFromPath(selectedWorkflowNodeDefinition)}</strong>
                    </div>
                  </div>
                  <div className={styles.resultCard}>
                    <h4 className={styles.resultTitle}>Config Schema</h4>
                    <pre className={styles.preInline}>
                      {formatJson(selectedWorkflowNodeDefinition?.configSchema ?? {})}
                    </pre>
                  </div>
                  <div className={styles.resultCard}>
                    <h4 className={styles.resultTitle}>Output Schema</h4>
                    <pre className={styles.preInline}>
                      {formatJson(selectedWorkflowNodeDefinition?.outputSchema ?? {})}
                    </pre>
                  </div>
                  <div className={styles.resultCard}>
                    <h4 className={styles.resultTitle}>Output Contract</h4>
                    <pre className={styles.preInline}>
                      {formatJson(selectedWorkflowNodeDefinition?.outputContract ?? {})}
                    </pre>
                  </div>
                  <div className={styles.resultCard}>
                    <h4 className={styles.resultTitle}>Input Contracts</h4>
                    <pre className={styles.preInline}>
                      {formatJson(selectedWorkflowNodeDefinition?.inputContracts ?? {})}
                    </pre>
                  </div>
                </div>
              ) : nodeDetailTab === 'config' ? (
                <div className={styles.stack}>
                  <div className={styles.inlineActions}>
                    {isSelectedCodedSignalNode ? (
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        onClick={handleOpenCodedSignalEditor}
                      >
                        编辑代码
                      </button>
                    ) : null}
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
                        value={selectedWorkflowNodeDefinition?.inputKeys.join(', ') ?? '—'}
                        readOnly
                      />
                    </label>
                    {Array.isArray((selectedWorkflowNodeDefinition?.uiSchema as { fields?: unknown })?.fields)
                      ? ((selectedWorkflowNodeDefinition?.uiSchema as { fields?: unknown }).fields as Array<Record<string, unknown>>).map((field) => {
                          const fieldName = typeof field.name === 'string' ? field.name : '';
                          if (!fieldName) {
                            return null;
                          }
                          const currentValue = (() => {
                            try {
                              return parseJsonObject(
                                workflowNodeConfigInputs[selectedWorkflowNode.nodeId] ?? formatJson(selectedWorkflowNode.config ?? {}),
                                `${selectedWorkflowNode.title} 节点配置`
                              )[fieldName];
                            } catch {
                              return selectedWorkflowNode.config?.[fieldName];
                            }
                          })();
                          const component = typeof field.component === 'string' ? field.component : 'text';
                          const options = Array.isArray(field.options) ? field.options : [];
                          if (component === 'boolean') {
                            return (
                              <label key={fieldName} className={styles.field}>
                                <span className={styles.label}>{fieldName}</span>
                                <select
                                  className={styles.select}
                                  value={currentValue === true ? 'true' : 'false'}
                                  onChange={(event) => patchWorkflowNodeConfigField(selectedWorkflowNode.nodeId, fieldName, event.target.value === 'true')}
                                >
                                  <option value="false">false</option>
                                  <option value="true">true</option>
                                </select>
                              </label>
                            );
                          }
                          if (component === 'select') {
                            return (
                              <label key={fieldName} className={styles.field}>
                                <span className={styles.label}>{fieldName}</span>
                                <select
                                  className={styles.select}
                                  value={String(currentValue ?? '')}
                                  onChange={(event) => patchWorkflowNodeConfigField(selectedWorkflowNode.nodeId, fieldName, event.target.value)}
                                >
                                  <option value="">请选择</option>
                                  {options.map((option) => (
                                    <option key={String(option)} value={String(option)}>{String(option)}</option>
                                  ))}
                                </select>
                              </label>
                            );
                          }
                          if (component === 'number') {
                            return (
                              <label key={fieldName} className={styles.field}>
                                <span className={styles.label}>{fieldName}</span>
                                <input
                                  className={styles.input}
                                  type="number"
                                  value={String(currentValue ?? '')}
                                  onChange={(event) => patchWorkflowNodeConfigField(selectedWorkflowNode.nodeId, fieldName, Number(event.target.value))}
                                />
                              </label>
                            );
                          }
                          return (
                            <label key={fieldName} className={styles.field}>
                              <span className={styles.label}>{fieldName}</span>
                              <input
                                className={styles.input}
                                value={String(currentValue ?? '')}
                                onChange={(event) => patchWorkflowNodeConfigField(selectedWorkflowNode.nodeId, fieldName, event.target.value)}
                              />
                            </label>
                          );
                        })
                      : null}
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
              ) : nodeDetailTab === 'bindings' ? (
                <div className={styles.stack}>
                  <div className={styles.resultCard}>
                    <h4 className={styles.resultTitle}>Input Bindings</h4>
                    {selectedWorkflowNodeBindings?.inputs?.length ? (
                      <div className={styles.tableWrapper}>
                        <table className={styles.table}>
                          <thead>
                            <tr>
                              <th>input key</th>
                              <th>source type</th>
                              <th>source value</th>
                              <th>transform</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selectedWorkflowNodeBindings.inputs.map((item) => (
                              <tr key={item.inputKey}>
                                <td>{item.inputKey}</td>
                                <td>{item.sourceType}</td>
                                <td>{item.sourceValue ?? '—'}</td>
                                <td>{item.transform ?? 'none'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className={styles.emptyState}>当前节点没有显式输入绑定。</div>
                    )}
                  </div>
                  <div className={styles.resultCard}>
                    <h4 className={styles.resultTitle}>Config Keys</h4>
                    <div className={styles.inlineMeta}>
                      {(selectedWorkflowNodeBindings?.configKeys ?? []).map((item) => (
                        <span key={item} className={styles.inlineTag}>{item}</span>
                      ))}
                    </div>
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
                  <div className={styles.inlineActions}>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => void handleDebugWorkflowNode()}
                      disabled={!selectedWorkflowNode}
                    >
                      调试运行节点
                    </button>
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
                        <div className={styles.stack}>
                          <div className={styles.keyValueGrid}>
                            {Object.entries(selectedWorkflowNodeRun.inputs).slice(0, 8).map(([key, value]) => (
                              <div key={key} className={styles.keyValueCard}>
                                <span>{key}</span>
                                <strong>{summarizeLargeValue(value)}</strong>
                              </div>
                            ))}
                          </div>
                          <details className={styles.detailsBlock}>
                            <summary>查看原始 JSON</summary>
                            <pre className={styles.preBlock}>{formatJson(selectedWorkflowNodeRun.inputs)}</pre>
                          </details>
                        </div>
                      ) : (
                        <div className={styles.emptyState}>当前节点没有上游输入，或本次运行尚未执行到该节点。</div>
                      )}
                    </div>
                    <div className={styles.resultCard}>
                      <h4 className={styles.resultTitle}>节点输出</h4>
                      {renderWorkflowNodeOutputSummary(debugNodeRun?.output ?? selectedWorkflowNodeRun?.output)}
                      <details className={styles.detailsBlock}>
                        <summary>查看原始 JSON</summary>
                        <pre className={styles.preBlock}>{formatJson(debugNodeRun?.output ?? selectedWorkflowNodeRun?.output ?? {})}</pre>
                      </details>
                    </div>
                    <div className={styles.resultCard}>
                      <h4 className={styles.resultTitle}>调试结果</h4>
                      {debugNodeRun ? (
                        <div className={styles.keyValueGrid}>
                          <div className={styles.keyValueCard}>
                            <span>status</span>
                            <strong>{debugNodeRun.status}</strong>
                          </div>
                          <div className={styles.keyValueCard}>
                            <span>durationMs</span>
                            <strong>{formatNumber(debugNodeRun.durationMs)}</strong>
                          </div>
                          <div className={styles.keyValueCard}>
                            <span>metrics</span>
                            <strong>{summarizeLargeValue(debugNodeRun.metrics ?? {})}</strong>
                          </div>
                        </div>
                      ) : (
                        <div className={styles.emptyState}>还没有执行节点调试。</div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : null}
          </div>
        </div>
      </section>
    </div>
  );

  const renderPublishTab = () => (
    <div className={styles.tabContent}>
      {!activeWorkflow ? (
        <section className={styles.card}>
          <div className={styles.emptyState}>
            {sx('请先从左侧选择一个 workflow，再查看绑定、发布和运行时配置。', 'Select a workflow from the left list before viewing binding, publishing, and runtime configuration.')}
          </div>
        </section>
      ) : (
      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>{sx('将 Workflow 接入策略执行链路', 'Connect Workflow To Strategy Execution')}</h2>
            <p className={styles.sectionHint}>{sx('这里负责把 workflow 接到真实执行链路，操作顺序固定为：确认可发布条件 → 绑定策略记录 → 发布运行时 Spec → 启动或停止已绑定策略。', 'This tab connects the workflow to the live execution chain in a fixed order: validate prerequisites -> bind a strategy record -> publish runtime config -> start or stop the bound strategy.')}</p>
          </div>
        </div>

        <div className={styles.publishFlow}>
          <div className={styles.publishStep}>
            <div className={styles.publishStepHeader}>
              <div className={styles.publishStepTitleRow}>
                <span className={styles.publishStepIndex}>1</span>
                <div>
                  <h3 className={styles.subTitle}>{sx('确认发布前置条件', 'Verify Publish Prerequisites')}</h3>
                  <p className={styles.sectionHint}>{sx('只有可发布 workflow 才能绑定到策略服务；symbol 也是绑定与运行时配置的必填项。工作流定义状态请回到 Workflows 标签页查看和修改。', 'Only publishable workflows can be bound to strategy_service, and symbol is required for both binding and runtime configuration. View and edit workflow definition status in the Workflows tab.')}</p>
                </div>
              </div>
            </div>
            <div className={styles.cardsGrid}>
              <div className={styles.keyValueCard}>
                <span>{sx('可发布', 'Publishable')}</span>
                <strong>{localizedBoolean(isWorkflowPublishable, isEnglish)}</strong>
              </div>
              <div className={styles.keyValueCard}>
                <span>{sx('信号契约', 'Signal Contract')}</span>
                <strong>{activeWorkflow?.outputContract?.type ?? 'generic_object'}</strong>
              </div>
              <div className={styles.keyValueCard}>
                <span>{sx('工作流标的', 'Workflow Symbol')}</span>
                <strong>{activeWorkflowBindingSymbol || '未配置'}</strong>
              </div>
              <div className={styles.keyValueCard}>
                <span>{sx('策略关联状态', 'Strategy Binding Status')}</span>
                <strong>{workspaceStatusLabel(workspace, isEnglish)}</strong>
              </div>
              <div className={styles.keyValueCard}>
                <span>{sx('当前绑定策略', 'Currently Bound Strategy')}</span>
                <strong>{currentBoundStrategyLabel}</strong>
              </div>
            </div>
            {!isWorkflowPublishable ? (
              <div className={styles.emptyState}>当前 workflow 的 `publishable` 不是 `true`，因此不能进入绑定、Spec 发布或策略启动流程。</div>
            ) : null}
            {!hasWorkflowBindingSymbol ? (
              <div className={styles.emptyState}>当前 workflow 还没有配置 symbol。请先在 execution profile 或主 bars 订阅里指定 symbol，再继续绑定策略。</div>
            ) : null}
          </div>

          <div className={styles.publishStep}>
            <div className={styles.publishStepHeader}>
              <div className={styles.publishStepTitleRow}>
                <span className={styles.publishStepIndex}>2</span>
                <div>
                  <h3 className={styles.subTitle}>{sx('绑定执行策略', 'Bind Execution Strategy')}</h3>
                  <p className={styles.sectionHint}>{sx('这一步只负责把当前 workflow 关联到一个 strategy_service 里的策略记录。创建新策略并绑定，与绑定现有策略是两种互斥方式。', 'This step only links the current workflow to one strategy record in strategy_service. Creating a new strategy and binding it is mutually exclusive with binding an existing one.')}</p>
                </div>
              </div>
            </div>

            <div className={styles.formGrid}>
              <label className={styles.field}>
                <span className={styles.label}>{sx('当前已绑定策略', 'Bound Strategy')}</span>
                <input className={styles.input} value={currentBoundStrategyLabel === '未绑定' ? '' : currentBoundStrategyLabel} placeholder="尚未绑定" readOnly />
              </label>
              <label className={styles.field}>
                <span className={styles.label}>{sx('选择现有策略', 'Select Existing Strategy')}</span>
                <select
                  className={styles.select}
                  value={bindingStrategyId}
                  onChange={(event) => setBindingStrategyId(event.target.value)}
                  disabled={!canBindStrategy || busyAction === 'binding'}
                >
                  <option value="">{hasBoundStrategy ? '当前 workflow 已绑定策略' : '请选择'}</option>
                  {strategyBindingOptions.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({item.status})
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {!hasBoundStrategy ? (
              <div className={styles.publishActionGroup}>
                <div className={styles.publishActionRow}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => void handleBuildDraft()}
                    disabled={busyAction === 'draft' || saving || !canBindStrategy}
                  >
                    {sx('预览策略草稿', 'Preview Strategy Draft')}
                  </button>
                  <button
                    type="button"
                    className={styles.primaryButton}
                    onClick={() => void handleCreateBoundStrategy()}
                    disabled={busyAction === 'binding' || !canBindStrategy}
                  >
                    {sx('创建新策略并绑定', 'Create And Bind New Strategy')}
                  </button>
                </div>
                <div className={styles.publishActionRow}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => void handleBindExistingStrategy()}
                    disabled={busyAction === 'binding' || !canBindStrategy || !bindingStrategyId}
                  >
                    {sx('绑定所选现有策略', 'Bind Selected Existing Strategy')}
                  </button>
                </div>
              </div>
            ) : (
              <div className={styles.stack}>
                <div className={styles.emptyState}>
                  当前 workflow 已绑定到策略 `{currentBoundStrategyLabel}`。如需改绑，请先点击“解绑当前策略”，解绑后再重新绑定目标策略。
                </div>
                <div className={styles.publishActionRow}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => void handleUnbindStrategy()}
                    disabled={busyAction === 'binding'}
                  >
                    {sx('解绑当前策略', 'Unbind Current Strategy')}
                  </button>
                </div>
              </div>
            )}

            {draft ? (
              <div className={styles.resultCard}>
                <h4 className={styles.resultTitle}>{sx('策略草稿预览', 'Strategy Draft Preview')}</h4>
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
          </div>

          <div className={styles.publishStep}>
            <div className={styles.publishStepHeader}>
              <div className={styles.publishStepTitleRow}>
                <span className={styles.publishStepIndex}>3</span>
                <div>
                  <h3 className={styles.subTitle}>{sx('发布当前工作流运行时配置', 'Publish Current Workflow Runtime Config')}</h3>
                  <p className={styles.sectionHint}>{sx('这一步会把当前 workflow 转成运行时配置并发布到运行时通道。绑定策略只是在 Studio 和策略实例之间建立关系；真正让策略实例加载最新 workflow 配置，仍然要靠这一步。', 'This step converts the current workflow into runtime configuration and publishes it to the runtime channel. Binding only creates the relationship between Studio and the strategy instance; this step is what makes the instance load the latest workflow config.')}</p>
                </div>
              </div>
            </div>
            <div className={styles.cardsGrid}>
              <div className={styles.keyValueCard}>
                <span>{sx('最近发布版本', 'Latest Published Version')}</span>
                <strong>{latestDeploymentVersion ?? '—'}</strong>
              </div>
              <div className={styles.keyValueCard}>
                <span>{sx('运行时配置通道', 'Runtime Config Channel')}</span>
                <strong>{runtimeSummary?.latestDeployment?.specDeployTopic ?? specDeployments[0]?.specDeployTopic ?? '—'}</strong>
              </div>
              <div className={styles.keyValueCard}>
                <span>{sx('当前配置状态', 'Current Config State')}</span>
                <strong>{isCurrentSpecAlreadyPublished ? '已是最新发布版本' : '有待发布变更'}</strong>
              </div>
            </div>
            {specDeployFeedback ? <div className={`${styles.message} ${styles.messageSuccess}`}>{specDeployFeedback}</div> : null}
            <div className={styles.stack}>
              <label className={`${styles.field} ${styles.fieldSpanFull}`}>
                <span className={styles.label}>{sx('运行时配置变更说明', 'Runtime Config Change Note')}</span>
                <textarea
                  className={styles.textarea}
                  rows={3}
                  value={specChangeNote}
                  placeholder={isCurrentSpecAlreadyPublished ? '当前没有待发布变更。修改 workflow 配置后，这里会重新开放编辑。' : '说明这次运行时配置发布修改了什么'}
                  onChange={(event) => setSpecChangeNote(event.target.value)}
                  disabled={busyAction === 'deploy-spec' || isCurrentSpecAlreadyPublished}
                />
              </label>
              <div className={styles.publishActionRow}>
                <button type="button" className={styles.primaryButton} onClick={() => void handleDeploySpec()} disabled={busyAction === 'deploy-spec' || !activeWorkflow || isCurrentSpecAlreadyPublished}>
                  {busyAction === 'deploy-spec' ? sx('发布中...', 'Publishing...') : sx('发布当前工作流运行时配置', 'Publish Current Workflow Runtime Config')}
                </button>
              </div>
            </div>
          </div>

          <div className={styles.publishStep}>
            <div className={styles.publishStepHeader}>
              <div className={styles.publishStepTitleRow}>
                <span className={styles.publishStepIndex}>4</span>
                <div>
                  <h3 className={styles.subTitle}>{sx('启动或停止已绑定策略', 'Start Or Stop Bound Strategy')}</h3>
                  <p className={styles.sectionHint}>{sx('这里操作的是 `strategy_service` 中的策略实例运行状态，不是 workflow 的绑定状态。只有先绑定策略并发布过 Workflow Spec，才允许启动。', 'This controls the runtime state of the strategy instance in strategy_service, not the workflow binding state. The first start is allowed only after binding a strategy and publishing workflow runtime config.')}</p>
                </div>
              </div>
            </div>
            <div className={styles.cardsGrid}>
              <div className={styles.keyValueCard}>
                <span>{sx('策略实例', 'Strategy Instance')}</span>
                <strong>{currentBoundStrategyLabel}</strong>
              </div>
              <div className={styles.keyValueCard}>
                <span>{sx('运行状态', 'Runtime Status')}</span>
                <strong>{workspace.binding.online ? '运行中' : '未启动'}</strong>
              </div>
              <div className={styles.keyValueCard}>
                <span>{sx('启动前要求', 'Start Requirements')}</span>
                <strong>{hasBoundStrategy ? (hasDeployedSpec ? '已满足' : '需先发布 Workflow Spec') : '需先绑定策略'}</strong>
              </div>
            </div>
            <div className={styles.publishActionRow}>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={() => void handleToggleOnline()}
                disabled={busyAction === 'deploy' || (!workspace.binding.online && !canStartBoundStrategy) || (workspace.binding.online && !canStopBoundStrategy)}
              >
                {workspace.binding.online ? sx('停止已绑定策略', 'Stop Bound Strategy') : sx('启动已绑定策略', 'Start Bound Strategy')}
              </button>
            </div>
            {!hasBoundStrategy ? <div className={styles.emptyState}>当前还没有绑定策略，无法启动或停止策略实例。</div> : null}
            {hasBoundStrategy && !hasDeployedSpec && !workspace.binding.online ? (
              <div className={styles.emptyState}>当前还没有发布过 Workflow Spec。请先完成步骤 3，再启动已绑定策略。</div>
            ) : null}
          </div>

          <div className={styles.publishStep}>
            <div className={styles.publishStepHeader}>
              <div className={styles.publishStepTitleRow}>
                <span className={styles.publishStepIndex}>5</span>
                <div>
                <h3 className={styles.subTitle}>查看发布记录与最近策略执行摘要</h3>
                  <p className={styles.sectionHint}>“运行时配置发布记录”只对应步骤 3 的运行时配置发布；右侧摘要展示的是绑定策略接收到的 workflow 推送日志与后续订单执行结果。</p>
                </div>
              </div>
            </div>
            <div className={styles.splitGrid}>
              <div className={styles.subPanel}>
                <h3 className={styles.subTitle}>运行时配置发布记录</h3>
            {specDeployments.length > 0 ? (
              <div className={styles.workspaceList}>
                {specDeployments.map((item) => (
                  <div key={item.deploymentId} className={styles.logCard}>
                    <div className={styles.smallCardHeader}>
                      <strong>v{item.deployVersion}</strong>
                      <span className={`${styles.badge} ${item.published ? styles.badgeReady : styles.badgeNeutral}`}>
                        {deploymentRecordStatusLabel(item.published, isEnglish)}
                      </span>
                    </div>
                    <div className={styles.metricLine}>发布时间: {formatTimestamp(item.deployedAt)}</div>
                    <div className={styles.metricLine}>工作流: {item.workflowName}</div>
                    <div className={styles.metricLine}>配置通道: {item.specDeployTopic}</div>
                    {item.changeNote ? <div className={styles.metricLine}>变更说明: {item.changeNote}</div> : null}
                  </div>
                ))}
              </div>
            ) : (
              <div className={styles.emptyState}>当前还没有运行时 Spec 发布记录。</div>
            )}
          </div>
          <div className={styles.subPanel}>
            <h3 className={styles.subTitle}>最近策略执行摘要</h3>
            {!hasBoundStrategy ? (
              <div className={styles.emptyState}>当前还没有绑定策略，暂无可关联的推送与执行记录。</div>
            ) : loadingBoundStrategyExecution ? (
              <div className={styles.emptyState}>正在加载绑定策略的推送日志与执行结果...</div>
            ) : boundStrategyExecutionError ? (
              <div className={styles.emptyState}>加载失败：{boundStrategyExecutionError}</div>
            ) : boundStrategyRuntime || boundStrategyRecentOrders.length > 0 ? (
              <div className={styles.stack}>
                <div className={styles.inlineMeta}>
                  <span className={styles.inlineTag}>绑定策略：{currentBoundStrategyLabel}</span>
                  <span className={styles.inlineTag}>运行状态：{boundStrategyRuntime?.status.active ? '运行中' : boundStrategyRuntime?.status.enabled ? '待调度' : '未启用'}</span>
                  <span className={styles.inlineTag}>最近发布版本：{runtimeSummary?.latestDeployment?.deployVersion ?? specDeployments[0]?.deployVersion ?? '—'}</span>
                  <span className={styles.inlineTag}>最近刷新：{formatTimestamp(boundStrategyRuntime?.snapshot?.refreshedAt ?? null)}</span>
                </div>
                <div className={styles.keyValueGrid}>
                  <div className={styles.keyValueCard}>
                    <span>最近触发</span>
                    <strong>{formatTimestamp(boundStrategyRuntime?.lastTriggeredAt ?? null)}</strong>
                  </div>
                  <div className={styles.keyValueCard}>
                    <span>推送日志</span>
                    <strong>{boundStrategyExecutionMessages.length}</strong>
                  </div>
                  <div className={styles.keyValueCard}>
                    <span>信号条数</span>
                    <strong>{boundStrategySignalCount}</strong>
                  </div>
                  <div className={styles.keyValueCard}>
                    <span>最近订单数</span>
                    <strong>{boundStrategyRecentOrders.length}</strong>
                  </div>
                  <div className={styles.keyValueCard}>
                    <span>买入信号</span>
                    <strong>{formatNumber(boundStrategyRuntime?.snapshot?.summary?.buy_signals ?? null, 0)}</strong>
                  </div>
                  <div className={styles.keyValueCard}>
                    <span>卖出信号</span>
                    <strong>{formatNumber(boundStrategyRuntime?.snapshot?.summary?.sell_signals ?? null, 0)}</strong>
                  </div>
                </div>
                <div className={styles.stack}>
                  <h4 className={styles.subTitle}>Workflow 推送消息日志</h4>
                  {boundStrategyExecutionMessages.length > 0 ? (
                    <div className={styles.workspaceList}>
                      {boundStrategyExecutionMessages.map((item) => (
                        <div key={item.id} className={styles.logCard}>
                          <div className={styles.smallCardHeader}>
                            <strong>{item.message}</strong>
                            <span className={`${styles.badge} ${item.level === 'ERROR' ? styles.badgeBlocked : item.level === 'WARN' ? styles.badgeNeutral : styles.badgeReady}`}>
                              {item.signalSide ?? item.level}
                            </span>
                          </div>
                          <div className={styles.metricLine}>时间: {formatTimestamp(item.timestamp)}</div>
                          <div className={styles.metricLine}>Workflow: {item.workflowId ?? activeWorkflow?.workflowId ?? '—'}</div>
                          {item.details.length > 0 ? (
                            <details className={styles.detailsBlock}>
                              <summary>查看日志详情</summary>
                              <div className={styles.stack}>
                                {item.details.map((detail) => (
                                  <div key={`${item.id}-${detail.key}`} className={styles.metricLine}>
                                    {detail.key}: {detail.value}
                                  </div>
                                ))}
                              </div>
                            </details>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className={styles.emptyState}>暂未捕获到与当前 workflow 关联的推送日志。</div>
                  )}
                </div>
                <div className={styles.stack}>
                  <h4 className={styles.subTitle}>最近交易订单记录</h4>
                  <div className={styles.tableWrapper}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>ID</th>
                          <th>Symbol</th>
                          <th>Side</th>
                          <th>Qty</th>
                          <th>Price</th>
                          <th>Status</th>
                          <th>Executed At</th>
                          <th>PnL</th>
                          <th>Notes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {boundStrategyRecentOrders.length > 0 ? (
                          boundStrategyRecentOrders.map((item) => (
                            <tr key={item.id}>
                              <td>{item.id}</td>
                              <td>{item.symbol ?? '—'}</td>
                              <td>{item.side}</td>
                              <td>{item.quantity === null ? '—' : formatNumber(item.quantity, 4)}</td>
                              <td>{item.price === null ? '—' : formatNumber(item.price, 4)}</td>
                              <td>{item.status ?? '—'}</td>
                              <td>{formatTimestamp(item.executedAt)}</td>
                              <td>{formatCurrency(item.pnl)}</td>
                              <td>{item.notes ?? item.signalSource ?? '—'}</td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={9} className={styles.emptyCell}>
                              暂无订单执行记录。
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            ) : (
              <div className={styles.emptyState}>绑定策略已存在，但当前还没有可展示的推送或执行记录。</div>
            )}
          </div>
        </div>
          </div>
        </div>
      </section>
      )}
    </div>
  );

  const renderRunsTab = () => (
    <div className={styles.tabContent}>
      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>{sx('运行检查', 'Run Inspector')}</h2>
            <p className={styles.sectionHint}>{sx('definition 默认不携带状态。这里单独查看某次 run 的节点状态、输出摘要和历史记录。', 'Definitions do not carry runtime state by default. Inspect node states, output summaries, and history for a selected run here.')}</p>
          </div>
          <div className={styles.inlineActions}>
            <button type="button" className={styles.secondaryButton} onClick={() => setSelectedWorkflowRunId('')} disabled={!selectedWorkflowRunId}>
              {sx('清空当前运行选择', 'Clear run selection')}
            </button>
            {selectedWorkflowRun?.output && toRecord(selectedWorkflowRun.output)?.latestSignal ? (
              <button type="button" className={styles.primaryButton} onClick={() => void handlePublishSelectedSignal()} disabled={busyAction === 'publish'}>
                {sx('发布当前信号', 'Publish current signal')}
              </button>
            ) : null}
          </div>
        </div>
        <div className={styles.inspectorLayout}>
          <div className={styles.inspectorColumn}>
            <h3 className={styles.subTitle}>{sx('运行记录', 'Runs')}</h3>
            <div className={styles.workspaceList}>
              {Object.values(workspace.workflowRuns ?? {})
                .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
                .map((run) => (
                  <button
                    key={run.runId}
                    type="button"
                    className={`${styles.nodeRailItem} ${run.runId === selectedWorkflowRunId ? styles.nodeRailItemActive : ''}`}
                    onClick={() => setSelectedWorkflowRunId(run.runId)}
                  >
                    <div className={styles.smallCardHeader}>
                      <strong>{run.runId}</strong>
                      <span className={`${styles.badge} ${run.status === 'completed' ? styles.badgeReady : run.status === 'failed' ? styles.badgeBlocked : styles.badgeNeutral}`}>
                        {run.status}
                      </span>
                    </div>
                    <div className={styles.metricLine}>开始: {formatTimestamp(run.startedAt)}</div>
                    <div className={styles.metricLine}>结束: {formatTimestamp(run.finishedAt)}</div>
                    <div className={styles.metricLine}>workflow: {run.workflowId}</div>
                  </button>
                ))}
            </div>
          </div>

          <div className={styles.inspectorColumn}>
            <h3 className={styles.subTitle}>{sx('节点运行', 'Node Runs')}</h3>
            {selectedWorkflowRun ? (
              <div className={styles.workspaceList}>
                {selectedRunNodes.map((nodeRun) => (
                  <button
                    key={nodeRun.nodeId}
                    type="button"
                    className={`${styles.nodeRailItem} ${nodeRun.nodeId === selectedRunNodeId ? styles.nodeRailItemActive : ''}`}
                    onClick={() => setSelectedRunNodeId(nodeRun.nodeId)}
                  >
                    <div className={styles.smallCardHeader}>
                      <strong>{nodeRun.nodeId}</strong>
                      <span className={`${styles.badge} ${nodeRun.status === 'completed' ? styles.badgeReady : nodeRun.status === 'failed' ? styles.badgeBlocked : styles.badgeNeutral}`}>
                        {nodeRun.status}
                      </span>
                    </div>
                    <div className={styles.metricLine}>{nodeRun.nodeType}</div>
                    <div className={styles.metricLine}>开始: {formatTimestamp(nodeRun.startedAt)}</div>
                    <div className={styles.metricLine}>耗时: {formatNumber(nodeRun.durationMs)}</div>
                  </button>
                ))}
              </div>
            ) : (
              <div className={styles.emptyState}>{sx('先选择一个运行记录。', 'Select a run first.')}</div>
            )}
          </div>

          <div className={styles.inspectorColumn}>
            <h3 className={styles.subTitle}>{sx('节点检查器', 'Node Inspector')}</h3>
            {selectedWorkflowRun ? (
              <div className={styles.stack}>
                <div className={styles.resultCard}>
                  <div className={styles.smallCardHeader}>
                    <strong>{sx('运行摘要', 'Run Summary')}</strong>
                    <span className={`${styles.badge} ${selectedWorkflowRun.status === 'completed' ? styles.badgeReady : selectedWorkflowRun.status === 'failed' ? styles.badgeBlocked : styles.badgeNeutral}`}>
                      {selectedWorkflowRun.status}
                    </span>
                  </div>
                  {renderWorkflowNodeOutputSummary(selectedWorkflowRun.output)}
                </div>
                {selectedRunNodeDetail ? (
                  <>
                    <div className={styles.resultCard}>
                      <h4 className={styles.resultTitle}>{sx('输入预览', 'Input Preview')}</h4>
                      <div className={styles.keyValueGrid}>
                        {Object.entries(selectedRunNodeDetail.inputs ?? {}).slice(0, 8).map(([key, value]) => (
                          <div key={key} className={styles.keyValueCard}>
                            <span>{key}</span>
                            <strong>{summarizeLargeValue(value)}</strong>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className={styles.resultCard}>
                      <h4 className={styles.resultTitle}>{sx('输出预览', 'Output Preview')}</h4>
                      {renderWorkflowNodeOutputSummary(selectedRunNodeDetail.output ?? artifactPreview?.preview ?? null)}
                      {isSignalArtifactPreview ? (
                        <div className={styles.stack}>
                          <div className={styles.metricLine}>{sx('完整交易信号列表', 'Full trade signal list')}</div>
                          {renderArtifactPageTable()}
                        </div>
                      ) : null}
                    </div>
                    <div className={styles.resultCard}>
                      <h4 className={styles.resultTitle}>{sx('指标与解释信息', 'Metrics & Explainability')}</h4>
                      {selectedRunNodeDetail.metrics && Object.keys(selectedRunNodeDetail.metrics).length > 0 ? (
                        <div className={styles.keyValueGrid}>
                          {Object.entries(selectedRunNodeDetail.metrics).map(([key, value]) => (
                            <div key={key} className={styles.keyValueCard}>
                              <span>{key}</span>
                              <strong>{typeof value === 'object' ? summarizeLargeValue(value) : String(value)}</strong>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className={styles.emptyState}>{sx('当前节点运行还没有指标。', 'No metrics are available for this node run yet.')}</div>
                      )}
                    </div>
                    <div className={styles.resultCard}>
                      <div className={styles.smallCardHeader}>
                        <h4 className={styles.resultTitle}>{sx('产物', 'Artifacts')}</h4>
                        <span className={`${styles.badge} ${styles.badgeNeutral}`}>{selectedArtifactId || '—'}</span>
                      </div>
                      {artifactPreview ? (
                        <div className={styles.stack}>
                          <pre className={styles.preInline}>{formatJson(artifactPreview)}</pre>
                          {artifactChart && artifactChart.chartType === 'candles_with_markers' ? (
                            <CandlestickChart
                              bars={Array.isArray(artifactChart.bars) ? (artifactChart.bars as MarketBar[]) : []}
                              tradeMarkers={Array.isArray(artifactChart.markers) ? (artifactChart.markers as TradeMarker[]) : []}
                              height={320}
                            />
                          ) : null}
                          {artifactPage && !isSignalArtifactPreview ? renderArtifactPageTable() : null}
                        </div>
                      ) : (
                        <div className={styles.emptyState}>{sx('当前节点运行还没有可查看的产物。', 'No artifacts are available for this node run yet.')}</div>
                      )}
                    </div>
                    {shouldShowRunNodeRawJson(selectedRunNodeDetail) ? (
                      <div className={styles.resultCard}>
                        <h4 className={styles.resultTitle}>{sx('原始 JSON', 'Raw JSON')}</h4>
                        <pre className={styles.preBlock}>{formatJson(selectedRunNodeDetail.output ?? {})}</pre>
                      </div>
                    ) : null}
                    <div className={styles.resultCard}>
                      <h4 className={styles.resultTitle}>{sx('运行时间线', 'Run Timeline')}</h4>
                      {selectedRunTimeline.length > 0 ? (
                        <div className={styles.stack}>
                          {selectedRunTimeline.map((item, index) => (
                            <div key={`${item.kind}-${item.timestamp ?? index}`} className={styles.smallCard}>
                              <div className={styles.smallCardHeader}>
                                <strong>{item.kind}</strong>
                                <span className={`${styles.badge} ${item.status === 'failed' ? styles.badgeBlocked : item.status === 'completed' ? styles.badgeReady : styles.badgeNeutral}`}>
                                  {item.status ?? 'event'}
                                </span>
                              </div>
                              <div className={styles.metricLine}>时间: {formatTimestamp(item.timestamp ?? null)}</div>
                              <div className={styles.metricLine}>节点: {item.nodeId ?? 'run'}</div>
                              {item.metrics ? <div className={styles.metricLine}>metrics: {summarizeLargeValue(item.metrics)}</div> : null}
                              {item.error ? <div className={styles.metricLine}>error: {item.error}</div> : null}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className={styles.emptyState}>{sx('当前运行还没有时间线事件。', 'No timeline events are available for this run yet.')}</div>
                      )}
                    </div>
                    <div className={styles.resultCard}>
                      <h4 className={styles.resultTitle}>{sx('审计追踪', 'Audit Trace')}</h4>
                      {selectedRunAuditEvents.length > 0 ? (
                        <div className={styles.stack}>
                          {selectedRunAuditEvents.slice(0, 12).map((item) => (
                            <div key={item.eventId} className={styles.smallCard}>
                              <div className={styles.smallCardHeader}>
                                <strong>{item.eventName}</strong>
                                <span className={`${styles.badge} ${item.level === 'error' ? styles.badgeBlocked : styles.badgeNeutral}`}>{item.level}</span>
                              </div>
                              <div className={styles.metricLine}>时间: {formatTimestamp(item.eventTime)}</div>
                              <div className={styles.metricLine}>eventId: {item.eventId}</div>
                              <pre className={styles.preInline}>{formatJson(item.params ?? {})}</pre>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className={styles.emptyState}>{sx('当前运行或节点暂无审计追踪。', 'No audit trace is available for the current run or node.')}</div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className={styles.emptyState}>{sx('选择一个节点运行以查看详情。', 'Select a node run to inspect details.')}</div>
                )}
              </div>
            ) : (
              <div className={styles.emptyState}>{sx('当前还没有选中运行记录。', 'No run is selected yet.')}</div>
            )}
          </div>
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

  const renderPresetsTab = () => (
    <div className={styles.tabContent}>
      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>{sx('Preset 详情', 'Preset Detail')}</h2>
          </div>
        </div>
        {!selectedPresetDetail ? (
          <div className={styles.emptyState}>{sx('选择一个 preset 查看详情。', 'Select a preset to inspect details.')}</div>
        ) : (
          <div className={styles.stack}>
            <div className={styles.smallCard}>
              <div className={styles.smallCardHeader}>
                <strong>{sx('基础信息', 'Basic Information')}</strong>
                <div className={styles.inlineActions}>
                  <button type="button" className={styles.secondaryButton} onClick={handleOpenPresetMetadataModal}>
                    {sx('Edit', 'Edit')}
                  </button>
                  <button type="button" className={styles.secondaryButton} onClick={handleOpenModifyPresetAgentModal}>
                    {sx('Modify in Agent', 'Modify in Agent')}
                  </button>
                  <button type="button" className={styles.secondaryButton} onClick={handleOpenPresetYamlModal}>
                    {sx('Edit YAML', 'Edit YAML')}
                  </button>
                  <button
                    type="button"
                    className={styles.iconButton}
                    onClick={() => void handleDeletePreset()}
                    disabled={busyAction === 'delete-preset'}
                  >
                    {busyAction === 'delete-preset' ? sx('删除中...', 'Deleting...') : sx('Delete', 'Delete')}
                  </button>
                </div>
              </div>
              <div className={styles.presetInfoGrid}>
                <div className={styles.presetInfoItem}>
                  <span className={styles.label}>{sx('名称', 'Name')}</span>
                  <strong>{selectedPresetDetail.preset.name}</strong>
                </div>
                <div className={styles.presetInfoItem}>
                  <span className={styles.label}>{sx('Preset ID', 'Preset ID')}</span>
                  <strong>{selectedPresetDetail.preset.presetId}</strong>
                </div>
                <div className={styles.presetInfoItem}>
                  <span className={styles.label}>{sx('版本', 'Version')}</span>
                  <strong>{selectedPresetDetail.preset.version}</strong>
                </div>
                <div className={styles.presetInfoItem}>
                  <span className={styles.label}>{sx('分类', 'Category')}</span>
                  <strong>{selectedPresetDetail.preset.category ?? 'general'}</strong>
                </div>
                <div className={styles.presetInfoItem}>
                  <span className={styles.label}>{sx('状态', 'Status')}</span>
                  <strong>{String(selectedPresetDetail.preset.lifecycle?.['status'] ?? selectedPresetSummary?.status ?? 'draft')}</strong>
                </div>
                <div className={styles.presetInfoItem}>
                  <span className={styles.label}>{sx('来源', 'Source')}</span>
                  <strong>{selectedPresetDetail.preset.source ?? selectedPresetSummary?.source ?? 'system'}</strong>
                </div>
                <div className={styles.presetInfoItem}>
                  <span className={styles.label}>{sx('安装次数', 'Installs')}</span>
                  <strong>{selectedPresetDetail.preset.installCount}</strong>
                </div>
                <div className={styles.presetInfoItem}>
                  <span className={styles.label}>{sx('最近更新时间', 'Updated')}</span>
                  <strong>{formatTimestamp(selectedPresetDetail.preset.updatedAt ?? selectedPresetDetail.updatedAt ?? null)}</strong>
                </div>
                <div className={`${styles.presetInfoItem} ${styles.presetInfoItemFull}`}>
                  <span className={styles.label}>{sx('描述', 'Description')}</span>
                  <div className={styles.presetInfoText}>
                    {selectedPresetDetail.preset.description?.trim() || sx('未提供 preset 描述。', 'No preset description provided.')}
                  </div>
                </div>
                <div className={`${styles.presetInfoItem} ${styles.presetInfoItemFull}`}>
                  <span className={styles.label}>{sx('标签', 'Tags')}</span>
                  <div className={styles.inlineMeta}>
                    {(selectedPresetDetail.preset.tags ?? []).length > 0
                      ? selectedPresetDetail.preset.tags.map((tag) => (
                          <span key={tag} className={styles.inlineTag}>
                            {tag}
                          </span>
                        ))
                      : <span className={styles.metricLine}>{sx('暂无标签', 'No tags')}</span>}
                  </div>
                </div>
              </div>
            </div>
            <div className={styles.smallCard}>
              <div className={styles.smallCardHeader}>
                <strong>{sx('参数 Schema', 'Parameter Schema')}</strong>
              </div>
              <pre className={styles.preInline}>{formatJson(selectedPresetDetail.preset.parameters ?? {})}</pre>
            </div>
          </div>
        )}
      </section>
    </div>
  );

  const handleOpenCreatePresetAgentModal = useCallback(() => {
    setPresetAgentMode('create');
    setPresetAgentModalSessionKey((current) => current + 1);
    setPresetAgentModalOpen(true);
  }, []);

  const handleOpenModifyPresetAgentModal = useCallback(() => {
    if (!selectedPresetDetail) {
      return;
    }
    setPresetAgentMode('modify');
    setPresetAgentModalSessionKey((current) => current + 1);
    setPresetAgentModalOpen(true);
  }, [selectedPresetDetail]);

  const handleOpenPresetMetadataModal = useCallback(() => {
    if (!selectedPresetDetail) {
      return;
    }
    setPresetMetadataNameInput(selectedPresetDetail.preset.name ?? '');
    setPresetMetadataDescriptionInput(selectedPresetDetail.preset.description ?? '');
    setPresetMetadataError(null);
    setPresetMetadataModalOpen(true);
  }, [selectedPresetDetail]);

  const handleSavePresetMetadata = useCallback(async () => {
    if (!token || !selectedPresetDetail) {
      setPresetMetadataError('当前没有可编辑的 preset。');
      return;
    }
    const name = presetMetadataNameInput.trim();
    if (!name) {
      setPresetMetadataError('名称不能为空。');
      return;
    }
    setBusyAction('save-preset-metadata');
    setPresetMetadataError(null);
    setError(null);
    setStatus(null);
    try {
      const nextPreset = {
        ...selectedPresetDetail.preset,
        name,
        description: presetMetadataDescriptionInput.trim() || null
      };
      await updateStrategyStudioPreset(token, selectedPresetDetail.preset.presetId, {
        contentType: 'json',
        content: nextPreset,
        conflictPolicy: 'overwrite'
      });
      await refreshPage(selectedWorkflowCatalogId);
      await refreshPresetDetail(selectedPresetDetail.preset.presetId);
      setPresetMetadataModalOpen(false);
      setStatus('Preset 基础信息已更新。');
    } catch (saveError) {
      setPresetMetadataError(saveError instanceof Error ? saveError.message : '保存 preset 基础信息失败');
    } finally {
      setBusyAction(null);
    }
  }, [
    presetMetadataDescriptionInput,
    presetMetadataNameInput,
    refreshPage,
    refreshPresetDetail,
    selectedWorkflowCatalogId,
    selectedPresetDetail,
    token
  ]);

  const handleOpenPresetYamlModal = useCallback(() => {
    if (!selectedPresetDetail) {
      return;
    }
    setPresetYamlFormat('yaml');
    setPresetYamlInput(selectedPresetDetail.presetYaml?.trim() ? selectedPresetDetail.presetYaml : formatYaml({ preset: selectedPresetDetail.preset }));
    setPresetYamlError(null);
    setPresetYamlValidationIssues([]);
    setPresetYamlModalOpen(true);
  }, [selectedPresetDetail]);

  const handlePresetYamlFormatChange = useCallback((nextFormat: 'yaml' | 'json') => {
    if (nextFormat === presetYamlFormat) {
      return;
    }
    try {
      const parsed = parsePresetSourceObject(presetYamlInput, presetYamlFormat);
      setPresetYamlInput(nextFormat === 'yaml' ? formatYaml(parsed) : formatJson(parsed));
      setPresetYamlFormat(nextFormat);
      setPresetYamlError(null);
    } catch (formatError) {
      setPresetYamlError(formatError instanceof Error ? formatError.message : '格式转换失败');
    }
  }, [presetYamlFormat, presetYamlInput]);

  const handleSavePresetYaml = useCallback(async () => {
    if (!token || !selectedPresetDetail) {
      setPresetYamlError('当前没有可编辑的 preset。');
      return;
    }
    setBusyAction('save-preset-yaml');
    setPresetYamlError(null);
    setPresetYamlValidationIssues([]);
    setError(null);
    setStatus(null);
    try {
      const normalizedContent =
        presetYamlFormat === 'json'
          ? parsePresetSourceObject(presetYamlInput, 'json')
          : presetYamlInput;
      const validation = await validateStrategyStudioPreset(token, {
        contentType: presetYamlFormat,
        content: normalizedContent
      });
      const issues = validation.issues ?? [];
      setPresetYamlValidationIssues(issues);
      if (!validation.ok || issues.some((item) => item.severity === 'error')) {
        setPresetYamlError('Preset 校验未通过，请先修正后再保存。');
        return;
      }
      await updateStrategyStudioPreset(token, selectedPresetDetail.preset.presetId, {
        contentType: presetYamlFormat,
        content: normalizedContent,
        conflictPolicy: 'overwrite'
      });
      await refreshPage(selectedWorkflowCatalogId);
      const latestDetail = await refreshPresetDetail(selectedPresetDetail.preset.presetId);
      if (latestDetail?.presetYaml) {
        setPresetYamlInput(latestDetail.presetYaml);
        setPresetYamlFormat('yaml');
      }
      setPresetYamlModalOpen(false);
      setStatus('Preset YAML 已校验并保存。');
    } catch (saveError) {
      setPresetYamlError(saveError instanceof Error ? saveError.message : '保存 preset YAML 失败');
    } finally {
      setBusyAction(null);
    }
  }, [presetYamlFormat, presetYamlInput, refreshPage, refreshPresetDetail, selectedPresetDetail, selectedWorkflowCatalogId, token]);

  const handleDeletePreset = useCallback(async () => {
    if (!token || !selectedPresetDetail) {
      setError('当前没有可删除的 preset。');
      return;
    }
    const confirmed = window.confirm(`确认删除 preset「${selectedPresetDetail.preset.name}」吗？`);
    if (!confirmed) {
      return;
    }
    setBusyAction('delete-preset');
    setError(null);
    setStatus(null);
    try {
      const response = await deleteStrategyStudioPreset(token, selectedPresetDetail.preset.presetId);
      if (!response.deleted) {
        throw new Error('服务端没有返回删除成功。');
      }
      setSelectedPresetDetail(null);
      await refreshPage(selectedWorkflowCatalogId);
      setStatus('Preset 已删除。');
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : '删除 preset 失败');
    } finally {
      setBusyAction(null);
    }
  }, [refreshPage, selectedPresetDetail, selectedWorkflowCatalogId, token]);

  const renderPresetAgentModal = () => (
    <Modal
      open={presetAgentModalOpen}
      onClose={() => setPresetAgentModalOpen(false)}
      title={presetAgentMode === 'create' ? sx('新增 Preset', 'New Preset') : sx('通过 Agent 修改 Preset', 'Modify Preset In Agent')}
      size="xl"
    >
      <EmbeddedAgentsPanel
        key={`preset-agent-session-${presetAgentModalSessionKey}`}
        preferredAgentId="strategy_studio_agent"
        defaultSessionTitle={presetAgentMode === 'create' ? 'Strategy Studio Preset Create' : 'Strategy Studio Preset Modify'}
        sessionContext={presetAgentSessionContext}
        inputPlaceholder={
          presetAgentMode === 'create'
            ? '直接描述要创建的 preset，或输入 /help、/generate_preset_yaml'
            : '先描述你要修改的内容，再输入 /modify_preset；也可以先用 /help 查看命令'
        }
        emptyStateText={
          presetAgentMode === 'create'
            ? '直接描述新 preset 的需求，或输入 `/help` 查看命令。'
            : '当前会话已绑定所选 preset。先描述修改需求，再输入 `/modify_preset` 生成修订稿。'
        }
        autoCreateSession
        hideArtifacts
        quickCommands={presetAgentMode === 'create' ? ['/help', '/generate_preset_yaml'] : ['/help', '/modify_preset']}
        mode="preset-dialog"
      />
    </Modal>
  );

  const renderPresetMetadataModal = () => (
    <Modal
      open={presetMetadataModalOpen}
      onClose={() => {
        if (busyAction === 'save-preset-metadata') {
          return;
        }
        setPresetMetadataModalOpen(false);
        setPresetMetadataError(null);
      }}
      title={sx('编辑 Preset 基础信息', 'Edit Preset Basics')}
      size="md"
    >
      <div className={styles.stack}>
        <label className={styles.field}>
          <span className={styles.label}>{sx('名称', 'Name')}</span>
          <input
            className={styles.input}
            value={presetMetadataNameInput}
            onChange={(event) => setPresetMetadataNameInput(event.target.value)}
            placeholder={sx('输入 preset 名称', 'Enter preset name')}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.label}>{sx('描述', 'Description')}</span>
          <textarea
            className={styles.textarea}
            value={presetMetadataDescriptionInput}
            onChange={(event) => setPresetMetadataDescriptionInput(event.target.value)}
            placeholder={sx('输入 preset 描述', 'Enter preset description')}
          />
        </label>
        {presetMetadataError ? <div className={styles.inlineError}>{presetMetadataError}</div> : null}
        <div className={styles.inlineActions}>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() => {
              setPresetMetadataModalOpen(false);
              setPresetMetadataError(null);
            }}
            disabled={busyAction === 'save-preset-metadata'}
          >
            {sx('取消', 'Cancel')}
          </button>
          <button
            type="button"
            className={styles.primaryButton}
            onClick={() => void handleSavePresetMetadata()}
            disabled={busyAction === 'save-preset-metadata'}
          >
            {busyAction === 'save-preset-metadata' ? sx('保存中...', 'Saving...') : sx('保存', 'Save')}
          </button>
        </div>
      </div>
    </Modal>
  );

  const renderPresetYamlModal = () => (
    <Modal
      open={presetYamlModalOpen}
      onClose={() => {
        if (busyAction === 'save-preset-yaml') {
          return;
        }
        setPresetYamlModalOpen(false);
        setPresetYamlError(null);
        setPresetYamlValidationIssues([]);
      }}
      title={sx('编辑 Preset YAML', 'Edit Preset YAML')}
      subtitle={sx('保存前会先做解析、格式和 preset 约定校验。', 'The content is parsed and validated against preset conventions before saving.')}
      size="xl"
    >
      <div className={styles.stack}>
        <div className={styles.inlineActions}>
          <button
            type="button"
            className={`${styles.tabButton} ${presetYamlFormat === 'yaml' ? styles.tabButtonActive : ''}`}
            onClick={() => handlePresetYamlFormatChange('yaml')}
            disabled={busyAction === 'save-preset-yaml'}
          >
            YAML
          </button>
          <button
            type="button"
            className={`${styles.tabButton} ${presetYamlFormat === 'json' ? styles.tabButtonActive : ''}`}
            onClick={() => handlePresetYamlFormatChange('json')}
            disabled={busyAction === 'save-preset-yaml'}
          >
            JSON
          </button>
        </div>
        <label className={`${styles.field} ${styles.fieldSpanFull}`}>
          <span className={styles.label}>{sx('原始文本', 'Source')}</span>
          <textarea
            className={styles.codeArea}
            value={presetYamlInput}
            onChange={(event) => setPresetYamlInput(event.target.value)}
            placeholder={presetYamlFormat === 'yaml' ? 'preset:\n  presetId: example\n  name: Example Preset\n  ...' : '{\n  "preset": {\n    "presetId": "example"\n  }\n}'}
          />
        </label>
        {presetYamlError ? <div className={styles.inlineError}>{presetYamlError}</div> : null}
        {presetYamlValidationIssues.length > 0 ? (
          <div className={styles.stack}>
            {presetYamlValidationIssues.map((issue, index) => (
              <div
                key={`${issue.path}-${issue.message}-${index}`}
                className={issue.severity === 'error' ? styles.inlineError : styles.runStatusCard}
              >
                <strong>{issue.severity.toUpperCase()}</strong>
                <div className={styles.metricLine}>{issue.path}</div>
                <div className={styles.metricLine}>{issue.message}</div>
              </div>
            ))}
          </div>
        ) : null}
        <div className={styles.inlineActions}>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() => {
              setPresetYamlModalOpen(false);
              setPresetYamlError(null);
              setPresetYamlValidationIssues([]);
            }}
            disabled={busyAction === 'save-preset-yaml'}
          >
            {sx('取消', 'Cancel')}
          </button>
          <button
            type="button"
            className={styles.primaryButton}
            onClick={() => void handleSavePresetYaml()}
            disabled={busyAction === 'save-preset-yaml'}
          >
            {busyAction === 'save-preset-yaml' ? sx('校验并保存中...', 'Validating & Saving...') : sx('保存', 'Save')}
          </button>
        </div>
      </div>
    </Modal>
  );

  const renderCodedSignalModal = () => {
    if (!codedSignalModalOpen || !selectedWorkflowNode || !isSelectedCodedSignalNode) {
      return null;
    }
    return (
      <div className={styles.editorModalOverlay}>
        <div className={styles.editorModal}>
          <div className={styles.sectionHeader}>
            <div>
              <h3 className={styles.sectionTitle}>{sx('Coded Signal 编辑器', 'Coded Signal Editor')}</h3>
              <p className={styles.sectionHint}>{sx('支持直接改代码，或者输入自然语言由 AI 生成 `generate_signal(inputs, config, helpers)`。', 'Edit code directly or generate `generate_signal(inputs, config, helpers)` from natural language.')}</p>
            </div>
            <div className={styles.inlineActions}>
              <button type="button" className={styles.iconButton} onClick={() => setCodedSignalModalOpen(false)}>
                {sx('关闭', 'Close')}
              </button>
            </div>
          </div>
          <div className={styles.subTabBar}>
            <button
              type="button"
              className={`${styles.tabButton} ${codedSignalEditorMode === 'code' ? styles.tabButtonActive : ''}`}
              onClick={() => setCodedSignalEditorMode('code')}
            >
              {sx('代码编辑', 'Code')}
            </button>
            <button
              type="button"
              className={`${styles.tabButton} ${codedSignalEditorMode === 'ai' ? styles.tabButtonActive : ''}`}
              onClick={() => setCodedSignalEditorMode('ai')}
            >
              {sx('自然语言生成', 'AI Generate')}
            </button>
          </div>
          {codedSignalEditorMode === 'code' ? (
            <div className={styles.stack}>
              <label className={`${styles.field} ${styles.fieldSpanFull}`}>
                <span className={styles.label}>{sx('Python 源码', 'Python Source')}</span>
                <textarea
                  className={styles.codeArea}
                  value={codedSignalSourceInput}
                  onChange={(event) => setCodedSignalSourceInput(event.target.value)}
                />
              </label>
            </div>
          ) : (
            <div className={styles.stack}>
              <label className={styles.field}>
                <span className={styles.label}>{sx('Prompt 模板', 'Prompt Template')}</span>
                <select
                  className={styles.select}
                  value={codedSignalTemplateId}
                  onChange={(event) => setCodedSignalTemplateId(event.target.value)}
                >
                  {codegenTemplates.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className={`${styles.field} ${styles.fieldSpanFull}`}>
                <span className={styles.label}>{sx('需求描述', 'Prompt')}</span>
                <textarea
                  className={styles.textarea}
                  value={codedSignalPromptInput}
                  onChange={(event) => setCodedSignalPromptInput(event.target.value)}
                  placeholder={sx('例如：当 close 上穿 HMA 且 RSI 从 50 下方向上突破时做多；若 news sentiment 为 negative，则只允许 HOLD 或 SELL。', 'Example: Go long when close crosses above HMA and RSI crosses upward through 50; if news sentiment is negative, only allow HOLD or SELL.')}
                />
              </label>
              <label className={`${styles.field} ${styles.fieldSpanFull}`}>
                <span className={styles.label}>{sx('当前代码预览', 'Current code preview')}</span>
                <textarea className={styles.codeArea} value={codedSignalSourceInput} readOnly />
              </label>
              {codedSignalGenerateMessage ? <div className={styles.messageSuccess}>{codedSignalGenerateMessage}</div> : null}
              <div className={styles.inlineActions}>
                <button
                  type="button"
                  className={styles.primaryButton}
                  onClick={() => void handleGenerateCodedSignalCode()}
                  disabled={busyAction === 'generate-coded-signal'}
                >
                  {busyAction === 'generate-coded-signal' ? sx('生成中...', 'Generating...') : sx('调用 AI 生成代码', 'Generate code with AI')}
                </button>
              </div>
            </div>
          )}
          <div className={styles.inlineActions}>
            <button type="button" className={styles.secondaryButton} onClick={() => setCodedSignalModalOpen(false)}>
              {sx('取消', 'Cancel')}
            </button>
            <button type="button" className={styles.primaryButton} onClick={handleSaveCodedSignalEditor}>
              {sx('应用到节点', 'Apply to node')}
            </button>
          </div>
        </div>
      </div>
    );
  };

  const renderWorkflowSourceModal = () => {
    if (!workflowSourceModalOpen || !activeWorkflow) {
      return null;
    }
    return (
      <Modal
        open={workflowSourceModalOpen}
        onClose={() => {
          if (busyAction === 'save-workflow-source') {
            return;
          }
          setWorkflowSourceModalOpen(false);
          setWorkflowSourceError(null);
          setWorkflowSourceValidationIssues([]);
        }}
        title={sx('编辑 Workflow 原始文本', 'Edit Workflow Source')}
        subtitle={sx('支持直接编辑 JSON 或 YAML。保存前会先做解析和 workflow 约定校验。', 'Edit the raw workflow as JSON or YAML. The content is parsed and validated before saving.')}
        size="xl"
      >
        <div className={styles.stack}>
          <div className={styles.inlineActions}>
            <button
              type="button"
              className={`${styles.tabButton} ${workflowSourceFormat === 'json' ? styles.tabButtonActive : ''}`}
              onClick={() => handleWorkflowSourceFormatChange('json')}
              disabled={busyAction === 'save-workflow-source'}
            >
              JSON
            </button>
            <button
              type="button"
              className={`${styles.tabButton} ${workflowSourceFormat === 'yaml' ? styles.tabButtonActive : ''}`}
              onClick={() => handleWorkflowSourceFormatChange('yaml')}
              disabled={busyAction === 'save-workflow-source'}
            >
              YAML
            </button>
          </div>
          <label className={`${styles.field} ${styles.fieldSpanFull}`}>
            <span className={styles.label}>{sx('原始文本', 'Source')}</span>
            <textarea
              className={styles.codeArea}
              value={workflowSourceInput}
              onChange={(event) => setWorkflowSourceInput(event.target.value)}
              placeholder={workflowSourceFormat === 'yaml' ? 'workflowId: wf-1\nname: Example Workflow\n...' : '{\n  "workflowId": "wf-1"\n}'}
            />
          </label>
          {workflowSourceError ? <div className={styles.inlineError}>{workflowSourceError}</div> : null}
          {workflowSourceValidationIssues.length > 0 ? (
            <div className={styles.stack}>
              {workflowSourceValidationIssues.map((issue, index) => (
                <div
                  key={`${issue.path}-${issue.message}-${index}`}
                  className={issue.severity === 'error' ? styles.inlineError : styles.runStatusCard}
                >
                  <strong>{issue.severity.toUpperCase()}</strong>
                  <div className={styles.metricLine}>{issue.path}</div>
                  <div className={styles.metricLine}>{issue.message}</div>
                </div>
              ))}
            </div>
          ) : null}
          <div className={styles.inlineActions}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => {
                setWorkflowSourceModalOpen(false);
                setWorkflowSourceError(null);
                setWorkflowSourceValidationIssues([]);
              }}
              disabled={busyAction === 'save-workflow-source'}
            >
              {sx('取消', 'Cancel')}
            </button>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={() => void handleSaveWorkflowSource()}
              disabled={busyAction === 'save-workflow-source'}
            >
              {busyAction === 'save-workflow-source' ? sx('校验并保存中...', 'Validating & Saving...') : sx('保存', 'Save')}
            </button>
          </div>
        </div>
      </Modal>
    );
  };

  return (
    <div className={layoutStyles.page}>
      {status ? <div className={`${styles.message} ${styles.messageSuccess}`}>{status}</div> : null}
      {error ? <div className={`${styles.message} ${styles.messageError}`}>{error}</div> : null}

      <div className={`${styles.pageLayout} ${activeTab === 'editor' ? styles.pageLayoutExpanded : ''}`}>
        {activeTab === 'editor' ? null : (
        <aside className={styles.sidebar}>
          <div className={styles.sidebarSections}>
            <div className={styles.sidebarSection}>
              <div className={styles.sidebarHeader}>
                <h2 className={styles.sidebarTitle}>{sx('工作流列表', 'Workflow List')}</h2>
                <div className={styles.inlineActions}>
                  <span className={styles.sidebarHint}>{workflowCatalog.length} {sx('个', 'items')}</span>
                </div>
              </div>
              <div className={styles.sidebarScrollList}>
                {workflowCatalog.map((item) => (
                  <div key={item.workflowId} className={`${styles.workspaceItem} ${item.workflowId === activeWorkflow?.workflowId ? styles.workspaceItemActive : ''}`}>
                    <button type="button" className={styles.workspaceButton} onClick={() => void handleSelectWorkflow(item.workflowId)}>
                      <strong>{item.name}</strong>
                      <span>{item.category ?? 'general'}</span>
                      <span className={styles.workspaceMeta}>{item.boundStrategyName ?? item.boundStrategyId ?? sx('未发布', 'Not published')}</span>
                    </button>
                    <button type="button" className={styles.iconButton} onClick={() => void handleDeleteWorkflow(item.workflowId)}>
                      {sx('删除', 'Delete')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
            <div className={styles.sidebarSection}>
              <div className={styles.sidebarHeader}>
                <h2 className={styles.sidebarTitle}>{sx('Preset 列表', 'Preset List')}</h2>
                <div className={styles.inlineActions}>
                  <span className={styles.sidebarHint}>{workflowPresets.length} {sx('个', 'items')}</span>
                  <button type="button" className={styles.secondaryButton} onClick={handleOpenCreatePresetAgentModal}>
                    {sx('新建', 'New')}
                  </button>
                </div>
              </div>
              <div className={styles.sidebarScrollList}>
                {workflowPresets.length === 0 ? <div className={styles.emptyState}>{sx('暂无 preset。', 'No presets available.')}</div> : null}
                {workflowPresets.map((item) => (
                  <button
                    key={item.presetId}
                    type="button"
                    className={`${styles.templateCard} ${selectedPresetId === item.presetId ? styles.templateCardActive : ''}`}
                    onClick={() => handleSelectPreset(item.presetId)}
                  >
                    <div className={styles.smallCardHeader}>
                      <strong>{item.name}</strong>
                      <span className={`${styles.badge} ${styles.badgeNeutral}`}>{item.version}</span>
                    </div>
                    <div className={styles.metricLine}>{item.description ?? sx('未提供 preset 描述。', 'No preset description provided.')}</div>
                    <div className={styles.logMetaRow}>
                      <span>{item.category ?? 'general'}</span>
                      <span>{sx('来源', 'Source')}: {item.source ?? 'system'}</span>
                      <span>{sx('安装次数', 'Installs')}: {item.installCount}</span>
                    </div>
                    <div className={styles.metricLine}>{sx('最近更新时间', 'Updated')}: {formatTimestamp(item.updatedAt ?? null)}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </aside>
        )}

        <section className={styles.detailPane}>
          <div className={styles.workflowTitleBar}>
            <div className={styles.workflowTitleGroup}>
              <h2 className={styles.detailTitle}>
                {activeTab === 'presets'
                  ? `${selectedPresetDetail?.preset.name ?? workflowPresets.find((item) => item.presetId === selectedPresetId)?.name ?? sx('Preset 详情', 'Preset Detail')} (ID: ${selectedPresetDetail?.preset.presetId ?? selectedPresetId ?? '—'})`
                  : activeWorkflow
                    ? `${activeWorkflow.name} (ID: ${activeWorkflow.workflowId})`
                    : sx('未选择工作流', 'No Workflow Selected')}
              </h2>
              {activeTab === 'presets' ? null : (
                <span className={`${styles.badge} ${workspace.binding.online ? styles.badgeReady : styles.badgeNeutral}`}>
                  {workspaceStatusLabel(workspace, isEnglish)}
                </span>
              )}
              {loading ? <span className={styles.loadingLabel}>{sx('加载中...', 'Loading...')}</span> : null}
            </div>
            {activeTab === 'presets' ? null : (
              <nav className={styles.workflowTabBar}>
                {TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    className={`${styles.tabButton} ${activeTab === tab.id ? styles.tabButtonActive : ''}`}
                    onClick={() => setActiveTab(tab.id)}
                  >
                    {isEnglish ? tab.label.en : tab.label.zh}
                  </button>
                ))}
              </nav>
            )}
            <div className={styles.inlineActions}>
              {activeTab === 'presets' ? (
                selectedPresetDetail ? (
                  <button
                    type="button"
                    className={styles.primaryButton}
                    onClick={() => void createWorkflowFromPreset(selectedPresetDetail.preset.presetId, selectedPresetDetail.preset.name)}
                    disabled={busyAction === 'create-workflow'}
                  >
                    {busyAction === 'create-workflow' ? sx('创建中...', 'Creating...') : sx('基于 Preset 创建工作流', 'Create Workflow From Preset')}
                  </button>
                ) : null
              ) : (
                <>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => void handleCloneWorkflow()}
                    disabled={busyAction === 'clone-workflow' || !activeWorkflow}
                  >
                    {sx('克隆', 'Clone')}
                  </button>
                  <button
                    type="button"
                    className={styles.primaryButton}
                    onClick={() => void handleWorkspaceSave()}
                    disabled={saving || !activeWorkflow}
                  >
                    {saving ? sx('保存中...', 'Saving...') : sx('保存', 'Save')}
                  </button>
                </>
              )}
            </div>
          </div>

          {activeTab === 'presets'
            ? renderPresetsTab()
            : !activeWorkflow
              ? renderWorkflowSelectionEmptyState()
              : null}
          {activeWorkflow && activeTab === 'workflows' ? renderWorkflowsTab() : null}
          {activeWorkflow && activeTab === 'editor' ? renderEditorTab() : null}
          {activeWorkflow && activeTab === 'runs' ? renderRunsTab() : null}
          {activeWorkflow && activeTab === 'publish' ? renderPublishTab() : null}
        </section>
      </div>
      {renderWorkflowSourceModal()}
      {renderCodedSignalModal()}
      {renderPresetAgentModal()}
      {renderPresetMetadataModal()}
      {renderPresetYamlModal()}
    </div>
  );
}

export default StrategyStudioPage;

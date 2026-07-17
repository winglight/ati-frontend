import { FormEvent, Fragment, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import Modal from '@components/modals/Modal';
import RouteError from '@components/layout/RouteError';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { addToast } from '@store/slices/toastSlice';
import { setConnectionStatus, setHeartbeat } from '@store/slices/realtimeSlice';
import { buildDemoModeToast } from '@utils/demoMode';
import {
  fetchRiskSimSettings,
  fetchExitEngineSummary,
  fetchExitTemplates,
  normalizeExitEngineSummary,
  updateRiskSimSettings,
  publishExitIntent,
  type ExitEngineSummaryResponse,
  type ExitIntentItem,
  type RiskSimSettingsPayload,
  type ExitTemplateRecord
} from '@services/riskApi';
import { fetchAccountPositions, mapAccountPositions } from '@services/accountApi';
import { fetchLatestPrice } from '@services/marketApi';
import {
  dryRunOrderFlowConfig,
  fetchOrderFlowReport,
  fetchOrderFlowReports,
  fetchOrderFlowConfig,
  fetchOrderFlowSnapshots,
  saveOrderFlowConfig,
  validateOrderFlowConfig,
  type OrderFlowReportListItem,
  type OrderFlowConfigSnapshot,
  type OrderFlowDryRunResponse,
  type OrderFlowConfigPayload
} from '@services/orderFlowConfigApi';
import {
  createCounterfactualJob,
  fetchCounterfactualJob,
  fetchCounterfactualJobResult,
  fetchSimulationAuditAnalytics,
  fetchSimulationCounterfactual,
  fetchSimulationDryRunAnalytics,
  fetchSimulationRun,
  deleteSimulationTemplate,
  estimateSimulation,
  fetchSimulationRunResult,
  listStrategyRuntimeSimulationRuns,
  listSimulationRunDetails,
  listSimulationRuns,
  listSimulationTemplates,
  saveSimulationTemplate,
  type SimulationEstimateResponse,
  type SimulationAuditRow,
  type SimulationCounterfactualRow,
  type SimulationRunDetail,
  type SimulationRunResult,
  type SimulationRunStatus,
  type StrategyRuntimeSimulationRun,
  type StrategyRuntimeSimulationRunsResponse,
  type SimulationDryRunMetrics,
  type SimulationDryRunRow,
  type SimulationTemplate,
  type CounterfactualJobSummary
} from '@services/simulationApi';
import { subscribeWebSocket } from '@services/websocketHub';
import i18n, { useTranslation } from '@i18n';
import styles from './ExitSimulationConsolePage.module.css';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

type ConsoleTab =
  | 'overview'
  | 'order-flow'
  | 'simulation'
  | 'templates'
  | 'feature-flags'
  | 'sim-runs'
  | 'counterfactual'
  | 'dry-run';

type FlowStageKey =
  | 'intent_ingest'
  | 'risk_gate'
  | 'sim_estimate'
  | 'plan_builder'
  | 'orders_emit'
  | 'audit_trace';

const TABS: Array<{ id: ConsoleTab; label: string; hint: string }> = [
  { id: 'overview', label: l('Workspace Overview', '工作台概览'), hint: l('View simulation configuration, order flow, and runtime status in one place', '统一查看仿真配置、订单流与运行状态') },
  { id: 'order-flow', label: 'Order Flow Studio', hint: l('Configure parameters, run experiments, and review reports and historical comparisons', '统一配置参数、运行实验、查看报告与历史对比') },
  { id: 'simulation', label: l('Probability Simulation', '概率仿真'), hint: l('Manually trigger a single simulation estimate', '手动触发单次仿真估计') },
  { id: 'templates', label: 'Templates', hint: l('View Exit / Simulation templates and their references', '统一查看 Exit / Simulation 模板与引用关系') },
  { id: 'feature-flags', label: 'Feature Flags', hint: l('Manage dry-run, enabled state, and configuration versions', '管理 dry-run / enabled / 配置版本') }
];

const FLOW_STAGES: Array<{
  key: FlowStageKey;
  step: number;
  label: string;
  summary: string;
}> = [
  { key: 'intent_ingest', step: 1, label: 'Intent Ingest', summary: l('Receive symbol / side / qty / strategy input', '接收 symbol / side / qty / strategy 输入') },
  { key: 'risk_gate', step: 2, label: 'Risk Gate', summary: l('Evaluate cooldown, reduce-only, and block rules', '冷却、reduce-only、block 判定') },
  { key: 'sim_estimate', step: 3, label: 'Sim Estimate', summary: l('Compute EV, P(loss), and the execution plan', '仿真计算 EV / P(loss) / 执行计划') },
  { key: 'plan_builder', step: 4, label: 'Plan Builder', summary: l('Build slices, fallback, and limit-price offsets', '构建 slices / fallback / 限价偏移') },
  { key: 'orders_emit', step: 5, label: 'Orders Emit', summary: l('Skip submission in dry-run; place real orders in live mode', 'dry-run 跳过提交，live 模式真实下单') },
  { key: 'audit_trace', step: 6, label: 'Audit Trace', summary: l('Record attribution, comparisons, and performance evaluation', '记录归因、对比和绩效评估') }
];

const DEFAULT_SIM_TEMPLATES: SimulationTemplate[] = [
  {
    template_id: 'sim_guarded_limit_exit',
    name: 'Guarded Limit Exit',
    enabled: true,
    config: {
      timeout_ms: 80,
      mc_paths: 5000,
      objective: 'min_es',
      run_mode: 'sync',
      suggested_order_type: 'LIMIT',
      fallback_order_type: 'MARKET',
      slice_count: 3
    }
  },
  {
    template_id: 'sim_fast_market_escape',
    name: 'Fast Market Escape',
    enabled: true,
    config: {
      timeout_ms: 40,
      mc_paths: 8000,
      objective: 'min_var',
      run_mode: 'sync',
      suggested_order_type: 'MARKET',
      fallback_order_type: 'MARKET',
      slice_count: 1
    }
  },
  {
    template_id: 'sim_patient_scale_out',
    name: 'Patient Scale-Out',
    enabled: true,
    config: {
      timeout_ms: 120,
      mc_paths: 12000,
      objective: 'max_fill_prob',
      run_mode: 'async',
      suggested_order_type: 'LIMIT',
      fallback_order_type: 'LIMIT',
      slice_count: 5
    }
  }
];

const DEFAULT_SUMMARY: ExitEngineSummaryResponse = {
  items: [],
  logs: [],
  orders: [],
  intents: [],
  timestamp: null
};

const EXIT_ENGINE_GUIDE_STORAGE_KEY = 'exit-engine.ee-rule-guide.seen.v1';

const SCENARIO_PRESET_TEXT: Record<
  'none' | 'sim_timeout' | 'p_loss_breach' | 'cooldown_hit' | 'orders_reject',
  string
> = {
  none: l('Use current parameters', '按当前参数'),
  sim_timeout: l('Force sim_timeout (increase timeout pressure)', '强制 sim_timeout（提高 timeout 压力）'),
  p_loss_breach: l('Force high P(loss) (widen entry/mark gap)', '强制高 P(loss)（拉大 entry/mark 差）'),
  cooldown_hit: l('Force cooldown_hit (trigger risk block)', '强制 cooldown_hit（命中风控阻断）'),
  orders_reject: l('Force orders_reject (simulate downstream rejection)', '强制 orders_reject（模拟下游拒单）')
};

function coerceTab(value: string | null, hasSymbolTarget: boolean): ConsoleTab {
  if (
    value === 'overview' ||
    value === 'order-flow' ||
    value === 'simulation' ||
    value === 'templates' ||
    value === 'feature-flags' ||
    value === 'sim-runs' ||
    value === 'counterfactual' ||
    value === 'dry-run'
  ) {
    return value;
  }
  return hasSymbolTarget ? 'order-flow' : 'overview';
}

function toNumber(value: string): number | null {
  const text = value.trim();
  if (!text) {
    return null;
  }
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function toText(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function toSqlDateTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(
    date.getUTCHours()
  )}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

function isDryRunIntent(intent: ExitIntentItem): boolean {
  const simulation = intent.simulation;
  if (!simulation || typeof simulation !== 'object') {
    return false;
  }
  return Boolean((simulation as Record<string, unknown>).dry_run);
}

function hasExecutedOrder(intent: ExitIntentItem): boolean {
  return Boolean(intent.order && typeof intent.order === 'object');
}

function deriveExecutionMode(settings: RiskSimSettingsPayload | null): string {
  if (!settings) {
    return 'unknown';
  }
  if (settings.execution_mode) {
    return settings.execution_mode;
  }
  if (settings.dry_run) {
    return 'dry-run';
  }
  if (settings.enabled) {
    return 'live';
  }
  return 'disabled';
}

function toConfigText(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) {
    return fallback;
  }
  if (typeof value === 'string') {
    return value;
  }
  return String(value);
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function roundTo2(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatMetric(value: unknown): string {
  const numeric = toFiniteNumber(value);
  if (numeric !== null) {
    return String(roundTo2(numeric));
  }
  return toText(value ?? '-');
}

function formatPercent(value: unknown): string {
  const numeric = toFiniteNumber(value);
  if (numeric === null) {
    return '-';
  }
  return `${roundTo2(numeric * 100)}%`;
}

function explainSuggestion(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!normalized || normalized === '-') {
    return '-';
  }
  if (normalized === 'normal') {
    return l('Keep the current parameter set; no faster exit is needed yet.', '维持当前参数组合，暂不需要加速退出。');
  }
  if (normalized.includes('观察')) {
    return l('There is not enough evidence to change parameters yet; continue collecting samples.', '当前证据不足以直接改参数，先继续收集样本。');
  }
  if (normalized.includes('更快退出') || normalized.includes('快速退出')) {
    return l('Reduce slices, shorten waits, and speed up fallback.', '建议减少切片、缩短等待、提高 fallback 速度。');
  }
  if (normalized.includes('阻断')) {
    return l('Prioritize risk blocking instead of continuing the order flow.', '建议优先风控阻断，而不是继续执行订单链路。');
  }
  return value;
}

function ExitSimulationConsolePage() {
  useTranslation();
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token);
  const demoMode = useAppSelector((state) => Boolean(state.system.info?.demoMode));
  const location = useLocation();
  const navigate = useNavigate();

  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const hasSymbolTarget = searchParams.has('symbol');
  const routeTab = useMemo(
    () => coerceTab(searchParams.get('tab'), hasSymbolTarget),
    [hasSymbolTarget, searchParams]
  );

  const [activeTab, setActiveTab] = useState<ConsoleTab>(() => routeTab);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [summary, setSummary] = useState<ExitEngineSummaryResponse>(DEFAULT_SUMMARY);
  const [exitTemplates, setExitTemplates] = useState<ExitTemplateRecord[]>([]);
  const [simulationTemplates, setSimulationTemplates] = useState<SimulationTemplate[]>([]);
  const [simSettings, setSimSettings] = useState<RiskSimSettingsPayload | null>(null);
  const [simSettingsSaving, setSimSettingsSaving] = useState(false);
  const [orderFlowConfig, setOrderFlowConfig] = useState<OrderFlowConfigPayload | null>(null);
  const [orderFlowSaving, setOrderFlowSaving] = useState(false);
  const [orderFlowSnapshots, setOrderFlowSnapshots] = useState<OrderFlowConfigSnapshot[]>([]);
  const [orderFlowValidation, setOrderFlowValidation] = useState<{
    ok: boolean;
    errors: string[];
    warnings: string[];
    validated_at: string;
  } | null>(null);
  const [orderFlowDryRun, setOrderFlowDryRun] = useState<OrderFlowDryRunResponse | null>(null);
  const [orderFlowReports, setOrderFlowReports] = useState<OrderFlowReportListItem[]>([]);
  const [orderFlowValidating, setOrderFlowValidating] = useState(false);
  const [orderFlowDryRunning, setOrderFlowDryRunning] = useState(false);
  const [positions, setPositions] = useState<ReturnType<typeof mapAccountPositions>>([]);
  const [positionSymbols, setPositionSymbols] = useState<string[]>([]);
  const [selectedFlowStage, setSelectedFlowStage] = useState<FlowStageKey | null>(null);
  const [templateSaving, setTemplateSaving] = useState(false);
  const [templateSeeded, setTemplateSeeded] = useState(false);
  const [templateDraft, setTemplateDraft] = useState({
    templateId: 'sim_guarded_limit_exit',
    name: 'Guarded Limit Exit',
    enabled: true,
    timeoutMs: '80',
    mcPaths: '5000',
    objective: 'min_es',
    runMode: 'sync',
    orderType: 'LIMIT',
    fallbackOrderType: 'MARKET',
    sliceCount: '3'
  });
  const [symbolOverridesText, setSymbolOverridesText] = useState('{\n  "MNQ": {\n    "sim_timeout_ms": 80,\n    "plan_slices": 3\n  }\n}');
  const [strategyOverridesText, setStrategyOverridesText] = useState('{\n  "console": {\n    "reduce_only": true,\n    "max_slippage": 2\n  }\n}');
  const [simRunsStatusFilter, setSimRunsStatusFilter] = useState('all');
  const [simRunsIdFilter, setSimRunsIdFilter] = useState('');
  const [simRunsDecisionTraceFilter, setSimRunsDecisionTraceFilter] = useState('');
  const [simRunsSymbolFilter, setSimRunsSymbolFilter] = useState('');
  const [simRunsStrategyFilter, setSimRunsStrategyFilter] = useState('');
  const [simRunsTimeRange, setSimRunsTimeRange] = useState<'all' | '1h' | '24h' | '7d'>('all');
  const [simRunsRefreshing, setSimRunsRefreshing] = useState(false);
  const [selectedSimRunId, setSelectedSimRunId] = useState<string | null>(null);
  const [nodeParamsDraftText, setNodeParamsDraftText] = useState('{}');
  const [nodeParamsDraftError, setNodeParamsDraftError] = useState<string | null>(null);
  const [marketPriceSource, setMarketPriceSource] = useState('-');
  const [marketPriceUpdatedAt, setMarketPriceUpdatedAt] = useState('-');
  const [simConnectionState, setSimConnectionState] = useState<'unknown' | 'connected' | 'disconnected'>('unknown');
  const [marketConnectionState, setMarketConnectionState] = useState<'unknown' | 'connected' | 'disconnected'>('unknown');
  const [simRunsEventRevision, setSimRunsEventRevision] = useState(0);
  const [experimentSort, setExperimentSort] = useState<{
    key: 'source' | 'scenario' | 'expectedPnl' | 'pLoss' | 'quality' | 'updatedAt';
    direction: 'asc' | 'desc';
  }>({ key: 'updatedAt', direction: 'desc' });
  const [experimentPage, setExperimentPage] = useState(1);
  const [ruleGuideOpen, setRuleGuideOpen] = useState(false);

  const [intentSubmitting, setIntentSubmitting] = useState(false);
  const [latestIntent, setLatestIntent] = useState<ExitIntentItem | null>(null);
  const [intentForm, setIntentForm] = useState({
    symbol: searchParams.get('symbol') || 'MNQ',
    side: 'SELL',
    quantity: '1',
    reason: 'console-validation',
    strategyId: 'console'
  });

  const [simulationSubmitting, setSimulationSubmitting] = useState(false);
  const [simulationRuns, setSimulationRuns] = useState<SimulationRunStatus[]>([]);
  const [simulationRunDetails, setSimulationRunDetails] = useState<SimulationRunDetail[]>([]);
  const [strategyRuntimeRuns, setStrategyRuntimeRuns] = useState<StrategyRuntimeSimulationRun[]>([]);
  const [strategyRuntimeRunsMeta, setStrategyRuntimeRunsMeta] = useState<StrategyRuntimeSimulationRunsResponse | null>(null);
  const [counterfactualData, setCounterfactualData] = useState<SimulationCounterfactualRow[]>([]);
  const [counterfactualJobForm, setCounterfactualJobForm] = useState({
    symbol: '',
    strategyId: '',
    limit: '200',
    scenario: 'default'
  });
  const [counterfactualJobSubmitting, setCounterfactualJobSubmitting] = useState(false);
  const [counterfactualJob, setCounterfactualJob] = useState<CounterfactualJobSummary | null>(null);
  const [counterfactualJobResultSummary, setCounterfactualJobResultSummary] = useState<Record<string, unknown>>({});
  const [dryRunAnalytics, setDryRunAnalytics] = useState<{
    metrics: SimulationDryRunMetrics;
    items: SimulationDryRunRow[];
  }>({ metrics: {}, items: [] });
  const [auditAnalytics, setAuditAnalytics] = useState<{
    summary: Record<string, number>;
    items: SimulationAuditRow[];
  }>({ summary: {}, items: [] });
  const [latestEstimate, setLatestEstimate] = useState<SimulationEstimateResponse | null>(null);
  const [latestRunStatus, setLatestRunStatus] = useState<string | null>(null);
  const [latestRunResult, setLatestRunResult] = useState<SimulationRunResult | null>(null);
  const [dryRunScenarioPreset, setDryRunScenarioPreset] = useState<
    'none' | 'sim_timeout' | 'p_loss_breach' | 'cooldown_hit' | 'orders_reject'
  >('none');
  const [simulationForm, setSimulationForm] = useState({
    symbol: 'MNQ',
    side: 'SELL',
    quantity: '1',
    entryPrice: '21000',
    markPrice: '20995',
    horizonSeconds: '30'
  });

  useEffect(() => {
    setActiveTab(routeTab);
  }, [routeTab]);

  useEffect(() => {
    if (!token) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      const currentTab = routeTab;
      setLoading(true);
      setError(null);
      try {
        const partialFailures: string[] = [];
        const loadOptional = async <T,>(label: string, request: () => Promise<T>, fallback: T): Promise<T> => {
          try {
            return await request();
          } catch (error) {
            const message = error instanceof Error ? error.message : '';
            if (message.includes('认证')) {
              throw error;
            }
            partialFailures.push(label);
            return fallback;
          }
        };
        const flushPartialFailures = () => {
          if (partialFailures.length === 0) {
            return;
          }
          const labels = Array.from(new Set(partialFailures));
          setError(l(`Some data is temporarily unavailable: ${labels.join(', ')}. The page is showing a reduced view.`, `部分数据暂不可用：${labels.join('、')}，页面已降级展示`));
        };
        if (currentTab === 'overview') {
          const [summaryData, templateData, simulationTemplateData, simSettingsData, orderFlowConfigData] = await Promise.all([
            loadOptional('Exit Summary', () => fetchExitEngineSummary(token, { limit: 120, includeDetails: true }), DEFAULT_SUMMARY),
            loadOptional('Exit Templates', () => fetchExitTemplates(token), [] as ExitTemplateRecord[]),
            loadOptional('Simulation Templates', () => listSimulationTemplates(token), [] as SimulationTemplate[]),
            loadOptional('Risk Sim Settings', () => fetchRiskSimSettings(token), null),
            loadOptional('Order Flow Config', () => fetchOrderFlowConfig(token), null)
          ]);
          if (cancelled) {
            return;
          }
          setSummary(summaryData);
          setExitTemplates(templateData);
          setSimulationTemplates(simulationTemplateData);
          setSimSettings(simSettingsData);
          setOrderFlowConfig(orderFlowConfigData);
          flushPartialFailures();
          setSimConnectionState(partialFailures.length === 0 ? 'connected' : 'disconnected');
          return;
        }

        if (currentTab === 'order-flow') {
          const [
            summaryData,
            simSettingsData,
            positionsData,
            orderFlowConfigData,
            orderFlowSnapshotsData,
            orderFlowReportsData,
            dryRunAnalyticsData,
            auditAnalyticsData,
            simRunDetailsData,
            counterfactualRowsData
          ] = await Promise.all([
            loadOptional('Exit Summary', () => fetchExitEngineSummary(token, { limit: 120, includeDetails: true }), DEFAULT_SUMMARY),
            loadOptional('Risk Sim Settings', () => fetchRiskSimSettings(token), null),
            loadOptional('Account Positions', () => fetchAccountPositions(token), {
              data: {
                account: '',
                currency: null,
                updated_at: '',
                positions: [],
                count: 0
              }
            }),
            loadOptional('Order Flow Config', () => fetchOrderFlowConfig(token), null),
            loadOptional('Order Flow Snapshots', () => fetchOrderFlowSnapshots(token), []),
            loadOptional('Order Flow Reports', () => fetchOrderFlowReports(token), [] as OrderFlowReportListItem[]),
            loadOptional(
              'Dry-Run Analytics',
              () => fetchSimulationDryRunAnalytics(token, 20),
              { metrics: {}, items: [] } as { metrics: SimulationDryRunMetrics; items: SimulationDryRunRow[] }
            ),
            loadOptional(
              'Audit Analytics',
              () => fetchSimulationAuditAnalytics(token, 20),
              { summary: {}, items: [] } as { summary: Record<string, number>; items: SimulationAuditRow[] }
            ),
            loadOptional('Simulation Run Details', () => listSimulationRunDetails(token, 20), [] as SimulationRunDetail[]),
            loadOptional('Counterfactual', () => fetchSimulationCounterfactual(token, 20), [] as SimulationCounterfactualRow[])
          ]);
          if (cancelled) {
            return;
          }
          setSummary(summaryData);
          setSimSettings(simSettingsData);
          const mappedPositions = mapAccountPositions(positionsData.data);
          setPositions(mappedPositions);
          setPositionSymbols(
            Array.from(
              new Set(
                mappedPositions
                  .map((item) => item.symbol)
                  .filter((item) => Boolean(item && item !== '—'))
              )
            )
          );
          setOrderFlowConfig(orderFlowConfigData);
          setOrderFlowSnapshots(orderFlowSnapshotsData);
          setOrderFlowReports(orderFlowReportsData);
          setDryRunAnalytics(dryRunAnalyticsData);
          setAuditAnalytics(auditAnalyticsData);
          setSimulationRunDetails(simRunDetailsData);
          setCounterfactualData(counterfactualRowsData);
          flushPartialFailures();
          setSimConnectionState(partialFailures.length === 0 ? 'connected' : 'disconnected');
          return;
        }

        if (currentTab === 'simulation') {
          const [simulationTemplateData, simRunsData, simRunDetailsData] = await Promise.all([
            loadOptional('Simulation Templates', () => listSimulationTemplates(token), [] as SimulationTemplate[]),
            loadOptional('Simulation Runs', () => listSimulationRuns(token, 20), [] as SimulationRunStatus[]),
            loadOptional('Simulation Run Details', () => listSimulationRunDetails(token, 20), [] as SimulationRunDetail[])
          ]);
          if (cancelled) {
            return;
          }
          setSimulationTemplates(simulationTemplateData);
          setSimulationRuns(simRunsData);
          setSimulationRunDetails(simRunDetailsData);
          flushPartialFailures();
          setSimConnectionState(partialFailures.length === 0 ? 'connected' : 'disconnected');
          return;
        }

        if (currentTab === 'templates') {
          const [templateData, simulationTemplateData] = await Promise.all([
            loadOptional('Exit Templates', () => fetchExitTemplates(token), [] as ExitTemplateRecord[]),
            loadOptional('Simulation Templates', () => listSimulationTemplates(token), [] as SimulationTemplate[])
          ]);
          if (cancelled) {
            return;
          }
          setExitTemplates(templateData);
          setSimulationTemplates(simulationTemplateData);
          flushPartialFailures();
          setSimConnectionState(partialFailures.length === 0 ? 'connected' : 'disconnected');
          return;
        }

        if (currentTab === 'feature-flags') {
          const [simSettingsData, orderFlowConfigData, orderFlowSnapshotsData] = await Promise.all([
            loadOptional('Risk Sim Settings', () => fetchRiskSimSettings(token), null),
            loadOptional('Order Flow Config', () => fetchOrderFlowConfig(token), null),
            loadOptional('Order Flow Snapshots', () => fetchOrderFlowSnapshots(token), [])
          ]);
          if (cancelled) {
            return;
          }
          setSimSettings(simSettingsData);
          setOrderFlowConfig(orderFlowConfigData);
          setOrderFlowSnapshots(orderFlowSnapshotsData);
          flushPartialFailures();
          setSimConnectionState(partialFailures.length === 0 ? 'connected' : 'disconnected');
          return;
        }

        if (currentTab === 'counterfactual') {
          const counterfactualRowsData = await loadOptional(
            'Counterfactual',
            () => fetchSimulationCounterfactual(token, 20),
            [] as SimulationCounterfactualRow[]
          );
          if (cancelled) {
            return;
          }
          setCounterfactualData(counterfactualRowsData);
          flushPartialFailures();
          setSimConnectionState(partialFailures.length === 0 ? 'connected' : 'disconnected');
          return;
        }

        if (currentTab === 'dry-run') {
          const [dryRunAnalyticsData, auditAnalyticsData] = await Promise.all([
            loadOptional(
              'Dry-Run Analytics',
              () => fetchSimulationDryRunAnalytics(token, 20),
              { metrics: {}, items: [] } as { metrics: SimulationDryRunMetrics; items: SimulationDryRunRow[] }
            ),
            loadOptional(
              'Audit Analytics',
              () => fetchSimulationAuditAnalytics(token, 20),
              { summary: {}, items: [] } as { summary: Record<string, number>; items: SimulationAuditRow[] }
            )
          ]);
          if (cancelled) {
            return;
          }
          setDryRunAnalytics(dryRunAnalyticsData);
          setAuditAnalytics(auditAnalyticsData);
          flushPartialFailures();
          setSimConnectionState(partialFailures.length === 0 ? 'connected' : 'disconnected');
          return;
        }

        if (currentTab === 'sim-runs') {
          setSimConnectionState('connected');
          return;
        }

        if (cancelled) {
          return;
        }
      } catch (err) {
        if (cancelled) {
          return;
        }
        setError(err instanceof Error ? err.message : l('Failed to load Simulation Console', '加载 Simulation Console 失败'));
        setSimConnectionState('disconnected');
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [routeTab, token]);

  useEffect(() => {
    if (!token || activeTab !== 'overview' || loading) {
      return;
    }
    let cancelled = false;
    const loadAuditSummary = async () => {
      try {
        const nextAuditAnalytics = await fetchSimulationAuditAnalytics(token, 20);
        if (!cancelled) {
          setAuditAnalytics(nextAuditAnalytics);
        }
      } catch (_error) {
        void _error;
      }
    };
    void loadAuditSummary();
    return () => {
      cancelled = true;
    };
  }, [activeTab, loading, token]);

  useEffect(() => {
    if (!token) {
      return;
    }
    const activeSymbol = (activeTab === 'simulation' ? simulationForm.symbol : intentForm.symbol).trim();
    if (!activeSymbol) {
      return;
    }
    const symbolUpper = activeSymbol.toUpperCase();
    setIntentForm((prev) =>
      prev.symbol.trim().toUpperCase() === symbolUpper ? { ...prev, symbol: symbolUpper } : prev
    );
    const fallbackPrice =
      positions.find((item) => item.symbol.trim().toUpperCase() === symbolUpper)?.markPrice ?? null;
    if (fallbackPrice != null) {
      setMarketPriceSource('account.position_mark_price');
      setMarketPriceUpdatedAt(new Date().toISOString());
      setMarketConnectionState('connected');
      setSimulationForm((prev) => {
        if (prev.symbol.trim().toUpperCase() !== symbolUpper) {
          return prev;
        }
        return {
          ...prev,
          symbol: symbolUpper,
          markPrice: String(fallbackPrice),
          entryPrice: prev.entryPrice.trim() ? prev.entryPrice : String(fallbackPrice)
        };
      });
      return;
    }
    setMarketConnectionState('unknown');
  }, [activeTab, intentForm.symbol, positions, simulationForm.symbol, token]);

  useEffect(() => {
    if (
      !token ||
      loading ||
      templateSeeded ||
      simulationTemplates.length > 0 ||
      (activeTab !== 'simulation' && activeTab !== 'templates')
    ) {
      return;
    }
    let cancelled = false;
    const seedTemplates = async () => {
      setTemplateSaving(true);
      try {
        const created = await Promise.all(
          DEFAULT_SIM_TEMPLATES.map((item) => saveSimulationTemplate(token, item))
        );
        if (!cancelled) {
          setSimulationTemplates(created);
          const first = created[0];
          setTemplateDraft({
            templateId: first.template_id,
            name: first.name,
            enabled: first.enabled,
            timeoutMs: toText(first.config.timeout_ms ?? '80'),
            mcPaths: toText(first.config.mc_paths ?? '5000'),
            objective: toText(first.config.objective ?? 'min_es'),
            runMode: toText(first.config.run_mode ?? 'sync'),
            orderType: toText(first.config.suggested_order_type ?? 'LIMIT'),
            fallbackOrderType: toText(first.config.fallback_order_type ?? 'MARKET'),
            sliceCount: toText(first.config.slice_count ?? '3')
          });
          setTemplateSeeded(true);
        }
      } catch (_error) {
        if (!cancelled) {
          setTemplateSeeded(true);
        }
      } finally {
        if (!cancelled) {
          setTemplateSaving(false);
        }
      }
    };
    void seedTemplates();
    return () => {
      cancelled = true;
    };
  }, [activeTab, loading, simulationTemplates.length, templateSeeded, token]);

  useEffect(() => {
    const nextSymbolRules =
      ((orderFlowConfig?.config.symbol_overrides?.params ?? {}) as Record<string, unknown>).rules ?? {};
    const nextStrategyRules =
      ((orderFlowConfig?.config.strategy_overrides?.params ?? {}) as Record<string, unknown>).rules ?? {};
    setSymbolOverridesText(JSON.stringify(nextSymbolRules, null, 2));
    setStrategyOverridesText(JSON.stringify(nextStrategyRules, null, 2));
  }, [orderFlowConfig]);

  const setTab = (tab: ConsoleTab) => {
    setActiveTab(tab);
    const next = new URLSearchParams(location.search);
    next.set('tab', tab);
    navigate(`${location.pathname}?${next.toString()}`, { replace: true });
  };

  useEffect(() => {
    try {
      if (window.localStorage.getItem(EXIT_ENGINE_GUIDE_STORAGE_KEY) !== 'seen') {
        setRuleGuideOpen(true);
      }
    } catch (_error) {
      void _error;
      setRuleGuideOpen(true);
    }
  }, []);

  const closeRuleGuide = () => {
    try {
      window.localStorage.setItem(EXIT_ENGINE_GUIDE_STORAGE_KEY, 'seen');
    } catch (_error) {
      void _error;
    }
    setRuleGuideOpen(false);
  };

  const openTemplatesFromRuleGuide = () => {
    closeRuleGuide();
    setTab('templates');
  };

  useEffect(() => {
    if (!token) {
      return;
    }
    dispatch(setConnectionStatus({ channel: 'console', status: 'connecting' }));
    const activeSymbol = (activeTab === 'simulation' ? simulationForm.symbol : intentForm.symbol).trim().toUpperCase();
    const marketTopic = activeSymbol ? `market.price.latest-${activeSymbol}` : null;
    const topics = [
      'risk.exit.summary',
      'risk.status',
      'orders.status',
      'orders.fill',
      'orders.snapshot',
      'services.status',
      ...(marketTopic ? [marketTopic] : [])
    ];
    let handle: ReturnType<typeof subscribeWebSocket> | null = null;
    handle = subscribeWebSocket({
      name: 'ws',
      tokenProvider: () => token,
      onOpen: () => {
        dispatch(setConnectionStatus({ channel: 'console', status: 'connected' }));
        dispatch(setHeartbeat({ channel: 'console', timestamp: new Date().toISOString() }));
        handle?.send({ action: 'subscribe', topics });
      },
      onMessage: (raw) => {
        try {
          dispatch(setHeartbeat({ channel: 'console', timestamp: new Date().toISOString() }));
          const payload = JSON.parse(raw) as {
            type?: unknown;
            action?: unknown;
            topics?: unknown;
            event?: unknown;
            payload?: unknown;
          };
          if (payload.type === 'ack' && payload.action === 'subscribe' && Array.isArray(payload.topics)) {
            const normalizedTopics = payload.topics
              .map((item) => (typeof item === 'string' ? item : ''))
              .filter(Boolean);
            if (normalizedTopics.some((item) => item.startsWith('risk.') || item.startsWith('orders.'))) {
              setSimConnectionState('connected');
            }
            if (marketTopic && normalizedTopics.includes(marketTopic)) {
              setMarketConnectionState('connected');
            }
            return;
          }
          if (payload.type !== 'event' || typeof payload.event !== 'string') {
            return;
          }
          const eventName = payload.event;
          if (eventName === 'services.status') {
            const servicePayload = payload.payload as Record<string, unknown> | undefined;
            const serviceName = toText(servicePayload?.service).toLowerCase();
            const nextStatus = toText(servicePayload?.status).toLowerCase();
            if (serviceName === 'sim' || serviceName.includes('sim')) {
              setSimConnectionState(nextStatus === 'online' ? 'connected' : 'disconnected');
            }
            if (serviceName === 'market_data' || serviceName.includes('market')) {
              setMarketConnectionState(nextStatus === 'online' ? 'connected' : 'disconnected');
            }
            return;
          }
          if (eventName === 'risk.exit.summary' && payload.payload && typeof payload.payload === 'object') {
            setSummary(normalizeExitEngineSummary(payload.payload));
          }
          if (eventName.startsWith('risk.') || eventName.startsWith('orders.')) {
            setSimConnectionState('connected');
            if (activeTab === 'sim-runs' || activeTab === 'simulation') {
              setSimRunsEventRevision((prev) => prev + 1);
            }
            return;
          }
          if (eventName.startsWith('market.price.latest-')) {
            setMarketConnectionState('connected');
            if (!marketTopic || eventName !== marketTopic) {
              return;
            }
            const pricePayload = payload.payload as Record<string, unknown> | undefined;
            const marketPrice =
              toFiniteNumber(pricePayload?.price) ??
              toFiniteNumber(pricePayload?.last) ??
              toFiniteNumber(pricePayload?.close) ??
              toFiniteNumber(pricePayload?.mid_price) ??
              toFiniteNumber(pricePayload?.midPrice) ??
              toFiniteNumber(pricePayload?.ask) ??
              toFiniteNumber(pricePayload?.bid);
            if (marketPrice == null) {
              return;
            }
          setMarketPriceSource('market_data.latest_price_ws');
            setMarketPriceUpdatedAt(new Date().toISOString());
            setSimulationForm((prev) =>
              prev.symbol.trim().toUpperCase() === activeSymbol
                ? {
                    ...prev,
                    markPrice: String(marketPrice),
                    entryPrice: prev.entryPrice.trim() ? prev.entryPrice : String(marketPrice)
                  }
                : prev
            );
          }
        } catch (_error) {
          void _error;
        }
      },
      onError: () => {
        dispatch(setConnectionStatus({ channel: 'console', status: 'disconnected' }));
        setSimConnectionState('disconnected');
        setMarketConnectionState('disconnected');
      },
      onClose: () => {
        dispatch(setConnectionStatus({ channel: 'console', status: 'disconnected' }));
        setSimConnectionState('disconnected');
        setMarketConnectionState('disconnected');
      }
    });
    return () => {
      if (handle?.isOpen()) {
        handle.send({ action: 'unsubscribe', topics });
      }
      dispatch(setConnectionStatus({ channel: 'console', status: 'disconnected' }));
      handle?.dispose();
    };
  }, [activeTab, dispatch, intentForm.symbol, simulationForm.symbol, token]);

  useEffect(() => {
    if (!token || marketConnectionState !== 'unknown') {
      return;
    }
    const symbol = (activeTab === 'simulation' ? simulationForm.symbol : intentForm.symbol).trim().toUpperCase();
    if (!symbol) {
      setMarketConnectionState('disconnected');
      return;
    }
    let cancelled = false;
    const probeMarket = async () => {
      try {
        const priceSnapshot = await fetchLatestPrice(token, symbol);
        if (cancelled) {
          return;
        }
        const marketPrice =
          priceSnapshot?.last ?? priceSnapshot?.midPrice ?? priceSnapshot?.ask ?? priceSnapshot?.bid ?? null;
        if (marketPrice != null) {
          setMarketConnectionState('connected');
          setMarketPriceSource('market_data.latest_price');
          setMarketPriceUpdatedAt(new Date().toISOString());
          return;
        }
      } catch (_error) {
        void _error;
      }
      if (!cancelled) {
        setMarketConnectionState('disconnected');
      }
    };
    void probeMarket();
    return () => {
      cancelled = true;
    };
  }, [activeTab, intentForm.symbol, marketConnectionState, simulationForm.symbol, token]);

  const stats = useMemo(() => {
    const dryRunIntents = summary.intents.filter((item) => isDryRunIntent(item));
    const executedIntents = summary.intents.filter((item) => hasExecutedOrder(item));
    const execPlanReady = summary.intents.filter((item) => Boolean(item.exec_plan_id));
    return {
      activeSymbols: summary.items.length,
      exitTemplates: exitTemplates.length,
      simulationTemplates: simulationTemplates.length,
      dryRunIntents: dryRunIntents.length,
      executedIntents: executedIntents.length,
      execPlanReady: execPlanReady.length
    };
  }, [exitTemplates.length, simulationTemplates.length, summary.intents, summary.items.length]);

  const comparisonRows = useMemo(() => {
    return summary.intents
      .slice()
      .reverse()
      .slice(0, 12)
      .map((intent) => {
        const simulation = intent.simulation ?? {};
        const summaryPayload =
          simulation && typeof simulation === 'object'
            ? ((simulation as Record<string, unknown>).summary as Record<string, unknown> | undefined)
            : undefined;
        return {
          id: intent.id,
          symbol: intent.symbol ?? '-',
          timestamp: intent.timestamp,
          decisionTraceId: intent.decision_trace_id ?? '-',
          simRunId:
            simulation && typeof simulation === 'object'
              ? toText((simulation as Record<string, unknown>).sim_run_id) || '-'
              : '-',
          execPlanId: intent.exec_plan_id ?? '-',
          dryRun: isDryRunIntent(intent),
          orderStatus:
            intent.order && typeof intent.order === 'object'
              ? toText((intent.order as Record<string, unknown>).status) || 'Submitted'
              : 'Not Submitted',
          expectedValue: summaryPayload ? toText(summaryPayload.ev_pnl ?? summaryPayload.expected_value ?? '-') : '-',
          lossProb: summaryPayload ? toText(summaryPayload.p_loss ?? '-') : '-'
        };
      });
  }, [summary.intents]);

  const symbolOptions = useMemo(() => {
    return Array.from(
      new Set(
        [
          ...positionSymbols,
          ...summary.items.map((item) => item.symbol),
          ...summary.orders.map((item) => toText(item.symbol)),
          ...summary.intents.map((item) => toText(item.symbol))
        ]
          .map((item) => item.trim().toUpperCase())
          .filter(Boolean)
      )
    ).slice(0, 30);
  }, [positionSymbols, summary.items, summary.orders, summary.intents]);

  const currentMode = deriveExecutionMode(simSettings);

  const latestSimulationSummary = useMemo(() => {
    const source = latestRunResult?.result ?? latestEstimate;
    if (!source) {
      return null;
    }
    const summaryPayload = source.summary ?? {};
    const plan =
      (source.recommendations?.suggested_exec_plan as Record<string, unknown> | undefined) ?? {};
    return {
      simRunId: source.sim_run_id,
      execPlanId: source.exec_plan_id ?? null,
      ev: summaryPayload.ev_pnl ?? summaryPayload.expected_value ?? null,
      pLoss: summaryPayload.p_loss ?? null,
      var95: summaryPayload.var_95 ?? summaryPayload.var ?? null,
      es95: summaryPayload.es_95 ?? summaryPayload.es ?? null,
      fillProb: summaryPayload.fill_prob_30s ?? summaryPayload.fill_prob ?? null,
      expectedSlippage: summaryPayload.expected_slippage ?? null,
      urgency: source.recommendations?.exit_urgency ?? null,
      orderType: plan.order_type ?? null,
      slices: plan.slices ?? null,
      sliceInterval: plan.slice_interval_s ?? null,
      limitOffset: plan.limit_offset_ticks ?? null,
      fallbackType:
        plan.fallback && typeof plan.fallback === 'object'
          ? (plan.fallback as Record<string, unknown>).order_type ?? null
          : null,
      status: latestRunResult?.status ?? source.status
    };
  }, [latestEstimate, latestRunResult]);

  const configNodes = useMemo(() => orderFlowConfig?.config ?? {}, [orderFlowConfig]);
  const simEstimateParams = useMemo(
    () => (configNodes.sim_estimate?.params ?? {}) as Record<string, unknown>,
    [configNodes]
  );
  const riskGateParams = useMemo(
    () => (configNodes.risk_gate?.params ?? {}) as Record<string, unknown>,
    [configNodes]
  );
  const planBuilderParams = useMemo(
    () => (configNodes.plan_builder?.params ?? {}) as Record<string, unknown>,
    [configNodes]
  );
  const ordersEmitParams = useMemo(
    () => (configNodes.orders_emit?.params ?? {}) as Record<string, unknown>,
    [configNodes]
  );
  const auditTraceParams = useMemo(
    () => (configNodes.audit_trace?.params ?? {}) as Record<string, unknown>,
    [configNodes]
  );
  const featureFlagsParams = useMemo(
    () => (configNodes.feature_flags?.params ?? {}) as Record<string, unknown>,
    [configNodes]
  );

  const flowPreview = useMemo(() => {
    const latest = latestIntent;
    const simulation =
      latest?.simulation && typeof latest.simulation === 'object'
        ? (latest.simulation as Record<string, unknown>)
        : null;
    const simSummary =
      simulation?.summary && typeof simulation.summary === 'object'
        ? (simulation.summary as Record<string, unknown>)
        : null;
    const pLossValue =
      typeof simSummary?.p_loss === 'number'
        ? simSummary.p_loss
        : Number(simSummary?.p_loss ?? NaN);
    const pLoss = Number.isFinite(pLossValue) ? pLossValue : null;
    const scenarioMatrix = [
      {
        name: 'sim_timeout',
        outcome: 'Simulation -> timeout/degraded -> fallback current order flow',
        active: simulation?.status === 'timeout' || simulation?.status === 'degraded'
      },
      {
        name: 'p_loss_breach',
        outcome: 'Risk Gate raises urgency / tighter fallback',
        active: pLoss !== null && pLoss > 0.25
      },
      {
        name: 'cooldown_hit',
        outcome: 'Risk Gate blocks downstream orders emit',
        active: Boolean(latest?.metadata && (latest.metadata as Record<string, unknown>).cooldown_hit)
      },
      {
        name: 'reduce_only',
        outcome: 'Orders Emit constrained to reduce-only payload',
        active: Boolean(latest?.metadata && (latest.metadata as Record<string, unknown>).reduce_only)
      },
      {
        name: 'orders_reject',
        outcome: 'Orders reject -> fallback chain recorded in audit',
        active:
          Boolean(
            latest?.order &&
              typeof latest.order === 'object' &&
              toText((latest.order as Record<string, unknown>).status).toLowerCase() === 'rejected'
          )
      }
    ];
    const highlightedStage =
      currentMode === 'dry-run'
        ? 'Audit Trace'
        : latest?.order
          ? 'Orders Emit'
          : simulation
            ? 'Simulation'
            : 'Risk Gate';
    return {
      highlightedStage,
      scenarioMatrix
    };
  }, [currentMode, latestIntent]);

  const executionPlanPreview = useMemo(() => {
    const suggestedPlan =
      (latestEstimate?.recommendations?.suggested_exec_plan as Record<string, unknown> | undefined) ?? {};
    return {
      runMode: toConfigText(simEstimateParams.run_mode, 'sync'),
      timeoutMs: toConfigText(simEstimateParams.timeout_ms, '80'),
      mcPaths: toConfigText(simEstimateParams.mc_paths, '5000'),
      slices: toText(suggestedPlan.slices ?? planBuilderParams.slices ?? '-'),
      sliceInterval: toText(suggestedPlan.slice_interval_s ?? planBuilderParams.slice_interval_s ?? '-'),
      orderType: toText(suggestedPlan.order_type ?? '-'),
      limitOffset: toText(suggestedPlan.limit_offset_ticks ?? planBuilderParams.limit_offset_ticks ?? '-'),
      fallback:
        toText(
          (
            ((suggestedPlan.fallback as Record<string, unknown> | undefined)?.order_type) ??
            planBuilderParams.fallback_order_type ??
            '-'
          )
        ),
      tif: toText(ordersEmitParams.tif ?? '-'),
      maxSlippage: toText(ordersEmitParams.max_slippage ?? '-')
    };
  }, [latestEstimate, ordersEmitParams, planBuilderParams, simEstimateParams]);

  const dryRunPerformance = useMemo(() => {
    return {
      deltaExpectedPnl: dryRunAnalytics.metrics.delta_expected_pnl ?? null,
      deltaExpectedSlippage: dryRunAnalytics.metrics.delta_expected_slippage ?? null,
      fillProbGap: dryRunAnalytics.metrics.fill_prob_gap ?? null,
      riskReductionScore: dryRunAnalytics.metrics.risk_reduction_score ?? null,
      wouldUseMarketFallbackCount: dryRunAnalytics.metrics.would_use_market_fallback ?? 0,
      wouldReduceCount: dryRunAnalytics.metrics.would_reduce ?? 0,
      wouldBlockCount: dryRunAnalytics.metrics.would_block ?? 0,
      wouldAccelerateExitCount: dryRunAnalytics.metrics.would_accelerate_exit ?? 0
    };
  }, [dryRunAnalytics.metrics]);

  const pathReplayRows = useMemo(() => {
    const latest = latestIntent;
    const simulation =
      latest?.simulation && typeof latest.simulation === 'object'
        ? (latest.simulation as Record<string, unknown>)
        : null;
    const simSummary =
      simulation?.summary && typeof simulation.summary === 'object'
        ? (simulation.summary as Record<string, unknown>)
        : null;
    const suggestedPlan =
      simulation?.recommendations &&
      typeof simulation.recommendations === 'object' &&
      (simulation.recommendations as Record<string, unknown>).suggested_exec_plan &&
      typeof (simulation.recommendations as Record<string, unknown>).suggested_exec_plan === 'object'
        ? ((simulation.recommendations as Record<string, unknown>).suggested_exec_plan as Record<string, unknown>)
        : null;
    return [
      {
        stage: 'Intent Ingest',
        status: latest ? 'hit' : 'idle',
        input: latest
          ? `${latest.symbol ?? '-'} / ${latest.side ?? '-'} / qty=${toText(latest.quantity ?? '-')}`
          : '-',
        output: latest ? `strategy_id=${toText(latest.strategy_id ?? '-')}` : '-'
      },
      {
        stage: 'Risk Gate',
        status: latest ? 'hit' : 'idle',
        input: `cooldown=${toText(riskGateParams.cooldown_seconds ?? '-')}, reduce_only=${toText(riskGateParams.reduce_only ?? '-')}`,
        output: latest ? l('Risk evaluation completed; continuing to the next stage', '已完成风控判定，进入后续阶段') : '-'
      },
      {
        stage: 'Sim Estimate',
        status: simulation ? 'hit' : 'idle',
        input: `timeout=${toText(simEstimateParams.timeout_ms ?? '-')}, mc_paths=${toText(simEstimateParams.mc_paths ?? '-')}`,
        output: simulation
          ? `P(loss)=${toText(simSummary?.p_loss ?? '-')}, urgency=${toText((simulation.recommendations as Record<string, unknown> | undefined)?.exit_urgency ?? '-')}`
          : '-'
      },
      {
        stage: 'Plan Builder',
        status: latest?.exec_plan_id ? 'hit' : 'idle',
        input: `slices=${toText(planBuilderParams.slices ?? '-')}, limit_offset=${toText(planBuilderParams.limit_offset_ticks ?? '-')}`,
        output: latest?.exec_plan_id
          ? `order_type=${toText(suggestedPlan?.order_type ?? '-')}, fallback=${toText((((suggestedPlan?.fallback as Record<string, unknown> | undefined)?.order_type) ?? '-'))}`
          : '-'
      },
      {
        stage: 'Orders Emit',
        status: latest?.order ? 'executed' : currentMode === 'dry-run' ? 'dry-run' : 'idle',
        input: `tif=${toText(ordersEmitParams.tif ?? '-')}, retry=${toText(ordersEmitParams.retry_count ?? '-')}`,
        output:
          latest?.order && typeof latest.order === 'object'
            ? `status=${toText((latest.order as Record<string, unknown>).status ?? 'submitted')}`
            : currentMode === 'dry-run'
              ? 'dry-run skip submit'
              : '-'
      },
      {
        stage: 'Audit Trace',
        status: latest ? 'hit' : 'idle',
        input: `sample_rate=${toText(auditTraceParams.sample_rate ?? '-')}`,
        output: latest ? l('Audit sample recorded for later experiment comparison', '已记录审计样本，可用于后续实验对比') : '-'
      }
    ];
  }, [
    auditTraceParams.sample_rate,
    currentMode,
    latestIntent,
    ordersEmitParams.retry_count,
    ordersEmitParams.tif,
    planBuilderParams.limit_offset_ticks,
    planBuilderParams.slices,
    riskGateParams.cooldown_seconds,
    riskGateParams.reduce_only,
    simEstimateParams.mc_paths,
    simEstimateParams.timeout_ms
  ]);

  const counterfactualRows = useMemo(() => {
    return counterfactualData.map((row) => ({
      id: row.id,
      symbol: row.symbol ?? '-',
      deltaExpectedPnl: row.delta_expected_pnl ?? null,
      deltaExpectedSlippage: row.delta_expected_slippage ?? null,
      deltaFillProb: row.delta_fill_prob ?? null,
      wouldUseMarketFallback: Boolean(row.market_fallback),
      decisionTraceId: row.decision_trace_id ?? '-'
    }));
  }, [counterfactualData]);

  const simRunsRows = useMemo(() => {
    const byId = new Map<
      string,
      {
        simRunId: string;
        status: string;
        decisionTraceId: string;
        symbol: string;
        strategyId: string;
        execPlanId: string;
        pLoss: string;
        ev: string;
        source: string;
        createdAt?: string;
      }
    >();
    for (const run of simulationRuns) {
      byId.set(run.sim_run_id, {
        simRunId: run.sim_run_id,
        status: run.status,
        decisionTraceId: '-',
        symbol: '-',
        strategyId: '-',
        execPlanId: '-',
        pLoss: '-',
        ev: '-',
        source: 'sim_service',
        createdAt: run.created_at
      });
    }
    for (const run of simulationRunDetails) {
      const simSummary = run.result?.summary ?? {};
      byId.set(run.sim_run_id, {
        simRunId: run.sim_run_id,
        status: run.status,
        decisionTraceId: run.decision_trace_id ?? '-',
        symbol: toText((run.trade_candidate as Record<string, unknown> | undefined)?.symbol ?? '-'),
        strategyId: toText((run.trade_candidate as Record<string, unknown> | undefined)?.strategy_id ?? '-'),
        execPlanId: run.exec_plan_id ?? run.result?.exec_plan_id ?? '-',
        pLoss: toText(simSummary.p_loss ?? '-'),
        ev: toText(simSummary.ev_pnl ?? simSummary.expected_value ?? '-'),
        source: 'sim_service_detail',
        createdAt: run.created_at
      });
    }
    return Array.from(byId.values()).slice(0, 50);
  }, [simulationRunDetails, simulationRuns]);

  const filteredSimRunsRows = useMemo(() => {
    return simRunsRows;
  }, [simRunsRows]);

  const filteredStrategyRuntimeRows = useMemo(() => {
    const runFilter = simRunsIdFilter.trim().toLowerCase();
    const traceFilter = simRunsDecisionTraceFilter.trim().toLowerCase();
    return strategyRuntimeRuns.filter((row) => {
      if (runFilter) {
        const runId = toText(row.simRunId ?? row.id).toLowerCase();
        if (!runId.includes(runFilter)) {
          return false;
        }
      }
      if (traceFilter) {
        const traceId = toText(row.decisionTraceId ?? '').toLowerCase();
        if (!traceId.includes(traceFilter)) {
          return false;
        }
      }
      return true;
    });
  }, [simRunsDecisionTraceFilter, simRunsIdFilter, strategyRuntimeRuns]);

  useEffect(() => {
    if (!token || activeTab !== 'sim-runs') {
      return;
    }
    let cancelled = false;
    const loadFilteredRuns = async () => {
      setSimRunsRefreshing(true);
      const now = new Date();
      const from =
        simRunsTimeRange === 'all'
          ? undefined
          : simRunsTimeRange === '1h'
            ? new Date(now.getTime() - 60 * 60 * 1000)
            : simRunsTimeRange === '24h'
              ? new Date(now.getTime() - 24 * 60 * 60 * 1000)
              : new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      try {
        const query = {
          limit: 50,
          sim_run_id: simRunsIdFilter.trim() || undefined,
          decision_trace_id: simRunsDecisionTraceFilter.trim() || undefined,
          status: simRunsStatusFilter === 'all' ? undefined : simRunsStatusFilter,
          symbol: simRunsSymbolFilter.trim().toUpperCase() || undefined,
          strategy_id: simRunsStrategyFilter.trim() || undefined,
          created_from: from ? toSqlDateTime(from) : undefined
        };
        const [runs, details, strategyRuntime] = await Promise.all([
          listSimulationRuns(token, query),
          listSimulationRunDetails(token, query),
          listStrategyRuntimeSimulationRuns(token, {
            limit: 50,
            symbol: simRunsSymbolFilter.trim().toUpperCase() || undefined,
            strategy: simRunsStrategyFilter.trim() || undefined,
            status: simRunsStatusFilter === 'all' ? undefined : simRunsStatusFilter
          })
        ]);
        if (!cancelled) {
          setSimulationRuns(runs);
          setSimulationRunDetails(details);
          setStrategyRuntimeRuns(strategyRuntime.items);
          setStrategyRuntimeRunsMeta(strategyRuntime);
        }
      } catch (_error) {
        void _error;
      } finally {
        if (!cancelled) {
          setSimRunsRefreshing(false);
        }
      }
    };
    void loadFilteredRuns();
    return () => {
      cancelled = true;
    };
  }, [
    simRunsDecisionTraceFilter,
    simRunsIdFilter,
    simRunsStatusFilter,
    simRunsStrategyFilter,
    simRunsSymbolFilter,
    simRunsTimeRange,
    activeTab,
    token,
    simRunsEventRevision
  ]);

  const selectedSimRunDetail = useMemo(() => {
    const targetId = selectedSimRunId ?? filteredSimRunsRows[0]?.simRunId ?? null;
    if (!targetId) {
      return null;
    }
    const detail = simulationRunDetails.find((item) => item.sim_run_id === targetId);
    const row = filteredSimRunsRows.find((item) => item.simRunId === targetId);
    return { detail, row };
  }, [filteredSimRunsRows, selectedSimRunId, simulationRunDetails]);

  const selectedStrategyRuntimeRun = useMemo(() => {
    const targetId = selectedSimRunId ?? filteredStrategyRuntimeRows[0]?.simRunId ?? filteredStrategyRuntimeRows[0]?.id ?? null;
    if (!targetId) {
      return null;
    }
    return (
      filteredStrategyRuntimeRows.find((row) => row.simRunId === targetId || row.id === targetId) ??
      filteredStrategyRuntimeRows[0] ??
      null
    );
  }, [filteredStrategyRuntimeRows, selectedSimRunId]);

  const selectedFlowStageDetail = useMemo(() => {
    if (!selectedFlowStage) {
      return null;
    }
    const replayMap = new Map(pathReplayRows.map((row) => [row.stage, row]));
    const stageName =
      FLOW_STAGES.find((item) => item.key === selectedFlowStage)?.label ?? 'Intent Ingest';
    const replay = replayMap.get(stageName);
    const nodeParams = ((orderFlowConfig?.config[selectedFlowStage]?.params ?? {}) as Record<string, unknown>);
    return {
      stageName,
      replay,
      params: nodeParams
    };
  }, [orderFlowConfig?.config, pathReplayRows, selectedFlowStage]);

  useEffect(() => {
    if (!selectedFlowStageDetail) {
      setNodeParamsDraftText('{}');
      setNodeParamsDraftError(null);
      return;
    }
    setNodeParamsDraftText(JSON.stringify(selectedFlowStageDetail.params ?? {}, null, 2));
    setNodeParamsDraftError(null);
  }, [selectedFlowStageDetail]);

  const displayedScenarioMatrix = (
    (orderFlowDryRun?.scenario_matrix as Array<{ name: string; active?: boolean; outcome?: unknown }> | undefined) ??
    flowPreview.scenarioMatrix
  );

  const displayedPathReplay = (
    (orderFlowDryRun?.path_replay as Array<{
      stage: string;
      status: unknown;
      input: unknown;
      output: unknown;
    }> | undefined) ?? pathReplayRows
  );

  const nodeParamsDraftRows = useMemo(() => {
    const lines = nodeParamsDraftText.split('\n').length;
    return Math.max(12, Math.min(lines + 2, 28));
  }, [nodeParamsDraftText]);

  const orderFlowExperiment = useMemo(() => {
    const report =
      orderFlowDryRun?.experiment_report && typeof orderFlowDryRun.experiment_report === 'object'
        ? (orderFlowDryRun.experiment_report as Record<string, unknown>)
        : null;
    const summaryPayload =
      report?.summary && typeof report.summary === 'object'
        ? (report.summary as Record<string, unknown>)
        : null;
    const evidencePayload =
      report?.evidence && typeof report.evidence === 'object'
        ? (report.evidence as Record<string, unknown>)
        : null;
    const scenarioResults = Array.isArray(report?.scenario_results)
      ? (report?.scenario_results as Array<Record<string, unknown>>)
      : [];
    const distributions =
      report?.distributions && typeof report.distributions === 'object'
        ? (report.distributions as Record<string, unknown>)
        : {};
    const expectedPnlDistribution = Array.isArray(distributions.expected_pnl)
      ? (distributions.expected_pnl as Array<Record<string, unknown>>)
      : [];
    const pLossDistribution = Array.isArray(distributions.p_loss)
      ? (distributions.p_loss as Array<Record<string, unknown>>)
      : [];
    const recommendations = Array.isArray(report?.recommendations)
      ? report.recommendations.map((item) => toText(item)).filter(Boolean)
      : [];
    const relatedDryRunRows = dryRunAnalytics.items.filter(
      (item) =>
        item.symbol?.trim().toUpperCase() === intentForm.symbol.trim().toUpperCase() &&
        toText(item.mode).toLowerCase().includes('dry')
    );
    const relatedCounterfactualRows = counterfactualData.filter(
      (item) => item.symbol?.trim().toUpperCase() === intentForm.symbol.trim().toUpperCase()
    );
    const relatedSimRuns = simulationRunDetails.filter(
      (item) =>
        toText((item.trade_candidate as Record<string, unknown> | undefined)?.symbol).trim().toUpperCase() ===
        intentForm.symbol.trim().toUpperCase()
    );
    return {
      title: toText(report?.title || l('Order Flow Parameter Experiment Report', 'Order Flow 参数实验报告')),
      sampleSize: toFiniteNumber(report?.sample_size) ?? 0,
      summary: summaryPayload,
      evidence: evidencePayload,
      scenarioResults,
      expectedPnlDistribution,
      pLossDistribution,
      recommendations,
      relatedDryRunRows,
      relatedCounterfactualRows,
      relatedSimRuns
    };
  }, [counterfactualData, dryRunAnalytics.items, intentForm.symbol, orderFlowDryRun, simulationRunDetails]);

  const experimentRows = useMemo(() => {
    const currentRows = orderFlowReports.map((row) => ({
      id: `report-${row.report_id}`,
      reportId: row.report_id,
      source: l('Parameter experiment report', '参数实验报告'),
      scenario: `${toText(row.symbol ?? '-')}/${toText(row.side ?? '-')}`,
      parameters: [
        l(`Strategy: ${toText(row.strategy_id ?? '-')}`, `策略: ${toText(row.strategy_id ?? '-')}`),
        l(`Scenario: ${toText(row.scenario_preset ?? 'none')}`, `场景: ${toText(row.scenario_preset ?? 'none')}`),
        l(`Quantity: ${toText(row.quantity ?? '-')}`, `数量: ${toText(row.quantity ?? '-')}`)
      ],
      expectedPnl: toFiniteNumber(row.expected_pnl_mean),
      pLoss: toFiniteNumber(row.p_loss_mean),
      quality: toFiniteNumber(row.fill_probability_mean),
      suggestion: toText(row.recommended_action ?? '-'),
      updatedAt: row.evaluated_at ?? '',
      scenarioKey: toText(row.scenario_preset ?? ''),
      sourceHint: l('Complete experiment report that can be reopened after refresh', '可刷新后重新打开的完整实验报告')
    }));
    const simRows = simulationRunDetails.slice(0, 20).map((item) => {
      const summaryPayload = item.result?.summary ?? {};
      const plan =
        (item.result?.recommendations?.suggested_exec_plan as Record<string, unknown> | undefined) ?? {};
      return {
        id: `sim-${item.sim_run_id}`,
        source: l('Historical simulation', '历史仿真'),
        scenario: toText((item.trade_candidate as Record<string, unknown> | undefined)?.symbol ?? '-') || 'Sim Run',
        parameters: [
          l(`Order Type: current ${executionPlanPreview.orderType} -> sample ${toText(plan.order_type ?? '-')}`, `Order Type: 当前 ${executionPlanPreview.orderType} -> 样本 ${toText(plan.order_type ?? '-')}`),
          l(`Slices: current ${executionPlanPreview.slices} -> sample ${toText(plan.slices ?? '-')}`, `Slices: 当前 ${executionPlanPreview.slices} -> 样本 ${toText(plan.slices ?? '-')}`),
          l(`Offset: current ${executionPlanPreview.limitOffset} -> sample ${toText(plan.limit_offset_ticks ?? '-')}`, `Offset: 当前 ${executionPlanPreview.limitOffset} -> 样本 ${toText(plan.limit_offset_ticks ?? '-')}`)
        ],
        expectedPnl: toFiniteNumber(summaryPayload.ev_pnl ?? summaryPayload.expected_value),
        pLoss: toFiniteNumber(summaryPayload.p_loss),
        quality: toFiniteNumber(summaryPayload.fill_prob_30s ?? summaryPayload.fill_prob),
        suggestion: toText(item.result?.recommendations?.exit_urgency ?? item.status),
        updatedAt: item.updated_at ?? item.created_at ?? '',
        scenarioKey: '',
        sourceHint: l('A sample produced by a historical single simulation run', '历史上单次仿真服务输出的样本'),
        reportId: ''
      };
    });
    const counterRows = counterfactualData.slice(0, 20).map((item) => ({
      id: `counter-${item.id}`,
      source: l('Counterfactual sample', '反事实样本'),
      scenario: toText(item.symbol || '-'),
      parameters: [
        l(`Fallback: current ${executionPlanPreview.fallback} -> sample ${item.market_fallback ? 'MARKET' : 'LIMIT'}`, `Fallback: 当前 ${executionPlanPreview.fallback} -> 样本 ${item.market_fallback ? 'MARKET' : 'LIMIT'}`),
        l(`Fill-rate change: ${formatPercent(item.delta_fill_prob ?? null)}`, `成交率变化: ${formatPercent(item.delta_fill_prob ?? null)}`),
        l(`Performance change: ${formatMetric(item.delta_expected_pnl ?? null)}`, `绩效变化: ${formatMetric(item.delta_expected_pnl ?? null)}`)
      ],
      expectedPnl: toFiniteNumber(item.delta_expected_pnl),
      pLoss: null,
      quality: toFiniteNumber(item.delta_fill_prob),
      suggestion: item.market_fallback ? l('Evaluate a faster exit', '建议评估更快退出') : l('Keep the current execution flow', '建议保留当前执行链'),
      updatedAt: toText(item.created_at ?? ''),
      scenarioKey: item.market_fallback ? 'orders_reject' : '',
      sourceHint: l('Alternative comparison based on observed samples', '基于已发生样本做的替代方案对比'),
      reportId: ''
    }));
    const dryRunRows = dryRunAnalytics.items.slice(0, 20).map((item) => ({
      id: `dry-${item.decision_trace_id}-${item.sim_run_id}`,
      source: l('Historical execution observation', '历史执行观察'),
      scenario: item.symbol,
      parameters: [
        l(`Mode: ${toText(item.mode || '-')}`, `模式: ${toText(item.mode || '-')}`),
        l(`Order status: ${toText(item.order_status || '-')}`, `订单状态: ${toText(item.order_status || '-')}`),
        `P(loss): ${formatPercent(item.p_loss ?? null)}`
      ],
      expectedPnl: toFiniteNumber(item.expected_value),
      pLoss: toFiniteNumber(item.p_loss),
      quality: null,
      suggestion: toFiniteNumber(item.p_loss) !== null && Number(item.p_loss) > 0.25 ? l('Reduce risk exposure', '建议降低风险暴露') : l('Continue observing', '建议继续观察'),
      updatedAt: toText(item.time ?? ''),
      scenarioKey: '',
      sourceHint: l('Summary derived from historical dry-run or execution observations', '历史 dry-run 或执行观察形成的摘要'),
      reportId: ''
    }));
    const rows = [...currentRows, ...simRows, ...counterRows, ...dryRunRows];
    const sorted = rows.slice().sort((left, right) => {
      const multiplier = experimentSort.direction === 'asc' ? 1 : -1;
      switch (experimentSort.key) {
        case 'source':
          return left.source.localeCompare(right.source) * multiplier;
        case 'scenario':
          return left.scenario.localeCompare(right.scenario) * multiplier;
        case 'expectedPnl':
          return ((left.expectedPnl ?? Number.NEGATIVE_INFINITY) - (right.expectedPnl ?? Number.NEGATIVE_INFINITY)) * multiplier;
        case 'pLoss':
          return ((left.pLoss ?? Number.NEGATIVE_INFINITY) - (right.pLoss ?? Number.NEGATIVE_INFINITY)) * multiplier;
        case 'quality':
          return ((left.quality ?? Number.NEGATIVE_INFINITY) - (right.quality ?? Number.NEGATIVE_INFINITY)) * multiplier;
        case 'updatedAt':
        default:
          return left.updatedAt.localeCompare(right.updatedAt) * multiplier;
      }
    });
    return sorted;
  }, [
    counterfactualData,
    dryRunAnalytics.items,
    executionPlanPreview.fallback,
    executionPlanPreview.limitOffset,
    executionPlanPreview.orderType,
    executionPlanPreview.slices,
    experimentSort.direction,
    experimentSort.key,
    orderFlowReports,
    simulationRunDetails
  ]);

  const experimentPageSize = 5;
  const experimentPageCount = Math.max(1, Math.ceil(experimentRows.length / experimentPageSize));
  const pagedExperimentRows = useMemo(() => {
    const safePage = Math.max(1, Math.min(experimentPage, experimentPageCount));
    const start = (safePage - 1) * experimentPageSize;
    return experimentRows.slice(start, start + experimentPageSize);
  }, [experimentPage, experimentPageCount, experimentRows]);

  useEffect(() => {
    setExperimentPage(1);
  }, [experimentSort.direction, experimentSort.key, orderFlowDryRun?.evaluated_at]);

  const handleSimSettingToggle = async (
    patch: Partial<Pick<RiskSimSettingsPayload, 'execution_mode' | 'enabled' | 'dry_run'>>
  ) => {
    if (!token) {
      return;
    }
    setSimSettingsSaving(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const next = await updateRiskSimSettings(token, patch);
      setSimSettings(next);
      const refreshed = await fetchExitEngineSummary(token, { limit: 120, includeDetails: true });
      setSummary(refreshed);
      setSuccessMessage(l(`Execution mode updated to ${next.execution_mode ?? next.effective_mode}`, `执行模式已更新为 ${next.execution_mode ?? next.effective_mode}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : l('Failed to update Simulation settings', '更新 Simulation 开关失败'));
    } finally {
      setSimSettingsSaving(false);
    }
  };

  const updateOrderFlowNodeParam = (nodeKey: string, paramKey: string, value: unknown) => {
    setOrderFlowConfig((prev) => {
      if (!prev) {
        return prev;
      }
      const currentNode = prev.config[nodeKey] ?? { params: {} };
      return {
        ...prev,
        config: {
          ...prev.config,
          [nodeKey]: {
            ...currentNode,
            params: {
              ...currentNode.params,
              [paramKey]: value
            }
          }
        }
      };
    });
  };

  const replaceOrderFlowNodeParams = (nodeKey: string, params: Record<string, unknown>) => {
    setOrderFlowConfig((prev) => {
      if (!prev) {
        return prev;
      }
      const currentNode = prev.config[nodeKey] ?? { params: {} };
      return {
        ...prev,
        config: {
          ...prev.config,
          [nodeKey]: {
            ...currentNode,
            params
          }
        }
      };
    });
  };

  const applyRecommendedParams = (scenarioKey?: string, verdict?: string) => {
    const signal = `${scenarioKey ?? ''} ${verdict ?? ''}`.toLowerCase();
    if (signal.includes('cooldown') || signal.includes('阻断')) {
      updateOrderFlowNodeParam('risk_gate', 'cooldown_seconds', Math.max(60, Number(riskGateParams.cooldown_seconds ?? 30)));
      updateOrderFlowNodeParam('risk_gate', 'reduce_only', true);
      updateOrderFlowNodeParam('sim_estimate', 'degrade_action', 'block_on_guardrail');
      updateOrderFlowNodeParam('plan_builder', 'slices', 1);
      updateOrderFlowNodeParam('orders_emit', 'tif', 'DAY');
      return;
    }
    if (signal.includes('reject') || signal.includes('快速退出') || signal.includes('p_loss')) {
      updateOrderFlowNodeParam('sim_estimate', 'timeout_ms', 60);
      updateOrderFlowNodeParam('sim_estimate', 'degrade_action', 'fallback_market');
      updateOrderFlowNodeParam('plan_builder', 'slices', 1);
      updateOrderFlowNodeParam('plan_builder', 'limit_offset_ticks', 0);
      updateOrderFlowNodeParam('plan_builder', 'fallback_order_type', 'MARKET');
      updateOrderFlowNodeParam('orders_emit', 'tif', 'IOC');
      return;
    }
    updateOrderFlowNodeParam('sim_estimate', 'timeout_ms', 80);
    updateOrderFlowNodeParam('sim_estimate', 'degrade_action', 'fallback_current_flow');
    updateOrderFlowNodeParam('plan_builder', 'slices', 3);
    updateOrderFlowNodeParam('plan_builder', 'limit_offset_ticks', 1);
    updateOrderFlowNodeParam('plan_builder', 'fallback_order_type', 'MARKET');
    updateOrderFlowNodeParam('orders_emit', 'tif', 'DAY');
  };

  const handleOpenOrderFlowReport = async (reportId: string) => {
    if (!token) {
      return;
    }
    setError(null);
    setSuccessMessage(null);
    try {
      const report = await fetchOrderFlowReport(token, reportId);
      setOrderFlowDryRun(report);
      setSuccessMessage(l('Experiment report loaded; view the detailed results above', '实验报告已载入，可在上方查看详细结果'));
    } catch (err) {
      setError(err instanceof Error ? err.message : l('Failed to load experiment report', '加载实验报告失败'));
    }
  };

  const loadTemplateDraft = (template: SimulationTemplate) => {
    setTemplateDraft({
      templateId: template.template_id,
      name: template.name,
      enabled: template.enabled,
      timeoutMs: toText(template.config.timeout_ms ?? '80'),
      mcPaths: toText(template.config.mc_paths ?? '5000'),
      objective: toText(template.config.objective ?? 'min_es'),
      runMode: toText(template.config.run_mode ?? 'sync'),
      orderType: toText(template.config.suggested_order_type ?? 'LIMIT'),
      fallbackOrderType: toText(template.config.fallback_order_type ?? 'MARKET'),
      sliceCount: toText(template.config.slice_count ?? '3')
    });
  };

  const applyTemplateToConsole = (template: SimulationTemplate) => {
    loadTemplateDraft(template);
    setOrderFlowConfig((prev) => {
      if (!prev) {
        return prev;
      }
      return {
        ...prev,
        config: {
          ...prev.config,
          sim_estimate: {
            ...(prev.config.sim_estimate ?? {}),
            params: {
              ...(prev.config.sim_estimate?.params ?? {}),
              run_mode: template.config.run_mode ?? 'sync',
              timeout_ms: template.config.timeout_ms ?? 80,
              mc_paths: template.config.mc_paths ?? 5000
            }
          },
          plan_builder: {
            ...(prev.config.plan_builder ?? {}),
            params: {
              ...(prev.config.plan_builder?.params ?? {}),
              slices: template.config.slice_count ?? 3,
              fallback_order_type: template.config.fallback_order_type ?? 'MARKET'
            }
          }
        }
      };
    });
  };

  const handleSaveTemplate = async () => {
    if (!token) {
      return;
    }
    setTemplateSaving(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const saved = await saveSimulationTemplate(token, {
        template_id: templateDraft.templateId.trim() || `sim_${Date.now()}`,
        name: templateDraft.name.trim() || templateDraft.templateId.trim() || 'Simulation Template',
        enabled: templateDraft.enabled,
        config: {
          timeout_ms: toNumber(templateDraft.timeoutMs) ?? 80,
          mc_paths: toNumber(templateDraft.mcPaths) ?? 5000,
          objective: templateDraft.objective.trim() || 'min_es',
          run_mode: templateDraft.runMode,
          suggested_order_type: templateDraft.orderType,
          fallback_order_type: templateDraft.fallbackOrderType,
          slice_count: toNumber(templateDraft.sliceCount) ?? 3
        }
      });
      const refreshed = await listSimulationTemplates(token);
      setSimulationTemplates(refreshed);
      setTemplateSeeded(true);
      loadTemplateDraft(saved);
      setSuccessMessage(l(`Template ${saved.name} saved`, `模板 ${saved.name} 已保存`));
    } catch (err) {
      setError(err instanceof Error ? err.message : l('Failed to save Simulation template', '保存 Simulation 模板失败'));
    } finally {
      setTemplateSaving(false);
    }
  };

  const handleDeleteTemplate = async (templateId: string) => {
    if (demoMode) {
      dispatch(addToast(buildDemoModeToast()));
      return;
    }
    if (!token) {
      return;
    }
    setTemplateSaving(true);
    setError(null);
    setSuccessMessage(null);
    try {
      await deleteSimulationTemplate(token, templateId);
      const refreshed = await listSimulationTemplates(token);
      setSimulationTemplates(refreshed);
      if (refreshed.length > 0) {
        loadTemplateDraft(refreshed[0]);
      } else {
        setTemplateDraft({
          templateId: 'sim_new_template',
          name: 'New Simulation Template',
          enabled: true,
          timeoutMs: '80',
          mcPaths: '5000',
          objective: 'min_es',
          runMode: 'sync',
          orderType: 'LIMIT',
          fallbackOrderType: 'MARKET',
          sliceCount: '3'
        });
      }
      setSuccessMessage(l(`Template ${templateId} deleted`, `模板 ${templateId} 已删除`));
    } catch (err) {
      setError(err instanceof Error ? err.message : l('Failed to delete Simulation template', '删除 Simulation 模板失败'));
    } finally {
      setTemplateSaving(false);
    }
  };

  const handleCloneTemplate = async () => {
    if (!token) {
      return;
    }
    const sourceId = templateDraft.templateId.trim();
    if (!sourceId) {
      setError(l('No template ID is available to clone', '缺少可克隆的模板 ID'));
      return;
    }
    const cloneId = `${sourceId}_clone_${Date.now()}`;
    setTemplateSaving(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const saved = await saveSimulationTemplate(token, {
        template_id: cloneId,
        name: `${templateDraft.name.trim() || sourceId} (Clone)`,
        enabled: templateDraft.enabled,
        config: {
          timeout_ms: toNumber(templateDraft.timeoutMs) ?? 80,
          mc_paths: toNumber(templateDraft.mcPaths) ?? 5000,
          objective: templateDraft.objective.trim() || 'min_es',
          run_mode: templateDraft.runMode,
          suggested_order_type: templateDraft.orderType,
          fallback_order_type: templateDraft.fallbackOrderType,
          slice_count: toNumber(templateDraft.sliceCount) ?? 3
        }
      });
      const refreshed = await listSimulationTemplates(token);
      setSimulationTemplates(refreshed);
      loadTemplateDraft(saved);
      setSuccessMessage(l(`Template cloned as ${saved.name}`, `模板已克隆为 ${saved.name}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : l('Failed to clone Simulation template', '克隆 Simulation 模板失败'));
    } finally {
      setTemplateSaving(false);
    }
  };

  const handleSaveOrderFlowConfig = async () => {
    if (!token || !orderFlowConfig) {
      return;
    }
    setOrderFlowSaving(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const saved = await saveOrderFlowConfig(token, orderFlowConfig);
      const snapshots = await fetchOrderFlowSnapshots(token);
      setOrderFlowConfig(saved);
      setOrderFlowSnapshots(snapshots);
      setSuccessMessage(l(`Order Flow configuration saved as version ${saved.version}`, `Order Flow 配置已保存到版本 ${saved.version}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : l('Failed to save Order Flow configuration', '保存订单流配置失败'));
    } finally {
      setOrderFlowSaving(false);
    }
  };

  const handleValidateOrderFlow = async () => {
    if (!token) {
      return;
    }
    setOrderFlowValidating(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const result = await validateOrderFlowConfig(token);
      setOrderFlowValidation(result);
      setSuccessMessage(result.ok ? l('Configuration validation passed', '配置校验通过') : l('Configuration validation completed; resolve the errors', '配置校验完成，请处理错误项'));
    } catch (err) {
      setError(err instanceof Error ? err.message : l('Failed to validate Order Flow configuration', '校验订单流配置失败'));
    } finally {
      setOrderFlowValidating(false);
    }
  };

  const handleDryRunOrderFlow = async () => {
    if (!token) {
      return;
    }
    const quantity = toNumber(intentForm.quantity);
    if (!quantity || quantity <= 0) {
      setError(l('Scenario testing requires a valid quantity', '场景试跑需要有效的 quantity'));
      return;
    }
    let markPrice = toNumber(simulationForm.markPrice);
    let entryPrice = toNumber(simulationForm.entryPrice);
    if (dryRunScenarioPreset === 'p_loss_breach') {
      if (entryPrice == null) {
        entryPrice = 21000;
      }
      markPrice = Math.max(0, entryPrice - 18);
    }
    setOrderFlowDryRunning(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const result = await dryRunOrderFlowConfig(token, {
        symbol: intentForm.symbol.trim().toUpperCase(),
        side: intentForm.side.trim().toUpperCase(),
        quantity,
        strategy_id: intentForm.strategyId.trim() || 'console',
        reason: `${intentForm.reason.trim() || 'console-dry-run'}:${dryRunScenarioPreset}`,
        scenario_preset: dryRunScenarioPreset === 'none' ? undefined : dryRunScenarioPreset,
        mark_price: markPrice,
        entry_price: entryPrice
      });
      setOrderFlowDryRun(result);
      const mapped = FLOW_STAGES.find((stage) => stage.label === result.highlighted_stage);
      if (mapped) {
        setSelectedFlowStage(mapped.key);
      }
      const [dryRunAnalyticsData, auditAnalyticsData, simRunDetailsData, counterfactualRowsData, reportRows] = await Promise.all([
        fetchSimulationDryRunAnalytics(token, 20),
        fetchSimulationAuditAnalytics(token, 20),
        listSimulationRunDetails(token, 20),
        fetchSimulationCounterfactual(token, 20),
        fetchOrderFlowReports(token)
      ]);
      setDryRunAnalytics(dryRunAnalyticsData);
      setAuditAnalytics(auditAnalyticsData);
      setSimulationRunDetails(simRunDetailsData);
      setCounterfactualData(counterfactualRowsData);
      setOrderFlowReports(reportRows);
      setSuccessMessage(l('Parameter experiment completed; view the full report below', '参数实验完成，可在下方查看完整实验报告'));
    } catch (err) {
      setError(err instanceof Error ? err.message : l('Order Flow scenario test failed', '执行订单流场景试跑失败'));
    } finally {
      setOrderFlowDryRunning(false);
    }
  };

  const handleSubmitIntent = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) {
      return;
    }
    const quantity = toNumber(intentForm.quantity);
    if (!intentForm.symbol.trim() || !intentForm.side.trim() || quantity === null || quantity <= 0) {
      setError(l('Order Flow Studio parameters are incomplete', 'Order Flow Studio 参数不完整'));
      return;
    }
    setIntentSubmitting(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const marketPrice = toNumber(simulationForm.markPrice);
      const entryPrice = toNumber(simulationForm.entryPrice);
      const result = await publishExitIntent(token, {
        symbol: intentForm.symbol.trim().toUpperCase(),
        strategy_id: intentForm.strategyId.trim() || 'console',
        action: 'exit',
        side: intentForm.side.trim().toUpperCase(),
        quantity,
        reason: intentForm.reason.trim() || 'console-validation',
        metadata: {
          source: 'order-flow-studio',
          market_price: marketPrice,
          entry_price: entryPrice,
          requested_mode: currentMode
        }
      });
      setLatestIntent(result);
      const refreshed = await fetchExitEngineSummary(token, { limit: 120, includeDetails: true });
      setSummary(refreshed);
      setTab('order-flow');
      setSuccessMessage(
        isDryRunIntent(result)
          ? l('The flow-validation sample was sent to Exit Intent; execution_mode=dry-run, so no real order will be placed', '链路校验样本已发送到 Exit Intent 接口；当前 execution_mode=dry-run，所以不会真实下单')
          : result.order
            ? l('The flow-validation sample was sent to Exit Intent and produced a real order result', '链路校验样本已发送到 Exit Intent 接口，并产生了真实订单结果')
            : l('The flow-validation sample was sent to Exit Intent', '链路校验样本已发送到 Exit Intent 接口')
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : l('Failed to trigger Order Flow validation', '触发订单流验证失败'));
    } finally {
      setIntentSubmitting(false);
    }
  };

  const handleEstimateSimulation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) {
      return;
    }
    const quantity = toNumber(simulationForm.quantity);
    const entryPrice = toNumber(simulationForm.entryPrice);
    const markPrice = toNumber(simulationForm.markPrice);
    const horizonSeconds = toNumber(simulationForm.horizonSeconds);
    if (
      !simulationForm.symbol.trim() ||
      !simulationForm.side.trim() ||
      quantity === null ||
      quantity <= 0
    ) {
      setError(l('Probability simulation parameters are incomplete', '概率仿真参数不完整'));
      return;
    }
    setSimulationSubmitting(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const estimate = await estimateSimulation(token, {
        correlation_id: `ui-${Date.now()}`,
        run_mode: toConfigText(simEstimateParams.run_mode, 'sync') as 'sync' | 'async',
        timeout_ms: toNumber(toConfigText(simEstimateParams.timeout_ms, '80')) ?? 80,
        budget: {
          mc_paths: toNumber(toConfigText(simEstimateParams.mc_paths, '5000')) ?? 5000,
          cache_policy: toConfigText(simEstimateParams.cache_policy, 'prefer_cache')
        },
        model_versions: {
          execution: toConfigText(simEstimateParams.model_version, 'default')
        },
        trade_candidate: {
          symbol: simulationForm.symbol.trim().toUpperCase(),
          side: simulationForm.side.trim().toUpperCase(),
          quantity,
          entry_price: entryPrice,
          mark_price: markPrice
        },
        payoff_spec: {
          horizon_s: horizonSeconds ?? 30,
          objective: 'min_es'
        }
      });
      setLatestEstimate(estimate);
      const runStatus = await fetchSimulationRun(token, estimate.sim_run_id);
      setLatestRunStatus(runStatus.status);
      const [refreshedRuns, refreshedRunDetails] = await Promise.all([
        listSimulationRuns(token, 20),
        listSimulationRunDetails(token, 20)
      ]);
      setSimulationRuns(refreshedRuns);
      setSimulationRunDetails(refreshedRunDetails);
      const runResult = await fetchSimulationRunResult(token, estimate.sim_run_id);
      setLatestRunResult(runResult);
      setTab('simulation');
      setSuccessMessage(l('Probability simulation completed', '单次概率仿真已完成'));
    } catch (err) {
      setError(err instanceof Error ? err.message : l('Probability simulation failed', '执行概率仿真失败'));
    } finally {
      setSimulationSubmitting(false);
    }
  };

  const handleCreateCounterfactualJob = async () => {
    if (!token) {
      return;
    }
    setCounterfactualJobSubmitting(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const created = await createCounterfactualJob(token, {
        symbol: counterfactualJobForm.symbol.trim().toUpperCase() || undefined,
        strategy_id: counterfactualJobForm.strategyId.trim() || undefined,
        limit: toNumber(counterfactualJobForm.limit) ?? 200,
        scenario: counterfactualJobForm.scenario
      });
      setCounterfactualJob(created);
      const status = await fetchCounterfactualJob(token, created.job_id);
      setCounterfactualJob(status);
      const result = await fetchCounterfactualJobResult(token, created.job_id);
      setCounterfactualJob(result.job);
      setCounterfactualJobResultSummary(result.summary ?? {});
      setCounterfactualData(result.items ?? []);
      setSuccessMessage(l(`Counterfactual job completed with ${result.items?.length ?? 0} results`, `Counterfactual 作业已完成，共返回 ${result.items?.length ?? 0} 条结果`));
    } catch (err) {
      setError(err instanceof Error ? err.message : l('Failed to create Counterfactual job', '创建 Counterfactual 作业失败'));
    } finally {
      setCounterfactualJobSubmitting(false);
    }
  };

  const handleRefreshMarketPrice = async () => {
    if (!token) {
      return;
    }
    const symbol = simulationForm.symbol.trim().toUpperCase();
    if (!symbol) {
      return;
    }
    try {
      const priceSnapshot = await fetchLatestPrice(token, symbol);
      const marketPrice =
        priceSnapshot?.last ?? priceSnapshot?.midPrice ?? priceSnapshot?.ask ?? priceSnapshot?.bid ?? null;
      if (marketPrice != null) {
        setSimulationForm((prev) => ({
          ...prev,
          symbol,
          markPrice: String(marketPrice)
        }));
        setMarketPriceSource('market_data.latest_price');
        setMarketPriceUpdatedAt(new Date().toISOString());
        setMarketConnectionState('connected');
        return;
      }
    } catch (_error) {
      void _error;
    }
    const fallback = positions.find((item) => item.symbol.trim().toUpperCase() === symbol)?.markPrice;
    if (fallback != null) {
      setSimulationForm((prev) => ({
        ...prev,
        symbol,
        markPrice: String(fallback)
      }));
      setMarketPriceSource('account.position_mark_price');
      setMarketPriceUpdatedAt(new Date().toISOString());
      setMarketConnectionState('connected');
      return;
    }
    setMarketConnectionState('disconnected');
  };

  if (!token) {
    return <RouteError status={401} message={l('Sign-in required', '缺少登录状态')} />;
  }
  if (loading) {
    return <LoadingIndicator message={l('Loading Simulation Console...', '正在加载 Simulation Console...')} />;
  }

  const simConnectionClass =
    simConnectionState === 'connected'
      ? styles.connectionOk
      : simConnectionState === 'unknown'
        ? styles.connectionPending
        : styles.connectionBad;
  const marketConnectionClass =
    marketConnectionState === 'connected'
      ? styles.connectionOk
      : marketConnectionState === 'unknown'
        ? styles.connectionPending
        : styles.connectionBad;

  return (
    <div className={styles.page}>
      <Modal
        open={ruleGuideOpen}
        title={l('Recommended Order for Creating EE Rules', '创建 EE Rule 的推荐顺序')}
        subtitle={l('When entering Exit Engine for the first time, configure rules from templates to asset applications.', '首次进入 Exit Engine 时，请先按模板到资产应用的顺序配置规则。')}
        onClose={closeRuleGuide}
        size="md"
      >
        <div className={styles.ruleGuide}>
          <div className={styles.ruleGuideSteps} aria-label="EE rule creation steps">
            <div className={styles.ruleGuideStep}>
              <span>1</span>
              <div>
                <strong>{l('Create an exit template first', '先创建退出模板')}</strong>
                <p>{l('Exit templates define reusable exit behavior and form the foundation for EE rules.', '退出模板定义可复用的退出行为，是后续 EE rule 的基础。')}</p>
              </div>
            </div>
            <div className={styles.ruleGuideStep}>
              <span>2</span>
              <div>
                <strong>{l('Choose among three exit methods', '模板依赖 3 种退出方式')}</strong>
                <p>{l('Combine hard stops, take-profit or partial take-profit, and trailing or timed exits as needed.', '按业务需要组合硬止损、止盈/分批止盈、移动或时间退出这三类退出方式。')}</p>
              </div>
            </div>
            <div className={styles.ruleGuideStep}>
              <span>3</span>
              <div>
                <strong>{l('Then create an asset application by symbol', '再基于资产 symbol 创建资产应用')}</strong>
                <p>{l('Apply the template to an asset such as MNQ, MES, or a custom symbol, then save the asset-level rule.', '将模板应用到具体资产，例如 MNQ、MES 或自定义 symbol，并保存对应资产级规则。')}</p>
              </div>
            </div>
          </div>
          <div className={styles.ruleGuideNote}>
            {l('Rule order: exit template, exit methods, then symbol asset application. The asset application binds a template to a specific instrument.', '规则顺序：退出模板、选择退出方式、symbol 资产应用。资产应用负责把模板绑定到具体交易标的。')}
          </div>
          <div className={styles.ruleGuideActions}>
            <button type="button" className={styles.secondaryButton} onClick={closeRuleGuide}>
              {l('View Later', '稍后再看')}
            </button>
            <button type="button" className={styles.primaryButton} onClick={openTemplatesFromRuleGuide}>
              {l('Go to Templates', '去 Templates')}
            </button>
          </div>
        </div>
      </Modal>

      <PageHeader
        title="Simulation Console"
        description={l('Manage order-flow configuration, dry-run validation, probability simulation, and experiment replay in one place.', '集中处理订单流配置、dry-run 验证、概率仿真与实验回放。')}
      />

      <div className={styles.statusBar}>
        <span className={`${styles.connectionBadge} ${simConnectionClass}`}>
          {l('Sim connection:', 'Sim 连接：')} {simConnectionState}
        </span>
        <span className={`${styles.connectionBadge} ${marketConnectionClass}`}>
          {l('Market connection:', 'Market 连接：')} {marketConnectionState}
        </span>
        <span>{l('Exit templates:', 'Exit 模板：')} {stats.exitTemplates}</span>
        <span>{l('Sim templates:', 'Sim 模板：')} {stats.simulationTemplates}</span>
        <span>{l('Experiment samples:', '实验样本：')} {stats.dryRunIntents}</span>
        <span>{l('Configuration version:', '配置版本：')} {orderFlowConfig?.version ?? '-'}</span>
        {orderFlowConfig?.updated_by ? <span>{l('Last saved by:', '最近保存：')} {orderFlowConfig.updated_by}</span> : null}
      </div>

      {error ? <div className={styles.errorBanner}>{error}</div> : null}
      {successMessage ? <div className={styles.successBanner}>{successMessage}</div> : null}

      <div className={styles.tabStrip}>
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={activeTab === tab.id ? styles.tabActive : styles.tabButton}
            onClick={() => setTab(tab.id)}
          >
            <span>{tab.label}</span>
            <small>{tab.hint}</small>
          </button>
        ))}
      </div>

      {activeTab === 'overview' ? (
        <section className={styles.section}>
          <div className={styles.metricsGrid}>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>{l('Current Runtime Mode', '当前运行模式')}</span>
              <strong>{currentMode === 'dry-run' ? 'dry-run' : currentMode === 'live' ? 'live' : 'disabled'}</strong>
              <small>
                {simSettings
                  ? `execution_mode=${simSettings.execution_mode ?? simSettings.effective_mode ?? currentMode}`
                  : l('Waiting for runtime configuration', '等待加载运行时配置')}
              </small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>{l('Active Assets', '激活资产')}</span>
              <strong>{stats.activeSymbols}</strong>
              <small>{l('From the Exit Engine runtime summary', '来自 Exit Engine 运行时摘要')}</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>{l('Available Execution Plans', '可用执行计划')}</span>
              <strong>{stats.execPlanReady}</strong>
              <small>{l('Exit intents with a generated exec_plan_id', '已生成 `exec_plan_id` 的退出意图')}</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>{l('Live Effective Samples', '真实生效样本')}</span>
              <strong>{stats.executedIntents}</strong>
              <small>{l('Samples where Risk actually invoked Orders', 'Risk 已实际调用 Orders 的样本数')}</small>
            </article>
          </div>

          <div className={`${styles.boardGrid} ${styles.quarterSplit}`}>
            <section className={styles.panel}>
              <h3>{l('Unified Workspace and Live Status', '统一页面布局与真实状态')}</h3>
              <ul className={styles.flatList}>
                <li>{l('One workspace contains Order Flow Studio, probability simulation, experiment replay, and dry-run validation.', '统一入口承载 Order Flow Studio、概率仿真、实验回放与 dry-run 验证。')}</li>
                <li>{l('The current mode is driven by real backend settings rather than static placeholders.', '当前模式由真实后端开关驱动，不再显示静态“开发中”占位。')}</li>
                <li>{l('Before switching to live, compare simulated recommendations with the actual path for the same intent.', '切到 live 前，可先在实验列表查看同一意图的仿真建议与真实路径差异。')}</li>
              </ul>
              <div className={styles.resultPanel}>
                <div className={styles.resultRow}><span>Execution Mode</span><strong>{simSettings?.execution_mode ?? simSettings?.effective_mode ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>{l('Updated At', '更新时间')}</span><strong>{simSettings?.updated_at ?? '-'}</strong></div>
              </div>
              <div className={styles.resultPanel}>
                <h4>{l('Audit Summary', 'Audit 摘要')}</h4>
                <div className={styles.resultRow}><span>Total</span><strong>{auditAnalytics.summary.total ?? 0}</strong></div>
                <div className={styles.resultRow}><span>Experimental</span><strong>{auditAnalytics.summary.dry_run ?? 0}</strong></div>
                <div className={styles.resultRow}><span>Live</span><strong>{auditAnalytics.summary.live ?? 0}</strong></div>
              </div>
            </section>
            <section className={styles.panel}>
              <h3>{l('Node-level Flow and Current Branch', '节点级流程与当前命中分支')}</h3>
              <div className={styles.flowLane}>
                {FLOW_STAGES.map((stage, index) => (
                  <Fragment key={stage.key}>
                    <button
                      type="button"
                      className={
                        selectedFlowStage === stage.key
                          ? `${styles.flowNode} ${styles.flowNodeActive}`
                          : styles.flowNode
                      }
                      onClick={() => setSelectedFlowStage((prev) => (prev === stage.key ? null : stage.key))}
                    >
                      <span>{stage.step}</span>
                      <strong>{stage.label}</strong>
                      <small>
                        {stage.key === 'orders_emit'
                          ? currentMode === 'dry-run'
                            ? 'dry-run: skip submit'
                            : 'live: submit orders'
                          : stage.summary}
                      </small>
                    </button>
                    {index < FLOW_STAGES.length - 1 ? <div className={styles.flowArrow}>→</div> : null}
                  </Fragment>
                ))}
              </div>
              <div className={styles.resultPanel}>
                <div className={styles.resultRow}><span>{l('Highlighted Branch', '当前高亮分支')}</span><strong>{flowPreview.highlightedStage}</strong></div>
                {flowPreview.scenarioMatrix.slice(0, 3).map((scenario) => (
                  <div key={scenario.name} className={styles.resultRow}>
                    <span>{scenario.name}</span>
                    <strong>{scenario.active ? scenario.outcome : l('Not Matched', '未命中')}</strong>
                  </div>
                ))}
              </div>
              {selectedFlowStageDetail ? (
                <div className={styles.resultPanel}>
                  <h4>{l('Node Details', '节点详情')}</h4>
                  <div className={styles.resultRow}><span>{l('Current Node', '当前节点')}</span><strong>{selectedFlowStageDetail.stageName}</strong></div>
                  <div className={styles.resultRow}>
                    <span>{l('Current Input', '当前输入')}</span>
                    <strong>{selectedFlowStageDetail.replay?.input ?? '-'}</strong>
                  </div>
                  <div className={styles.resultRow}>
                    <span>{l('Current Output', '当前输出')}</span>
                    <strong>{selectedFlowStageDetail.replay?.output ?? '-'}</strong>
                  </div>
                  <div className={styles.resultRow}>
                    <span>{l('Node Status', '节点状态')}</span>
                    <strong>{selectedFlowStageDetail.replay?.status ?? 'idle'}</strong>
                  </div>
                  <div className={styles.resultRow}>
                    <span>{l('Configuration Parameters', '配置参数')}</span>
                    <strong>
                      {Object.keys(selectedFlowStageDetail.params).length > 0
                        ? Object.entries(selectedFlowStageDetail.params)
                            .map(([key, value]) => `${key}=${toText(value)}`)
                            .join(' / ')
                        : l('No additional parameters', '无额外参数')}
                    </strong>
                  </div>
                </div>
              ) : null}
            </section>
          </div>
        </section>
      ) : null}

      {activeTab === 'order-flow' ? (
        <section className={styles.section}>
          <div className={`${styles.boardGrid} ${styles.quarterSplit}`}>
            <section className={styles.panel}>
              <h3>Order Flow Studio</h3>
              <form className={styles.formStack} onSubmit={handleSubmitIntent}>
                <div className={styles.compactFormGrid}>
                <label>
                  <span>{l('Symbol (position / recent trade)', 'Symbol（持仓 / 最近交易）')}</span>
                  <input
                    list="console-symbol-options"
                    value={intentForm.symbol}
                    onChange={(event) => {
                      const nextSymbol = event.target.value.toUpperCase();
                      setIntentForm((prev) => ({ ...prev, symbol: nextSymbol }));
                      setSimulationForm((prev) => ({ ...prev, symbol: nextSymbol }));
                    }}
                  />
                </label>
                <datalist id="console-symbol-options">
                  {symbolOptions.map((item) => (
                    <option key={item} value={item} />
                  ))}
                </datalist>
                <label>
                  <span>Side</span>
                  <select
                    value={intentForm.side}
                    onChange={(event) => {
                      setIntentForm((prev) => ({ ...prev, side: event.target.value }));
                      setSimulationForm((prev) => ({ ...prev, side: event.target.value }));
                    }}
                  >
                    <option value="SELL">SELL</option>
                    <option value="BUY">BUY</option>
                  </select>
                </label>
                <label>
                  <span>Quantity</span>
                  <input
                    value={intentForm.quantity}
                    onChange={(event) => {
                      setIntentForm((prev) => ({ ...prev, quantity: event.target.value }));
                      setSimulationForm((prev) => ({ ...prev, quantity: event.target.value }));
                    }}
                  />
                </label>
                <label>
                  <span>Strategy ID</span>
                  <input
                    value={intentForm.strategyId}
                    onChange={(event) => setIntentForm((prev) => ({ ...prev, strategyId: event.target.value }))}
                  />
                </label>
                <label>
                  <span>Reason</span>
                  <input
                    value={intentForm.reason}
                    onChange={(event) => setIntentForm((prev) => ({ ...prev, reason: event.target.value }))}
                  />
                </label>
                <label>
                  <span>{l('Scenario Preset', '场景预设')}</span>
                  <select
                    value={dryRunScenarioPreset}
                    onChange={(event) =>
                      setDryRunScenarioPreset(
                        event.target.value as
                          | 'none'
                          | 'sim_timeout'
                          | 'p_loss_breach'
                          | 'cooldown_hit'
                          | 'orders_reject'
                      )
                    }
                  >
                    <option value="none">{SCENARIO_PRESET_TEXT.none}</option>
                    <option value="sim_timeout">{SCENARIO_PRESET_TEXT.sim_timeout}</option>
                    <option value="p_loss_breach">{SCENARIO_PRESET_TEXT.p_loss_breach}</option>
                    <option value="cooldown_hit">{SCENARIO_PRESET_TEXT.cooldown_hit}</option>
                    <option value="orders_reject">{SCENARIO_PRESET_TEXT.orders_reject}</option>
                  </select>
                </label>
                </div>
                <div className={styles.actionRow}>
                  <button
                    type="button"
                    className={styles.primaryButton}
                    disabled={orderFlowDryRunning}
                    onClick={() => void handleDryRunOrderFlow()}
                  >
                    {orderFlowDryRunning ? l('Running experiment...', '实验中...') : l('Run Parameter Experiment', '运行参数实验')}
                  </button>
                  <button type="submit" className={styles.secondaryButton} disabled={intentSubmitting}>
                    {intentSubmitting ? l('Submitting...', '提交中...') : l('Submit Flow Validation Sample', '提交链路校验样本')}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={orderFlowValidating}
                    onClick={() => void handleValidateOrderFlow()}
                  >
                    {orderFlowValidating ? l('Validating...', '校验中...') : l('Validate Configuration', '校验配置')}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={orderFlowSaving || !orderFlowConfig}
                    onClick={() => void handleSaveOrderFlowConfig()}
                  >
                    {orderFlowSaving ? l('Saving...', '保存中...') : l('Save Configuration', '保存配置')}
                  </button>
                </div>
              </form>
              <div className={styles.resultPanel}>
                <h4>{l('Runtime Controls', '运行时开关')}</h4>
                <div className={styles.compactValueGrid}>
                  <div className={styles.valueCard}><span>{l('Current Mode', '当前模式')}</span><strong>{simSettings?.execution_mode ?? currentMode}</strong></div>
                  <div className={styles.valueCard}><span>{l('Description', '说明')}</span><strong>{currentMode === 'dry-run' ? l('Simulate only; do not place orders', '只仿真不下单') : currentMode === 'live' ? l('Simulation drives real orders', '仿真驱动真实下单') : l('Simulation disabled', '关闭仿真')}</strong></div>
                </div>
                <div className={styles.compactFormGrid}>
                <label className={styles.compactField}>
                  <span>{l('Execution Mode', '执行模式')}</span>
                  <select
                    disabled={simSettingsSaving}
                    value={simSettings?.execution_mode ?? currentMode}
                    onChange={(event) =>
                      void handleSimSettingToggle({
                        execution_mode: event.target.value
                      })
                    }
                  >
                    <option value="disabled">disabled</option>
                    <option value="dry-run">dry-run</option>
                    <option value="live">live</option>
                  </select>
                </label>
                </div>
              </div>
            </section>

            <section className={styles.panel}>
              <h3>{l('Node Parameters, Scenario Matrix, and Runtime Preview', '节点参数、场景矩阵与运行预览')}</h3>
              <div className={styles.flowLane}>
                {FLOW_STAGES.map((stage, index) => (
                  <Fragment key={`order-flow-${stage.key}`}>
                    <button
                      type="button"
                      className={
                        selectedFlowStage === stage.key
                          ? `${styles.flowNode} ${styles.flowNodeActive}`
                          : styles.flowNode
                      }
                      onClick={() => setSelectedFlowStage((prev) => (prev === stage.key ? null : stage.key))}
                    >
                      <span>{stage.step}</span>
                      <strong>{stage.label}</strong>
                      <small>{stage.summary}</small>
                    </button>
                    {index < FLOW_STAGES.length - 1 ? <div className={styles.flowArrow}>→</div> : null}
                  </Fragment>
                ))}
              </div>
              {selectedFlowStageDetail ? (
                <div className={styles.resultPanel}>
                  <h4>{l('Selected Node', '当前选中节点')}</h4>
                  <div className={styles.compactValueGrid}>
                    <div className={styles.valueCard}><span>Stage</span><strong>{selectedFlowStageDetail.stageName}</strong></div>
                    <div className={styles.valueCard}><span>Status</span><strong>{toText(selectedFlowStageDetail.replay?.status ?? 'idle')}</strong></div>
                    <div className={styles.valueCard}><span>Input</span><strong>{toText(selectedFlowStageDetail.replay?.input ?? '-')}</strong></div>
                    <div className={styles.valueCard}><span>Output</span><strong>{toText(selectedFlowStageDetail.replay?.output ?? '-')}</strong></div>
                  </div>
                  <label className={styles.compactField}>
                    <span>{l('Complete Node Parameters (JSON)', '节点全量参数（JSON）')}</span>
                    <textarea
                      rows={nodeParamsDraftRows}
                      className={styles.codeTextarea}
                      value={nodeParamsDraftText}
                      onChange={(event) => setNodeParamsDraftText(event.target.value)}
                    />
                  </label>
                  {nodeParamsDraftError ? <div className={styles.inlineError}>{nodeParamsDraftError}</div> : null}
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => {
                      if (!selectedFlowStage) {
                        return;
                      }
                      try {
                        const parsed = JSON.parse(nodeParamsDraftText || '{}');
                        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                          setNodeParamsDraftError(l('Node parameters must be a JSON object', '节点参数必须是 JSON 对象'));
                          return;
                        }
                        replaceOrderFlowNodeParams(selectedFlowStage, parsed as Record<string, unknown>);
                        setNodeParamsDraftError(null);
                      } catch (err) {
                        setNodeParamsDraftError(err instanceof Error ? err.message : l('JSON parsing failed', 'JSON 解析失败'));
                      }
                    }}
                  >
                    {l('Apply Selected Node Parameters', '应用当前节点参数')}
                  </button>
                </div>
              ) : null}
              <div className={styles.previewGrid}>
                <div className={styles.previewCard}>
                  <strong>Intent Ingest</strong>
                  <span>symbol / side / quantity / reason / strategy_id / input mapping</span>
                </div>
                <div className={styles.previewCard}>
                  <strong>Risk Gate</strong>
                  <span>{l('cooldown / reduce-only / block reason / minimum hold / guardrail thresholds', 'cooldown / reduce-only / block reason /最小持仓 / guardrail 阈值')}</span>
                </div>
                <div className={styles.previewCard}>
                  <strong>Sim Estimate</strong>
                  <span>sync/async / timeout_ms / mc_paths / model_versions / degrade action</span>
                </div>
                <div className={styles.previewCard}>
                  <strong>Orders Emit</strong>
                  <span>order_type / TIF / slices / limit offset / fallback chain / retry</span>
                </div>
              </div>
              <div className={styles.previewGrid}>
                <div className={styles.previewCard}>
                  <strong>{l('Risk Gate Parameters', 'Risk Gate 参数')}</strong>
                  <label className={styles.compactField}>
                    <span>Cooldown (s)</span>
                    <input
                      value={toConfigText(riskGateParams.cooldown_seconds, '30')}
                      onChange={(event) => updateOrderFlowNodeParam('risk_gate', 'cooldown_seconds', Number(event.target.value || 0))}
                    />
                  </label>
                  <label className={styles.compactField}>
                    <span>Min Position Qty</span>
                    <input
                      value={toConfigText(riskGateParams.min_position_qty, '1')}
                      onChange={(event) => updateOrderFlowNodeParam('risk_gate', 'min_position_qty', Number(event.target.value || 0))}
                    />
                  </label>
                  <label className={styles.compactField}>
                    <span>Reduce Only</span>
                    <select
                      value={String(Boolean(riskGateParams.reduce_only ?? true))}
                      onChange={(event) => updateOrderFlowNodeParam('risk_gate', 'reduce_only', event.target.value === 'true')}
                    >
                      <option value="true">true</option>
                      <option value="false">false</option>
                    </select>
                  </label>
                </div>
                <div className={styles.previewCard}>
                  <strong>{l('Sim Estimate Parameters', 'Sim Estimate 参数')}</strong>
                  <label className={styles.compactField}>
                    <span>Run Mode</span>
                    <select
                      value={toConfigText(simEstimateParams.run_mode, 'sync')}
                      onChange={(event) => updateOrderFlowNodeParam('sim_estimate', 'run_mode', event.target.value)}
                    >
                      <option value="sync">sync</option>
                      <option value="async">async</option>
                    </select>
                  </label>
                  <label className={styles.compactField}>
                    <span>Timeout (ms)</span>
                    <input
                      value={toConfigText(simEstimateParams.timeout_ms, '80')}
                      onChange={(event) => updateOrderFlowNodeParam('sim_estimate', 'timeout_ms', Number(event.target.value || 0))}
                    />
                  </label>
                  <label className={styles.compactField}>
                    <span>MC Paths</span>
                    <input
                      value={toConfigText(simEstimateParams.mc_paths, '5000')}
                      onChange={(event) => updateOrderFlowNodeParam('sim_estimate', 'mc_paths', Number(event.target.value || 0))}
                    />
                  </label>
                  <label className={styles.compactField}>
                    <span>Degrade Action</span>
                    <select
                      value={toConfigText(simEstimateParams.degrade_action, 'fallback_current_flow')}
                      onChange={(event) => updateOrderFlowNodeParam('sim_estimate', 'degrade_action', event.target.value)}
                    >
                      <option value="fallback_current_flow">fallback_current_flow</option>
                      <option value="fallback_market">fallback_market</option>
                      <option value="block_on_guardrail">block_on_guardrail</option>
                    </select>
                  </label>
                </div>
                <div className={styles.previewCard}>
                  <strong>{l('Plan Builder Parameters', 'Plan Builder 参数')}</strong>
                  <label className={styles.compactField}>
                    <span>Slices</span>
                    <input
                      value={toConfigText(planBuilderParams.slices, '3')}
                      onChange={(event) => updateOrderFlowNodeParam('plan_builder', 'slices', Number(event.target.value || 0))}
                    />
                  </label>
                  <label className={styles.compactField}>
                    <span>Slice Interval (s)</span>
                    <input
                      value={toConfigText(planBuilderParams.slice_interval_s, '5')}
                      onChange={(event) => updateOrderFlowNodeParam('plan_builder', 'slice_interval_s', Number(event.target.value || 0))}
                    />
                  </label>
                  <label className={styles.compactField}>
                    <span>Limit Offset Ticks</span>
                    <input
                      value={toConfigText(planBuilderParams.limit_offset_ticks, '1')}
                      onChange={(event) => updateOrderFlowNodeParam('plan_builder', 'limit_offset_ticks', Number(event.target.value || 0))}
                    />
                  </label>
                  <label className={styles.compactField}>
                    <span>Fallback Order Type</span>
                    <select
                      value={toConfigText(planBuilderParams.fallback_order_type, 'MARKET')}
                      onChange={(event) => updateOrderFlowNodeParam('plan_builder', 'fallback_order_type', event.target.value)}
                    >
                      <option value="MARKET">MARKET</option>
                      <option value="LIMIT">LIMIT</option>
                      <option value="STOP">STOP</option>
                    </select>
                  </label>
                </div>
                <div className={styles.previewCard}>
                  <strong>{l('Orders / Audit Parameters', 'Orders / Audit 参数')}</strong>
                  <label className={styles.compactField}>
                    <span>TIF</span>
                    <select
                      value={toConfigText(ordersEmitParams.tif, 'DAY')}
                      onChange={(event) => updateOrderFlowNodeParam('orders_emit', 'tif', event.target.value)}
                    >
                      <option value="DAY">DAY</option>
                      <option value="IOC">IOC</option>
                      <option value="GTC">GTC</option>
                    </select>
                  </label>
                  <label className={styles.compactField}>
                    <span>Max Slippage</span>
                    <input
                      value={toConfigText(ordersEmitParams.max_slippage, '2')}
                      onChange={(event) => updateOrderFlowNodeParam('orders_emit', 'max_slippage', Number(event.target.value || 0))}
                    />
                  </label>
                  <label className={styles.compactField}>
                    <span>Retry Count</span>
                    <input
                      value={toConfigText(ordersEmitParams.retry_count, '1')}
                      onChange={(event) => updateOrderFlowNodeParam('orders_emit', 'retry_count', Number(event.target.value || 0))}
                    />
                  </label>
                  <label className={styles.compactField}>
                    <span>Audit Sample Rate</span>
                    <input
                      value={toConfigText(auditTraceParams.sample_rate, '1')}
                      onChange={(event) => updateOrderFlowNodeParam('audit_trace', 'sample_rate', Number(event.target.value || 0))}
                    />
                  </label>
                </div>
                <div className={styles.previewCard}>
                  <strong>Symbol Overrides</strong>
                  <label className={styles.compactField}>
                    <span>{l('Per-symbol Overrides (JSON)', '按标的覆盖规则（JSON）')}</span>
                    <textarea
                      value={symbolOverridesText}
                      onChange={(event) => {
                        setSymbolOverridesText(event.target.value);
                        try {
                          updateOrderFlowNodeParam(
                            'symbol_overrides',
                            'rules',
                            JSON.parse(event.target.value || '{}')
                          );
                        } catch (_error) {
                          void _error;
                        }
                      }}
                    />
                  </label>
                </div>
                <div className={styles.previewCard}>
                  <strong>Strategy Overrides</strong>
                  <label className={styles.compactField}>
                    <span>{l('Per-strategy Overrides (JSON)', '按策略覆盖规则（JSON）')}</span>
                    <textarea
                      value={strategyOverridesText}
                      onChange={(event) => {
                        setStrategyOverridesText(event.target.value);
                        try {
                          updateOrderFlowNodeParam(
                            'strategy_overrides',
                            'rules',
                            JSON.parse(event.target.value || '{}')
                          );
                        } catch (_error) {
                          void _error;
                        }
                      }}
                    />
                  </label>
                </div>
              </div>
              <div className={styles.resultPanel}>
                <h4>Scenario Matrix</h4>
                <div className={styles.compactValueGrid}>
                  {displayedScenarioMatrix.map((scenario) => (
                    <div
                      key={scenario.name}
                      className={`${styles.valueCard} ${(scenario as Record<string, unknown>).selected ? styles.resultRowEmphasis : ''}`}
                    >
                      <span>
                        {toText((scenario as Record<string, unknown>).label ?? scenario.name)}
                        {(scenario as Record<string, unknown>).selected ? l(' (Current)', '（本次）') : ''}
                      </span>
                      <strong>{(scenario as Record<string, unknown>).selected ? l('Current Experiment Scenario', '本次试验场景') : l('Risk Probability', '风险出现概率')}</strong>
                      <small className={styles.cardMeta}>{l('Occurrence probability', '发生概率')} {formatPercent((scenario as Record<string, unknown>).hit_rate ?? null)}</small>
                      <small className={styles.cardMeta}>{l('Performance impact', '绩效影响')} {formatMetric((scenario as Record<string, unknown>).mean_expected_pnl ?? null)}</small>
                      <small className={styles.cardMeta}>{toText((scenario as Record<string, unknown>).verdict ?? (scenario as Record<string, unknown>).outcome ?? '-')}</small>
                    </div>
                  ))}
                </div>
              </div>
              <div className={styles.resultPanel}>
                <h4>Path Replay</h4>
                <div className={styles.stepGrid}>
                  {displayedPathReplay.map((row) => (
                    <div key={row.stage} className={styles.stepCard}>
                      <strong>{row.stage}</strong>
                      <div className={styles.cardMeta}>{l('Status:', '状态：')}{toText(row.status)}</div>
                      <div className={styles.cardMeta}>{l('Key Input:', '关键输入：')}{toText(row.input).split(' / ').join(l(', ', '，'))}</div>
                      <div className={styles.cardMeta}>{l('Key Output:', '关键输出：')}{toText(row.output).split(' / ').join(l(', ', '，'))}</div>
                    </div>
                  ))}
                </div>
              </div>
              {orderFlowValidation ? (
                <div className={styles.resultPanel}>
                  <h4>{l('Configuration Validation', '配置校验')}</h4>
                  <div className={styles.resultRow}><span>{l('Result', '结果')}</span><strong>{orderFlowValidation.ok ? l('Passed', '通过') : l('Failed', '失败')}</strong></div>
                  <div className={styles.resultRow}>
                    <span>Errors</span>
                    <strong>{orderFlowValidation.errors.length ? orderFlowValidation.errors.join(' / ') : l('None', '无')}</strong>
                  </div>
                  <div className={styles.resultRow}>
                    <span>Warnings</span>
                    <strong>{orderFlowValidation.warnings.length ? orderFlowValidation.warnings.join(' / ') : l('None', '无')}</strong>
                  </div>
                </div>
              ) : null}
              {orderFlowDryRun ? (
                <div className={styles.resultPanel}>
                  <h4>{l('Latest Parameter Experiment Details', '最新参数实验详情')}</h4>
                  <div className={styles.compactValueGrid}>
                    <div className={styles.valueCard}><span>{l('Preset', '预设')}</span><strong>{SCENARIO_PRESET_TEXT[dryRunScenarioPreset]}</strong></div>
                    <div className={styles.valueCard}><span>{l('Mode', '模式')}</span><strong>{orderFlowDryRun.mode}</strong></div>
                    <div className={styles.valueCard}><span>{l('Primary Impact Stage', '主导影响环节')}</span><strong>{orderFlowDryRun.highlighted_stage}</strong></div>
                    <div className={styles.valueCard}><span>{l('Evaluated At', '评估时间')}</span><strong>{orderFlowDryRun.evaluated_at}</strong></div>
                  </div>
                </div>
              ) : null}
              {orderFlowDryRun ? (
                <div className={styles.resultPanel}>
                  <h4>{orderFlowExperiment.title}</h4>
                  <div className={styles.metricsGrid}>
                    <article className={styles.metricCard}>
                      <span className={styles.metricLabel}>{l('Samples', '样本数')}</span>
                      <strong>{formatMetric(orderFlowExperiment.sampleSize || 0)}</strong>
                      <small>{l('Each test performs a Monte Carlo-style multi-sample experiment with the current parameters instead of a single run.', '单次试跑会基于当前参数做 Monte Carlo 风格的多样本实验，而不是只跑 1 次。')}</small>
                    </article>
                    <article className={styles.metricCard}>
                      <span className={styles.metricLabel}>{l('Expected Performance', '期望绩效')}</span>
                      <strong>{formatMetric(orderFlowExperiment.summary?.expected_pnl_mean ?? '-')}</strong>
                      <small>P05 {formatMetric(orderFlowExperiment.summary?.worst_case_pnl_p05 ?? '-')} / P95 {formatMetric(orderFlowExperiment.summary?.best_case_pnl_p95 ?? '-')}</small>
                    </article>
                    <article className={styles.metricCard}>
                      <span className={styles.metricLabel}>P(loss)</span>
                      <strong>{formatPercent(orderFlowExperiment.summary?.p_loss_mean ?? '-')}</strong>
                      <small>{l('Pass rate', '通过率')} {formatPercent(orderFlowExperiment.summary?.pass_rate ?? '-')}</small>
                    </article>
                    <article className={styles.metricCard}>
                      <span className={styles.metricLabel}>{l('Execution Quality', '执行质量')}</span>
                      <strong>{formatPercent(orderFlowExperiment.summary?.fill_probability_mean ?? '-')}</strong>
                      <small>{l('Expected slippage', '预期滑点')} {formatMetric(orderFlowExperiment.summary?.expected_slippage_mean ?? '-')}</small>
                    </article>
                  </div>
                  <div className={styles.resultRow}>
                    <span>{l('Suggested Action', '建议动作')}</span>
                    <strong>{toText(orderFlowExperiment.summary?.recommended_action ?? '-')}</strong>
                  </div>
                  <div className={styles.actionRow}>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() =>
                        applyRecommendedParams(
                          toText(orderFlowExperiment.scenarioResults[0]?.name ?? ''),
                          toText(orderFlowExperiment.summary?.recommended_action ?? '')
                        )
                      }
                    >
                      {l('Apply Suggested Parameters', '应用建议参数')}
                    </button>
                  </div>
                  <div className={styles.resultRow}>
                    <span>{l('Baseline Evidence', '基线证据')}</span>
                    <strong>
                      {l('dry-run samples', 'dry-run 样本')} {orderFlowExperiment.relatedDryRunRows.length} / sim runs {orderFlowExperiment.relatedSimRuns.length} / counterfactual {orderFlowExperiment.relatedCounterfactualRows.length}
                    </strong>
                  </div>
                  <div className={styles.resultRow}>
                    <span>{l('Audit Sample Pool', '审计样本池')}</span>
                    <strong>
                      total {formatMetric(auditAnalytics.summary.total ?? 0)} / dry-run {formatMetric(auditAnalytics.summary.dry_run ?? 0)} / live {formatMetric(auditAnalytics.summary.live ?? 0)}
                    </strong>
                  </div>
                </div>
              ) : null}
              {orderFlowExperiment.scenarioResults.length > 0 ? (
                <div className={styles.resultPanel}>
                  <h4>{l('Scenario Comparison Experiment', '场景对比实验')}</h4>
                  <div className={styles.compactValueGrid}>
                  {orderFlowExperiment.scenarioResults.map((row) => (
                    <div key={toText(row.name)} className={styles.scenarioRow}>
                      <strong>{`${toText(row.label ?? row.name)}${row.selected ? l(' (Current)', '（本次）') : ''}`}</strong>
                      <div className={styles.cardMeta}>{l(`Expected performance ${formatMetric(row.mean_expected_pnl)}`, `期望绩效 ${formatMetric(row.mean_expected_pnl)}`)}</div>
                      <div className={styles.cardMeta}>{`P(loss) ${formatPercent(row.p_loss_mean)}`}</div>
                      <div className={styles.cardMeta}>{l(`Pass rate ${formatPercent(row.pass_rate)} / Fill rate ${formatPercent(row.fill_probability_mean)}`, `通过率 ${formatPercent(row.pass_rate)} / 成交率 ${formatPercent(row.fill_probability_mean)}`)}</div>
                      <div className={styles.cardMeta}>{toText(row.verdict ?? '-')}</div>
                      <div className={styles.actionRow}>
                        <button
                          type="button"
                          className={styles.compactButton}
                          onClick={() => applyRecommendedParams(toText(row.name), toText(row.verdict))}
                        >
                          {l('Apply Suggested Parameters', '应用建议参数')}
                        </button>
                      </div>
                    </div>
                  ))}
                  </div>
                </div>
              ) : null}
              {orderFlowExperiment.expectedPnlDistribution.length > 0 ? (
                <div className={styles.resultPanel}>
                  <h4>{l('Performance Distribution', '绩效分布')}</h4>
                  <div className={styles.compactValueGrid}>
                    {orderFlowExperiment.expectedPnlDistribution.map((bucket) => (
                      <div key={toText(bucket.label)} className={styles.valueCard}>
                        <span>{toText(bucket.label)}</span>
                        <strong>{formatPercent(bucket.probability)}</strong>
                      </div>
                    ))}
                    {orderFlowExperiment.pLossDistribution.map((bucket) => (
                      <div key={`p-loss-${toText(bucket.label)}`} className={styles.valueCard}>
                        <span>{`P(loss) ${toText(bucket.label)}`}</span>
                        <strong>{formatPercent(bucket.probability)}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
              {orderFlowExperiment.recommendations.length > 0 ? (
                <div className={styles.resultPanel}>
                  <h4>{l('Experiment Conclusion', '实验结论')}</h4>
                  {orderFlowExperiment.recommendations.map((item) => (
                    <div key={item} className={styles.reportText}>{item}</div>
                  ))}
                </div>
              ) : null}
              {latestIntent ? (
                <div className={styles.resultPanel}>
                  <h4>{l('Latest Real Flow Result', '最近一次真实链路结果')}</h4>
                  <div className={styles.compactValueGrid}>
                    <div className={styles.valueCard}><span>Symbol / Side</span><strong>{`${toText(latestIntent.symbol)} / ${toText(latestIntent.side)}`}</strong></div>
                    <div className={styles.valueCard}><span>{l('Quantity', '数量')}</span><strong>{toText(latestIntent.quantity ?? '-')}</strong></div>
                    <div className={styles.valueCard}><span>{l('Strategy', '策略')}</span><strong>{toText(latestIntent.strategy_id ?? '-')}</strong></div>
                    <div className={styles.valueCard}><span>{l('Trigger Reason', '触发原因')}</span><strong>{toText(latestIntent.reason ?? '-')}</strong></div>
                  </div>
                  <div className={styles.resultRow}><span>{l('Mode', '模式')}</span><strong>{isDryRunIntent(latestIntent) ? 'Dry-Run' : latestIntent.order ? 'Live Execute' : 'No Simulation'}</strong></div>
                  <div className={styles.resultRow}>
                    <span>{l('Order Result', '订单结果')}</span>
                    <strong>
                      {latestIntent.order && typeof latestIntent.order === 'object'
                        ? toText((latestIntent.order as Record<string, unknown>).status) || 'Submitted'
                        : l('Not submitted', '未提交')}
                    </strong>
                  </div>
                  <div className={styles.resultRow}>
                    <span>{l('Description', '说明')}</span>
                    <strong>
                      {isDryRunIntent(latestIntent)
                        ? l('The current mode only generates an experimental flow and will not place a real order.', '当前模式仅生成实验链路，不会真正发单。')
                        : latestIntent.order
                          ? l('This sample reached the real order-placement flow.', '该样本已经走到真实下单链路。')
                          : l('This sample only completed flow validation and did not generate a real order.', '该样本仅完成了链路验证，没有生成真实订单。')}
                    </strong>
                  </div>
                </div>
              ) : null}
              <div className={styles.resultPanel}>
                <h4>Execution Plan Preview</h4>
                <div className={styles.compactValueGrid}>
                  <div className={styles.valueCard}><span>Run Mode</span><strong>{executionPlanPreview.runMode}</strong></div>
                  <div className={styles.valueCard}><span>Timeout / MC Paths</span><strong>{executionPlanPreview.timeoutMs} ms / {executionPlanPreview.mcPaths}</strong></div>
                  <div className={styles.valueCard}><span>Slices / Interval</span><strong>{executionPlanPreview.slices} / {executionPlanPreview.sliceInterval}s</strong></div>
                  <div className={styles.valueCard}><span>Order Type</span><strong>{executionPlanPreview.orderType}</strong></div>
                  <div className={styles.valueCard}><span>Limit Offset</span><strong>{executionPlanPreview.limitOffset}</strong></div>
                  <div className={styles.valueCard}><span>Fallback</span><strong>{executionPlanPreview.fallback}</strong></div>
                  <div className={styles.valueCard}><span>TIF / Max Slippage</span><strong>{executionPlanPreview.tif} / {executionPlanPreview.maxSlippage}</strong></div>
                </div>
              </div>
              <div className={styles.resultPanel}>
                <h4>{l('Experiment Reports', '实验报告列表')}</h4>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      {[
                        ['source', l('Source', '来源')],
                        ['scenario', l('Scenario', '场景')],
                        ['expectedPnl', l('Expected Performance', '期望绩效')],
                        ['pLoss', 'P(loss)'],
                        ['quality', l('Execution Quality', '执行质量')],
                        ['updatedAt', l('Time', '时间')]
                      ].map(([key, label]) => (
                        <th key={key}>
                          <button
                            type="button"
                            className={styles.sortButton}
                            onClick={() =>
                              setExperimentSort((prev) => ({
                                key: key as 'source' | 'scenario' | 'expectedPnl' | 'pLoss' | 'quality' | 'updatedAt',
                                direction: prev.key === key && prev.direction === 'desc' ? 'asc' : 'desc'
                              }))
                            }
                          >
                            {label}
                          </button>
                        </th>
                      ))}
                      <th>{l('Parameter Differences', '参数区别')}</th>
                      <th>{l('Suggestion', '建议')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedExperimentRows.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <div className={styles.tableCellStack}>
                            <strong>{row.source}</strong>
                            <span>{row.sourceHint}</span>
                          </div>
                        </td>
                        <td>{row.scenario}</td>
                        <td>{formatMetric(row.expectedPnl)}</td>
                        <td>{formatPercent(row.pLoss)}</td>
                        <td>{row.quality == null ? '-' : formatPercent(row.quality)}</td>
                        <td>{row.updatedAt || '-'}</td>
                        <td>
                          <div className={styles.tableCellStack}>
                            {row.parameters.map((item: string) => (
                              <span key={item}>{item}</span>
                            ))}
                          </div>
                        </td>
                        <td>
                          <div className={styles.tableActionCell}>
                            <span>{explainSuggestion(row.suggestion)}</span>
                            <div className={styles.inlineActionRow}>
                              {row.reportId ? (
                                <button
                                  type="button"
                                  className={styles.compactButton}
                                  onClick={() => void handleOpenOrderFlowReport(row.reportId)}
                                >
                                  {l('View Report', '查看报告')}
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className={styles.compactButton}
                                onClick={() => applyRecommendedParams(row.scenarioKey, row.suggestion)}
                              >
                                {l('Apply Suggestion', '应用建议')}
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className={styles.paginationRow}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={experimentPage <= 1}
                    onClick={() => setExperimentPage((prev) => Math.max(1, prev - 1))}
                  >
                    {l('Previous Page', '上一页')}
                  </button>
                  <span>{`${experimentPage} / ${experimentPageCount}`}</span>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={experimentPage >= experimentPageCount}
                    onClick={() => setExperimentPage((prev) => Math.min(experimentPageCount, prev + 1))}
                  >
                    {l('Next Page', '下一页')}
                  </button>
                </div>
              </div>
              {pagedExperimentRows.length > 0 ? (
                <div className={styles.resultPanel}>
                  <h4>{l('Report Field Guide', '报告字段说明')}</h4>
                  {pagedExperimentRows.slice(0, 3).map((row) => (
                    <div key={`explain-${row.id}`} className={styles.reportText}>
                      {l(`${row.source}: Expected performance ${formatMetric(row.expectedPnl)} is the average expected result for this parameter set in the current samples; higher is better. P(loss) ${formatPercent(row.pLoss)} is the probability of a loss; lower is better. Execution quality ${row.quality == null ? '-' : formatPercent(row.quality)} reflects fill/pass performance; higher is more stable. The suggestion “${row.suggestion}” directly affects slices, timeout, fallback, and TIF, changing fill speed and risk exposure.`, `${row.source}：期望绩效 ${formatMetric(row.expectedPnl)} 表示这组参数在本轮样本中的平均预期结果，越高越好；P(loss) ${formatPercent(row.pLoss)} 表示出现亏损结果的概率，越低越好；执行质量 ${row.quality == null ? '-' : formatPercent(row.quality)} 表示成交/通过表现，越高越稳定。建议“${row.suggestion}”会直接影响切片数、timeout、fallback 和 TIF，从而改变成交速度与风险暴露。`)}
                    </div>
                  ))}
                </div>
              ) : null}
            </section>
          </div>
        </section>
      ) : null}

      {activeTab === 'simulation' ? (
        <section className={styles.section}>
          <div className={`${styles.boardGrid} ${styles.quarterSplit}`}>
            <section className={styles.panel}>
              <h3>{l('Probability Simulation', '概率仿真触发')}</h3>
              <form className={styles.formStack} onSubmit={handleEstimateSimulation}>
                <label>
                  <span>{l('Symbol (position / recent trade)', 'Symbol（持仓 / 最近交易）')}</span>
                  <input
                    list="console-sim-symbol-options"
                    value={simulationForm.symbol}
                    onChange={(event) => {
                      const nextSymbol = event.target.value.toUpperCase();
                      setSimulationForm((prev) => ({ ...prev, symbol: nextSymbol }));
                      setIntentForm((prev) => ({ ...prev, symbol: nextSymbol }));
                    }}
                  />
                </label>
                <datalist id="console-sim-symbol-options">
                  {symbolOptions.map((item) => (
                    <option key={item} value={item} />
                  ))}
                </datalist>
                <label>
                  <span>Side</span>
                  <select
                    value={simulationForm.side}
                    onChange={(event) => {
                      setSimulationForm((prev) => ({ ...prev, side: event.target.value }));
                      setIntentForm((prev) => ({ ...prev, side: event.target.value }));
                    }}
                  >
                    <option value="SELL">SELL</option>
                    <option value="BUY">BUY</option>
                  </select>
                </label>
                <label>
                  <span>Quantity</span>
                  <input
                    value={simulationForm.quantity}
                    onChange={(event) => {
                      setSimulationForm((prev) => ({ ...prev, quantity: event.target.value }));
                      setIntentForm((prev) => ({ ...prev, quantity: event.target.value }));
                    }}
                  />
                </label>
                <label>
                  <span>{l('Entry Price (can follow market)', 'Entry Price（可跟随市场价）')}</span>
                  <div className={styles.inlineRow}>
                    <input
                      value={simulationForm.entryPrice}
                      onChange={(event) => setSimulationForm((prev) => ({ ...prev, entryPrice: event.target.value }))}
                    />
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => setSimulationForm((prev) => ({ ...prev, entryPrice: prev.markPrice }))}
                    >
                      {l('Follow Market', '跟随 Market')}
                    </button>
                  </div>
                </label>
                <label>
                  <span>{l('Market Price (realtime snapshot)', 'Market Price（实时行情快照）')}</span>
                  <div className={styles.inlineRow}>
                    <input
                      value={simulationForm.markPrice}
                      onChange={(event) => setSimulationForm((prev) => ({ ...prev, markPrice: event.target.value }))}
                    />
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => void handleRefreshMarketPrice()}
                    >
                      {l('Refresh Market Data', '刷新行情')}
                    </button>
                  </div>
                </label>
                <label>
                  <span>Horizon (s)</span>
                  <input
                    value={simulationForm.horizonSeconds}
                    onChange={(event) => setSimulationForm((prev) => ({ ...prev, horizonSeconds: event.target.value }))}
                  />
                </label>
                <button type="submit" className={styles.primaryButton} disabled={simulationSubmitting}>
                  {simulationSubmitting ? l('Simulating...', '仿真中...') : l('Run Synchronous Simulation', '执行同步仿真')}
                </button>
              </form>
              <div className={styles.resultPanel}>
                <div className={styles.resultRow}><span>{l('Current Runtime Mode', '当前运行模式')}</span><strong>{currentMode}</strong></div>
                <div className={styles.resultRow}><span>{l('Description', '说明')}</span><strong>{currentMode === 'dry-run' ? l('Record recommendations only; real orders are unaffected', '只记录建议，不影响真实下单') : currentMode === 'live' ? l('Recommendations may affect the real order flow', '建议可影响真实订单流') : l('Simulation disabled', '仿真未启用')}</strong></div>
                <div className={styles.resultRow}><span>Market Price</span><strong>{simulationForm.markPrice || '-'}</strong></div>
                <div className={styles.resultRow}><span>Entry Price</span><strong>{simulationForm.entryPrice || '-'}</strong></div>
                <div className={styles.resultRow}><span>{l('Market Data Source', '行情来源')}</span><strong>{marketPriceSource}</strong></div>
                <div className={styles.resultRow}><span>{l('Market Data Time', '行情时间')}</span><strong>{marketPriceUpdatedAt}</strong></div>
              </div>
            </section>

            <section className={styles.panel}>
              <h3>{l('Simulation Templates and Results', '仿真模板与结果')}</h3>
              {simulationTemplates.length > 0 ? (
                <label className={styles.compactField}>
                  <span>{l('Current Template', '当前模板')}</span>
                  <select
                    value={templateDraft.templateId}
                    onChange={(event) => {
                      const template = simulationTemplates.find((item) => item.template_id === event.target.value);
                      if (template) {
                        applyTemplateToConsole(template);
                      }
                    }}
                  >
                    {simulationTemplates.map((item) => (
                      <option key={item.template_id} value={item.template_id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <div className={styles.emptyState}>{l('Preparing default Simulation templates...', '正在准备默认 Simulation 模板...')}</div>
              )}
              <div className={styles.templateList}>
                {simulationTemplates.length === 0 ? <div className={styles.emptyState}>{l('No Simulation templates.', '暂无 Simulation 模板')}</div> : null}
                {simulationTemplates.map((item) => (
                  <div key={item.template_id} className={styles.templateCard}>
                    <strong>{item.name}</strong>
                    <span>{item.template_id}</span>
                    <small>{item.enabled ? l('Enabled', '启用') : l('Disabled', '禁用')}</small>
                    <small>
                      timeout={toText(item.config.timeout_ms ?? '-')} / mc_paths={toText(item.config.mc_paths ?? '-')} /
                      mode={toText(item.config.run_mode ?? '-')}
                    </small>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => applyTemplateToConsole(item)}
                    >
                      {l('Apply to Current Simulation', '应用到当前仿真')}
                    </button>
                  </div>
                ))}
              </div>
              {latestEstimate ? (
                <div className={styles.resultPanel}>
                  <h4>{l('Latest Simulation', '最近一次仿真')}</h4>
                  <div className={styles.resultRow}><span>Sim Run</span><strong>{latestSimulationSummary?.simRunId ?? latestEstimate.sim_run_id}</strong></div>
                  <div className={styles.resultRow}><span>Exec Plan</span><strong>{latestSimulationSummary?.execPlanId ?? latestEstimate.exec_plan_id ?? '-'}</strong></div>
                  <div className={styles.resultRow}><span>Expected Value</span><strong>{toText(latestSimulationSummary?.ev ?? '-')}</strong></div>
                  <div className={styles.resultRow}><span>VaR 95</span><strong>{toText(latestSimulationSummary?.var95 ?? '-')}</strong></div>
                  <div className={styles.resultRow}><span>ES 95</span><strong>{toText(latestSimulationSummary?.es95 ?? '-')}</strong></div>
                  <div className={styles.resultRow}><span>P(loss)</span><strong>{toText(latestSimulationSummary?.pLoss ?? '-')}</strong></div>
                  <div className={styles.resultRow}><span>Fill Prob</span><strong>{toText(latestSimulationSummary?.fillProb ?? '-')}</strong></div>
                  <div className={styles.resultRow}><span>Expected Slippage</span><strong>{toText(latestSimulationSummary?.expectedSlippage ?? '-')}</strong></div>
                  <div className={styles.resultRow}><span>Exit Urgency</span><strong>{toText(latestSimulationSummary?.urgency ?? '-')}</strong></div>
                  <div className={styles.resultRow}><span>Order Type</span><strong>{toText(latestSimulationSummary?.orderType ?? '-')}</strong></div>
                  <div className={styles.resultRow}><span>Slices</span><strong>{toText(latestSimulationSummary?.slices ?? '-')}</strong></div>
                  <div className={styles.resultRow}><span>Slice Interval (s)</span><strong>{toText(latestSimulationSummary?.sliceInterval ?? '-')}</strong></div>
                  <div className={styles.resultRow}><span>Limit Offset Ticks</span><strong>{toText(latestSimulationSummary?.limitOffset ?? '-')}</strong></div>
                  <div className={styles.resultRow}><span>Fallback Order Type</span><strong>{toText(latestSimulationSummary?.fallbackType ?? '-')}</strong></div>
                  <div className={styles.resultRow}><span>Run Status</span><strong>{toText(latestSimulationSummary?.status ?? latestRunResult?.status ?? '-')}</strong></div>
                  <div className={styles.resultRow}>
                    <span>{l('Recommended Action', '推荐动作说明')}</span>
                    <strong>
                      {(Number(latestSimulationSummary?.pLoss ?? 0) > 0.25
                        ? l('P(loss) is elevated; a faster, higher-urgency exit is recommended.', 'P(loss) 偏高，建议快速退出（更高 urgency）')
                        : l('P(loss) is controlled; prioritize sliced limit execution.', 'P(loss) 可控，优先限价分片执行')) +
                        `；fallback=${toText(latestSimulationSummary?.fallbackType ?? '-')}`}
                    </strong>
                  </div>
                </div>
              ) : null}
            </section>
          </div>
        </section>
      ) : null}

      {activeTab === 'templates' ? (
        <section className={styles.section}>
          <div className={`${styles.boardGrid} ${styles.quarterSplit}`}>
            <section className={styles.panel}>
              <h3>Exit Templates</h3>
              <div className={styles.resultPanel}>
                <div className={styles.resultRow}><span>{l('Current Order Flow Version', '当前 Order Flow 版本')}</span><strong>{orderFlowConfig?.version ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>{l('Referenced Symbols', '引用标的')}</span><strong>{symbolOptions.slice(0, 6).join(' / ') || '-'}</strong></div>
                <div className={styles.resultRow}><span>{l('Referenced Strategies', '引用策略')}</span><strong>{intentForm.strategyId || 'console'}</strong></div>
              </div>
              <div className={styles.templateList}>
                {exitTemplates.length === 0 ? <div className={styles.emptyState}>{l('No Exit templates', '暂无 Exit 模板')}</div> : null}
                {exitTemplates.map((item, index) => (
                  <div key={item.id} className={styles.templateCard}>
                    <strong>{item.name}</strong>
                    <span>ID: {item.id}</span>
                    <small>{l('Status:', '状态:')} {item.enabled ? l('Enabled', '启用') : l('Disabled', '禁用')}</small>
                    <small>{l('Version:', '版本序号:')} {index + 1}</small>
                  </div>
                ))}
              </div>
            </section>
            <section className={styles.panel}>
              <h3>Simulation Templates（CRUD）</h3>
              <button
                type="button"
                className={styles.secondaryButton}
                disabled={templateSaving}
                onClick={async () => {
                  if (!token) {
                    return;
                  }
                  setTemplateSaving(true);
                  setError(null);
                  try {
                    const created = await Promise.all(
                      DEFAULT_SIM_TEMPLATES.map((item) => saveSimulationTemplate(token, item))
                    );
                    const refreshed = await listSimulationTemplates(token);
                    setSimulationTemplates(refreshed);
                    setTemplateSeeded(true);
                    if (created[0]) {
                      loadTemplateDraft(created[0]);
                    }
                  } catch (err) {
                    setError(err instanceof Error ? err.message : l('Failed to install default Simulation templates', '安装默认 Simulation 模板失败'));
                  } finally {
                    setTemplateSaving(false);
                  }
                }}
              >
                {templateSaving ? l('Processing...', '处理中...') : l('Install / Reset Default Templates', '安装 / 重置默认模板')}
              </button>
              <form
                className={styles.formStack}
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleSaveTemplate();
                }}
              >
                <label className={styles.compactField}>
                  <span>Template ID</span>
                  <input
                    value={templateDraft.templateId}
                    onChange={(event) =>
                      setTemplateDraft((prev) => ({ ...prev, templateId: event.target.value }))
                    }
                  />
                </label>
                <label className={styles.compactField}>
                  <span>Name</span>
                  <input
                    value={templateDraft.name}
                    onChange={(event) =>
                      setTemplateDraft((prev) => ({ ...prev, name: event.target.value }))
                    }
                  />
                </label>
                <div className={styles.previewGrid}>
                  <label className={styles.compactField}>
                    <span>Enabled</span>
                    <select
                      value={templateDraft.enabled ? 'true' : 'false'}
                      onChange={(event) =>
                        setTemplateDraft((prev) => ({
                          ...prev,
                          enabled: event.target.value === 'true'
                        }))
                      }
                    >
                      <option value="true">true</option>
                      <option value="false">false</option>
                    </select>
                  </label>
                  <label className={styles.compactField}>
                    <span>Run Mode</span>
                    <select
                      value={templateDraft.runMode}
                      onChange={(event) =>
                        setTemplateDraft((prev) => ({ ...prev, runMode: event.target.value }))
                      }
                    >
                      <option value="sync">sync</option>
                      <option value="async">async</option>
                    </select>
                  </label>
                  <label className={styles.compactField}>
                    <span>Objective</span>
                    <input
                      value={templateDraft.objective}
                      onChange={(event) =>
                        setTemplateDraft((prev) => ({ ...prev, objective: event.target.value }))
                      }
                    />
                  </label>
                  <label className={styles.compactField}>
                    <span>Order Type</span>
                    <input
                      value={templateDraft.orderType}
                      onChange={(event) =>
                        setTemplateDraft((prev) => ({ ...prev, orderType: event.target.value.toUpperCase() }))
                      }
                    />
                  </label>
                  <label className={styles.compactField}>
                    <span>Fallback Order Type</span>
                    <input
                      value={templateDraft.fallbackOrderType}
                      onChange={(event) =>
                        setTemplateDraft((prev) => ({
                          ...prev,
                          fallbackOrderType: event.target.value.toUpperCase()
                        }))
                      }
                    />
                  </label>
                  <label className={styles.compactField}>
                    <span>Timeout (ms)</span>
                    <input
                      value={templateDraft.timeoutMs}
                      onChange={(event) =>
                        setTemplateDraft((prev) => ({ ...prev, timeoutMs: event.target.value }))
                      }
                    />
                  </label>
                  <label className={styles.compactField}>
                    <span>MC Paths</span>
                    <input
                      value={templateDraft.mcPaths}
                      onChange={(event) =>
                        setTemplateDraft((prev) => ({ ...prev, mcPaths: event.target.value }))
                      }
                    />
                  </label>
                  <label className={styles.compactField}>
                    <span>Slice Count</span>
                    <input
                      value={templateDraft.sliceCount}
                      onChange={(event) =>
                        setTemplateDraft((prev) => ({ ...prev, sliceCount: event.target.value }))
                      }
                    />
                  </label>
                </div>
                <div className={styles.inlineRow}>
                  <button type="submit" className={styles.primaryButton} disabled={templateSaving}>
                    {templateSaving ? l('Saving...', '保存中...') : l('Save Simulation Template', '保存 Simulation 模板')}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={templateSaving}
                    onClick={() => void handleCloneTemplate()}
                  >
                    {l('Clone Current Template', '克隆当前模板')}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={templateSaving}
                    onClick={() => void handleDeleteTemplate(templateDraft.templateId)}
                  >
                    {l('Delete Current Template', '删除当前模板')}
                  </button>
                </div>
              </form>
              <div className={styles.templateList}>
                {simulationTemplates.length === 0 ? <div className={styles.emptyState}>{l('No Simulation templates', '暂无 Simulation 模板')}</div> : null}
                {simulationTemplates.map((item, index) => (
                  <button
                    key={item.template_id}
                    type="button"
                    className={styles.templateCard}
                    onClick={() => loadTemplateDraft(item)}
                  >
                    <strong>{item.name}</strong>
                    <span>ID: {item.template_id}</span>
                    <small>{l('Status:', '状态:')} {item.enabled ? l('Enabled', '启用') : l('Disabled', '禁用')}</small>
                    <small>{l('Version:', '版本序号:')} {index + 1}</small>
                    <small>
                      timeout={toText(item.config.timeout_ms ?? '-')} / mc_paths={toText(item.config.mc_paths ?? '-')}
                    </small>
                  </button>
                ))}
              </div>
              <div className={styles.resultPanel}>
                <div className={styles.resultRow}><span>{l('Bound Version', '绑定版本')}</span><strong>{orderFlowConfig?.version ?? '-'}</strong></div>
                <div className={styles.resultRow}>
                  <span>{l('Template Reference Scope', '模板引用范围')}</span>
                  <strong>
                    {toText((featureFlagsParams.template_allowlist as string[] | undefined)?.join(' / ') || 'all')}
                  </strong>
                </div>
                <div className={styles.resultRow}><span>{l('Referenced Strategy', '引用策略')}</span><strong>{intentForm.strategyId || 'console'}</strong></div>
              </div>
            </section>
          </div>
        </section>
      ) : null}

      {activeTab === 'feature-flags' ? (
        <section className={styles.section}>
          <div className={`${styles.boardGrid} ${styles.quarterSplit}`}>
            <section className={styles.panel}>
              <h3>Feature Flags</h3>
              <div className={styles.resultPanel}>
                <div className={styles.resultRow}><span>Execution Mode</span><strong>{simSettings?.execution_mode ?? simSettings?.effective_mode ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>Config Version</span><strong>{orderFlowConfig?.version ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>Last Updated By</span><strong>{orderFlowConfig?.updated_by ?? '-'}</strong></div>
              </div>
              <div className={styles.resultPanel}>
                <h4>{l('Rollout Scope', '灰度范围')}</h4>
                <label className={styles.compactField}>
                  <span>{l('Symbol Allowlist (comma-separated)', 'Symbol Allowlist（逗号分隔）')}</span>
                  <input
                    value={toText((featureFlagsParams.symbol_allowlist as string[] | undefined)?.join(',') ?? '')}
                    onChange={(event) =>
                      updateOrderFlowNodeParam(
                        'feature_flags',
                        'symbol_allowlist',
                        event.target.value
                          .split(',')
                          .map((item) => item.trim().toUpperCase())
                          .filter(Boolean)
                      )
                    }
                  />
                </label>
                <label className={styles.compactField}>
                  <span>{l('Strategy Allowlist (comma-separated)', 'Strategy Allowlist（逗号分隔）')}</span>
                  <input
                    value={toText((featureFlagsParams.strategy_allowlist as string[] | undefined)?.join(',') ?? '')}
                    onChange={(event) =>
                      updateOrderFlowNodeParam(
                        'feature_flags',
                        'strategy_allowlist',
                        event.target.value
                          .split(',')
                          .map((item) => item.trim())
                          .filter(Boolean)
                      )
                    }
                  />
                </label>
                <label className={styles.compactField}>
                  <span>{l('Template Allowlist (comma-separated)', 'Template Allowlist（逗号分隔）')}</span>
                  <input
                    value={toText((featureFlagsParams.template_allowlist as string[] | undefined)?.join(',') ?? '')}
                    onChange={(event) =>
                      updateOrderFlowNodeParam(
                        'feature_flags',
                        'template_allowlist',
                        event.target.value
                          .split(',')
                          .map((item) => item.trim())
                          .filter(Boolean)
                      )
                    }
                  />
                </label>
                <label className={styles.compactField}>
                  <span>Rollout Percent</span>
                  <input
                    value={toText(featureFlagsParams.rollout_percent ?? '100')}
                    onChange={(event) =>
                      updateOrderFlowNodeParam(
                        'feature_flags',
                        'rollout_percent',
                        Math.max(0, Math.min(100, Number(event.target.value || 0)))
                      )
                    }
                  />
                </label>
              </div>
              <div className={styles.resultPanel}>
                <h4>{l('Strategy-level Runtime Simulation Rollout', '策略级 Runtime Simulation 灰度')}</h4>
                <label className={styles.compactField}>
                  <span>Enforcement Mode</span>
                  <select
                    value={toText(featureFlagsParams.runtime_simulation_mode ?? 'shadow')}
                    onChange={(event) => updateOrderFlowNodeParam('feature_flags', 'runtime_simulation_mode', event.target.value)}
                  >
                    <option value="shadow">shadow</option>
                    <option value="advisory">advisory</option>
                    <option value="degrade">degrade</option>
                    <option value="block">block</option>
                  </select>
                </label>
                <label className={styles.compactField}>
                  <span>Max P(loss)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="1"
                    value={toText(featureFlagsParams.runtime_max_p_loss ?? '0.35')}
                    onChange={(event) =>
                      updateOrderFlowNodeParam(
                        'feature_flags',
                        'runtime_max_p_loss',
                        Math.max(0, Math.min(1, Number(event.target.value || 0)))
                      )
                    }
                  />
                </label>
                <label className={styles.compactField}>
                  <span>Min Fill Probability</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="1"
                    value={toText(featureFlagsParams.runtime_min_fill_probability ?? '0.55')}
                    onChange={(event) =>
                      updateOrderFlowNodeParam(
                        'feature_flags',
                        'runtime_min_fill_probability',
                        Math.max(0, Math.min(1, Number(event.target.value || 0)))
                      )
                    }
                  />
                </label>
                <label className={styles.compactField}>
                  <span>Max Expected Slippage</span>
                  <input
                    type="number"
                    step="0.25"
                    min="0"
                    value={toText(featureFlagsParams.runtime_max_expected_slippage ?? '4')}
                    onChange={(event) =>
                      updateOrderFlowNodeParam(
                        'feature_flags',
                        'runtime_max_expected_slippage',
                        Math.max(0, Number(event.target.value || 0))
                      )
                    }
                  />
                </label>
                <label className={styles.compactField}>
                  <span>Degrade Quantity Multiplier</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    max="1"
                    value={toText(featureFlagsParams.runtime_degrade_quantity_multiplier ?? '0.5')}
                    onChange={(event) =>
                      updateOrderFlowNodeParam(
                        'feature_flags',
                        'runtime_degrade_quantity_multiplier',
                        Math.max(0, Math.min(1, Number(event.target.value || 0)))
                      )
                    }
                  />
                </label>
                <label className={styles.compactField}>
                  <span>Degrade Order Type</span>
                  <select
                    value={toText(featureFlagsParams.runtime_degrade_order_type ?? 'LIMIT')}
                    onChange={(event) => updateOrderFlowNodeParam('feature_flags', 'runtime_degrade_order_type', event.target.value)}
                  >
                    <option value="LIMIT">LIMIT</option>
                    <option value="MARKET">MARKET</option>
                  </select>
                </label>
                <label className={styles.compactField}>
                  <span>Limit Offset Ticks</span>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={toText(featureFlagsParams.runtime_degrade_limit_offset_ticks ?? '1')}
                    onChange={(event) =>
                      updateOrderFlowNodeParam(
                        'feature_flags',
                        'runtime_degrade_limit_offset_ticks',
                        Math.max(0, Number(event.target.value || 0))
                      )
                    }
                  />
                </label>
                <div className={styles.resultRow}>
                  <span>Promotion Path</span>
                  <strong>shadow {'->'} advisory {'->'} degrade/block</strong>
                </div>
              </div>
              <div className={styles.resultPanel}>
                <h4>{l('Configuration Snapshot', '配置快照')}</h4>
                {orderFlowSnapshots.slice(0, 5).map((snapshot) => (
                  <div key={`${snapshot.version}-${snapshot.updated_at}`} className={styles.resultRow}>
                    <span>v{snapshot.version}</span>
                    <strong>{snapshot.updated_at ?? '-'} / {snapshot.updated_by ?? '-'}</strong>
                  </div>
                ))}
              </div>
            </section>
            <section className={styles.panel}>
              <h3>Runtime Controls</h3>
              <div className={styles.resultPanel}>
                <label className={styles.compactField}>
                  <span>{l('Execution Mode', '执行模式')}</span>
                  <select
                    disabled={simSettingsSaving}
                    value={simSettings?.execution_mode ?? currentMode}
                    onChange={(event) =>
                      void handleSimSettingToggle({
                        execution_mode: event.target.value
                      })
                    }
                  >
                    <option value="disabled">disabled</option>
                    <option value="dry-run">dry-run</option>
                    <option value="live">live</option>
                  </select>
                </label>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={orderFlowSaving || !orderFlowConfig}
                  onClick={() => void handleSaveOrderFlowConfig()}
                >
                  {orderFlowSaving ? l('Saving...', '保存中...') : l('Save Rollout Configuration', '保存灰度配置')}
                </button>
              </div>
            </section>
          </div>
        </section>
      ) : null}

      {activeTab === 'sim-runs' ? (
        <section className={styles.section}>
          <div className={`${styles.boardGrid} ${styles.quarterSplit}`}>
            <section className={styles.panel}>
              <h3>{l('Sim Runs Console', 'Sim Runs 控制台')}</h3>
              <label className={styles.compactField}>
                <span>{l('Status Filter', '状态筛选')}</span>
                <select value={simRunsStatusFilter} onChange={(event) => setSimRunsStatusFilter(event.target.value)}>
                  <option value="all">all</option>
                  <option value="completed">completed</option>
                  <option value="cancelled">cancelled</option>
                  <option value="failed">failed</option>
                </select>
              </label>
              <label className={styles.compactField}>
                <span>{l('Run ID Filter', 'Run ID 筛选')}</span>
                <input
                  value={simRunsIdFilter}
                  onChange={(event) => setSimRunsIdFilter(event.target.value)}
                  placeholder={l('e.g. sr_205d95ff3b6b', '例如 sr_205d95ff3b6b')}
                />
              </label>
              <label className={styles.compactField}>
                <span>{l('Decision Trace Filter', 'Decision Trace 筛选')}</span>
                <input
                  value={simRunsDecisionTraceFilter}
                  onChange={(event) => setSimRunsDecisionTraceFilter(event.target.value)}
                  placeholder={l('e.g. dt_xxxxx', '例如 dt_xxxxx')}
                />
              </label>
              <label className={styles.compactField}>
                <span>{l('Symbol Filter', 'Symbol 筛选')}</span>
                <input
                  value={simRunsSymbolFilter}
                  onChange={(event) => setSimRunsSymbolFilter(event.target.value)}
                  placeholder={l('e.g. MNQ', '例如 MNQ')}
                />
              </label>
              <label className={styles.compactField}>
                <span>{l('Strategy Filter', 'Strategy 筛选')}</span>
                <input
                  value={simRunsStrategyFilter}
                  onChange={(event) => setSimRunsStrategyFilter(event.target.value)}
                  placeholder={l('e.g. console', '例如 console')}
                />
              </label>
              <label className={styles.compactField}>
                <span>{l('Time Range', '时间范围')}</span>
                <select value={simRunsTimeRange} onChange={(event) => setSimRunsTimeRange(event.target.value as 'all' | '1h' | '24h' | '7d')}>
                  <option value="all">all</option>
                  <option value="1h">last 1h</option>
                  <option value="24h">last 24h</option>
                  <option value="7d">last 7d</option>
                </select>
              </label>
              <div className={styles.resultPanel}>
                <div className={styles.resultRow}><span>{l('Asset-level Runs', '资产级运行数')}</span><strong>{filteredSimRunsRows.length}</strong></div>
                <div className={styles.resultRow}><span>{l('Strategy-level Records', '策略级记录数')}</span><strong>{filteredStrategyRuntimeRows.length}</strong></div>
                <div className={styles.resultRow}><span>{l('Refresh Status', '刷新状态')}</span><strong>{simRunsRefreshing ? 'refreshing' : 'idle'}</strong></div>
                <div className={styles.resultRow}><span>{l('Latest Status', '最新状态')}</span><strong>{latestRunStatus ?? latestRunResult?.status ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>{l('Latest Sim Run', '最新 Sim Run')}</span><strong>{latestEstimate?.sim_run_id ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>{l('Latest Exec Plan', '最新 Exec Plan')}</span><strong>{latestEstimate?.exec_plan_id ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>{l('Strategy-level Source', '策略级来源')}</span><strong>{strategyRuntimeRunsMeta?.source ?? 'orders.pricing_trace_json'}</strong></div>
                <div className={styles.resultRow}><span>{l('Strategy-level Orders Scanned', '策略级扫描订单')}</span><strong>{strategyRuntimeRunsMeta?.ordersScanned ?? '-'}</strong></div>
              </div>
              <div className={styles.resultPanel}>
                <h4>{l('Current Strategy-level Simulation', '当前策略级 Simulation')}</h4>
                <div className={styles.resultRow}><span>Scope</span><strong>strategy_runtime</strong></div>
                <div className={styles.resultRow}><span>Sim Run</span><strong>{selectedStrategyRuntimeRun?.simRunId ?? selectedStrategyRuntimeRun?.id ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>Status / Action</span><strong>{selectedStrategyRuntimeRun ? `${toText(selectedStrategyRuntimeRun.status ?? '-')} / ${toText(selectedStrategyRuntimeRun.action ?? '-')}` : '-'}</strong></div>
                <div className={styles.resultRow}><span>Mode</span><strong>{selectedStrategyRuntimeRun?.enforcementMode ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>Reason</span><strong>{selectedStrategyRuntimeRun?.reason ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>P(loss)</span><strong>{toText(selectedStrategyRuntimeRun?.summary?.p_loss ?? '-')}</strong></div>
                <div className={styles.resultRow}><span>Slippage</span><strong>{toText(selectedStrategyRuntimeRun?.summary?.expected_slippage ?? '-')}</strong></div>
                <div className={styles.resultRow}><span>Decision Trace</span><strong>{selectedStrategyRuntimeRun?.decisionTraceId ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>Exec Plan</span><strong>{selectedStrategyRuntimeRun?.execPlanId ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>Workflow</span><strong>{selectedStrategyRuntimeRun?.workflowId ?? '-'}</strong></div>
                <label className={styles.compactField}>
                  <span>Runtime Logs</span>
                  <textarea
                    readOnly
                    value={JSON.stringify(selectedStrategyRuntimeRun?.logs ?? [], null, 2)}
                  />
                </label>
                <label className={styles.compactField}>
                  <span>Runtime Trace JSON</span>
                  <textarea
                    readOnly
                    value={JSON.stringify(selectedStrategyRuntimeRun?.trace ?? {}, null, 2)}
                  />
                </label>
              </div>
              <div className={styles.resultPanel}>
                <h4>{l('Current Asset-level Simulation', '当前资产级 Simulation')}</h4>
                <div className={styles.resultRow}><span>Scope</span><strong>asset_level</strong></div>
                <div className={styles.resultRow}><span>Sim Run</span><strong>{selectedSimRunDetail?.row?.simRunId ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>Status</span><strong>{selectedSimRunDetail?.row?.status ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>EV</span><strong>{toText(selectedSimRunDetail?.row?.ev ?? '-')}</strong></div>
                <div className={styles.resultRow}><span>P(loss)</span><strong>{toText(selectedSimRunDetail?.row?.pLoss ?? '-')}</strong></div>
                <div className={styles.resultRow}>
                  <span>Order Type</span>
                  <strong>
                    {toText(
                      (
                        (selectedSimRunDetail?.detail?.result?.recommendations?.suggested_exec_plan as Record<string, unknown> | undefined)
                          ?.order_type ?? '-'
                      )
                    )}
                  </strong>
                </div>
                <div className={styles.inlineRow}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => setTab('dry-run')}
                  >
                    {l('Go to Dry-Run Comparison', '跳到 Dry-Run 对比')}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => setTab('order-flow')}
                  >
                    {l('Go to Order Flow', '跳到 Order Flow')}
                  </button>
                </div>
                <label className={styles.compactField}>
                  <span>Summary JSON</span>
                  <textarea
                    readOnly
                    value={JSON.stringify(selectedSimRunDetail?.detail?.result?.summary ?? {}, null, 2)}
                  />
                </label>
                <label className={styles.compactField}>
                  <span>Recommendations JSON</span>
                  <textarea
                    readOnly
                    value={JSON.stringify(selectedSimRunDetail?.detail?.result?.recommendations ?? {}, null, 2)}
                  />
                </label>
              </div>
              <div className={styles.resultPanel}>
                <h4>{l('Usage', '使用说明')}</h4>
                <div className={styles.resultRow}><span>{l('Entry Point', '入口')}</span><strong>{l('Probability Simulation page or Risk Exit Intent', '概率仿真页 或 Risk Exit Intent')}</strong></div>
                <div className={styles.resultRow}><span>{l('Source', '来源')}</span><strong>`simulation_tab` / `exit_intent`</strong></div>
                <div className={styles.resultRow}><span>{l('Purpose', '用途')}</span><strong>{l('Track sim_run_id, status, EV, and P(loss)', '追踪 sim_run_id、状态、EV、P(loss)')}</strong></div>
              </div>
            </section>
            <section className={styles.panel}>
              <h3>{l('Strategy-level Runtime Simulation', '策略级 Runtime Simulation')}</h3>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Trace</th>
                    <th>Status</th>
                    <th>Mode</th>
                    <th>Action</th>
                    <th>Symbol</th>
                    <th>Strategy</th>
                    <th>P(loss)</th>
                    <th>Breaches</th>
                    <th>Order</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredStrategyRuntimeRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className={styles.emptyCell}>{l('No strategy-level runtime simulation records. They are created before live/paper orders only after simulationSpec is enabled in the strategy workflow.', '暂无策略级 runtime simulation 记录；需要策略 workflow 的 simulationSpec 启用后，在真实/纸面下单前才会产生')}</td>
                    </tr>
                  ) : null}
                  {filteredStrategyRuntimeRows.map((row) => {
                    const plan = row.recommendations?.suggested_exec_plan as Record<string, unknown> | undefined;
                    return (
                      <tr
                        key={`strategy-${row.id}`}
                        onClick={() => setSelectedSimRunId(row.simRunId ?? row.id)}
                        style={{ cursor: 'pointer' }}
                      >
                        <td>{row.simRunId ?? row.id}</td>
                        <td>{row.status ?? '-'}</td>
                        <td>{row.enforcementMode ?? '-'}</td>
                        <td>{row.action ?? '-'}</td>
                        <td>{row.symbol ?? '-'}</td>
                        <td>{row.strategyName ?? row.strategy ?? '-'}</td>
                        <td>{toText(row.summary?.p_loss ?? '-')}</td>
                        <td>{row.breaches?.length ?? 0}</td>
                        <td>{toText(plan?.order_type ?? row.orderType ?? '-')}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <h3>{l('Asset-level Sim Runs', '资产级 Sim Runs')}</h3>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Sim Run</th>
                    <th>{l('Status', '状态')}</th>
                    <th>{l('Source', '来源')}</th>
                    <th>Symbol</th>
                    <th>Strategy</th>
                    <th>Decision Trace</th>
                    <th>Exec Plan</th>
                    <th>EV</th>
                    <th>P(loss)</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSimRunsRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className={styles.emptyCell}>{l('No Sim Runs. Trigger one from Probability Simulation or Order Flow Studio.', '暂无 Sim Runs，可先在“概率仿真”或“Order Flow Studio”触发一次')}</td>
                    </tr>
                  ) : null}
                  {filteredSimRunsRows.map((row) => (
                    <tr
                      key={`${row.source}-${row.simRunId}`}
                      onClick={() => setSelectedSimRunId(row.simRunId)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td>{row.simRunId}</td>
                      <td>{row.status}</td>
                      <td>{row.source}</td>
                      <td>{row.symbol}</td>
                      <td>{row.strategyId}</td>
                      <td>{row.decisionTraceId}</td>
                      <td>{row.execPlanId}</td>
                      <td>{row.ev}</td>
                      <td>{row.pLoss}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </section>
      ) : null}

      {activeTab === 'counterfactual' ? (
        <section className={styles.section}>
          <div className={`${styles.boardGrid} ${styles.quarterSplit}`}>
            <section className={styles.panel}>
              <h3>{l('Counterfactual Jobs', 'Counterfactual 作业')}</h3>
              <label className={styles.compactField}>
                <span>Symbol</span>
                <input
                  value={counterfactualJobForm.symbol}
                  onChange={(event) =>
                    setCounterfactualJobForm((prev) => ({ ...prev, symbol: event.target.value }))
                  }
                />
              </label>
              <label className={styles.compactField}>
                <span>Strategy ID</span>
                <input
                  value={counterfactualJobForm.strategyId}
                  onChange={(event) =>
                    setCounterfactualJobForm((prev) => ({ ...prev, strategyId: event.target.value }))
                  }
                />
              </label>
              <label className={styles.compactField}>
                <span>Limit</span>
                <input
                  value={counterfactualJobForm.limit}
                  onChange={(event) =>
                    setCounterfactualJobForm((prev) => ({ ...prev, limit: event.target.value }))
                  }
                />
              </label>
              <label className={styles.compactField}>
                <span>Scenario</span>
                <select
                  value={counterfactualJobForm.scenario}
                  onChange={(event) =>
                    setCounterfactualJobForm((prev) => ({ ...prev, scenario: event.target.value }))
                  }
                >
                  <option value="default">default</option>
                  <option value="sim_disabled">sim_disabled</option>
                  <option value="tight_risk_gate">tight_risk_gate</option>
                  <option value="aggressive_plan">aggressive_plan</option>
                </select>
              </label>
              <button
                type="button"
                className={styles.primaryButton}
                disabled={counterfactualJobSubmitting}
                onClick={() => void handleCreateCounterfactualJob()}
              >
                {counterfactualJobSubmitting ? l('Job running...', '作业执行中...') : l('Create Counterfactual Job', '创建 Counterfactual 作业')}
              </button>
              <div className={styles.resultPanel}>
                <div className={styles.resultRow}><span>Job ID</span><strong>{counterfactualJob?.job_id ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>Status</span><strong>{counterfactualJob?.status ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>Rows</span><strong>{toText(counterfactualJob?.rows_count ?? '-')}</strong></div>
                <div className={styles.resultRow}><span>Error</span><strong>{counterfactualJob?.error ?? '-'}</strong></div>
              </div>
              <div className={styles.resultPanel}>
                <h4>{l('Result Summary', '结果摘要')}</h4>
                {Object.keys(counterfactualJobResultSummary).length === 0 ? (
                  <div className={styles.resultRow}><span>Summary</span><strong>-</strong></div>
                ) : (
                  Object.entries(counterfactualJobResultSummary).map(([key, value]) => (
                    <div key={key} className={styles.resultRow}>
                      <span>{key}</span>
                      <strong>{toText(value)}</strong>
                    </div>
                  ))
                )}
              </div>
            </section>
            <section className={styles.panel}>
              <h3>{l('Counterfactual Summary', 'Counterfactual 摘要')}</h3>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Intent</th>
                    <th>Symbol</th>
                    <th>Decision Trace</th>
                    <th>delta_expected_pnl</th>
                    <th>delta_expected_slippage</th>
                    <th>delta_fill_prob</th>
                    <th>market_fallback</th>
                  </tr>
                </thead>
                <tbody>
                  {counterfactualRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className={styles.emptyCell}>{l('No counterfactual samples', '暂无反事实样本')}</td>
                    </tr>
                  ) : null}
                  {counterfactualRows.map((row) => (
                    <tr key={row.id}>
                      <td>{row.id}</td>
                      <td>{row.symbol}</td>
                      <td>{row.decisionTraceId}</td>
                      <td>{toText(row.deltaExpectedPnl ?? '-')}</td>
                      <td>{toText(row.deltaExpectedSlippage ?? '-')}</td>
                      <td>{toText(row.deltaFillProb ?? '-')}</td>
                      <td>{row.wouldUseMarketFallback ? 'yes' : 'no'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </section>
      ) : null}

      {activeTab === 'dry-run' ? (
        <section className={styles.section}>
          <div className={styles.metricsGrid}>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>delta_expected_pnl</span>
              <strong>{toText(dryRunPerformance.deltaExpectedPnl ?? '-')}</strong>
              <small>{l('Average expected-return difference based on recent dry-run samples', '基于最近 dry-run 样本的平均预期收益差')}</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>delta_expected_slippage</span>
              <strong>{toText(dryRunPerformance.deltaExpectedSlippage ?? '-')}</strong>
              <small>{l('Average expected slippage for simulated recommended paths', '仿真建议路径的平均预期滑点')}</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>fill_prob_gap</span>
              <strong>{toText(dryRunPerformance.fillProbGap ?? '-')}</strong>
              <small>{l('Mean expected fill probability within 30s', '30s 内预期成交概率样本均值')}</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>risk_reduction_score</span>
              <strong>{toText(dryRunPerformance.riskReductionScore ?? '-')}</strong>
              <small>{l('Risk/reward score approximated as EV - expected_slippage', '以 EV - expected_slippage 近似的风险收益分值')}</small>
            </article>
          </div>
          <div className={styles.metricsGrid}>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>would_use_market_fallback</span>
              <strong>{dryRunPerformance.wouldUseMarketFallbackCount}</strong>
              <small>{l('Samples whose recommended path triggers MARKET fallback', '建议路径中会触发 MARKET fallback 的样本数')}</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>would_reduce</span>
              <strong>{dryRunPerformance.wouldReduceCount}</strong>
              <small>{l('Samples marked reduce-only by metadata', '根据 metadata 命中 reduce-only 的样本数')}</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>would_block</span>
              <strong>{dryRunPerformance.wouldBlockCount}</strong>
              <small>{l('Samples marked cooldown/block by metadata', '根据 metadata 命中 cooldown/block 的样本数')}</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>would_accelerate_exit</span>
              <strong>{dryRunPerformance.wouldAccelerateExitCount}</strong>
              <small>{l('Samples with `exit_urgency=high` in simulation recommendations', '仿真建议中 `exit_urgency=high` 的样本数')}</small>
            </article>
          </div>
          <section className={styles.panel}>
            <h3>{l('Dry-Run Interpretation', 'Dry-Run 解释')}</h3>
            <div className={styles.resultPanel}>
              <div className={styles.resultRow}>
                <span>{l('Execution Recommendation', '执行建议')}</span>
                <strong>
                  {dryRunPerformance.wouldAccelerateExitCount > 0
                    ? l('The current samples include high-urgency exit recommendations; review the corresponding decision_trace records.', '当前样本中存在高紧急度退出建议，应重点回看相应 decision_trace')
                    : l('The current samples show no clear accelerated-exit signal; continue collecting samples.', '当前样本未出现明显加速退出信号，可继续积累样本评估')}
                </strong>
              </div>
              <div className={styles.resultRow}>
                <span>{l('Risk/Reward Conclusion', '风险收益结论')}</span>
                <strong>
                  {dryRunPerformance.riskReductionScore != null
                    ? `risk_reduction_score=${toText(dryRunPerformance.riskReductionScore)}`
                    : l('There are not enough samples for a stable conclusion.', '样本不足，暂无法输出稳定结论')}
                </strong>
              </div>
            </div>
          </section>
          <section className={styles.panel}>
            <h3>{l('Dry-Run / Live Comparison', 'Dry-Run / Live 对比')}</h3>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{l('Time', '时间')}</th>
                  <th>Symbol</th>
                  <th>Decision Trace</th>
                  <th>Sim Run</th>
                  <th>Exec Plan</th>
                  <th>{l('Mode', '模式')}</th>
                  <th>{l('Order Status', '订单状态')}</th>
                  <th>EV</th>
                  <th>P(loss)</th>
                </tr>
              </thead>
              <tbody>
                {comparisonRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className={styles.emptyCell}>{l('No comparable samples', '暂无可对比样本')}</td>
                  </tr>
                ) : null}
                {(dryRunAnalytics.items.length > 0
                  ? dryRunAnalytics.items.map((row) => ({
                      timestamp: row.time,
                      symbol: row.symbol,
                      decisionTraceId: row.decision_trace_id,
                      simRunId: row.sim_run_id,
                      execPlanId: row.exec_plan_id,
                      dryRun: row.mode.toLowerCase() === 'dry-run',
                      orderStatus: row.order_status,
                      expectedValue: row.expected_value,
                      lossProb: row.p_loss,
                      id: `${row.sim_run_id}-${row.mode}`
                    }))
                  : comparisonRows
                ).map((row) => (
                  <tr key={row.id}>
                    <td>{row.timestamp}</td>
                    <td>{row.symbol}</td>
                    <td>{row.decisionTraceId}</td>
                    <td>{row.simRunId}</td>
                    <td>{row.execPlanId}</td>
                    <td>{row.dryRun ? 'Dry-Run' : 'Live'}</td>
                    <td>{row.orderStatus}</td>
                    <td>{row.expectedValue}</td>
                    <td>{row.lossProb}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </section>
      ) : null}

    </div>
  );
}

export default ExitSimulationConsolePage;

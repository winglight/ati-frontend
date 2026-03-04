import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import { useAppSelector } from '@store/hooks';
import {
  fetchRiskSimSettings,
  fetchExitEngineMigrationStatus,
  fetchExitEngineSummary,
  fetchExitTemplates,
  updateRiskSimSettings,
  publishExitIntent,
  type ExitEngineSummaryResponse,
  type ExitIntentItem,
  type RiskSimSettingsPayload,
  type ExitTemplateRecord
} from '@services/riskApi';
import { fetchAccountPositions, mapAccountPositions } from '@services/accountApi';
import { fetchLatestTicker } from '@services/marketApi';
import {
  fetchOrderFlowConfig,
  saveOrderFlowConfig,
  type OrderFlowConfigPayload
} from '@services/orderFlowConfigApi';
import {
  estimateSimulation,
  fetchSimulationRunResult,
  listSimulationTemplates,
  type SimulationEstimateResponse,
  type SimulationRunResult,
  type SimulationTemplate
} from '@services/simulationApi';
import LegacyExitEnginePage from './ExitEnginePage';
import styles from './ExitSimulationWorkspacePage.module.css';

type WorkspaceTab =
  | 'overview'
  | 'order-flow'
  | 'simulation'
  | 'templates'
  | 'feature-flags'
  | 'counterfactual'
  | 'dry-run'
  | 'legacy';

const TABS: Array<{ id: WorkspaceTab; label: string; hint: string }> = [
  { id: 'overview', label: '工作台概览', hint: '统一查看 Exit Engine 与概率仿真状态' },
  { id: 'order-flow', label: 'Order Flow Studio', hint: '配置流程节点并执行前端验证' },
  { id: 'simulation', label: '概率仿真', hint: '查看模板并触发仿真估计' },
  { id: 'templates', label: 'Templates', hint: '统一查看 Exit / Simulation 模板与引用关系' },
  { id: 'feature-flags', label: 'Feature Flags', hint: '管理 dry-run / enabled / 配置版本' },
  { id: 'counterfactual', label: 'Counterfactual', hint: '基于最近样本查看反事实结果摘要' },
  { id: 'dry-run', label: 'Dry-Run 对比', hint: '核对 dry-run 结果与真实下单差异' },
  { id: 'legacy', label: 'Exit Engine 现有页', hint: '保留原有页面作为兼容标签页' }
];

const DEFAULT_SUMMARY: ExitEngineSummaryResponse = {
  items: [],
  logs: [],
  orders: [],
  intents: [],
  timestamp: null
};

function coerceTab(value: string | null, hasSymbolTarget: boolean): WorkspaceTab {
  if (
    value === 'overview' ||
    value === 'order-flow' ||
    value === 'simulation' ||
    value === 'templates' ||
    value === 'feature-flags' ||
    value === 'counterfactual' ||
    value === 'dry-run' ||
    value === 'legacy'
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

function ExitSimulationWorkspacePage() {
  const token = useAppSelector((state) => state.auth.token);
  const location = useLocation();
  const navigate = useNavigate();

  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const hasSymbolTarget = searchParams.has('symbol');

  const [activeTab, setActiveTab] = useState<WorkspaceTab>(() =>
    coerceTab(searchParams.get('tab'), hasSymbolTarget)
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ExitEngineSummaryResponse>(DEFAULT_SUMMARY);
  const [exitTemplates, setExitTemplates] = useState<ExitTemplateRecord[]>([]);
  const [simulationTemplates, setSimulationTemplates] = useState<SimulationTemplate[]>([]);
  const [simSettings, setSimSettings] = useState<RiskSimSettingsPayload | null>(null);
  const [simSettingsSaving, setSimSettingsSaving] = useState(false);
  const [orderFlowConfig, setOrderFlowConfig] = useState<OrderFlowConfigPayload | null>(null);
  const [orderFlowSaving, setOrderFlowSaving] = useState(false);
  const [positionSymbols, setPositionSymbols] = useState<string[]>([]);
  const [migrationCompleted, setMigrationCompleted] = useState(false);
  const [migrationCompletedAt, setMigrationCompletedAt] = useState<string | null>(null);

  const [intentSubmitting, setIntentSubmitting] = useState(false);
  const [latestIntent, setLatestIntent] = useState<ExitIntentItem | null>(null);
  const [intentForm, setIntentForm] = useState({
    symbol: searchParams.get('symbol') || 'MNQ',
    side: 'SELL',
    quantity: '1',
    reason: 'workspace-validation',
    strategyId: 'workspace'
  });

  const [simulationSubmitting, setSimulationSubmitting] = useState(false);
  const [latestEstimate, setLatestEstimate] = useState<SimulationEstimateResponse | null>(null);
  const [latestRunResult, setLatestRunResult] = useState<SimulationRunResult | null>(null);
  const [simulationForm, setSimulationForm] = useState({
    symbol: 'MNQ',
    side: 'SELL',
    quantity: '1',
    entryPrice: '21000',
    markPrice: '20995',
    horizonSeconds: '30'
  });

  useEffect(() => {
    setActiveTab(coerceTab(searchParams.get('tab'), hasSymbolTarget));
  }, [hasSymbolTarget, searchParams]);

  useEffect(() => {
    if (!token) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const [summaryData, templateData, simulationTemplateData, migration, simSettingsData, positionsData, orderFlowConfigData] = await Promise.all([
          fetchExitEngineSummary(token, { limit: 120 }),
          fetchExitTemplates(token),
          listSimulationTemplates(token),
          fetchExitEngineMigrationStatus(token),
          fetchRiskSimSettings(token),
          fetchAccountPositions(token),
          fetchOrderFlowConfig(token)
        ]);
        if (cancelled) {
          return;
        }
        setSummary(summaryData);
        setExitTemplates(templateData);
        setSimulationTemplates(simulationTemplateData);
        setSimSettings(simSettingsData);
        setPositionSymbols(
          Array.from(
            new Set(
              mapAccountPositions(positionsData.data)
                .map((item) => item.symbol)
                .filter((item) => Boolean(item && item !== '—'))
            )
          )
        );
        setOrderFlowConfig(orderFlowConfigData);
        setMigrationCompleted(Boolean(migration.completed));
        setMigrationCompletedAt(migration.completed_at ?? null);
      } catch (err) {
        if (cancelled) {
          return;
        }
        setError(err instanceof Error ? err.message : '加载 Exit & Simulation Workspace 失败');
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
  }, [token]);

  useEffect(() => {
    if (!token) {
      return;
    }
    const activeSymbol = (activeTab === 'simulation' ? simulationForm.symbol : intentForm.symbol).trim();
    if (!activeSymbol) {
      return;
    }
    let cancelled = false;
    const syncTicker = async () => {
      try {
        const ticker = await fetchLatestTicker(token, activeSymbol);
        if (cancelled || !ticker) {
          return;
        }
        const marketPrice =
          ticker.last ?? ticker.midPrice ?? ticker.ask ?? ticker.bid ?? null;
        if (marketPrice == null) {
          return;
        }
        setIntentForm((prev) =>
          prev.symbol.trim().toUpperCase() === activeSymbol.toUpperCase()
            ? { ...prev, symbol: activeSymbol.toUpperCase() }
            : prev
        );
        setSimulationForm((prev) => {
          if (prev.symbol.trim().toUpperCase() !== activeSymbol.toUpperCase()) {
            return prev;
          }
          return {
            ...prev,
            symbol: activeSymbol.toUpperCase(),
            markPrice: String(marketPrice),
            entryPrice: prev.entryPrice.trim() ? prev.entryPrice : String(marketPrice)
          };
        });
      } catch (_error) {
        void _error;
      }
    };
    void syncTicker();
    return () => {
      cancelled = true;
    };
  }, [activeTab, intentForm.symbol, simulationForm.symbol, token]);

  const setTab = (tab: WorkspaceTab) => {
    setActiveTab(tab);
    const next = new URLSearchParams(location.search);
    next.set('tab', tab);
    navigate(`${location.pathname}?${next.toString()}`, { replace: true });
  };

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

  const configNodes = orderFlowConfig?.config ?? {};
  const simEstimateParams = (configNodes.sim_estimate?.params ?? {}) as Record<string, unknown>;
  const riskGateParams = (configNodes.risk_gate?.params ?? {}) as Record<string, unknown>;
  const planBuilderParams = (configNodes.plan_builder?.params ?? {}) as Record<string, unknown>;
  const ordersEmitParams = (configNodes.orders_emit?.params ?? {}) as Record<string, unknown>;
  const auditTraceParams = (configNodes.audit_trace?.params ?? {}) as Record<string, unknown>;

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
    const recent = summary.intents.slice(-12);
    const deltas = recent
      .map((intent) => {
        const simulation =
          intent.simulation && typeof intent.simulation === 'object'
            ? (intent.simulation as Record<string, unknown>)
            : null;
        const simSummary =
          simulation?.summary && typeof simulation.summary === 'object'
            ? (simulation.summary as Record<string, unknown>)
            : null;
        const expectedPnl = Number(simSummary?.ev_pnl ?? simSummary?.expected_value ?? NaN);
        const expectedSlippage = Number(simSummary?.expected_slippage ?? NaN);
        const fillProb = Number(simSummary?.fill_prob_30s ?? simSummary?.fill_prob ?? NaN);
        return {
          expectedPnl: Number.isFinite(expectedPnl) ? expectedPnl : null,
          expectedSlippage: Number.isFinite(expectedSlippage) ? expectedSlippage : null,
          fillProb: Number.isFinite(fillProb) ? fillProb : null,
          wouldUseMarketFallback:
            toText(
              ((((simulation?.recommendations as Record<string, unknown> | undefined)?.suggested_exec_plan as Record<string, unknown> | undefined)?.fallback as Record<string, unknown> | undefined)?.order_type) ?? ''
            ).toUpperCase() === 'MARKET',
          wouldReduce:
            Boolean(intent.metadata && (intent.metadata as Record<string, unknown>).reduce_only),
          wouldBlock:
            Boolean(intent.metadata && (intent.metadata as Record<string, unknown>).cooldown_hit)
        };
      });
    const avg = (values: Array<number | null>) => {
      const filtered = values.filter((value): value is number => value !== null);
      if (!filtered.length) {
        return null;
      }
      return filtered.reduce((sum, value) => sum + value, 0) / filtered.length;
    };
    return {
      deltaExpectedPnl: avg(deltas.map((item) => item.expectedPnl)),
      deltaExpectedSlippage: avg(deltas.map((item) => item.expectedSlippage)),
      fillProbGap: avg(deltas.map((item) => item.fillProb)),
      riskReductionScore: avg(
        deltas.map((item) =>
          item.expectedPnl !== null && item.expectedSlippage !== null
            ? item.expectedPnl - item.expectedSlippage
            : null
        )
      ),
      wouldUseMarketFallbackCount: deltas.filter((item) => item.wouldUseMarketFallback).length,
      wouldReduceCount: deltas.filter((item) => item.wouldReduce).length,
      wouldBlockCount: deltas.filter((item) => item.wouldBlock).length
    };
  }, [summary.intents]);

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
        output: latest ? `decision_trace_id=${latest.decision_trace_id ?? '-'}` : '-'
      },
      {
        stage: 'Sim Estimate',
        status: simulation ? 'hit' : 'idle',
        input: `timeout=${toText(simEstimateParams.timeout_ms ?? '-')}, mc_paths=${toText(simEstimateParams.mc_paths ?? '-')}`,
        output: simulation
          ? `sim_run_id=${toText(simulation.sim_run_id ?? '-')}, p_loss=${toText(simSummary?.p_loss ?? '-')}`
          : '-'
      },
      {
        stage: 'Plan Builder',
        status: latest?.exec_plan_id ? 'hit' : 'idle',
        input: `slices=${toText(planBuilderParams.slices ?? '-')}, limit_offset=${toText(planBuilderParams.limit_offset_ticks ?? '-')}`,
        output: latest?.exec_plan_id
          ? `exec_plan_id=${latest.exec_plan_id}, order_type=${toText(suggestedPlan?.order_type ?? '-')}`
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
        output: latest ? `intent=${latest.id}` : '-'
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
    return summary.intents
      .slice()
      .reverse()
      .slice(0, 10)
      .map((intent) => {
        const simulation =
          intent.simulation && typeof intent.simulation === 'object'
            ? (intent.simulation as Record<string, unknown>)
            : null;
        const simSummary =
          simulation?.summary && typeof simulation.summary === 'object'
            ? (simulation.summary as Record<string, unknown>)
            : null;
        const ev = Number(simSummary?.ev_pnl ?? simSummary?.expected_value ?? NaN);
        const slippage = Number(simSummary?.expected_slippage ?? NaN);
        const fillProb = Number(simSummary?.fill_prob_30s ?? simSummary?.fill_prob ?? NaN);
        return {
          id: intent.id,
          symbol: intent.symbol ?? '-',
          deltaExpectedPnl: Number.isFinite(ev) ? ev : null,
          deltaExpectedSlippage: Number.isFinite(slippage) ? slippage : null,
          deltaFillProb: Number.isFinite(fillProb) ? fillProb : null,
          wouldUseMarketFallback:
            toText(
              (
                ((((simulation?.recommendations as Record<string, unknown> | undefined)?.suggested_exec_plan as Record<string, unknown> | undefined)?.fallback as Record<string, unknown> | undefined)?.order_type) ??
                ''
              )
            ).toUpperCase() === 'MARKET',
          decisionTraceId: intent.decision_trace_id ?? '-'
        };
      });
  }, [summary.intents]);

  const handleSimSettingToggle = async (patch: Partial<Pick<RiskSimSettingsPayload, 'enabled' | 'dry_run'>>) => {
    if (!token) {
      return;
    }
    setSimSettingsSaving(true);
    setError(null);
    try {
      const next = await updateRiskSimSettings(token, patch);
      setSimSettings(next);
      const refreshed = await fetchExitEngineSummary(token, { limit: 120 });
      setSummary(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新 Simulation 开关失败');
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

  const handleSaveOrderFlowConfig = async () => {
    if (!token || !orderFlowConfig) {
      return;
    }
    setOrderFlowSaving(true);
    setError(null);
    try {
      const saved = await saveOrderFlowConfig(token, orderFlowConfig);
      setOrderFlowConfig(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存订单流配置失败');
    } finally {
      setOrderFlowSaving(false);
    }
  };

  const handleSubmitIntent = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) {
      return;
    }
    const quantity = toNumber(intentForm.quantity);
    if (!intentForm.symbol.trim() || !intentForm.side.trim() || quantity === null || quantity <= 0) {
      setError('Order Flow Studio 参数不完整');
      return;
    }
    setIntentSubmitting(true);
    setError(null);
    try {
      const marketPrice = toNumber(simulationForm.markPrice);
      const entryPrice = toNumber(simulationForm.entryPrice);
      const result = await publishExitIntent(token, {
        symbol: intentForm.symbol.trim().toUpperCase(),
        strategy_id: intentForm.strategyId.trim() || 'workspace',
        action: 'exit',
        side: intentForm.side.trim().toUpperCase(),
        quantity,
        reason: intentForm.reason.trim() || 'workspace-validation',
        metadata: {
          source: 'order-flow-studio',
          market_price: marketPrice,
          entry_price: entryPrice,
          requested_mode: currentMode
        }
      });
      setLatestIntent(result);
      const refreshed = await fetchExitEngineSummary(token, { limit: 120 });
      setSummary(refreshed);
      setTab('order-flow');
    } catch (err) {
      setError(err instanceof Error ? err.message : '触发订单流验证失败');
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
      setError('概率仿真参数不完整');
      return;
    }
    setSimulationSubmitting(true);
    setError(null);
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
      const runResult = await fetchSimulationRunResult(token, estimate.sim_run_id);
      setLatestRunResult(runResult);
      setTab('simulation');
    } catch (err) {
      setError(err instanceof Error ? err.message : '执行概率仿真失败');
    } finally {
      setSimulationSubmitting(false);
    }
  };

  if (!token) {
    return <RouteError status={401} message="缺少登录状态" />;
  }
  if (loading) {
    return <LoadingIndicator message="正在加载 Exit & Simulation Workspace..." />;
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title="Exit & Simulation Workspace"
        description="将 Exit Engine、订单流配置、dry-run 验证与概率仿真统一收敛在一个页面中。"
      />

      <div className={styles.statusBar}>
        <span>迁移状态：{migrationCompleted ? '已完成' : '未完成'}</span>
        <span>Exit 模板：{stats.exitTemplates}</span>
        <span>Sim 模板：{stats.simulationTemplates}</span>
        <span>Dry-Run 样本：{stats.dryRunIntents}</span>
        <span>配置版本：{orderFlowConfig?.version ?? '-'}</span>
        {orderFlowConfig?.updated_by ? <span>最近保存：{orderFlowConfig.updated_by}</span> : null}
        {migrationCompletedAt ? <span>最近迁移：{migrationCompletedAt}</span> : null}
      </div>

      {error ? <div className={styles.errorBanner}>{error}</div> : null}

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
              <span className={styles.metricLabel}>当前运行模式</span>
              <strong>{currentMode === 'dry-run' ? 'Dry-Run' : currentMode === 'live' ? 'Live Execution' : 'Simulation Disabled'}</strong>
              <small>
                {simSettings
                  ? `enabled=${String(simSettings.enabled)} / dry_run=${String(simSettings.dry_run)}`
                  : '等待加载运行时配置'}
              </small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>激活资产</span>
              <strong>{stats.activeSymbols}</strong>
              <small>来自 Exit Engine 运行时摘要</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>可用执行计划</span>
              <strong>{stats.execPlanReady}</strong>
              <small>已生成 `exec_plan_id` 的退出意图</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>真实生效样本</span>
              <strong>{stats.executedIntents}</strong>
              <small>Risk 已实际调用 Orders 的样本数</small>
            </article>
          </div>

          <div className={styles.boardGrid}>
            <section className={styles.panel}>
              <h3>统一页面布局与真实状态</h3>
              <ul className={styles.flatList}>
                <li>统一入口承载 Order Flow Studio、概率仿真、Dry-Run 对比与旧版 Exit Engine。</li>
                <li>当前模式由真实后端开关驱动，不再显示静态“开发中”占位。</li>
                <li>切到 live 前，可先在 Dry-Run 对比查看同一意图的仿真建议与真实路径差异。</li>
              </ul>
              <div className={styles.resultPanel}>
                <div className={styles.resultRow}><span>Simulation Enabled</span><strong>{simSettings ? String(simSettings.enabled) : '-'}</strong></div>
                <div className={styles.resultRow}><span>Dry-Run</span><strong>{simSettings ? String(simSettings.dry_run) : '-'}</strong></div>
                <div className={styles.resultRow}><span>Effective Mode</span><strong>{simSettings?.effective_mode ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>更新时间</span><strong>{simSettings?.updated_at ?? '-'}</strong></div>
              </div>
            </section>
            <section className={styles.panel}>
              <h3>节点级流程与当前命中分支</h3>
              <div className={styles.flowLane}>
                <div className={styles.flowNode}><span>1</span><strong>Intent Ingest</strong><small>symbol / side / qty / strategy</small></div>
                <div className={styles.flowArrow}>→</div>
                <div className={styles.flowNode}><span>2</span><strong>Risk Gate</strong><small>冷却 / reduce-only / block</small></div>
                <div className={styles.flowArrow}>→</div>
                <div className={styles.flowNode}><span>3</span><strong>Sim Estimate</strong><small>timeout / p_loss / exec_plan</small></div>
                <div className={styles.flowArrow}>→</div>
                <div className={styles.flowNode}><span>4</span><strong>Orders Emit</strong><small>{currentMode === 'dry-run' ? 'dry-run: skip submit' : 'live: submit orders'}</small></div>
                <div className={styles.flowArrow}>→</div>
                <div className={styles.flowNode}><span>5</span><strong>Audit Trace</strong><small>对比 / 归因 / dry-run 绩效</small></div>
              </div>
              <div className={styles.resultPanel}>
                <div className={styles.resultRow}><span>当前高亮分支</span><strong>{flowPreview.highlightedStage}</strong></div>
                {flowPreview.scenarioMatrix.slice(0, 3).map((scenario) => (
                  <div key={scenario.name} className={styles.resultRow}>
                    <span>{scenario.name}</span>
                    <strong>{scenario.active ? scenario.outcome : '未命中'}</strong>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </section>
      ) : null}

      {activeTab === 'order-flow' ? (
        <section className={styles.section}>
          <div className={styles.boardGrid}>
            <section className={styles.panel}>
              <h3>Order Flow Studio</h3>
              <form className={styles.formStack} onSubmit={handleSubmitIntent}>
                <label>
                  <span>Symbol（持仓 / 最近交易）</span>
                  <input
                    list="workspace-symbol-options"
                    value={intentForm.symbol}
                    onChange={(event) => {
                      const nextSymbol = event.target.value.toUpperCase();
                      setIntentForm((prev) => ({ ...prev, symbol: nextSymbol }));
                      setSimulationForm((prev) => ({ ...prev, symbol: nextSymbol }));
                    }}
                  />
                </label>
                <datalist id="workspace-symbol-options">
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
                <button type="submit" className={styles.primaryButton} disabled={intentSubmitting}>
                  {intentSubmitting ? '执行中...' : '触发订单流验证'}
                </button>
              </form>
              <div className={styles.resultPanel}>
                <h4>运行时开关</h4>
                <div className={styles.resultRow}><span>当前模式</span><strong>{currentMode}</strong></div>
                <div className={styles.resultRow}><span>Simulation Enabled</span><strong>{simSettings ? String(simSettings.enabled) : '-'}</strong></div>
                <div className={styles.resultRow}><span>Dry-Run</span><strong>{simSettings ? String(simSettings.dry_run) : '-'}</strong></div>
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={simSettingsSaving}
                  onClick={() => void handleSimSettingToggle({ dry_run: !(simSettings?.dry_run ?? true), enabled: true })}
                >
                  {simSettingsSaving ? '保存中...' : simSettings?.dry_run ? '切换到 Live 执行' : '切回 Dry-Run'}
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={simSettingsSaving}
                  onClick={() => void handleSimSettingToggle({ enabled: !(simSettings?.enabled ?? false) })}
                >
                  {simSettings?.enabled ? '关闭 Simulation Enabled' : '启用 Simulation Enabled'}
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={orderFlowSaving || !orderFlowConfig}
                  onClick={() => void handleSaveOrderFlowConfig()}
                >
                  {orderFlowSaving ? '保存配置中...' : '保存 Order Flow 配置'}
                </button>
              </div>
            </section>

            <section className={styles.panel}>
              <h3>节点参数、场景矩阵与运行预览</h3>
              <div className={styles.previewGrid}>
                <div className={styles.previewCard}>
                  <strong>Intent Ingest</strong>
                  <span>symbol / side / quantity / reason / strategy_id / input mapping</span>
                </div>
                <div className={styles.previewCard}>
                  <strong>Risk Gate</strong>
                  <span>cooldown / reduce-only / block reason /最小持仓 / guardrail 阈值</span>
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
                  <strong>Risk Gate 参数</strong>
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
                  <strong>Sim Estimate 参数</strong>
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
                    <input
                      value={toConfigText(simEstimateParams.degrade_action, 'fallback_current_flow')}
                      onChange={(event) => updateOrderFlowNodeParam('sim_estimate', 'degrade_action', event.target.value)}
                    />
                  </label>
                </div>
                <div className={styles.previewCard}>
                  <strong>Plan Builder 参数</strong>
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
                    <input
                      value={toConfigText(planBuilderParams.fallback_order_type, 'MARKET')}
                      onChange={(event) => updateOrderFlowNodeParam('plan_builder', 'fallback_order_type', event.target.value)}
                    />
                  </label>
                </div>
                <div className={styles.previewCard}>
                  <strong>Orders / Audit 参数</strong>
                  <label className={styles.compactField}>
                    <span>TIF</span>
                    <input
                      value={toConfigText(ordersEmitParams.tif, 'DAY')}
                      onChange={(event) => updateOrderFlowNodeParam('orders_emit', 'tif', event.target.value)}
                    />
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
              </div>
              <div className={styles.resultPanel}>
                <h4>Scenario Matrix</h4>
                {flowPreview.scenarioMatrix.map((scenario) => (
                  <div key={scenario.name} className={styles.resultRow}>
                    <span>{scenario.name}</span>
                    <strong>{scenario.active ? scenario.outcome : '未命中'}</strong>
                  </div>
                ))}
              </div>
              <div className={styles.resultPanel}>
                <h4>Path Replay</h4>
                {pathReplayRows.map((row) => (
                  <div key={row.stage} className={styles.resultRow}>
                    <span>{row.stage}</span>
                    <strong>{`${row.status} | in: ${row.input} | out: ${row.output}`}</strong>
                  </div>
                ))}
              </div>
              {latestIntent ? (
                <div className={styles.resultPanel}>
                  <h4>最近一次运行结果</h4>
                  <div className={styles.resultRow}><span>Intent ID</span><strong>{latestIntent.id}</strong></div>
                  <div className={styles.resultRow}><span>Decision Trace</span><strong>{latestIntent.decision_trace_id ?? '-'}</strong></div>
                  <div className={styles.resultRow}><span>Exec Plan</span><strong>{latestIntent.exec_plan_id ?? '-'}</strong></div>
                  <div className={styles.resultRow}>
                    <span>Simulation Run</span>
                    <strong>{toText((latestIntent.simulation as Record<string, unknown> | null)?.sim_run_id ?? '-')}</strong>
                  </div>
                  <div className={styles.resultRow}>
                    <span>模式</span>
                    <strong>{isDryRunIntent(latestIntent) ? 'Dry-Run' : latestIntent.order ? 'Live Execute' : 'No Simulation'}</strong>
                  </div>
                  <div className={styles.resultRow}>
                    <span>P(loss)</span>
                    <strong>
                      {toText(
                        ((latestIntent.simulation as Record<string, unknown> | null)?.summary as Record<string, unknown> | undefined)?.p_loss ?? '-'
                      )}
                    </strong>
                  </div>
                  <div className={styles.resultRow}>
                    <span>建议订单类型</span>
                    <strong>
                      {toText(
                        ((((latestIntent.simulation as Record<string, unknown> | null)?.recommendations as Record<string, unknown> | undefined)?.suggested_exec_plan as Record<string, unknown> | undefined)?.order_type) ?? '-'
                      )}
                    </strong>
                  </div>
                  <div className={styles.resultRow}>
                    <span>订单结果</span>
                    <strong>
                      {latestIntent.order && typeof latestIntent.order === 'object'
                        ? toText((latestIntent.order as Record<string, unknown>).status) || 'Submitted'
                        : '未提交'}
                    </strong>
                  </div>
                </div>
              ) : null}
              <div className={styles.resultPanel}>
                <h4>Execution Plan Preview</h4>
                <div className={styles.resultRow}><span>Run Mode</span><strong>{executionPlanPreview.runMode}</strong></div>
                <div className={styles.resultRow}><span>Timeout / MC Paths</span><strong>{executionPlanPreview.timeoutMs} ms / {executionPlanPreview.mcPaths}</strong></div>
                <div className={styles.resultRow}><span>Slices / Interval</span><strong>{executionPlanPreview.slices} / {executionPlanPreview.sliceInterval}s</strong></div>
                <div className={styles.resultRow}><span>Order Type</span><strong>{executionPlanPreview.orderType}</strong></div>
                <div className={styles.resultRow}><span>Limit Offset</span><strong>{executionPlanPreview.limitOffset}</strong></div>
                <div className={styles.resultRow}><span>Fallback</span><strong>{executionPlanPreview.fallback}</strong></div>
                <div className={styles.resultRow}><span>TIF / Max Slippage</span><strong>{executionPlanPreview.tif} / {executionPlanPreview.maxSlippage}</strong></div>
              </div>
            </section>
          </div>
        </section>
      ) : null}

      {activeTab === 'simulation' ? (
        <section className={styles.section}>
          <div className={styles.boardGrid}>
            <section className={styles.panel}>
              <h3>概率仿真触发</h3>
              <form className={styles.formStack} onSubmit={handleEstimateSimulation}>
                <label>
                  <span>Symbol（持仓 / 最近交易）</span>
                  <input
                    list="workspace-sim-symbol-options"
                    value={simulationForm.symbol}
                    onChange={(event) => {
                      const nextSymbol = event.target.value.toUpperCase();
                      setSimulationForm((prev) => ({ ...prev, symbol: nextSymbol }));
                      setIntentForm((prev) => ({ ...prev, symbol: nextSymbol }));
                    }}
                  />
                </label>
                <datalist id="workspace-sim-symbol-options">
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
                  <span>Entry Price（可跟随市场价）</span>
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
                      跟随 Market
                    </button>
                  </div>
                </label>
                <label>
                  <span>Market Price（实时行情快照）</span>
                  <input
                    value={simulationForm.markPrice}
                    onChange={(event) => setSimulationForm((prev) => ({ ...prev, markPrice: event.target.value }))}
                  />
                </label>
                <label>
                  <span>Horizon (s)</span>
                  <input
                    value={simulationForm.horizonSeconds}
                    onChange={(event) => setSimulationForm((prev) => ({ ...prev, horizonSeconds: event.target.value }))}
                  />
                </label>
                <button type="submit" className={styles.primaryButton} disabled={simulationSubmitting}>
                  {simulationSubmitting ? '仿真中...' : '执行同步仿真'}
                </button>
              </form>
              <div className={styles.resultPanel}>
                <div className={styles.resultRow}><span>当前运行模式</span><strong>{currentMode}</strong></div>
                <div className={styles.resultRow}><span>说明</span><strong>{currentMode === 'dry-run' ? '只记录建议，不影响真实下单' : currentMode === 'live' ? '建议可影响真实订单流' : '仿真未启用'}</strong></div>
                <div className={styles.resultRow}><span>Market Price</span><strong>{simulationForm.markPrice || '-'}</strong></div>
                <div className={styles.resultRow}><span>Entry Price</span><strong>{simulationForm.entryPrice || '-'}</strong></div>
              </div>
            </section>

            <section className={styles.panel}>
              <h3>仿真模板与结果</h3>
              <div className={styles.templateList}>
                {simulationTemplates.length === 0 ? <div className={styles.emptyState}>暂无 Simulation 模板</div> : null}
                {simulationTemplates.map((item) => (
                  <div key={item.template_id} className={styles.templateCard}>
                    <strong>{item.name}</strong>
                    <span>{item.template_id}</span>
                    <small>{item.enabled ? '启用' : '禁用'}</small>
                  </div>
                ))}
              </div>
              {latestEstimate ? (
                <div className={styles.resultPanel}>
                  <h4>最近一次仿真</h4>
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
                </div>
              ) : null}
            </section>
          </div>
        </section>
      ) : null}

      {activeTab === 'templates' ? (
        <section className={styles.section}>
          <div className={styles.boardGrid}>
            <section className={styles.panel}>
              <h3>Exit Templates</h3>
              <div className={styles.templateList}>
                {exitTemplates.length === 0 ? <div className={styles.emptyState}>暂无 Exit 模板</div> : null}
                {exitTemplates.map((item, index) => (
                  <div key={item.id} className={styles.templateCard}>
                    <strong>{item.name}</strong>
                    <span>ID: {item.id}</span>
                    <small>状态: {item.enabled ? '启用' : '禁用'}</small>
                    <small>版本序号: {index + 1}</small>
                  </div>
                ))}
              </div>
            </section>
            <section className={styles.panel}>
              <h3>Simulation Templates</h3>
              <div className={styles.templateList}>
                {simulationTemplates.length === 0 ? <div className={styles.emptyState}>暂无 Simulation 模板</div> : null}
                {simulationTemplates.map((item, index) => (
                  <div key={item.template_id} className={styles.templateCard}>
                    <strong>{item.name}</strong>
                    <span>ID: {item.template_id}</span>
                    <small>状态: {item.enabled ? '启用' : '禁用'}</small>
                    <small>版本序号: {index + 1}</small>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </section>
      ) : null}

      {activeTab === 'feature-flags' ? (
        <section className={styles.section}>
          <div className={styles.boardGrid}>
            <section className={styles.panel}>
              <h3>Feature Flags</h3>
              <div className={styles.resultPanel}>
                <div className={styles.resultRow}><span>SIM_SERVICE_ENABLED</span><strong>{simSettings ? String(simSettings.enabled) : '-'}</strong></div>
                <div className={styles.resultRow}><span>SIM_SERVICE_DRY_RUN</span><strong>{simSettings ? String(simSettings.dry_run) : '-'}</strong></div>
                <div className={styles.resultRow}><span>Effective Mode</span><strong>{simSettings?.effective_mode ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>Config Version</span><strong>{orderFlowConfig?.version ?? '-'}</strong></div>
                <div className={styles.resultRow}><span>Last Updated By</span><strong>{orderFlowConfig?.updated_by ?? '-'}</strong></div>
              </div>
            </section>
            <section className={styles.panel}>
              <h3>Runtime Controls</h3>
              <div className={styles.resultPanel}>
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={simSettingsSaving}
                  onClick={() =>
                    void handleSimSettingToggle({
                      dry_run: !(simSettings?.dry_run ?? true),
                      enabled: simSettings?.enabled ?? true
                    })
                  }
                >
                  {simSettingsSaving ? '保存中...' : simSettings?.dry_run ? '关闭 Dry-Run' : '开启 Dry-Run'}
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={simSettingsSaving}
                  onClick={() =>
                    void handleSimSettingToggle({
                      enabled: !(simSettings?.enabled ?? false)
                    })
                  }
                >
                  {simSettings?.enabled ? '关闭 Enabled' : '启用 Enabled'}
                </button>
              </div>
            </section>
          </div>
        </section>
      ) : null}

      {activeTab === 'counterfactual' ? (
        <section className={styles.section}>
          <section className={styles.panel}>
            <h3>Counterfactual 摘要</h3>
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
                    <td colSpan={7} className={styles.emptyCell}>暂无反事实样本</td>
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
        </section>
      ) : null}

      {activeTab === 'dry-run' ? (
        <section className={styles.section}>
          <div className={styles.metricsGrid}>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>delta_expected_pnl</span>
              <strong>{toText(dryRunPerformance.deltaExpectedPnl ?? '-')}</strong>
              <small>基于最近 dry-run 样本的平均预期收益差</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>delta_expected_slippage</span>
              <strong>{toText(dryRunPerformance.deltaExpectedSlippage ?? '-')}</strong>
              <small>仿真建议路径的平均预期滑点</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>fill_prob_gap</span>
              <strong>{toText(dryRunPerformance.fillProbGap ?? '-')}</strong>
              <small>30s 内预期成交概率样本均值</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>risk_reduction_score</span>
              <strong>{toText(dryRunPerformance.riskReductionScore ?? '-')}</strong>
              <small>以 EV - expected_slippage 近似的风险收益分值</small>
            </article>
          </div>
          <div className={styles.metricsGrid}>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>would_use_market_fallback</span>
              <strong>{dryRunPerformance.wouldUseMarketFallbackCount}</strong>
              <small>建议路径中会触发 MARKET fallback 的样本数</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>would_reduce</span>
              <strong>{dryRunPerformance.wouldReduceCount}</strong>
              <small>根据 metadata 命中 reduce-only 的样本数</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>would_block</span>
              <strong>{dryRunPerformance.wouldBlockCount}</strong>
              <small>根据 metadata 命中 cooldown/block 的样本数</small>
            </article>
          </div>
          <section className={styles.panel}>
            <h3>Dry-Run / Live 对比</h3>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>时间</th>
                  <th>Symbol</th>
                  <th>Decision Trace</th>
                  <th>Sim Run</th>
                  <th>Exec Plan</th>
                  <th>模式</th>
                  <th>订单状态</th>
                  <th>EV</th>
                  <th>P(loss)</th>
                </tr>
              </thead>
              <tbody>
                {comparisonRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className={styles.emptyCell}>暂无可对比样本</td>
                  </tr>
                ) : null}
                {comparisonRows.map((row) => (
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

      {activeTab === 'legacy' ? (
        <section className={styles.section}>
          <div className={styles.legacyHint}>
            当前标签页保留原有 Exit Engine 页面，用于兼容现有操作流；新的统一工作台入口仍然是本页。
          </div>
          <LegacyExitEnginePage />
        </section>
      ) : null}
    </div>
  );
}

export default ExitSimulationWorkspacePage;

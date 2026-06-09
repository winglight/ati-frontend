import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { dump as dumpYaml, load as loadYaml } from 'js-yaml';
import Modal from '@components/modals/Modal';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { addToast } from '@store/slices/toastSlice';
import PageHeader from './components/PageHeader';
import pageStyles from './PageLayout.module.css';
import styles from './SpecRuntimePage.module.css';
import {
  checkSpecPackageUpdates,
  applySpecRiskEEOverlay,
  createSpecDeployment,
  createSpecPackageFromSpec,
  deleteSpecDeployment,
  deleteSpecPackage,
  evaluateSpecRuntimeDeployment,
  fetchSpecCloudWorkflows,
  fetchSpecDeployment,
  fetchSpecDeployments,
  fetchSpecPackageDetail,
  fetchSpecPackages,
  fetchSpecPerformanceSummary,
  fetchSpecRuntimeBaseline,
  fetchSpecRuntimeDrift,
  fetchSpecRuntimeSummary,
  fetchSpecRuntimeEvaluationReports,
  fetchSpecRuntimeEvaluationSettings,
  fetchSpecRuntimeRecommendation,
  fetchSpecRiskEESummary,
  fetchSpecVersionBundle,
  generateSpecRuntimeEvaluationReport,
  importSpecBundle,
  importSpecBundleFile,
  importSpecCloudWorkflow,
  installSpecPackageUpdate,
  saveSpecRuntimeBaseline,
  saveSpecRuntimeEvaluationSettings,
  saveSpecVersionBundle,
  startSpecDeployment,
  stopSpecDeployment,
  updateSpecDeployment,
  validateSpecRiskEEOverlay,
  type SpecBundle,
  type SpecCloudWorkflowSummary,
  type SpecDeploymentSummary,
  type SpecPackageDetailResponse,
  type SpecPackageSummary,
  type SpecPerformanceSummaryResponse,
  type SpecImportResponse,
  type SpecRuntimeBaseline,
  type SpecRuntimeDriftResponse,
  type SpecRuntimeRecommendationResponse,
  type SpecRiskEESpecPayload,
  type SpecRiskEESummaryResponse,
  type SpecRiskEEValidationResponse,
  type SpecRuntimeSummaryResponse,
  type SpecRuntimeEvaluationReportSummary,
  type SpecRuntimeEvaluationSettings,
  type SpecStrategyDocument,
  type SpecUpdateCheckItem
} from '@services/specApi';
import { resolveDeploymentDefaults } from '@utils/specRuntimeDefaults';

const DEFAULT_RUNTIME_PROFILE = 'strategy-spec-service-default';
const DEFAULT_RUNTIME_FAMILY = 'strategy-spec-service';
const LEGACY_RUNTIME_PROFILE = 'local-spec-runtime-0.1';
const DEFAULT_UPDATE_CHANNEL = 'stable';

const DEFAULT_EVALUATION_SETTINGS: SpecRuntimeEvaluationSettings = {
  enabled: true,
  dailyReportTime: '01:00',
  weeklyReportDay: 'MON',
  monthlyReportDay: 'LAST_TRADING_DAY',
  llmEnabled: true,
  minPaperTradesForJudgement: 30,
  driftThresholds: {
    tradeCountDeviationWarning: 0.4,
    winRateDeviationWarning: 0.15,
    profitFactorDeviationWarning: 0.35,
    slippageDeviationWarning: 2,
    maxDrawdownWarningMultiplier: 1.25
  },
  baseline: {
    requireBacktestBaseline: true,
    allowManualBaseline: true
  }
};

type SidebarMode = 'local' | 'cloud';
type CloudTab = 'private' | 'market';
type ActiveModal = 'create' | 'edit' | 'import' | 'deployment' | 'risk-ee' | null;
type FeedbackKind = 'success' | 'error';
type RiskEEEditorKind = 'risk' | 'ee';
type SourceFormat = 'json' | 'yaml';
type MainTab = 'runtime' | 'reports' | 'settings';
type ReportPeriodType = 'daily' | 'weekly' | 'monthly';

let pendingInitialSpecRuntimeRefresh: Promise<void> | null = null;

const formatDateTime = (value?: string | null): string => {
  if (!value) {
    return '未记录';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString('zh-CN', { hour12: false });
};

const formatObjectVersion = (value?: number | null): string => {
  if (value == null || !Number.isFinite(value) || value <= 0) {
    return '未发布版本';
  }
  return `v${value}`;
};

const formatSpecVersionLabel = (version?: { versionNo: number; versionLabel: string } | null): string => {
  if (!version || !Number.isFinite(version.versionNo) || version.versionNo <= 0) {
    return '未发布版本';
  }
  return `v${version.versionNo} (${version.versionLabel})`;
};

const formatJson = (value: unknown): string => JSON.stringify(value ?? {}, null, 2);
const formatYaml = (value: unknown): string => dumpYaml(value ?? {}, { noRefs: true, lineWidth: 120 });

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const asArray = (value: unknown): Array<Record<string, unknown>> =>
  Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item))) : [];

const parseSourceObject = (value: string, format: SourceFormat): Record<string, unknown> => {
  const parsed = format === 'yaml' ? loadYaml(value) : JSON.parse(value);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Source must be an object.');
  }
  return parsed as Record<string, unknown>;
};

const findRiskRuleParams = (spec: Record<string, unknown>, group: string, type: string): Record<string, unknown> => {
  const rule = asArray(asRecord(spec.rules)[group]).find(
    (item) => item.enabled !== false && (item.type === type || String(item.ruleId ?? '').startsWith(type))
  );
  return asRecord(rule?.params);
};

const updateRiskRuleParams = (
  spec: Record<string, unknown>,
  group: string,
  type: string,
  params: Record<string, unknown>
): Record<string, unknown> => {
  const rules = asRecord(spec.rules);
  return {
    ...spec,
    rules: {
      ...rules,
      [group]: asArray(rules[group]).map((rule) =>
        rule.type === type || String(rule.ruleId ?? '').startsWith(type)
          ? { ...rule, params: { ...asRecord(rule.params), ...params } }
          : rule
      )
    }
  };
};

const findEeRuleParams = (spec: Record<string, unknown>, layer: 'risk' | 'profit' | 'state', ruleId: string): Record<string, unknown> => {
  const rule = asArray(asRecord(asRecord(asRecord(spec.strategyEESpec).layers)[layer])).find((item) => item.ruleId === ruleId);
  return asRecord(rule?.params);
};

const formatRuleValue = (value: unknown, suffix = ''): string => {
  if (value == null || value === '') {
    return '-';
  }
  return `${String(value)}${suffix}`;
};

const updateEeRuleParams = (
  spec: Record<string, unknown>,
  layer: 'risk' | 'profit' | 'state',
  ruleId: string,
  params: Record<string, unknown>
): Record<string, unknown> => {
  const strategy = asRecord(spec.strategyEESpec);
  const layers = asRecord(strategy.layers);
  return {
    ...spec,
    strategyEESpec: {
      ...strategy,
      layers: {
        ...layers,
        [layer]: asArray(layers[layer]).map((rule) =>
          rule.ruleId === ruleId ? { ...rule, params: { ...asRecord(rule.params), ...params } } : rule
        )
      }
    }
  };
};

const summarizeRiskSpec = (spec?: Record<string, unknown> | null): string[] => {
  const current = asRecord(spec);
  const dailyTradeParams = findRiskRuleParams(current, 'preEntry', 'daily_trade_limit');
  const orderQuantityParams = findRiskRuleParams(current, 'order', 'max_order_quantity');
  const openPositionParams = findRiskRuleParams(current, 'position', 'max_open_positions');
  const riskPerTradeParams = findRiskRuleParams(current, 'order', 'max_risk_per_trade');
  const dailyLossParams = findRiskRuleParams(current, 'account', 'daily_max_loss');
  return [
    `schema ${String(current.schemaVersion ?? 'legacy')}`,
    `mode ${String(current.mode ?? 'unspecified')}`,
    `max order qty ${formatRuleValue(orderQuantityParams.maxQuantity)}`,
    `max open positions ${formatRuleValue(openPositionParams.maxOpenPositions)}`,
    `max trades/day ${formatRuleValue(dailyTradeParams.maxTradesPerDay)}`,
    `max risk/trade ${formatRuleValue(riskPerTradeParams.maxRiskPerTrade)}`,
    `daily max loss ${formatRuleValue(dailyLossParams.maxDailyLoss)}`
  ];
};

const summarizeEeSpec = (spec?: Record<string, unknown> | null): string[] => {
  const current = asRecord(spec);
  const strategy = asRecord(current.strategyEESpec);
  const fixedStopParams = findEeRuleParams(current, 'risk', 'hard_stop.fixed_points');
  const atrStopParams = findEeRuleParams(current, 'risk', 'hard_stop.atr_multiple');
  const timeStopParams = findEeRuleParams(current, 'risk', 'time_stop.not_profitable');
  const takeProfitParams = findEeRuleParams(current, 'profit', 'take_profit.rr');
  const breakEvenParams = findEeRuleParams(current, 'profit', 'break_even.after_rr');
  const trailingParams = findEeRuleParams(current, 'profit', 'trailing_stop.atr');
  const hardStopValue =
    fixedStopParams.value != null
      ? `${formatRuleValue(fixedStopParams.value)} ${String(fixedStopParams.unit ?? 'points')}`
      : atrStopParams.value != null
        ? `${formatRuleValue(atrStopParams.value)} ATR`
        : '-';
  return [
    `schema ${String(current.schemaVersion ?? 'missing')}`,
    `mode ${String(current.mode ?? 'unspecified')}`,
    `template ${String(strategy.templateId ?? '-')}`,
    `hard stop ${hardStopValue}`,
    `take profit RR ${formatRuleValue(takeProfitParams.rr)}`,
    `break even RR ${formatRuleValue(breakEvenParams.activateAtRR)}`,
    `trailing ATR ${formatRuleValue(trailingParams.atrMultiple)}`,
    `time stop bars ${formatRuleValue(timeStopParams.maxHoldingBars)}`
  ];
};

const normalizeRuntimeProfileKey = (value?: string | null): string => {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized || normalized === LEGACY_RUNTIME_PROFILE) {
    return DEFAULT_RUNTIME_PROFILE;
  }
  return normalized;
};

const formatRuntimeProfileLabel = (value?: string | null): string => {
  const profileKey = normalizeRuntimeProfileKey(value);
  if (profileKey === DEFAULT_RUNTIME_PROFILE) {
    return `${DEFAULT_RUNTIME_PROFILE} / ${DEFAULT_RUNTIME_FAMILY}`;
  }
  return profileKey;
};

const formatDeploymentLabel = (deployment?: Pick<SpecDeploymentSummary, 'packageName' | 'deploymentId'> | null): string => {
  if (!deployment) {
    return '未选择 deployment';
  }
  return `${deployment.packageName} - #${deployment.deploymentId}`;
};

const buildDefaultSpecDocument = (seed: {
  workflowId: string;
  name: string;
  tags: string[];
}): SpecStrategyDocument => ({
  apiVersion: 'winglight.trade/v0',
  kind: 'StrategySpec',
  metadata: {
    workflowId: seed.workflowId,
    name: seed.name,
    schemaVersion: '2020-12',
    tags: seed.tags
  },
  dataSubscriptionSpec: {
    subscriptions: []
  },
  historicalStorageSpec: {
    rootPath: 'data/market-data',
    partitioning: 'natural_month',
    filenamePattern: '{yyyymm}_{symbol}_{timeframe}.parquet',
    enforceFullMonthForPast: true,
    allowCurrentMonthIncremental: true
  },
  realtimeCacheSpec: {
    rules: []
  },
  codeInjectionSpec: {
    plugins: []
  },
  stageGraphSpec: {
    nodes: [],
    edges: [],
    outputNodeId: null
  },
  riskManagementSpec: {
    strategyRules: [],
    assetRules: [],
    globalRules: []
  },
  executionWiringSpec: {
    specDeployTopic: 'studio.spec.deploy',
    riskScoreTopic: 'risk.score',
    exitSignalTopic: 'risk.exit',
    orderIntentRoute: '/orders/intent',
    exitSignalRoute: '/orders/exit',
    marketDataTopicPrefix: 'md',
    marketDataCacheKeyPrefix: 'md',
    barsTopicTemplate: 'md.bar.{symbol}.{timeframe}',
    tickerTopicTemplate: 'md.ticker.{symbol}',
    domTopicTemplate: 'md.dom.{symbol}',
    barsCacheKeyTemplate: 'md:bars:{symbol}:{timeframe}',
    tickerCacheKeyTemplate: 'md:ticker:{symbol}',
    domCacheKeyTemplate: 'md:dom:{symbol}'
  }
});

function SpecRuntimePage() {
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token);
  const [searchParams, setSearchParams] = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [reportsLoadedForDeploymentId, setReportsLoadedForDeploymentId] = useState<number | null>(null);
  const [packages, setPackages] = useState<SpecPackageSummary[]>([]);
  const [deployments, setDeployments] = useState<SpecDeploymentSummary[]>([]);
  const [runtimeSummary, setRuntimeSummary] = useState<SpecRuntimeSummaryResponse | null>(null);
  const [performanceSummary, setPerformanceSummary] = useState<SpecPerformanceSummaryResponse | null>(null);
  const [evaluationSettings, setEvaluationSettings] = useState<SpecRuntimeEvaluationSettings>(DEFAULT_EVALUATION_SETTINGS);
  const [evaluationReports, setEvaluationReports] = useState<SpecRuntimeEvaluationReportSummary[]>([]);
  const [latestEvaluationReportByDeploymentId, setLatestEvaluationReportByDeploymentId] = useState<Record<number, SpecRuntimeEvaluationReportSummary>>({});
  const [selectedReportPeriod, setSelectedReportPeriod] = useState<ReportPeriodType>('daily');
  const [runtimeDrift, setRuntimeDrift] = useState<SpecRuntimeDriftResponse | null>(null);
  const [runtimeRecommendation, setRuntimeRecommendation] = useState<SpecRuntimeRecommendationResponse | null>(null);
  const [runtimeBaseline, setRuntimeBaseline] = useState<SpecRuntimeBaseline | null>(null);
  const [baselineDraftText, setBaselineDraftText] = useState('{\n  "tradeCount": 0,\n  "winRate": null,\n  "profitFactor": null,\n  "maxDrawdown": null,\n  "netPnl": 0\n}');
  const [baselineDraftError, setBaselineDraftError] = useState<string | null>(null);
  const [selectedPackageId, setSelectedPackageId] = useState<number | null>(null);
  const [selectedDeploymentId, setSelectedDeploymentId] = useState<number | null>(null);
  const [packageDetail, setPackageDetail] = useState<SpecPackageDetailResponse | null>(null);
  const [deploymentDetail, setDeploymentDetail] = useState<SpecDeploymentSummary | null>(null);
  const [riskEESummary, setRiskEESummary] = useState<SpecRiskEESummaryResponse | null>(null);
  const [riskEEValidation, setRiskEEValidation] = useState<SpecRiskEEValidationResponse | null>(null);
  const [riskEEEditorKind, setRiskEEEditorKind] = useState<RiskEEEditorKind>('risk');
  const [riskEEEditorFormat, setRiskEEEditorFormat] = useState<SourceFormat>('json');
  const [riskEEEditorDraft, setRiskEEEditorDraft] = useState<Record<string, unknown>>({});
  const [riskEEEditorText, setRiskEEEditorText] = useState('');
  const [riskEEEditorError, setRiskEEEditorError] = useState<string | null>(null);
  const [riskEEApplyMode, setRiskEEApplyMode] = useState<'update_deployment' | 'save_package_only' | 'create_deployment'>('update_deployment');
  const [selectedVersionId, setSelectedVersionId] = useState<number | null>(null);
  const [updateItems, setUpdateItems] = useState<SpecUpdateCheckItem[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<SpecImportResponse | null>(null);
  const [updateFeedback, setUpdateFeedback] = useState<string | null>(null);
  const [updateFeedbackKind, setUpdateFeedbackKind] = useState<FeedbackKind>('success');
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>('local');
  const [mainTab, setMainTab] = useState<MainTab>('runtime');
  const [cloudTab, setCloudTab] = useState<CloudTab>('private');
  const [cloudWorkflows, setCloudWorkflows] = useState<SpecCloudWorkflowSummary[]>([]);
  const [cloudWorkflowsLoaded, setCloudWorkflowsLoaded] = useState(false);
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [importOverwriteExisting, setImportOverwriteExisting] = useState(false);
  const [importBundleFile, setImportBundleFile] = useState<File | null>(null);
  const [importBundleText, setImportBundleText] = useState('{\n  "manifest": {},\n  "normalizedSpec": {},\n  "compiledSpec": {},\n  "uiLayout": {},\n  "compileDiagnostics": {},\n  "simulationSummary": {},\n  "releaseMetadata": {},\n  "compatibilityReports": []\n}');
  const [editBundleText, setEditBundleText] = useState('');
  const [createForm, setCreateForm] = useState(() => {
    const initialTags = ['spec', 'local'];
    return {
      packageKey: 'sample-spec-package',
      versionLabel: 'v1',
      name: 'Sample SPEC Strategy',
      description: 'New local SPEC package',
      tagsText: initialTags.join(', '),
      releaseNotes: '',
      specJson: formatJson(
        buildDefaultSpecDocument({
          workflowId: 'sample-spec-workflow',
          name: 'Sample SPEC Strategy',
          tags: initialTags
        })
      )
    };
  });
  const [deploymentForm, setDeploymentForm] = useState({
    versionId: 0,
    runtimeProfileKey: DEFAULT_RUNTIME_PROFILE,
    symbolOverride: '',
    runtimeOverride: '{}'
  });

  const refreshOverview = useCallback(async (authToken: string) => {
    const [nextPackages, nextDeployments, nextRuntimeSummary, nextPerformanceSummary] = await Promise.all([
      fetchSpecPackages(authToken),
      fetchSpecDeployments(authToken),
      fetchSpecRuntimeSummary(authToken),
      fetchSpecPerformanceSummary(authToken)
    ]);
    setPackages(nextPackages);
    setDeployments(nextDeployments);
    setRuntimeSummary(nextRuntimeSummary);
    setPerformanceSummary(nextPerformanceSummary);
    setSelectedPackageId((current) => {
      if (current && nextPackages.some((item) => item.id === current)) {
        return current;
      }
      return nextPackages[0]?.id ?? null;
    });
    setSelectedDeploymentId((current) => {
      if (current && nextDeployments.some((item) => item.deploymentId === current)) {
        return current;
      }
      return null;
    });
  }, []);

  const refreshAll = useCallback(async () => {
    if (!token) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await refreshOverview(token);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '加载 SPEC Runtime 失败');
    } finally {
      setLoading(false);
    }
  }, [refreshOverview, token]);

  const refreshCloudWorkflows = useCallback(async (authToken: string) => {
    const items = await fetchSpecCloudWorkflows(authToken);
    setCloudWorkflows(items);
    setCloudWorkflowsLoaded(true);
  }, []);

  useEffect(() => {
    if (!pendingInitialSpecRuntimeRefresh) {
      pendingInitialSpecRuntimeRefresh = refreshAll().finally(() => {
        pendingInitialSpecRuntimeRefresh = null;
      });
    }
    void pendingInitialSpecRuntimeRefresh;
  }, [refreshAll]);

  useEffect(() => {
    if (!feedback) {
      return;
    }
    dispatch(addToast({ message: feedback, variant: 'success', duration: 3000 }));
  }, [dispatch, feedback]);

  useEffect(() => {
    if (!error || (packages.length === 0 && deployments.length === 0)) {
      return;
    }
    dispatch(addToast({ message: error, variant: 'error', duration: 3000 }));
  }, [deployments.length, dispatch, error, packages.length]);

  useEffect(() => {
    if (!updateFeedback) {
      return;
    }
    dispatch(addToast({
      message: updateFeedback,
      variant: updateFeedbackKind === 'error' ? 'error' : 'success',
      duration: 3000
    }));
  }, [dispatch, updateFeedback, updateFeedbackKind]);

  useEffect(() => {
    const deploymentId = Number(searchParams.get('deploymentId'));
    if (Number.isFinite(deploymentId) && deploymentId > 0) {
      setSelectedDeploymentId(deploymentId);
      const target = deployments.find((item) => item.deploymentId === deploymentId);
      if (target) {
        setSelectedPackageId(target.packageId);
      }
    }
  }, [deployments, searchParams]);

  useEffect(() => {
    if (!token || sidebarMode !== 'cloud' || cloudTab !== 'private' || cloudWorkflowsLoaded) {
      return;
    }
    void refreshCloudWorkflows(token).catch((nextError) => {
      setError(nextError instanceof Error ? nextError.message : '加载云端 workflows 失败');
    });
  }, [cloudTab, cloudWorkflowsLoaded, refreshCloudWorkflows, sidebarMode, token]);

  useEffect(() => {
    if (!token || selectedPackageId == null) {
      setPackageDetail(null);
      setUpdateItems([]);
      return;
    }
    let active = true;
    void fetchSpecPackageDetail(token, selectedPackageId)
      .then((detail) => {
        if (!active) {
          return;
        }
        setPackageDetail(detail);
        setSelectedVersionId((current) =>
          current && detail.versions.some((item) => item.id === current) ? current : detail.versions[0]?.id ?? null
        );
        setDeploymentForm((current) => ({
          ...current,
          versionId: detail.versions.some((item) => item.id === current.versionId)
            ? current.versionId
            : detail.versions[0]?.id || 0
        }));
      })
      .catch((nextError) => {
        if (!active) {
          return;
        }
        setError(nextError instanceof Error ? nextError.message : '加载 package 详情失败');
      });
    return () => {
      active = false;
    };
  }, [selectedPackageId, token]);

  useEffect(() => {
    if (!token || selectedDeploymentId == null || mainTab !== 'reports') {
      if (mainTab !== 'reports') {
        return;
      }
      setEvaluationReports([]);
      setRuntimeBaseline(null);
      setRuntimeDrift(null);
      setRuntimeRecommendation(null);
      return;
    }
    if (reportsLoadedForDeploymentId === selectedDeploymentId) {
      return;
    }
    let active = true;
    void Promise.all([
      fetchSpecRuntimeEvaluationReports(token, { deploymentId: selectedDeploymentId }),
      fetchSpecRuntimeBaseline(token, selectedDeploymentId),
      fetchSpecRuntimeDrift(token, selectedDeploymentId),
      fetchSpecRuntimeRecommendation(token, selectedDeploymentId)
    ])
      .then(([reportsPayload, baseline, drift, recommendation]) => {
        if (!active) {
          return;
        }
        setEvaluationReports(reportsPayload.items);
        setRuntimeBaseline(baseline);
        setRuntimeDrift(drift);
        setRuntimeRecommendation(recommendation);
        setBaselineDraftText(formatJson(baseline?.baseline ?? {
          tradeCount: 0,
          winRate: null,
          profitFactor: null,
          maxDrawdown: null,
          netPnl: 0
        }));
        setBaselineDraftError(null);
        setReportsLoadedForDeploymentId(selectedDeploymentId);
      })
      .catch((nextError) => {
        if (!active) {
          return;
        }
        setEvaluationReports([]);
        setRuntimeBaseline(null);
        setRuntimeDrift(null);
        setRuntimeRecommendation(null);
        setError(nextError instanceof Error ? nextError.message : '加载 SPEC Runtime evaluation 数据失败');
      });
    return () => {
      active = false;
    };
  }, [mainTab, reportsLoadedForDeploymentId, selectedDeploymentId, token]);

  useEffect(() => {
    if (!token || deployments.length === 0) {
      setLatestEvaluationReportByDeploymentId({});
      return;
    }
    let active = true;
    void fetchSpecRuntimeEvaluationReports(token, { limit: 200 })
      .then((payload) => {
        if (!active) {
          return;
        }
        const next: Record<number, SpecRuntimeEvaluationReportSummary> = {};
        payload.items.forEach((report) => {
          if (typeof report.deploymentId !== 'number') {
            return;
          }
          if (!next[report.deploymentId]) {
            next[report.deploymentId] = report;
          }
        });
        setLatestEvaluationReportByDeploymentId(next);
      })
      .catch(() => {
        if (active) {
          setLatestEvaluationReportByDeploymentId({});
        }
      });
    return () => {
      active = false;
    };
  }, [deployments.length, token]);

  useEffect(() => {
    if (!token || selectedDeploymentId == null) {
      setDeploymentDetail(null);
      setRiskEESummary(null);
      return;
    }
    let active = true;
    void Promise.all([
      fetchSpecDeployment(token, selectedDeploymentId),
      fetchSpecRiskEESummary(token, selectedDeploymentId)
    ])
      .then(([detail, runtimeRules]) => {
        if (!active) {
          return;
        }
        setDeploymentDetail(detail);
        setRiskEESummary(runtimeRules);
        if (searchParams.get('panel') === 'risk-ee') {
          setActiveModal('risk-ee');
        }
      })
      .catch((nextError) => {
        if (!active) {
          return;
        }
        setError(nextError instanceof Error ? nextError.message : '加载 deployment 详情失败');
      });
    return () => {
      active = false;
    };
  }, [searchParams, selectedDeploymentId, token]);

  const packageDeployments = useMemo(
    () => deployments.filter((item) => item.packageId === selectedPackageId),
    [deployments, selectedPackageId]
  );

  useEffect(() => {
    setSelectedDeploymentId((current) => {
      if (current && packageDeployments.some((item) => item.deploymentId === current)) {
        return current;
      }
      return packageDeployments[0]?.deploymentId ?? null;
    });
  }, [packageDeployments]);

  useEffect(() => {
    if (mainTab !== 'reports') {
      return;
    }
    setReportsLoadedForDeploymentId(null);
  }, [mainTab, selectedDeploymentId]);

  useEffect(() => {
    if (!token || mainTab !== 'settings' || settingsLoaded) {
      return;
    }
    let active = true;
    void fetchSpecRuntimeEvaluationSettings(token)
      .then((response) => {
        if (!active) {
          return;
        }
        setEvaluationSettings(response.settings);
        setSettingsLoaded(true);
      })
      .catch((nextError) => {
        if (!active) {
          return;
        }
        setError(nextError instanceof Error ? nextError.message : '加载 SPEC Runtime evaluation settings 失败');
      });
    return () => {
      active = false;
    };
  }, [mainTab, settingsLoaded, token]);

  useEffect(() => {
    if (!token || activeModal !== 'deployment' || selectedVersionId == null) {
      return;
    }
    let active = true;
    void fetchSpecVersionBundle(token, selectedVersionId)
      .then((response) => {
        if (!active) {
          return;
        }
        setDeploymentForm(resolveDeploymentDefaults(selectedVersionId, response.bundle));
      })
      .catch((nextError) => {
        if (!active) {
          return;
        }
        setError(nextError instanceof Error ? nextError.message : '加载 deployment 默认值失败');
        setDeploymentForm(resolveDeploymentDefaults(selectedVersionId));
      });
    return () => {
      active = false;
    };
  }, [activeModal, selectedVersionId, token]);

  useEffect(() => {
    if (activeModal !== 'risk-ee' || riskEEEditorError) {
      return;
    }
    setRiskEEEditorText(riskEEEditorFormat === 'yaml' ? formatYaml(riskEEEditorDraft) : formatJson(riskEEEditorDraft));
  }, [activeModal, riskEEEditorDraft, riskEEEditorError, riskEEEditorFormat]);

  useEffect(() => {
    if (!token || activeModal !== 'edit' || selectedVersionId == null) {
      return;
    }
    let active = true;
    setBusyAction('load-bundle');
    void fetchSpecVersionBundle(token, selectedVersionId)
      .then((response) => {
        if (!active) {
          return;
        }
        setEditBundleText(formatJson(response.bundle));
      })
      .catch((nextError) => {
        if (!active) {
          return;
        }
        setError(nextError instanceof Error ? nextError.message : '加载 bundle 失败');
      })
      .finally(() => {
        if (!active) {
          return;
        }
        setBusyAction((current) => (current === 'load-bundle' ? null : current));
      });
    return () => {
      active = false;
    };
  }, [activeModal, selectedVersionId, token]);

  const selectedPackage = useMemo(
    () => packages.find((item) => item.id === selectedPackageId) ?? null,
    [packages, selectedPackageId]
  );
  const selectedVersion = useMemo(
    () => packageDetail?.versions.find((item) => item.id === selectedVersionId) ?? null,
    [packageDetail, selectedVersionId]
  );
  const pendingUpdateItem = useMemo(
    () => updateItems.find((item) => item.hasUpdate) ?? null,
    [updateItems]
  );
  const filteredEvaluationReports = useMemo(
    () => evaluationReports.filter((report) => report.periodType === selectedReportPeriod),
    [evaluationReports, selectedReportPeriod]
  );
  const activeDeploymentCount = runtimeSummary?.activeDeploymentCount ?? performanceSummary?.activeDeploymentCount ?? 0;
  const versionCount = packageDetail?.versions.length ?? performanceSummary?.versionCount ?? 0;

  const closeModal = () => {
    setActiveModal(null);
  };

  const formatImportIssues = (result: SpecImportResponse | null): string => {
    if (!result) {
      return '';
    }
    if (!result.issues.length) {
      return '无 diagnostics。';
    }
    return result.issues.map((item) => `[${item.severity}] ${item.path}: ${item.message}`).join('\n');
  };

  const handleCheckUpdates = async () => {
    if (!token || selectedPackageId == null) {
      return;
    }
    setBusyAction('check-updates');
    setUpdateFeedback(null);
    try {
      const items = await checkSpecPackageUpdates(token, selectedPackageId, DEFAULT_UPDATE_CHANNEL);
      setUpdateItems(items);
      setUpdateFeedbackKind('success');
      setUpdateFeedback(items.some((item) => item.hasUpdate) ? '发现可更新版本。' : '当前没有可更新版本。');
    } catch (nextError) {
      setUpdateItems([]);
      setUpdateFeedbackKind('error');
      setUpdateFeedback(nextError instanceof Error ? nextError.message : '检查更新失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstallUpdate = async (targetVersionLabel?: string | null) => {
    if (!token || selectedPackageId == null) {
      return;
    }
    setBusyAction('install-update');
    setUpdateFeedback(null);
    try {
      const response = await installSpecPackageUpdate(token, selectedPackageId, {
        channel: DEFAULT_UPDATE_CHANNEL,
        targetVersionLabel: targetVersionLabel ?? undefined,
        overwriteExisting: true
      });
      setUpdateItems([]);
      setUpdateFeedbackKind('success');
      setUpdateFeedback(`更新成功，已导入 ${response.version.versionLabel}。`);
      setImportResult(response.importResult);
      await refreshOverview(token);
      const detail = await fetchSpecPackageDetail(token, selectedPackageId);
      setPackageDetail(detail);
    } catch (nextError) {
      setUpdateFeedbackKind('error');
      setUpdateFeedback(nextError instanceof Error ? nextError.message : '更新失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteSelectedPackage = async () => {
    if (!token || selectedPackageId == null || !selectedPackage) {
      return;
    }
    const confirmed = window.confirm(
      `确认删除 SPEC “${selectedPackage.name}” 吗？这会同时删除它的所有版本、关联 deployment 和 runtime events。`
    );
    if (!confirmed) {
      return;
    }
    setBusyAction('delete-spec');
    setError(null);
    setFeedback(null);
    setUpdateItems([]);
    setUpdateFeedback(null);
    try {
      await deleteSpecPackage(token, selectedPackageId);
      setFeedback(`已删除 SPEC ${selectedPackage.name}。`);
      setPackageDetail(null);
      setSelectedVersionId(null);
      await refreshOverview(token);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '删除 SPEC 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteSelectedDeployment = async () => {
    if (!token || selectedDeploymentId == null || !deploymentDetail) {
      return;
    }
    const confirmed = window.confirm(
      `确认删除 deployment #${deploymentDetail.deploymentId} 吗？这会删除该 deployment 及其关联 runtime events。`
    );
    if (!confirmed) {
      return;
    }
    setBusyAction('delete-deployment');
    setError(null);
    setFeedback(null);
    try {
      await deleteSpecDeployment(token, selectedDeploymentId);
      setFeedback(`已删除 ${formatDeploymentLabel(deploymentDetail)}。`);
      setDeploymentDetail(null);
      await refreshOverview(token);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '删除 deployment 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateDeployment = async () => {
    if (!token || selectedPackageId == null || deploymentForm.versionId <= 0) {
      return;
    }
    setBusyAction('create-deployment');
    setFeedback(null);
    setError(null);
    try {
      const runtimeOverride = JSON.parse(deploymentForm.runtimeOverride || '{}') as Record<string, unknown>;
      const created = await createSpecDeployment(token, {
        packageId: selectedPackageId,
        versionId: deploymentForm.versionId,
        runtimeProfileKey: normalizeRuntimeProfileKey(deploymentForm.runtimeProfileKey),
        symbolOverride: deploymentForm.symbolOverride.trim() || null,
        runtimeOverride
      });
      setFeedback(`已创建 ${formatDeploymentLabel(created)}。`);
      await refreshOverview(token);
      setSelectedDeploymentId(created.deploymentId);
      closeModal();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '创建 deployment 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateSpec = async () => {
    if (!token) {
      return;
    }
    setBusyAction('create-spec');
    setError(null);
    setFeedback(null);
    try {
      const tags = createForm.tagsText
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      const normalizedSpec = JSON.parse(createForm.specJson) as SpecStrategyDocument;
      const response = await createSpecPackageFromSpec(token, {
        packageKey: createForm.packageKey.trim(),
        versionLabel: createForm.versionLabel.trim(),
        name: createForm.name.trim(),
        description: createForm.description.trim() || null,
        tags,
        releaseNotes: createForm.releaseNotes.trim() || null,
        normalizedSpec,
        overwriteExisting: false
      });
      setImportResult(response.importResult);
      setFeedback(`已创建 SPEC package ${response.package.name} / ${response.version.versionLabel}。`);
      await refreshOverview(token);
      setSelectedPackageId(response.package.id);
      setSelectedVersionId(response.version.id);
      setSidebarMode('local');
      closeModal();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '创建 SPEC 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveVersionBundle = async () => {
    if (!token || selectedVersionId == null) {
      return;
    }
    setBusyAction('save-bundle');
    setError(null);
    setFeedback(null);
    try {
      const bundle = JSON.parse(editBundleText) as SpecBundle;
      const response = await saveSpecVersionBundle(token, selectedVersionId, bundle);
      setImportResult(response.importResult);
      setFeedback(`已保存 ${response.package.name} / ${response.version.versionLabel}。`);
      await refreshOverview(token);
      setSelectedPackageId(response.package.id);
      setSelectedVersionId(response.version.id);
      closeModal();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存 bundle 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportBundle = async () => {
    if (!token) {
      return;
    }
    setBusyAction('import-bundle');
    setError(null);
    setFeedback(null);
    try {
      const response = importBundleFile
        ? await importSpecBundleFile(token, importBundleFile, importOverwriteExisting)
        : await importSpecBundle(token, JSON.parse(importBundleText) as SpecBundle, 'inline_json', importOverwriteExisting);
      setImportResult(response);
      setFeedback(`已导入 ${response.summary.packageKey} / ${response.summary.versionLabel}。`);
      await refreshOverview(token);
      const nextPackages = await fetchSpecPackages(token);
      const target = nextPackages.find((item) => item.packageKey === response.summary.packageKey) ?? null;
      if (target) {
        setSelectedPackageId(target.id);
      }
      setSidebarMode('local');
      setImportBundleFile(null);
      closeModal();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '导入 bundle 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportCloudWorkflow = async (workflow: SpecCloudWorkflowSummary) => {
    if (!token) {
      return;
    }
    setBusyAction(`import-cloud-${workflow.workflowId}`);
    setError(null);
    setFeedback(null);
    try {
      const response = await importSpecCloudWorkflow(token, {
        workflowId: workflow.workflowId,
        sourceWorkspaceId: workflow.sourceWorkspaceId,
        overwriteExisting: false
      });
      setImportResult(response.importResult);
      setFeedback(`已从云端导入 ${response.package.name} / ${response.version.versionLabel}。`);
      await refreshOverview(token);
      setSelectedPackageId(response.package.id);
      setSelectedVersionId(response.version.id);
      setSidebarMode('local');
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '导入云端 workflow 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTransitionDeployment = async (action: 'start' | 'stop') => {
    if (!token || selectedDeploymentId == null) {
      return;
    }
    setBusyAction(action);
    setFeedback(null);
    try {
      const nextDetail =
        action === 'start'
          ? await startSpecDeployment(token, selectedDeploymentId)
          : await stopSpecDeployment(token, selectedDeploymentId);
      setDeploymentDetail(nextDetail);
      setFeedback(action === 'start' ? 'Deployment 已启动。' : 'Deployment 已停止。');
      await refreshOverview(token);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : `执行 ${action} 失败`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveEvaluationSettings = async () => {
    if (!token) {
      return;
    }
    setBusyAction('save-evaluation-settings');
    setError(null);
    try {
      const response = await saveSpecRuntimeEvaluationSettings(token, evaluationSettings);
      setEvaluationSettings(response.settings);
      setFeedback('SPEC Runtime evaluation settings saved.');
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存 SPEC Runtime evaluation settings 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleBaselineDraftChange = (value: string) => {
    setBaselineDraftText(value);
    try {
      const parsed = JSON.parse(value) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Baseline must be a JSON object.');
      }
      setBaselineDraftError(null);
    } catch (nextError) {
      setBaselineDraftError(nextError instanceof Error ? nextError.message : 'Baseline JSON 解析失败');
    }
  };

  const handleSaveRuntimeBaseline = async () => {
    if (!token || !deploymentDetail || baselineDraftError) {
      return;
    }
    setBusyAction('save-runtime-baseline');
    setError(null);
    setFeedback(null);
    try {
      const parsed = JSON.parse(baselineDraftText) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Baseline must be a JSON object.');
      }
      const saved = await saveSpecRuntimeBaseline(token, deploymentDetail.deploymentId, {
        packageId: String(deploymentDetail.packageId),
        versionId: String(deploymentDetail.versionId),
        workflowId: typeof asRecord(deploymentDetail.runtimeState).workflowId === 'string'
          ? String(asRecord(deploymentDetail.runtimeState).workflowId)
          : null,
        baseline: parsed as Record<string, unknown>
      });
      setRuntimeBaseline(saved);
      setBaselineDraftText(formatJson(saved.baseline));
      setFeedback(`Baseline saved for deployment #${deploymentDetail.deploymentId}.`);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存 SPEC Runtime baseline 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateEvaluationReport = async (periodType: ReportPeriodType = 'daily', includeLlm = false) => {
    if (!token || selectedDeploymentId == null) {
      return;
    }
    setBusyAction(`generate-evaluation-report-${periodType}${includeLlm ? '-llm' : ''}`);
    setError(null);
    try {
      const report = await generateSpecRuntimeEvaluationReport(token, {
        deploymentId: selectedDeploymentId,
        periodType,
        includeLlm
      });
      setEvaluationReports((current) => [report, ...current.filter((item) => item.reportId !== report.reportId)]);
      setLatestEvaluationReportByDeploymentId((current) => ({ ...current, [selectedDeploymentId]: report }));
      setSelectedReportPeriod(periodType);
      setRuntimeRecommendation({
        deploymentId: selectedDeploymentId,
        recommendation: report.recommendation,
        summary: String(report.report.summary ?? ''),
        report
      });
      setFeedback(`Generated ${periodType} evaluation report ${report.reportId}.`);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '生成 SPEC Runtime evaluation report 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleEvaluateRuntimeDeployment = async () => {
    if (!token || selectedDeploymentId == null) {
      return;
    }
    setBusyAction('evaluate-runtime-deployment');
    setError(null);
    try {
      const report = await evaluateSpecRuntimeDeployment(token, selectedDeploymentId);
      setEvaluationReports((current) => [report, ...current.filter((item) => item.reportId !== report.reportId)]);
      setLatestEvaluationReportByDeploymentId((current) => ({ ...current, [selectedDeploymentId]: report }));
      setSelectedReportPeriod(report.periodType === 'weekly' || report.periodType === 'monthly' ? report.periodType : 'daily');
      setRuntimeRecommendation({
        deploymentId: selectedDeploymentId,
        recommendation: report.recommendation,
        summary: String(report.report.summary ?? ''),
        report
      });
      setFeedback(`Evaluated deployment #${selectedDeploymentId}: ${report.recommendation}.`);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '执行 SPEC Runtime evaluation 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateSelectedDeployment = async () => {
    if (!token || !deploymentDetail || selectedPackageId == null) {
      return;
    }
    const targetVersionId = selectedPackage?.latestVersionId ?? packageDetail?.versions[0]?.id ?? null;
    if (targetVersionId == null) {
      return;
    }
    setBusyAction('update-deployment');
    setError(null);
    setFeedback(null);
    try {
      const updated = await updateSpecDeployment(token, deploymentDetail.deploymentId, {
        versionId: targetVersionId,
        runtimeProfileKey: deploymentDetail.runtimeProfileKey,
        symbolOverride: deploymentDetail.symbolOverride ?? null,
        runtimeOverride: deploymentDetail.runtimeOverride ?? {}
      });
      setDeploymentDetail(updated);
      setSelectedDeploymentId(updated.deploymentId);
      const runtimeRules = await fetchSpecRiskEESummary(token, updated.deploymentId);
      setRiskEESummary(runtimeRules);
      setRiskEEValidation(runtimeRules.validation);
      setFeedback(`已更新 ${formatDeploymentLabel(updated)} 到 ${updated.versionLabel}。`);
      await refreshOverview(token);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '更新 deployment 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const openRiskEEEditor = (kind: RiskEEEditorKind) => {
    if (!riskEESummary) {
      return;
    }
    const draft =
      kind === 'risk'
        ? asRecord(riskEESummary.effective.riskManagementSpec)
        : asRecord(riskEESummary.effective.exitEngineSpec);
    setRiskEEEditorKind(kind);
    setRiskEEEditorFormat('json');
    setRiskEEEditorDraft(JSON.parse(JSON.stringify(draft)) as Record<string, unknown>);
    setRiskEEEditorText(formatJson(draft));
    setRiskEEEditorError(null);
    setRiskEEValidation(riskEESummary.validation);
    setActiveModal('risk-ee');
    if (deploymentDetail) {
      setSearchParams({ deploymentId: String(deploymentDetail.deploymentId), panel: 'risk-ee' });
    }
  };

  const handleRiskEEEditorFormatChange = (format: SourceFormat) => {
    if (format === riskEEEditorFormat) {
      return;
    }
    try {
      const parsed = parseSourceObject(riskEEEditorText, riskEEEditorFormat);
      setRiskEEEditorDraft(parsed);
      setRiskEEEditorText(format === 'yaml' ? formatYaml(parsed) : formatJson(parsed));
      setRiskEEEditorFormat(format);
      setRiskEEEditorError(null);
    } catch (nextError) {
      setRiskEEEditorError(nextError instanceof Error ? nextError.message : '切换格式失败');
    }
  };

  const handleRiskEEEditorTextChange = (value: string) => {
    setRiskEEEditorText(value);
    try {
      setRiskEEEditorDraft(parseSourceObject(value, riskEEEditorFormat));
      setRiskEEEditorError(null);
    } catch (nextError) {
      setRiskEEEditorError(nextError instanceof Error ? nextError.message : '解析失败');
    }
  };

  const buildRiskEEOverlayPayload = (): SpecRiskEESpecPayload & { note?: string | null } => ({
    riskManagementSpec:
      riskEEEditorKind === 'risk'
        ? riskEEEditorDraft
        : riskEESummary?.effective.riskManagementSpec ?? null,
    exitEngineSpec:
      riskEEEditorKind === 'ee'
        ? riskEEEditorDraft
        : riskEESummary?.effective.exitEngineSpec ?? null,
    orderSpec: riskEESummary?.effective.orderSpec ?? null,
    simulationSpec: riskEESummary?.effective.simulationSpec ?? null,
    note: `Updated ${riskEEEditorKind.toUpperCase()} from /spec-runtime`
  });

  const handleValidateRiskEEEditor = async () => {
    if (!token || !deploymentDetail || riskEEEditorError) {
      return;
    }
    setBusyAction('validate-risk-ee');
    setError(null);
    try {
      const validation = await validateSpecRiskEEOverlay(token, deploymentDetail.deploymentId, buildRiskEEOverlayPayload());
      setRiskEEValidation(validation);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : 'Risk / EE 校验失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyRiskEEEditor = async () => {
    if (!token || !deploymentDetail || riskEEEditorError) {
      return;
    }
    if (riskEEApplyMode !== 'update_deployment') {
      setError('Phase 4 当前只允许通过 Update selected deployment 生效，避免直接修改正在运行的 package bundle。');
      return;
    }
    setBusyAction('apply-risk-ee');
    setError(null);
    setFeedback(null);
    try {
      const response = await applySpecRiskEEOverlay(token, deploymentDetail.deploymentId, buildRiskEEOverlayPayload());
      setDeploymentDetail(response.deployment);
      setRiskEESummary(response.summary);
      setRiskEEValidation(response.summary.validation);
      setFeedback(`Risk / EE overlay 已写入 deployment v${response.deployment.deploymentVersion}。`);
      await refreshOverview(token);
      setActiveModal(null);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存 Risk / EE overlay 失败');
    } finally {
      setBusyAction(null);
    }
  };

  if (!token) {
    return <LoadingIndicator message="正在检查登录状态..." />;
  }

  if (loading && packages.length === 0 && deployments.length === 0) {
    return <LoadingIndicator message="正在加载 SPEC Runtime..." />;
  }

  if (error && packages.length === 0 && deployments.length === 0) {
    return <RouteError status={500} message={error} />;
  }

  return (
    <div className={pageStyles.page}>
      <PageHeader
        title="SPEC Runtime"
        description="本地 SPEC package、deployment，以及云端 workflow 导入的统一工作台。"
        actions={[
          { label: 'Import', variant: 'outline', onClick: () => setActiveModal('import') },
          { label: 'Refresh', variant: 'outline', onClick: () => void refreshAll(), disabled: loading }
        ]}
      />

      <div className={styles.page}>
        <section className={styles.panel}>
          <div className={styles.statsRow}>
            <div className={styles.statItem}>
              <div className={styles.statLabel}>Packages</div>
              <div className={styles.statValue}>{runtimeSummary?.packageCount ?? packages.length}</div>
            </div>
            <div className={styles.statItem}>
              <div className={styles.statLabel}>Versions</div>
              <div className={styles.statValue}>{versionCount}</div>
            </div>
            <div className={styles.statItem}>
              <div className={styles.statLabel}>Deployments</div>
              <div className={styles.statValue}>{runtimeSummary?.deploymentCount ?? deployments.length}</div>
            </div>
            <div className={styles.statItem}>
              <div className={styles.statLabel}>Active</div>
              <div className={styles.statValue}>{activeDeploymentCount}</div>
            </div>
          </div>
        </section>

        <div className={styles.pageTabs}>
          <button
            type="button"
            className={`${styles.tabButton} ${mainTab === 'runtime' ? styles.tabButtonActive : ''}`}
            onClick={() => setMainTab('runtime')}
          >
            Runtime
          </button>
          <button
            type="button"
            className={`${styles.tabButton} ${mainTab === 'reports' ? styles.tabButtonActive : ''}`}
            onClick={() => setMainTab('reports')}
          >
            Reports
          </button>
          <button
            type="button"
            className={`${styles.tabButton} ${mainTab === 'settings' ? styles.tabButtonActive : ''}`}
            onClick={() => setMainTab('settings')}
          >
            Settings
          </button>
        </div>

        {mainTab === 'settings' ? (
          <section className={`${styles.panel} ${styles.panelTight}`}>
            <div className={styles.sectionHeader}>
              <div>
                <h2 className={styles.sectionTitle}>SPEC Runtime Evaluation Settings</h2>
                <p className={styles.sectionHint}>本地 SPEC Runtime 绩效评估、日报生成和 baseline 判定参数。</p>
              </div>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={() => void handleSaveEvaluationSettings()}
                disabled={busyAction === 'save-evaluation-settings'}
              >
                Save Settings
              </button>
            </div>
            <div className={styles.settingsGrid}>
              <label className={styles.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={evaluationSettings.enabled}
                  onChange={(event) => setEvaluationSettings((current) => ({ ...current, enabled: event.target.checked }))}
                />
                Evaluation enabled
              </label>
              <label className={styles.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={evaluationSettings.llmEnabled}
                  onChange={(event) => setEvaluationSettings((current) => ({ ...current, llmEnabled: event.target.checked }))}
                />
                LLM enabled
              </label>
              <label className={styles.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={evaluationSettings.baseline.requireBacktestBaseline}
                  onChange={(event) =>
                    setEvaluationSettings((current) => ({
                      ...current,
                      baseline: { ...current.baseline, requireBacktestBaseline: event.target.checked }
                    }))
                  }
                />
                Require backtest baseline
              </label>
              <label className={styles.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={evaluationSettings.baseline.allowManualBaseline}
                  onChange={(event) =>
                    setEvaluationSettings((current) => ({
                      ...current,
                      baseline: { ...current.baseline, allowManualBaseline: event.target.checked }
                    }))
                  }
                />
                Allow manual baseline
              </label>
              <label className={styles.fieldStack}>
                <span className={styles.metaLabel}>Daily report time (America/New_York)</span>
                <input
                  className={styles.input}
                  value={evaluationSettings.dailyReportTime}
                  onChange={(event) => setEvaluationSettings((current) => ({ ...current, dailyReportTime: event.target.value }))}
                />
              </label>
              <label className={styles.fieldStack}>
                <span className={styles.metaLabel}>Weekly report day</span>
                <input
                  className={styles.input}
                  value={evaluationSettings.weeklyReportDay}
                  onChange={(event) => setEvaluationSettings((current) => ({ ...current, weeklyReportDay: event.target.value }))}
                />
              </label>
              <label className={styles.fieldStack}>
                <span className={styles.metaLabel}>Monthly report day</span>
                <input
                  className={styles.input}
                  value={evaluationSettings.monthlyReportDay}
                  onChange={(event) => setEvaluationSettings((current) => ({ ...current, monthlyReportDay: event.target.value }))}
                />
              </label>
              <label className={styles.fieldStack}>
                <span className={styles.metaLabel}>Min paper trades</span>
                <input
                  className={styles.input}
                  type="number"
                  value={evaluationSettings.minPaperTradesForJudgement}
                  onChange={(event) => setEvaluationSettings((current) => ({ ...current, minPaperTradesForJudgement: Number(event.target.value || 0) }))}
                />
              </label>
              <label className={styles.fieldStack}>
                <span className={styles.metaLabel}>Trade count deviation</span>
                <input
                  className={styles.input}
                  type="number"
                  step="0.01"
                  value={evaluationSettings.driftThresholds.tradeCountDeviationWarning}
                  onChange={(event) =>
                    setEvaluationSettings((current) => ({
                      ...current,
                      driftThresholds: { ...current.driftThresholds, tradeCountDeviationWarning: Number(event.target.value || 0) }
                    }))
                  }
                />
              </label>
              <label className={styles.fieldStack}>
                <span className={styles.metaLabel}>Win rate deviation</span>
                <input
                  className={styles.input}
                  type="number"
                  step="0.01"
                  value={evaluationSettings.driftThresholds.winRateDeviationWarning}
                  onChange={(event) =>
                    setEvaluationSettings((current) => ({
                      ...current,
                      driftThresholds: { ...current.driftThresholds, winRateDeviationWarning: Number(event.target.value || 0) }
                    }))
                  }
                />
              </label>
              <label className={styles.fieldStack}>
                <span className={styles.metaLabel}>Profit factor deviation</span>
                <input
                  className={styles.input}
                  type="number"
                  step="0.01"
                  value={evaluationSettings.driftThresholds.profitFactorDeviationWarning}
                  onChange={(event) =>
                    setEvaluationSettings((current) => ({
                      ...current,
                      driftThresholds: { ...current.driftThresholds, profitFactorDeviationWarning: Number(event.target.value || 0) }
                    }))
                  }
                />
              </label>
              <label className={styles.fieldStack}>
                <span className={styles.metaLabel}>Slippage deviation</span>
                <input
                  className={styles.input}
                  type="number"
                  step="0.01"
                  value={evaluationSettings.driftThresholds.slippageDeviationWarning}
                  onChange={(event) =>
                    setEvaluationSettings((current) => ({
                      ...current,
                      driftThresholds: { ...current.driftThresholds, slippageDeviationWarning: Number(event.target.value || 0) }
                    }))
                  }
                />
              </label>
              <label className={styles.fieldStack}>
                <span className={styles.metaLabel}>Max drawdown multiplier</span>
                <input
                  className={styles.input}
                  type="number"
                  step="0.01"
                  value={evaluationSettings.driftThresholds.maxDrawdownWarningMultiplier}
                  onChange={(event) =>
                    setEvaluationSettings((current) => ({
                      ...current,
                      driftThresholds: { ...current.driftThresholds, maxDrawdownWarningMultiplier: Number(event.target.value || 0) }
                    }))
                  }
                />
              </label>
            </div>
          </section>
        ) : mainTab === 'reports' ? (
          <section className={`${styles.panel} ${styles.panelTight}`}>
            <div className={styles.sectionHeader}>
              <div>
                <h2 className={styles.sectionTitle}>SPEC Runtime Reports</h2>
                <p className={styles.sectionHint}>查看 daily / weekly / monthly paper performance report、drift analysis 和 LLM evaluation 状态。</p>
              </div>
              <div className={styles.toolbar}>
                {(['daily', 'weekly', 'monthly'] as const).map((period) => (
                  <button
                    key={period}
                    type="button"
                    className={selectedReportPeriod === period ? styles.primaryButton : styles.secondaryButton}
                    onClick={() => setSelectedReportPeriod(period)}
                  >
                    {period}
                  </button>
                ))}
              </div>
            </div>
            {deploymentDetail ? (
              <div className={styles.stack}>
                <div className={styles.reportActionGrid}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => void handleGenerateEvaluationReport(selectedReportPeriod, false)}
                    disabled={busyAction?.startsWith('generate-evaluation-report') ?? false}
                  >
                    Generate {selectedReportPeriod}
                  </button>
                  <button
                    type="button"
                    className={styles.primaryButton}
                    onClick={() => void handleGenerateEvaluationReport(selectedReportPeriod, true)}
                    disabled={busyAction?.startsWith('generate-evaluation-report') ?? false}
                  >
                    Generate with LLM
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => void handleEvaluateRuntimeDeployment()}
                    disabled={busyAction === 'evaluate-runtime-deployment'}
                  >
                    Evaluate Deployment
                  </button>
                </div>
                <div className={styles.detailGrid}>
                  <section className={styles.subPanel}>
                    <h3 className={styles.sectionTitle}>Recommendation</h3>
                    <div className={styles.metaList}>
                      <div className={styles.metaRow}>
                        <span className={styles.metaKey}>Recommendation</span>
                        <span>{runtimeRecommendation?.recommendation ?? 'not evaluated'}</span>
                      </div>
                      <div className={styles.metaRow}>
                        <span className={styles.metaKey}>Summary</span>
                        <span>{runtimeRecommendation?.summary || 'No recommendation summary.'}</span>
                      </div>
                    </div>
                  </section>
                  <section className={styles.subPanel}>
                    <h3 className={styles.sectionTitle}>Drift Analysis</h3>
                    <div className={styles.metaList}>
                      <div className={styles.metaRow}>
                        <span className={styles.metaKey}>Type</span>
                        <span>{runtimeDrift?.driftType ?? 'not evaluated'}</span>
                      </div>
                      <div className={styles.metaRow}>
                        <span className={styles.metaKey}>Summary</span>
                        <span>{runtimeDrift?.summary ?? 'No drift analysis.'}</span>
                      </div>
                    </div>
                    <pre className={styles.pre}>{formatJson(runtimeDrift?.details ?? {})}</pre>
                  </section>
                </div>
                {filteredEvaluationReports.length ? (
                  <div className={styles.eventList}>
                    {filteredEvaluationReports.map((report) => {
                      const llmStatus = String(report.report.llmStatus ?? 'not_requested');
                      const suggestions = Array.isArray(report.report.manualActionSuggestions)
                        ? report.report.manualActionSuggestions
                        : [];
                      return (
                        <div key={report.reportId} className={styles.eventItem}>
                          <div className={styles.eventTitle}>
                            <strong>{report.recommendation}</strong>
                            <span>{report.periodType} · {report.driftType ?? 'no drift'} · {llmStatus}</span>
                          </div>
                          <div className={styles.eventMeta}>{String(report.report.summary ?? report.reportId)}</div>
                          {suggestions.length ? (
                            <div className={styles.runtimeRuleList}>
                              {suggestions.map((item, index) => (
                                <span key={`${report.reportId}-suggestion-${index}`}>{String(item)}</span>
                              ))}
                            </div>
                          ) : null}
                          {report.report.llmEvaluation ? <pre className={styles.pre}>{formatJson(report.report.llmEvaluation)}</pre> : null}
                          {report.llmLogId ? <div className={styles.eventMeta}>LLM log: {report.llmLogId}</div> : null}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className={styles.empty}>No {selectedReportPeriod} reports for the selected deployment.</div>
                )}
              </div>
            ) : (
              <div className={styles.empty}>Select a deployment in Runtime before viewing reports.</div>
            )}
          </section>
        ) : (
        <div className={styles.layout}>
          <aside className={styles.sidebar}>
            <section className={`${styles.panel} ${styles.panelTight}`}>
              <div className={styles.segmentedBar}>
                <button
                  type="button"
                  className={`${styles.segmentedButton} ${sidebarMode === 'local' ? styles.segmentedButtonActive : ''}`}
                  onClick={() => setSidebarMode('local')}
                >
                  Local SPECs
                </button>
                <button
                  type="button"
                  className={`${styles.segmentedButton} ${sidebarMode === 'cloud' ? styles.segmentedButtonActive : ''}`}
                  onClick={() => setSidebarMode('cloud')}
                >
                  Cloud SPECs
                </button>
              </div>

              {sidebarMode === 'local' ? (
                <>
                  <div className={styles.sectionHeader}>
                    <div>
                      <h2 className={styles.sectionTitle}>SPEC Packages</h2>
                      <p className={styles.sectionHint}>显示名称、描述和当前版本，先选中再看右侧详情。</p>
                    </div>
                    <button type="button" className={styles.iconActionButton} onClick={() => setActiveModal('create')} aria-label="New SPEC">
                      +
                    </button>
                  </div>
                  <div className={styles.list}>
                    {packages.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`${styles.listButton} ${item.id === selectedPackageId ? styles.listButtonActive : ''}`}
                        onClick={() => {
                          setSelectedPackageId(item.id);
                          setUpdateItems([]);
                          setFeedback(null);
                          setUpdateFeedback(null);
                        }}
                      >
                        <span className={styles.listTitle}>{item.name}</span>
                        <span className={styles.listDescription}>{item.description || '未提供描述'}</span>
                        <span className={styles.listMeta}>版本 {formatObjectVersion(item.latestVersionNo)}</span>
                      </button>
                    ))}
                    {packages.length === 0 ? <div className={styles.empty}>本地还没有导入任何 SPEC。</div> : null}
                  </div>
                </>
              ) : (
                <>
                  <div className={styles.sectionHeader}>
                    <div>
                      <h2 className={styles.sectionTitle}>Cloud SPECs</h2>
                      <p className={styles.sectionHint}>从云端 workflow 直接导入到本地 SPEC 库。</p>
                    </div>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => {
                        setCloudWorkflowsLoaded(false);
                        if (token) {
                          void refreshCloudWorkflows(token).catch((nextError) => {
                            setError(nextError instanceof Error ? nextError.message : '刷新云端 workflows 失败');
                          });
                        }
                      }}
                    >
                      Refresh
                    </button>
                  </div>
                  <div className={styles.tabBar}>
                    <button
                      type="button"
                      className={`${styles.tabButton} ${cloudTab === 'private' ? styles.tabButtonActive : ''}`}
                      onClick={() => setCloudTab('private')}
                    >
                      Privates
                    </button>
                    <button
                      type="button"
                      className={`${styles.tabButton} ${cloudTab === 'market' ? styles.tabButtonActive : ''}`}
                      onClick={() => setCloudTab('market')}
                    >
                      Market
                    </button>
                  </div>
                  {cloudTab === 'private' ? (
                    <div className={styles.list}>
                      {cloudWorkflows.map((item) => (
                        <div key={item.workflowId} className={styles.cloudCard}>
                          <div className={styles.cloudCardBody}>
                            <div className={styles.cloudTitleRow}>
                              <span className={styles.listTitle}>{item.name}</span>
                              <span className={styles.statusPill}>{item.status ?? 'draft'}</span>
                            </div>
                            <div className={styles.listDescription}>{item.description || '未提供 workflow 描述'}</div>
                            <div className={styles.listMeta}>
                              {item.boundStrategyName ?? item.boundStrategyId ?? '未绑定策略'} · {formatDateTime(item.updatedAt)}
                            </div>
                          </div>
                          <button
                            type="button"
                            className={styles.primaryButton}
                            onClick={() => void handleImportCloudWorkflow(item)}
                            disabled={busyAction === `import-cloud-${item.workflowId}`}
                          >
                            Import
                          </button>
                        </div>
                      ))}
                      {cloudWorkflows.length === 0 ? <div className={styles.empty}>当前没有可导入的云端 workflows。</div> : null}
                    </div>
                  ) : (
                    <div className={styles.empty}>Market Presets 暂未接入，先保留此标签页。</div>
                  )}
                </>
              )}
            </section>

          </aside>

          <main className={styles.main}>
            <section className={styles.panel}>
              <div className={styles.sectionHeader}>
                <div>
                  <h2 className={styles.sectionTitle}>SPEC Detail</h2>
                  <p className={styles.sectionHint}>右侧只展示当前选中的 SPEC 信息；编辑和创建 deployment 统一走弹窗。</p>
                </div>
                {selectedPackage ? (
                  <div className={styles.toolbar}>
                    {packageDetail?.versions.length ? (
                      <button type="button" className={styles.primaryButton} onClick={() => setActiveModal('deployment')}>
                        Create Deployment
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={`${styles.secondaryButton} ${styles.dangerButton}`}
                      onClick={() => void handleDeleteSelectedPackage()}
                      disabled={busyAction === 'delete-spec'}
                    >
                      Delete
                    </button>
                    <button type="button" className={styles.secondaryButton} onClick={() => setActiveModal('edit')} disabled={!selectedVersion}>
                      Edit
                    </button>
                  </div>
                ) : null}
              </div>

              {selectedPackage && packageDetail ? (
                <div className={styles.stack}>
                  <div className={styles.detailHero}>
                    <div>
                      <h3 className={styles.detailTitle}>{selectedPackage.name}</h3>
                      <p className={styles.detailDescription}>{selectedPackage.description || '未提供 SPEC 描述。'}</p>
                    </div>
                    <div className={styles.heroMeta}>
                      <span className={styles.statusPill}>{selectedPackage.lifecycleStatus}</span>
                      <span className={styles.inlineMeta}>当前版本 {formatObjectVersion(selectedPackage.latestVersionNo)}</span>
                    </div>
                  </div>

                  <div className={styles.metaList}>
                    <div className={styles.metaRow}><span className={styles.metaKey}>Package Key</span><span>{selectedPackage.packageKey}</span></div>
                    <div className={styles.metaRow}><span className={styles.metaKey}>Schema</span><span>{selectedPackage.schemaVersion}</span></div>
                    <div className={styles.metaRow}><span className={styles.metaKey}>Source</span><span>{selectedPackage.sourceType}</span></div>
                    <div className={styles.metaRow}><span className={styles.metaKey}>Updated</span><span>{formatDateTime(selectedPackage.updatedAt)}</span></div>
                    <div className={styles.metaRow}>
                      <span className={styles.metaKey}>Versions</span>
                      <span>{packageDetail.versions.map((item) => formatSpecVersionLabel(item)).join(', ') || '未发布版本'}</span>
                    </div>
                  </div>

                  <div className={styles.toolbar}>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => void handleCheckUpdates()}
                      disabled={busyAction === 'check-updates'}
                    >
                      Check Updates
                    </button>
                    {updateItems.some((item) => item.hasUpdate) ? (
                      <button
                        type="button"
                        className={styles.primaryButton}
                        onClick={() => void handleInstallUpdate(pendingUpdateItem?.remoteVersionLabel)}
                        disabled={busyAction === 'install-update'}
                      >
                        Update
                      </button>
                    ) : null}
                  </div>
                  {updateItems.length ? (
                    <section className={styles.subPanel}>
                      <h3 className={styles.sectionTitle}>Update Diagnostics</h3>
                      <div className={styles.metaList}>
                        {updateItems.map((item) => (
                          <div key={`${item.packageId}-${item.remoteVersionLabel ?? 'none'}`} className={styles.metaRow}>
                            <span className={styles.metaKey}>{item.remoteVersionLabel ?? 'no remote version'}</span>
                            <span>
                              {item.error
                                ? item.error
                                : `${item.hasUpdate ? '可更新' : '已最新'} · ${item.remotePublishedAt ?? '未提供发布时间'} · ${item.releaseNotes ?? '无 release notes'}`}
                            </span>
                          </div>
                        ))}
                      </div>
                    </section>
                  ) : null}
                  <details className={styles.diagnosticsDetails}>
                    <summary>Diagnostics</summary>
                    <div className={styles.detailGrid}>
                      <div className={styles.detailColumn}>
                        <section className={styles.subPanel}>
                          <h3 className={styles.sectionTitle}>Version Registry</h3>
                          <pre className={styles.pre}>{formatJson(selectedVersion ?? packageDetail.versions[0] ?? {})}</pre>
                        </section>
                      </div>
                      <div className={styles.detailColumn}>
                        <section className={styles.subPanel}>
                          <h3 className={styles.sectionTitle}>Import Diagnostics</h3>
                          <pre className={styles.pre}>
                            {selectedVersion
                              ? formatJson(selectedVersion.importDiagnostics)
                              : importResult
                                ? formatJson(importResult)
                                : '{}'}
                          </pre>
                        </section>
                      </div>
                    </div>
                  </details>
                </div>
              ) : (
                <div className={styles.empty}>先从左侧选择一个本地 SPEC，再查看详情。</div>
              )}
            </section>

            <section className={styles.panel}>
              <div className={styles.sectionHeader}>
                <div>
                  <h2 className={styles.sectionTitle}>Deployment Detail</h2>
                  <p className={styles.sectionHint}>只显示当前 SPEC 对应的 deployment；切换标签页即可查看不同实例。</p>
                </div>
                <div className={styles.toolbar}>
                  {deploymentDetail ? (
                    <button
                      type="button"
                      className={styles.primaryButton}
                      onClick={() => void handleUpdateSelectedDeployment()}
                      disabled={busyAction === 'update-deployment'}
                    >
                      Update Deployment
                    </button>
                  ) : null}
                  {deploymentDetail ? (
                    <button
                      type="button"
                      className={`${styles.secondaryButton} ${styles.dangerButton}`}
                      onClick={() => void handleDeleteSelectedDeployment()}
                      disabled={busyAction === 'delete-deployment'}
                    >
                      Delete
                    </button>
                  ) : null}
                  {deploymentDetail ? (
                    deploymentDetail.status === 'running' ? (
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        onClick={() => void handleTransitionDeployment('stop')}
                        disabled={busyAction === 'stop'}
                      >
                        Stop
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        onClick={() => void handleTransitionDeployment('start')}
                        disabled={busyAction === 'start'}
                      >
                        Start
                      </button>
                    )
                  ) : null}
                </div>
              </div>

              {packageDeployments.length > 0 ? (
                <div className={styles.stack}>
                  <div className={styles.tabBar}>
                    {packageDeployments.map((item) => (
                      (() => {
                        const latestReport = latestEvaluationReportByDeploymentId[item.deploymentId];
                        return (
                          <button
                            key={item.deploymentId}
                            type="button"
                            className={`${styles.tabButton} ${item.deploymentId === selectedDeploymentId ? styles.tabButtonActive : ''}`}
                            onClick={() => setSelectedDeploymentId(item.deploymentId)}
                          >
                            #{item.deploymentId} - {formatSpecVersionLabel(item)}
                            {latestReport ? ` · ${latestReport.recommendation} · ${latestReport.driftType ?? 'no drift'}` : ' · not evaluated'}
                          </button>
                        );
                      })()
                    ))}
                  </div>
                  {deploymentDetail ? (
                    <div className={styles.stack}>
                      <section className={styles.runtimeRulesGrid} id="risk-ee">
                        <article className={styles.runtimeRuleCard}>
                          <div className={styles.runtimeRuleHeader}>
                            <div>
                              <h3 className={styles.sectionTitle}>Risk</h3>
                              <p className={styles.sectionHint}>{riskEESummary?.source === 'deployment_overlay' ? 'deployment overlay' : 'base spec'}</p>
                            </div>
                            <button type="button" className={styles.secondaryButton} onClick={() => openRiskEEEditor('risk')} disabled={!riskEESummary}>
                              Edit Risk
                            </button>
                          </div>
                          <div className={styles.runtimeRuleList}>
                            {summarizeRiskSpec(riskEESummary?.effective.riskManagementSpec).map((line) => (
                              <span key={line}>{line}</span>
                            ))}
                          </div>
                        </article>
                        <article className={styles.runtimeRuleCard}>
                          <div className={styles.runtimeRuleHeader}>
                            <div>
                              <h3 className={styles.sectionTitle}>Exit Engine</h3>
                              <p className={styles.sectionHint}>
                                {riskEESummary?.validation.ok ? 'validated' : `${riskEESummary?.validation.issues.length ?? 0} issues`}
                              </p>
                            </div>
                            <button type="button" className={styles.secondaryButton} onClick={() => openRiskEEEditor('ee')} disabled={!riskEESummary}>
                              Edit EE
                            </button>
                          </div>
                          <div className={styles.runtimeRuleList}>
                            {summarizeEeSpec(riskEESummary?.effective.exitEngineSpec).map((line) => (
                              <span key={line}>{line}</span>
                            ))}
                          </div>
                        </article>
                      </section>
                      {riskEESummary?.validation.issues.length ? (
                        <section className={styles.subPanel}>
                          <h3 className={styles.sectionTitle}>Risk / EE Validation</h3>
                          <div className={styles.eventList}>
                            {riskEESummary.validation.issues.map((issue, index) => (
                              <div key={`${issue.path}-${index}`} className={styles.eventItem}>
                                <div className={styles.eventTitle}>
                                  <strong>{issue.severity}</strong>
                                  <span>{issue.path}</span>
                                </div>
                                <div className={styles.eventMeta}>{issue.message}</div>
                              </div>
                            ))}
                          </div>
                        </section>
                      ) : null}
                      <section className={styles.subPanel}>
                        <div className={styles.sectionHeader}>
                          <div>
                            <h3 className={styles.sectionTitle}>Runtime Evaluation</h3>
                            <p className={styles.sectionHint}>Baseline and deterministic daily report for this SPEC deployment.</p>
                          </div>
                          <div className={styles.toolbar}>
                            <button type="button" className={styles.secondaryButton} onClick={() => setMainTab('settings')}>
                              Settings
                            </button>
                            <button type="button" className={styles.secondaryButton} onClick={() => setMainTab('reports')}>
                              Reports
                            </button>
                            <button
                              type="button"
                              className={styles.primaryButton}
                              onClick={() => void handleGenerateEvaluationReport('daily', false)}
                              disabled={busyAction?.startsWith('generate-evaluation-report') ?? false}
                            >
                              Generate Daily Report
                            </button>
                          </div>
                        </div>
                        <div className={styles.baselineGrid}>
                          <div className={styles.metaList}>
                            <div className={styles.metaRow}>
                              <span className={styles.metaKey}>Baseline</span>
                              <span>{runtimeBaseline ? runtimeBaseline.baselineId : 'not configured'}</span>
                            </div>
                            <div className={styles.metaRow}>
                              <span className={styles.metaKey}>Imported</span>
                              <span>{formatDateTime(runtimeBaseline?.importedAt)}</span>
                            </div>
                            <div className={styles.metaRow}>
                              <span className={styles.metaKey}>Backtest Run</span>
                              <span>{runtimeBaseline?.backtestRunId ?? 'manual'}</span>
                            </div>
                          </div>
                          <div className={styles.stack}>
                            <textarea
                              className={styles.textarea}
                              value={baselineDraftText}
                              onChange={(event) => handleBaselineDraftChange(event.target.value)}
                              placeholder="baseline JSON"
                            />
                            {baselineDraftError ? <div className={styles.feedbackError}>{baselineDraftError}</div> : null}
                            <div className={styles.buttonRow}>
                              <button
                                type="button"
                                className={styles.secondaryButton}
                                onClick={() => void handleSaveRuntimeBaseline()}
                                disabled={Boolean(baselineDraftError) || busyAction === 'save-runtime-baseline'}
                              >
                                Save Baseline
                              </button>
                            </div>
                          </div>
                        </div>
                        {evaluationReports.length ? (
                          <div className={styles.eventList}>
                            {evaluationReports.slice(0, 3).map((report) => (
                              <div key={report.reportId} className={styles.eventItem}>
                                <div className={styles.eventTitle}>
                                  <strong>{report.recommendation}</strong>
                                  <span>{report.periodType} · {report.driftType ?? 'no drift'}</span>
                                </div>
                                <div className={styles.eventMeta}>{String(report.report.summary ?? report.reportId)}</div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className={styles.empty}>No evaluation reports for this deployment yet.</div>
                        )}
                      </section>
                      <div className={styles.detailGrid}>
                        <div className={styles.detailColumn}>
                        <div className={styles.metaList}>
                          <div className={styles.metaRow}><span className={styles.metaKey}>Deployment</span><span>{formatDeploymentLabel(deploymentDetail)}</span></div>
                          <div className={styles.metaRow}><span className={styles.metaKey}>Package Key</span><span>{deploymentDetail.packageKey}</span></div>
                          <div className={styles.metaRow}><span className={styles.metaKey}>Deployment Version</span><span>{formatObjectVersion(deploymentDetail.deploymentVersion)}</span></div>
                          <div className={styles.metaRow}><span className={styles.metaKey}>Package Version</span><span>{formatSpecVersionLabel(deploymentDetail)}</span></div>
                          <div className={styles.metaRow}><span className={styles.metaKey}>Runtime</span><span>{formatRuntimeProfileLabel(deploymentDetail.runtimeProfileKey)}</span></div>
                          <div className={styles.metaRow}><span className={styles.metaKey}>Status</span><span><span className={styles.statusPill}>{deploymentDetail.status}</span></span></div>
                          <div className={styles.metaRow}><span className={styles.metaKey}>Created</span><span>{formatDateTime(deploymentDetail.createdAt)}</span></div>
                          <div className={styles.metaRow}><span className={styles.metaKey}>Started</span><span>{formatDateTime(deploymentDetail.startedAt)}</span></div>
                          <div className={styles.metaRow}><span className={styles.metaKey}>Stopped</span><span>{formatDateTime(deploymentDetail.stoppedAt)}</span></div>
                        </div>
                        </div>
                        <div className={styles.detailColumn}>
                          <details className={styles.diagnosticsDetails}>
                            <summary>Deployment Diagnostics</summary>
                            <section className={styles.subPanel}>
                              <h3 className={styles.sectionTitle}>Compatibility Snapshot</h3>
                              <pre className={styles.pre}>{formatJson(deploymentDetail.compatibilitySnapshot)}</pre>
                            </section>
                            <section className={styles.subPanel}>
                              <h3 className={styles.sectionTitle}>Deployment Validation</h3>
                              <pre className={styles.pre}>{formatJson(deploymentDetail.deploymentValidation)}</pre>
                            </section>
                          </details>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className={styles.empty}>选择一个 deployment 查看运行详情。</div>
                  )}
                </div>
              ) : selectedPackage ? (
                <div className={styles.empty}>当前 SPEC 还没有 deployment，请先在上方创建。</div>
              ) : (
                <div className={styles.empty}>先从左侧选择一个本地 SPEC，再查看 deployment。</div>
              )}
            </section>
          </main>
        </div>
        )}
      </div>

      <Modal
        open={activeModal === 'create'}
        onClose={closeModal}
        title="Create SPEC"
        subtitle="新建本地 SPEC package。"
        size="lg"
      >
        <div className={styles.stack}>
          <div className={styles.fieldRow}>
            <input className={styles.input} value={createForm.packageKey} onChange={(event) => setCreateForm((current) => ({ ...current, packageKey: event.target.value }))} placeholder="package key" />
            <input className={styles.input} value={createForm.versionLabel} onChange={(event) => setCreateForm((current) => ({ ...current, versionLabel: event.target.value }))} placeholder="version label" />
          </div>
          <div className={styles.fieldRow}>
            <input className={styles.input} value={createForm.name} onChange={(event) => setCreateForm((current) => ({ ...current, name: event.target.value }))} placeholder="name" />
            <input className={styles.input} value={createForm.tagsText} onChange={(event) => setCreateForm((current) => ({ ...current, tagsText: event.target.value }))} placeholder="tags" />
          </div>
          <div className={styles.fieldRow}>
            <input className={styles.input} value={createForm.description} onChange={(event) => setCreateForm((current) => ({ ...current, description: event.target.value }))} placeholder="description" />
            <input className={styles.input} value={createForm.releaseNotes} onChange={(event) => setCreateForm((current) => ({ ...current, releaseNotes: event.target.value }))} placeholder="release notes" />
          </div>
          <textarea className={styles.modalTextarea} value={createForm.specJson} onChange={(event) => setCreateForm((current) => ({ ...current, specJson: event.target.value }))} placeholder="normalizedSpec JSON" />
          <div className={styles.buttonRow}>
            <button type="button" className={styles.primaryButton} onClick={() => void handleCreateSpec()} disabled={busyAction === 'create-spec'}>
              Create SPEC
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={activeModal === 'edit'}
        onClose={closeModal}
        title="Edit SPEC"
        subtitle="编辑当前选中版本的 bundle。"
        size="lg"
      >
        <div className={styles.stack}>
          <div className={styles.toolbar}>
            <select
              className={styles.select}
              value={selectedVersionId ?? 0}
              onChange={(event) => setSelectedVersionId(Number(event.target.value) || null)}
            >
              <option value={0}>选择 version</option>
              {(packageDetail?.versions ?? []).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.versionLabel}
                </option>
              ))}
            </select>
            <span className={styles.inlineMeta}>
              {busyAction === 'load-bundle' ? '正在加载 bundle...' : selectedVersion ? `当前版本 ${selectedVersion.versionLabel}` : '未选择版本'}
            </span>
          </div>
          <textarea className={styles.modalTextarea} value={editBundleText} onChange={(event) => setEditBundleText(event.target.value)} placeholder="version bundle JSON" />
          <div className={styles.buttonRow}>
            <button type="button" className={styles.primaryButton} onClick={() => void handleSaveVersionBundle()} disabled={!selectedVersion || !editBundleText.trim() || busyAction === 'save-bundle'}>
              Save Version
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={activeModal === 'import'}
        onClose={closeModal}
        title="Import SPEC Bundle"
        subtitle="导入外部 bundle JSON。"
        size="lg"
      >
        <div className={styles.stack}>
          <label className={styles.checkboxLabel}>
            <input type="checkbox" checked={importOverwriteExisting} onChange={(event) => setImportOverwriteExisting(event.target.checked)} />
            overwrite existing version
          </label>
          <input
            className={styles.input}
            type="file"
            accept="application/json,.json"
            onChange={(event) => setImportBundleFile(event.target.files?.[0] ?? null)}
          />
          <div className={styles.fieldHint}>
            {importBundleFile ? `将上传文件：${importBundleFile.name}` : '未选择文件时，使用下方 JSON 文本导入。'}
          </div>
          <textarea className={styles.modalTextarea} value={importBundleText} onChange={(event) => setImportBundleText(event.target.value)} placeholder="bundle JSON" />
          {importResult ? (
            <section className={styles.subPanel}>
              <h3 className={styles.sectionTitle}>Last Import Diagnostics</h3>
              <pre className={styles.pre}>{formatImportIssues(importResult)}</pre>
            </section>
          ) : null}
          <div className={styles.buttonRow}>
            <button type="button" className={styles.primaryButton} onClick={() => void handleImportBundle()} disabled={busyAction === 'import-bundle'}>
              {importBundleFile ? 'Upload Bundle File' : 'Import Bundle'}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={activeModal === 'deployment'}
        onClose={closeModal}
        title="Create Deployment"
        subtitle={selectedPackage ? `将为 ${selectedPackage.name} 自动创建新的 #ID deployment。` : '从当前 SPEC 版本创建本地 deployment。'}
        size="md"
      >
        <div className={styles.stack}>
          <div className={styles.fieldRow}>
            <select
              className={styles.select}
              value={deploymentForm.versionId}
              onChange={(event) => setDeploymentForm((current) => ({ ...current, versionId: Number(event.target.value) }))}
            >
              <option value={0}>选择版本</option>
              {(packageDetail?.versions ?? []).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.versionLabel}
                </option>
              ))}
            </select>
            <div className={styles.fieldHint}>{formatRuntimeProfileLabel(deploymentForm.runtimeProfileKey)}</div>
          </div>
          <div className={styles.fieldRow}>
            <input
              className={styles.input}
              value={deploymentForm.symbolOverride}
              onChange={(event) => setDeploymentForm((current) => ({ ...current, symbolOverride: event.target.value }))}
              placeholder="symbol override"
            />
            <div className={styles.fieldHint}>Runtime 固定；创建后会显示为 {selectedPackage ? `${selectedPackage.name} - #ID` : 'package 名 - #ID'}。</div>
          </div>
          {deploymentForm.symbolOverride.trim() ? (
            <div className={styles.fieldHint}>Symbol override 会改变订阅与执行目标；创建 deployment 后请在 Runtime Rules 检查 Risk / EE 参数是否需要 keep / scale / manual edit。</div>
          ) : null}
          <textarea
            className={styles.textarea}
            value={deploymentForm.runtimeOverride}
            onChange={(event) => setDeploymentForm((current) => ({ ...current, runtimeOverride: event.target.value }))}
            placeholder="runtime override JSON"
          />
          <div className={styles.buttonRow}>
            <button type="button" className={styles.primaryButton} onClick={() => void handleCreateDeployment()} disabled={busyAction === 'create-deployment'}>
              Create Deployment
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={activeModal === 'risk-ee'}
        onClose={closeModal}
        title={riskEEEditorKind === 'risk' ? 'Edit Risk' : 'Edit Exit Engine'}
        subtitle="结构化表单与 Raw JSON/YAML 双向同步；保存只写入 deployment overlay。"
        size="lg"
      >
        <div className={styles.stack}>
          <div className={styles.toolbar}>
            <button
              type="button"
              className={riskEEEditorKind === 'risk' ? styles.primaryButton : styles.secondaryButton}
              onClick={() => openRiskEEEditor('risk')}
              disabled={!riskEESummary}
            >
              Risk
            </button>
            <button
              type="button"
              className={riskEEEditorKind === 'ee' ? styles.primaryButton : styles.secondaryButton}
              onClick={() => openRiskEEEditor('ee')}
              disabled={!riskEESummary}
            >
              EE
            </button>
            <span className={styles.inlineMeta}>
              Source: {riskEESummary?.source ?? 'base_spec'} · deployment {deploymentDetail ? `#${deploymentDetail.deploymentId}` : '-'}
            </span>
          </div>

          {riskEEEditorKind === 'risk' ? (
            <div className={styles.fieldRow}>
              <input
                className={styles.input}
                value={String(riskEEEditorDraft.riskSpecId ?? '')}
                onChange={(event) => setRiskEEEditorDraft((current) => ({ ...current, riskSpecId: event.target.value }))}
                placeholder="riskSpecId"
              />
              <select
                className={styles.select}
                value={String(riskEEEditorDraft.mode ?? 'strategy_first')}
                onChange={(event) => setRiskEEEditorDraft((current) => ({ ...current, mode: event.target.value }))}
              >
                <option value="strategy_first">strategy_first</option>
                <option value="legacy_first">legacy_first</option>
              </select>
              <input
                className={styles.input}
                type="number"
                value={String(findRiskRuleParams(riskEEEditorDraft, 'order', 'max_risk_per_trade').maxRiskPerTrade ?? '')}
                onChange={(event) =>
                  setRiskEEEditorDraft((current) => updateRiskRuleParams(current, 'order', 'max_risk_per_trade', { maxRiskPerTrade: Number(event.target.value || 0) }))
                }
                placeholder="max risk per trade"
              />
              <input
                className={styles.input}
                type="number"
                value={String(findRiskRuleParams(riskEEEditorDraft, 'account', 'daily_max_loss').maxDailyLoss ?? '')}
                onChange={(event) =>
                  setRiskEEEditorDraft((current) => updateRiskRuleParams(current, 'account', 'daily_max_loss', { maxDailyLoss: Number(event.target.value || 0) }))
                }
                placeholder="daily max loss"
              />
            </div>
          ) : (
            <div className={styles.fieldRow}>
              <input
                className={styles.input}
                value={String(riskEEEditorDraft.eeSpecId ?? '')}
                onChange={(event) => setRiskEEEditorDraft((current) => ({ ...current, eeSpecId: event.target.value }))}
                placeholder="eeSpecId"
              />
              <input
                className={styles.input}
                value={String(asRecord(asRecord(riskEEEditorDraft.strategyEESpec).runtime).timeframe ?? '')}
                onChange={(event) => {
                  const strategy = asRecord(riskEEEditorDraft.strategyEESpec);
                  setRiskEEEditorDraft((current) => ({
                    ...current,
                    strategyEESpec: {
                      ...strategy,
                      runtime: { ...asRecord(strategy.runtime), timeframe: event.target.value }
                    }
                  }));
                }}
                placeholder="timeframe"
              />
              <input
                className={styles.input}
                type="number"
                value={String(findEeRuleParams(riskEEEditorDraft, 'risk', 'hard_stop.fixed_points').value ?? findEeRuleParams(riskEEEditorDraft, 'risk', 'hard_stop.atr_multiple').value ?? '')}
                onChange={(event) => {
                  const ruleId = Object.keys(findEeRuleParams(riskEEEditorDraft, 'risk', 'hard_stop.fixed_points')).length ? 'hard_stop.fixed_points' : 'hard_stop.atr_multiple';
                  setRiskEEEditorDraft((current) => updateEeRuleParams(current, 'risk', ruleId, { value: Number(event.target.value || 0) }));
                }}
                placeholder="hard stop value"
              />
              <input
                className={styles.input}
                type="number"
                value={String(findEeRuleParams(riskEEEditorDraft, 'profit', 'take_profit.rr').rr ?? '')}
                onChange={(event) =>
                  setRiskEEEditorDraft((current) => updateEeRuleParams(current, 'profit', 'take_profit.rr', { rr: Number(event.target.value || 0) }))
                }
                placeholder="take profit RR"
              />
            </div>
          )}

          <div className={styles.toolbar}>
            <button type="button" className={riskEEEditorFormat === 'json' ? styles.primaryButton : styles.secondaryButton} onClick={() => handleRiskEEEditorFormatChange('json')}>
              JSON
            </button>
            <button type="button" className={riskEEEditorFormat === 'yaml' ? styles.primaryButton : styles.secondaryButton} onClick={() => handleRiskEEEditorFormatChange('yaml')}>
              YAML
            </button>
            <select className={styles.select} value={riskEEApplyMode} onChange={(event) => setRiskEEApplyMode(event.target.value as typeof riskEEApplyMode)}>
              <option value="update_deployment">Update selected deployment</option>
              <option value="create_deployment">Create new deployment</option>
              <option value="save_package_only">Save package version only</option>
            </select>
          </div>
          <textarea className={styles.modalTextarea} value={riskEEEditorText} onChange={(event) => handleRiskEEEditorTextChange(event.target.value)} />
          {riskEEEditorError ? <div className={styles.feedbackError}>{riskEEEditorError}</div> : null}
          {riskEEApplyMode !== 'update_deployment' ? (
            <div className={styles.fieldHint}>Phase 4 当前将 Risk / EE 修改保存为 deployment overlay；其他生效路径先展示但不会执行。</div>
          ) : null}
          {riskEEValidation ? (
            <section className={styles.subPanel}>
              <h3 className={styles.sectionTitle}>Validation</h3>
              {riskEEValidation.issues.length ? (
                <div className={styles.eventList}>
                  {riskEEValidation.issues.map((issue, index) => (
                    <div key={`${issue.path}-${index}`} className={styles.eventItem}>
                      <div className={styles.eventTitle}>
                        <strong>{issue.severity}</strong>
                        <span>{issue.path}</span>
                      </div>
                      <div className={styles.eventMeta}>{issue.message}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.feedbackSuccess}>Risk / EE validation passed.</div>
              )}
            </section>
          ) : null}
          <div className={styles.buttonRow}>
            <button type="button" className={styles.secondaryButton} onClick={() => void handleValidateRiskEEEditor()} disabled={busyAction === 'validate-risk-ee' || !!riskEEEditorError}>
              Validate
            </button>
            <button type="button" className={styles.primaryButton} onClick={() => void handleApplyRiskEEEditor()} disabled={busyAction === 'apply-risk-ee' || !!riskEEEditorError}>
              Apply Overlay
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default SpecRuntimePage;

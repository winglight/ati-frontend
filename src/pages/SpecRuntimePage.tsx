import DeploymentTradingSettings from './components/DeploymentTradingSettings';
import DeploymentRiskEEThresholdFields, { invalidDeploymentThresholds } from '@features/screeners/components/DeploymentRiskEEThresholdFields';
import { useCallback, useEffect, useMemo, useState, type UIEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Modal from '@components/modals/Modal';
import MlSpecStrategyDetailModal from '@components/modals/MlSpecStrategyDetailModal';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { addToast } from '@store/slices/toastSlice';
import PageHeader from './components/PageHeader';
import pageStyles from './PageLayout.module.css';
import styles from './SpecRuntimePage.module.css';
import { CLOUD_PLATFORM_URL } from '../config/cloudEndpoints';
import {
  checkSpecPackageUpdates,
  applySpecRiskEEEditable,
  createSpecDeployment,
  createSpecPackageFromSpec,
  deleteSpecDeployment,
  deleteSpecPackage,
  fetchSpecCloudWorkflows,
  fetchSpecDeployment,
  fetchSpecDeployments,
  fetchSpecPackageDetail,
  fetchSpecPackages,
  fetchSpecPerformanceSummary,
  fetchLocalLlmProvider,
  fetchSpecRuntimeBaseline,
  fetchSpecRuntimeSummary,
  fetchSpecRiskEESummary,
  importSpecBundle,
  importSpecBundleFile,
  importSpecCloudWorkflow,
  installSpecPackageUpdate,
  isSpecCloudAuthRequiredError,
  saveSpecRuntimeBaseline,
  SpecApiError,
  formatSpecApiErrorDetail,
  parseSpecUpgradeGuidance,
  startSpecDeployment,
  stopSpecDeployment,
  updateSpecDeployment,
  type SpecBundle,
  type SpecCloudWorkflowSummary,
  type SpecDeploymentSummary,
  type SpecPackageDetailResponse,
  type SpecPackageSummary,
  type SpecPerformanceSummaryResponse,
  type SpecImportResponse,
  type LocalLlmProviderStatus,
  type SpecRuntimeBaseline,
  type SpecRiskEEEditablePayload,
  type SpecRiskEESummaryResponse,
  type SpecRiskEEValidationResponse,
  type SpecRuntimeSummaryResponse,
  type SpecStrategyDocument,
  type SpecUpdateCheckItem
} from '@services/specApi';
import { resolveDeploymentDefaults } from '@utils/specRuntimeDefaults';
import { buildDemoModeToast } from '@utils/demoMode';
import { resolveSpecRuntimeBlockingError } from '@utils/specRuntimeError';
import i18n, { useTranslation } from '@i18n';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

const formatLocalSpecRequestError = (error: unknown, fallback: string): string => {
  if (!(error instanceof SpecApiError)) {
    return error instanceof Error && error.message.trim() ? error.message : fallback;
  }
  const detail = formatSpecApiErrorDetail(error.detail) || error.message;
  const upgradeGuidance = parseSpecUpgradeGuidance(error.detail);
  if (upgradeGuidance) {
    const message = l(upgradeGuidance.message, upgradeGuidance.messageZh);
    const steps = upgradeGuidance.steps
      .map((step, index) => `${index + 1}. ${l(step.title, step.titleZh)}: ${l(step.description, step.descriptionZh)}`)
      .join('\n');
    return `${message}\n${steps}`;
  }
  if (detail === 'cloud_auth_required') {
    return l(
      'Your cloud session has expired or is unavailable. Sign in to the cloud platform, then retry the update check.',
      '云平台登录态已失效或不可用。请先登录云平台，再重试检查更新。'
    );
  }
  if (detail === 'cloud_auth_forbidden') {
    return l(
      'The current cloud account does not have permission to check this SPEC update.',
      '当前云平台账号无权检查该 SPEC 的更新。'
    );
  }
  if (detail === 'one_shot_waiting_for_symbol') {
    return l(
      'This one-shot deployment is waiting for the screener to assign a symbol and cannot be started manually yet.',
      '该一次性 deployment 正在等待选股器分配标的，暂时不能手动启动。'
    );
  }
  if (detail === 'ml_inference_runtime_unavailable') {
    return l(
      'The isolated ML inference container is unavailable or does not match this signed package. The deployment was not started.',
      '隔离的 ML 推理容器不可用，或与签名策略包不匹配；本次 deployment 未启动。'
    );
  }
  if (error.status >= 500) {
    return l(
      `The local trading service could not complete the request (${error.status}). Please retry; if it continues, check the service logs.`,
      `本地交易服务未能完成请求（${error.status}）。请重试；如果问题持续，请查看服务日志。`
    );
  }
  if (error.status === 400) {
    return l(`The request is invalid: ${detail}`, `请求参数不正确：${detail}`);
  }
  return detail || fallback;
};

const DEFAULT_RUNTIME_PROFILE = 'strategy-spec-service-default';
const DEFAULT_RUNTIME_FAMILY = 'strategy-spec-service';
const LEGACY_RUNTIME_PROFILE = 'local-spec-runtime-0.1';
const DEFAULT_UPDATE_CHANNEL = 'stable';
const CLOUD_PLATFORM_LOGIN_URL = `${CLOUD_PLATFORM_URL}/login`;
const SPEC_LIST_PAGE_SIZE = 10;

type SidebarMode = 'local' | 'cloud';
type ActiveModal =
  | 'create'
  | 'import'
  | 'deployment'
  | 'risk-ee'
  | 'delete-spec'
  | 'delete-deployment'
  | 'delete-all-deployments'
  | 'ml-detail'
  | null;
type FeedbackKind = 'success' | 'error';
type RiskEEEditorKind = 'risk' | 'ee';
let pendingInitialSpecRuntimeRefresh: Promise<void> | null = null;

const formatDateTime = (value?: string | null): string => {
  if (!value) {
    return l('Not recorded', '未记录');
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString('zh-CN', { hour12: false });
};

const formatObjectVersion = (value?: number | null): string => {
  if (value == null || !Number.isFinite(value) || value <= 0) {
    return l('Unpublished', '未发布版本');
  }
  return `v${value}`;
};

const formatSpecVersionLabel = (version?: { versionNo: number; versionLabel: string } | null): string => {
  if (!version || !Number.isFinite(version.versionNo) || version.versionNo <= 0) {
    return l('Unpublished', '未发布版本');
  }
  return `v${version.versionNo} (${version.versionLabel})`;
};

const formatPackageCurrentVersionLabel = (pkg?: SpecPackageSummary | null): string => {
  if (!pkg || !Number.isFinite(pkg.latestVersionNo ?? NaN) || (pkg.latestVersionNo ?? 0) <= 0) {
    return l('Unpublished', '未发布版本');
  }
  const localLabel = `v${pkg.latestVersionNo}`;
  const remoteLabel = typeof pkg.latestRemoteVersionLabel === 'string' ? pkg.latestRemoteVersionLabel.trim() : '';
  return remoteLabel ? `${localLabel} (${remoteLabel})` : localLabel;
};

const formatJson = (value: unknown): string => JSON.stringify(value ?? {}, null, 2);
const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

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
    return l('No deployment selected', '未选择 deployment');
  }
  return `${deployment.packageName} - #${deployment.deploymentId}`;
};

const formatUpdateVersionLabel = (item: SpecUpdateCheckItem): string => {
  const current = item.currentVersionLabel ?? item.localVersionLabel ?? 'local unknown';
  const remote = item.remoteVersionLabel ?? 'no remote version';
  if (item.updateReason === 'spec_content_changed') {
    return l(`${remote} · content refresh`, `${remote} · 内容修复`);
  }
  return item.hasUpdate ? `${current} -> ${remote}` : current;
};

const formatUpdateDiagnostics = (item: SpecUpdateCheckItem): string => {
  if (item.upgradeGuidance) {
    return l(item.upgradeGuidance.message, item.upgradeGuidance.messageZh);
  }
  if (item.error) {
    return item.error;
  }
  const current = item.currentVersionLabel ?? item.localVersionLabel ?? 'local unknown';
  if (!item.hasUpdate) {
    return l(`Version ${current} is up to date.`, `当前版本 ${current} 已最新。`);
  }
  if (item.updateReason === 'spec_content_changed') {
    return l(
      `Studio corrected the generated SPEC for ${item.remoteVersionLabel ?? current}. The local and remote content hashes differ; install this content refresh to restore runtime parity.`,
      `Studio 已修正 ${item.remoteVersionLabel ?? current} 生成的 SPEC。本地与云端内容哈希不同；请安装此次内容修复以恢复运行时一致性。`
    );
  }
  return l(`Update available: ${item.remoteVersionLabel ?? 'unknown'} · ${item.remotePublishedAt ?? 'publication time unavailable'} · ${item.releaseNotes ?? 'no release notes'}`, `可更新到 ${item.remoteVersionLabel ?? 'unknown'} · ${item.remotePublishedAt ?? '未提供发布时间'} · ${item.releaseNotes ?? '无 release notes'}`);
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
  useTranslation();
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token);
  const isAdmin = useAppSelector((state) => state.auth.user?.roles?.includes('admin') ?? false);
  const demoMode = useAppSelector((state) => Boolean(state.system.info?.demoMode));
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedRiskEEPanel=searchParams.get('panel')==='risk-ee';
  const [loading, setLoading] = useState(true);
  const [error, setErrorMessage] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | undefined>();
  const setError = useCallback((message: string | null) => {
    setErrorStatus(undefined);
    setErrorMessage(message);
  }, []);
  const reportSpecError = useCallback((reason: unknown, fallback: string) => {
    setErrorStatus(reason instanceof SpecApiError ? reason.status : undefined);
    setErrorMessage(formatLocalSpecRequestError(reason, fallback));
  }, []);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [packages, setPackages] = useState<SpecPackageSummary[]>([]);
  const [deployments, setDeployments] = useState<SpecDeploymentSummary[]>([]);
  const [runtimeSummary, setRuntimeSummary] = useState<SpecRuntimeSummaryResponse | null>(null);
  const [performanceSummary, setPerformanceSummary] = useState<SpecPerformanceSummaryResponse | null>(null);
  const [runtimeBaseline, setRuntimeBaseline] = useState<SpecRuntimeBaseline | null>(null);
  const [baselineDraftText, setBaselineDraftText] = useState('{\n  "tradeCount": 0,\n  "winRate": null,\n  "profitFactor": null,\n  "maxDrawdown": null,\n  "netPnl": 0\n}');
  const [baselineDraftError, setBaselineDraftError] = useState<string | null>(null);
  const [selectedPackageId, setSelectedPackageId] = useState<number | null>(null);
  const [selectedDeploymentId, setSelectedDeploymentId] = useState<number | null>(null);
  const [packageDetail, setPackageDetail] = useState<SpecPackageDetailResponse | null>(null);
  const [localLlmProvider, setLocalLlmProvider] = useState<LocalLlmProviderStatus | null>(null);
  const [deploymentDetail, setDeploymentDetail] = useState<SpecDeploymentSummary | null>(null);
  const runtimeBlockingError = useMemo(
    () => resolveSpecRuntimeBlockingError(deploymentDetail?.runtimeState),
    [deploymentDetail?.runtimeState]
  );
  const [riskEESummary, setRiskEESummary] = useState<SpecRiskEESummaryResponse | null>(null);
  const [riskEEValidation, setRiskEEValidation] = useState<SpecRiskEEValidationResponse | null>(null);
  const [riskEEEditorKind, setRiskEEEditorKind] = useState<RiskEEEditorKind>('risk');
  const [baselineEditorOpen, setBaselineEditorOpen] = useState(false);
  const [riskEEEditorDraft, setRiskEEEditorDraft] = useState<SpecRiskEEEditablePayload | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<number | null>(null);
  const [updateItems, setUpdateItems] = useState<SpecUpdateCheckItem[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<SpecImportResponse | null>(null);
  const [updateFeedback, setUpdateFeedback] = useState<string | null>(null);
  const [updateFeedbackKind, setUpdateFeedbackKind] = useState<FeedbackKind>('success');
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>('local');
  const [cloudWorkflows, setCloudWorkflows] = useState<SpecCloudWorkflowSummary[]>([]);
  const [cloudWorkflowsLoaded, setCloudWorkflowsLoaded] = useState(false);
  const [cloudWorkflowsError, setCloudWorkflowsError] = useState<string | null>(null);
  const [cloudLoginRequired, setCloudLoginRequired] = useState(false);
  const [visibleLocalSpecCount, setVisibleLocalSpecCount] = useState(SPEC_LIST_PAGE_SIZE);
  const [visibleCloudSpecCount, setVisibleCloudSpecCount] = useState(SPEC_LIST_PAGE_SIZE);
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [deleteAllPackage, setDeleteAllPackage] = useState<SpecPackageSummary | null>(null);
  const [deleteAllTargets, setDeleteAllTargets] = useState<SpecDeploymentSummary[]>([]);
  const [deleteAllProgress, setDeleteAllProgress] = useState<string | null>(null);
  const [importOverwriteExisting, setImportOverwriteExisting] = useState(false);
  const [importSource, setImportSource] = useState<'manual_upload' | 'local_user'>('local_user');
  const [importBundleFile, setImportBundleFile] = useState<File | null>(null);
  const [importBundleText, setImportBundleText] = useState('{\n  "manifest": {},\n  "normalizedSpec": {},\n  "compiledSpec": {},\n  "uiLayout": {},\n  "compileDiagnostics": {},\n  "simulationSummary": {},\n  "releaseMetadata": {},\n  "compatibilityReports": []\n}');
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

  const refreshPerformanceSummary = useCallback(async (authToken: string) => {
    const nextPerformanceSummary = await fetchSpecPerformanceSummary(authToken);
    setPerformanceSummary(nextPerformanceSummary);
  }, []);

  const refreshOverview = useCallback(async (
    authToken: string,
    options: { includePerformance?: boolean } = {}
  ) => {
    const includePerformance = options.includePerformance ?? true;
    const [nextPackages, nextDeployments, nextRuntimeSummary, nextPerformanceSummary] = await Promise.all([
      fetchSpecPackages(authToken),
      fetchSpecDeployments(authToken),
      fetchSpecRuntimeSummary(authToken),
      includePerformance ? fetchSpecPerformanceSummary(authToken).catch((nextError) => {
        setError(formatLocalSpecRequestError(nextError, l('Performance summary is unavailable', '绩效摘要暂不可用')));
        return null;
      }) : Promise.resolve(null)
    ]);
    setPackages(nextPackages);
    setDeployments(nextDeployments);
    setRuntimeSummary(nextRuntimeSummary);
    if (nextPerformanceSummary) {
      setPerformanceSummary(nextPerformanceSummary);
    }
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
  }, [setError]);

  const refreshAll = useCallback(async () => {
    if (!token) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await refreshOverview(token);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Failed to load SPEC Runtime', '加载 SPEC Runtime 失败'));
    } finally {
      setLoading(false);
    }
  }, [refreshOverview, token, setError]);

  const refreshCloudWorkflows = useCallback(async (authToken: string) => {
    setCloudWorkflowsError(null);
    setCloudLoginRequired(false);
    const items = await fetchSpecCloudWorkflows(authToken);
    setCloudWorkflows(items);
    setCloudWorkflowsLoaded(true);
  }, []);

  const handleOpenCloudLogin = useCallback(() => {
    const confirmed = window.confirm(l('Your cloud session has expired or the local binding credential is unavailable. Open the cloud login page?', '云平台登录态已失效或本地绑定凭证不可用。是否打开云平台登录页？'));
    if (!confirmed) {
      return;
    }
    window.open(CLOUD_PLATFORM_LOGIN_URL, '_blank', 'noopener,noreferrer');
  }, []);

  const handleCloudWorkflowLoadError = useCallback((nextError: unknown, fallbackMessage: string) => {
    if (isSpecCloudAuthRequiredError(nextError)) {
      setCloudWorkflowsError(l('Your cloud session has expired or the local binding credential is unavailable. Sign in to the cloud platform, then rebind or refresh.', '云平台登录态已失效或本地绑定凭证不可用。请登录云平台后重新绑定或刷新。'));
      setCloudLoginRequired(true);
      setCloudWorkflowsLoaded(true);
      return;
    }
    setCloudLoginRequired(false);
    setCloudWorkflowsError(nextError instanceof Error ? nextError.message : fallbackMessage);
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
    dispatch(addToast({ message: error, statusCode: errorStatus,
      variant: errorStatus && errorStatus >= 400 && errorStatus < 500 ? 'warning' : 'error', duration: 15000, preventDuplicates: true }));
  }, [deployments.length, dispatch, error, errorStatus, packages.length]);

  useEffect(() => {
    if (!updateFeedback) {
      return;
    }
    dispatch(addToast({
      message: updateFeedback,
      variant: updateFeedbackKind === 'error' ? 'error' : 'success',
      duration: updateFeedbackKind === 'error' ? 15000 : 3000,
      preventDuplicates: true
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
    if (!token || sidebarMode !== 'cloud' || cloudWorkflowsLoaded) {
      return;
    }
    void refreshCloudWorkflows(token).catch((nextError) => {
      handleCloudWorkflowLoadError(nextError, l('Failed to load cloud workflows', '加载云端 workflows 失败'));
    });
  }, [cloudWorkflowsLoaded, handleCloudWorkflowLoadError, refreshCloudWorkflows, sidebarMode, token]);

  useEffect(() => {
    setVisibleLocalSpecCount((current) => Math.min(Math.max(current, SPEC_LIST_PAGE_SIZE), Math.max(packages.length, SPEC_LIST_PAGE_SIZE)));
  }, [packages.length]);

  useEffect(() => {
    setVisibleCloudSpecCount((current) =>
      Math.min(Math.max(current, SPEC_LIST_PAGE_SIZE), Math.max(cloudWorkflows.length, SPEC_LIST_PAGE_SIZE))
    );
  }, [cloudWorkflows.length]);

  useEffect(() => {
    if (selectedPackageId == null) {
      return;
    }
    const selectedIndex = packages.findIndex((item) => item.id === selectedPackageId);
    if (selectedIndex < 0) {
      return;
    }
    setVisibleLocalSpecCount((current) => Math.max(current, Math.ceil((selectedIndex + 1) / SPEC_LIST_PAGE_SIZE) * SPEC_LIST_PAGE_SIZE));
  }, [packages, selectedPackageId]);

  useEffect(() => {
    if (!token || selectedPackageId == null) {
      setPackageDetail(null);
      setLocalLlmProvider(null);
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
        setLocalLlmProvider(null);
        if (detail.agentStrategy && isAdmin) {
          void fetchLocalLlmProvider(token)
            .then((provider) => {
              if (active) setLocalLlmProvider(provider);
            })
            .catch((nextError) => {
              if (active) {
                setError(nextError instanceof Error ? nextError.message : l('Failed to check AI Provider', '检查 AI Provider 失败'));
              }
            });
        }
        const latestVersionId = detail.package.latestVersionId ?? null;
        setSelectedVersionId(latestVersionId);
        setDeploymentForm((current) => ({
          ...current,
          versionId: latestVersionId ?? 0
        }));
      })
      .catch((nextError) => {
        if (!active) {
          return;
        }
        setError(nextError instanceof Error ? nextError.message : l('Failed to load package details', '加载 package 详情失败'));
      });
    return () => {
      active = false;
    };
  }, [isAdmin, selectedPackageId, token, setError]);

  useEffect(() => {
    if (!token || selectedDeploymentId == null) {
      setRuntimeBaseline(null);
      return;
    }
    let active = true;
    void fetchSpecRuntimeBaseline(token, selectedDeploymentId)
      .then((baseline) => {
        if (!active) {
          return;
        }
        setRuntimeBaseline(baseline);
        setBaselineDraftText(formatJson(baseline?.baseline ?? {
          tradeCount: 0,
          winRate: null,
          profitFactor: null,
          maxDrawdown: null,
          netPnl: 0
        }));
        setBaselineDraftError(null);
      })
      .catch((nextError) => {
        if (!active) {
          return;
        }
        setRuntimeBaseline(null);
        setError(nextError instanceof Error ? nextError.message : l('Failed to load SPEC Runtime baseline', '加载 SPEC Runtime baseline 失败'));
      });
    return () => {
      active = false;
    };
  }, [selectedDeploymentId, token, setError]);

  useEffect(() => {
    if (!token || selectedDeploymentId == null) {
      setDeploymentDetail(null);
      setRiskEESummary(null);
      return;
    }
    let active = true;
    setDeploymentDetail(null);
    setRiskEESummary(null);
    void Promise.allSettled([
      fetchSpecDeployment(token, selectedDeploymentId),
      fetchSpecRiskEESummary(token, selectedDeploymentId)
    ])
      .then(([detail, runtimeRules]) => {
        if (!active) {
          return;
        }
        if (detail.status === 'fulfilled') setDeploymentDetail(detail.value);
        else reportSpecError(detail.reason, l('Failed to load deployment', '无法加载部署'));
        if (runtimeRules.status === 'fulfilled') setRiskEESummary(runtimeRules.value);
        else reportSpecError(runtimeRules.reason, l('Risk / Exit configuration is unavailable for this package', '当前策略包的风控与退出配置暂不可用'));

      })
      .catch((nextError) => {
        if (!active) {
          return;
        }
        reportSpecError(nextError, l('Failed to load deployment details', '加载 deployment 详情失败'));
      });
    return () => {
      active = false;
    };
  }, [selectedDeploymentId, token, reportSpecError]);

  useEffect(()=>{
    if(!requestedRiskEEPanel||!riskEESummary?.validation.ok)return;
    setRiskEEEditorDraft(JSON.parse(JSON.stringify(riskEESummary.editable)) as SpecRiskEEEditablePayload);
    setRiskEEValidation(riskEESummary.validation);
    setActiveModal('risk-ee');
  },[requestedRiskEEPanel,riskEESummary]);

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
    if (activeModal !== 'deployment' || selectedVersionId == null) {
      return;
    }
    setDeploymentForm(resolveDeploymentDefaults(selectedVersionId));
  }, [activeModal, selectedVersionId]);

  const selectedPackage = useMemo(
    () => packages.find((item) => item.id === selectedPackageId) ?? null,
    [packages, selectedPackageId]
  );
  const selectedVersionLabel = packageDetail?.package.latestVersionLabel ?? selectedPackage?.latestVersionLabel ?? null;
  const latestPackageVersionId = packageDetail?.package.latestVersionId ?? selectedPackage?.latestVersionId ?? null;
  const deploymentNeedsUpdate = Boolean(
    deploymentDetail
    && (
      deploymentDetail.requiresDeploymentUpdate
      || (
        latestPackageVersionId
        && deploymentDetail.versionId !== latestPackageVersionId
      )
    )
  );
  const pendingUpdateItem = useMemo(
    () => updateItems.find((item) => item.hasUpdate) ?? null,
    [updateItems]
  );
  const activeDeploymentCount = runtimeSummary?.activeDeploymentCount ?? performanceSummary?.activeDeploymentCount ?? 0;
  const [strategyType, setStrategyType] = useState<'all'|'studio'|'ordinary'|'screener'>('all');
  const strategyCategory = (item: SpecPackageSummary) => item.usage==='SCREENER'?'screener':item.sourceType==='local_user'?'ordinary':'studio';
  const filteredPackages = useMemo(
    () => packages.filter(item => strategyType==='all'||strategyCategory(item)===strategyType),
    [packages, strategyType]
  );
  const visiblePackages = useMemo(() => filteredPackages.slice(0, visibleLocalSpecCount), [filteredPackages,visibleLocalSpecCount]);
  useEffect(()=>{
    if(!filteredPackages.some(item=>item.id===selectedPackageId))setSelectedPackageId(filteredPackages[0]?.id??null);
  },[filteredPackages,selectedPackageId]);
  const visibleCloudWorkflows = useMemo(
    () => cloudWorkflows.slice(0, visibleCloudSpecCount),
    [cloudWorkflows, visibleCloudSpecCount]
  );
  const localSpecsHasMore = visibleLocalSpecCount < filteredPackages.length;
  const cloudSpecsHasMore = visibleCloudSpecCount < cloudWorkflows.length;

  const handleSpecListScroll = useCallback((
    event: UIEvent<HTMLDivElement>,
    mode: SidebarMode
  ) => {
    const target = event.currentTarget;
    const distanceToBottom = target.scrollHeight - target.scrollTop - target.clientHeight;
    if (distanceToBottom > 48) {
      return;
    }
    if (mode === 'local') {
      setVisibleLocalSpecCount((current) => Math.min(current + SPEC_LIST_PAGE_SIZE, packages.length));
      return;
    }
    setVisibleCloudSpecCount((current) => Math.min(current + SPEC_LIST_PAGE_SIZE, cloudWorkflows.length));
  }, [cloudWorkflows.length, packages.length]);

  const closeModal = () => {
    setActiveModal(null);
    if(requestedRiskEEPanel){const next=new URLSearchParams(searchParams);next.delete('panel');setSearchParams(next,{replace:true});}
  };

  const blockDemoOperation = () => {
    dispatch(addToast(buildDemoModeToast()));
  };

  const openMutationModal = (modal: ActiveModal) => {
    if (busyAction) return;
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    if (modal === 'deployment' && packageDetail?.agentStrategy && !isAdmin) {
      setError(l('Agent Strategy deployment requires an administrator.', 'Agent Strategy 部署仅限管理员。'));
      return;
    }
    if (modal === 'delete-all-deployments') {
      if (!isAdmin || !selectedPackage || packageDeployments.length === 0) return;
      setDeleteAllPackage(selectedPackage);
      setDeleteAllTargets([...packageDeployments]);
    }
    setActiveModal(modal);
  };

  const formatImportIssues = (result: SpecImportResponse | null): string => {
    if (!result) {
      return '';
    }
    if (!result.issues.length) {
      return l('No diagnostics.', '无 diagnostics。');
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
      const failedItem = items.find((item) => item.error || item.upgradeGuidance);
      if (failedItem) {
        setUpdateFeedbackKind('error');
        const diagnostics = formatUpdateDiagnostics(failedItem);
        setUpdateFeedback(l(`Update check failed: ${diagnostics}`, `检查更新失败：${diagnostics}`));
      } else {
        setUpdateFeedbackKind('success');
        setUpdateFeedback(items.some((item) => item.hasUpdate) ? l('Updates are available.', '发现可更新版本。') : l('No updates available.', '当前没有可更新版本。'));
      }
    } catch (nextError) {
      setUpdateItems([]);
      setUpdateFeedbackKind('error');
      const message = formatLocalSpecRequestError(nextError, l('Update check failed', '检查更新失败'));
      setUpdateFeedback(message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstallUpdate = async (targetVersionLabel?: string | null) => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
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
      setUpdateFeedback(l(`Update complete. Imported ${response.version.versionLabel}.`, `更新成功，已导入 ${response.version.versionLabel}。`));
      setImportResult(response.importResult);
      await refreshOverview(token, { includePerformance: false });
      if (selectedDeploymentId != null) {
        const refreshedDeployment = await fetchSpecDeployment(token, selectedDeploymentId);
        setDeploymentDetail(refreshedDeployment);
        setDeployments((current) => current.map((item) => (
          item.deploymentId === refreshedDeployment.deploymentId ? refreshedDeployment : item
        )));
      }
      void refreshPerformanceSummary(token).catch((nextError) => {
        setError(nextError instanceof Error ? nextError.message : l('Failed to refresh SPEC Runtime performance', '刷新 SPEC Runtime performance 失败'));
      });
      void fetchSpecPackageDetail(token, selectedPackageId)
        .then(setPackageDetail)
        .catch((nextError) => {
          setError(nextError instanceof Error ? nextError.message : l('Failed to refresh SPEC package details', '刷新 SPEC package 详情失败'));
        });
    } catch (nextError) {
      setUpdateFeedbackKind('error');
      setUpdateFeedback(nextError instanceof Error ? nextError.message : l('Update failed', '更新失败'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteSelectedPackage = async () => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    if (!token || selectedPackageId == null || !selectedPackage) {
      return;
    }
    setBusyAction('delete-spec');
    setError(null);
    setFeedback(null);
    setUpdateItems([]);
    setUpdateFeedback(null);
    try {
      await deleteSpecPackage(token, selectedPackageId);
      setFeedback(l(`Deleted SPEC ${selectedPackage.name}.`, `已删除 SPEC ${selectedPackage.name}。`));
      setPackageDetail(null);
      setSelectedVersionId(null);
      await refreshOverview(token);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Failed to delete SPEC', '删除 SPEC 失败'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteSelectedDeployment = async () => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    if (!token || selectedDeploymentId == null || !deploymentDetail) {
      return;
    }
    if (deploymentDetail.deploymentValidation?.agentStrategy === true && !isAdmin) {
      setError(l('Agent Strategy deployment requires an administrator.', 'Agent Strategy 部署仅限管理员。'));
      return;
    }
    setBusyAction('delete-deployment');
    setError(null);
    setFeedback(null);
    try {
      await deleteSpecDeployment(token, selectedDeploymentId);
      setFeedback(`已删除 ${formatDeploymentLabel(deploymentDetail)}。`);
      setDeploymentDetail(null);
      if (Number(searchParams.get('deploymentId')) === selectedDeploymentId) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('deploymentId');
        nextParams.delete('panel');
        setSearchParams(nextParams, { replace: true });
      }
      await refreshOverview(token);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Failed to delete deployment', '删除 deployment 失败'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteAllDeployments = async () => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    if (!token || !isAdmin || busyAction || !deleteAllPackage || deleteAllTargets.length === 0
      || deleteAllTargets.some((item) => item.packageId !== deleteAllPackage.id)) return;
    closeModal();
    setBusyAction('delete-all-deployments');
    setError(null);
    setFeedback(null);
    const deletedIds = new Set<number>();
    const failures: string[] = [];
    try {
      for (const [index, deployment] of deleteAllTargets.entries()) {
        setDeleteAllProgress(`${index + 1} / ${deleteAllTargets.length}`);
        try {
          await deleteSpecDeployment(token, deployment.deploymentId);
          deletedIds.add(deployment.deploymentId);
        } catch (nextError) {
          if (nextError instanceof SpecApiError && nextError.status === 404) {
            deletedIds.add(deployment.deploymentId);
          } else {
            failures.push(`#${deployment.deploymentId}: ${formatLocalSpecRequestError(nextError, l('Delete failed', '删除失败'))}`);
          }
        }
      }
      setDeployments((current) => current.filter((item) => !deletedIds.has(item.deploymentId)));
      if (selectedDeploymentId != null && deletedIds.has(selectedDeploymentId)) {
        setSelectedDeploymentId(null);
        setDeploymentDetail(null);
        setRiskEESummary(null);
      }
      if (deletedIds.has(Number(searchParams.get('deploymentId')))) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('deploymentId');
        nextParams.delete('panel');
        setSearchParams(nextParams, { replace: true });
      }
      setFeedback(l(`Deleted ${deletedIds.size} / ${deleteAllTargets.length} deployments.`, `已删除 ${deletedIds.size} / ${deleteAllTargets.length} 个 deployment。`));
      if (failures.length > 0) setError(failures.join('\n'));
      await refreshOverview(token);
    } catch (nextError) {
      setError([...failures, formatLocalSpecRequestError(nextError, l('Failed to refresh deployments', '刷新 deployment 失败'))].join('\n'));
    } finally {
      setDeleteAllProgress(null);
      setBusyAction(null);
    }
  };

  const handleCreateDeployment = async () => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    if (!token || selectedPackageId == null || deploymentForm.versionId <= 0) {
      return;
    }
    if (packageDetail?.agentStrategy && !isAdmin) {
      setError(l('Agent Strategy deployment requires an administrator.', 'Agent Strategy 部署仅限管理员。'));
      return;
    }
    if (packageDetail?.agentProviderRequired && localLlmProvider?.configured !== true) {
      setError(
        l(
          'Configure AI Provider from Dashboard → SPEC Strategies before creating this Agent Strategy deployment.',
          '请先从 Dashboard → SPEC 策略列表右上角配置 AI Provider，再创建该 Agent Strategy deployment。'
        )
      );
      return;
    }
    setBusyAction('create-deployment');
    setFeedback(null);
    setError(null);
    try {
      const runtimeOverride = selectedPackage?.packageType === 'ML_STRATEGY_PACKAGE'
        ? {}
        : JSON.parse(deploymentForm.runtimeOverride || '{}') as Record<string, unknown>;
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
      setError(nextError instanceof Error ? nextError.message : l('Failed to create deployment', '创建 deployment 失败'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateSpec = async () => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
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
      setFeedback(l(`Created SPEC package ${response.package.name} / ${response.version.versionLabel}.`, `已创建 SPEC package ${response.package.name} / ${response.version.versionLabel}。`));
      await refreshOverview(token);
      setSelectedPackageId(response.package.id);
      setSelectedVersionId(response.version.id);
      setSidebarMode('local');
      closeModal();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Failed to create SPEC', '创建 SPEC 失败'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportBundle = async () => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    if (!token) {
      return;
    }
    setBusyAction('import-bundle');
    setError(null);
    setFeedback(null);
    try {
      const response = importBundleFile
        ? await importSpecBundleFile(token, importBundleFile, importOverwriteExisting, importSource)
        : await importSpecBundle(token, JSON.parse(importBundleText) as SpecBundle, importSource, importOverwriteExisting);
      setImportResult(response);
      setFeedback(l(`Imported ${response.summary.packageKey} / ${response.summary.versionLabel}.`, `已导入 ${response.summary.packageKey} / ${response.summary.versionLabel}。`));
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
      setError(nextError instanceof Error ? nextError.message : l('Failed to import bundle', '导入 bundle 失败'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportCloudWorkflow = async (workflow: SpecCloudWorkflowSummary) => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    if (!token) {
      return;
    }
    const compatibility = workflow.adapterCompatibility;
    if (compatibility?.requiresSymbolChange) {
      dispatch(addToast({
        title: l('Adapter compatibility warning', 'Adapter 兼容性提示'),
        message: l(
          `${compatibility.adapterId} does not support all assets requested by this workflow (${compatibility.requestedAssetClasses.join(', ') || 'undeclared'}; symbols: ${compatibility.requestedSymbols.join(', ') || 'none'}). The workflow will still be imported. Review unsupported symbols before deployment.`,
          `${compatibility.adapterId} 不支持该 workflow 请求的全部交易对象（${compatibility.requestedAssetClasses.join('、') || '未声明'}；symbol：${compatibility.requestedSymbols.join('、') || '无'}）。导入仍会继续，请在部署前检查不支持的 symbol。`,
        ),
        variant: 'warning',
        duration: 12000,
        preventDuplicates: true
      }));
    }
    setBusyAction(`import-cloud-${workflow.workflowId}`);
    setError(null);
    setFeedback(null);
    try {
      const response = await importSpecCloudWorkflow(token, {
        workflowId: workflow.workflowId,
        overwriteExisting: false
      });
      setImportResult(response.importResult);
      setFeedback(l(`Imported ${response.package.name} / ${response.version.versionLabel} from the cloud.`, `已从云端导入 ${response.package.name} / ${response.version.versionLabel}。`));
      await refreshOverview(token);
      setSelectedPackageId(response.package.id);
      setSelectedVersionId(response.version.id);
      setSidebarMode('local');
    } catch (nextError) {
      if (isSpecCloudAuthRequiredError(nextError)) {
        handleCloudWorkflowLoadError(nextError, l('Failed to import cloud workflow', '导入云端 workflow 失败'));
        return;
      }
      const message = nextError instanceof Error ? nextError.message : l('Failed to import cloud workflow', '导入云端 workflow 失败');
      dispatch(addToast({
        title: l('Cloud workflow import failed', '云端 workflow 导入失败'),
        message,
        variant: 'error',
        duration: 30000,
        statusCode: nextError instanceof SpecApiError ? nextError.status : undefined,
        debug: {
          page: window.location.pathname,
          action: 'POST /specs/cloud/workflows/import',
          request: JSON.stringify({ workflowId: workflow.workflowId, overwriteExisting: false }),
          response: nextError instanceof SpecApiError
            ? formatSpecApiErrorDetail(nextError.detail) || nextError.message
            : message,
          expected: l('Import the cloud workflow into the local SPEC library.', '将云端 workflow 导入本地 SPEC 库。'),
          result: message
        }
      }));
    } finally {
      setBusyAction(null);
    }
  };

  const handleTransitionDeployment = async (action: 'start' | 'stop') => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    if (!token || selectedDeploymentId == null) {
      return;
    }
    if (deploymentDetail?.deploymentValidation?.agentStrategy === true && !isAdmin) {
      setError(l('Agent Strategy deployment requires an administrator.', 'Agent Strategy 部署仅限管理员。'));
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
      setFeedback(action === 'start' ? l('Deployment started.', 'Deployment 已启动。') : l('Deployment stopped.', 'Deployment 已停止。'));
      await refreshOverview(token);
    } catch (nextError) {
      const message = formatLocalSpecRequestError(nextError, l(`Failed to ${action}`, `执行 ${action} 失败`));
      dispatch(addToast({
        title: action === 'start' ? l('Failed to start deployment', '启动 deployment 失败') : l('Failed to stop deployment', '停止 deployment 失败'),
        message,
        variant: 'error',
        duration: 15000,
        statusCode: nextError instanceof SpecApiError ? nextError.status : undefined,
        preventDuplicates: true
      }));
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
      setBaselineDraftError(nextError instanceof Error ? nextError.message : l('Failed to parse baseline JSON', 'Baseline JSON 解析失败'));
    }
  };

  const handleSaveRuntimeBaseline = async () => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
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
      setError(nextError instanceof Error ? nextError.message : l('Failed to save SPEC Runtime baseline', '保存 SPEC Runtime baseline 失败'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateSelectedDeployment = async () => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    if (!token || !deploymentDetail || selectedPackageId == null) {
      return;
    }
    if (deploymentDetail.deploymentValidation?.agentStrategy === true && !isAdmin) {
      setError(l('Agent Strategy deployment requires an administrator.', 'Agent Strategy 部署仅限管理员。'));
      return;
    }
    if (latestPackageVersionId == null) {
      return;
    }
    setBusyAction('update-deployment');
    setError(null);
    setFeedback(null);
    try {
      const updated = await updateSpecDeployment(token, deploymentDetail.deploymentId, {
        versionId: latestPackageVersionId,
        runtimeProfileKey: deploymentDetail.runtimeProfileKey,
        symbolOverride: deploymentDetail.symbolOverride ?? null,
        ...(deploymentDetail.packageType === 'ML_STRATEGY_PACKAGE'
          ? { expectedDeploymentVersion: deploymentDetail.deploymentVersion }
          : { runtimeOverride: deploymentDetail.runtimeOverride ?? {} })
      });
      setDeploymentDetail(updated);
      setSelectedDeploymentId(updated.deploymentId);
      setFeedback(`已更新 ${formatDeploymentLabel(updated)} 到 ${updated.versionLabel}。`);
      setDeployments((current) => current.map((item) => (
        item.deploymentId === updated.deploymentId ? updated : item
      )));
      await refreshOverview(token, { includePerformance: false });
      void fetchSpecRiskEESummary(token, updated.deploymentId)
        .then((runtimeRules) => {
          setRiskEESummary(runtimeRules);
          setRiskEEValidation(runtimeRules.validation);
        })
        .catch((nextError) => {
          setError(nextError instanceof Error ? nextError.message : l('Failed to refresh Risk/EE summary', '刷新 Risk/EE 摘要失败'));
        });
      void refreshPerformanceSummary(token).catch((nextError) => {
        setError(nextError instanceof Error ? nextError.message : l('Failed to refresh SPEC Runtime performance', '刷新 SPEC Runtime performance 失败'));
      });
    } catch (nextError) {
      const message = formatLocalSpecRequestError(nextError, l('Failed to update deployment', '更新 deployment 失败'));
      dispatch(addToast({
        title: l('Failed to update deployment', '更新 deployment 失败'),
        message,
        variant: 'error',
        duration: 15000,
        statusCode: nextError instanceof SpecApiError ? nextError.status : undefined,
        preventDuplicates: true
      }));
    } finally {
      setBusyAction(null);
    }
  };

  const openRiskEEEditor = (kind: RiskEEEditorKind) => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    if (!riskEESummary || !riskEESummary.validation.ok) {
      return;
    }
    setRiskEEEditorKind(kind);
    setRiskEEEditorDraft(JSON.parse(JSON.stringify(riskEESummary.editable)) as SpecRiskEEEditablePayload);
    setRiskEEValidation(riskEESummary.validation);
    setActiveModal('risk-ee');
    if (deploymentDetail) {
      setSearchParams({ deploymentId: String(deploymentDetail.deploymentId), panel: 'risk-ee' });
    }
  };

  const handleApplyRiskEEEditor = async () => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    if (!token || !deploymentDetail || !riskEEEditorDraft) {
      return;
    }
    setBusyAction('apply-risk-ee');
    setError(null);
    setFeedback(null);
    try {
      const response = await applySpecRiskEEEditable(token, deploymentDetail.deploymentId, {
        kind: riskEEEditorKind,
        editable: riskEEEditorDraft,
        note: `Updated ${riskEEEditorKind.toUpperCase()} from /spec-runtime`
      });
      setDeploymentDetail(response.deployment);
      setRiskEESummary(response.summary);
      setRiskEEValidation(response.summary.validation);
      setFeedback(l(`Risk / EE overlay saved to deployment v${response.deployment.deploymentVersion}.`, `Risk / EE overlay 已写入 deployment v${response.deployment.deploymentVersion}。`));
      await refreshOverview(token);
      setActiveModal(null);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Failed to save Risk / EE overlay', '保存 Risk / EE overlay 失败'));
    } finally {
      setBusyAction(null);
    }
  };

  if (!token) {
    return <LoadingIndicator message={l('Checking sign-in status...', '正在检查登录状态...')} />;
  }

  if (loading && packages.length === 0 && deployments.length === 0) {
    return <LoadingIndicator message={l('Loading SPEC Runtime...', '正在加载 SPEC Runtime...')} />;
  }

  if (error && packages.length === 0 && deployments.length === 0) {
    return <RouteError status={500} message={error} />;
  }

  return (
    <div className={`${pageStyles.page} ${styles.runtimeRoot}`}>
      <PageHeader
        title={l("Strategy Management", "策略管理")}
        description={l("Manage local packages, deployments and runtime settings.", "管理本地策略包、部署与运行设置。") }
      />

      <div className={styles.page}>
        <section className={styles.panel}>
          <div className={styles.statsRow}>
            <div className={styles.statItem}>
              <div className={styles.statLabel}>{l('Strategy definitions','策略定义')}</div>
              <div className={styles.statValue}>{runtimeSummary?.packageCount ?? packages.length}</div>
            </div>
            <div className={styles.statItem}>
              <div className={styles.statLabel}>{l('Instances','策略实例')}</div>
              <div className={styles.statValue}>{runtimeSummary?.deploymentCount ?? deployments.length}</div>
            </div>
            <div className={styles.statItem}>
              <div className={styles.statLabel}>{l('Active','运行中')}</div>
              <div className={styles.statValue}>{activeDeploymentCount}</div>
            </div>
          </div>
        </section>

        <div className={styles.layout}>
          <aside className={styles.sidebar}>
            <section className={`${styles.panel} ${styles.panelTight} ${styles.specListPanel}`}>
              <div className={styles.segmentedBar}>
                <button
                  type="button"
                  className={`${styles.segmentedButton} ${sidebarMode === 'local' ? styles.segmentedButtonActive : ''}`}
                  onClick={() => setSidebarMode('local')}
                >
                  {l('Local strategies', '本地策略')}
                </button>
                <button
                  type="button"
                  className={`${styles.segmentedButton} ${sidebarMode === 'cloud' ? styles.segmentedButtonActive : ''}`}
                  onClick={() => setSidebarMode('cloud')}
                >
                  {l('Import from Studio', 'Studio 导入')}
                </button>
              </div>

              {sidebarMode === 'local' ? (
                <>
                  <div className={styles.sectionHeader}>
                    <div>
                      <h2 className={styles.sectionTitle}>{l('Strategy definitions', '策略定义')}</h2>
                      <p className={styles.sectionHint}>{l('Select a package to view its name, description, current version, and details.', '显示名称、描述和当前版本，先选中再看右侧详情。')}</p>
                    </div>
                    <button type="button" className={styles.iconActionButton} onClick={() => openMutationModal('create')} aria-label="New SPEC">
                      +
                    </button>
                  </div>
                  <div className={styles.toolbar} role="tablist" aria-label={l('Strategy types','策略类型')}>
                    {([['all',l('All','全部')],['studio',l('Studio imported','Studio 导入')],['ordinary',l('Local general','本地普通')],['screener',l('Screener dedicated','Screener 专用')]] as const).map(([key,label])=><button key={key} type="button" role="tab" aria-selected={strategyType===key} className={strategyType===key?styles.primaryButton:styles.secondaryButton} onClick={()=>setStrategyType(key)}>{label}</button>)}
                  </div>
                  <div className={styles.list} onScroll={(event) => handleSpecListScroll(event, 'local')}>
                    {visiblePackages.map((item) => (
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
                        <span className={styles.listDescription}>{item.description || l('No description provided', '未提供描述')}</span>
                        <span className={styles.listMeta}>
                          {item.packageType === 'ML_STRATEGY_PACKAGE' ? 'ML Strategy · ' : ''}
                          {l('Version', '版本')} {formatObjectVersion(item.latestVersionNo)}
                        </span>
                      </button>
                    ))}
                    {filteredPackages.length === 0 ? (
                      <div className={styles.cloudAuthNotice}>
                        <div>
                          {l(
                            'No strategies match this category. Browse Studio strategies or create a local strategy with Copilot.',
                            '该分类下暂无策略。可以浏览 Studio 策略，或通过 Copilot 创建本地策略。',
                          )}
                        </div>
                        <button
                          type="button"
                          className={styles.secondaryButton}
                          onClick={() => setSidebarMode('cloud')}
                        >
                          {l('Browse Studio strategies', '浏览 Studio 策略')}
                        </button>
                      </div>
                    ) : null}
                    {localSpecsHasMore ? (
                      <div className={styles.listPagerHint}>{l(`Showing ${visiblePackages.length} / ${packages.length}. Scroll to load more.`, `已显示 ${visiblePackages.length} / ${packages.length}，滚动到底加载下一页。`)}</div>
                    ) : packages.length > SPEC_LIST_PAGE_SIZE ? (
                      <div className={styles.listPagerHint}>{l(`Showing all ${packages.length}.`, `已显示全部 ${packages.length} 条。`)}</div>
                    ) : null}
                  </div>
                </>
              ) : (
                <>
                  <div className={styles.sectionHeader}>
                    <div>
                      <h2 className={styles.sectionTitle}>{l('Import from Studio', 'Studio 导入')}</h2>
                      <p className={styles.sectionHint}>{l('Import directly from Cloud Studio into the local SPEC library.', '从云端studio直接导入到本地 SPEC 库。')}</p>
                    </div>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => {
                        setCloudWorkflowsLoaded(false);
                        if (token) {
                          void refreshCloudWorkflows(token).catch((nextError) => {
                            handleCloudWorkflowLoadError(nextError, l('Failed to refresh cloud workflows', '刷新云端 workflows 失败'));
                          });
                        }
                      }}
                    >
                      Refresh
                    </button>
                  </div>
                  <div className={styles.list} onScroll={(event) => handleSpecListScroll(event, 'cloud')}>
                    {cloudWorkflowsError ? (
                      <div className={styles.cloudAuthNotice}>
                        <div>{cloudWorkflowsError}</div>
                        {cloudLoginRequired ? (
                          <button
                            type="button"
                            className={styles.secondaryButton}
                            onClick={handleOpenCloudLogin}
                          >
                            {l('Sign In to Cloud Platform', '登录云平台')}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                    {visibleCloudWorkflows.map((item) => (
                      <div key={item.workflowId} className={styles.cloudCard}>
                        <div className={styles.cloudCardBody}>
                          <div className={styles.cloudTitleRow}>
                            <span className={styles.listTitle}>{item.name}</span>
                            <span className={styles.statusPill} data-status={item.status??'draft'}>{item.status ?? 'draft'}</span>
                          </div>
                          {item.description ? <div className={styles.listDescription}>{item.description}</div> : null}
                          <div className={styles.listMeta}>
                            {item.boundStrategyName ?? item.boundStrategyId
                              ? `${item.boundStrategyName ?? item.boundStrategyId} · ${formatDateTime(item.updatedAt)}`
                              : formatDateTime(item.updatedAt)}
                          </div>
                          {item.adapterCompatibility?.requiresSymbolChange ? (
                            <div className={styles.listMeta}>
                              {l(
                                `The current adapter ${item.adapterCompatibility.adapterId} does not support all declared workflow asset classes (${item.adapterCompatibility.requestedAssetClasses.join(', ')}). Review symbols before deployment.`,
                                `当前交易接口 ${item.adapterCompatibility.adapterId} 不支持该 workflow 声明的全部交易对象（${item.adapterCompatibility.requestedAssetClasses.join('、')}），部署前需检查 symbol。`,
                              )}
                            </div>
                          ) : null}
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
                    {!cloudWorkflowsError && cloudWorkflows.length === 0 ? <div className={styles.empty}>{l('No cloud workflows are available to import.', '当前没有可导入的云端 workflows。')}</div> : null}
                    {!cloudWorkflowsError && cloudSpecsHasMore ? (
                      <div className={styles.listPagerHint}>{l(`Showing ${visibleCloudWorkflows.length} / ${cloudWorkflows.length}. Scroll to load more.`, `已显示 ${visibleCloudWorkflows.length} / ${cloudWorkflows.length}，滚动到底加载下一页。`)}</div>
                    ) : !cloudWorkflowsError && cloudWorkflows.length > SPEC_LIST_PAGE_SIZE ? (
                      <div className={styles.listPagerHint}>{l(`Showing all ${cloudWorkflows.length}.`, `已显示全部 ${cloudWorkflows.length} 条。`)}</div>
                    ) : null}
                  </div>
                </>
              )}
            </section>

          </aside>

          <main className={styles.main}>
            <section className={styles.panel}>
              <div className={styles.sectionHeader}>
                <div>
                  <h2 className={styles.sectionTitle}>{l('Strategy details', '策略详情')}</h2>
                  <p className={styles.sectionHint}>{l('The right pane shows the selected SPEC. Use dialogs to edit it or create deployments.', '右侧只展示当前选中的 SPEC 信息；编辑和创建 deployment 统一走弹窗。')}</p>
                </div>
                {selectedPackage ? (
                  <div className={styles.toolbar}>
                    {packageDetail?.package.usage==='SCREENER' ? <><Link className={styles.primaryButton} to="/screeners">{l('Manage Screener bindings','管理 Screener 绑定')}</Link><Link className={styles.secondaryButton} to="/reports">{l('Combination backtests','交易组合回测')}</Link></> : packageDetail?.package.latestVersionId ? (
                      <button
                        type="button"
                        className={`${styles.primaryButton} ${packageDeployments.length > 0 ? styles.createDeploymentButtonExisting : ''}`}
                        onClick={() => openMutationModal('deployment')}
                      >
                        Create Deployment
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={`${styles.secondaryButton} ${styles.dangerButton}`}
                      onClick={() => openMutationModal('delete-all-deployments')}
                      disabled={!isAdmin || Boolean(busyAction) || packageDeployments.length === 0}
                    >
                      {deleteAllProgress
                        ? l(`Deleting deployments… ${deleteAllProgress}`, `正在删除 deployment… ${deleteAllProgress}`)
                        : l('Delete all deployments', '删除全部 deployment')}
                    </button>
                    <button
                      type="button"
                      className={`${styles.secondaryButton} ${styles.dangerButton}`}
                      onClick={() => openMutationModal('delete-spec')}
                      disabled={busyAction === 'delete-spec'}
                    >
                      Delete
                    </button>
                  </div>
                ) : null}
              </div>

              {selectedPackage && packageDetail ? (
                <div className={styles.stack}>
                  <div className={styles.detailHero}>
                    <div>
                      <h3 className={styles.detailTitle}>{selectedPackage.name}</h3>
                      <p className={styles.detailDescription}>{selectedPackage.description || l('No SPEC description provided.', '未提供 SPEC 描述。')}</p>
                    </div>
                    <div className={styles.heroMeta}>
                      {packageDetail.agentStrategy ? (
                        <span className={styles.statusPill}>Agent Strategy</span>
                      ) : null}
                      {selectedPackage.packageType === 'ML_STRATEGY_PACKAGE' ? (
                        <span className={styles.statusPill}>ML Strategy</span>
                      ) : null}
                      <span className={styles.statusPill} data-status={selectedPackage.lifecycleStatus}>{selectedPackage.lifecycleStatus}</span>
                      <span className={styles.inlineMeta}>{l('Current version', '当前版本')} {formatPackageCurrentVersionLabel(packageDetail.package)}</span>
                    </div>
                  </div>

                  {packageDetail.agentStrategy ? (
                    <div className={localLlmProvider?.configured ? styles.feedbackSuccess : styles.feedbackError}>
                      {localLlmProvider?.configured
                        ? l(
                            `AI Provider ready: ${localLlmProvider.name} / ${localLlmProvider.model}`,
                            `AI Provider 已就绪：${localLlmProvider.name} / ${localLlmProvider.model}`
                          )
                        : isAdmin
                          ? l(
                              'AI Provider is not ready. Configure it from Dashboard → SPEC Strategies → AI Provider; credentials are not stored in this deployment.',
                              'AI Provider 尚未就绪。请前往 Dashboard → SPEC 策略列表 → AI Provider 配置；凭证不会保存在 deployment 中。'
                            )
                          : l('Agent Strategy deployment requires an administrator.', 'Agent Strategy 部署仅限管理员。')}
                    </div>
                  ) : null}

                  <div className={styles.metaList}>
                    <div className={styles.metaRow}><span className={styles.metaKey}>Updated</span><span>{formatDateTime(selectedPackage.updatedAt)}</span></div>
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
                            <span className={styles.metaKey}>
                              {formatUpdateVersionLabel(item)}
                            </span>
                            <div className={item.error || item.upgradeGuidance ? styles.updateDiagnosticError : undefined}>
                              {formatUpdateDiagnostics(item)}
                              {item.upgradeGuidance ? (
                                <ol>
                                  {item.upgradeGuidance.steps.map((step) => (
                                    <li key={step.stepId}>
                                      <strong>{l(step.title, step.titleZh)}</strong>
                                      {' — '}
                                      {l(step.description, step.descriptionZh)}
                                    </li>
                                  ))}
                                </ol>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  ) : null}
                </div>
              ) : (
                <div className={styles.empty}>{l('Select a local SPEC on the left to view its details.', '先从左侧选择一个本地 SPEC，再查看详情。')}</div>
              )}
            </section>

            <section className={styles.panel}>
              <div className={styles.sectionHeader}>
                <div>
                  <h2 className={styles.sectionTitle}>{l("Deployments", "部署")}</h2>
                  <p className={styles.sectionHint}>{l('Only deployments for the current SPEC are shown. Switch tabs to inspect different instances.', '只显示当前 SPEC 对应的 deployment；切换标签页即可查看不同实例。')}</p>
                </div>
                <div className={styles.toolbar}>
                  {deploymentDetail?.packageType === 'ML_STRATEGY_PACKAGE' ? (
                    <button
                      type="button"
                      className={styles.primaryButton}
                      onClick={() => setActiveModal('ml-detail')}
                    >
                      {l('Open ML details', '打开 ML 详情')}
                    </button>
                  ) : null}
                  {deploymentNeedsUpdate ? (
                    <button
                      type="button"
                      className={styles.primaryButton}
                      onClick={() => void handleUpdateSelectedDeployment()}
                      disabled={Boolean(busyAction)}
                    >
                      Update Deployment
                    </button>
                  ) : null}
                  {deploymentDetail ? (
                    <button
                      type="button"
                      className={`${styles.secondaryButton} ${styles.dangerButton}`}
                      onClick={() => openMutationModal('delete-deployment')}
                      disabled={Boolean(busyAction)}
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
                        disabled={Boolean(busyAction)}
                      >
                        Stop
                      </button>
                    ) : deploymentDetail.status === 'starting' ? (
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        disabled
                      >
                        {l('Warming history…', '正在加载历史数据…')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        onClick={() => void handleTransitionDeployment('start')}
                        disabled={Boolean(busyAction)}
                      >
                        Start
                      </button>
                    )
                  ) : null}
                </div>
              </div>

              {packageDeployments.length > 0 ? (
                <div className={styles.stack}>
                  <div className={styles.deploymentTable}><table className={styles.table}><thead><tr><th>{l('Name / ID', '名称 / ID')}</th><th>{l('Package version', '策略包版本')}</th><th>{l('Deployment version', '部署版本')}</th><th>{l('Status', '状态')}</th><th>{l('Actions', '操作')}</th></tr></thead><tbody>{packageDeployments.map(item => <tr key={item.deploymentId} data-selected={item.deploymentId === selectedDeploymentId}><td><button type="button" className={styles.linkButton} onClick={() => setSelectedDeploymentId(item.deploymentId)}>{formatDeploymentLabel(item)}</button></td><td>{formatSpecVersionLabel(item)}</td><td>{formatObjectVersion(item.deploymentVersion)}</td><td>{item.status}</td><td><button type="button" className={styles.linkButton} onClick={() => setSelectedDeploymentId(item.deploymentId)}>{l('Details', '详情')}</button></td></tr>)}</tbody></table></div>
                  {deploymentDetail ? (
                    <div className={styles.stack}>
                      {runtimeBlockingError ? (
                        <div className={styles.runtimeBlockingError} role="alert">
                          <strong>{l('Deployment runtime blocked', 'Deployment 运行已阻塞')}</strong>
                          <span>{l(runtimeBlockingError.message, runtimeBlockingError.messageZh || runtimeBlockingError.message)}</span>
                          {runtimeBlockingError.detail ? <span>{runtimeBlockingError.detail}</span> : null}
                          <span>
                            {l(runtimeBlockingError.guidance, runtimeBlockingError.guidanceZh || runtimeBlockingError.guidance)}
                          </span>
                          <small>
                            {runtimeBlockingError.code}
                            {runtimeBlockingError.occurredAt ? ` · ${formatDateTime(runtimeBlockingError.occurredAt)}` : ''}
                          </small>
                        </div>
                      ) : null}
                      <DeploymentTradingSettings deployment={deploymentDetail} />
                      <section className={styles.runtimeRulesGrid} id="risk-ee">
                        <article className={styles.runtimeRuleCard}>
                          <div className={styles.runtimeRuleHeader}>
                            <div>
                              <h3 className={styles.sectionTitle}>Risk</h3>
                              <p className={styles.sectionHint}>{riskEESummary?.display?.risk?.status ?? 'base spec'}</p>
                            </div>
                            <button type="button" className={styles.secondaryButton} onClick={() => openRiskEEEditor('risk')} disabled={!riskEESummary?.validation.ok}>
                              Edit Risk
                            </button>
                          </div>
                          <div className={styles.runtimeRuleList}>
                            {(riskEESummary?.display?.risk?.lines ?? []).map((line) => (
                              <span key={line}>{line}</span>
                            ))}
                          </div>
                        </article>
                        <article className={styles.runtimeRuleCard}>
                          <div className={styles.runtimeRuleHeader}>
                            <div>
                              <h3 className={styles.sectionTitle}>Exit Engine</h3>
                              <p className={styles.sectionHint}>{riskEESummary?.display?.exitEngine?.status ?? 'missing'}</p>
                            </div>
                            <button type="button" className={styles.secondaryButton} onClick={() => openRiskEEEditor('ee')} disabled={!riskEESummary?.validation.ok}>
                              Edit EE
                            </button>
                          </div>
                          <div className={styles.runtimeRuleList}>
                            {(riskEESummary?.display?.exitEngine?.lines ?? []).map((line) => (
                              <span key={line}>{line}</span>
                            ))}
                          </div>
                        </article>
                        <article className={styles.runtimeRuleCard}>
                          <h3 className={styles.sectionTitle}>{l('Execution', '执行方式')}</h3>
                          <p className={styles.sectionHint}>{l('Inherits local global settings and matching account / asset order settings. Manage defaults in Configuration and Broker Accounts.', '继承本地全局及匹配的账户、资产订单设置。默认值在 Configuration 和 Broker Accounts 中管理。')}</p>
                        </article>
                      </section>
                      {riskEESummary?.upgradeGuidance ? <section className={styles.subPanel} role="status">
                        <h3 className={styles.sectionTitle}>{l(riskEESummary.upgradeGuidance.message, riskEESummary.upgradeGuidance.messageZh)}</h3>
                        <ol>{riskEESummary.upgradeGuidance.steps.map(step => <li key={step.stepId}>
                          <strong>{l(step.title, step.titleZh)}</strong>: {l(step.description, step.descriptionZh)}
                        </li>)}</ol>
                      </section> : null}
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
                            <p className={styles.sectionHint}>Baseline settings for this SPEC deployment. Period reports are generated from /reports.</p>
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
                          <button type="button" className={styles.secondaryButton} onClick={() => setBaselineEditorOpen(true)}>{l('Edit runtime baseline', '编辑运行基线')}</button>
                        </div>
                      </section>
                      <div className={styles.detailGrid}>
                        <div className={styles.detailColumn}>
                          <div className={styles.metaList}>
                            <div className={styles.metaRow}><span className={styles.metaKey}>Deployment</span><span>{formatDeploymentLabel(deploymentDetail)}</span></div>
                            <div className={styles.metaRow}><span className={styles.metaKey}>Deployment Version</span><span>{formatObjectVersion(deploymentDetail.deploymentVersion)}</span></div>
                            <div className={styles.metaRow}><span className={styles.metaKey}>Package Version</span><span>{formatSpecVersionLabel(deploymentDetail)}</span></div>
                            <div className={styles.metaRow}><span className={styles.metaKey}>Runtime</span><span>{formatRuntimeProfileLabel(deploymentDetail.runtimeProfileKey)}</span></div>
                            <div className={styles.metaRow}><span className={styles.metaKey}>Status</span><span><span className={styles.statusPill} data-status={deploymentDetail.status}>{deploymentDetail.status}</span></span></div>
                            <div className={styles.metaRow}><span className={styles.metaKey}>Created</span><span>{formatDateTime(deploymentDetail.createdAt)}</span></div>
                            <div className={styles.metaRow}><span className={styles.metaKey}>Started</span><span>{formatDateTime(deploymentDetail.startedAt)}</span></div>
                            <div className={styles.metaRow}><span className={styles.metaKey}>Stopped</span><span>{formatDateTime(deploymentDetail.stoppedAt)}</span></div>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className={styles.empty}>{l('Select a deployment to view runtime details.', '选择一个 deployment 查看运行详情。')}</div>
                  )}
                </div>
              ) : selectedPackage ? (
                <div className={styles.empty}>{l('This SPEC has no deployments. Create one above.', '当前 SPEC 还没有 deployment，请先在上方创建。')}</div>
              ) : (
                <div className={styles.empty}>{l('Select a local SPEC on the left to view deployments.', '先从左侧选择一个本地 SPEC，再查看 deployment。')}</div>
              )}
            </section>
          </main>
        </div>
      </div>

      <Modal open={baselineEditorOpen} onClose={() => setBaselineEditorOpen(false)} title={l('Runtime baseline', '运行基线')} subtitle={l('Changes are saved only when you choose Save Baseline.', '仅在点击保存运行基线后提交修改。')} size="lg">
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
      </Modal>

      <Modal
        open={activeModal === 'delete-spec'}
        onClose={closeModal}
        title={l('Delete SPEC', '删除 SPEC')}
        subtitle={l('This action cannot be undone.', '此操作无法撤销。')}
        size="md"
      >
        <div className={styles.confirmDialog}>
          <p>
            {selectedPackage
              ? l(
                  `Delete SPEC “${selectedPackage.name}”? This also deletes all versions, related deployments, and runtime events.`,
                  `确认删除 SPEC “${selectedPackage.name}” 吗？这会同时删除它的所有版本、关联 deployment 和 runtime events。`
                )
              : null}
          </p>
          <div className={styles.confirmActions}>
            <button type="button" className={styles.secondaryButton} onClick={closeModal}>
              {l('Cancel', '取消')}
            </button>
            <button
              type="button"
              autoFocus
              className={`${styles.secondaryButton} ${styles.dangerButton}`}
              onClick={() => {
                closeModal();
                void handleDeleteSelectedPackage();
              }}
              disabled={busyAction === 'delete-spec'}
            >
              {l('Delete', '删除')}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={activeModal === 'delete-deployment'}
        onClose={closeModal}
        title={l('Delete deployment', '删除 deployment')}
        subtitle={l('This action cannot be undone.', '此操作无法撤销。')}
        size="md"
      >
        <div className={styles.confirmDialog}>
          <p>
            {deploymentDetail
              ? l(
                  `Delete deployment #${deploymentDetail.deploymentId}? This also deletes its related runtime events.`,
                  `确认删除 deployment #${deploymentDetail.deploymentId} 吗？这会删除该 deployment 及其关联 runtime events。`
                )
              : null}
          </p>
          <div className={styles.confirmActions}>
            <button type="button" className={styles.secondaryButton} onClick={closeModal}>
              {l('Cancel', '取消')}
            </button>
            <button
              type="button"
              autoFocus
              className={`${styles.secondaryButton} ${styles.dangerButton}`}
              onClick={() => {
                closeModal();
                void handleDeleteSelectedDeployment();
              }}
              disabled={busyAction === 'delete-deployment'}
            >
              {l('Delete', '删除')}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={activeModal === 'delete-all-deployments'}
        onClose={closeModal}
        title={l('Delete all deployments', '删除全部 deployment')}
        subtitle={l('This action cannot be undone.', '此操作无法撤销。')}
        size="md"
      >
        <div className={styles.confirmDialog}>
          <p>{l(
            `Delete all ${deleteAllTargets.length} deployments for SPEC “${deleteAllPackage?.name}”? Running deployments will be stopped and their runtime events deleted. The SPEC package and its versions will be kept.`,
            `确认删除 SPEC “${deleteAllPackage?.name}” 下的全部 ${deleteAllTargets.length} 个 deployment 吗？运行中的 deployment 会先停止，关联 runtime events 会被删除。该 SPEC 包和版本将保留。`
          )}</p>
          <div className={styles.confirmActions}>
            <button type="button" className={styles.secondaryButton} onClick={closeModal}>
              {l('Cancel', '取消')}
            </button>
            <button
              type="button"
              autoFocus
              className={`${styles.secondaryButton} ${styles.dangerButton}`}
              onClick={() => void handleDeleteAllDeployments()}
              disabled={Boolean(busyAction) || deleteAllTargets.length === 0}
            >
              {l('Delete', '删除')}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={activeModal === 'create'}
        onClose={closeModal}
        title="Create SPEC"
        subtitle={l('Create a local SPEC package.', '新建本地 SPEC package。')}
        size="lg"
      >
        <div className={styles.stack}>
          <div className={styles.fieldRow}>
            <input className={styles.input} value={createForm.packageKey} onChange={(event) => setCreateForm((current) => ({ ...current, packageKey: event.target.value }))} placeholder="package key" />
            <input className={styles.input} value={createForm.versionLabel} onChange={(event) => setCreateForm((current) => ({ ...current, versionLabel: event.target.value }))} placeholder="version label" />
          </div>
          {packageDetail?.agentStrategy ? (
            <div className={localLlmProvider?.configured ? styles.feedbackSuccess : styles.feedbackError}>
              {localLlmProvider?.configured
                ? l(
                    `Provider preflight passed: ${localLlmProvider.name} / ${localLlmProvider.model}`,
                    `Provider 预检通过：${localLlmProvider.name} / ${localLlmProvider.model}`
                  )
                : l(
                    'Provider preflight failed. Close this dialog and configure AI Provider from Dashboard → SPEC Strategies.',
                    'Provider 预检失败。请关闭弹窗并从 Dashboard → SPEC 策略列表配置 AI Provider。'
                  )}
            </div>
          ) : null}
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
        open={activeModal === 'import'}
        onClose={closeModal}
        title="Import SPEC Bundle"
        subtitle={l('Import a user-created strategy or verify a signed release. Import does not start trading.', '导入自建策略或验证签名发布包。导入不会启动交易。')}
        size="lg"
      >
        <div className={styles.stack}>
          <label className={styles.fieldRow}>
            <span>{l('Package source', '策略包来源')}</span>
            <select className={styles.input} value={importSource} aria-describedby="import-source-help"
              onChange={(event) => setImportSource(event.target.value as 'manual_upload' | 'local_user')}>
              <option value="local_user">{l('User-created strategy', '用户自建策略')}</option>
              <option value="manual_upload">{l('Signed release package', '签名发布包')}</option>
            </select>
          </label>
          <p id="import-source-help" className={styles.fieldHint}>{l(
            'User-created packages keep structural, hash and runtime checks and are marked LOCAL_USER. Signed releases retain signature verification. Neither path deploys a strategy automatically.',
            '自建包仍校验结构、哈希和运行能力，并标记为 LOCAL_USER；签名发布包继续验证签名。两种导入均不会自动部署策略。'
          )}</p>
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
            {importBundleFile ? l(`File to upload: ${importBundleFile.name}`, `将上传文件：${importBundleFile.name}`) : l('If no file is selected, import the JSON text below.', '未选择文件时，使用下方 JSON 文本导入。')}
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
        subtitle={selectedPackage ? l(`Create a new #ID deployment for ${selectedPackage.name}.`, `将为 ${selectedPackage.name} 自动创建新的 #ID deployment。`) : l('Create a local deployment from the current SPEC version.', '从当前 SPEC 版本创建本地 deployment。')}
        size="md"
      >
        <div className={styles.stack}>
          <div className={styles.fieldRow}>
            <div className={styles.fieldHint}>{l('Current version', '当前版本')} {selectedVersionLabel ?? formatObjectVersion(packageDetail?.package.latestVersionNo)}</div>
            <div className={styles.fieldHint}>{formatRuntimeProfileLabel(deploymentForm.runtimeProfileKey)}</div>
          </div>
          <div className={styles.fieldRow}>
            <input
              className={styles.input}
              value={deploymentForm.symbolOverride}
              onChange={(event) => setDeploymentForm((current) => ({ ...current, symbolOverride: event.target.value }))}
              placeholder="symbol override"
            />
            <div className={styles.fieldHint}>{l(`Runtime is fixed; the deployment will appear as ${selectedPackage ? `${selectedPackage.name} - #ID` : 'package name - #ID'}.`, `Runtime 固定；创建后会显示为 ${selectedPackage ? `${selectedPackage.name} - #ID` : 'package 名 - #ID'}。`)}</div>
          </div>
          {deploymentForm.symbolOverride.trim() ? (
            <div className={styles.fieldHint}>{l('A symbol override changes subscription and execution targets. After creating the deployment, review Risk / EE parameters in Runtime Rules for keep, scale, or manual edits.', 'Symbol override 会改变订阅与执行目标；创建 deployment 后请在 Runtime Rules 检查 Risk / EE 参数是否需要 keep / scale / manual edit。')}</div>
          ) : null}
          {selectedPackage?.packageType === 'ML_STRATEGY_PACKAGE' ? (
            <div className={styles.fieldHint}>
              {l(
                'ML deployments are created in SHADOW mode. Runtime identity, artifact hashes, and the container image digest come from the signed package and cannot be overridden here.',
                'ML deployment 固定以 SHADOW 模式创建；运行时标识、制品哈希和容器镜像摘要均来自签名策略包，不能在这里覆盖。'
              )}
            </div>
          ) : (
            <textarea
              className={styles.textarea}
              value={deploymentForm.runtimeOverride}
              onChange={(event) => setDeploymentForm((current) => ({ ...current, runtimeOverride: event.target.value }))}
              placeholder="runtime override JSON"
            />
          )}
          <div className={styles.buttonRow}>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={() => void handleCreateDeployment()}
              disabled={
                busyAction === 'create-deployment'
                || (packageDetail?.agentStrategy === true && (!isAdmin || localLlmProvider?.configured !== true))
              }
            >
              Create Deployment
            </button>
          </div>
        </div>
      </Modal>

      <MlSpecStrategyDetailModal
        open={activeModal === 'ml-detail'}
        onClose={closeModal}
        strategy={
          deploymentDetail?.packageType === 'ML_STRATEGY_PACKAGE'
            ? {
                deployment: deploymentDetail,
                displayName: deploymentDetail.packageName,
                symbol: deploymentDetail.symbolOverride || deploymentDetail.symbol || '—'
              }
            : null
        }
      />

      <Modal
        open={activeModal === 'risk-ee'}
        onClose={closeModal}
        title={riskEEEditorKind === 'risk' ? 'Edit Risk' : 'Edit Exit Engine'}
        subtitle={l('Update the deployment overlay with a structured form.', '通过结构化表单更新 deployment overlay。')}
        size="lg"
      >
        <div className={styles.stack}>
          <div className={styles.toolbar}>
            <button
              type="button"
              className={riskEEEditorKind === 'risk' ? styles.primaryButton : styles.secondaryButton}
              onClick={() => openRiskEEEditor('risk')}
              disabled={!riskEESummary?.validation.ok}
            >
              Risk
            </button>
            <button
              type="button"
              className={riskEEEditorKind === 'ee' ? styles.primaryButton : styles.secondaryButton}
              onClick={() => openRiskEEEditor('ee')}
              disabled={!riskEESummary?.validation.ok}
            >
              EE
            </button>
            <span className={styles.inlineMeta}>
              Source: {riskEESummary?.source ?? 'base_spec'} · deployment {deploymentDetail ? `#${deploymentDetail.deploymentId}` : '-'}
            </span>
          </div>

          {riskEEEditorDraft && <div className={styles.fieldRow}>
            <DeploymentRiskEEThresholdFields value={riskEEEditorDraft} section={riskEEEditorKind} onChange={setRiskEEEditorDraft} />
          </div>}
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
            <button type="button" className={styles.primaryButton} onClick={() => void handleApplyRiskEEEditor()} disabled={busyAction === 'apply-risk-ee' || !riskEEEditorDraft || invalidDeploymentThresholds(riskEEEditorDraft)}>
              Apply Overlay
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default SpecRuntimePage;

import { useCallback, useEffect, useMemo, useRef, useState, type UIEvent } from 'react';
import Modal from '@components/modals/Modal';
import PageHeader from './components/PageHeader';
import SimulationHistory from './components/SimulationHistory';
import layoutStyles from './PageLayout.module.css';
import styles from './SpecReportsPage.module.css';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { addToast } from '@store/slices/toastSlice';
import { buildDemoModeToast } from '@utils/demoMode';
import { fetchLlmLog, type LlmLogEntry } from '@services/llmApi';
import {
  fetchSpecRuntimePeriodReport,
  fetchSpecRuntimePeriodReports,
  fetchSpecRuntimeEvaluationReport,
  evaluateSpecRuntimeEvaluationReportWithLlm,
  evaluateSpecRuntimePeriodReportWithLlm,
  fetchSpecRuntimeReportCatalog,
  fetchSpecRuntimeEvaluationSettings,
  fetchSpecRuntimeReportTaskRuns,
  saveSpecRuntimeEvaluationReportManualLlmEvaluation,
  saveSpecRuntimeEvaluationSettings,
  saveSpecRuntimePeriodReportManualLlmEvaluation,
  type SpecRuntimeEvaluationReportSummary,
  type SpecRuntimeReportCatalogItem,
  type SpecRuntimeManualLlmEvaluationPayload,
  type SpecRuntimePeriodReportSummary,
  type SpecRuntimeEvaluationSettings,
  type SpecRuntimeReportTaskRun,
  type SpecRuntimeReportPeriod
} from '@services/specApi';
import i18n, { useTranslation } from '@i18n';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

const PERIODS: SpecRuntimeReportPeriod[] = ['daily', 'weekly', 'monthly'];
type ReportPeriodFilter = 'all' | SpecRuntimeReportPeriod;

type ScheduledReportDetail = {
  reportType?: string | null;
  reportId?: string | null;
  deploymentId?: number | null;
  periodType?: string | null;
  periodLabel?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  reportPath?: string | null;
  pagePath?: string | null;
  llmLogId?: string | null;
  llmStatus?: string | null;
};

type ManualEvaluationTarget =
  | { type: 'period'; reportId: string; periodType: string }
  | { type: 'evaluation'; reportId: string; periodType: string };

type ReportCatalogCategory = 'all' | 'spec_runtime' | 'spec_evaluation' | 'daily_execution_quality' | 'weekly_execution_trend' | 'monthly_execution_trend';

const DEFAULT_EVALUATION_SETTINGS: SpecRuntimeEvaluationSettings = {
  enabled: true,
  dailyReportTime: '01:00',
  weeklyReportDay: 'MON',
  monthlyReportDay: 'LAST_TRADING_DAY',
  llmEnabled: false,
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

const numberFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const pctFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1, style: 'percent' });

const asNumber = (value: unknown, fallback = 0): number => {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const asText = (value: unknown, fallback = '—'): string =>
  typeof value === 'string' && value.trim() ? value : fallback;

const asList = (value: unknown): Array<Record<string, unknown>> =>
  Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null && !Array.isArray(item)) : [];

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};

const formatStrategyVersions = (value: unknown): string => {
  const labels = asList(value)
    .map((item) => asText(item.versionLabel, item.versionId == null ? '' : `#${String(item.versionId)}`))
    .filter(Boolean);
  return labels.length ? labels.join(', ') : 'No traded Studio version recorded';
};

const asScheduledReportDetails = (details: Record<string, unknown>): ScheduledReportDetail[] =>
  asList(details.reports).map((item) => ({
    reportType: typeof item.reportType === 'string' ? item.reportType : null,
    reportId: typeof item.reportId === 'string' ? item.reportId : null,
    deploymentId: typeof item.deploymentId === 'number' ? item.deploymentId : null,
    periodType: typeof item.periodType === 'string' ? item.periodType : null,
    periodLabel: typeof item.periodLabel === 'string' ? item.periodLabel : null,
    periodStart: typeof item.periodStart === 'string' ? item.periodStart : null,
    periodEnd: typeof item.periodEnd === 'string' ? item.periodEnd : null,
    reportPath: typeof item.reportPath === 'string' ? item.reportPath : null,
    pagePath: typeof item.pagePath === 'string' ? item.pagePath : null,
    llmLogId: typeof item.llmLogId === 'string' ? item.llmLogId : null,
    llmStatus: typeof item.llmStatus === 'string' ? item.llmStatus : null
  }));

const formatJson = (value: unknown): string => JSON.stringify(value ?? {}, null, 2);

const normalizePeriod = (value: string | null): SpecRuntimeReportPeriod =>
  PERIODS.includes(value as SpecRuntimeReportPeriod) ? (value as SpecRuntimeReportPeriod) : 'daily';

const normalizePeriodFilter = (value: string | null): ReportPeriodFilter =>
  value === 'all' || !value ? 'all' : normalizePeriod(value);

const initialReportQuery = (): { periodType: ReportPeriodFilter; reportId: string | null } => {
  if (typeof window === 'undefined') {
    return { periodType: 'all', reportId: null };
  }
  const params = new URLSearchParams(window.location.search);
  return {
    periodType: normalizePeriodFilter(params.get('periodType') ?? params.get('period_type')),
    reportId: params.get('reportId') ?? params.get('report_id')
  };
};

const formatMoney = (value: unknown): string => {
  const parsed = asNumber(value);
  const sign = parsed < 0 ? '-' : '';
  return `${sign}$${numberFmt.format(Math.abs(parsed))}`;
};

const formatNumber = (value: unknown, fallback = '—'): string => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? numberFmt.format(parsed) : fallback;
};

const formatPct = (value: unknown): string => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? pctFmt.format(parsed) : '—';
};

const formatTime = (value?: string | null): string => {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return `${parsed.toLocaleDateString()} ${parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
};

const detailCount = (details: Record<string, unknown>, key: string): number => {
  const value = details[key];
  return Array.isArray(value) ? value.length : 0;
};

const metricTone = (value: unknown): string => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed === 0) return '';
  return parsed > 0 ? styles.positive : styles.negative;
};

const executionQualityFromReport = (item: SpecRuntimePeriodReportSummary | null): Record<string, unknown> =>
  asRecord(asRecord(item?.appendix).executionQuality);

const executionReportSection = (
  item: SpecRuntimePeriodReportSummary | null,
  category: SpecRuntimeReportCatalogItem['category'] | null
): Record<string, unknown> => {
  const quality = executionQualityFromReport(item);
  if (category === 'daily_execution_quality') return asRecord(quality.dailyReport);
  if (category === 'weekly_execution_trend') return asRecord(quality.weeklyTrendReport);
  if (category === 'monthly_execution_trend') return asRecord(quality.weeklyTrendReport);
  return {};
};

const executionSummary = (section: Record<string, unknown>): Record<string, unknown> =>
  asRecord(section.summary);

const executionRows = (section: Record<string, unknown>, key: string): Array<Record<string, unknown>> =>
  asList(section[key]);

const reportData = (item: SpecRuntimeEvaluationReportSummary | null): Record<string, unknown> =>
  asRecord(item?.report);

const reportPerformance = (item: SpecRuntimeEvaluationReportSummary | null): Record<string, unknown> =>
  asRecord(reportData(item).performance);

const reportDrift = (item: SpecRuntimeEvaluationReportSummary | null): Record<string, unknown> =>
  asRecord(reportData(item).drift);

const reportLlmEvaluation = (item: SpecRuntimeEvaluationReportSummary | null): Record<string, unknown> =>
  asRecord(reportData(item).llmEvaluation);

const reportManualActionSuggestions = (item: SpecRuntimeEvaluationReportSummary | null): unknown[] => {
  const llmActions = reportLlmEvaluation(item).manualActionSuggestions;
  if (Array.isArray(llmActions) && llmActions.length) {
    return llmActions;
  }
  const localActions = reportData(item).manualActionSuggestions;
  return Array.isArray(localActions) ? localActions : [];
};

const reportLlmStatus = (item: SpecRuntimeEvaluationReportSummary | null): string => {
  const status = item ? reportData(item).llmStatus : null;
  return typeof status === 'string' && status.trim() ? status : item?.llmLogId ? 'evaluated' : 'not_requested';
};

const reportLlmLabel = (statusValue: unknown): string => {
  const statusText = String(statusValue ?? '').trim();
  if (statusText === 'evaluated' || statusText === 'success') return 'LLM evaluated';
  if (statusText === 'not_requested' || !statusText) return 'LLM not requested';
  if (statusText.includes('failed') || statusText.includes('error')) return 'LLM failed';
  if (statusText.includes('parse')) return 'LLM parse issue';
  return `LLM ${statusText}`;
};

const isLlmFailureStatus = (statusValue: unknown): boolean => {
  const statusText = String(statusValue ?? '').trim().toLowerCase();
  return statusText.includes('failed') || statusText.includes('error') || statusText.includes('parse');
};

const isLlmEvaluationPending = (statusValue: unknown): boolean => {
  const statusText = String(statusValue ?? '').trim().toLowerCase();
  return statusText === 'evaluation_queued' || statusText === 'evaluation_running';
};

const recentOrders = (item: SpecRuntimeEvaluationReportSummary | null): Array<Record<string, unknown>> =>
  asList(reportPerformance(item).recentOrders);

const manualEvaluationTemplate = (periodType: string): string => JSON.stringify(
  {
    summary: '',
    ...(periodType === 'weekly' || periodType === 'monthly' ? { periodicPattern: '' } : {}),
    driftExplanation: '',
    riskWarnings: [],
    manualActionSuggestions: [],
    recommendation: 'observe',
    confidenceScore: 0.5
  },
  null,
  2
);

const parseManualEvaluation = (raw: string): SpecRuntimeManualLlmEvaluationPayload => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : l('Invalid JSON', 'JSON 格式无效'));
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(l('Enter a JSON object.', '请输入 JSON object。'));
  }
  const payload = parsed as Record<string, unknown>;
  const recommendations = new Set(['keep', 'pause', 'optimize', 'retire', 'observe']);
  if (typeof payload.summary !== 'string' || !payload.summary.trim()) {
    throw new Error(l('summary must be a non-empty string.', 'summary 必须是非空字符串。'));
  }
  if (typeof payload.recommendation !== 'string' || !recommendations.has(payload.recommendation)) {
    throw new Error(l('recommendation must be keep/pause/optimize/retire/observe.', 'recommendation 必须是 keep/pause/optimize/retire/observe。'));
  }
  if (typeof payload.confidenceScore !== 'number' || payload.confidenceScore < 0 || payload.confidenceScore > 1) {
    throw new Error(l('confidenceScore must be a number between 0 and 1.', 'confidenceScore 必须是 0 到 1 之间的数字。'));
  }
  const riskWarnings = payload.riskWarnings;
  const manualActionSuggestions = payload.manualActionSuggestions;
  if (!Array.isArray(riskWarnings) || !riskWarnings.every((item) => typeof item === 'string')) {
    throw new Error(l('riskWarnings must be an array of strings.', 'riskWarnings 必须是字符串数组。'));
  }
  if (!Array.isArray(manualActionSuggestions) || !manualActionSuggestions.every((item) => typeof item === 'string')) {
    throw new Error(l('manualActionSuggestions must be an array of strings.', 'manualActionSuggestions 必须是字符串数组。'));
  }
  return {
    summary: payload.summary.trim(),
    driftExplanation: typeof payload.driftExplanation === 'string' ? payload.driftExplanation : null,
    periodicPattern: typeof payload.periodicPattern === 'string' ? payload.periodicPattern : null,
    riskWarnings,
    manualActionSuggestions,
    recommendation: payload.recommendation as SpecRuntimeManualLlmEvaluationPayload['recommendation'],
    confidenceScore: payload.confidenceScore
  };
};

function MetricCard({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className={styles.metricCard}>
      <span className={styles.metricLabel}>{label}</span>
      <strong className={`${styles.metricValue} ${tone ?? ''}`}>{value}</strong>
    </div>
  );
}

function SpecReportsPage() {
  useTranslation();
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token);
  const demoMode = useAppSelector((state) => Boolean(state.system.info?.demoMode));
  const initialQuery = useMemo(() => initialReportQuery(), []);
  const preferredReportIdRef = useRef<string | null>(initialQuery.reportId);
  const [periodType, setPeriodType] = useState<ReportPeriodFilter>(initialQuery.periodType);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(initialQuery.reportId);
  const [report, setReport] = useState<SpecRuntimePeriodReportSummary | null>(null);
  const [llmEvaluatingReportId, setLlmEvaluatingReportId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<SpecRuntimeEvaluationSettings>(DEFAULT_EVALUATION_SETTINGS);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("history") === "simulation");
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<ReportCatalogCategory>('all');
  const [catalogItems, setCatalogItems] = useState<SpecRuntimeReportCatalogItem[]>([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [catalogStrategies, setCatalogStrategies] = useState<string[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogLoadingMore, setCatalogLoadingMore] = useState(false);
  const [strategyFilter, setStrategyFilter] = useState('all');
  const [selectedCatalogCategory, setSelectedCatalogCategory] = useState<SpecRuntimeReportCatalogItem['category']>('spec_runtime');
  const [taskRuns, setTaskRuns] = useState<SpecRuntimeReportTaskRun[]>([]);
  const [taskRunsLoading, setTaskRunsLoading] = useState(false);
  const [taskRunsModalOpen, setTaskRunsModalOpen] = useState(false);
  const [taskRunsPage, setTaskRunsPage] = useState(1);
  const [selectedLlmLogId, setSelectedLlmLogId] = useState<string | null>(null);
  const [llmLog, setLlmLog] = useState<LlmLogEntry | null>(null);
  const [llmLogLoading, setLlmLogLoading] = useState(false);
  const [llmLogError, setLlmLogError] = useState<string | null>(null);
  const [legacyReport, setLegacyReport] = useState<SpecRuntimeEvaluationReportSummary | null>(null);
  const [legacyReportLoading, setLegacyReportLoading] = useState(false);
  const [legacyReportError, setLegacyReportError] = useState<string | null>(null);
  const [manualEvaluationTarget, setManualEvaluationTarget] = useState<ManualEvaluationTarget | null>(null);
  const [manualEvaluationText, setManualEvaluationText] = useState('');
  const [manualEvaluationSaving, setManualEvaluationSaving] = useState(false);
  const [manualEvaluationError, setManualEvaluationError] = useState<string | null>(null);

  const loadReports = useCallback(async (preferredReportId?: string | null) => {
    if (!token) return;
    setError(null);
    try {
      const periodResponse = await fetchSpecRuntimePeriodReports(token, { limit: 100 });
      const nextReportId = preferredReportId ?? periodResponse.items[0]?.reportId ?? null;
      setSelectedReportId(nextReportId);
      if (nextReportId) {
        setReport(await fetchSpecRuntimePeriodReport(token, nextReportId));
      } else {
        setReport(null);
      }
    } catch (nextError) {
      const message = nextError instanceof Error ? nextError.message : l('Failed to load SPEC reports', '加载 SPEC reports 失败');
      setError(message);
      setReport(null);
    }
  }, [token]);

  useEffect(() => {
    const preferredReportId = preferredReportIdRef.current;
    preferredReportIdRef.current = null;
    void loadReports(preferredReportId);
  }, [loadReports]);

  const loadCatalog = useCallback(async (offset = 0) => {
    if (!token) return;
    if (offset === 0) {
      setCatalogLoading(true);
    } else {
      setCatalogLoadingMore(true);
    }
    try {
      const response = await fetchSpecRuntimeReportCatalog(token, {
        category: categoryFilter,
        periodType,
        strategy: strategyFilter,
        limit: 10,
        offset
      });
      setCatalogItems((current) => (offset === 0 ? response.items : [...current, ...response.items]));
      setCatalogTotal(response.total);
      setCatalogStrategies(response.strategies);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Failed to load report list', '加载 report list 失败'));
    } finally {
      setCatalogLoading(false);
      setCatalogLoadingMore(false);
    }
  }, [categoryFilter, periodType, strategyFilter, token]);

  useEffect(() => {
    void loadCatalog(0);
  }, [loadCatalog]);

  const handleReportListScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    if (catalogLoading || catalogLoadingMore || catalogItems.length >= catalogTotal) return;
    if (element.scrollTop + element.clientHeight >= element.scrollHeight - 24) {
      void loadCatalog(catalogItems.length);
    }
  }, [catalogItems.length, catalogLoading, catalogLoadingMore, catalogTotal, loadCatalog]);

  const loadTaskRuns = useCallback(async () => {
    if (!token) return;
    setTaskRunsLoading(true);
    try {
      const response = await fetchSpecRuntimeReportTaskRuns(token, { limit: 20 });
      setTaskRuns(response.items);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Failed to load scheduled runs', '加载 scheduled runs 失败'));
    } finally {
      setTaskRunsLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadTaskRuns();
  }, [loadTaskRuns]);

  const handleOpenTaskRuns = useCallback(() => {
    setTaskRunsModalOpen(true);
    setTaskRunsPage(1);
    void loadTaskRuns();
  }, [loadTaskRuns]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    setSettingsLoading(true);
    void fetchSpecRuntimeEvaluationSettings(token)
      .then((response) => {
        if (active) {
          setSettings(response.settings);
        }
      })
      .catch((nextError) => {
        if (active) {
          setError(nextError instanceof Error ? nextError.message : l('Failed to load report settings', '加载 report settings 失败'));
        }
      })
      .finally(() => {
        if (active) {
          setSettingsLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [token]);

  const handleSaveSettings = useCallback(async () => {
    if (demoMode) {
      dispatch(addToast(buildDemoModeToast()));
      return;
    }
    if (!token) return;
    setSettingsSaving(true);
    setError(null);
    try {
      const response = await saveSpecRuntimeEvaluationSettings(token, settings);
      setSettings(response.settings);
      setSettingsModalOpen(false);
      dispatch(addToast({ message: 'Report settings saved.', variant: 'success' }));
    } catch (nextError) {
      const message = nextError instanceof Error ? nextError.message : l('Failed to save report settings', '保存 report settings 失败');
      setError(message);
      dispatch(addToast({ message, variant: 'error' }));
    } finally {
      setSettingsSaving(false);
    }
  }, [demoMode, dispatch, settings, token]);

  const handleSelectReport = useCallback(async (reportId: string) => {
    if (!token || reportId === selectedReportId) return;
    setSelectedReportId(reportId);
    setError(null);
    try {
      setReport(await fetchSpecRuntimePeriodReport(token, reportId));
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Failed to load report details', '加载报告详情失败'));
    }
  }, [selectedReportId, token]);

  const handleSelectCatalogItem = useCallback(async (item: SpecRuntimeReportCatalogItem) => {
    setSelectedCatalogCategory(item.category);
    if (item.category === 'spec_evaluation') {
      if (!token) return;
      setSelectedReportId(item.reportId);
      setLegacyReport(null);
      setReport(null);
      setLegacyReportError(null);
      setLegacyReportLoading(true);
      try {
        setLegacyReport(await fetchSpecRuntimeEvaluationReport(token, item.reportId));
      } catch (nextError) {
        setLegacyReportError(nextError instanceof Error ? nextError.message : l('Failed to load report', '加载 report 失败'));
      } finally {
        setLegacyReportLoading(false);
      }
      return;
    }
    if (item.reportId === selectedReportId) {
      return;
    }
    setLegacyReport(null);
    setLegacyReportError(null);
    await handleSelectReport(item.reportId);
  }, [handleSelectReport, selectedReportId, token]);

  const updateReportUrl = useCallback((nextPeriod: string, reportId: string) => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    params.set('periodType', nextPeriod);
    params.set('reportId', reportId);
    window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`);
  }, []);

  const handleOpenScheduledReport = useCallback(async (item: ScheduledReportDetail) => {
    if (!token || !item.reportId) return;
    const detailPeriod = normalizePeriod(item.periodType ?? null);
    const detailType = item.reportType ?? (item.deploymentId != null ? 'evaluation' : 'period');
    if (detailType === 'period') {
      updateReportUrl(detailPeriod, item.reportId);
      setPeriodType(detailPeriod);
      setLegacyReport(null);
      setLegacyReportError(null);
      await loadReports(item.reportId);
      return;
    }
    setLegacyReport(null);
    setReport(null);
    setLegacyReportError(null);
    setLegacyReportLoading(true);
    try {
      setLegacyReport(await fetchSpecRuntimeEvaluationReport(token, item.reportId));
    } catch (nextError) {
      setLegacyReportError(nextError instanceof Error ? nextError.message : l('Failed to load report', '加载 report 失败'));
    } finally {
      setLegacyReportLoading(false);
    }
  }, [loadReports, token, updateReportUrl]);

  const handleOpenLlmLog = useCallback(async (logId: string) => {
    if (!token) return;
    setSelectedLlmLogId(logId);
    setLlmLog(null);
    setLlmLogError(null);
    setLlmLogLoading(true);
    try {
      setLlmLog(await fetchLlmLog(token, logId));
    } catch (nextError) {
      setLlmLogError(nextError instanceof Error ? nextError.message : l('Failed to load LLM log', '加载 LLM log 失败'));
    } finally {
      setLlmLogLoading(false);
    }
  }, [token]);

  const handleOpenManualEvaluation = useCallback((target: ManualEvaluationTarget) => {
    if (demoMode) {
      dispatch(addToast(buildDemoModeToast()));
      return;
    }
    setManualEvaluationTarget(target);
    setManualEvaluationText(manualEvaluationTemplate(target.periodType));
    setManualEvaluationError(null);
  }, [demoMode, dispatch]);

  const handleCloseManualEvaluation = useCallback(() => {
    if (manualEvaluationSaving) return;
    setManualEvaluationTarget(null);
    setManualEvaluationError(null);
  }, [manualEvaluationSaving]);

  const handleSaveManualEvaluation = useCallback(async () => {
    if (demoMode) {
      dispatch(addToast(buildDemoModeToast()));
      return;
    }
    if (!token || !manualEvaluationTarget) return;
    let payload: SpecRuntimeManualLlmEvaluationPayload;
    try {
      payload = parseManualEvaluation(manualEvaluationText);
    } catch (nextError) {
      setManualEvaluationError(nextError instanceof Error ? nextError.message : l('Invalid input format', '输入格式无效'));
      return;
    }
    setManualEvaluationSaving(true);
    setManualEvaluationError(null);
    try {
      if (manualEvaluationTarget.type === 'period') {
        const updated = await saveSpecRuntimePeriodReportManualLlmEvaluation(token, manualEvaluationTarget.reportId, payload);
        setReport(updated);
        void loadCatalog(0);
      } else {
        const updated = await saveSpecRuntimeEvaluationReportManualLlmEvaluation(token, manualEvaluationTarget.reportId, payload);
        setLegacyReport(updated);
      }
      setManualEvaluationTarget(null);
      dispatch(addToast({ message: 'Manual LLM evaluation saved.', variant: 'success' }));
    } catch (nextError) {
      const message = nextError instanceof Error ? nextError.message : l('Failed to save manual LLM evaluation', '保存手动 LLM evaluation 失败');
      setManualEvaluationError(message);
      dispatch(addToast({ message, variant: 'error' }));
    } finally {
      setManualEvaluationSaving(false);
    }
  }, [demoMode, dispatch, loadCatalog, manualEvaluationTarget, manualEvaluationText, token]);

  const handleEvaluateWithLlm = useCallback(async (target: ManualEvaluationTarget) => {
    if (demoMode) {
      dispatch(addToast(buildDemoModeToast()));
      return;
    }
    if (!token) return;
    setLlmEvaluatingReportId(target.reportId);
    setError(null);
    try {
      if (target.type === 'period') {
        const updated = await evaluateSpecRuntimePeriodReportWithLlm(token, target.reportId);
        setReport(updated);
        await loadCatalog(0);
      } else {
        setLegacyReport(await evaluateSpecRuntimeEvaluationReportWithLlm(token, target.reportId));
      }
      dispatch(addToast({ message: 'LLM evaluation queued.', variant: 'success' }));
    } catch (nextError) {
      const message = nextError instanceof Error ? nextError.message : l('Failed to evaluate report with LLM', 'LLM 评估报告失败');
      setError(message);
      dispatch(addToast({ message, variant: 'error' }));
    } finally {
      setLlmEvaluatingReportId(null);
    }
  }, [demoMode, dispatch, loadCatalog, token]);

  useEffect(() => {
    const reportId = report?.reportId;
    const statusValue = report?.llmStatus ?? report?.llmEvaluation?.status;
    if (!token || !reportId || !isLlmEvaluationPending(statusValue)) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = async () => {
      try {
        const updated = await fetchSpecRuntimePeriodReport(token, reportId);
        if (!active) return;
        setReport(updated);
        const nextStatus = updated.llmStatus ?? updated.llmEvaluation?.status;
        if (isLlmEvaluationPending(nextStatus)) {
          timer = setTimeout(() => void refresh(), 1500);
        } else {
          void loadCatalog(0);
        }
      } catch (nextError) {
        if (active) {
          setError(nextError instanceof Error ? nextError.message : l('Failed to refresh LLM evaluation', '刷新 LLM 评估失败'));
        }
      }
    };
    timer = setTimeout(() => void refresh(), 500);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [loadCatalog, report?.llmEvaluation?.status, report?.llmStatus, report?.reportId, token]);

  useEffect(() => {
    const reportId = legacyReport?.reportId;
    const statusValue = reportLlmStatus(legacyReport);
    if (!token || !reportId || !isLlmEvaluationPending(statusValue)) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = async () => {
      try {
        const updated = await fetchSpecRuntimeEvaluationReport(token, reportId);
        if (!active) return;
        setLegacyReport(updated);
        if (isLlmEvaluationPending(reportLlmStatus(updated))) {
          timer = setTimeout(() => void refresh(), 1500);
        } else {
          void loadCatalog(0);
        }
      } catch (nextError) {
        if (active) {
          setLegacyReportError(nextError instanceof Error ? nextError.message : l('Failed to refresh LLM evaluation', '刷新 LLM 评估失败'));
        }
      }
    };
    timer = setTimeout(() => void refresh(), 500);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [legacyReport, loadCatalog, token]);

  const overall = report?.overall ?? {};
  const comparison = report?.comparison ?? {};
  const localAnalysis = report?.localAnalysis ?? {};
  const llmEvaluation = report?.llmEvaluation ?? {};
  const strategies = useMemo(() => report?.strategies ?? [], [report?.strategies]);
  const selectedCatalogItem = useMemo(() => {
    const selectedId = `${selectedCatalogCategory}:${selectedReportId ?? ''}`;
    return catalogItems.find((item) => item.id === selectedId) ?? catalogItems.find((item) => item.reportId === selectedReportId) ?? null;
  }, [catalogItems, selectedCatalogCategory, selectedReportId]);
  const selectedExecutionSection = executionReportSection(report, selectedCatalogCategory);
  const selectedExecutionSummary = executionSummary(selectedExecutionSection);
  const showingExecutionReport = selectedCatalogCategory === 'daily_execution_quality' || selectedCatalogCategory === 'weekly_execution_trend' || selectedCatalogCategory === 'monthly_execution_trend';
  const taskRunsPageSize = 8;
  const taskRunsTotalPages = Math.max(1, Math.ceil(taskRuns.length / taskRunsPageSize));
  const taskRunsPageItems = taskRuns.slice((taskRunsPage - 1) * taskRunsPageSize, taskRunsPage * taskRunsPageSize);
  const findings = asList(localAnalysis.findings);
  const localWarnings = asList(localAnalysis.riskWarnings);
  const strengths = Array.isArray(llmEvaluation.strengths) ? llmEvaluation.strengths : [];
  const weaknesses = Array.isArray(llmEvaluation.weaknesses) ? llmEvaluation.weaknesses : [];
  const actionPlan = asList(llmEvaluation.actionPlan);
  const previousPeriod = typeof comparison.previousPeriod === 'object' && comparison.previousPeriod !== null
    ? comparison.previousPeriod as Record<string, unknown>
    : null;
  const dailyBreakdown = asList(comparison.dailyBreakdown);

  return (
    <div className={layoutStyles.page}>
      <PageHeader
        title="SPEC Runtime Reports"
        description={l('Standalone daily, weekly, and monthly SPEC paper performance reports with local analysis and LLM evaluation.', '独立的 daily / weekly / monthly SPEC paper performance report，包含本地绩效分析和 LLM evaluation。')}
      />

      <section className={styles.toolbarPanel}>
        <div className={styles.toolbarMeta}>
          <span>Scope: all running SPEC deployments</span>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.secondaryButton} onClick={() => setHistoryOpen(true)}>{l("Simulation History", "Simulation 历史证据")}</button>
          <button type="button" className={styles.secondaryButton} onClick={handleOpenTaskRuns} disabled={taskRunsLoading}>
            {taskRunsLoading ? 'Loading Runs...' : 'Scheduled Runs'}
          </button>
          <button type="button" className={styles.secondaryButton} onClick={() => setSettingsModalOpen(true)} disabled={settingsLoading}>
            Settings
          </button>
        </div>
      </section>

      <div className={styles.reportConsole}>
      <section className={`${styles.panel} ${styles.reportListPanel}`}>
        <div className={styles.panelHeader}>
          <div>
            <h3>Report List</h3>
            <span>Filter by category, period, and strategy; select one row to open details.</span>
          </div>
        </div>
        <div className={styles.reportFilters}>
          <label className={styles.filterField}>
            <span>Report category</span>
            <select className={styles.input} value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value as ReportCatalogCategory)}>
              <option value="all">All categories</option>
              <option value="spec_runtime">SPEC Runtime Performance</option>
              <option value="spec_evaluation">SPEC Evaluation Report</option>
              <option value="daily_execution_quality">Daily Execution Quality</option>
              <option value="weekly_execution_trend">Weekly Exit Execution Trend</option>
              <option value="monthly_execution_trend">Monthly Slippage Trend</option>
            </select>
          </label>
          <label className={styles.filterField}>
            <span>Report period</span>
            <select className={styles.input} value={periodType} onChange={(event) => setPeriodType(event.target.value as ReportPeriodFilter)}>
              <option value="all">All periods</option>
              {PERIODS.map((period) => <option key={period} value={period}>{period}</option>)}
            </select>
          </label>
          <label className={styles.filterField}>
            <span>Strategy</span>
            <select className={styles.input} value={strategyFilter} onChange={(event) => setStrategyFilter(event.target.value)}>
              <option value="all">All strategies</option>
              {catalogStrategies.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
        </div>
        <div className={styles.historyList} onScroll={handleReportListScroll}>
          {catalogItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={item.id === selectedCatalogItem?.id ? styles.historyItemActive : styles.historyItem}
              onClick={() => void handleSelectCatalogItem(item)}
            >
              <strong>{item.title}</strong>
              <span>{item.periodType} · {item.periodLabel}</span>
              <span>{item.metric}</span>
            </button>
          ))}
          {catalogLoadingMore ? <div className={styles.emptyInline}>Loading more reports...</div> : null}
          {catalogItems.length < catalogTotal && !catalogLoadingMore ? <div className={styles.emptyInline}>Scroll to load more reports.</div> : null}
          {!catalogItems.length ? (
            <div className={styles.emptyState}>{catalogLoading ? 'Loading reports...' : 'No reports matched the selected filters.'}</div>
          ) : null}
        </div>
      </section>

      <div className={styles.reportDetailColumn}>
      {error ? <div className={styles.errorBox}>{error}</div> : null}

      <section className={styles.reportHeader}>
        <div>
          <span className={styles.eyebrow}>{selectedCatalogItem?.category ?? report?.periodType ?? periodType}</span>
          <h2>{selectedCatalogItem ? `${selectedCatalogItem.title} · ${selectedCatalogItem.periodLabel}` : asText(report?.periodLabel ?? report?.period?.label, 'No report selected')}</h2>
          <p>
            {selectedCatalogCategory === 'spec_evaluation' && legacyReport
              ? `${legacyReport.recommendation} · ${reportLlmLabel(reportLlmStatus(legacyReport))} · deployment ${legacyReport.deploymentId ?? '—'}`
              : report
              ? `${report.status} · ${report.dataStatus} · ${report.tradeCount} trades · ${report.strategyCount} strategies`
              : 'Generate or select a report to view details.'}
          </p>
        </div>
        <div className={styles.headerStatus}>
          <strong>{selectedCatalogCategory === 'spec_evaluation' ? asText(legacyReport?.recommendation, '—') : asText(report?.finalRecommendation ?? llmEvaluation.finalRecommendation, '—')}</strong>
          <span>{selectedCatalogCategory === 'spec_evaluation' ? reportLlmLabel(reportLlmStatus(legacyReport)) : asText(report?.llmStatus ?? llmEvaluation.status, 'not_requested')}</span>
        </div>
      </section>

      {legacyReportLoading ? <div className={styles.emptyInline}>Loading report...</div> : null}
      {legacyReportError ? <div className={styles.errorBox}>{legacyReportError}</div> : null}
      {selectedCatalogCategory === 'spec_evaluation' && legacyReport ? (
        <>
          <section className={styles.legacySummary}>
            <div>
              <span>Strategy / Studio version</span>
              <p>
                {asText(reportPerformance(legacyReport).strategyName, asText(reportPerformance(legacyReport).packageName))}
                {' · '}
                {formatStrategyVersions(reportPerformance(legacyReport).strategyVersions)}
              </p>
            </div>
            <div>
              <span>Summary</span>
              <p>{asText(reportData(legacyReport).summary, 'No summary available.')}</p>
            </div>
            <div>
              <span>Drift</span>
              <p>{asText(reportDrift(legacyReport).summary, asText(legacyReport.driftType, 'No drift summary.'))}</p>
            </div>
          </section>

          <section className={styles.metricGrid}>
            <MetricCard label="Net PnL" value={formatMoney(reportPerformance(legacyReport).netPnl)} tone={metricTone(reportPerformance(legacyReport).netPnl)} />
            <MetricCard label="Trades" value={formatNumber(reportPerformance(legacyReport).tradeCount)} />
            <MetricCard label="Win Rate" value={formatPct(reportPerformance(legacyReport).winRate)} />
            <MetricCard label="Profit Factor" value={formatNumber(reportPerformance(legacyReport).profitFactor)} />
            <MetricCard label="Max DD" value={formatMoney(reportPerformance(legacyReport).maxDrawdown)} tone={metricTone(reportPerformance(legacyReport).maxDrawdown)} />
            <MetricCard label="Commission" value={formatMoney(reportPerformance(legacyReport).commission)} />
          </section>

          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <h3>LLM Evaluation</h3>
              <div className={styles.headerActions}>
                {legacyReport.llmLogId ? (
                  <button type="button" className={styles.inlineLinkButton} onClick={() => void handleOpenLlmLog(legacyReport.llmLogId ?? '')}>
                    Open LLM log
                  </button>
                ) : <span>{reportLlmLabel(reportLlmStatus(legacyReport))}</span>}
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => void handleEvaluateWithLlm({ type: 'evaluation', reportId: legacyReport.reportId, periodType: legacyReport.periodType })}
                  disabled={
                    llmEvaluatingReportId === legacyReport.reportId
                    || isLlmEvaluationPending(reportLlmStatus(legacyReport))
                  }
                >
                  {isLlmEvaluationPending(reportLlmStatus(legacyReport))
                    ? 'Evaluation queued...'
                    : llmEvaluatingReportId === legacyReport.reportId
                      ? 'Submitting...'
                      : 'Evaluate with LLM'}
                </button>
                {isLlmFailureStatus(reportLlmStatus(legacyReport)) ? (
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => handleOpenManualEvaluation({ type: 'evaluation', reportId: legacyReport.reportId, periodType: legacyReport.periodType })}
                  >
                    Manual entry
                  </button>
                ) : null}
              </div>
            </div>
            <p className={styles.summaryText}>
              {asText(reportLlmEvaluation(legacyReport).summary, asText(reportData(legacyReport).llmError, 'No LLM evaluation summary.'))}
            </p>
          </section>

          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <h3>Suggested Actions</h3>
              <span>{reportManualActionSuggestions(legacyReport).length} items</span>
            </div>
            <div className={styles.actionPlan}>
              {reportManualActionSuggestions(legacyReport).map((item, index) => (
                <div key={`legacy-action-${index}`} className={styles.actionItem}>
                  <span>{String(item)}</span>
                </div>
              ))}
              {!reportManualActionSuggestions(legacyReport).length ? (
                <div className={styles.emptyInline}>No manual action suggestions.</div>
              ) : null}
            </div>
          </section>

          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <h3>Recent Orders</h3>
              <span>{recentOrders(legacyReport).length} shown</span>
            </div>
            <div className={styles.tableWrapper}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Symbol</th>
                    <th>Side</th>
                    <th>Status</th>
                    <th>Qty</th>
                    <th>Avg Fill</th>
                    <th>PnL</th>
                    <th>Executed</th>
                  </tr>
                </thead>
                <tbody>
                  {recentOrders(legacyReport).slice(0, 12).map((order, index) => (
                    <tr key={String(order.orderId ?? order.correlationId ?? index)}>
                      <td>{formatNumber(order.orderId)}</td>
                      <td>{asText(order.symbol)}</td>
                      <td>{asText(order.side)}</td>
                      <td>{asText(order.status)}</td>
                      <td>{formatNumber(order.filledQuantity ?? order.quantity)}</td>
                      <td>{formatNumber(order.avgFillPrice)}</td>
                      <td className={metricTone(order.realizedPnl)}>{formatMoney(order.realizedPnl)}</td>
                      <td>{formatTime(typeof order.executedAt === 'string' ? order.executedAt : null)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}

      {report?.status === 'skipped' ? (
        <div className={styles.emptyState}>{report.skipReason ?? 'No trades in this period. Report skipped.'}</div>
      ) : null}

      {report && report.status !== 'skipped' && showingExecutionReport ? (
        <>
          <section className={styles.metricGrid}>
            <MetricCard label="Exit Orders" value={formatNumber(selectedExecutionSummary.exitOrderCount)} />
            <MetricCard label="Protected" value={formatNumber(selectedExecutionSummary.protectedExitCount)} />
            <MetricCard label="Protection Rate" value={formatPct(selectedExecutionSummary.protectionRate)} />
            <MetricCard label="Avg Breach" value={`${formatNumber(selectedExecutionSummary.avgBreachPoints)} pts`} />
            <MetricCard label="Avg Actual Adverse" value={`${formatNumber(selectedExecutionSummary.avgActualAdversePoints)} pts`} />
            <MetricCard label="Estimated Saved" value={`${formatNumber(selectedExecutionSummary.estimatedSavedPointsVsUnprotected)} pts`} tone={metricTone(selectedExecutionSummary.estimatedSavedPointsVsUnprotected)} />
          </section>

          <div className={styles.twoColumn}>
            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <h3>Protected vs Unprotected</h3>
                <span>Actual adverse points beyond target SL/TP threshold.</span>
              </div>
              <div className={styles.compareGrid}>
                <MetricCard label="Protected Avg" value={`${formatNumber(selectedExecutionSummary.protectedAvgActualAdversePoints)} pts`} />
                <MetricCard label="Unprotected Avg" value={`${formatNumber(selectedExecutionSummary.unprotectedAvgActualAdversePoints)} pts`} />
                <MetricCard label="Post-trigger Adverse" value={`${formatNumber(selectedExecutionSummary.avgPostTriggerAdversePoints)} pts`} />
                <MetricCard label="Fallbacks" value={formatNumber(selectedExecutionSummary.fallbackCount)} />
              </div>
            </section>

            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <h3>Measurement Scope</h3>
                <span>{formatNumber(selectedExecutionSummary.measuredOrderCount)} measured fills</span>
              </div>
              <p className={styles.summaryText}>
                Metrics compare real filled price against the EE target threshold recorded in order notes. Estimated saved points are cohort based: unprotected average actual adverse points minus protected average actual adverse points, multiplied by protected exits.
              </p>
            </section>
          </div>

          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <h3>{selectedCatalogCategory === 'daily_execution_quality' ? 'Strategy Breakdown' : 'Daily Trend'}</h3>
              <span>{selectedCatalogCategory === 'daily_execution_quality' ? executionRows(selectedExecutionSection, 'byStrategy').length : executionRows(selectedExecutionSection, 'byDay').length} rows</span>
            </div>
            <div className={styles.tableWrapper}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Group</th>
                    <th>Exits</th>
                    <th>Protected</th>
                    <th>Protection Rate</th>
                    <th>Avg Breach</th>
                    <th>Avg Actual Adverse</th>
                    <th>Post-trigger Adverse</th>
                    <th>Fallbacks</th>
                  </tr>
                </thead>
                <tbody>
                  {(selectedCatalogCategory === 'daily_execution_quality' ? executionRows(selectedExecutionSection, 'byStrategy') : executionRows(selectedExecutionSection, 'byDay')).map((item) => (
                    <tr key={String(item.key)}>
                      <td>{asText(item.key)}</td>
                      <td>{formatNumber(item.exitOrderCount)}</td>
                      <td>{formatNumber(item.protectedExitCount)}</td>
                      <td>{formatPct(item.protectionRate)}</td>
                      <td>{formatNumber(item.avgBreachPoints)}</td>
                      <td>{formatNumber(item.avgActualAdversePoints)}</td>
                      <td>{formatNumber(item.avgPostTriggerAdversePoints)}</td>
                      <td>{formatNumber(item.fallbackCount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className={styles.twoColumn}>
            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <h3>{selectedCatalogCategory === 'daily_execution_quality' ? 'Order Spec Breakdown' : 'Trigger Timeframe'}</h3>
                <span>Runner configuration attribution</span>
              </div>
              <div className={styles.compactRows}>
                {(selectedCatalogCategory === 'daily_execution_quality' ? executionRows(selectedExecutionSection, 'byOrderSpec') : executionRows(selectedExecutionSection, 'byTriggerTimeframe')).map((item) => (
                  <div key={String(item.key)} className={styles.compactRow}>
                    <span>{asText(item.key)}</span>
                    <strong>{formatNumber(item.exitOrderCount)} exits</strong>
                    <span>{formatNumber(item.avgActualAdversePoints)} pts avg adverse</span>
                  </div>
                ))}
              </div>
            </section>

            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <h3>Failure Signals</h3>
                <span>{executionRows(selectedExecutionSection, 'failureTop').length} codes</span>
              </div>
              <div className={styles.compactRows}>
                {executionRows(selectedExecutionSection, 'failureTop').map((item) => (
                  <div key={String(item.code)} className={styles.compactRow}>
                    <span>{asText(item.code)}</span>
                    <strong>{formatNumber(item.count)}</strong>
                    <span>events</span>
                  </div>
                ))}
                {!executionRows(selectedExecutionSection, 'failureTop').length ? <div className={styles.emptyInline}>No failure signals recorded.</div> : null}
              </div>
            </section>
          </div>
        </>
      ) : null}

      {report && report.status !== 'skipped' && !showingExecutionReport ? (
        <>
          <section className={styles.metricGrid}>
            <MetricCard label="Net PnL" value={formatMoney(overall.netPnl)} tone={metricTone(overall.netPnl)} />
            <MetricCard label="Trades" value={formatNumber(overall.tradeCount)} />
            <MetricCard label="Win Rate" value={formatPct(overall.winRate)} />
            <MetricCard label="Profit Factor" value={formatNumber(overall.profitFactor)} />
            <MetricCard label="Max DD" value={formatMoney(overall.maxDrawdown)} tone={metricTone(overall.maxDrawdown)} />
            <MetricCard label="Strategies" value={`${formatNumber(overall.tradedStrategyCount)} / ${formatNumber(overall.activeStrategyCount)}`} />
          </section>

          <div className={styles.twoColumn}>
            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <h3>Period Comparison</h3>
                <span>{asText(previousPeriod?.periodLabel, 'No prior report')}</span>
              </div>
              <div className={styles.compareGrid}>
                <MetricCard label="PnL Delta" value={formatMoney(previousPeriod?.netPnlDelta)} tone={metricTone(previousPeriod?.netPnlDelta)} />
                <MetricCard label="Trade Delta" value={formatNumber(previousPeriod?.tradeCountDelta)} tone={metricTone(previousPeriod?.tradeCountDelta)} />
                <MetricCard label="Win Rate Delta" value={formatPct(previousPeriod?.winRateDelta)} />
                <MetricCard label="PF Delta" value={formatNumber(previousPeriod?.profitFactorDelta)} />
              </div>
            </section>

            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <h3>LLM Evaluation</h3>
                <div className={styles.headerActions}>
                  <span>{asText(llmEvaluation.status, 'not_requested')}</span>
                  {report?.reportId ? (
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => void handleEvaluateWithLlm({ type: 'period', reportId: report.reportId ?? '', periodType: report.periodType })}
                      disabled={
                        llmEvaluatingReportId === report.reportId
                        || isLlmEvaluationPending(report.llmStatus ?? llmEvaluation.status)
                      }
                    >
                      {isLlmEvaluationPending(report.llmStatus ?? llmEvaluation.status)
                        ? 'Evaluation queued...'
                        : llmEvaluatingReportId === report.reportId
                          ? 'Submitting...'
                          : 'Evaluate with LLM'}
                    </button>
                  ) : null}
                  {report?.reportId && isLlmFailureStatus(report.llmStatus ?? llmEvaluation.status) ? (
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => handleOpenManualEvaluation({ type: 'period', reportId: report.reportId ?? '', periodType: report.periodType })}
                    >
                      Manual entry
                    </button>
                  ) : null}
                </div>
              </div>
              <p className={styles.summaryText}>{asText(llmEvaluation.summary, 'No LLM evaluation summary.')}</p>
              <div className={styles.listGrid}>
                <div>
                  <h4>Strengths</h4>
                  {strengths.length ? strengths.map((item, index) => <p key={`strength-${index}`}>{String(item)}</p>) : <p>—</p>}
                </div>
                <div>
                  <h4>Weaknesses</h4>
                  {weaknesses.length ? weaknesses.map((item, index) => <p key={`weakness-${index}`}>{String(item)}</p>) : <p>—</p>}
                </div>
              </div>
            </section>
          </div>

          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <h3>Strategy Breakdown</h3>
              <span>{strategies.length} rows</span>
            </div>
            <div className={styles.tableWrapper}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Rank</th>
                    <th>Strategy</th>
                    <th>Symbol</th>
                    <th>Trades</th>
                    <th>PnL</th>
                    <th>Win Rate</th>
                    <th>PF</th>
                    <th>Max DD</th>
                    <th>Rating</th>
                  </tr>
                </thead>
                <tbody>
                  {strategies.map((item) => (
                    <tr key={`${item.deploymentId ?? item.packageId ?? item.strategyName}`}>
                      <td>{formatNumber(item.rank)}</td>
                      <td>
                        <strong>{asText(item.strategyName)}</strong>
                        <span>Studio version: {formatStrategyVersions(item.strategyVersions)}</span>
                        <span>{asText(item.packageKey ?? item.deploymentId, '')}</span>
                      </td>
                      <td>{asText(item.symbol)}</td>
                      <td>{formatNumber(item.tradeCount)}</td>
                      <td className={metricTone(item.netPnl)}>{formatMoney(item.netPnl)}</td>
                      <td>{formatPct(item.winRate)}</td>
                      <td>{formatNumber(item.profitFactor)}</td>
                      <td className={metricTone(item.maxDrawdown)}>{formatMoney(item.maxDrawdown)}</td>
                      <td>{asText(item.localRating)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className={styles.twoColumn}>
            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <h3>Local Findings</h3>
                <span>{asText(localAnalysis.rating)}</span>
              </div>
              {[...findings, ...localWarnings].length ? (
                <div className={styles.findingList}>
                  {[...findings, ...localWarnings].map((item, index) => (
                    <div key={`${item.code ?? index}`} className={styles.findingItem}>
                      <strong>{asText(item.code)}</strong>
                      <span>{asText(item.message)}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.emptyInline}>No local findings.</div>
              )}
            </section>

            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <h3>Breakdown</h3>
                <span>{dailyBreakdown.length} trading days</span>
              </div>
              <div className={styles.compactRows}>
                {dailyBreakdown.slice(0, 8).map((item) => (
                  <div key={String(item.date)} className={styles.compactRow}>
                    <span>{asText(item.date)}</span>
                    <strong className={metricTone(item.netPnl)}>{formatMoney(item.netPnl)}</strong>
                    <span>{formatNumber(item.tradeCount)} trades</span>
                  </div>
                ))}
                {!dailyBreakdown.length ? <div className={styles.emptyInline}>No breakdown rows.</div> : null}
              </div>
            </section>
          </div>

          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <h3>Action Plan</h3>
              <span>{actionPlan.length} actions</span>
            </div>
            {actionPlan.length ? (
              <div className={styles.actionPlan}>
                {actionPlan.map((item, index) => (
                  <div key={`action-${index}`} className={styles.actionItem}>
                    <strong>{asText(item.priority, 'normal')}</strong>
                    <span>{asText(item.action)}</span>
                    <p>{asText(item.reason, '')}</p>
                  </div>
                ))}
              </div>
            ) : (
              <div className={styles.emptyInline}>No action plan generated.</div>
            )}
          </section>
        </>
      ) : null}
      </div>
      </div>

      <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} title={l("Simulation History", "Simulation 历史证据")} size="xl">
        {historyOpen && token && <SimulationHistory token={token} />}
      </Modal>
      <Modal open={taskRunsModalOpen} onClose={() => setTaskRunsModalOpen(false)} title="Scheduled Runs" size="lg">
        <div className={styles.modalStack}>
          <div className={styles.modalMeta}>
            <span>Execution records include generated reports, skipped periods, errors, and LLM request log ids.</span>
            <span>{taskRuns.length} runs · page {taskRunsPage} / {taskRunsTotalPages}</span>
          </div>
          {taskRuns.length ? (
            <>
              <div className={styles.tableWrapper}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Run</th>
                      <th>Status</th>
                      <th>Started</th>
                      <th>Completed</th>
                      <th>Reports</th>
                      <th>Generated</th>
                      <th>Skipped</th>
                      <th>Errors</th>
                      <th>LLM Logs</th>
                    </tr>
                  </thead>
                  <tbody>
                    {taskRunsPageItems.map((item) => {
                      const reportDetails = asScheduledReportDetails(item.details);
                      return (
                        <tr key={item.runId}>
                          <td>
                            <strong>{item.runId}</strong>
                            <span>{item.triggerType}</span>
                          </td>
                          <td>{item.status}</td>
                          <td>{formatTime(item.startedAt)}</td>
                          <td>{formatTime(item.completedAt)}</td>
                          <td>
                            {reportDetails.length ? (
                              <div className={styles.reportLinkList}>
                                {reportDetails.map((detail, index) => (
                                  <button
                                    key={`${detail.reportId ?? index}-${detail.periodType ?? 'period'}`}
                                    type="button"
                                    className={styles.inlineLinkButton}
                                    onClick={() => void handleOpenScheduledReport(detail)}
                                  >
                                    <strong>{asText(detail.periodType, 'report')} {detail.reportType ?? (detail.deploymentId != null ? 'evaluation' : 'period')}</strong>
                                    <span>{detail.periodLabel ?? detail.reportId ?? detail.reportPath ?? 'Open report'}</span>
                                    <span>{reportLlmLabel(detail.llmStatus)}</span>
                                  </button>
                                ))}
                              </div>
                            ) : '—'}
                          </td>
                          <td>{item.generatedCount || detailCount(item.details, 'reports')}</td>
                          <td>{item.skippedCount || detailCount(item.details, 'skipped')}</td>
                          <td>{item.errorCount || detailCount(item.details, 'errors')}</td>
                          <td>
                            {item.llmLogIds.length ? (
                              <div className={styles.logIdList}>
                                {item.llmLogIds.map((logId) => (
                                  <button key={logId} type="button" className={styles.logIdButton} onClick={() => void handleOpenLlmLog(logId)}>
                                    <strong>LLM evaluated</strong>
                                    <span>{logId}</span>
                                  </button>
                                ))}
                              </div>
                            ) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className={styles.paginationBar}>
                <button type="button" className={styles.secondaryButton} onClick={() => setTaskRunsPage((current) => Math.max(1, current - 1))} disabled={taskRunsPage <= 1}>
                  Previous
                </button>
                <span>Page {taskRunsPage} of {taskRunsTotalPages}</span>
                <button type="button" className={styles.secondaryButton} onClick={() => setTaskRunsPage((current) => Math.min(taskRunsTotalPages, current + 1))} disabled={taskRunsPage >= taskRunsTotalPages}>
                  Next
                </button>
              </div>
            </>
          ) : (
            <div className={styles.emptyState}>{taskRunsLoading ? 'Loading scheduled runs...' : 'No scheduled report runs yet.'}</div>
          )}
        </div>
      </Modal>

      <Modal open={settingsModalOpen} onClose={() => setSettingsModalOpen(false)} title="Report Settings" size="lg">
        <div className={styles.modalStack}>
          <div className={styles.modalMeta}>
            <span>Scheduler timezone: America/New_York</span>
            <span>{settingsLoading ? 'Loading...' : 'Runtime evaluation settings'}</span>
          </div>
          <div className={styles.settingsGrid}>
            <label className={styles.checkboxLabel}>
              <input
                type="checkbox"
                checked={settings.enabled}
                onChange={(event) => setSettings((current) => ({ ...current, enabled: event.target.checked }))}
              />
              Evaluation enabled
            </label>
            <div className={styles.checkboxLabel}>
              LLM evaluation is manual only. Generate reports first, then use “Evaluate with LLM”.
            </div>
            <label className={styles.checkboxLabel}>
              <input
                type="checkbox"
                checked={settings.baseline.requireBacktestBaseline}
                onChange={(event) =>
                  setSettings((current) => ({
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
                checked={settings.baseline.allowManualBaseline}
                onChange={(event) =>
                  setSettings((current) => ({
                    ...current,
                    baseline: { ...current.baseline, allowManualBaseline: event.target.checked }
                  }))
                }
              />
              Allow manual baseline
            </label>
            <label className={styles.fieldStack}>
              <span>Daily report time</span>
              <input className={styles.input} value={settings.dailyReportTime} onChange={(event) => setSettings((current) => ({ ...current, dailyReportTime: event.target.value }))} />
            </label>
            <label className={styles.fieldStack}>
              <span>Weekly report day</span>
              <input className={styles.input} value={settings.weeklyReportDay} onChange={(event) => setSettings((current) => ({ ...current, weeklyReportDay: event.target.value }))} />
            </label>
            <label className={styles.fieldStack}>
              <span>Monthly report day</span>
              <input className={styles.input} value={settings.monthlyReportDay} onChange={(event) => setSettings((current) => ({ ...current, monthlyReportDay: event.target.value }))} />
            </label>
            <label className={styles.fieldStack}>
              <span>Min paper trades</span>
              <input className={styles.input} type="number" value={settings.minPaperTradesForJudgement} onChange={(event) => setSettings((current) => ({ ...current, minPaperTradesForJudgement: Number(event.target.value || 0) }))} />
            </label>
            <label className={styles.fieldStack}>
              <span>Trade count deviation</span>
              <input className={styles.input} type="number" step="0.01" value={settings.driftThresholds.tradeCountDeviationWarning} onChange={(event) => setSettings((current) => ({ ...current, driftThresholds: { ...current.driftThresholds, tradeCountDeviationWarning: Number(event.target.value || 0) } }))} />
            </label>
            <label className={styles.fieldStack}>
              <span>Win rate deviation</span>
              <input className={styles.input} type="number" step="0.01" value={settings.driftThresholds.winRateDeviationWarning} onChange={(event) => setSettings((current) => ({ ...current, driftThresholds: { ...current.driftThresholds, winRateDeviationWarning: Number(event.target.value || 0) } }))} />
            </label>
            <label className={styles.fieldStack}>
              <span>Profit factor deviation</span>
              <input className={styles.input} type="number" step="0.01" value={settings.driftThresholds.profitFactorDeviationWarning} onChange={(event) => setSettings((current) => ({ ...current, driftThresholds: { ...current.driftThresholds, profitFactorDeviationWarning: Number(event.target.value || 0) } }))} />
            </label>
            <label className={styles.fieldStack}>
              <span>Slippage deviation</span>
              <input className={styles.input} type="number" step="0.01" value={settings.driftThresholds.slippageDeviationWarning} onChange={(event) => setSettings((current) => ({ ...current, driftThresholds: { ...current.driftThresholds, slippageDeviationWarning: Number(event.target.value || 0) } }))} />
            </label>
            <label className={styles.fieldStack}>
              <span>Max drawdown multiplier</span>
              <input className={styles.input} type="number" step="0.01" value={settings.driftThresholds.maxDrawdownWarningMultiplier} onChange={(event) => setSettings((current) => ({ ...current, driftThresholds: { ...current.driftThresholds, maxDrawdownWarningMultiplier: Number(event.target.value || 0) } }))} />
            </label>
          </div>
          <div className={styles.modalActions}>
            <button type="button" className={styles.secondaryButton} onClick={() => setSettingsModalOpen(false)} disabled={settingsSaving}>
              Cancel
            </button>
            <button type="button" className={styles.primaryButton} onClick={() => void handleSaveSettings()} disabled={settingsLoading || settingsSaving}>
              {settingsSaving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={Boolean(selectedLlmLogId)} onClose={() => setSelectedLlmLogId(null)} title="LLM Log" size="lg">
        <div className={styles.modalStack}>
          <div className={styles.modalMeta}>
            <span>{selectedLlmLogId ?? '—'}</span>
            <span>{llmLog?.status ?? '—'} · {llmLog?.model ?? '—'} · {formatTime(llmLog?.timestamp)}</span>
          </div>
          {llmLogLoading ? <div className={styles.emptyInline}>Loading LLM log...</div> : null}
          {llmLogError ? <div className={styles.errorBox}>{llmLogError}</div> : null}
          {llmLog ? (
            <>
              <h4 className={styles.modalSectionTitle}>Request</h4>
              <pre className={styles.preBlock}>{formatJson(llmLog.request_payload ?? {})}</pre>
              <h4 className={styles.modalSectionTitle}>Response</h4>
              <pre className={styles.preBlock}>{formatJson(llmLog.response_payload ?? {})}</pre>
              {llmLog.error ? (
                <>
                  <h4 className={styles.modalSectionTitle}>Error</h4>
                  <pre className={styles.preBlock}>{llmLog.error}</pre>
                </>
              ) : null}
            </>
          ) : null}
        </div>
      </Modal>

      <Modal
        open={Boolean(manualEvaluationTarget)}
        onClose={handleCloseManualEvaluation}
        title="Manual LLM Evaluation"
        size="lg"
      >
        <div className={styles.modalStack}>
          <div className={styles.modalMeta}>
            <span>{manualEvaluationTarget?.type ?? '—'} · {manualEvaluationTarget?.reportId ?? '—'}</span>
            <span>{manualEvaluationTarget?.periodType ?? '—'}</span>
          </div>
          {manualEvaluationError ? <div className={styles.errorBox}>{manualEvaluationError}</div> : null}
          <label className={styles.manualEditor}>
            <span>AI evaluation JSON</span>
            <textarea
              value={manualEvaluationText}
              onChange={(event) => setManualEvaluationText(event.target.value)}
              spellCheck={false}
              disabled={manualEvaluationSaving}
            />
          </label>
          <div className={styles.modalActions}>
            <button type="button" className={styles.secondaryButton} onClick={handleCloseManualEvaluation} disabled={manualEvaluationSaving}>
              Cancel
            </button>
            <button type="button" className={styles.primaryButton} onClick={() => void handleSaveManualEvaluation()} disabled={manualEvaluationSaving}>
              {manualEvaluationSaving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default SpecReportsPage;

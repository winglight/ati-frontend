import { Fragment, useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import Modal from '@components/modals/Modal';
import LlmLogViewerModal from '@components/modals/LlmLogViewerModal';
import layoutStyles from './PageLayout.module.css';
import styles from './AuditPage.module.css';
import {
  analyzeAudit,
  fetchAuditAiLogs,
  fetchAuditAiTemplates,
  fetchAuditToolboxTools,
  fetchAuditEvents,
  fetchAuditCollectorStats,
  fetchAuditFunnel,
  fetchAuditFunnelExplain,
  fetchAuditIssues,
  fetchAuditReports,
  deleteAuditReport,
  runAuditMonitorAiAnalyze,
  resolveAllAuditIssues,
  resolveAuditIssue,
  saveAuditAiTemplates,
  type AuditAiReport,
  type AuditAiPromptTemplate,
  type AuditCollectorStats,
  type AuditEventItem,
  type AuditFunnelExplainResult,
  type AuditFunnelResult,
  type AuditIssue,
  type AuditToolDefinition,
  type AuditToolRunResult,
  runAuditToolboxTool
} from '@services/auditService';
import { listOrders } from '@services/ordersApi';
import { fetchStrategies, fetchStrategyRuntimeDetail } from '@services/strategyApi';
import { useAppSelector } from '@store/hooks';

const formatTimestamp = (value: string | null | undefined): string => {
  if (!value) {
    return '—';
  }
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

const formatPercent = (value: number | null): string => {
  if (value == null || Number.isNaN(value)) {
    return '—';
  }
  return `${(value * 100).toFixed(2)}%`;
};

interface DateRange {
  start: string;
  end: string;
}

type IssueSortKey = 'title' | 'stage' | 'severity' | 'status' | 'detectedAt';
type SortDirection = 'asc' | 'desc';

interface IssueGroup {
  signature: string;
  latest: AuditIssue;
  items: AuditIssue[];
}

const STAGE_LABELS: Record<string, string> = {
  infra: 'infra',
  broker_connectivity: 'broker_connectivity',
  market_data_pipeline: 'market_data_pipeline',
  strategy_pipeline: 'strategy_pipeline',
  risk_pipeline: 'risk_pipeline',
  order_pipeline: 'order_pipeline',
  performance: 'performance',
  news: 'news'
};

const toDateInputValue = (value: Date): string => {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const buildTodayRange = (): DateRange => {
  const today = toDateInputValue(new Date());
  return { start: today, end: today };
};

const normalizeRange = (range: DateRange): DateRange => {
  if (!range.start || !range.end || range.start <= range.end) {
    return range;
  }
  return {
    start: range.end,
    end: range.start
  };
};

const buildRangeQuery = (range: DateRange): { from?: string; to?: string } => {
  const normalized = normalizeRange(range);
  const query: { from?: string; to?: string } = {};
  if (normalized.start) {
    query.from = new Date(`${normalized.start}T00:00:00`).toISOString();
  }
  if (normalized.end) {
    query.to = new Date(`${normalized.end}T23:59:59.999`).toISOString();
  }
  return query;
};

const inDateRange = (timestamp: string | null | undefined, range: DateRange): boolean => {
  if (!timestamp) {
    return false;
  }
  const time = new Date(timestamp).getTime();
  if (Number.isNaN(time)) {
    return false;
  }
  const normalized = normalizeRange(range);
  const start = new Date(`${normalized.start}T00:00:00`).getTime();
  const end = new Date(`${normalized.end}T23:59:59.999`).getTime();
  if (!Number.isNaN(start) && time < start) {
    return false;
  }
  if (!Number.isNaN(end) && time > end) {
    return false;
  }
  return true;
};

const asRecord = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
};

const coerceToolParamValue = (raw: string): unknown => {
  const value = raw.trim();
  if (!value) {
    return '';
  }
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  const maybeNumber = Number(value);
  if (Number.isFinite(maybeNumber) && value !== '') {
    return maybeNumber;
  }
  return value;
};

interface MonitorDetailItem {
  time: string;
  stage: 'subscription' | 'signal' | 'risk' | 'order';
  message: string;
  metadata?: Record<string, unknown>;
}

interface StrategySignalMonitorState {
  strategyId: string;
  strategyName: string;
  strategyType: string;
  active: boolean;
  enabled: boolean;
  pollCount: number;
  subscriptionHealthyCount: number;
  signalCount: number;
  riskCount: number;
  orderCount: number;
  lastSubscriptionAt: string | null;
  lastSignalAt: string | null;
  lastRiskAt: string | null;
  lastOrderAt: string | null;
  latestStatus: string;
  details: MonitorDetailItem[];
}

interface MonitorAiResult {
  summary: string;
  suggestions: string[];
  raw: Record<string, unknown> | null;
}

type SignalMonitorStrategyFilter = 'active' | 'enabled';

const asObj = (value: unknown): Record<string, unknown> | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
};

const asArray = (value: unknown): Record<string, unknown>[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item)
  );
};

const normalizeStrategyRef = (value: unknown): string => {
  if (value == null) {
    return '';
  }
  return String(value).trim().toLowerCase();
};

const appendMonitorDetails = (
  current: MonitorDetailItem[],
  incoming: MonitorDetailItem[],
  limit = 120
): MonitorDetailItem[] => {
  if (incoming.length === 0) {
    return current;
  }
  const seen = new Set(current.map((item) => `${item.time}|${item.stage}|${item.message}`));
  const merged = [...current];
  for (const item of incoming) {
    const key = `${item.time}|${item.stage}|${item.message}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    merged.push(item);
  }
  if (merged.length <= limit) {
    return merged;
  }
  return merged.slice(merged.length - limit);
};

const parseRuntimeTelemetry = (runtimePayload: Record<string, unknown> | null) => {
  const runtime = asObj(runtimePayload?.runtime) ?? asObj(runtimePayload?.snapshot) ?? runtimePayload;
  const telemetry = asObj(runtime?.telemetry);
  const phases = asArray(telemetry?.phases);
  const findPhase = (name: string): Record<string, unknown> | null =>
    phases.find((phase) => String(phase.name ?? '').trim() === name) ?? null;
  const subscription = findPhase('subscription');
  const signal = findPhase('signal_generation');
  const execution = findPhase('execution');
  const metricsSubscription = asObj(subscription?.metrics);
  const metricsSignal = asObj(signal?.metrics);
  const logsSignal = asArray(signal?.logs);
  const latestSignalLog = logsSignal[logsSignal.length - 1] ?? null;
  return {
    subscriptionStatusCode: String(subscription?.status_code ?? ''),
    subscriptionStatusReason: String(subscription?.status_reason ?? ''),
    streamStatus: String(metricsSubscription?.stream_status ?? ''),
    lastBarAt: String(metricsSubscription?.last_bar_at ?? ''),
    signalsGenerated: Number(metricsSignal?.signals_generated ?? 0) || 0,
    latestSignalLog,
    executionStatusCode: String(execution?.status_code ?? '')
  };
};

function AuditPage() {
  const token = useAppSelector((state) => state.auth.token);
  const [funnel, setFunnel] = useState<AuditFunnelResult | null>(null);
  const [funnelExplain, setFunnelExplain] = useState<AuditFunnelExplainResult | null>(null);
  const [issues, setIssues] = useState<AuditIssue[]>([]);
  const [reports, setReports] = useState<AuditAiReport[]>([]);
  const [collectorStats, setCollectorStats] = useState<AuditCollectorStats | null>(null);
  const [dateRange, setDateRange] = useState<DateRange>(() => buildTodayRange());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issueActionError, setIssueActionError] = useState<string | null>(null);
  const [aiAnalyzeError, setAiAnalyzeError] = useState<string | null>(null);
  const [aiTemplates, setAiTemplates] = useState<AuditAiPromptTemplate[]>([]);
  const [aiTemplatesUpdatedAt, setAiTemplatesUpdatedAt] = useState<string | null>(null);
  const [aiTemplateError, setAiTemplateError] = useState<string | null>(null);
  const [aiTemplateSaving, setAiTemplateSaving] = useState(false);
  const [selectedPromptId, setSelectedPromptId] = useState<string>('');
  const [aiLogModalOpen, setAiLogModalOpen] = useState(false);
  const [collectorFailureModalOpen, setCollectorFailureModalOpen] = useState(false);
  const [stageDetailModalStage, setStageDetailModalStage] = useState<string | null>(null);
  const [issueSort, setIssueSort] = useState<{ key: IssueSortKey; direction: SortDirection }>({
    key: 'detectedAt',
    direction: 'desc'
  });
  const [expandedStageEvents, setExpandedStageEvents] = useState<Record<string, boolean>>({});
  const [expandedIssueGroups, setExpandedIssueGroups] = useState<Record<string, boolean>>({});
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [traceEvents, setTraceEvents] = useState<AuditEventItem[]>([]);
  const [traceLoading, setTraceLoading] = useState(false);
  const [traceError, setTraceError] = useState<string | null>(null);
  const [selectedTraceEventId, setSelectedTraceEventId] = useState<string | null>(null);
  const [resolvingAllIssues, setResolvingAllIssues] = useState(false);
  const [toolboxTools, setToolboxTools] = useState<AuditToolDefinition[]>([]);
  const [toolboxLoading, setToolboxLoading] = useState(false);
  const [toolboxError, setToolboxError] = useState<string | null>(null);
  const [selectedToolId, setSelectedToolId] = useState<string>('');
  const [toolboxParamsRaw, setToolboxParamsRaw] = useState<Record<string, string>>({});
  const [toolboxRunning, setToolboxRunning] = useState(false);
  const [toolboxRunResult, setToolboxRunResult] = useState<AuditToolRunResult | null>(null);
  const [deletingReportId, setDeletingReportId] = useState<string | null>(null);
  const [signalMonitorRunning, setSignalMonitorRunning] = useState(false);
  const [signalMonitorBusy, setSignalMonitorBusy] = useState(false);
  const [signalMonitorError, setSignalMonitorError] = useState<string | null>(null);
  const [signalMonitorStartedAt, setSignalMonitorStartedAt] = useState<string | null>(null);
  const [signalMonitorLastPolledAt, setSignalMonitorLastPolledAt] = useState<string | null>(null);
  const [signalMonitorPollCount, setSignalMonitorPollCount] = useState(0);
  const [signalMonitorStrategies, setSignalMonitorStrategies] = useState<Record<string, StrategySignalMonitorState>>({});
  const [signalMonitorAiResult, setSignalMonitorAiResult] = useState<MonitorAiResult | null>(null);
  const [signalMonitorAiRunning, setSignalMonitorAiRunning] = useState(false);
  const [signalMonitorAiError, setSignalMonitorAiError] = useState<string | null>(null);
  const [signalMonitorStrategyFilter, setSignalMonitorStrategyFilter] = useState<SignalMonitorStrategyFilter>('active');

  const rangeQuery = useMemo(() => buildRangeQuery(dateRange), [dateRange]);

  const loadData = useCallback(async () => {
    if (!token) {
      setError('当前会话未认证，请重新登录');
      setLoading(false);
      return;
    }
    setRefreshing(true);
    setError(null);
    try {
      const [funnelResult, explainResult, issueItems, reportItems, collectorResult] = await Promise.all([
        fetchAuditFunnel(token, rangeQuery),
        fetchAuditFunnelExplain(token, rangeQuery),
        fetchAuditIssues(token),
        fetchAuditReports(token),
        fetchAuditCollectorStats(token)
      ]);
      setFunnel(funnelResult);
      setFunnelExplain(explainResult);
      setIssues(issueItems.filter((item) => inDateRange(item.detectedAt, dateRange)));
      setReports(reportItems);
      setCollectorStats(collectorResult);
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : '加载审计数据失败';
      setError(message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }

    try {
      const aiTemplatesResponse = await fetchAuditAiTemplates(token);
      setAiTemplates(aiTemplatesResponse.templates);
      setAiTemplatesUpdatedAt(aiTemplatesResponse.updatedAt ?? null);
      setAiTemplateError(null);
    } catch (templateError) {
      setAiTemplates([]);
      setAiTemplatesUpdatedAt(null);
      setAiTemplateError(templateError instanceof Error ? templateError.message : '加载 AI 模板失败');
    }
  }, [dateRange, rangeQuery, token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    let cancelled = false;
    const loadTools = async (): Promise<void> => {
      if (!token) {
        if (!cancelled) {
          setToolboxLoading(false);
          setToolboxTools([]);
          setToolboxError('当前会话未认证，请重新登录');
        }
        return;
      }
      setToolboxLoading(true);
      setToolboxError(null);
      try {
        const items = await fetchAuditToolboxTools(token);
        if (cancelled) {
          return;
        }
        setToolboxTools(items);
        if (items.length > 0) {
          setSelectedToolId((previous) => previous || items[0].id);
        }
      } catch (toolError) {
        if (!cancelled) {
          setToolboxError(toolError instanceof Error ? toolError.message : '加载工具箱失败');
        }
      } finally {
        if (!cancelled) {
          setToolboxLoading(false);
        }
      }
    };
    void loadTools();
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (aiTemplates.length === 0) {
      if (selectedPromptId) {
        setSelectedPromptId('');
      }
      return;
    }
    if (selectedPromptId && aiTemplates.some((item) => item.id === selectedPromptId)) {
      return;
    }
    const firstEnabled = aiTemplates.find((item) => item.enabled);
    setSelectedPromptId(firstEnabled?.id ?? aiTemplates[0].id);
  }, [aiTemplates, selectedPromptId]);

  const selectedTool = useMemo(
    () => toolboxTools.find((item) => item.id === selectedToolId) ?? null,
    [selectedToolId, toolboxTools]
  );

  useEffect(() => {
    if (!selectedTool) {
      return;
    }
    const defaults = Object.entries(selectedTool.defaultParams).reduce<Record<string, string>>((acc, [key, value]) => {
      acc[key] = value == null ? '' : String(value);
      return acc;
    }, {});
    setToolboxParamsRaw(defaults);
  }, [selectedTool]);

  const openIssueCount = useMemo(() => issues.filter((item) => item.status === 'open').length, [issues]);

  const criticalIssueCount = useMemo(
    () => issues.filter((item) => item.severity === 'high' || item.severity === 'critical').length,
    [issues]
  );

  const updateAiTemplate = useCallback((index: number, updates: Partial<AuditAiPromptTemplate>) => {
    setAiTemplates((previous) => {
      const next = [...previous];
      const current = next[index];
      if (!current) {
        return previous;
      }
      next[index] = { ...current, ...updates, updatedAt: new Date().toISOString() };
      return next;
    });
  }, []);

  const addAiTemplate = useCallback(() => {
    const suffix = Math.random().toString(16).slice(2, 8);
    const nextTemplate: AuditAiPromptTemplate = {
      id: `audit-prompt-${Date.now()}-${suffix}`,
      name: '新模板',
      template: '请根据审计统计数据输出 JSON：{"summary":"","suggestions":["",""]}',
      enabled: true,
      updatedAt: new Date().toISOString()
    };
    setAiTemplates((previous) => [...previous, nextTemplate]);
    setSelectedPromptId((previous) => previous || nextTemplate.id);
  }, []);

  const removeAiTemplate = useCallback((templateId: string) => {
    setAiTemplates((previous) => previous.filter((item) => item.id !== templateId));
  }, []);

  const handleSaveAiTemplates = useCallback(async () => {
    if (!token) {
      setAiTemplateError('当前会话未认证，请重新登录');
      return;
    }
    setAiTemplateSaving(true);
    setAiTemplateError(null);
    try {
      const response = await saveAuditAiTemplates(token, aiTemplates);
      setAiTemplates(response.templates);
      setAiTemplatesUpdatedAt(response.updatedAt ?? null);
    } catch (saveError) {
      setAiTemplateError(saveError instanceof Error ? saveError.message : '保存 AI 模板失败');
    } finally {
      setAiTemplateSaving(false);
    }
  }, [aiTemplates, token]);

  const selectedTemplateIndex = useMemo(
    () => aiTemplates.findIndex((item) => item.id === selectedPromptId),
    [aiTemplates, selectedPromptId]
  );

  const selectedTemplate = selectedTemplateIndex >= 0 ? aiTemplates[selectedTemplateIndex] : null;

  const handleTemplateNameInput = useCallback(
    (value: string) => {
      const trimmed = value.trim();
      if (!trimmed) {
        if (selectedTemplateIndex >= 0) {
          updateAiTemplate(selectedTemplateIndex, { name: value });
        }
        return;
      }
      const matched = aiTemplates.find((item) => item.name === trimmed);
      if (matched) {
        setSelectedPromptId(matched.id);
        return;
      }
      if (selectedTemplateIndex >= 0) {
        updateAiTemplate(selectedTemplateIndex, { name: trimmed });
        return;
      }
      const suffix = Math.random().toString(16).slice(2, 8);
      const nextTemplate: AuditAiPromptTemplate = {
        id: `audit-prompt-${Date.now()}-${suffix}`,
        name: trimmed,
        template: '',
        enabled: true,
        updatedAt: new Date().toISOString()
      };
      setAiTemplates((previous) => [...previous, nextTemplate]);
      setSelectedPromptId(nextTemplate.id);
    },
    [aiTemplates, selectedTemplateIndex, updateAiTemplate]
  );
  const stageDetail = useMemo(() => {
    if (!stageDetailModalStage) {
      return null;
    }
    const stages = funnel?.stages ?? [];
    const currentIndex = stages.findIndex((item) => item.stage === stageDetailModalStage);
    if (currentIndex < 0) {
      return null;
    }
    const current = stages[currentIndex];
    const previous = currentIndex > 0 ? stages[currentIndex - 1] : null;
    const rateText = current.conversionRate == null || Number.isNaN(current.conversionRate)
      ? '—'
      : `${(current.conversionRate * 100).toFixed(2)}%`;
    const formula = previous
      ? `转化率 = ${current.total} / ${previous.total} = ${rateText}`
      : '首阶段（infra）无上游阶段，不计算转化率。';
    const explainLines: string[] = [];
    if (previous && current.conversionRate != null && current.conversionRate > 1) {
      explainLines.push(
        '转化率 > 100% 是正常的：这里是“阶段事件量比值”，不是“用户漏斗留存率”。一个上游事件可触发多个下游事件。'
      );
    }
    if (stageDetailModalStage === 'strategy_pipeline') {
      explainLines.push(
        'strategy_pipeline 阶段统计策略运行与信号相关事件（例如 runtime 在线、收到数据、形成 signal）。'
      );
      if (funnelExplain?.subscriptionFanout?.available && (funnelExplain.subscriptionFanout.avgStrategiesPerSymbol ?? 0) > 1) {
        explainLines.push(
          `当前平均每个 symbol 被 ${funnelExplain.subscriptionFanout.avgStrategiesPerSymbol?.toFixed(2)} 个策略复用，会放大 strategy 事件量。`
        );
      }
    }
    if (stageDetailModalStage === 'performance') {
      explainLines.push(
        'performance 阶段统计账户/持仓等性能与结果查询事件，不与 order 阶段一一对应，因此可能高于上游。'
      );
    }
    return {
      stage: current.stage,
      total: current.total,
      errors: current.errors,
      events: current.events ?? [],
      formula,
      explainLines,
      strategyRoutes: funnelExplain?.strategyTopRoutes ?? [],
      marketRoutes: funnelExplain?.marketDataTopRoutes ?? [],
      subscriptionFanout: funnelExplain?.subscriptionFanout ?? null
    };
  }, [funnel, funnelExplain, stageDetailModalStage]);

  useEffect(() => {
    const stages = funnel?.stages ?? [];
    const defaults: Record<string, boolean> = {};
    stages.forEach((stage) => {
      defaults[stage.stage] = true;
    });
    setExpandedStageEvents(defaults);
  }, [funnel]);

  const issuesSorted = useMemo(() => {
    const sorted = [...issues];
    sorted.sort((left, right) => {
      const direction = issueSort.direction === 'asc' ? 1 : -1;
      const compareText = (a: string, b: string): number => a.localeCompare(b, 'zh-CN');
      switch (issueSort.key) {
        case 'title':
          return compareText(left.title, right.title) * direction;
        case 'stage':
          return compareText(left.stage, right.stage) * direction;
        case 'severity':
          return compareText(left.severity, right.severity) * direction;
        case 'status':
          return compareText(left.status, right.status) * direction;
        case 'detectedAt':
        default: {
          const leftTs = new Date(left.detectedAt).getTime();
          const rightTs = new Date(right.detectedAt).getTime();
          return (leftTs - rightTs) * direction;
        }
      }
    });
    return sorted;
  }, [issues, issueSort.direction, issueSort.key]);

  const issueGroups = useMemo<IssueGroup[]>(() => {
    const grouped = new Map<string, AuditIssue[]>();
    issuesSorted.forEach((item) => {
      const signatureRaw = typeof item.details.signature === 'string' ? item.details.signature : '';
      const signature = signatureRaw || `${item.stage}|${item.severity}|${item.title}`;
      const current = grouped.get(signature) ?? [];
      current.push(item);
      grouped.set(signature, current);
    });
    return Array.from(grouped.entries()).map(([signature, items]) => ({
      signature,
      latest: items[0],
      items
    }));
  }, [issuesSorted]);

  const issueRows = useMemo(() => {
    const rows: Array<{ type: 'group' | 'item'; group: IssueGroup; issue: AuditIssue; isLatest: boolean }> = [];
    issueGroups.forEach((group) => {
      rows.push({ type: 'group', group, issue: group.latest, isLatest: true });
      if (expandedIssueGroups[group.signature]) {
        group.items.slice(1).forEach((item) => {
          rows.push({ type: 'item', group, issue: item, isLatest: false });
        });
      }
    });
    return rows;
  }, [expandedIssueGroups, issueGroups]);

  const selectedIssueIndex = useMemo(() => {
    if (!selectedIssueId) {
      return -1;
    }
    return issuesSorted.findIndex((item) => item.id === selectedIssueId);
  }, [issuesSorted, selectedIssueId]);

  const selectedIssue = selectedIssueIndex >= 0 ? issuesSorted[selectedIssueIndex] : null;
  const selectedIssueParams = useMemo(
    () => asRecord(selectedIssue?.details?.params),
    [selectedIssue]
  );
  const selectedIssueSymbols = useMemo(
    () =>
      Array.isArray(selectedIssue?.details?.symbols)
        ? selectedIssue.details.symbols.filter((item): item is string => typeof item === 'string')
        : [],
    [selectedIssue]
  );
  const selectedIssueCategory = useMemo(
    () => (typeof selectedIssue?.details?.category === 'string' ? selectedIssue.details.category : null),
    [selectedIssue]
  );
  const selectedIssueFixSteps = useMemo(
    () =>
      Array.isArray(selectedIssue?.details?.fix_steps)
        ? selectedIssue.details.fix_steps.filter((item): item is string => typeof item === 'string')
        : [],
    [selectedIssue]
  );
  const selectedIssueGroupIndex = useMemo(() => {
    if (!selectedIssue) {
      return -1;
    }
    const signatureRaw = typeof selectedIssue.details.signature === 'string' ? selectedIssue.details.signature : '';
    const signature = signatureRaw || `${selectedIssue.stage}|${selectedIssue.severity}|${selectedIssue.title}`;
    return issueGroups.findIndex((group) => group.signature === signature);
  }, [issueGroups, selectedIssue]);
  const selectedTraceEvent = useMemo(
    () => traceEvents.find((item) => item.eventId === selectedTraceEventId) ?? null,
    [selectedTraceEventId, traceEvents]
  );

  useEffect(() => {
    let cancelled = false;
    const loadTrace = async (): Promise<void> => {
      if (!token) {
        setTraceEvents([]);
        setTraceError('当前会话未认证，请重新登录');
        setSelectedTraceEventId(null);
        return;
      }
      if (!selectedIssue) {
        setTraceEvents([]);
        setTraceError(null);
        setSelectedTraceEventId(null);
        return;
      }
      const detailRecord = asRecord(selectedIssue.details);
      const issueParams = asRecord(detailRecord.params);
      const correlationId =
        typeof detailRecord.correlation_id === 'string'
          ? detailRecord.correlation_id
          : typeof issueParams.correlation_id === 'string'
            ? issueParams.correlation_id
            : null;
      const requestId =
        typeof detailRecord.request_id === 'string'
          ? detailRecord.request_id
          : typeof issueParams.request_id === 'string'
            ? issueParams.request_id
            : null;
      const upstreamEventId =
        typeof detailRecord.upstream_event_id === 'string'
          ? detailRecord.upstream_event_id
          : typeof issueParams.upstream_event_id === 'string'
            ? issueParams.upstream_event_id
            : null;
      if (!correlationId && !requestId && !upstreamEventId) {
        setTraceEvents([]);
        setTraceError('该事件没有 correlation/request/upstream event id，无法串联上游链路');
        setSelectedTraceEventId(null);
        return;
      }
      setTraceLoading(true);
      setTraceError(null);
      try {
        let events: AuditEventItem[] = [];
        const candidateCorrelation = correlationId || requestId;
        if (candidateCorrelation) {
          events = await fetchAuditEvents(token, {
            correlationId: candidateCorrelation,
            from: rangeQuery.from,
            to: rangeQuery.to,
            limit: 300
          });
        }
        if (events.length === 0 && upstreamEventId) {
          events = await fetchAuditEvents(token, {
            eventId: upstreamEventId,
            from: rangeQuery.from,
            to: rangeQuery.to,
            limit: 20
          });
        }
        if (cancelled) {
          return;
        }
        setTraceEvents(events);
        setSelectedTraceEventId(events[0]?.eventId ?? null);
      } catch (error) {
        if (cancelled) {
          return;
        }
        setTraceEvents([]);
        setTraceError(error instanceof Error ? error.message : '加载事件链路失败');
      } finally {
        if (!cancelled) {
          setTraceLoading(false);
        }
      }
    };
    void loadTrace();
    return () => {
      cancelled = true;
    };
  }, [rangeQuery.from, rangeQuery.to, selectedIssue, token]);

  const triggerAiAnalyze = useCallback(async () => {
    if (!token) {
      setAiAnalyzeError('当前会话未认证，请重新登录');
      return;
    }
    if (!selectedTemplate) {
      setAiAnalyzeError('请选择 AI 模板');
      return;
    }
    if (!selectedTemplate.enabled) {
      setAiAnalyzeError('当前模板未启用');
      return;
    }
    setAnalyzing(true);
    setAiAnalyzeError(null);
    try {
      const report = await analyzeAudit(token, {
        ...rangeQuery,
        promptId: selectedTemplate.id
      });
      setReports((previous) => [report, ...previous]);
    } catch (analyzeError) {
      setAiAnalyzeError(analyzeError instanceof Error ? analyzeError.message : '触发 AI 分析失败');
    } finally {
      setAnalyzing(false);
    }
  }, [rangeQuery, selectedTemplate, token]);

  const handleDeleteReport = useCallback(async (reportId: string) => {
    if (!token) {
      setIssueActionError('当前会话未认证，请重新登录');
      return;
    }
    setDeletingReportId(reportId);
    setIssueActionError(null);
    try {
      await deleteAuditReport(token, reportId);
      setReports((previous) => previous.filter((item) => item.id !== reportId));
    } catch (deleteError) {
      setIssueActionError(deleteError instanceof Error ? deleteError.message : '删除 AI 报告失败');
    } finally {
      setDeletingReportId(null);
    }
  }, [token]);

  const handleResolveIssue = useCallback(async (issueId: string) => {
    if (!token) {
      setIssueActionError('当前会话未认证，请重新登录');
      return;
    }
    setIssueActionError(null);
    try {
      const resolved = await resolveAuditIssue(token, issueId);
      setIssues((previous) => previous.map((item) => (item.id === issueId ? resolved : item)));
    } catch (resolveError) {
      setIssueActionError(resolveError instanceof Error ? resolveError.message : '处理问题失败');
    }
  }, [token]);

  const handleResolveIssueGroup = useCallback(async (group: IssueGroup) => {
    if (!token) {
      setIssueActionError('当前会话未认证，请重新登录');
      return;
    }
    setIssueActionError(null);
    try {
      const targets = group.items.filter((item) => item.status === 'open');
      if (targets.length === 0) {
        return;
      }
      const resolvedItems = await Promise.all(targets.map((item) => resolveAuditIssue(token, item.id)));
      const resolvedMap = new Map(resolvedItems.map((item) => [item.id, item]));
      setIssues((previous) => previous.map((item) => resolvedMap.get(item.id) ?? item));
    } catch (resolveError) {
      setIssueActionError(resolveError instanceof Error ? resolveError.message : '批量处理问题失败');
    }
  }, [token]);

  const handleResolveAllIssues = useCallback(async () => {
    if (!token) {
      setIssueActionError('当前会话未认证，请重新登录');
      return;
    }
    setIssueActionError(null);
    setResolvingAllIssues(true);
    try {
      const resolvedItems = await resolveAllAuditIssues(token);
      const resolvedMap = new Map(resolvedItems.map((item) => [item.id, item]));
      setIssues((previous) => previous.map((item) => resolvedMap.get(item.id) ?? item));
    } catch (resolveError) {
      setIssueActionError(resolveError instanceof Error ? resolveError.message : '批量清除问题失败');
    } finally {
      setResolvingAllIssues(false);
    }
  }, [token]);

  const toggleIssueSort = useCallback((key: IssueSortKey) => {
    setIssueSort((previous) => {
      if (previous.key === key) {
        return { key, direction: previous.direction === 'asc' ? 'desc' : 'asc' };
      }
      return { key, direction: key === 'detectedAt' ? 'desc' : 'asc' };
    });
  }, []);

  const handleDateRangeChange = useCallback(
    (key: keyof DateRange) => (event: ChangeEvent<HTMLInputElement>) => {
      setDateRange((previous) => normalizeRange({ ...previous, [key]: event.target.value }));
    },
    []
  );

  const handleToolboxParamChange = useCallback(
    (key: string) => (event: ChangeEvent<HTMLInputElement>) => {
      const value = event.target.value;
      setToolboxParamsRaw((previous) => ({
        ...previous,
        [key]: value
      }));
    },
    []
  );

  const runTool = useCallback(
    async (tool: AuditToolDefinition, paramsRaw: Record<string, string>) => {
      if (!token) {
        setToolboxError('当前会话未认证，请重新登录');
        return;
      }
      setToolboxRunning(true);
      setToolboxError(null);
      setToolboxRunResult(null);
      try {
        const params = Object.entries(paramsRaw).reduce<Record<string, unknown>>((acc, [key, raw]) => {
          if (raw.trim() === '') {
            return acc;
          }
          acc[key] = coerceToolParamValue(raw);
          return acc;
        }, {});
        const result = await runAuditToolboxTool(token, tool.id, params);
        setToolboxRunResult(result);
        void loadData();
      } catch (toolError) {
        setToolboxError(toolError instanceof Error ? toolError.message : '执行工具失败');
      } finally {
        setToolboxRunning(false);
      }
    },
    [loadData, token]
  );

  const handleRunToolbox = useCallback(async () => {
    if (!selectedTool) {
      return;
    }
    await runTool(selectedTool, toolboxParamsRaw);
  }, [runTool, selectedTool, toolboxParamsRaw]);

  const handleQuickRunTool = useCallback(
    async (toolId: string) => {
      const tool = toolboxTools.find((item) => item.id === toolId);
      if (!tool) {
        return;
      }
      setSelectedToolId(tool.id);
      const defaults = Object.entries(tool.defaultParams).reduce<Record<string, string>>((acc, [key, value]) => {
        acc[key] = value == null ? '' : String(value);
        return acc;
      }, {});
      setToolboxParamsRaw(defaults);
      await runTool(tool, defaults);
    },
    [runTool, toolboxTools]
  );

  const pollSignalMonitor = useCallback(async () => {
    if (!token || !signalMonitorStartedAt) {
      return;
    }
    setSignalMonitorBusy(true);
    setSignalMonitorError(null);
    try {
      const nowIso = new Date().toISOString();
      const fromIso = signalMonitorLastPolledAt ?? signalMonitorStartedAt;
      const strategyPayload = await fetchStrategies(token, { compact: true });
      const monitoredStrategies = strategyPayload.strategies.filter((item) => {
        if (!item.enabled) {
          return false;
        }
        if (signalMonitorStrategyFilter === 'active') {
          return Boolean(item.active);
        }
        return true;
      });
      const runtimePairs = await Promise.all(
        monitoredStrategies.map(async (strategy) => {
          try {
            const runtime = await fetchStrategyRuntimeDetail(token, {
              strategyId: strategy.id,
              refresh: true
            });
            return [strategy, runtime] as const;
          } catch {
            return [strategy, null] as const;
          }
        })
      );
      const [events, ordersResult] = await Promise.all([
        fetchAuditEvents(token, {
          from: fromIso,
          to: nowIso,
          limit: 1000
        }),
        listOrders(token, {
          page: 1,
          pageSize: 300,
          start: fromIso,
          end: nowIso
        })
      ]);

      const refToStrategyId = new Map<string, string>();
      for (const strategy of monitoredStrategies) {
        const strategyId = String(strategy.id);
        refToStrategyId.set(normalizeStrategyRef(strategyId), strategyId);
        refToStrategyId.set(normalizeStrategyRef(strategy.name), strategyId);
      }

      const detailsByStrategy = new Map<string, MonitorDetailItem[]>();
      const appendDetail = (strategyId: string, detail: MonitorDetailItem) => {
        const existing = detailsByStrategy.get(strategyId) ?? [];
        existing.push(detail);
        detailsByStrategy.set(strategyId, existing);
      };

      const signalCountByStrategy = new Map<string, number>();
      const riskCountByStrategy = new Map<string, number>();
      const orderCountByStrategy = new Map<string, number>();

      for (const event of events) {
        const refs = [
          normalizeStrategyRef(event.strategyId),
          normalizeStrategyRef(event.params?.strategy_id),
          normalizeStrategyRef(event.params?.strategy_name)
        ].filter(Boolean);
        const mappedId = refs.map((ref) => refToStrategyId.get(ref) ?? '').find(Boolean);
        if (!mappedId) {
          continue;
        }
        const stage = String(event.stage ?? '').toLowerCase();
        const eventName = String(event.eventName ?? '').toLowerCase();
        const time = event.eventTime || nowIso;
        if (stage === 'strategy_pipeline' || eventName.includes('signal')) {
          signalCountByStrategy.set(mappedId, (signalCountByStrategy.get(mappedId) ?? 0) + 1);
          appendDetail(mappedId, {
            time,
            stage: 'signal',
            message: event.eventName,
            metadata: event.params
          });
          continue;
        }
        if (stage === 'risk_pipeline') {
          riskCountByStrategy.set(mappedId, (riskCountByStrategy.get(mappedId) ?? 0) + 1);
          appendDetail(mappedId, {
            time,
            stage: 'risk',
            message: event.eventName,
            metadata: event.params
          });
          continue;
        }
        if (stage === 'order_pipeline') {
          orderCountByStrategy.set(mappedId, (orderCountByStrategy.get(mappedId) ?? 0) + 1);
          appendDetail(mappedId, {
            time,
            stage: 'order',
            message: event.eventName,
            metadata: event.params
          });
        }
      }

      for (const order of ordersResult.items) {
        const mappedId = refToStrategyId.get(normalizeStrategyRef(order.strategy))
          ?? refToStrategyId.get(normalizeStrategyRef(order.strategyName))
          ?? '';
        if (!mappedId) {
          continue;
        }
        orderCountByStrategy.set(mappedId, (orderCountByStrategy.get(mappedId) ?? 0) + 1);
        appendDetail(mappedId, {
          time: order.createdAt || order.updatedAt,
          stage: 'order',
          message: `${order.side.toUpperCase()} ${order.symbol} ${order.status}`,
          metadata: {
            order_id: order.id,
            order_source: order.orderSource,
            strategy_name: order.strategyName
          }
        });
      }

      setSignalMonitorStrategies((previous) => {
        const next: Record<string, StrategySignalMonitorState> = { ...previous };
        for (const [strategy, runtimePayload] of runtimePairs) {
          const strategyId = String(strategy.id);
          const telemetry = parseRuntimeTelemetry(runtimePayload as Record<string, unknown> | null);
          const existing = next[strategyId];
          const newDetails: MonitorDetailItem[] = [];
          const latestSignalLog = asObj(telemetry.latestSignalLog);
          const signalMessageRaw = latestSignalLog?.message;
          const signalMessage = typeof signalMessageRaw === 'string' ? signalMessageRaw : '';
          if (signalMessage) {
            newDetails.push({
              time: String(latestSignalLog?.time ?? latestSignalLog?.ts ?? nowIso),
              stage: 'signal',
              message: signalMessage,
              metadata: asObj(latestSignalLog?.details) ?? undefined
            });
          }
          newDetails.push({
            time: nowIso,
            stage: 'subscription',
            message: `${telemetry.subscriptionStatusCode || 'unknown'} ${telemetry.subscriptionStatusReason || ''}`.trim(),
            metadata: {
              stream_status: telemetry.streamStatus,
              last_bar_at: telemetry.lastBarAt,
              execution_status: telemetry.executionStatusCode
            }
          });
          const runtimeSignalDelta = Math.max(0, telemetry.signalsGenerated - (existing?.signalCount ?? 0));
          const eventSignalDelta = signalCountByStrategy.get(strategyId) ?? 0;
          const riskDelta = riskCountByStrategy.get(strategyId) ?? 0;
          const orderDelta = orderCountByStrategy.get(strategyId) ?? 0;
          const mergedDetails = appendMonitorDetails(
            existing?.details ?? [],
            [...(detailsByStrategy.get(strategyId) ?? []), ...newDetails]
          );
          const lastSignal = mergedDetails.filter((item) => item.stage === 'signal');
          const lastRisk = mergedDetails.filter((item) => item.stage === 'risk');
          const lastOrder = mergedDetails.filter((item) => item.stage === 'order');
          next[strategyId] = {
            strategyId,
            strategyName: strategy.name,
            strategyType: String(strategy.strategy_type ?? ''),
            active: strategy.active,
            enabled: strategy.enabled,
            pollCount: (existing?.pollCount ?? 0) + 1,
            subscriptionHealthyCount:
              (existing?.subscriptionHealthyCount ?? 0)
              + (telemetry.subscriptionStatusCode.toLowerCase() === 'ok' ? 1 : 0),
            signalCount: (existing?.signalCount ?? 0) + eventSignalDelta + runtimeSignalDelta,
            riskCount: (existing?.riskCount ?? 0) + riskDelta,
            orderCount: (existing?.orderCount ?? 0) + orderDelta,
            lastSubscriptionAt: nowIso,
            lastSignalAt: lastSignal[lastSignal.length - 1]?.time ?? existing?.lastSignalAt ?? null,
            lastRiskAt: lastRisk[lastRisk.length - 1]?.time ?? existing?.lastRiskAt ?? null,
            lastOrderAt: lastOrder[lastOrder.length - 1]?.time ?? existing?.lastOrderAt ?? null,
            latestStatus: telemetry.subscriptionStatusCode || 'unknown',
            details: mergedDetails
          };
        }
        return next;
      });
      setSignalMonitorLastPolledAt(nowIso);
      setSignalMonitorPollCount((previous) => previous + 1);
    } catch (monitorError) {
      setSignalMonitorError(monitorError instanceof Error ? monitorError.message : '策略信号自检执行失败');
    } finally {
      setSignalMonitorBusy(false);
    }
  }, [signalMonitorLastPolledAt, signalMonitorStartedAt, signalMonitorStrategyFilter, token]);

  const handleStartSignalMonitor = useCallback(() => {
    const startedAt = new Date().toISOString();
    setSignalMonitorRunning(true);
    setSignalMonitorStartedAt(startedAt);
    setSignalMonitorLastPolledAt(startedAt);
    setSignalMonitorPollCount(0);
    setSignalMonitorStrategies({});
    setSignalMonitorError(null);
    setSignalMonitorAiResult(null);
    setSignalMonitorAiError(null);
  }, []);

  const handleStopSignalMonitor = useCallback(() => {
    setSignalMonitorRunning(false);
    setSignalMonitorBusy(false);
  }, []);

  useEffect(() => {
    if (!signalMonitorRunning) {
      return;
    }
    void pollSignalMonitor();
    const timer = window.setInterval(() => {
      void pollSignalMonitor();
    }, 15000);
    return () => {
      window.clearInterval(timer);
    };
  }, [pollSignalMonitor, signalMonitorRunning]);

  const signalMonitorStrategyRows = useMemo(
    () => Object.values(signalMonitorStrategies).sort((a, b) => a.strategyName.localeCompare(b.strategyName)),
    [signalMonitorStrategies]
  );

  const signalMonitorSummary = useMemo(() => {
    const summary = {
      strategyCount: signalMonitorStrategyRows.length,
      subscriptionHealthyTotal: 0,
      signalTotal: 0,
      riskTotal: 0,
      orderTotal: 0
    };
    for (const row of signalMonitorStrategyRows) {
      summary.subscriptionHealthyTotal += row.subscriptionHealthyCount;
      summary.signalTotal += row.signalCount;
      summary.riskTotal += row.riskCount;
      summary.orderTotal += row.orderCount;
    }
    return summary;
  }, [signalMonitorStrategyRows]);

  const buildSignalMonitorPayload = useCallback(() => {
    return {
      monitor_started_at: signalMonitorStartedAt,
      monitor_last_polled_at: signalMonitorLastPolledAt,
      monitor_poll_count: signalMonitorPollCount,
      strategy_stats: signalMonitorStrategyRows.map((item) => ({
        strategy_id: item.strategyId,
        strategy_name: item.strategyName,
        strategy_type: item.strategyType,
        active: item.active,
        enabled: item.enabled,
        poll_count: item.pollCount,
        subscription_healthy_count: item.subscriptionHealthyCount,
        signal_count: item.signalCount,
        risk_count: item.riskCount,
        order_count: item.orderCount,
        last_subscription_at: item.lastSubscriptionAt,
        last_signal_at: item.lastSignalAt,
        last_risk_at: item.lastRiskAt,
        last_order_at: item.lastOrderAt,
        latest_status: item.latestStatus
      })),
      strategy_details: signalMonitorStrategyRows.map((item) => ({
        strategy_id: item.strategyId,
        strategy_name: item.strategyName,
        details: item.details
      }))
    };
  }, [signalMonitorLastPolledAt, signalMonitorPollCount, signalMonitorStartedAt, signalMonitorStrategyRows]);

  const handleCopyAndSendSignalMonitorAi = useCallback(async () => {
    if (!token) {
      setSignalMonitorAiError('当前会话未认证，请重新登录');
      return;
    }
    const payload = buildSignalMonitorPayload();
    const payloadText = JSON.stringify(payload, null, 2);
    try {
      await navigator.clipboard.writeText(payloadText);
    } catch {
      setSignalMonitorAiError('复制监控记录失败，请检查浏览器剪贴板权限');
      return;
    }
    setSignalMonitorAiRunning(true);
    setSignalMonitorAiError(null);
    setSignalMonitorAiResult(null);
    try {
      const result = await runAuditMonitorAiAnalyze(token, {
        promptId: selectedTemplate?.id || 'audit-signal-monitor-default',
        variables: payload
      });
      if (!result.ok) {
        setSignalMonitorAiError(result.error || 'AI 分析失败');
        return;
      }
      const jsonPayload = asObj(result.json);
      const summaryRaw = jsonPayload?.summary ?? result.text ?? '';
      const summary = typeof summaryRaw === 'string' ? summaryRaw : JSON.stringify(summaryRaw);
      const globalActions = jsonPayload?.global_actions;
      const suggestions = Array.isArray(globalActions)
        ? globalActions.map((item) => String(item))
        : [];
      setSignalMonitorAiResult({
        summary,
        suggestions,
        raw: jsonPayload
      });
    } catch (aiError) {
      setSignalMonitorAiError(aiError instanceof Error ? aiError.message : 'AI 分析失败');
    } finally {
      setSignalMonitorAiRunning(false);
    }
  }, [buildSignalMonitorPayload, selectedTemplate?.id, token]);

  if (loading) {
    return <LoadingIndicator message="加载审计面板中..." />;
  }

  return (
    <div className={layoutStyles.page}>
      <PageHeader
        title="Audit 分析"
        description="按漏斗阶段追踪事件转化、识别异常并生成 AI 诊断建议。"
        actions={[
          {
            label: refreshing ? '刷新中...' : '刷新数据',
            variant: 'outline',
            onClick: () => {
              void loadData();
            },
            disabled: refreshing
          }
        ]}
      />

      <div className={styles.pageContent}>
        {error ? <div className={styles.errorBanner}>{error}</div> : null}
        {issueActionError ? <div className={styles.warningBanner}>{issueActionError}</div> : null}

        <section className={styles.filterBar}>
          <span className={styles.filterLabel}>时间范围</span>
          <div className={styles.dateInputs}>
            <input
              id="audit-date-start"
              type="date"
              className={styles.dateInput}
              value={dateRange.start}
              onChange={handleDateRangeChange('start')}
              aria-label="审计开始日期"
            />
            <span className={styles.dateSeparator}>至</span>
            <input
              id="audit-date-end"
              type="date"
              className={styles.dateInput}
              value={dateRange.end}
              onChange={handleDateRangeChange('end')}
              aria-label="审计结束日期"
            />
          </div>
          <span className={styles.filterHint}>
            当前范围：{dateRange.start || '—'} ~ {dateRange.end || '—'}
          </span>
        </section>

        <section className={styles.summaryGrid}>
          <article className={styles.summaryCard}>
            <span className={styles.summaryLabel}>总事件数</span>
            <span className={styles.summaryValue}>{funnel?.totalEvents ?? 0}</span>
          </article>
          <article className={styles.summaryCard}>
            <span className={styles.summaryLabel}>未处理问题</span>
            <span className={styles.summaryValue}>{openIssueCount}</span>
          </article>
          <article className={styles.summaryCard}>
            <span className={styles.summaryLabel}>高优先级问题</span>
            <span className={styles.summaryValue}>{criticalIssueCount}</span>
          </article>
          <article className={styles.summaryCard}>
            <span className={styles.summaryLabel}>AI 报告</span>
            <span className={styles.summaryValue}>{reports.length}</span>
          </article>
          <article className={styles.summaryCard}>
            <span className={styles.summaryLabel}>采集接口调用数</span>
            <span className={styles.summaryValue}>{collectorStats?.requestCount ?? 0}</span>
          </article>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <h2>Watchdog Collector</h2>
            <span className={styles.panelMeta}>{collectorStats?.available ? '在线' : '不可用'}</span>
          </div>
          <div className={styles.collectorStats}>
            <span>接收事件: {collectorStats?.accepted ?? 0}</span>
            <span>丢弃事件: {collectorStats?.dropped ?? 0}</span>
            <span>转发成功: {collectorStats?.forwarded ?? 0}</span>
            <span>
              转发失败: {collectorStats?.forwardFailures ?? 0}
              {(collectorStats?.recentForwardFailures?.length ?? 0) > 0 ? (
                <button
                  type="button"
                  className={styles.inlineLinkButton}
                  onClick={() => {
                    setCollectorFailureModalOpen(true);
                  }}
                >
                  查看详情
                </button>
              ) : null}
            </span>
            <span>队列长度: {collectorStats?.queueSize ?? 0}</span>
            <span>最近转发: {formatTimestamp(collectorStats?.lastForwardAt)}</span>
          </div>
          {collectorStats?.detail ? <div className={styles.warningBanner}>{collectorStats.detail}</div> : null}
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <h2>漏斗阶段</h2>
            <span className={styles.panelMeta}>
              {formatTimestamp(funnel?.from)} ~ {formatTimestamp(funnel?.to)}
            </span>
          </div>
          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>阶段</th>
                  <th>事件数</th>
                  <th>异常数</th>
                  <th>转化率</th>
                  <th>详情</th>
                </tr>
              </thead>
              <tbody>
                {(funnel?.stages ?? []).map((stage) => (
                  <Fragment key={stage.stage}>
                    <tr>
                      <td>
                        <button
                          type="button"
                          className={styles.inlineLinkButton}
                          onClick={() => {
                            setExpandedStageEvents((previous) => ({
                              ...previous,
                              [stage.stage]: !previous[stage.stage]
                            }));
                          }}
                        >
                          {expandedStageEvents[stage.stage] ? '收起' : `展开 ${stage.events.length} 个 event`}
                        </button>
                        {STAGE_LABELS[stage.stage] ?? stage.stage}
                      </td>
                      <td>{stage.total}</td>
                      <td>{stage.errors}</td>
                      <td>{formatPercent(stage.conversionRate)}</td>
                      <td>
                        <button
                          type="button"
                          className={styles.inlineButton}
                          onClick={() => {
                            setStageDetailModalStage(stage.stage);
                          }}
                        >
                          查看
                        </button>
                      </td>
                    </tr>
                    {expandedStageEvents[stage.stage]
                      ? stage.events.map((event) => (
                          <tr key={`${stage.stage}-${event.eventName}`} className={styles.stageEventRow}>
                            <td>{`  ↳ ${event.eventName}`}</td>
                            <td>{event.total}</td>
                            <td>{event.errors}</td>
                            <td>—</td>
                            <td>event</td>
                          </tr>
                        ))
                      : null}
                  </Fragment>
                ))}
                {(funnel?.stages ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className={styles.emptyCell}>
                      暂无漏斗数据
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <h2>异常问题（按签名聚合）</h2>
            <div className={styles.panelHeaderActions}>
              <span className={styles.panelMeta}>共 {issues.length} 条，分组 {issueGroups.length}</span>
              <button
                type="button"
                className={styles.inlineButton}
                onClick={() => {
                  void handleResolveAllIssues();
                }}
                disabled={resolvingAllIssues || issues.every((item) => item.status !== 'open')}
              >
                {resolvingAllIssues ? '清除中...' : '一键清除'}
              </button>
            </div>
          </div>
          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>
                    <button type="button" className={styles.sortButton} onClick={() => toggleIssueSort('title')}>
                      问题
                    </button>
                  </th>
                  <th>
                    <button type="button" className={styles.sortButton} onClick={() => toggleIssueSort('stage')}>
                      阶段
                    </button>
                  </th>
                  <th>
                    <button type="button" className={styles.sortButton} onClick={() => toggleIssueSort('severity')}>
                      严重级别
                    </button>
                  </th>
                  <th>
                    <button type="button" className={styles.sortButton} onClick={() => toggleIssueSort('status')}>
                      状态
                    </button>
                  </th>
                  <th>
                    <button type="button" className={styles.sortButton} onClick={() => toggleIssueSort('detectedAt')}>
                      发现时间
                    </button>
                  </th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {issueRows.map((row) => (
                  <tr
                    key={`${row.group.signature}-${row.issue.id}-${row.type}`}
                    className={row.type === 'item' ? styles.issueChildRow : undefined}
                  >
                    <td>
                      {row.type === 'group' && row.group.items.length > 1 ? (
                        <button
                          type="button"
                          className={styles.inlineLinkButton}
                          onClick={() => {
                            setExpandedIssueGroups((previous) => ({
                              ...previous,
                              [row.group.signature]: !previous[row.group.signature]
                            }));
                          }}
                        >
                          {expandedIssueGroups[row.group.signature] ? '收起' : `展开 ${row.group.items.length} 条`}
                        </button>
                      ) : null}
                      {row.issue.title}
                    </td>
                    <td>{row.issue.stage}</td>
                    <td>{row.issue.severity}</td>
                    <td>{row.issue.status}</td>
                    <td>{formatTimestamp(row.issue.detectedAt)}</td>
                    <td>
                      <button
                        type="button"
                        className={styles.inlineButton}
                        onClick={() => {
                          setSelectedIssueId(row.issue.id);
                        }}
                      >
                        查看
                      </button>
                      {row.type === 'group' ? (
                        <button
                          type="button"
                          className={styles.inlineButton}
                          onClick={() => {
                            void handleResolveIssueGroup(row.group);
                          }}
                          disabled={!row.group.items.some((item) => item.status === 'open')}
                        >
                          Done
                        </button>
                      ) : (
                        <span className={styles.panelMeta}>组内项</span>
                      )}
                    </td>
                  </tr>
                ))}
                {issueRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className={styles.emptyCell}>
                      暂无异常问题
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <h2>AI 模板管理</h2>
            <div className={styles.panelHeaderActions}>
              <button type="button" className={styles.inlineButton} onClick={addAiTemplate}>
                新增模板
              </button>
              <button
                type="button"
                className={styles.inlineButton}
                onClick={() => void handleSaveAiTemplates()}
                disabled={aiTemplateSaving}
              >
                {aiTemplateSaving ? '保存中...' : '保存模板'}
              </button>
              <button type="button" className={styles.inlineButton} onClick={() => setAiLogModalOpen(true)}>
                AI 日志
              </button>
            </div>
          </div>
          <div className={styles.panelMeta}>
            支持占位符：&#123;&#123;from&#125;&#125;、&#123;&#123;to&#125;&#125;、&#123;&#123;strategy_id&#125;&#125;、
            &#123;&#123;total_events&#125;&#125;、&#123;&#123;total_errors&#125;&#125;、&#123;&#123;open_issues&#125;&#125;、
            &#123;&#123;stage_summary&#125;&#125;、&#123;&#123;top_error_events&#125;&#125;、&#123;&#123;issue_samples&#125;&#125;
          </div>
          {aiTemplatesUpdatedAt ? (
            <div className={styles.panelMeta}>最近更新：{formatTimestamp(aiTemplatesUpdatedAt)}</div>
          ) : null}
          {aiTemplateError ? <div className={styles.warningBanner}>{aiTemplateError}</div> : null}
          {aiTemplates.length === 0 || !selectedTemplate ? (
            <div className={styles.emptyReport}>暂无模板</div>
          ) : (
            <div className={styles.templateCard}>
              <div className={styles.templateHeader}>
                <div className={styles.templateNameGroup}>
                  <input
                    className={styles.templateInput}
                    list="audit-template-options"
                    value={selectedTemplate.name}
                    placeholder="输入或选择模板"
                    onChange={(event) => handleTemplateNameInput(event.target.value)}
                  />
                  <datalist id="audit-template-options">
                    {aiTemplates.map((template) => (
                      <option key={template.id} value={template.name} />
                    ))}
                  </datalist>
                </div>
                <div className={styles.templateActions}>
                  <label className={styles.templateToggle}>
                    <input
                      type="checkbox"
                      checked={selectedTemplate.enabled}
                      onChange={(event) =>
                        updateAiTemplate(selectedTemplateIndex, { enabled: event.target.checked })
                      }
                    />
                    启用
                  </label>
                  <button
                    type="button"
                    className={styles.inlineButton}
                    onClick={() => removeAiTemplate(selectedTemplate.id)}
                  >
                    删除
                  </button>
                </div>
              </div>
              <textarea
                className={styles.templateTextarea}
                value={selectedTemplate.template}
                onChange={(event) =>
                  updateAiTemplate(selectedTemplateIndex, { template: event.target.value })
                }
              />
              <div className={styles.templateFooter}>
                {aiAnalyzeError ? <span className={styles.inlineWarning}>{aiAnalyzeError}</span> : null}
                <button
                  type="button"
                  className={styles.inlineButton}
                  onClick={() => {
                    void triggerAiAnalyze();
                  }}
                  disabled={analyzing}
                >
                  {analyzing ? '分析中...' : '发送到 AI'}
                </button>
              </div>
              <div className={styles.templateMeta}>
                <span>ID: {selectedTemplate.id}</span>
                <span>更新时间: {formatTimestamp(selectedTemplate.updatedAt)}</span>
              </div>
            </div>
          )}
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <h2>AI 报告</h2>
            <div className={styles.panelHeaderActions}>
              <span className={styles.panelMeta}>
                当前模板：{selectedTemplate?.name || '默认模板'}
              </span>
              <span className={styles.panelMeta}>最新 {reports.length} 条</span>
            </div>
          </div>
          <div className={styles.reportList}>
            {reports.length === 0 ? <div className={styles.emptyReport}>暂无 AI 报告</div> : null}
            {reports.map((report) => (
              <article key={report.id} className={styles.reportCard}>
                <header className={styles.reportHeader}>
                  <strong>{report.id}</strong>
                  <div className={styles.reportActions}>
                    <span>{formatTimestamp(report.createdAt)}</span>
                    <button
                      type="button"
                      className={styles.inlineButton}
                      onClick={() => {
                        void handleDeleteReport(report.id);
                      }}
                      disabled={deletingReportId === report.id}
                    >
                      {deletingReportId === report.id ? '删除中...' : '删除'}
                    </button>
                  </div>
                </header>
                <p className={styles.reportSummary}>{report.summary || '—'}</p>
                <ul className={styles.reportSuggestions}>
                  {report.suggestions.length === 0 ? <li>暂无建议</li> : null}
                  {report.suggestions.map((item, index) => (
                    <li key={`${report.id}-${index}`}>{item}</li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <h2>排障工具箱</h2>
            <span className={styles.panelMeta}>执行排查/修复脚本并查看输出</span>
          </div>
          {toolboxError ? <div className={styles.warningBanner}>{toolboxError}</div> : null}
          {toolboxLoading ? <div className={styles.panelMeta}>加载工具中...</div> : null}
          {!toolboxLoading && toolboxTools.length === 0 ? <div className={styles.emptyReport}>暂无可用工具</div> : null}
          {toolboxTools.length > 0 ? (
            <div className={styles.toolboxLayout}>
              <div className={styles.toolboxConfig}>
                <div className={styles.toolboxQuickActions}>
                  <button
                    type="button"
                    className={styles.inlineButton}
                    disabled={toolboxRunning || !toolboxTools.some((item) => item.id === 'strategy_subscription_runtime_check')}
                    onClick={() => {
                      void handleQuickRunTool('strategy_subscription_runtime_check');
                    }}
                  >
                    订阅状态自检
                  </button>
                  <button
                    type="button"
                    className={styles.inlineButton}
                    disabled={toolboxRunning || !toolboxTools.some((item) => item.id === 'services_healthz_check')}
                    onClick={() => {
                      void handleQuickRunTool('services_healthz_check');
                    }}
                  >
                    服务健康自检
                  </button>
                </div>
                <div className={styles.failureReason}>策略交易信号自检</div>
                <label className={styles.toolboxField}>
                  <span>策略过滤</span>
                  <select
                    className={styles.toolboxSelect}
                    value={signalMonitorStrategyFilter}
                    onChange={(event) => setSignalMonitorStrategyFilter(event.target.value as SignalMonitorStrategyFilter)}
                  >
                    <option value="active">仅已启动策略（默认）</option>
                    <option value="enabled">全部启用策略</option>
                  </select>
                </label>
                <div className={styles.toolboxQuickActions}>
                  <button
                    type="button"
                    className={styles.inlineButton}
                    disabled={signalMonitorRunning || signalMonitorBusy}
                    onClick={handleStartSignalMonitor}
                  >
                    {signalMonitorBusy && signalMonitorPollCount === 0 ? '启动中...' : '运行监控'}
                  </button>
                  <button
                    type="button"
                    className={styles.inlineButton}
                    disabled={!signalMonitorRunning}
                    onClick={handleStopSignalMonitor}
                  >
                    停止监控
                  </button>
                  <button
                    type="button"
                    className={styles.inlineButton}
                    disabled={signalMonitorBusy || signalMonitorStrategyRows.length === 0 || signalMonitorAiRunning}
                    onClick={() => {
                      void handleCopyAndSendSignalMonitorAi();
                    }}
                  >
                    {signalMonitorAiRunning ? 'AI 分析中...' : '复制监控信息并发送给AI'}
                  </button>
                </div>
                <div className={styles.panelMeta}>
                  状态：{signalMonitorRunning ? '监控中' : '已停止'} · 轮询次数：{signalMonitorPollCount} · 开始时间：
                  {formatTimestamp(signalMonitorStartedAt)} · 最近刷新：{formatTimestamp(signalMonitorLastPolledAt)}
                </div>
                <div className={styles.panelMeta}>
                  汇总：策略 {signalMonitorSummary.strategyCount} 个 · 订阅健康累计 {signalMonitorSummary.subscriptionHealthyTotal} · 信号事件
                  {signalMonitorSummary.signalTotal} · 风控事件 {signalMonitorSummary.riskTotal} · 订单事件 {signalMonitorSummary.orderTotal}
                </div>
                {signalMonitorError ? <div className={styles.warningBanner}>{signalMonitorError}</div> : null}
                {signalMonitorAiError ? <div className={styles.warningBanner}>{signalMonitorAiError}</div> : null}
                {signalMonitorStrategyRows.length > 0 ? (
                  <div className={styles.tableWrapper}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>策略</th>
                          <th>订阅健康</th>
                          <th>信号数</th>
                          <th>风控数</th>
                          <th>订单数</th>
                          <th>最近信号</th>
                          <th>最近订单</th>
                        </tr>
                      </thead>
                      <tbody>
                        {signalMonitorStrategyRows.map((item) => (
                          <tr key={item.strategyId}>
                            <td>
                              <div>{item.strategyName}</div>
                              <div className={styles.panelMeta}>{item.strategyType || '—'}</div>
                            </td>
                            <td>{item.subscriptionHealthyCount}</td>
                            <td>{item.signalCount}</td>
                            <td>{item.riskCount}</td>
                            <td>{item.orderCount}</td>
                            <td>{formatTimestamp(item.lastSignalAt)}</td>
                            <td>{formatTimestamp(item.lastOrderAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className={styles.emptyReport}>尚未产生监控样本，点击“运行监控”后会持续输出每个策略统计。</div>
                )}
                {signalMonitorStrategyRows.length > 0 ? (
                  <>
                    <div className={styles.failureReason}>监控详情（按策略）</div>
                    <pre className={styles.jsonBlock}>
                      {JSON.stringify(
                        signalMonitorStrategyRows.map((item) => ({
                          strategy_id: item.strategyId,
                          strategy_name: item.strategyName,
                          details: item.details
                        })),
                        null,
                        2
                      )}
                    </pre>
                  </>
                ) : null}
                {signalMonitorAiResult ? (
                  <>
                    <div className={styles.failureReason}>AI 结论</div>
                    <div className={styles.aiSummaryText}>{signalMonitorAiResult.summary || '—'}</div>
                    <ul className={styles.reportSuggestions}>
                      {signalMonitorAiResult.suggestions.length === 0 ? <li>暂无建议</li> : null}
                      {signalMonitorAiResult.suggestions.map((item, index) => (
                        <li key={`monitor-ai-${index}`}>{item}</li>
                      ))}
                    </ul>
                    <pre className={styles.jsonBlock}>{JSON.stringify(signalMonitorAiResult.raw ?? {}, null, 2)}</pre>
                  </>
                ) : null}
                <label className={styles.toolboxField}>
                  <span>工具</span>
                  <select
                    className={styles.toolboxSelect}
                    value={selectedToolId}
                    onChange={(event) => setSelectedToolId(event.target.value)}
                  >
                    {toolboxTools.map((tool) => (
                      <option key={tool.id} value={tool.id}>
                        {tool.title}
                      </option>
                    ))}
                  </select>
                </label>
                {selectedTool ? (
                  <>
                    <div className={styles.panelMeta}>
                      分类：{selectedTool.category} · {selectedTool.description}
                    </div>
                    <div className={styles.toolboxParams}>
                      {Object.keys(selectedTool.defaultParams).length === 0 ? (
                        <div className={styles.panelMeta}>该工具无需参数</div>
                      ) : (
                        Object.entries(selectedTool.defaultParams).map(([key]) => (
                          <label key={key} className={styles.toolboxField}>
                            <span>{key}</span>
                            <input
                              className={styles.toolboxInput}
                              value={toolboxParamsRaw[key] ?? ''}
                              onChange={handleToolboxParamChange(key)}
                            />
                          </label>
                        ))
                      )}
                    </div>
                    <div>
                      <button
                        type="button"
                        className={styles.inlineButton}
                        onClick={() => {
                          void handleRunToolbox();
                        }}
                        disabled={toolboxRunning}
                      >
                        {toolboxRunning ? '执行中...' : '运行工具'}
                      </button>
                    </div>
                  </>
                ) : null}
              </div>
              <div className={styles.toolboxOutput}>
                {toolboxRunResult ? (
                  <>
                    <div
                      className={`${styles.toolboxResult} ${
                        toolboxRunResult.success ? styles.toolboxResultOk : styles.toolboxResultFailed
                      }`}
                    >
                      <strong>{toolboxRunResult.success ? '执行成功' : '执行失败'}</strong>
                      <span>{toolboxRunResult.summary || '—'}</span>
                      <span>
                        {formatTimestamp(toolboxRunResult.startedAt)} ~ {formatTimestamp(toolboxRunResult.finishedAt)}
                      </span>
                    </div>
                    <div className={styles.failureReason}>输出日志</div>
                    <pre className={styles.jsonBlock}>
                      {(toolboxRunResult.outputLines ?? []).join('\n') || '(无输出)'}
                    </pre>
                    <div className={styles.failureReason}>最终结果</div>
                    <pre className={styles.jsonBlock}>{JSON.stringify(toolboxRunResult.result ?? {}, null, 2)}</pre>
                  </>
                ) : (
                  <div className={styles.emptyReport}>请选择工具并点击“运行工具”</div>
                )}
              </div>
            </div>
          ) : null}
        </section>
      </div>
      <Modal
        open={Boolean(selectedIssue)}
        onClose={() => setSelectedIssueId(null)}
        title={selectedIssue?.title ?? '异常详情'}
        subtitle={
          selectedIssue
            ? `${selectedIssue.stage} · ${selectedIssue.severity} · ${formatTimestamp(selectedIssue.detectedAt)}`
            : undefined
        }
        size="lg"
      >
        {selectedIssue ? (
          <div className={styles.modalBody}>
                <>
            <div className={styles.failureHeader}>
              <strong>状态：{selectedIssue.status}</strong>
              <span>{selectedIssue.eventId ?? '—'}</span>
            </div>
            <div className={styles.funnelExplainSummary}>
              <span>
                调用者：
                <strong>
                  {typeof selectedIssueParams.caller_service === 'string'
                    ? selectedIssueParams.caller_service
                    : 'unknown'}
                </strong>
              </span>
              <span>
                客户端：
                <strong>
                  {typeof selectedIssueParams.client_ip === 'string'
                    ? selectedIssueParams.client_ip
                    : '—'}
                </strong>
              </span>
              <span>
                策略：
                <strong>{typeof selectedIssue.details.strategy_id === 'string' ? selectedIssue.details.strategy_id : '—'}</strong>
              </span>
              <span>
                标的：
                <strong>
                  {selectedIssueSymbols.join(', ') || '—'}
                </strong>
              </span>
            </div>
            <div className={styles.funnelExplainSummary}>
              <span>
                correlation：
                <strong>
                  {typeof selectedIssue.details.correlation_id === 'string'
                    ? selectedIssue.details.correlation_id
                    : '—'}
                </strong>
              </span>
              <span>
                request：
                <strong>
                  {typeof selectedIssue.details.request_id === 'string'
                    ? selectedIssue.details.request_id
                    : typeof selectedIssueParams.request_id === 'string'
                      ? selectedIssueParams.request_id
                      : '—'}
                </strong>
              </span>
              <span>
                upstream_event：
                <strong>
                  {typeof selectedIssue.details.upstream_event_id === 'string'
                    ? selectedIssue.details.upstream_event_id
                    : typeof selectedIssueParams.upstream_event_id === 'string'
                      ? selectedIssueParams.upstream_event_id
                      : '—'}
                </strong>
              </span>
              <span>
                失败分类：
                <strong>
                  {typeof selectedIssueParams.failure_category === 'string'
                    ? selectedIssueParams.failure_category
                    : '—'}
                </strong>
              </span>
              <span>
                错误详情：
                <strong>
                  {typeof selectedIssueParams.error_detail === 'string'
                    ? selectedIssueParams.error_detail
                    : '—'}
                </strong>
              </span>
            </div>
                </>
            <div className={styles.reportSummary}>
              解释：{typeof selectedIssue.details.event_name === 'string' ? selectedIssue.details.event_name : selectedIssue.title}
            </div>
            <div className={styles.reportSummary}>
              修复建议：
              {typeof selectedIssue.details.recommendation === 'string'
                ? selectedIssue.details.recommendation
                : '先检查上游阶段事件和当前事件 params，定位是否真实异常。'}
            </div>
            {selectedIssueFixSteps.length > 0 ? (
              <ul className={styles.reportSuggestions}>
                {selectedIssueFixSteps.map((step, index) => (
                  <li key={`fix-${index}`}>{step}</li>
                ))}
              </ul>
            ) : null}
            {selectedIssueCategory === 'http_request_failure' ? (
              <div className={styles.funnelExplainSummary}>
                <span>
                  method：
                  <strong>{typeof selectedIssueParams.method === 'string' ? selectedIssueParams.method : '—'}</strong>
                </span>
                <span>
                  route：
                  <strong>{typeof selectedIssueParams.route === 'string' ? selectedIssueParams.route : '—'}</strong>
                </span>
                <span>
                  status：
                  <strong>
                    {typeof selectedIssueParams.status_code === 'number' || typeof selectedIssueParams.status_code === 'string'
                      ? String(selectedIssueParams.status_code)
                      : '—'}
                  </strong>
                </span>
                <span>
                  latency_ms：
                  <strong>
                    {typeof selectedIssueParams.latency_ms === 'number' || typeof selectedIssueParams.latency_ms === 'string'
                      ? String(selectedIssueParams.latency_ms)
                      : '—'}
                  </strong>
                </span>
                <span>
                  failure_category：
                  <strong>{typeof selectedIssueParams.failure_category === 'string' ? selectedIssueParams.failure_category : '—'}</strong>
                </span>
                <span>
                  error_detail：
                  <strong>{typeof selectedIssueParams.error_detail === 'string' ? selectedIssueParams.error_detail : '—'}</strong>
                </span>
              </div>
            ) : null}
            <div className={styles.failureReason}>数据：</div>
            <pre className={styles.jsonBlock}>
              {JSON.stringify(selectedIssue.details, null, 2)}
            </pre>
            <div className={styles.failureReason}>日志：</div>
            <pre className={styles.jsonBlock}>
              {JSON.stringify(selectedIssue.details.params ?? {}, null, 2)}
            </pre>
            <div className={styles.failureReason}>上游事件链路（按 correlation/request id）</div>
            {traceLoading ? <div className={styles.panelMeta}>加载中...</div> : null}
            {traceError ? <div className={styles.warningBanner}>{traceError}</div> : null}
            {!traceLoading && !traceError ? (
              <div className={styles.traceLayout}>
                <div className={styles.traceList}>
                  {traceEvents.length === 0 ? <div className={styles.panelMeta}>暂无链路事件</div> : null}
                  {traceEvents.map((event) => (
                    <button
                      key={event.eventId}
                      type="button"
                      className={`${styles.traceItem} ${selectedTraceEventId === event.eventId ? styles.traceItemActive : ''}`}
                      onClick={() => setSelectedTraceEventId(event.eventId)}
                    >
                      <strong>{event.stage}</strong>
                      <span>{event.eventName}</span>
                      <span>{event.service}</span>
                      <span>{formatTimestamp(event.eventTime)}</span>
                    </button>
                  ))}
                </div>
                <div className={styles.traceDetail}>
                  <div className={styles.panelMeta}>链路事件详情</div>
                  <pre className={styles.jsonBlock}>
                    {JSON.stringify(selectedTraceEvent ?? {}, null, 2)}
                  </pre>
                </div>
              </div>
            ) : null}
            <div className={styles.modalNav}>
              <button
                type="button"
                className={styles.inlineButton}
                disabled={selectedIssueIndex <= 0}
                onClick={() => {
                  if (selectedIssueIndex > 0) {
                    setSelectedIssueId(issuesSorted[selectedIssueIndex - 1]?.id ?? null);
                  }
                }}
              >
                上一项
              </button>
              <button
                type="button"
                className={styles.inlineButton}
                disabled={selectedIssueIndex < 0 || selectedIssueIndex >= issuesSorted.length - 1}
                onClick={() => {
                  if (selectedIssueIndex >= 0 && selectedIssueIndex < issuesSorted.length - 1) {
                    setSelectedIssueId(issuesSorted[selectedIssueIndex + 1]?.id ?? null);
                  }
                }}
              >
                下一项
              </button>
              <button
                type="button"
                className={styles.inlineButton}
                disabled={selectedIssueGroupIndex <= 0}
                onClick={() => {
                  if (selectedIssueGroupIndex > 0) {
                    setSelectedIssueId(issueGroups[selectedIssueGroupIndex - 1]?.latest.id ?? null);
                  }
                }}
              >
                上一组
              </button>
              <button
                type="button"
                className={styles.inlineButton}
                disabled={selectedIssueGroupIndex < 0 || selectedIssueGroupIndex >= issueGroups.length - 1}
                onClick={() => {
                  if (selectedIssueGroupIndex >= 0 && selectedIssueGroupIndex < issueGroups.length - 1) {
                    setSelectedIssueId(issueGroups[selectedIssueGroupIndex + 1]?.latest.id ?? null);
                  }
                }}
              >
                下一组
              </button>
              <button
                type="button"
                className={styles.inlineButton}
                disabled={selectedIssue.status !== 'open'}
                onClick={() => {
                  void handleResolveIssue(selectedIssue.id);
                }}
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <div className={styles.emptyReport}>暂无详情</div>
        )}
      </Modal>
      <Modal
        open={collectorFailureModalOpen}
        onClose={() => setCollectorFailureModalOpen(false)}
        title="Watchdog 转发失败详情"
        subtitle="最近失败记录（最多 20 条）"
        size="lg"
      >
        <div className={styles.modalBody}>
          {(collectorStats?.recentForwardFailures ?? []).length === 0 ? (
            <div className={styles.emptyReport}>暂无转发失败明细</div>
          ) : (
            <ul className={styles.failureList}>
              {(collectorStats?.recentForwardFailures ?? []).map((failure, index) => (
                <li key={`${failure.at ?? 'na'}-${index}`} className={styles.failureCard}>
                  <div className={styles.failureHeader}>
                    <strong>{formatTimestamp(failure.at)}</strong>
                    <span>批次: {failure.batchSize}</span>
                  </div>
                  <div className={styles.failureReason}>{failure.reason ?? '未知错误'}</div>
                  <div className={styles.failureSamples}>
                    {failure.sampleEvents.length === 0 ? (
                      <span>无样本事件</span>
                    ) : (
                      failure.sampleEvents.map((sample, sampleIndex) => (
                        <code key={`${sample.eventId ?? sample.eventName}-${sampleIndex}`}>
                          [{sample.service}/{sample.stage}] {sample.eventName}
                          {sample.route ? ` ${sample.route}` : ''}
                        </code>
                      ))
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>
      <Modal
        open={Boolean(stageDetailModalStage && stageDetail)}
        onClose={() => setStageDetailModalStage(null)}
        title={stageDetail ? `阶段详情: ${stageDetail.stage}` : '阶段详情'}
        subtitle={stageDetail ? `事件数 ${stageDetail.total} · 异常 ${stageDetail.errors}` : undefined}
        size="lg"
      >
        {stageDetail ? (
          <div className={styles.modalBody}>
            <div className={styles.funnelExplainInsight}>{stageDetail.formula}</div>
            <div className={styles.failureReason}>Stage Events</div>
            <ul className={styles.stageEventList}>
              {stageDetail.events.map((item) => (
                <li key={`${stageDetail.stage}-${item.eventName}`} className={styles.stageEventItem}>
                  <span className={styles.stageEventName}>{item.eventName}</span>
                  <strong className={styles.stageEventTotal}>{item.total}</strong>
                  <span className={styles.stageEventErrors}>err:{item.errors}</span>
                </li>
              ))}
              {stageDetail.events.length === 0 ? <li>暂无事件明细</li> : null}
            </ul>
            {stageDetail.explainLines.map((line, index) => (
              <div key={`line-${index}`} className={styles.funnelExplainInsight}>
                {line}
              </div>
            ))}
            {stageDetail.stage === 'strategy_pipeline' || stageDetail.stage === 'strategy' ? (
              <div className={styles.funnelRouteGrid}>
                <div>
                  <h3>strategy Top Routes</h3>
                  <ul className={styles.funnelRouteList}>
                    {stageDetail.strategyRoutes.map((item) => (
                      <li key={`strategy-${item.service}-${item.route}`}>
                        <span>{item.service}</span>
                        <code>{item.route}</code>
                        <strong>{item.total}</strong>
                      </li>
                    ))}
                    {stageDetail.strategyRoutes.length === 0 ? <li>暂无</li> : null}
                  </ul>
                </div>
                <div>
                  <h3>market_data Top Routes</h3>
                  <ul className={styles.funnelRouteList}>
                    {stageDetail.marketRoutes.map((item) => (
                      <li key={`market-${item.service}-${item.route}`}>
                        <span>{item.service}</span>
                        <code>{item.route}</code>
                        <strong>{item.total}</strong>
                      </li>
                    ))}
                    {stageDetail.marketRoutes.length === 0 ? <li>暂无</li> : null}
                  </ul>
                </div>
              </div>
            ) : null}
            {stageDetail.subscriptionFanout?.available ? (
              <div className={styles.funnelExplainSummary}>
                <span>
                  策略数：
                  <strong>{stageDetail.subscriptionFanout.strategyCount}</strong>
                </span>
                <span>
                  覆盖 symbol：
                  <strong>{stageDetail.subscriptionFanout.uniqueSymbolCount}</strong>
                </span>
                <span>
                  平均每个 symbol 被策略复用：
                  <strong>
                    {stageDetail.subscriptionFanout.avgStrategiesPerSymbol == null ||
                    Number.isNaN(stageDetail.subscriptionFanout.avgStrategiesPerSymbol)
                      ? '—'
                      : `${stageDetail.subscriptionFanout.avgStrategiesPerSymbol.toFixed(2)}x`}
                  </strong>
                </span>
              </div>
            ) : null}
          </div>
        ) : (
          <div className={styles.emptyReport}>暂无详情</div>
        )}
      </Modal>
      <LlmLogViewerModal
        open={aiLogModalOpen}
        module="audit"
        title="审计 AI 日志"
        onClose={() => setAiLogModalOpen(false)}
        fetchLogs={({ limit }) => {
          if (!token) {
            throw new Error('当前会话未认证，请重新登录');
          }
          return fetchAuditAiLogs(token, { limit });
        }}
      />
    </div>
  );
}

export default AuditPage;

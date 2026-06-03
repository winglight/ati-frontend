import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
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
  fetchAuditSignalMonitorStatus,
  runAuditMonitorAiAnalyze,
  startAuditSignalMonitor,
  stopAuditSignalMonitor,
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
  type AuditSignalMonitorStatus,
  runAuditToolboxTool
} from '@services/auditService';
import { isAuthenticationFailureCloseEvent, subscribeWebSocket, type WebSocketSubscription } from '@services/websocketHub';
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

const ISSUE_SEVERITY_SORT_ORDER: Record<string, number> = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4
};

const ISSUE_STATUS_SORT_ORDER: Record<string, number> = {
  open: 0,
  investigating: 1,
  acknowledged: 2,
  resolved: 3,
  ignored: 4
};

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

const compareIssueValues = (left: AuditIssue, right: AuditIssue, key: IssueSortKey, direction: SortDirection): number => {
  const factor = direction === 'asc' ? 1 : -1;
  const compareText = (a: string, b: string): number => a.localeCompare(b, 'zh-CN');
  const compareNumber = (a: number, b: number): number => (a - b) * factor;

  switch (key) {
    case 'title':
      return compareText(left.title, right.title) * factor;
    case 'stage':
      return compareText(left.stage, right.stage) * factor;
    case 'severity': {
      const leftSeverity = left.severity.toLowerCase();
      const rightSeverity = right.severity.toLowerCase();
      const leftRank = ISSUE_SEVERITY_SORT_ORDER[leftSeverity] ?? Number.MAX_SAFE_INTEGER;
      const rightRank = ISSUE_SEVERITY_SORT_ORDER[rightSeverity] ?? Number.MAX_SAFE_INTEGER;
      return compareNumber(leftRank, rightRank) || compareText(leftSeverity, rightSeverity) * factor;
    }
    case 'status': {
      const leftRank = ISSUE_STATUS_SORT_ORDER[left.status] ?? Number.MAX_SAFE_INTEGER;
      const rightRank = ISSUE_STATUS_SORT_ORDER[right.status] ?? Number.MAX_SAFE_INTEGER;
      return compareNumber(leftRank, rightRank) || compareText(left.status, right.status) * factor;
    }
    case 'detectedAt':
    default: {
      const leftTs = new Date(left.detectedAt).getTime();
      const rightTs = new Date(right.detectedAt).getTime();
      return compareNumber(leftTs, rightTs);
    }
  }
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

interface ToolboxIssueView {
  key: string;
  severity: string;
  stage: string;
  title: string;
  detail: string;
  deploymentName?: string;
  deploymentId?: string;
  nodeId?: string;
}

const SIGNAL_MONITOR_TOPIC = 'audit.signal_monitor';
const LEGACY_SIGNAL_MONITOR_TOOL_ID = '__legacy_signal_monitor';

const asObj = (value: unknown): Record<string, unknown> | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
};

const asString = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

const toToolboxIssueViews = (result: Record<string, unknown> | null | undefined): ToolboxIssueView[] => {
  const payload = asRecord(result);
  const rawIssues = Array.isArray(payload.issues) ? payload.issues : [];
  const issues = rawIssues
    .map((item, index): ToolboxIssueView | null => {
      const record = asRecord(item);
      const title = asString(record.title) ?? '';
      const detail = asString(record.detail) ?? '';
      if (!title && !detail) {
        return null;
      }
      return {
        key: `issue-${index}`,
        severity: asString(record.severity) ?? 'warning',
        stage: asString(record.stage) ?? 'diagnostics',
        title: title || '诊断项',
        detail: detail || '未提供详细说明',
        deploymentName: asString(record.deployment_name) ?? undefined,
        deploymentId: record.deployment_id == null ? undefined : String(record.deployment_id),
        nodeId: asString(record.node_id) ?? undefined
      };
    })
    .filter((item): item is ToolboxIssueView => item !== null);
  if (issues.length > 0) {
    return issues;
  }
  const findings = Array.isArray(payload.findings) ? payload.findings : [];
  return findings
    .map((item, index): ToolboxIssueView | null => {
      const text = typeof item === 'string' ? item.trim() : '';
      if (!text) {
        return null;
      }
      return {
        key: `finding-${index}`,
        severity: 'warning',
        stage: 'diagnostics',
        title: text.split(':', 1)[0] || '诊断项',
        detail: text
      };
    })
    .filter((item): item is ToolboxIssueView => item !== null);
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
  const signalMonitorSocketRef = useRef<WebSocketSubscription | null>(null);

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

  const issueGroups = useMemo<IssueGroup[]>(() => {
    const grouped = new Map<string, AuditIssue[]>();
    issues.forEach((item) => {
      const signatureRaw = typeof item.details.signature === 'string' ? item.details.signature : '';
      const signature = signatureRaw || `${item.stage}|${item.severity}|${item.title}`;
      const current = grouped.get(signature) ?? [];
      current.push(item);
      grouped.set(signature, current);
    });
    const groups = Array.from(grouped.entries()).map(([signature, items]) => {
      const sortedItems = [...items].sort((left, right) => {
        return (
          compareIssueValues(left, right, issueSort.key, issueSort.direction) ||
          compareIssueValues(left, right, 'detectedAt', 'desc') ||
          left.id.localeCompare(right.id, 'zh-CN')
        );
      });
      return {
        signature,
        latest: sortedItems[0],
        items: sortedItems
      };
    });
    groups.sort((left, right) => {
      return (
        compareIssueValues(left.latest, right.latest, issueSort.key, issueSort.direction) ||
        compareIssueValues(left.latest, right.latest, 'detectedAt', 'desc') ||
        left.signature.localeCompare(right.signature, 'zh-CN')
      );
    });
    return groups;
  }, [issueSort.direction, issueSort.key, issues]);

  const issuesSorted = useMemo(() => issueGroups.flatMap((group) => group.items), [issueGroups]);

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

  const renderIssueSortLabel = useCallback(
    (key: IssueSortKey, label: string) => {
      if (issueSort.key !== key) {
        return label;
      }
      return `${label} ${issueSort.direction === 'asc' ? '↑' : '↓'}`;
    },
    [issueSort.direction, issueSort.key]
  );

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

  const applySignalMonitorStatus = useCallback((status: AuditSignalMonitorStatus) => {
    const mapped = status.strategies.reduce<Record<string, StrategySignalMonitorState>>((acc, item) => {
      const details = (Array.isArray(item.details) ? item.details : []).map((detail): MonitorDetailItem => {
        const detailRecord = asObj(detail) ?? {};
        const stageRaw = String(detailRecord.stage ?? 'signal');
        const stage: MonitorDetailItem['stage'] =
          stageRaw === 'subscription' || stageRaw === 'risk' || stageRaw === 'order' ? stageRaw : 'signal';
        return {
          time: String(detailRecord.time ?? ''),
          stage,
          message: String(detailRecord.message ?? ''),
          metadata: asObj(detailRecord.metadata) ?? undefined
        };
      });
      const strategyId = String(item.strategy_id ?? '');
      if (!strategyId) {
        return acc;
      }
      acc[strategyId] = {
        strategyId,
        strategyName: String(item.strategy_name ?? strategyId),
        strategyType: String(item.strategy_type ?? ''),
        active: Boolean(item.active),
        enabled: Boolean(item.enabled),
        pollCount: Number(item.push_count ?? 0),
        subscriptionHealthyCount: Number(item.subscription_healthy_count ?? 0),
        signalCount: Number(item.signal_count ?? 0),
        riskCount: Number(item.risk_count ?? 0),
        orderCount: Number(item.order_count ?? 0),
        lastSubscriptionAt: asString(item.last_subscription_at),
        lastSignalAt: asString(item.last_signal_at),
        lastRiskAt: asString(item.last_risk_at),
        lastOrderAt: asString(item.last_order_at),
        latestStatus: String(item.latest_status ?? 'idle'),
        details: details.slice(-200)
      };
      return acc;
    }, {});
    setSignalMonitorStrategies(mapped);
    setSignalMonitorRunning(status.running);
    setSignalMonitorStartedAt(status.monitor_started_at);
    setSignalMonitorLastPolledAt(status.monitor_last_pushed_at);
    setSignalMonitorPollCount(status.monitor_push_count);
    setSignalMonitorBusy(false);
    setSignalMonitorError(null);
  }, []);

  const handleSignalMonitorMessage = useCallback(
    (raw: string) => {
      try {
        const envelope = JSON.parse(raw) as { type?: string; event?: string; payload?: unknown };
        if (envelope.type !== 'event' || envelope.event !== SIGNAL_MONITOR_TOPIC) {
          return;
        }
        const payload = asObj(envelope.payload);
        if (!payload) {
          return;
        }
        const status: AuditSignalMonitorStatus = {
          running: Boolean(payload.running),
          monitor_started_at: asString(payload.monitor_started_at),
          monitor_last_pushed_at: asString(payload.monitor_last_pushed_at),
          monitor_push_count: Number(payload.monitor_push_count ?? 0),
          strategy_filter: asString(payload.strategy_filter) ?? 'active',
          summary: asObj(payload.summary) ?? {},
          strategies: Array.isArray(payload.strategies)
            ? payload.strategies.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
            : []
        };
        applySignalMonitorStatus(status);
      } catch {
        setSignalMonitorError('策略信号自检推送解析失败');
      }
    },
    [applySignalMonitorStatus]
  );

  const handleStartSignalMonitor = useCallback(async () => {
    if (!token) {
      setSignalMonitorError('当前会话未认证，请重新登录');
      return;
    }
    setSignalMonitorBusy(true);
    setSignalMonitorError(null);
    setSignalMonitorAiResult(null);
    setSignalMonitorAiError(null);
    const status = await startAuditSignalMonitor(token, signalMonitorStrategyFilter);
    applySignalMonitorStatus(status);
    signalMonitorSocketRef.current?.dispose();
    signalMonitorSocketRef.current = subscribeWebSocket({
      name: 'ws',
      tokenProvider: () => token,
      onOpen: () => {
        const socket = signalMonitorSocketRef.current;
        socket?.send({
          action: 'subscribe',
          topics: [SIGNAL_MONITOR_TOPIC]
        });
      },
      onMessage: handleSignalMonitorMessage,
      onError: () => {
        setSignalMonitorBusy(false);
      },
      onClose: (event) => {
        setSignalMonitorBusy(false);
        setSignalMonitorRunning(false);
        if (isAuthenticationFailureCloseEvent(event)) {
          setSignalMonitorError('登录状态失效，请重新登录');
          return;
        }
        setSignalMonitorError('策略信号自检推送连接已断开');
      }
    });
  }, [applySignalMonitorStatus, handleSignalMonitorMessage, signalMonitorStrategyFilter, token]);

  const handleStopSignalMonitor = useCallback(async () => {
    if (!token) {
      return;
    }
    const status = await stopAuditSignalMonitor(token);
    applySignalMonitorStatus(status);
    const socket = signalMonitorSocketRef.current;
    socket?.send({
      action: 'unsubscribe',
      topics: [SIGNAL_MONITOR_TOPIC]
    });
    socket?.dispose();
    signalMonitorSocketRef.current = null;
    setSignalMonitorBusy(false);
  }, [applySignalMonitorStatus, token]);

  useEffect(() => {
    if (!signalMonitorRunning || !token) {
      return;
    }
    const socket = signalMonitorSocketRef.current;
    if (!socket || !socket.isOpen()) {
      return;
    }
    socket.send({
      action: 'subscribe',
      topics: [SIGNAL_MONITOR_TOPIC]
    });
  }, [signalMonitorRunning, token]);

  useEffect(() => {
    if (!token) {
      return;
    }
    const initialize = async () => {
      try {
        const status = await fetchAuditSignalMonitorStatus(token);
        applySignalMonitorStatus(status);
        if (!status.running) {
          return;
        }
        signalMonitorSocketRef.current?.dispose();
        signalMonitorSocketRef.current = subscribeWebSocket({
          name: 'ws',
          tokenProvider: () => token,
          onOpen: () => {
            const socket = signalMonitorSocketRef.current;
            socket?.send({
              action: 'subscribe',
              topics: [SIGNAL_MONITOR_TOPIC]
            });
          },
          onMessage: handleSignalMonitorMessage,
          onError: () => {
            setSignalMonitorBusy(false);
          },
          onClose: (event) => {
            setSignalMonitorBusy(false);
            if (isAuthenticationFailureCloseEvent(event)) {
              setSignalMonitorError('登录状态失效，请重新登录');
              return;
            }
            setSignalMonitorError('策略信号自检推送连接已断开');
          }
        });
      } catch (error) {
        setSignalMonitorError(error instanceof Error ? error.message : '获取策略监控状态失败');
      }
    };
    void initialize();
  }, [applySignalMonitorStatus, handleSignalMonitorMessage, token]);

  useEffect(() => {
    return () => {
      signalMonitorSocketRef.current?.dispose();
      signalMonitorSocketRef.current = null;
    };
  }, []);

  const signalMonitorStrategyRows = useMemo(() => {
    const items = Object.values(signalMonitorStrategies).filter((item) =>
      signalMonitorStrategyFilter === 'active' ? item.active : item.enabled
    );
    return items.sort((a, b) => a.strategyName.localeCompare(b.strategyName));
  }, [signalMonitorStrategies, signalMonitorStrategyFilter]);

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

  const signalMonitorLogLines = useMemo(() => {
    const lines: string[] = [];
    for (const item of signalMonitorStrategyRows) {
      for (const detail of item.details) {
        const time = detail.time || 'unknown_time';
        const stage = detail.stage || 'unknown_stage';
        const message = detail.message || '';
        lines.push(`${time} [${item.strategyName}] [${stage}] ${message}`.trim());
      }
    }
    return lines.slice(-200);
  }, [signalMonitorStrategyRows]);

  const toolboxOutputLines = useMemo(() => {
    if (!toolboxRunResult) {
      return [];
    }
    return (toolboxRunResult.outputLines ?? []).slice(-200);
  }, [toolboxRunResult]);

  const toolboxIssueViews = useMemo(
    () => toToolboxIssueViews(toolboxRunResult?.result),
    [toolboxRunResult]
  );

  const toolboxMenuItems = useMemo(
    () => [
      ...toolboxTools.map((tool) => ({
        id: tool.id,
        title: tool.title,
        description: tool.description,
        category: tool.category,
        kind: 'tool' as const
      })),
      {
        id: LEGACY_SIGNAL_MONITOR_TOOL_ID,
        title: '旧策略实时信号监控',
        description: '订阅老策略运行事件，持续统计订阅、信号、风控和订单。',
        category: 'monitor',
        kind: 'monitor' as const
      }
    ],
    [toolboxTools]
  );

  const buildSignalMonitorPayload = useCallback(() => {
    return {
      monitor_started_at: signalMonitorStartedAt,
      monitor_last_polled_at: signalMonitorLastPolledAt,
      monitor_push_count: signalMonitorPollCount,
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
                      {renderIssueSortLabel('title', '问题')}
                    </button>
                  </th>
                  <th>
                    <button type="button" className={styles.sortButton} onClick={() => toggleIssueSort('stage')}>
                      {renderIssueSortLabel('stage', '阶段')}
                    </button>
                  </th>
                  <th>
                    <button type="button" className={styles.sortButton} onClick={() => toggleIssueSort('severity')}>
                      {renderIssueSortLabel('severity', '严重级别')}
                    </button>
                  </th>
                  <th>
                    <button type="button" className={styles.sortButton} onClick={() => toggleIssueSort('status')}>
                      {renderIssueSortLabel('status', '状态')}
                    </button>
                  </th>
                  <th>
                    <button type="button" className={styles.sortButton} onClick={() => toggleIssueSort('detectedAt')}>
                      {renderIssueSortLabel('detectedAt', '发现时间')}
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
          {toolboxMenuItems.length > 0 ? (
            <div className={styles.toolboxLayout}>
              <nav className={styles.toolboxMenu} aria-label="排障工具列表">
                {toolboxMenuItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`${styles.toolboxMenuItem} ${selectedToolId === item.id ? styles.toolboxMenuItemActive : ''}`}
                    onClick={() => {
                      setSelectedToolId(item.id);
                      if (item.kind === 'tool') {
                        setToolboxRunResult(null);
                      }
                    }}
                  >
                    <span>{item.title}</span>
                    <small>{item.category}</small>
                  </button>
                ))}
              </nav>

              <div className={styles.toolboxMain}>
                <section className={styles.toolboxConfig}>
                  {selectedToolId === LEGACY_SIGNAL_MONITOR_TOOL_ID ? (
                    <>
                      <div className={styles.toolboxSectionHeader}>
                        <h3>旧策略实时信号监控</h3>
                        <span>订阅 WebSocket 推送，适用于老策略运行态。</span>
                      </div>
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
                      <div className={styles.toolboxStats}>
                        <span>状态：{signalMonitorRunning ? '监控中' : '已停止'}</span>
                        <span>推送：{signalMonitorPollCount}</span>
                        <span>开始：{formatTimestamp(signalMonitorStartedAt)}</span>
                        <span>最近：{formatTimestamp(signalMonitorLastPolledAt)}</span>
                      </div>
                    </>
                  ) : selectedTool ? (
                    <>
                      <div className={styles.toolboxSectionHeader}>
                        <h3>{selectedTool.title}</h3>
                        <span>{selectedTool.description}</span>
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
                  ) : (
                    <div className={styles.emptyReport}>请选择左侧工具。</div>
                  )}
                  {signalMonitorError && selectedToolId === LEGACY_SIGNAL_MONITOR_TOOL_ID ? (
                    <div className={styles.warningBanner}>{signalMonitorError}</div>
                  ) : null}
                  {signalMonitorAiError && selectedToolId === LEGACY_SIGNAL_MONITOR_TOOL_ID ? (
                    <div className={styles.warningBanner}>{signalMonitorAiError}</div>
                  ) : null}
                </section>

                <section className={styles.toolboxOutput}>
                  {selectedToolId === LEGACY_SIGNAL_MONITOR_TOOL_ID ? (
                    <>
                      <div className={styles.toolboxSectionHeader}>
                        <h3>结论</h3>
                        <span>
                          策略 {signalMonitorSummary.strategyCount} 个 · 订阅 {signalMonitorSummary.subscriptionHealthyTotal} · 信号 {signalMonitorSummary.signalTotal} · 风控 {signalMonitorSummary.riskTotal} · 订单 {signalMonitorSummary.orderTotal}
                        </span>
                      </div>
                      {signalMonitorStrategyRows.length > 0 ? (
                        <div className={styles.tableWrapper}>
                          <table className={styles.table}>
                            <thead>
                              <tr>
                                <th>策略</th>
                                <th>信号</th>
                                <th>风控</th>
                                <th>订单</th>
                                <th>最近订单</th>
                              </tr>
                            </thead>
                            <tbody>
                              {signalMonitorStrategyRows.map((item) => (
                                <tr key={item.strategyId}>
                                  <td>{item.strategyName}</td>
                                  <td>{item.signalCount}</td>
                                  <td>{item.riskCount}</td>
                                  <td>{item.orderCount}</td>
                                  <td>{formatTimestamp(item.lastOrderAt)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <div className={styles.emptyReport}>尚未产生监控样本。</div>
                      )}
                      {signalMonitorAiResult ? (
                        <div className={styles.toolboxConclusionList}>
                          <article className={styles.toolboxConclusionItem}>
                            <strong>AI 结论</strong>
                            <p>{signalMonitorAiResult.summary || '—'}</p>
                          </article>
                        </div>
                      ) : null}
                      <div className={styles.failureReason}>输出日志</div>
                      <pre className={`${styles.jsonBlock} ${styles.logBlock}`}>
                        {signalMonitorLogLines.join('\n') || '(暂无日志)'}
                      </pre>
                    </>
                  ) : toolboxRunResult ? (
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
                      <div className={styles.toolboxSectionHeader}>
                        <h3>结论</h3>
                        <span>{toolboxIssueViews.length > 0 ? `${toolboxIssueViews.length} 个问题` : '未发现问题'}</span>
                      </div>
                      {toolboxIssueViews.length > 0 ? (
                        <div className={styles.toolboxConclusionList}>
                          {toolboxIssueViews.map((issue) => (
                            <article key={issue.key} className={styles.toolboxConclusionItem}>
                              <div className={styles.toolboxConclusionTop}>
                                <strong>{issue.title}</strong>
                                <span>{issue.severity}</span>
                              </div>
                              <p>{issue.detail}</p>
                              <div className={styles.toolboxConclusionMeta}>
                                <span>{issue.stage}</span>
                                {issue.deploymentName ? <span>{issue.deploymentName}</span> : null}
                                {issue.deploymentId ? <span>#{issue.deploymentId}</span> : null}
                                {issue.nodeId ? <span>node {issue.nodeId}</span> : null}
                              </div>
                            </article>
                          ))}
                        </div>
                      ) : (
                        <div className={styles.emptyReport}>本次工具没有返回问题列表。</div>
                      )}
                      <div className={styles.failureReason}>输出日志</div>
                      <pre className={`${styles.jsonBlock} ${styles.logBlock}`}>
                        {toolboxOutputLines.join('\n') || '(无输出)'}
                      </pre>
                      <details className={styles.toolboxRawResult}>
                        <summary>原始结果 JSON</summary>
                        <pre className={styles.jsonBlock}>{JSON.stringify(toolboxRunResult.result ?? {}, null, 2)}</pre>
                      </details>
                    </>
                  ) : (
                    <div className={styles.emptyReport}>运行右上方工具后，这里会显示结论和输出日志。</div>
                  )}
                </section>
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
                  {failure.targetUrl || failure.timeoutSeconds != null || failure.statusCode != null || failure.errorType ? (
                    <div className={styles.panelMeta}>
                      {failure.method ?? 'POST'} {failure.targetUrl ?? '—'}
                      {failure.timeoutSeconds != null ? ` · 超时: ${failure.timeoutSeconds}s` : ''}
                      {failure.statusCode != null ? ` · HTTP ${failure.statusCode}` : ''}
                      {failure.errorType ? ` · ${failure.errorType}` : ''}
                    </div>
                  ) : null}
                  {failure.errorMessage && failure.errorMessage !== failure.reason ? (
                    <div className={styles.panelMeta}>原始错误: {failure.errorMessage}</div>
                  ) : null}
                  {failure.operation ? <div className={styles.panelMeta}>操作: {failure.operation}</div> : null}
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

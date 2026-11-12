import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import Modal from '@components/modals/Modal';
import layoutStyles from './PageLayout.module.css';
import styles from './AuditPage.module.css';
import {
  fetchAuditToolboxTools,
  fetchAuditEvents,
  fetchAuditCollectorStats,
  fetchAuditFunnel,
  fetchAuditFunnelExplain,
  fetchAuditIssues,


  resolveAllAuditIssues,
  resolveAuditIssue,
  type AuditCollectorStats,
  type AuditEventItem,
  type AuditFunnelExplainResult,
  type AuditFunnelResult,
  type AuditIssue,
  type AuditToolDefinition,
  type AuditToolRunResult,

  runAuditToolboxTool
} from '@services/auditService';
import {    } from '@services/websocketHub';
import { useAppSelector } from '@store/hooks';
import i18n, { useTranslation } from '@i18n';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

const auditToolLabel = (tool: AuditToolDefinition, field: 'title' | 'description'): string => {
  const english: Record<string, {title: string; description: string}> = {
    services_healthz_check: {title: 'Service health check', description: 'Check managed service health and core functional endpoints.'},
    spec_strategy_signal_check: {title: 'SPEC strategy signal check', description: 'Inspect subscriptions, processing, signals, risk and orders to identify why a deployment has not traded.'},
    orders_sync_reconcile: {title: 'Order sync and consistency repair', description: 'Request the native order backfill and verify order, fill and position consistency.'}
  };
  return l(english[tool.id]?.[field] ?? tool[field], tool[field]);
};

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
        title: title || l('Diagnostic item', '诊断项'),
        detail: detail || l('No details provided', '未提供详细说明'),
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
        title: text.split(':', 1)[0] || l('Diagnostic item', '诊断项'),
        detail: text
      };
    })
    .filter((item): item is ToolboxIssueView => item !== null);
};

function AuditPage() {
  useTranslation();
  const token = useAppSelector((state) => state.auth.token);
  const [funnel, setFunnel] = useState<AuditFunnelResult | null>(null);
  const [funnelExplain, setFunnelExplain] = useState<AuditFunnelExplainResult | null>(null);
  const [issues, setIssues] = useState<AuditIssue[]>([]);
  const [collectorStats, setCollectorStats] = useState<AuditCollectorStats | null>(null);
  const [dateRange, setDateRange] = useState<DateRange>(() => buildTodayRange());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issueActionError, setIssueActionError] = useState<string | null>(null);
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


  const requestGeneration = useRef(0);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const rangeQuery = useMemo(() => buildRangeQuery(dateRange), [dateRange]);

  const dataScope = JSON.stringify([token, rangeQuery]);
  const dataReady = loadedScope === dataScope && !refreshing && !error;

  const loadData = useCallback(async () => {
    const generation = ++requestGeneration.current;
    setLoadedScope(null);
    setSelectedIssueId(null);
    setStageDetailModalStage(null);
    setCollectorFailureModalOpen(false);
    if (!token) {
      setError(l('The current session is not authenticated. Sign in again.', '当前会话未认证，请重新登录'));
      setLoading(false);
      setRefreshing(false);
      return;
    }
    setRefreshing(true);
    setError(null);
    try {
      const [funnelResult, explainResult, issueItems, collectorResult] = await Promise.all([
        fetchAuditFunnel(token, rangeQuery),
        fetchAuditFunnelExplain(token, rangeQuery),
        fetchAuditIssues(token, rangeQuery),
        fetchAuditCollectorStats(token)
      ]);
      if (generation !== requestGeneration.current) return;
      setLoadedScope(dataScope);
      setFunnel(funnelResult);
      setFunnelExplain(explainResult);
      setIssues(issueItems.filter((item) => inDateRange(item.detectedAt, dateRange)));
      setCollectorStats(collectorResult);
    } catch (loadError) {
      if (generation !== requestGeneration.current) return;
      const message = loadError instanceof Error ? loadError.message : l('Failed to load audit data', '加载审计数据失败');
      setError(message);
    } finally {
      if (generation === requestGeneration.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [dataScope, dateRange, rangeQuery, token]);

  useEffect(() => {
    void loadData();
    return () => { requestGeneration.current += 1; };
  }, [loadData]);

  useEffect(() => {
    let cancelled = false;
    const loadTools = async (): Promise<void> => {
      if (!token) {
        if (!cancelled) {
          setToolboxLoading(false);
          setToolboxTools([]);
          setToolboxError(l('The current session is not authenticated. Sign in again.', '当前会话未认证，请重新登录'));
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
          setToolboxError(toolError instanceof Error ? toolError.message : l('Failed to load toolbox', '加载工具箱失败'));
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
      ? l(`Conversion = ${current.total} / ${previous.total} = ${rateText}`, `转化率 = ${current.total} / ${previous.total} = ${rateText}`)
      : l('The first stage (infra) has no upstream stage, so conversion is not calculated.', '首阶段（infra）无上游阶段，不计算转化率。');
    const explainLines: string[] = [];
    if (previous && current.conversionRate != null && current.conversionRate > 1) {
      explainLines.push(
        l('A conversion above 100% is valid here: this is a stage event-volume ratio, not user-funnel retention. One upstream event can trigger multiple downstream events.', '转化率 > 100% 是正常的：这里是“阶段事件量比值”，不是“用户漏斗留存率”。一个上游事件可触发多个下游事件。')
      );
    }
    if (stageDetailModalStage === 'strategy_pipeline') {
      explainLines.push(
        l('The strategy_pipeline stage counts strategy runtime and signal events, such as runtime online, data received, and signal produced.', 'strategy_pipeline 阶段统计策略运行与信号相关事件（例如 runtime 在线、收到数据、形成 signal）。')
      );
      if (funnelExplain?.subscriptionFanout?.available && (funnelExplain.subscriptionFanout.avgStrategiesPerSymbol ?? 0) > 1) {
        explainLines.push(
          l(`Each symbol is currently shared by an average of ${funnelExplain.subscriptionFanout.avgStrategiesPerSymbol?.toFixed(2)} strategies, increasing strategy event volume.`, `当前平均每个 symbol 被 ${funnelExplain.subscriptionFanout.avgStrategiesPerSymbol?.toFixed(2)} 个策略复用，会放大 strategy 事件量。`)
        );
      }
    }
    if (stageDetailModalStage === 'performance') {
      explainLines.push(
        l('The performance stage counts account, position, and result-query events. It is not one-to-one with the order stage and may exceed its upstream count.', 'performance 阶段统计账户/持仓等性能与结果查询事件，不与 order 阶段一一对应，因此可能高于上游。')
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
        setTraceError(l('The current session is not authenticated. Sign in again.', '当前会话未认证，请重新登录'));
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
        setTraceError(l('This event has no correlation, request, or upstream event ID, so its upstream chain cannot be linked.', '该事件没有 correlation/request/upstream event id，无法串联上游链路'));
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
        setTraceError(error instanceof Error ? error.message : l('Failed to load event trace', '加载事件链路失败'));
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

  const handleResolveIssue = useCallback(async (issueId: string) => {
    if (!token) {
      setIssueActionError(l('The current session is not authenticated. Sign in again.', '当前会话未认证，请重新登录'));
      return;
    }
    setIssueActionError(null);
    try {
      const resolved = await resolveAuditIssue(token, issueId);
      setIssues((previous) => previous.map((item) => (item.id === issueId ? resolved : item)));
    } catch (resolveError) {
      setIssueActionError(resolveError instanceof Error ? resolveError.message : l('Failed to process issue', '处理问题失败'));
    }
  }, [token]);

  const handleResolveIssueGroup = useCallback(async (group: IssueGroup) => {
    if (!token) {
      setIssueActionError(l('The current session is not authenticated. Sign in again.', '当前会话未认证，请重新登录'));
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
      setIssueActionError(resolveError instanceof Error ? resolveError.message : l('Failed to process issues in bulk', '批量处理问题失败'));
    }
  }, [token]);

  const handleResolveAllIssues = useCallback(async () => {
    if (!token) {
      setIssueActionError(l('The current session is not authenticated. Sign in again.', '当前会话未认证，请重新登录'));
      return;
    }
    setIssueActionError(null);
    setResolvingAllIssues(true);
    try {
      const resolvedItems = await resolveAllAuditIssues(token);
      const resolvedMap = new Map(resolvedItems.map((item) => [item.id, item]));
      setIssues((previous) => previous.map((item) => resolvedMap.get(item.id) ?? item));
    } catch (resolveError) {
      setIssueActionError(resolveError instanceof Error ? resolveError.message : l('Failed to clear issues in bulk', '批量清除问题失败'));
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
        setToolboxError(l('The current session is not authenticated. Sign in again.', '当前会话未认证，请重新登录'));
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
        setToolboxError(toolError instanceof Error ? toolError.message : l('Tool execution failed', '执行工具失败'));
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

  const toolboxMenuItems = [
      ...toolboxTools.map((tool) => ({
        id: tool.id,
        title: auditToolLabel(tool, 'title'),
        description: auditToolLabel(tool, 'description'),
        category: tool.category,
        kind: 'tool' as const
      })),

    ];

  if (loading) {
    return <LoadingIndicator message={l('Loading audit dashboard...', '加载审计面板中...')} />;
  }

  return (
    <div className={layoutStyles.page}>
      <PageHeader
        title={l('Audit Analysis', 'Audit 分析')}
        description={l('Track event conversion by funnel stage and identify anomalies.', '按漏斗阶段追踪事件转化并识别异常。')}
        actions={[
          {
            label: refreshing ? l('Refreshing...', '刷新中...') : l('Refresh Data', '刷新数据'),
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
          <span className={styles.filterLabel}>{l('Date Range', '时间范围')}</span>
          <div className={styles.dateInputs}>
            <input
              id="audit-date-start"
              type="date"
              className={styles.dateInput}
              value={dateRange.start}
              onChange={handleDateRangeChange('start')}
              aria-label={l('Audit start date', '审计开始日期')}
            />
            <span className={styles.dateSeparator}>{l('to', '至')}</span>
            <input
              id="audit-date-end"
              type="date"
              className={styles.dateInput}
              value={dateRange.end}
              onChange={handleDateRangeChange('end')}
              aria-label={l('Audit end date', '审计结束日期')}
            />
          </div>
          <span className={styles.filterHint}>
            {l('Current range:', '当前范围：')} {dateRange.start || '—'} ~ {dateRange.end || '—'}
          </span>
        </section>

        {!dataReady ? (
          <div role="status" className={styles.warningBanner}>
            {refreshing
              ? l('Loading audit data. Counts and anomaly status are not yet known.', '正在加载审计数据，数量与异常状态尚未确定。')
              : l('Audit data unavailable. Counts and anomaly status are unknown; retry to verify.', '审计数据不可用，数量与异常状态未知；请重试核查。')}
          </div>
        ) : (<>
        <section className={styles.summaryGrid}>
          <article className={styles.summaryCard}>
            <span className={styles.summaryLabel}>{l('Total Events', '总事件数')}</span>
            <span className={styles.summaryValue}>{funnel?.totalEvents ?? 0}</span>
          </article>
          <article className={styles.summaryCard}>
            <span className={styles.summaryLabel}>{l('Open Issues', '未处理问题')}</span>
            <span className={styles.summaryValue}>{openIssueCount}</span>
          </article>
          <article className={styles.summaryCard}>
            <span className={styles.summaryLabel}>{l('High-priority Issues', '高优先级问题')}</span>
            <span className={styles.summaryValue}>{criticalIssueCount}</span>
          </article>
          <article className={styles.summaryCard}>
            <span className={styles.summaryLabel}>{l('Collector Requests', '采集接口调用数')}</span>
            <span className={styles.summaryValue}>{collectorStats?.requestCount ?? 0}</span>
          </article>
        </section>

        <details className={styles.additionalDetails}><summary>{l('Collector diagnostics', 'Collector 诊断')} · {collectorStats?.available ? l('Online', '在线') : l('Unavailable', '不可用')}</summary>        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <h2>Watchdog Collector</h2>
            <span className={styles.panelMeta}>{collectorStats?.available ? l('Online', '在线') : l('Unavailable', '不可用')}</span>
          </div>
          <div className={styles.collectorStats}>
            <span>{l('Accepted events:', '接收事件:')} {collectorStats?.accepted ?? 0}</span>
            <span>{l('Dropped events:', '丢弃事件:')} {collectorStats?.dropped ?? 0}</span>
            <span>{l('Forwarded:', '转发成功:')} {collectorStats?.forwarded ?? 0}</span>
            <span>
              {l('Forward failures:', '转发失败:')} {collectorStats?.forwardFailures ?? 0}
              {(collectorStats?.recentForwardFailures?.length ?? 0) > 0 ? (
                <button
                  type="button"
                  className={styles.inlineLinkButton}
                  onClick={() => {
                    setCollectorFailureModalOpen(true);
                  }}
                >
                  {l('View Details', '查看详情')}
                </button>
              ) : null}
            </span>
            <span>{l('Queue size:', '队列长度:')} {collectorStats?.queueSize ?? 0}</span>
            <span>{l('Last forwarded:', '最近转发:')} {formatTimestamp(collectorStats?.lastForwardAt)}</span>
          </div>
          {collectorStats?.detail ? <div className={styles.warningBanner}>{collectorStats.detail}</div> : null}
        </section></details>

        <section className={styles.panel}><div className={styles.panelHeader}><h2>{l('Event funnel', '事件漏斗')}</h2></div><div className={styles.funnelStrip}>{(funnel?.stages ?? []).map(stage => <button type="button" key={stage.stage} onClick={() => setStageDetailModalStage(stage.stage)}><strong>{stage.total}</strong><span>{STAGE_LABELS[stage.stage] ?? stage.stage}</span><small>{l('View event chain', '查看事件链路')} ›</small></button>)}</div></section>
        <details className={styles.additionalDetails}><summary>{l('Full funnel event table', '完整漏斗事件表')}</summary>        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <h2>{l('Funnel Stages', '漏斗阶段')}</h2>
            <span className={styles.panelMeta}>
              {formatTimestamp(funnel?.from)} ~ {formatTimestamp(funnel?.to)}
            </span>
          </div>
          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{l('Stage', '阶段')}</th>
                  <th>{l('Events', '事件数')}</th>
                  <th>{l('Errors', '异常数')}</th>
                  <th>{l('Conversion', '转化率')}</th>
                  <th>{l('Details', '详情')}</th>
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
                          {expandedStageEvents[stage.stage] ? l('Collapse', '收起') : l(`Expand ${stage.events.length} events`, `展开 ${stage.events.length} 个 event`)}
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
                          {l('View', '查看')}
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
                      {l('No funnel data.', '暂无漏斗数据')}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section></details>

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <h2>{l('Anomalies (grouped by signature)', '异常问题（按签名聚合）')}</h2>
            <div className={styles.panelHeaderActions}>
              <span className={styles.panelMeta}>{l(`${issues.length} total, ${issueGroups.length} groups`, `共 ${issues.length} 条，分组 ${issueGroups.length}`)}</span>
              <button
                type="button"
                className={styles.inlineButton}
                onClick={() => {
                  void handleResolveAllIssues();
                }}
                disabled={resolvingAllIssues || issues.every((item) => item.status !== 'open')}
              >
                {resolvingAllIssues ? l('Clearing...', '清除中...') : l('Clear All', '一键清除')}
              </button>
            </div>
          </div>
          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>
                    <button type="button" className={styles.sortButton} onClick={() => toggleIssueSort('title')}>
                      {renderIssueSortLabel('title', l('Issue', '问题'))}
                    </button>
                  </th>
                  <th>
                    <button type="button" className={styles.sortButton} onClick={() => toggleIssueSort('stage')}>
                      {renderIssueSortLabel('stage', l('Stage', '阶段'))}
                    </button>
                  </th>
                  <th>
                    <button type="button" className={styles.sortButton} onClick={() => toggleIssueSort('severity')}>
                      {renderIssueSortLabel('severity', l('Severity', '严重级别'))}
                    </button>
                  </th>
                  <th>
                    <button type="button" className={styles.sortButton} onClick={() => toggleIssueSort('status')}>
                      {renderIssueSortLabel('status', l('Status', '状态'))}
                    </button>
                  </th>
                  <th>
                    <button type="button" className={styles.sortButton} onClick={() => toggleIssueSort('detectedAt')}>
                      {renderIssueSortLabel('detectedAt', l('Detected At', '发现时间'))}
                    </button>
                  </th>
                  <th>{l('Actions', '操作')}</th>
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
                          {expandedIssueGroups[row.group.signature] ? l('Collapse', '收起') : l(`Expand ${row.group.items.length}`, `展开 ${row.group.items.length} 条`)}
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
                        {l('View', '查看')}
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
                        <span className={styles.panelMeta}>{l('Group item', '组内项')}</span>
                      )}
                    </td>
                  </tr>
                ))}
                {issueRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className={styles.emptyCell}>
                      {l('No anomalies.', '暂无异常问题')}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>

        </>)}
        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <h2>{l('Troubleshooting Toolbox', '排障工具箱')}</h2>
            <span className={styles.panelMeta}>{l('Run diagnostic or repair tools and inspect their output.', '执行排查/修复脚本并查看输出')}</span>
          </div>
          {toolboxError ? <div className={styles.warningBanner}>{toolboxError}</div> : null}
          {toolboxLoading ? <div className={styles.panelMeta}>{l('Loading tools...', '加载工具中...')}</div> : null}
          {!toolboxLoading && toolboxTools.length === 0 ? <div className={styles.emptyReport}>{l('No tools available.', '暂无可用工具')}</div> : null}
          {toolboxMenuItems.length > 0 ? (
            <div className={styles.toolboxLayout}>
              <nav className={styles.toolboxMenu} aria-label={l('Troubleshooting tools', '排障工具列表')}>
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
                  {selectedTool ? (
                    <>
                      <div className={styles.toolboxSectionHeader}>
                        <h3>{auditToolLabel(selectedTool, 'title')}</h3>
                        <span>{auditToolLabel(selectedTool, 'description')}</span>
                      </div>
                      <div className={styles.toolboxParams}>
                        {Object.keys(selectedTool.defaultParams).length === 0 ? (
                          <div className={styles.panelMeta}>{l('This tool has no parameters.', '该工具无需参数')}</div>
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
                          {toolboxRunning ? l('Running...', '执行中...') : l('Run Tool', '运行工具')}
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className={styles.emptyReport}>{l('Select a tool on the left.', '请选择左侧工具。')}</div>
                  )}
                  {null}
                </section>

                <section className={styles.toolboxOutput}>
                  {toolboxRunResult ? (
                    <>
                      <div
                        className={`${styles.toolboxResult} ${
                          toolboxRunResult.success ? styles.toolboxResultOk : styles.toolboxResultFailed
                        }`}
                      >
                        <strong>{toolboxRunResult.success ? l('Succeeded', '执行成功') : l('Failed', '执行失败')}</strong>
                        <span>{toolboxRunResult.summary || '—'}</span>
                        <span>
                          {formatTimestamp(toolboxRunResult.startedAt)} ~ {formatTimestamp(toolboxRunResult.finishedAt)}
                        </span>
                      </div>
                      <div className={styles.toolboxSectionHeader}>
                        <h3>{l('Summary', '结论')}</h3>
                        <span>{toolboxIssueViews.length > 0 ? l(`${toolboxIssueViews.length} issues`, `${toolboxIssueViews.length} 个问题`) : l('No issues found', '未发现问题')}</span>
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
                        <div className={styles.emptyReport}>{l('The tool returned no issue list.', '本次工具没有返回问题列表。')}</div>
                      )}
                      <div className={styles.failureReason}>{l('Output Log', '输出日志')}</div>
                      <pre className={`${styles.jsonBlock} ${styles.logBlock}`}>
                        {toolboxOutputLines.join('\n') || l('(No output)', '(无输出)')}
                      </pre>
                      <details className={styles.toolboxRawResult}>
                        <summary>{l('Raw Result JSON', '原始结果 JSON')}</summary>
                        <pre className={styles.jsonBlock}>{JSON.stringify(toolboxRunResult.result ?? {}, null, 2)}</pre>
                      </details>
                    </>
                  ) : (
                    <div className={styles.emptyReport}>{l('Run a tool to display its summary and output log here.', '运行右上方工具后，这里会显示结论和输出日志。')}</div>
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
        title={selectedIssue?.title ?? l('Issue Details', '异常详情')}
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
              <strong>{l('Status:', '状态：')}{selectedIssue.status}</strong>
              <span>{selectedIssue.eventId ?? '—'}</span>
            </div>
            <div className={styles.funnelExplainSummary}>
              <span>
                {l('Caller:', '调用者：')}
                <strong>
                  {typeof selectedIssueParams.caller_service === 'string'
                    ? selectedIssueParams.caller_service
                    : 'unknown'}
                </strong>
              </span>
              <span>
                {l('Client:', '客户端：')}
                <strong>
                  {typeof selectedIssueParams.client_ip === 'string'
                    ? selectedIssueParams.client_ip
                    : '—'}
                </strong>
              </span>
              <span>
                {l('Strategy:', '策略：')}
                <strong>{typeof selectedIssue.details.strategy_id === 'string' ? selectedIssue.details.strategy_id : '—'}</strong>
              </span>
              <span>
                {l('Symbol:', '标的：')}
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
                {l('Failure Category:', '失败分类：')}
                <strong>
                  {typeof selectedIssueParams.failure_category === 'string'
                    ? selectedIssueParams.failure_category
                    : '—'}
                </strong>
              </span>
              <span>
                {l('Error Details:', '错误详情：')}
                <strong>
                  {typeof selectedIssueParams.error_detail === 'string'
                    ? selectedIssueParams.error_detail
                    : '—'}
                </strong>
              </span>
            </div>
                </>
            <div className={styles.reportSummary}>
              {l('Explanation:', '解释：')}{typeof selectedIssue.details.event_name === 'string' ? selectedIssue.details.event_name : selectedIssue.title}
            </div>
            <div className={styles.reportSummary}>
              {l('Suggested Fix:', '修复建议：')}
              {typeof selectedIssue.details.recommendation === 'string'
                ? selectedIssue.details.recommendation
                : l('Inspect upstream stage events and the current event parameters first to determine whether this is a real issue.', '先检查上游阶段事件和当前事件 params，定位是否真实异常。')}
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
            <div className={styles.failureReason}>{l('Data:', '数据：')}</div>
            <pre className={styles.jsonBlock}>
              {JSON.stringify(selectedIssue.details, null, 2)}
            </pre>
            <div className={styles.failureReason}>{l('Logs:', '日志：')}</div>
            <pre className={styles.jsonBlock}>
              {JSON.stringify(selectedIssue.details.params ?? {}, null, 2)}
            </pre>
            <div className={styles.failureReason}>{l('Upstream event trace (by correlation/request ID)', '上游事件链路（按 correlation/request id）')}</div>
            {traceLoading ? <div className={styles.panelMeta}>{l('Loading...', '加载中...')}</div> : null}
            {traceError ? <div className={styles.warningBanner}>{traceError}</div> : null}
            {!traceLoading && !traceError ? (
              <div className={styles.traceLayout}>
                <div className={styles.traceList}>
                  {traceEvents.length === 0 ? <div className={styles.panelMeta}>{l('No trace events', '暂无链路事件')}</div> : null}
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
                  <div className={styles.panelMeta}>{l('Trace Event Details', '链路事件详情')}</div>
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
                {l('Previous', '上一项')}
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
                {l('Next', '下一项')}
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
                {l('Previous Group', '上一组')}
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
                {l('Next Group', '下一组')}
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
          <div className={styles.emptyReport}>{l('No details', '暂无详情')}</div>
        )}
      </Modal>
      <Modal
        open={collectorFailureModalOpen}
        onClose={() => setCollectorFailureModalOpen(false)}
        title={l('Watchdog Forwarding Failure Details', 'Watchdog 转发失败详情')}
        subtitle={l('Latest failures (up to 20)', '最近失败记录（最多 20 条）')}
        size="lg"
      >
        <div className={styles.modalBody}>
          {(collectorStats?.recentForwardFailures ?? []).length === 0 ? (
            <div className={styles.emptyReport}>{l('No forwarding failures', '暂无转发失败明细')}</div>
          ) : (
            <ul className={styles.failureList}>
              {(collectorStats?.recentForwardFailures ?? []).map((failure, index) => (
                <li key={`${failure.at ?? 'na'}-${index}`} className={styles.failureCard}>
                  <div className={styles.failureHeader}>
                    <strong>{formatTimestamp(failure.at)}</strong>
                    <span>{l('Batch:', '批次:')} {failure.batchSize}</span>
                  </div>
                  <div className={styles.failureReason}>{failure.reason ?? l('Unknown error', '未知错误')}</div>
                  {failure.targetUrl || failure.timeoutSeconds != null || failure.statusCode != null || failure.errorType ? (
                    <div className={styles.panelMeta}>
                      {failure.method ?? 'POST'} {failure.targetUrl ?? '—'}
                      {failure.timeoutSeconds != null ? l(` · Timeout: ${failure.timeoutSeconds}s`, ` · 超时: ${failure.timeoutSeconds}s`) : ''}
                      {failure.statusCode != null ? ` · HTTP ${failure.statusCode}` : ''}
                      {failure.errorType ? ` · ${failure.errorType}` : ''}
                    </div>
                  ) : null}
                  {failure.errorMessage && failure.errorMessage !== failure.reason ? (
                    <div className={styles.panelMeta}>{l('Raw error:', '原始错误:')} {failure.errorMessage}</div>
                  ) : null}
                  {failure.operation ? <div className={styles.panelMeta}>{l('Operation:', '操作:')} {failure.operation}</div> : null}
                  <div className={styles.failureSamples}>
                    {failure.sampleEvents.length === 0 ? (
                      <span>{l('No sample events', '无样本事件')}</span>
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
        title={stageDetail ? l(`Stage Details: ${stageDetail.stage}`, `阶段详情: ${stageDetail.stage}`) : l('Stage Details', '阶段详情')}
        subtitle={stageDetail ? l(`Events ${stageDetail.total} · Errors ${stageDetail.errors}`, `事件数 ${stageDetail.total} · 异常 ${stageDetail.errors}`) : undefined}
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
              {stageDetail.events.length === 0 ? <li>{l('No event details', '暂无事件明细')}</li> : null}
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
                    {stageDetail.strategyRoutes.length === 0 ? <li>{l('None', '暂无')}</li> : null}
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
                    {stageDetail.marketRoutes.length === 0 ? <li>{l('None', '暂无')}</li> : null}
                  </ul>
                </div>
              </div>
            ) : null}
            {stageDetail.subscriptionFanout?.available ? (
              <div className={styles.funnelExplainSummary}>
                <span>
                  {l('Strategies:', '策略数：')}
                  <strong>{stageDetail.subscriptionFanout.strategyCount}</strong>
                </span>
                <span>
                  {l('Symbols covered:', '覆盖 symbol：')}
                  <strong>{stageDetail.subscriptionFanout.uniqueSymbolCount}</strong>
                </span>
                <span>
                  {l('Average strategies per symbol:', '平均每个 symbol 被策略复用：')}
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
          <div className={styles.emptyReport}>{l('No details', '暂无详情')}</div>
        )}
      </Modal>
    </div>
  );
}

export default AuditPage;

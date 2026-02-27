import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import layoutStyles from './PageLayout.module.css';
import styles from './AuditPage.module.css';
import {
  analyzeAudit,
  fetchAuditCollectorStats,
  fetchAuditFunnel,
  fetchAuditFunnelExplain,
  fetchAuditIssues,
  fetchAuditReports,
  resolveAuditIssue,
  type AuditAiReport,
  type AuditCollectorStats,
  type AuditFunnelExplainResult,
  type AuditFunnelResult,
  type AuditIssue
} from '@services/auditService';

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

function AuditPage() {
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

  const rangeQuery = useMemo(() => buildRangeQuery(dateRange), [dateRange]);

  const loadData = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const [funnelResult, explainResult, issueItems, reportItems, collectorResult] = await Promise.all([
        fetchAuditFunnel(rangeQuery),
        fetchAuditFunnelExplain(rangeQuery),
        fetchAuditIssues(),
        fetchAuditReports(),
        fetchAuditCollectorStats()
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
  }, [dateRange, rangeQuery]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openIssueCount = useMemo(() => issues.filter((item) => item.status === 'open').length, [issues]);

  const criticalIssueCount = useMemo(
    () => issues.filter((item) => item.severity === 'high' || item.severity === 'critical').length,
    [issues]
  );

  const triggerAiAnalyze = useCallback(async () => {
    setAnalyzing(true);
    setIssueActionError(null);
    try {
      const report = await analyzeAudit(rangeQuery);
      setReports((previous) => [report, ...previous]);
    } catch (analyzeError) {
      setIssueActionError(analyzeError instanceof Error ? analyzeError.message : '触发 AI 分析失败');
    } finally {
      setAnalyzing(false);
    }
  }, [rangeQuery]);

  const handleResolveIssue = useCallback(async (issueId: string) => {
    setIssueActionError(null);
    try {
      const resolved = await resolveAuditIssue(issueId);
      setIssues((previous) => previous.map((item) => (item.id === issueId ? resolved : item)));
    } catch (resolveError) {
      setIssueActionError(resolveError instanceof Error ? resolveError.message : '处理问题失败');
    }
  }, []);

  const handleDateRangeChange = useCallback(
    (key: keyof DateRange) => (event: ChangeEvent<HTMLInputElement>) => {
      setDateRange((previous) => normalizeRange({ ...previous, [key]: event.target.value }));
    },
    []
  );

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
          },
          {
            label: analyzing ? '分析中...' : '发送到 AI',
            variant: 'primary',
            onClick: () => {
              void triggerAiAnalyze();
            },
            disabled: analyzing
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
            <span>转发失败: {collectorStats?.forwardFailures ?? 0}</span>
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
          {funnelExplain ? (
            <div className={styles.funnelExplainBox}>
              <div className={styles.funnelExplainSummary}>
                <span>
                  strategy / market_data 倍率：
                  <strong>
                    {funnelExplain.strategyVsMarketRatio == null || Number.isNaN(funnelExplain.strategyVsMarketRatio)
                      ? '—'
                      : `${funnelExplain.strategyVsMarketRatio.toFixed(2)}x`}
                  </strong>
                </span>
                <span>
                  strategy 路由数：
                  <strong>{funnelExplain.strategyUniqueRoutes}</strong>
                </span>
                <span>
                  market_data 路由数：
                  <strong>{funnelExplain.marketDataUniqueRoutes}</strong>
                </span>
              </div>
              {funnelExplain.subscriptionFanout?.available ? (
                <div className={styles.funnelExplainSummary}>
                  <span>
                    策略数：
                    <strong>{funnelExplain.subscriptionFanout.strategyCount}</strong>
                  </span>
                  <span>
                    覆盖 symbol：
                    <strong>{funnelExplain.subscriptionFanout.uniqueSymbolCount}</strong>
                  </span>
                  <span>
                    平均每个 symbol 被策略复用：
                    <strong>
                      {funnelExplain.subscriptionFanout.avgStrategiesPerSymbol == null ||
                      Number.isNaN(funnelExplain.subscriptionFanout.avgStrategiesPerSymbol)
                        ? '—'
                        : `${funnelExplain.subscriptionFanout.avgStrategiesPerSymbol.toFixed(2)}x`}
                    </strong>
                  </span>
                  <span>
                    最高复用 symbol：
                    <strong>
                      {funnelExplain.subscriptionFanout.maxSymbol ?? '—'} (
                      {funnelExplain.subscriptionFanout.maxSymbolStrategies})
                    </strong>
                  </span>
                </div>
              ) : null}
              {funnelExplain.insight ? <div className={styles.funnelExplainInsight}>{funnelExplain.insight}</div> : null}
              <div className={styles.funnelRouteGrid}>
                <div>
                  <h3>strategy Top Routes</h3>
                  <ul className={styles.funnelRouteList}>
                    {funnelExplain.strategyTopRoutes.map((item) => (
                      <li key={`strategy-${item.service}-${item.route}`}>
                        <span>{item.service}</span>
                        <code>{item.route}</code>
                        <strong>{item.total}</strong>
                      </li>
                    ))}
                    {funnelExplain.strategyTopRoutes.length === 0 ? <li>暂无</li> : null}
                  </ul>
                </div>
                <div>
                  <h3>market_data Top Routes</h3>
                  <ul className={styles.funnelRouteList}>
                    {funnelExplain.marketDataTopRoutes.map((item) => (
                      <li key={`market-${item.service}-${item.route}`}>
                        <span>{item.service}</span>
                        <code>{item.route}</code>
                        <strong>{item.total}</strong>
                      </li>
                    ))}
                    {funnelExplain.marketDataTopRoutes.length === 0 ? <li>暂无</li> : null}
                  </ul>
                </div>
              </div>
            </div>
          ) : null}
          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>阶段</th>
                  <th>事件数</th>
                  <th>异常数</th>
                  <th>转化率</th>
                </tr>
              </thead>
              <tbody>
                {(funnel?.stages ?? []).map((stage) => (
                  <tr key={stage.stage}>
                    <td>{stage.stage}</td>
                    <td>{stage.total}</td>
                    <td>{stage.errors}</td>
                    <td>{formatPercent(stage.conversionRate)}</td>
                  </tr>
                ))}
                {(funnel?.stages ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className={styles.emptyCell}>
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
            <h2>异常问题</h2>
            <span className={styles.panelMeta}>共 {issues.length} 条</span>
          </div>
          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>问题</th>
                  <th>阶段</th>
                  <th>严重级别</th>
                  <th>状态</th>
                  <th>发现时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {issues.map((item) => (
                  <tr key={item.id}>
                    <td>{item.title}</td>
                    <td>{item.stage}</td>
                    <td>{item.severity}</td>
                    <td>{item.status}</td>
                    <td>{formatTimestamp(item.detectedAt)}</td>
                    <td>
                      <button
                        type="button"
                        className={styles.inlineButton}
                        onClick={() => {
                          void handleResolveIssue(item.id);
                        }}
                        disabled={item.status !== 'open'}
                      >
                        标记已处理
                      </button>
                    </td>
                  </tr>
                ))}
                {issues.length === 0 ? (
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
            <h2>AI 报告</h2>
            <span className={styles.panelMeta}>最新 {reports.length} 条</span>
          </div>
          <div className={styles.reportList}>
            {reports.length === 0 ? <div className={styles.emptyReport}>暂无 AI 报告</div> : null}
            {reports.map((report) => (
              <article key={report.id} className={styles.reportCard}>
                <header className={styles.reportHeader}>
                  <strong>{report.id}</strong>
                  <span>{formatTimestamp(report.createdAt)}</span>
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
      </div>
    </div>
  );
}

export default AuditPage;

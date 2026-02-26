import { useCallback, useEffect, useMemo, useState } from 'react';
import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import layoutStyles from './PageLayout.module.css';
import styles from './AuditPage.module.css';
import {
  analyzeAudit,
  fetchAuditFunnel,
  fetchAuditIssues,
  fetchAuditReports,
  resolveAuditIssue,
  type AuditAiReport,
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

function AuditPage() {
  const [funnel, setFunnel] = useState<AuditFunnelResult | null>(null);
  const [issues, setIssues] = useState<AuditIssue[]>([]);
  const [reports, setReports] = useState<AuditAiReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issueActionError, setIssueActionError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const [funnelResult, issueItems, reportItems] = await Promise.all([
        fetchAuditFunnel(),
        fetchAuditIssues(),
        fetchAuditReports()
      ]);
      setFunnel(funnelResult);
      setIssues(issueItems);
      setReports(reportItems);
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : '加载审计数据失败';
      setError(message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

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
      const report = await analyzeAudit();
      setReports((previous) => [report, ...previous]);
    } catch (analyzeError) {
      setIssueActionError(analyzeError instanceof Error ? analyzeError.message : '触发 AI 分析失败');
    } finally {
      setAnalyzing(false);
    }
  }, []);

  const handleResolveIssue = useCallback(async (issueId: string) => {
    setIssueActionError(null);
    try {
      const resolved = await resolveAuditIssue(issueId);
      setIssues((previous) => previous.map((item) => (item.id === issueId ? resolved : item)));
    } catch (resolveError) {
      setIssueActionError(resolveError instanceof Error ? resolveError.message : '处理问题失败');
    }
  }, []);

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

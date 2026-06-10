import { useCallback, useEffect, useMemo, useState } from 'react';
import PageHeader from './components/PageHeader';
import layoutStyles from './PageLayout.module.css';
import styles from './SpecReportsPage.module.css';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { addToast } from '@store/slices/toastSlice';
import {
  fetchSpecRuntimePeriodReport,
  fetchSpecRuntimePeriodReports,
  generateSpecRuntimePeriodReport,
  type SpecRuntimePeriodReportListItem,
  type SpecRuntimePeriodReportSummary,
  type SpecRuntimeReportPeriod
} from '@services/specApi';

const PERIODS: SpecRuntimeReportPeriod[] = ['daily', 'weekly', 'monthly'];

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

const metricTone = (value: unknown): string => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed === 0) return '';
  return parsed > 0 ? styles.positive : styles.negative;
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
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token);
  const [periodType, setPeriodType] = useState<SpecRuntimeReportPeriod>('daily');
  const [reports, setReports] = useState<SpecRuntimePeriodReportListItem[]>([]);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [report, setReport] = useState<SpecRuntimePeriodReportSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState<'local' | 'llm' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadReports = useCallback(async (nextPeriod: SpecRuntimeReportPeriod, preferredReportId?: string | null) => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetchSpecRuntimePeriodReports(token, { periodType: nextPeriod, limit: 50 });
      setReports(response.items);
      const nextReportId = preferredReportId ?? response.items[0]?.reportId ?? null;
      setSelectedReportId(nextReportId);
      if (nextReportId) {
        setReport(await fetchSpecRuntimePeriodReport(token, nextReportId));
      } else {
        setReport(null);
      }
    } catch (nextError) {
      const message = nextError instanceof Error ? nextError.message : '加载 SPEC reports 失败';
      setError(message);
      setReport(null);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadReports(periodType);
  }, [loadReports, periodType]);

  const handleSelectReport = useCallback(async (reportId: string) => {
    if (!token || reportId === selectedReportId) return;
    setSelectedReportId(reportId);
    setLoading(true);
    setError(null);
    try {
      setReport(await fetchSpecRuntimePeriodReport(token, reportId));
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '加载报告详情失败');
    } finally {
      setLoading(false);
    }
  }, [selectedReportId, token]);

  const handleGenerate = useCallback(async (includeLlm: boolean) => {
    if (!token) return;
    setGenerating(includeLlm ? 'llm' : 'local');
    setError(null);
    try {
      const generated = await generateSpecRuntimePeriodReport(token, {
        periodType,
        includeLlm,
        scope: { deploymentIds: [], packageIds: [], statuses: ['running'] }
      });
      if (generated.status === 'skipped') {
        setReport(generated);
        dispatch(addToast({ message: generated.skipReason ?? 'No trades in this period. Report skipped.', variant: 'warning' }));
      } else {
        dispatch(addToast({ message: 'SPEC report generated.', variant: 'success' }));
        await loadReports(periodType, generated.reportId ?? null);
      }
    } catch (nextError) {
      const message = nextError instanceof Error ? nextError.message : '生成报告失败';
      setError(message);
      dispatch(addToast({ message, variant: 'error' }));
    } finally {
      setGenerating(null);
    }
  }, [dispatch, loadReports, periodType, token]);

  const overall = report?.overall ?? {};
  const comparison = report?.comparison ?? {};
  const localAnalysis = report?.localAnalysis ?? {};
  const llmEvaluation = report?.llmEvaluation ?? {};
  const strategies = useMemo(() => report?.strategies ?? [], [report?.strategies]);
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
        description="独立的 daily / weekly / monthly SPEC paper performance report，包含本地绩效分析和 LLM evaluation。"
      />

      <section className={styles.toolbarPanel}>
        <div className={styles.segmented}>
          {PERIODS.map((period) => (
            <button
              key={period}
              type="button"
              className={periodType === period ? styles.segmentedActive : styles.segmentedButton}
              onClick={() => setPeriodType(period)}
            >
              {period}
            </button>
          ))}
        </div>
        <div className={styles.toolbarMeta}>
          <span>Scope: all running SPEC deployments</span>
          <span>Period: previous completed {periodType}</span>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.secondaryButton} onClick={() => void loadReports(periodType)} disabled={loading || Boolean(generating)}>
            Refresh
          </button>
          <button type="button" className={styles.secondaryButton} onClick={() => void handleGenerate(false)} disabled={loading || Boolean(generating)}>
            {generating === 'local' ? 'Generating...' : 'Generate'}
          </button>
          <button type="button" className={styles.primaryButton} onClick={() => void handleGenerate(true)} disabled={loading || Boolean(generating)}>
            {generating === 'llm' ? 'Generating...' : 'Generate with LLM'}
          </button>
        </div>
      </section>

      {error ? <div className={styles.errorBox}>{error}</div> : null}

      <section className={styles.reportHeader}>
        <div>
          <span className={styles.eyebrow}>{report?.periodType ?? periodType}</span>
          <h2>{asText(report?.periodLabel ?? report?.period?.label, 'No report selected')}</h2>
          <p>
            {report
              ? `${report.status} · ${report.dataStatus} · ${report.tradeCount} trades · ${report.strategyCount} strategies`
              : 'Generate or select a report to view details.'}
          </p>
        </div>
        <div className={styles.headerStatus}>
          <strong>{asText(report?.finalRecommendation ?? llmEvaluation.finalRecommendation, '—')}</strong>
          <span>{asText(report?.llmStatus ?? llmEvaluation.status, 'not_requested')}</span>
        </div>
      </section>

      {report?.status === 'skipped' ? (
        <div className={styles.emptyState}>{report.skipReason ?? 'No trades in this period. Report skipped.'}</div>
      ) : null}

      {report && report.status !== 'skipped' ? (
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
                <span>{asText(llmEvaluation.status, 'not_requested')}</span>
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

      <section className={styles.panel}>
        <div className={styles.panelHeader}>
          <h3>Report History</h3>
          <span>{reports.length} reports</span>
        </div>
        {reports.length ? (
          <div className={styles.historyList}>
            {reports.map((item) => (
              <button
                key={item.reportId}
                type="button"
                className={item.reportId === selectedReportId ? styles.historyItemActive : styles.historyItem}
                onClick={() => void handleSelectReport(item.reportId)}
              >
                <strong>{item.periodLabel ?? item.reportId}</strong>
                <span>{item.status} · {item.llmStatus ?? 'not_requested'} · {formatTime(item.createdAt)}</span>
                <span className={metricTone(item.netPnl)}>{formatMoney(item.netPnl)} · {item.tradeCount} trades</span>
              </button>
            ))}
          </div>
        ) : (
          <div className={styles.emptyState}>{loading ? 'Loading reports...' : 'No reports generated for this period yet.'}</div>
        )}
      </section>
    </div>
  );
}

export default SpecReportsPage;

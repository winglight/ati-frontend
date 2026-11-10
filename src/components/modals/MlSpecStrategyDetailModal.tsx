import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import { SpecStrategyAlert } from './SpecStrategyAlert';
import type { SpecStrategyAlert as DashboardAlert } from '@utils/specStrategyHealth';
import {
  fetchMlSpecDeploymentOverview,
  fetchSpecDeploymentPerformance,
  fetchSpecRuntimeEvents,
  fetchSpecRuntimeLogGroups,
  rollbackMlSpecDeployment,
  sealMlSpecObservationReport,
  sealMlSpecPaperReport,
  type MlStrategyDeploymentOverview,
  type SpecDeploymentSummary,
  type SpecPerformanceDetailResponse,
  type SpecRuntimeEventSummary,
  type SpecRuntimeLogGroupsResponse
} from '@services/specApi';
import { useAppSelector } from '@store/hooks';
import { subscribeWebSocket } from '@services/websocketHub';
import i18n from '@i18n';
import styles from './MlSpecStrategyDetailModal.module.css';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

type MlDetailTab = 'overview' | 'runtime' | 'performance' | 'decisions' | 'logs' | 'lineage';

type MlStrategySelection = {
  deployment: SpecDeploymentSummary;
  displayName: string;
  symbol: string;
};

interface Props {
  initialTab?: MlDetailTab;
  strategyNavigation?: ReactNode;
  open: boolean;
  strategy: MlStrategySelection | null;
  onClose: () => void;
  dashboardAlert?: DashboardAlert | null;
}

const TABS: Array<{ id: MlDetailTab; en: string; zh: string }> = [
  { id: 'overview', en: 'Overview', zh: '概览' },
  { id: 'runtime', en: 'Runtime status', zh: '运行状态' },
  { id: 'performance', en: 'Performance', zh: '绩效' },
  { id: 'decisions', en: 'ML decisions', zh: 'ML 决策' },
  { id: 'logs', en: 'Logs', zh: '日志' },
  { id: 'lineage', en: 'Package & lineage', zh: '包与血缘' }
];

const formatNumber = (value: number | null | undefined, digits = 2): string =>
  value == null || !Number.isFinite(value) ? '—' : value.toLocaleString(undefined, { maximumFractionDigits: digits });

const formatTime = (value: string | null | undefined): string => {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString(l('en-US', 'zh-CN'));
};

const shortHash = (value: string | null | undefined): string =>
  value ? `${value.slice(0, 12)}…${value.slice(-8)}` : '—';

function MlSpecStrategyDetailModal({ open, strategy, onClose, dashboardAlert, strategyNavigation, initialTab = 'overview' }: Props) {
  const token = useAppSelector((state) => state.auth.token);
  const deploymentId = strategy?.deployment.deploymentId ?? null;
  const [tab, setTab] = useState<MlDetailTab>(initialTab);
  const [overview, setOverview] = useState<MlStrategyDeploymentOverview | null>(null);
  const [performance, setPerformance] = useState<SpecPerformanceDetailResponse | null>(null);
  const [decisions, setDecisions] = useState<SpecRuntimeEventSummary[] | null>(null);
  const [logs, setLogs] = useState<SpecRuntimeLogGroupsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [sealing, setSealing] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [sealedReportId, setSealedReportId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const activeTabRef = useRef<MlDetailTab>(tab);

  useEffect(() => {
    activeTabRef.current = tab;
  }, [tab]);

  useEffect(() => {
    setTab(initialTab);
    setOverview(null);
    setPerformance(null);
    setDecisions(null);
    setLogs(null);
    setSealedReportId(null);
    setError(null);
  }, [deploymentId, initialTab]);

  useEffect(() => {
    if (!open || !token || deploymentId == null) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        if (!overview) {
          const value = await fetchMlSpecDeploymentOverview(token, deploymentId);
          if (active) setOverview(value);
        }
        if (tab === 'performance' && (!performance || !decisions)) {
          const [performanceValue, decisionValues] = await Promise.all([
            performance ?? fetchSpecDeploymentPerformance(token, deploymentId, { ordersPageSize: 20 }),
            decisions ?? fetchSpecRuntimeEvents(token, { deploymentId, eventType: 'ml_decision', limit: 500 })
          ]);
          if (active) {
            setPerformance(performanceValue);
            setDecisions(decisionValues);
          }
        } else if (tab === 'decisions' && !decisions) {
          const value = await fetchSpecRuntimeEvents(token, { deploymentId, eventType: 'ml_decision', limit: 500 });
          if (active) setDecisions(value);
        } else if (tab === 'logs' && !logs) {
          const value = await fetchSpecRuntimeLogGroups(token, deploymentId, 20);
          if (active) setLogs(value);
        }
      } catch (nextError) {
        if (active) setError(nextError instanceof Error ? nextError.message : l('Failed to load ML strategy details.', '加载 ML 策略详情失败。'));
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [deploymentId, logs, open, overview, performance, decisions, tab, token]);

  useEffect(() => {
    if (!open || !token || deploymentId == null) return;
    let active = true;
    let subscribed = false;
    let overviewRefreshInFlight = false;
    const runtimeTopic = `strategy_spec.runtime.deployment.${deploymentId}`;
    const subscription = subscribeWebSocket({
      name: `ml-spec-runtime-${deploymentId}`,
      path: '/ws/events',
      tokenProvider: () => token,
      onOpen: () => {
        subscribed = subscription.send({ action: 'subscribe', topics: [runtimeTopic] });
      },
      onMessage: (raw) => {
        let envelope: Record<string, unknown>;
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
          envelope = parsed as Record<string, unknown>;
        } catch {
          return;
        }
        if (envelope.type !== 'event' || envelope.event !== runtimeTopic) return;
        const payload = envelope.payload && typeof envelope.payload === 'object' && !Array.isArray(envelope.payload)
          ? envelope.payload as Record<string, unknown>
          : null;
        const eventDeploymentId = Number(
          payload?.deploymentId ?? payload?.deployment_id ??
          (payload?.deployment as Record<string, unknown> | undefined)?.deploymentId
        );
        if (!active || eventDeploymentId !== deploymentId) return;

        const runtimeLogGroups = payload?.runtimeLogGroups;
        if (runtimeLogGroups && typeof runtimeLogGroups === 'object' && !Array.isArray(runtimeLogGroups)) {
          setLogs(runtimeLogGroups as unknown as SpecRuntimeLogGroupsResponse);
        }
        if (payload?.reason === 'subscription_snapshot') return;

        // Domain events invalidate only the visible operational view. This is
        // event-driven refresh, not a timer or REST polling loop.
        const visibleTab = activeTabRef.current;
        if (visibleTab === 'performance') {
          setPerformance(null);
          setDecisions(null);
        } else if (visibleTab === 'decisions') {
          setDecisions(null);
        } else if (visibleTab === 'logs' && !runtimeLogGroups) {
          setLogs(null);
        }
        if (!overviewRefreshInFlight) {
          overviewRefreshInFlight = true;
          void fetchMlSpecDeploymentOverview(token, deploymentId)
            .then((value) => { if (active) setOverview(value); })
            .catch((nextError) => {
              if (active) setError(nextError instanceof Error ? nextError.message : l('Failed to refresh ML runtime status.', '刷新 ML 运行状态失败。'));
            })
            .finally(() => { overviewRefreshInFlight = false; });
        }
      }
    });
    return () => {
      active = false;
      if (subscribed) subscription.send({ action: 'unsubscribe', topics: [runtimeTopic] });
      subscription.dispose();
    };
  }, [deploymentId, open, token]);

  const allLogs = useMemo(
    () => logs
      ? (Object.entries(logs) as Array<[string, SpecRuntimeEventSummary[]]>)
          .flatMap(([group, events]) => events.map((event) => ({ group, event })))
      : [],
    [logs]
  );
  const deployment = overview?.deployment ?? strategy?.deployment ?? null;
  const shadowMetrics = useMemo(() => {
    const rows = decisions ?? [];
    const decisionValues = rows
      .map((event) => event.payload.decision)
      .filter((value): value is string => typeof value === 'string');
    const scores = rows
      .map((event) => event.payload.score)
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
    const latencies = rows
      .map((event) => event.payload.latencyMs)
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
      .sort((left, right) => left - right);
    const p95Index = latencies.length
      ? Math.min(Math.ceil(latencies.length * 0.95) - 1, latencies.length - 1)
      : -1;
    return {
      total: rows.length,
      accepted: decisionValues.filter((value) => value === 'ACCEPT').length,
      vetoed: decisionValues.filter((value) => value === 'VETO').length,
      buys: decisionValues.filter((value) => value === 'BUY').length,
      sells: decisionValues.filter((value) => value === 'SELL').length,
      noScores: decisionValues.filter((value) => value === 'NO_SCORE').length,
      ordersRequested: rows.filter((event) => event.payload.orderRequested === true).length,
      ordersSubmitted: rows.filter((event) => event.payload.orderSubmitted === true).length,
      averageScore: scores.length
        ? scores.reduce((sum, value) => sum + value, 0) / scores.length
        : null,
      p95Latency: p95Index >= 0 ? latencies[p95Index] : null
    };
  }, [decisions]);
  const authorityBoundaries = [
    l('ML inference cannot call Broker, Order, Risk, Exit Engine, or the database.', 'ML 推理容器不能调用 Broker、Order、Risk、Exit Engine 或数据库。'),
    l('SHADOW decisions are evidence only and cannot submit orders.', 'SHADOW 决策只作为证据记录，不能提交订单。'),
    l('Any future PAPER decision must still pass Risk, Exit Engine, and Order authority.', '未来 PAPER 决策仍必须依次通过 Risk、Exit Engine 和 Order 权限边界。'),
    l('A missing, unhealthy, or mismatched inference runtime fails closed.', '推理运行时缺失、不健康或身份不匹配时严格失败。')
  ];
  const canSealObservation = Boolean(
    overview
    && deployment?.status.toLowerCase() === 'stopped'
    && overview.packageStage === 'SHADOW_CANDIDATE'
  );
  const canSealPaper = Boolean(
    overview
    && deployment?.status.toLowerCase() === 'stopped'
    && overview.packageStage === 'PAPER_CANDIDATE'
    && overview.executionMode === 'PAPER'
  );
  const canRollback = Boolean(
    overview?.activation.rollbackVersionId
    && deployment?.status.toLowerCase() === 'stopped'
  );
  const rollback = async () => {
    if (!token || deploymentId == null || !overview || !canRollback) return;
    setRollingBack(true);
    setError(null);
    try {
      await rollbackMlSpecDeployment(
        token,
        deploymentId,
        overview.deployment.deploymentVersion
      );
      setOverview(await fetchMlSpecDeploymentOverview(token, deploymentId));
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Rollback failed.', '回滚失败。'));
    } finally {
      setRollingBack(false);
    }
  };
  const sealObservation = async () => {
    if (!token || deploymentId == null || !overview || !canSealObservation) return;
    setSealing(true);
    setError(null);
    try {
      const envelope = await sealMlSpecObservationReport(
        token,
        deploymentId,
        overview.researchRunId
      );
      const body = JSON.stringify(envelope, null, 2);
      const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${envelope.report.reportId}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setSealedReportId(envelope.report.reportId);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Failed to seal the observation report.', '封存观测报告失败。'));
    } finally {
      setSealing(false);
    }
  };
  const sealPaper = async () => {
    if (!token || deploymentId == null || !overview || !canSealPaper) return;
    setSealing(true);
    setError(null);
    try {
      const envelope = await sealMlSpecPaperReport(token, deploymentId, overview.researchRunId);
      const body = JSON.stringify(envelope, null, 2);
      const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${envelope.report.reportId}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setSealedReportId(envelope.report.reportId);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Failed to seal the Paper report.', '封存 Paper 报告失败。'));
    } finally {
      setSealing(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={strategy?.displayName ?? l('ML strategy details', 'ML 策略详情')}
      subtitle={deployment ? `Deployment #${deployment.deploymentId} · ${deployment.versionLabel} · ${deployment.status}` : undefined}
      size="xl"
      headerActions={<>
        {strategyNavigation}
        <div className={styles.headerMeta}>
          <span className={styles.mlBadge}>ML</span>
          <span className={styles.shadowBadge}>{overview?.executionMode ?? 'ML'}</span>
        </div>
      </>}
    >
      {dashboardAlert ? <SpecStrategyAlert alert={dashboardAlert}
        action={dashboardAlert.target === 'events' ? l('View logs', '查看日志') : l('View runtime status', '查看运行状态')}
        onAction={() => setTab(dashboardAlert.target === 'events' ? 'logs' : 'runtime')} /> : null}
      <div className={styles.tabs} role="tablist" aria-label={l('ML strategy detail sections', 'ML 策略详情栏目')}>
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? styles.tabActive : styles.tab}
            onClick={() => setTab(item.id)}
          >
            {l(item.en, item.zh)}
          </button>
        ))}
      </div>

      {error ? <div className={styles.error}>{error}</div> : null}
      {loading && !overview ? <div className={styles.empty}>{l('Loading verified package metadata…', '正在加载已验证的策略包元数据…')}</div> : null}

      {overview && tab === 'overview' ? (
        <div className={styles.pageGrid}>
          <section className={styles.card}>
            <div className={styles.eyebrow}>{l('MODEL STRATEGY', '模型策略')}</div>
            <h3>{overview.modelStrategyId}</h3>
            <div className={styles.definitionGrid}>
              <div><span>{l('Decision contract', '决策契约')}</span><strong>{overview.decisionContract}</strong></div>
              <div><span>{l('Research track', '研究类别')}</span><strong>{overview.researchTrack}</strong></div>
              <div><span>{l('Package stage', '策略包阶段')}</span><strong>{overview.packageStage}</strong></div>
              <div><span>{l('Local verification', '本地验证')}</span><strong>{overview.quarantineStatus}</strong></div>
              <div><span>{l('Research run', '研究运行')}</span><strong>{overview.researchRunId}</strong></div>
              <div><span>{l('Symbol', '标的')}</span><strong>{strategy?.symbol || deployment?.symbol || '—'}</strong></div>
            </div>
          </section>
          <section className={styles.card}>
            <div className={styles.eyebrow}>{l('SAFE DEPLOYMENT', '安全部署')}</div>
            <h3>{l('Container-isolated inference', '容器隔离推理')}</h3>
            <p>{overview.executionMode === 'PAPER' ? l('This signed Paper candidate can run only through Spec Runtime against a PAPER broker; every target change still crosses Risk, Exit Engine and Order.', '此签名 Paper 候选包只能通过 Spec Runtime 在 PAPER Broker 中运行；每次目标仓位变化仍须经过 Risk、Exit Engine 与 Order。') : l('This package is imported and deployed through Spec Runtime in observation-only SHADOW mode.', '此策略包通过 Spec Runtime 导入，并以仅观测的 SHADOW 模式部署。')}</p>
            <div className={styles.statusLine}><span>{l('Runtime health', '运行时健康')}</span><strong>{overview.runtime.health}</strong></div>
          </section>
          <section className={`${styles.card} ${styles.fullWidth}`}>
            <div className={styles.eyebrow}>{l('AUTHORITY BOUNDARIES', '权限边界')}</div>
            <ul>{authorityBoundaries.map((item) => <li key={item}>{item}</li>)}</ul>
          </section>
        </div>
      ) : null}

      {overview && tab === 'runtime' ? (
        <div className={styles.pageGrid}>
          <section className={styles.card}>
            <div className={styles.eyebrow}>{l('DEPLOYMENT', '部署')}</div>
            <div className={styles.definitionGrid}>
              <div><span>{l('Status', '状态')}</span><strong>{deployment?.status ?? '—'}</strong></div>
              <div><span>{l('Mode', '模式')}</span><strong>{overview.executionMode}</strong></div>
              <div><span>{l('Started', '启动时间')}</span><strong>{formatTime(deployment?.startedAt)}</strong></div>
              <div><span>{l('Heartbeat', '心跳')}</span><strong>{formatTime(deployment?.lastHeartbeatAt)}</strong></div>
            </div>
          </section>
          <section className={styles.card}>
            <div className={styles.eyebrow}>{l('INFERENCE CONTAINER', '推理容器')}</div>
            <div className={styles.stack}>
              <div><span>{l('Runtime', '运行时')}</span><strong>{overview.runtime.runtimeId}</strong></div>
              <div><span>{l('Isolation', '隔离')}</span><strong>{overview.runtime.isolation}</strong></div>
              <div><span>{l('Network', '网络')}</span><strong>{overview.runtime.networkExposure}</strong></div>
              <div><span>{l('Image digest', '镜像摘要')}</span><code title={overview.runtime.imageDigest}>{shortHash(overview.runtime.imageDigest)}</code></div>
            </div>
          </section>
          <section className={`${styles.notice} ${styles.fullWidth}`}>
            {l('Start is unavailable until the matching inference container is healthy. Spec Runtime fails closed and never falls back to host execution.', '只有匹配的推理容器健康后才允许启动。Spec Runtime 会严格失败，绝不会回退到宿主机执行。')}
          </section>
        </div>
      ) : null}

      {tab === 'performance' ? (
        <div className={styles.stack}>
          {performance ? (
            <>
            <div className={styles.notice}>
              {overview?.executionMode === 'PAPER' ? l('Paper decisions can place simulated broker orders only after Risk, Exit Engine and Order checks.', 'Paper 决策只有通过 Risk、Exit Engine 与 Order 检查后，才能向模拟 Broker 提交订单。') : l('SHADOW does not trade. Decision statistics are observation evidence.', 'SHADOW 不交易，以下决策统计属于观测证据。')}
            </div>
            <div className={styles.metrics}>
              <div><span>{l('Recent decisions', '最近决策数')}</span><strong>{formatNumber(shadowMetrics.total, 0)}</strong></div>
              {overview?.decisionContract === 'SIGNAL_SCORE' ? (
                <>
                  <div><span>{l('Buy signals', '买入信号')}</span><strong>{formatNumber(shadowMetrics.buys, 0)}</strong></div>
                  <div><span>{l('Sell signals', '卖出信号')}</span><strong>{formatNumber(shadowMetrics.sells, 0)}</strong></div>
                  <div><span>{l('No score', '无信号')}</span><strong>{formatNumber(shadowMetrics.noScores, 0)}</strong></div>
                </>
              ) : (
                <>
                  <div><span>{l('Accepted', '接受')}</span><strong>{formatNumber(shadowMetrics.accepted, 0)}</strong></div>
                  <div><span>{l('Vetoed', '否决')}</span><strong>{formatNumber(shadowMetrics.vetoed, 0)}</strong></div>
                </>
              )}
              <div><span>{l('Average score', '平均分数')}</span><strong>{formatNumber(shadowMetrics.averageScore, 4)}</strong></div>
              <div><span>{l('Inference p95', '推理 P95')}</span><strong>{shadowMetrics.p95Latency == null ? '—' : `${formatNumber(shadowMetrics.p95Latency, 3)} ms`}</strong></div>
              <div><span>{overview?.executionMode === 'PAPER' ? l('Orders requested', '请求订单') : l('Orders submitted', '提交订单')}</span><strong>{formatNumber(overview?.executionMode === 'PAPER' ? Math.max(performance.ordersTotal, shadowMetrics.ordersRequested) : shadowMetrics.ordersSubmitted, 0)}</strong></div>
            </div>
            <div className={styles.metrics}>
              <div><span>{l('Realized P&L', '已实现盈亏')}</span><strong>{overview?.executionMode === 'PAPER' ? formatNumber(performance.realizedPnl) : '—'}</strong></div>
              <div><span>{l('Net P&L', '净盈亏')}</span><strong>{overview?.executionMode === 'PAPER' ? formatNumber(performance.netPnl) : '—'}</strong></div>
              <div><span>{l('Trades', '交易数')}</span><strong>{formatNumber(performance.tradeCount, 0)}</strong></div>
              <div><span>{l('Win rate', '胜率')}</span><strong>{performance.winRate == null ? '—' : `${formatNumber(performance.winRate * 100, 1)}%`}</strong></div>
            </div>
            </>
          ) : <div className={styles.empty}>{loading ? l('Loading performance…', '正在加载绩效…') : l('No performance data.', '暂无绩效数据。')}</div>}
          {overview ? (
            <section className={styles.card}>
              <div className={styles.eyebrow}>{overview.executionMode === 'PAPER' ? l('RL13 PAPER EVIDENCE', 'RL13 PAPER 证据') : l('SHADOW OBSERVATION EVIDENCE', 'SHADOW 观测证据')}</div>
              <h3>{l('Seal a signed Local Runtime report', '封存本地运行时签名报告')}</h3>
              <p>{l('Thresholds and lineage come from the signed candidate package. Spec Runtime derives the metrics and hashes; they cannot be edited here.', '门槛和血缘来自已签名的候选包。指标与哈希由 Spec Runtime 生成，不能在此编辑。')}</p>
              {overview.executionMode === 'PAPER' && overview.paperThresholds ? <div className={styles.thresholdGrid}>
                <div><span>{l('Minimum sessions', '最少会话数')}</span><strong>{overview.paperThresholds.minimumSessions}</strong></div>
                <div><span>{l('Minimum decisions', '最少决策数')}</span><strong>{overview.paperThresholds.minimumDecisions}</strong></div>
                <div><span>{l('Minimum submitted orders', '最少已提交订单')}</span><strong>{overview.paperThresholds.minimumOrdersSubmitted}</strong></div>
                <div><span>{l('Maximum position', '最大仓位')}</span><strong>{overview.paperThresholds.maximumAbsPosition}</strong></div>
                <div><span>{l('Maximum reject rate', '最大拒单率')}</span><strong>{formatNumber(overview.paperThresholds.maximumOrderRejectRate * 100, 2)}%</strong></div>
                <div><span>{l('Maximum runtime errors', '最大运行错误数')}</span><strong>{overview.paperThresholds.maximumRuntimeErrors}</strong></div>
              </div> : <div className={styles.thresholdGrid}>
                <div><span>{l('Minimum sessions', '最少会话数')}</span><strong>{overview.observationThresholds.minimumSessions}</strong></div>
                <div><span>{l('Minimum decisions', '最少决策数')}</span><strong>{overview.observationThresholds.minimumDecisions}</strong></div>
                <div><span>{l('Maximum missing rate', '最大缺失率')}</span><strong>{formatNumber(overview.observationThresholds.maximumMissingRate * 100, 2)}%</strong></div>
                <div><span>{l('Maximum error rate', '最大错误率')}</span><strong>{formatNumber(overview.observationThresholds.maximumErrorRate * 100, 2)}%</strong></div>
                <div><span>{l('Maximum P95 latency', '最大 P95 延迟')}</span><strong>{formatNumber(overview.observationThresholds.maximumP95LatencyMs, 2)} ms</strong></div>
              </div>}
              <div className={styles.actionRow}>
                <span>{canSealObservation || canSealPaper ? l('Deployment is stopped and the evidence window is immutable.', 'Deployment 已停止，证据窗口已固定。') : l('Stop the candidate deployment before sealing its signed evidence.', '停止候选 Deployment 后才能封存签名证据。')}</span>
                <button type="button" disabled={!(canSealObservation || canSealPaper) || sealing} onClick={() => void (canSealPaper ? sealPaper() : sealObservation())}>{sealing ? l('Sealing…', '正在封存…') : l('Seal & download report', '封存并下载报告')}</button>
              </div>
              {sealedReportId ? <div className={styles.success}>{l('Downloaded', '已下载')} · {sealedReportId}</div> : null}
            </section>
          ) : null}
        </div>
      ) : null}

      {tab === 'decisions' ? (
        decisions?.length ? (
          <div className={styles.eventList}>{decisions.map((event) => (
            <article className={styles.event} key={event.id}>
              <div><strong>{event.eventName}</strong><span>{formatTime(event.occurredAt)}</span></div>
              <div className={styles.definitionGrid}>
                <div><span>{l('Decision', '决策')}</span><strong>{String(event.payload.decision ?? '—')}</strong></div>
                <div><span>{l('Score', '分数')}</span><strong>{formatNumber(typeof event.payload.score === 'number' ? event.payload.score : null, 4)}</strong></div>
                <div><span>{l('Latency', '延迟')}</span><strong>{typeof event.payload.latencyMs === 'number' ? `${formatNumber(event.payload.latencyMs, 3)} ms` : '—'}</strong></div>
                <div><span>{l('Authority', '权限')}</span><strong>{String(event.payload.authority ?? 'OBSERVE_ONLY')}</strong></div>
                <div><span>{l('Symbol', '标的')}</span><strong>{String(event.payload.symbol ?? strategy?.symbol ?? '—')}</strong></div>
                <div><span>{overview?.executionMode === 'PAPER' ? l('Order requested', '是否请求订单') : l('Order submitted', '是否提交订单')}</span><strong>{(overview?.executionMode === 'PAPER' ? event.payload.orderRequested : event.payload.orderSubmitted) === true ? l('Yes', '是') : l('No', '否')}</strong></div>
              </div>
              <details>
                <summary>{l('Raw decision receipt', '原始决策回执')}</summary>
                <code>{JSON.stringify(event.payload)}</code>
              </details>
            </article>
          ))}</div>
        ) : <div className={styles.empty}>{loading ? l('Loading decisions…', '正在加载决策…') : l('No ML decisions have been recorded.', '尚未记录 ML 决策。')}</div>
      ) : null}

      {tab === 'logs' ? (
        allLogs.length ? (
          <div className={styles.eventList}>{allLogs.map(({ group, event }) => (
            <article className={styles.event} key={`${group}-${event.id}`}>
              <div><strong>{group} · {event.eventName}</strong><span>{formatTime(event.occurredAt)}</span></div>
              <code>{JSON.stringify(event.payload)}</code>
            </article>
          ))}</div>
        ) : <div className={styles.empty}>{loading ? l('Loading logs…', '正在加载日志…') : l('No runtime logs.', '暂无运行日志。')}</div>
      ) : null}

      {overview && tab === 'lineage' ? (
        <div className={styles.pageGrid}>
          <section className={styles.card}>
            <div className={styles.eyebrow}>{l('RELEASE IDENTITY', '发布标识')}</div>
            <div className={styles.stack}>
              <div><span>{l('Package hash', '策略包哈希')}</span><code title={overview.packageHash}>{shortHash(overview.packageHash)}</code></div>
              <div><span>{l('Active version', '当前版本')}</span><strong>{overview.activation.activeVersionId ?? overview.deployment.versionId}</strong></div>
              <div><span>{l('Rollback version', '回滚版本')}</span><strong>{overview.activation.rollbackVersionId ?? '—'}</strong></div>
              <div><span>{l('Source revision', '源码版本')}</span><strong>{overview.runtime.sourceRevision}</strong></div>
              <div><span>{l('Contract version', '契约版本')}</span><strong>{overview.runtime.contractVersion}</strong></div>
            </div>
            <div className={styles.actionRow}>
              <span>{canRollback ? l('The previous verified version can be restored while stopped.', '停止状态下可恢复上一个已验证版本。') : l('No rollback pointer is available.', '当前没有可用的回滚指针。')}</span>
              <button type="button" disabled={!canRollback || rollingBack} onClick={() => void rollback()}>{rollingBack ? l('Rolling back…', '正在回滚…') : l('Rollback version', '回滚版本')}</button>
            </div>
          </section>
          <section className={styles.card}>
            <div className={styles.eyebrow}>{l('UPSTREAM STRATEGY', '上游策略')}</div>
            {overview.upstreamStrategy ? <div className={styles.stack}>
              <div><span>{l('Strategy ID', '策略 ID')}</span><strong>{String(overview.upstreamStrategy.strategyId ?? '—')}</strong></div>
              <div><span>{l('Version', '版本')}</span><strong>{String(overview.upstreamStrategy.version ?? '—')}</strong></div>
              <div><span>{l('SPEC hash', 'SPEC 哈希')}</span><code title={String(overview.upstreamStrategy.specHash ?? '')}>{shortHash(typeof overview.upstreamStrategy.specHash === 'string' ? overview.upstreamStrategy.specHash : null)}</code></div>
            </div> : <p>{l('Direct model strategy; no upstream rule strategy.', '直接模型策略；没有上游规则策略。')}</p>}
          </section>
          <section className={`${styles.card} ${styles.fullWidth}`}>
            <div className={styles.eyebrow}>{l('VERIFIED ARTIFACTS', '已验证制品')}</div>
            <div className={styles.artifacts}>{overview.artifacts.map((artifact) => (
              <div key={artifact.role}>
                <strong>{artifact.role}</strong>
                <span>{artifact.artifactType} · {artifact.schemaVersion}</span>
                <code title={artifact.contentHash}>{shortHash(artifact.contentHash)}</code>
              </div>
            ))}</div>
          </section>
        </div>
      ) : null}
    </Modal>
  );
}

export default MlSpecStrategyDetailModal;

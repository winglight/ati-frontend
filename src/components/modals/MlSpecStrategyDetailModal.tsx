import { useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import {
  fetchMlSpecDeploymentOverview,
  fetchSpecDeploymentPerformance,
  fetchSpecRuntimeEvents,
  fetchSpecRuntimeLogGroups,
  type MlStrategyDeploymentOverview,
  type SpecDeploymentSummary,
  type SpecPerformanceDetailResponse,
  type SpecRuntimeEventSummary,
  type SpecRuntimeLogGroupsResponse
} from '@services/specApi';
import { useAppSelector } from '@store/hooks';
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
  open: boolean;
  strategy: MlStrategySelection | null;
  onClose: () => void;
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
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
};

const shortHash = (value: string | null | undefined): string =>
  value ? `${value.slice(0, 12)}…${value.slice(-8)}` : '—';

function MlSpecStrategyDetailModal({ open, strategy, onClose }: Props) {
  const token = useAppSelector((state) => state.auth.token);
  const deploymentId = strategy?.deployment.deploymentId ?? null;
  const [tab, setTab] = useState<MlDetailTab>('overview');
  const [overview, setOverview] = useState<MlStrategyDeploymentOverview | null>(null);
  const [performance, setPerformance] = useState<SpecPerformanceDetailResponse | null>(null);
  const [decisions, setDecisions] = useState<SpecRuntimeEventSummary[] | null>(null);
  const [logs, setLogs] = useState<SpecRuntimeLogGroupsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTab('overview');
    setOverview(null);
    setPerformance(null);
    setDecisions(null);
    setLogs(null);
    setError(null);
  }, [deploymentId]);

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
        if (tab === 'performance' && !performance) {
          const value = await fetchSpecDeploymentPerformance(token, deploymentId, { ordersPageSize: 20 });
          if (active) setPerformance(value);
        } else if (tab === 'decisions' && !decisions) {
          const value = await fetchSpecRuntimeEvents(token, { deploymentId, eventType: 'ml_decision', limit: 100 });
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

  const allLogs = useMemo(
    () => logs
      ? (Object.entries(logs) as Array<[string, SpecRuntimeEventSummary[]]>)
          .flatMap(([group, events]) => events.map((event) => ({ group, event })))
      : [],
    [logs]
  );
  const deployment = overview?.deployment ?? strategy?.deployment ?? null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={strategy?.displayName ?? l('ML strategy details', 'ML 策略详情')}
      subtitle={deployment ? `Deployment #${deployment.deploymentId} · ${deployment.versionLabel} · ${deployment.status}` : undefined}
      size="xl"
      headerActions={
        <div className={styles.headerMeta}>
          <span className={styles.mlBadge}>ML</span>
          <span className={styles.shadowBadge}>{l('SHADOW only', '仅 SHADOW')}</span>
        </div>
      }
    >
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
              <div><span>{l('Research run', '研究运行')}</span><strong>{overview.researchRunId}</strong></div>
              <div><span>{l('Symbol', '标的')}</span><strong>{strategy?.symbol || deployment?.symbol || '—'}</strong></div>
            </div>
          </section>
          <section className={styles.card}>
            <div className={styles.eyebrow}>{l('SAFE DEPLOYMENT', '安全部署')}</div>
            <h3>{l('Container-isolated inference', '容器隔离推理')}</h3>
            <p>{l('The package is imported and deployed only through Spec Runtime. The initial mode is fixed to SHADOW.', '策略包只通过 Spec Runtime 导入和部署，初始模式固定为 SHADOW。')}</p>
            <div className={styles.statusLine}><span>{l('Runtime health', '运行时健康')}</span><strong>{overview.runtime.health}</strong></div>
          </section>
          <section className={`${styles.card} ${styles.fullWidth}`}>
            <div className={styles.eyebrow}>{l('AUTHORITY BOUNDARIES', '权限边界')}</div>
            <ul>{overview.authorityBoundaries.map((item) => <li key={item}>{item}</li>)}</ul>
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
              <div><span>Runtime</span><strong>{overview.runtime.runtimeId}</strong></div>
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
        performance ? (
          <div className={styles.metrics}>
            <div><span>Net P&L</span><strong>{formatNumber(performance.netPnl)}</strong></div>
            <div><span>{l('Realized', '已实现')}</span><strong>{formatNumber(performance.realizedPnl)}</strong></div>
            <div><span>{l('Trades', '交易数')}</span><strong>{formatNumber(performance.tradeCount, 0)}</strong></div>
            <div><span>{l('Win rate', '胜率')}</span><strong>{performance.winRate == null ? '—' : `${formatNumber(performance.winRate * 100, 1)}%`}</strong></div>
            <div><span>Sharpe</span><strong>{formatNumber(performance.sharpe)}</strong></div>
            <div><span>{l('Max drawdown', '最大回撤')}</span><strong>{formatNumber(performance.maxDrawdown)}</strong></div>
          </div>
        ) : <div className={styles.empty}>{loading ? l('Loading performance…', '正在加载绩效…') : l('No performance data.', '暂无绩效数据。')}</div>
      ) : null}

      {tab === 'decisions' ? (
        decisions?.length ? (
          <div className={styles.eventList}>{decisions.map((event) => (
            <article className={styles.event} key={event.id}>
              <div><strong>{event.eventName}</strong><span>{formatTime(event.occurredAt)}</span></div>
              <code>{JSON.stringify(event.payload)}</code>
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
              <div><span>{l('Source revision', '源码版本')}</span><strong>{overview.runtime.sourceRevision}</strong></div>
              <div><span>{l('Contract version', '契约版本')}</span><strong>{overview.runtime.contractVersion}</strong></div>
            </div>
          </section>
          <section className={styles.card}>
            <div className={styles.eyebrow}>{l('UPSTREAM STRATEGY', '上游策略')}</div>
            <pre>{overview.upstreamStrategy ? JSON.stringify(overview.upstreamStrategy, null, 2) : l('Direct model strategy; no upstream rule strategy.', '直接模型策略；没有上游规则策略。')}</pre>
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

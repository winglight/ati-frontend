import { useCallback, useEffect, useState } from 'react';
import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import layoutStyles from './PageLayout.module.css';
import styles from './AgentsPage.module.css';
import { useAppSelector } from '@store/hooks';
import {
  fetchAgents,
  fetchAgentRuns,
  fetchAgentSessions,
  type AgentActionRun,
  type AgentChatSession,
  type AgentDefinition
} from '@services/agentsApi';

const formatTimestamp = (value: string | null | undefined): string => {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
};

function AgentsPage() {
  const token = useAppSelector((state) => state.auth.token);
  const [items, setItems] = useState<AgentDefinition[]>([]);
  const [sessions, setSessions] = useState<AgentChatSession[]>([]);
  const [runs, setRuns] = useState<AgentActionRun[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [agents, sessionResponse, runResponse] = await Promise.all([
        fetchAgents(token),
        fetchAgentSessions(token),
        fetchAgentRuns(token)
      ]);
      setItems(agents.items ?? []);
      setSessions(sessionResponse.items ?? []);
      setRuns(runResponse.items ?? []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '加载 Agents 页面失败');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!token) {
    return <RouteError status={401} message="当前尚未登录，无法访问 Agents 页面。" />;
  }

  if (loading && items.length === 0 && sessions.length === 0 && runs.length === 0) {
    return <LoadingIndicator message="正在加载 Agents 页面..." />;
  }

  if (error && items.length === 0) {
    return <RouteError status={503} message={error} />;
  }

  return (
    <div className={layoutStyles.page}>
      <PageHeader
        title="Agents"
        description="Agents Service Phase 2 骨架：注册表、会话和 action runs。"
        actions={[
          {
            label: loading ? '刷新中...' : '刷新',
            variant: 'outline',
            onClick: () => void load(),
            disabled: loading
          }
        ]}
      />
      <div className={styles.pageContent}>
        {error ? <div className={styles.errorBanner}>{error}</div> : null}
        <section className={styles.hero}>
          <div className={styles.panel}>
            <h2 className={styles.panelTitle}>Phase 2 Delivery</h2>
            <p className={styles.muted}>当前页面直接读取 Agents Service 的注册信息、chat sessions 和 action runs，用于确认骨架已接通。</p>
          </div>
          <div className={styles.metricGrid}>
            <div className={styles.metricCard}>
              <span className={styles.metricLabel}>Registered Agents</span>
              <span className={styles.metricValue}>{items.length}</span>
            </div>
            <div className={styles.metricCard}>
              <span className={styles.metricLabel}>Chat Sessions</span>
              <span className={styles.metricValue}>{sessions.length}</span>
            </div>
            <div className={styles.metricCard}>
              <span className={styles.metricLabel}>Action Runs</span>
              <span className={styles.metricValue}>{runs.length}</span>
            </div>
          </div>
        </section>

        <section className={styles.section}>
          <div className={styles.cardGrid}>
            {items.map((item) => (
              <article key={item.agentId} className={styles.agentCard}>
                <div className={styles.cardHeader}>
                  <div>
                    <h3 className={styles.panelTitle}>{item.name}</h3>
                    <p className={styles.muted}>{item.description}</p>
                  </div>
                  <span className={`${styles.badge} ${item.status === 'enabled' ? styles.badgeEnabled : styles.badgeDisabled}`}>
                    {item.status}
                  </span>
                </div>
                <div>
                  <strong>Capabilities</strong>
                  <div className={styles.tokenRow}>
                    {item.capabilities.map((capability) => (
                      <span key={capability} className={styles.token}>{capability}</span>
                    ))}
                  </div>
                </div>
                <div>
                  <strong>Examples</strong>
                  <div className={styles.tokenRow}>
                    {item.examples.map((example) => (
                      <span key={example} className={styles.token}>{example}</span>
                    ))}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.listPanel}>
          <h2 className={styles.panelTitle}>Recent Sessions</h2>
          {sessions.length === 0 ? (
            <div className={styles.empty}>当前还没有 chat session。</div>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Session</th>
                  <th>Agent</th>
                  <th>State</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {sessions.slice(0, 10).map((item) => (
                  <tr key={item.sessionId}>
                    <td>{item.title}</td>
                    <td>{item.agentId}</td>
                    <td>{item.state}</td>
                    <td>{formatTimestamp(item.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className={styles.listPanel}>
          <h2 className={styles.panelTitle}>Recent Runs</h2>
          {runs.length === 0 ? (
            <div className={styles.empty}>当前还没有 action run。</div>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Action</th>
                  <th>Status</th>
                  <th>Progress</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {runs.slice(0, 10).map((item) => (
                  <tr key={item.runId}>
                    <td>{item.runId}</td>
                    <td>{item.actionId}</td>
                    <td>{item.status}</td>
                    <td>{item.progress}%</td>
                    <td>{formatTimestamp(item.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}

export default AgentsPage;

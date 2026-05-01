import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  appendAgentMessage,
  createAgentSession,
  fetchAgents,
  fetchAgentRuns,
  subscribeAgentRunEvents,
  subscribeAgentSessionEvents,
  type AgentActionRun,
  type AgentArtifact,
  type AgentChatSession,
  type AgentDefinition,
  type AgentUiAction
} from '@services/agentsApi';
import { useAppSelector } from '@store/hooks';
import styles from './EmbeddedAgentsPanel.module.css';

interface EmbeddedAgentsPanelProps {
  preferredAgentId?: string;
  defaultSessionTitle?: string;
  introText?: string;
  compact?: boolean;
}

const formatJson = (value: unknown): string => {
  try {
    return JSON.stringify(value ?? null, null, 2);
  } catch {
    return String(value ?? '');
  }
};

const formatArtifactContent = (artifact: AgentArtifact): string => {
  if (typeof artifact.content === 'string') {
    return artifact.content;
  }
  return formatJson(artifact.content);
};

const formatDuration = (valueMs: number | null | undefined): string => {
  if (!valueMs || valueMs <= 0) {
    return '0s';
  }
  const totalSeconds = Math.max(1, Math.round(valueMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes <= 0) {
    return `${seconds}s`;
  }
  return `${minutes}m ${seconds}s`;
};

const resolveElapsedMs = (run: AgentActionRun | null, nowMs: number): number | null => {
  if (!run?.startedAt) {
    return null;
  }
  const started = Date.parse(run.startedAt);
  if (Number.isNaN(started)) {
    return null;
  }
  const ended = run.finishedAt ? Date.parse(run.finishedAt) : nowMs;
  if (Number.isNaN(ended)) {
    return null;
  }
  return Math.max(0, ended - started);
};

function EmbeddedAgentsPanel({
  preferredAgentId,
  defaultSessionTitle = 'Agents Chat',
  introText,
  compact = false
}: EmbeddedAgentsPanelProps) {
  const token = useAppSelector((state) => state.auth.token);
  const [agents, setAgents] = useState<AgentDefinition[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState(preferredAgentId ?? '');
  const [session, setSession] = useState<AgentChatSession | null>(null);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [latestRun, setLatestRun] = useState<AgentActionRun | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const messageListRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!preferredAgentId) {
      return;
    }
    setSelectedAgentId((current) => current || preferredAgentId);
  }, [preferredAgentId]);

  useEffect(() => {
    if (!token) {
      setAgents([]);
      setSession(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const response = await fetchAgents(token);
        if (cancelled) {
          return;
        }
        const items = response.items ?? [];
        setAgents(items);
        setSelectedAgentId((current) => {
          if (preferredAgentId && items.some((item) => item.agentId === preferredAgentId)) {
            return preferredAgentId;
          }
          if (current && items.some((item) => item.agentId === current)) {
            return current;
          }
          return items[0]?.agentId ?? '';
        });
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : '加载 Agents 失败');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [preferredAgentId, token]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!token || !session?.sessionId) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetchAgentRuns(token);
        if (cancelled) {
          return;
        }
        const matched = (response.items ?? [])
          .filter((item) => item.sessionId === session.sessionId)
          .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
        setLatestRun(matched[0] ?? null);
      } catch {
        // Ignore initial run hydration errors and wait for realtime updates.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session?.sessionId, token]);

  useEffect(() => {
    if (!token || !session?.sessionId) {
      return;
    }
    const subscription = subscribeAgentSessionEvents({
      tokenProvider: () => token,
      sessionId: session.sessionId,
      onEvent: (event) => {
        setSession(event.session);
      },
      onError: (subscriptionError) => {
        setError(subscriptionError.message);
      }
    });
    return () => {
      subscription.dispose();
    };
  }, [session?.sessionId, token]);

  useEffect(() => {
    if (!token || !session?.sessionId) {
      return;
    }
    const subscription = subscribeAgentRunEvents({
      tokenProvider: () => token,
      sessionId: session.sessionId,
      onEvent: (event) => {
        setLatestRun(event.run);
      },
      onError: (subscriptionError) => {
        setError(subscriptionError.message);
      }
    });
    return () => {
      subscription.dispose();
    };
  }, [session?.sessionId, token]);

  useEffect(() => {
    if (!messageListRef.current) {
      return;
    }
    messageListRef.current.scrollTop = messageListRef.current.scrollHeight;
  }, [session?.messages.length]);

  const selectedAgent = useMemo(
    () => agents.find((item) => item.agentId === selectedAgentId) ?? null,
    [agents, selectedAgentId]
  );

  const ensureSession = useCallback(async (): Promise<AgentChatSession> => {
    if (!token) {
      throw new Error('当前尚未登录，无法创建 Agent 会话。');
    }
    if (session) {
      return session;
    }
    if (!selectedAgentId) {
      throw new Error('当前没有可用的 Agent。');
    }
    const created = await createAgentSession(token, {
      agentId: selectedAgentId,
      title: defaultSessionTitle
    });
    setSession(created);
    return created;
  }, [defaultSessionTitle, selectedAgentId, session, token]);

  const sendCommand = useCallback(async (command: string) => {
    if (!token || !command.trim()) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const currentSession = await ensureSession();
      const updated = await appendAgentMessage(token, currentSession.sessionId, {
        role: 'user',
        content: command.trim()
      });
      setSession(updated);
      setInput('');
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : '发送消息失败');
    } finally {
      setBusy(false);
    }
  }, [ensureSession, token]);

  const handleSend = useCallback(async () => {
    if (!input.trim()) {
      return;
    }
    await sendCommand(input);
  }, [input, sendCommand]);

  const handleActionClick = useCallback(async (action: AgentUiAction) => {
    await sendCommand(action.command);
  }, [sendCommand]);

  const elapsedMs = useMemo(() => resolveElapsedMs(latestRun, nowMs), [latestRun, nowMs]);

  return (
    <div className={`${styles.panel} ${compact ? styles.compact : ''}`}>
      <div className={styles.header}>
        <div>
          <h3 className={styles.title}>Agents</h3>
          <p className={styles.subtitle}>
            {introText ?? '通过自然语言和 `/` 命令与 Agent 交互；写入类操作会先要求确认。'}
          </p>
        </div>
        <label className={styles.agentPicker}>
          <span>Agent</span>
          <select
            className={styles.select}
            value={selectedAgentId}
            onChange={(event) => setSelectedAgentId(event.target.value)}
            disabled={loading || busy || Boolean(session)}
          >
            {agents.map((agent) => (
              <option key={agent.agentId} value={agent.agentId}>
                {agent.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {selectedAgent ? (
        <div className={styles.agentMeta}>
          <span>{selectedAgent.description}</span>
          <span>{selectedAgent.capabilities.join(' · ')}</span>
        </div>
      ) : null}
      {latestRun ? (
        <div className={styles.runCard}>
          <div className={styles.runHeader}>
            <strong>{latestRun.actionId}</strong>
            <span>{latestRun.status} · {latestRun.progress}%</span>
          </div>
          <div className={styles.progressTrack}>
            <div className={styles.progressFill} style={{ width: `${Math.max(0, Math.min(100, latestRun.progress))}%` }} />
          </div>
          <div className={styles.runMeta}>
            <span>已用 {formatDuration(elapsedMs)}</span>
            <span>预计 {formatDuration(latestRun.estimatedDurationMs ?? null)}</span>
          </div>
          {latestRun.error ? <div className={styles.runError}>{latestRun.error}</div> : null}
        </div>
      ) : null}
      {error ? <div className={styles.error}>{error}</div> : null}
      <div className={styles.body}>
        <div ref={messageListRef} className={styles.messages}>
          {session?.messages?.length ? (
            session.messages.map((message) => (
              <div
                key={message.messageId}
                className={`${styles.message} ${message.role === 'user' ? styles.messageUser : styles.messageAssistant}`}
              >
                <div className={styles.messageMeta}>
                  <strong>{message.role}</strong>
                  <span>{new Date(message.createdAt).toLocaleString()}</span>
                </div>
                <div className={styles.messageContent}>{message.content}</div>
                {message.actions?.length ? (
                  <div className={styles.actionRow}>
                    {message.actions.map((action) => (
                      <button
                        key={`${message.messageId}-${action.actionId}`}
                        type="button"
                        className={action.variant === 'primary' ? styles.primaryAction : styles.secondaryAction}
                        disabled={busy}
                        onClick={() => void handleActionClick(action)}
                        title={action.requiresConfirmation ? '该操作需要你显式确认' : undefined}
                      >
                        {action.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ))
          ) : (
            <div className={styles.empty}>
              还没有会话消息。可以直接描述需求，或输入 `/help`、`/examples`、`/generate_preset_yaml`。
            </div>
          )}
        </div>
        <div className={styles.sidebar}>
          <div className={styles.sidebarTitle}>Artifacts</div>
          {session?.artifacts?.length ? (
            session.artifacts.map((artifact) => (
              <div key={artifact.artifactId} className={styles.artifactCard}>
                <div className={styles.artifactHeader}>
                  <strong>{artifact.title}</strong>
                  <span>{artifact.type}</span>
                </div>
                <pre className={styles.artifactContent}>{formatArtifactContent(artifact)}</pre>
              </div>
            ))
          ) : (
            <div className={styles.empty}>生成结果会显示在这里。</div>
          )}
        </div>
      </div>
      <div className={styles.footer}>
        <textarea
          className={styles.input}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="描述策略需求，或输入 / 开头命令"
        />
        <div className={styles.footerActions}>
          <button type="button" className={styles.quickButton} disabled={busy} onClick={() => void sendCommand('/help')}>
            /help
          </button>
          <button type="button" className={styles.quickButton} disabled={busy} onClick={() => void sendCommand('/status')}>
            /status
          </button>
          <button type="button" className={styles.sendButton} disabled={busy || (!input.trim() && !session)} onClick={() => void handleSend()}>
            {busy ? '处理中...' : '发送'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default EmbeddedAgentsPanel;

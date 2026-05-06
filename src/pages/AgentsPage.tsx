import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import Modal from '@components/modals/Modal';
import layoutStyles from './PageLayout.module.css';
import styles from './AgentsPage.module.css';
import { useAppSelector } from '@store/hooks';
import {
  appendAgentMessage,
  createAgentSession,
  fetchAgent,
  fetchAgentExamples,
  fetchAgents,
  fetchAgentRunEvents,
  fetchAgentRuns,
  fetchAgentSession,
  fetchAgentSessions,
  subscribeAgentRunEvents,
  subscribeAgentSessionEvents,
  type AgentActionRun,
  type AgentChatSession,
  type AgentDefinition,
  type AgentRunEvent
} from '@services/agentsApi';
import {
  createLlmProvider,
  deleteLlmProvider,
  fetchLlmProviders,
  fetchLlmLogs,
  fetchLlmTemplates,
  saveLlmProviders,
  saveLlmTemplates,
  testLlmHealth,
  updateLlmProvider,
  type LlmLogEntry,
  type LlmPromptTemplate,
  type LlmProviderConfig
} from '@services/llmApi';
import { fetchAuditEvents, type AuditEventItem } from '@services/auditService';

type SectionKey = 'overview' | 'agent' | 'chat' | 'providers' | 'prompts' | 'runs' | 'audit';

const CHAT_ACTION_OPTIONS = [
  {
    id: 'generate_strategy_intent',
    label: 'Generate Strategy Intent',
    description: '将自然语言策略需求解析成结构化 StrategyIntent JSON。'
  },
  {
    id: 'generate_preset_yaml',
    label: 'Generate Preset YAML',
    description: '生成 preset YAML，并交给后续校验/导入链路。'
  },
  {
    id: 'create_workflow_from_preset',
    label: 'Create Workflow From Preset',
    description: '把当前 preset 转换成 Strategy Studio workflow 实例。'
  }
] as const;

const CHAT_COMMANDS = [
  { command: '/agents', description: '列出当前可用 agent' },
  { command: '/help', description: '展示当前 agent 用法' },
  { command: '/examples', description: '展示示例策略需求' },
  { command: '/status', description: '展示当前 session 运行状态' },
  { command: '/artifacts', description: '展示当前 session artifacts' },
  { command: '/cancel', description: '提示当前版本尚未接入取消动作' }
] as const;

const PROVIDER_TYPE_OPTIONS = [
  { value: 'local_http', label: 'Web AI' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Claude' },
  { value: 'google_gemini', label: 'Gemini' },
  { value: 'ollama', label: 'Ollama' },
  { value: 'openai_compatible', label: 'OpenAI-compatible' }
] as const;

const DEFAULT_PROVIDER_FORM: LlmProviderConfig = {
  providerId: 'web-ai',
  provider: 'local_http',
  name: 'Web AI',
  enabled: true,
  url: '',
  baseUrl: '',
  token: '',
  model: 'gpt-4o-mini',
  timeout_seconds: 90,
  is_new_session: true
};

type ProviderModalMode = 'create' | 'edit';

const buildProviderIdentity = (providerType: string | undefined): Pick<LlmProviderConfig, 'name' | 'providerId'> => {
  const matched = PROVIDER_TYPE_OPTIONS.find((item) => item.value === providerType);
  const baseName = matched?.label ?? 'Provider';
  return {
    name: baseName,
    providerId: baseName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'provider'
  };
};

const formatTimestamp = (value?: string | null): string => {
  if (!value) {
    return '—';
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(parsed);
};

const formatJson = (value: unknown): string => {
  try {
    return JSON.stringify(value ?? {}, null, 2);
  } catch {
    return '{}';
  }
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
  const startedAtMs = Date.parse(run.startedAt);
  if (Number.isNaN(startedAtMs)) {
    return null;
  }
  const finishedAtMs = run.finishedAt ? Date.parse(run.finishedAt) : nowMs;
  if (Number.isNaN(finishedAtMs)) {
    return null;
  }
  return Math.max(0, finishedAtMs - startedAtMs);
};

const extractErrorMessage = (error: unknown, fallback: string): string => {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return fallback;
};

function AgentsPage() {
  const token = useAppSelector((state) => state.auth.token);
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams<{ agentId?: string; sessionId?: string }>();

  const [agents, setAgents] = useState<AgentDefinition[]>([]);
  const [sessions, setSessions] = useState<AgentChatSession[]>([]);
  const [runs, setRuns] = useState<AgentActionRun[]>([]);
  const [llmProviders, setLlmProviders] = useState<LlmProviderConfig[]>([]);
  const [activeProviderId, setActiveProviderId] = useState<string>('web-ai');
  const [llmTemplates, setLlmTemplates] = useState<LlmPromptTemplate[]>([]);
  const [llmLogs, setLlmLogs] = useState<LlmLogEntry[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventItem[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<AgentDefinition | null>(null);
  const [selectedAgentExamples, setSelectedAgentExamples] = useState<string[]>([]);
  const [selectedSession, setSelectedSession] = useState<AgentChatSession | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string>('');
  const [selectedRunEvents, setSelectedRunEvents] = useState<AgentRunEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [sessionTitle, setSessionTitle] = useState('');
  const [selectedAgentIdForChat, setSelectedAgentIdForChat] = useState('');
  const [selectedActionId, setSelectedActionId] = useState<string>(CHAT_ACTION_OPTIONS[0].id);
  const [commandPreview, setCommandPreview] = useState<string | null>(null);
  const [savingProviders, setSavingProviders] = useState(false);
  const [testingProviders, setTestingProviders] = useState(false);
  const [savingPrompts, setSavingPrompts] = useState(false);
  const [providerForm, setProviderForm] = useState<LlmProviderConfig>(DEFAULT_PROVIDER_FORM);
  const [providerModalOpen, setProviderModalOpen] = useState(false);
  const [providerModalMode, setProviderModalMode] = useState<ProviderModalMode>('create');
  const [providerUnderEditId, setProviderUnderEditId] = useState<string | null>(null);
  const [providerDeleteTarget, setProviderDeleteTarget] = useState<LlmProviderConfig | null>(null);
  const [selectedLlmLogId, setSelectedLlmLogId] = useState<string>('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const messageFeedRef = useRef<HTMLDivElement | null>(null);

  const section = useMemo<SectionKey>(() => {
    const pathname = location.pathname.replace(/\/$/, '');
    if (pathname === '/agents' || pathname === '') {
      return 'overview';
    }
    if (pathname === '/agents/chat' || pathname.startsWith('/agents/chat/')) {
      return 'chat';
    }
    if (pathname.startsWith('/agents/llm/providers')) {
      return 'providers';
    }
    if (pathname.startsWith('/agents/prompts')) {
      return 'prompts';
    }
    if (pathname.startsWith('/agents/runs')) {
      return 'runs';
    }
    if (pathname.startsWith('/agents/audit')) {
      return 'audit';
    }
    if (pathname.startsWith('/agents/')) {
      return 'agent';
    }
    return 'overview';
  }, [location.pathname]);

  const agentId = section === 'agent' ? params.agentId ?? '' : '';
  const sessionId = section === 'chat' ? params.sessionId ?? '' : '';

  const filteredAgentRuns = useMemo(
    () => (selectedAgent ? runs.filter((item) => item.agentId === selectedAgent.agentId) : []),
    [runs, selectedAgent]
  );
  const filteredSessionRuns = useMemo(
    () => (selectedSession ? runs.filter((item) => item.sessionId === selectedSession.sessionId) : []),
    [runs, selectedSession]
  );
  const filteredAuditEvents = useMemo(
    () => auditEvents.filter((item) => item.service === 'agents' || item.eventName.startsWith('agent.')),
    [auditEvents]
  );
  const filteredAgentLlmLogs = useMemo(
    () => llmLogs.filter((item) => item.module?.startsWith('agents_') || item.template_id?.startsWith('agents-')),
    [llmLogs]
  );
  const selectedRun = useMemo(
    () => runs.find((item) => item.runId === selectedRunId) ?? filteredSessionRuns[0] ?? filteredAgentRuns[0] ?? runs[0] ?? null,
    [filteredAgentRuns, filteredSessionRuns, runs, selectedRunId]
  );
  const selectedLlmLog = useMemo(
    () => filteredAgentLlmLogs.find((item) => item.id === selectedLlmLogId) ?? filteredAgentLlmLogs[0] ?? null,
    [filteredAgentLlmLogs, selectedLlmLogId]
  );
  const selectedRunElapsedMs = useMemo(() => resolveElapsedMs(selectedRun, nowMs), [nowMs, selectedRun]);
  const groupedTemplates = useMemo(() => {
    const groups = new Map<string, LlmPromptTemplate[]>();
    llmTemplates.forEach((item) => {
      const groupLabel = `${item.group?.trim() || 'default'} / ${item.module}`;
      const list = groups.get(groupLabel);
      if (list) {
        list.push(item);
      } else {
        groups.set(groupLabel, [item]);
      }
    });
    return Array.from(groups.entries())
      .sort(([left], [right]) => left.localeCompare(right, 'zh-CN'))
      .map(([label, items]) => ({
        label,
        items: items.slice().sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'))
      }));
  }, [llmTemplates]);
  const activeProvider = useMemo(
    () =>
      llmProviders.find((item) => item.providerId === activeProviderId) ??
      null,
    [activeProviderId, llmProviders]
  );

  const refreshCore = useCallback(async () => {
    if (!token) {
      return;
    }
    const [agentResponse, sessionResponse, runResponse] = await Promise.all([
      fetchAgents(token),
      fetchAgentSessions(token),
      fetchAgentRuns(token)
    ]);
    setAgents(agentResponse.items ?? []);
    setSessions(sessionResponse.items ?? []);
    setRuns(runResponse.items ?? []);
    setSelectedAgentIdForChat((previous) => previous || agentResponse.items?.[0]?.agentId || '');
  }, [token]);

  const refreshOptional = useCallback(async () => {
    if (!token) {
      return;
    }
    const [providerResponse, templateResponse, logResponse, auditResponse] = await Promise.all([
      fetchLlmProviders(token),
      fetchLlmTemplates(token),
      fetchLlmLogs(token, { limit: 30 }),
      fetchAuditEvents(token, { limit: 30 })
    ]);
    const providers = providerResponse.providers ?? [];
    const nextActiveProviderId =
      providerResponse.activeProviderId ?? providers[0]?.providerId ?? DEFAULT_PROVIDER_FORM.providerId ?? 'web-ai';
    setLlmProviders(providers);
    setActiveProviderId(nextActiveProviderId);
    setLlmTemplates(templateResponse.templates ?? []);
    setLlmLogs(logResponse.items ?? []);
    setAuditEvents(auditResponse);
  }, [token]);

  const refreshPage = useCallback(async () => {
    if (!token) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await Promise.all([refreshCore(), refreshOptional()]);
    } catch (loadError) {
      setError(extractErrorMessage(loadError, '加载 Agents 页面失败'));
    } finally {
      setLoading(false);
    }
  }, [refreshCore, refreshOptional, token]);

  useEffect(() => {
    void refreshPage();
  }, [refreshPage]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!token || section !== 'agent' || !agentId) {
      setSelectedAgent(null);
      setSelectedAgentExamples([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [agent, exampleResponse] = await Promise.all([
          fetchAgent(token, agentId),
          fetchAgentExamples(token, agentId)
        ]);
        if (!cancelled) {
          setSelectedAgent(agent);
          setSelectedAgentExamples(exampleResponse.examples ?? []);
        }
      } catch (agentError) {
        if (!cancelled) {
          setError(extractErrorMessage(agentError, '加载 Agent 详情失败'));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [agentId, section, token]);

  useEffect(() => {
    if (!token || section !== 'chat' || !sessionId) {
      setSelectedSession(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const session = await fetchAgentSession(token, sessionId);
        if (!cancelled) {
          setSelectedSession(session);
          setSelectedAgentIdForChat(session.agentId);
        }
      } catch (sessionError) {
        if (!cancelled) {
          setError(extractErrorMessage(sessionError, '加载 Chat Session 失败'));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [section, sessionId, token]);

  useEffect(() => {
    if (!token || !selectedRun?.runId) {
      setSelectedRunEvents([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetchAgentRunEvents(token, selectedRun.runId);
        if (!cancelled) {
          setSelectedRunEvents(response.items ?? []);
        }
      } catch {
        if (!cancelled) {
          setSelectedRunEvents([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedRun?.runId, token]);

  useEffect(() => {
    if (!token) {
      return;
    }
    const sessionSubscription = subscribeAgentSessionEvents({
      tokenProvider: () => token,
      onEvent: (event) => {
        setSessions((current) => {
          const next = [...current];
          const index = next.findIndex((item) => item.sessionId === event.sessionId);
          if (index >= 0) {
            next[index] = event.session;
          } else {
            next.unshift(event.session);
          }
          return next;
        });
        setSelectedSession((current) => (current?.sessionId === event.sessionId ? event.session : current));
      },
      onError: (subscriptionError) => {
        setError(subscriptionError.message);
      }
    });
    const runSubscription = subscribeAgentRunEvents({
      tokenProvider: () => token,
      onEvent: (event) => {
        setRuns((current) => {
          const next = [...current];
          const index = next.findIndex((item) => item.runId === event.runId);
          if (index >= 0) {
            next[index] = event.run;
          } else {
            next.unshift(event.run);
          }
          next.sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
          return next;
        });
        if (event.event && event.runId === selectedRun?.runId) {
          setSelectedRunEvents((current) => {
            if (current.some((item) => item.eventId === event.event?.eventId)) {
              return current;
            }
            return [...current, event.event as AgentRunEvent];
          });
        }
      },
      onError: (subscriptionError) => {
        setError(subscriptionError.message);
      }
    });
    return () => {
      sessionSubscription.dispose();
      runSubscription.dispose();
    };
  }, [selectedRun?.runId, token]);

  useEffect(() => {
    if (!messageFeedRef.current) {
      return;
    }
    messageFeedRef.current.scrollTop = messageFeedRef.current.scrollHeight;
  }, [selectedSession?.messages.length]);

  const handleCreateSession = useCallback(async () => {
    if (!token || !selectedAgentIdForChat) {
      setError('请先选择一个 Agent。');
      return;
    }
    try {
      setError(null);
      const session = await createAgentSession(token, {
        agentId: selectedAgentIdForChat,
        title: sessionTitle.trim() || undefined
      });
      setMessage('已创建新的 chat session。');
      setSessionTitle('');
      await refreshCore();
      navigate(`/agents/chat/${session.sessionId}`);
    } catch (sessionError) {
      setError(extractErrorMessage(sessionError, '创建 chat session 失败'));
    }
  }, [navigate, refreshCore, selectedAgentIdForChat, sessionTitle, token]);

  const handleSendMessage = useCallback(async () => {
    if (!token || !selectedSession || !chatInput.trim()) {
      return;
    }
    const text = chatInput.trim();
    const normalized = text.toLowerCase();
    const currentAgent = agents.find((item) => item.agentId === selectedSession.agentId) ?? null;

    if (normalized.startsWith('/')) {
      if (normalized === '/agents') {
        setCommandPreview(agents.map((item) => `${item.agentId}: ${item.name}`).join('\n'));
      } else if (normalized === '/help') {
        setCommandPreview(currentAgent ? `${currentAgent.name}\n${currentAgent.description}` : '当前 session 未绑定 agent。');
      } else if (normalized === '/examples') {
        setCommandPreview((currentAgent?.examples ?? []).join('\n') || '当前 agent 没有示例。');
      } else if (normalized === '/status') {
        const latestRun = filteredSessionRuns[0];
        setCommandPreview(
          latestRun
            ? `run=${latestRun.runId}\nstatus=${latestRun.status}\nprogress=${latestRun.progress}%`
            : '当前 session 还没有 run。'
        );
      } else if (normalized === '/artifacts') {
        setCommandPreview(formatJson(selectedSession.artifacts ?? []));
      } else if (normalized === '/cancel') {
        setCommandPreview('当前后端骨架尚未提供 cancel action API。');
      } else {
        setCommandPreview(`未知命令：${text}`);
      }
      setChatInput('');
      return;
    }

    try {
      setError(null);
      const session = await appendAgentMessage(token, selectedSession.sessionId, {
        role: 'user',
        content: text
      });
      setSelectedSession(session);
      setChatInput('');
      setMessage('消息已发送到 Agent 会话，系统会异步刷新回复、Artifacts 和运行进度。');
      await refreshCore();
    } catch (messageError) {
      setError(extractErrorMessage(messageError, '发送消息失败'));
    }
  }, [agents, chatInput, filteredSessionRuns, refreshCore, selectedSession, token]);

  const handleTriggerAction = useCallback(async () => {
    if (!token || !selectedSession || !selectedActionId) {
      return;
    }
    try {
      setError(null);
      const command = `/${selectedActionId}`;
      const session = await appendAgentMessage(token, selectedSession.sessionId, {
        role: 'user',
        content: command
      });
      setSelectedSession(session);
      setMessage(
        selectedActionId === 'create_workflow_from_preset'
          ? '已发送写入确认请求，请在对话中继续确认。'
          : `已发送命令：${command}。`
      );
      await refreshCore();
    } catch (actionError) {
      setError(extractErrorMessage(actionError, '触发 Agent action 失败'));
    }
  }, [refreshCore, selectedActionId, selectedSession, token]);

  const normalizeProviderDraft = useCallback((draft: LlmProviderConfig, lockedProviderId?: string | null): LlmProviderConfig => {
    const normalizedProviderId =
      lockedProviderId?.trim() ||
      draft.providerId?.trim() ||
      draft.name?.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') ||
      'provider';
    const baseUrl = draft.baseUrl?.trim() || draft.url.trim();
    return {
      ...draft,
      providerId: normalizedProviderId,
      name: draft.name?.trim() || normalizedProviderId,
      provider: draft.provider?.trim() || 'local_http',
      enabled: draft.enabled ?? true,
      url: baseUrl,
      baseUrl,
      model: draft.model.trim() || 'gpt-4o-mini',
      timeout_seconds: Math.max(1, Number(draft.timeout_seconds) || 90),
      is_new_session: Boolean(draft.is_new_session)
    };
  }, []);

  const hydrateProviderForm = useCallback((provider: LlmProviderConfig | null | undefined) => {
    if (!provider) {
      return DEFAULT_PROVIDER_FORM;
    }
    return {
      ...DEFAULT_PROVIDER_FORM,
      ...provider,
      baseUrl: provider.baseUrl ?? provider.url
    };
  }, []);

  const handleSaveProviders = useCallback(async () => {
    if (!token) {
      return;
    }
    setSavingProviders(true);
    try {
      const originalProviderId = providerModalMode === 'edit' ? providerUnderEditId : null;
      const shouldLockProviderId =
        providerModalMode === 'edit' && Boolean(originalProviderId) && providerForm.providerId === originalProviderId;
      const payload = normalizeProviderDraft(providerForm, shouldLockProviderId ? originalProviderId : null);
      if (providerModalMode === 'edit' && originalProviderId && payload.providerId === originalProviderId) {
        await updateLlmProvider(token, originalProviderId, payload);
      } else if (providerModalMode === 'edit' && originalProviderId) {
        const providers = [...llmProviders.filter((item) => item.providerId !== originalProviderId), payload];
        const nextActiveProviderId = activeProviderId === originalProviderId ? payload.providerId : activeProviderId;
        await saveLlmProviders(token, {
          providers,
          activeProviderId: nextActiveProviderId
        });
      } else {
        await createLlmProvider(token, payload);
      }
      const providerResponse = await fetchLlmProviders(token);
      setLlmProviders(providerResponse.providers ?? []);
      setActiveProviderId(providerResponse.activeProviderId ?? payload.providerId ?? activeProviderId);
      setProviderModalOpen(false);
      setProviderUnderEditId(null);
      setProviderForm(DEFAULT_PROVIDER_FORM);
      setMessage(providerModalMode === 'edit' ? 'LLM Provider 已更新。' : 'LLM Provider 已创建。');
    } catch (providerError) {
      setError(extractErrorMessage(providerError, providerModalMode === 'edit' ? '更新 LLM Provider 失败' : '创建 LLM Provider 失败'));
    } finally {
      setSavingProviders(false);
    }
  }, [activeProviderId, llmProviders, normalizeProviderDraft, providerForm, providerModalMode, providerUnderEditId, token]);

  const handleTestProviders = useCallback(async () => {
    if (!token) {
      return;
    }
    setTestingProviders(true);
    try {
      const response = await testLlmHealth(token, {
        url: providerForm.baseUrl?.trim() || providerForm.url,
        baseUrl: providerForm.baseUrl?.trim() || providerForm.url,
        token: providerForm.token,
        timeout_seconds: providerForm.timeout_seconds
      });
      setMessage(response.ok ? 'Provider 连通性检查通过。' : `Provider 连通性检查失败：${response.message ?? 'unknown error'}`);
    } catch (providerError) {
      setError(extractErrorMessage(providerError, '测试 LLM Provider 失败'));
    } finally {
      setTestingProviders(false);
    }
  }, [providerForm, token]);

  const handleActivateProvider = useCallback(async (targetProviderId?: string | null) => {
    if (!token) {
      return;
    }
    setSavingProviders(true);
    try {
      const nextActiveProviderId = targetProviderId ?? providerUnderEditId ?? providerForm.providerId ?? activeProviderId;
      if (!nextActiveProviderId) {
        return;
      }
      const response = await saveLlmProviders(token, {
        providers: llmProviders,
        activeProviderId: nextActiveProviderId
      });
      setLlmProviders(response.providers ?? []);
      setActiveProviderId(response.activeProviderId ?? nextActiveProviderId);
      setMessage('当前 Provider 已切换。');
    } catch (providerError) {
      setError(extractErrorMessage(providerError, '切换当前 Provider 失败'));
    } finally {
      setSavingProviders(false);
    }
  }, [activeProviderId, llmProviders, providerForm.providerId, providerUnderEditId, token]);

  const handleCreateProviderDraft = useCallback(() => {
    const draftIndex = llmProviders.length + 1;
    const providerId = `provider-${draftIndex}`;
    setProviderForm({
      ...DEFAULT_PROVIDER_FORM,
      providerId,
      name: `Provider ${draftIndex}`
    });
    setProviderUnderEditId(null);
    setProviderModalMode('create');
    setProviderModalOpen(true);
  }, [llmProviders.length]);

  const handleEditProvider = useCallback(
    (provider: LlmProviderConfig) => {
      setProviderForm(hydrateProviderForm(provider));
      setProviderUnderEditId(provider.providerId ?? null);
      setProviderModalMode('edit');
      setProviderModalOpen(true);
    },
    [hydrateProviderForm]
  );

  const handleDeleteProvider = useCallback(async () => {
    if (!token || !providerDeleteTarget?.providerId) {
      return;
    }
    setSavingProviders(true);
    try {
      const response = await deleteLlmProvider(token, providerDeleteTarget.providerId);
      setLlmProviders(response.providers ?? []);
      setActiveProviderId(response.activeProviderId ?? response.providers?.[0]?.providerId ?? DEFAULT_PROVIDER_FORM.providerId ?? 'web-ai');
      setProviderDeleteTarget(null);
      setMessage(`Provider ${providerDeleteTarget.name ?? providerDeleteTarget.providerId} 已删除。`);
    } catch (providerError) {
      setError(extractErrorMessage(providerError, '删除 LLM Provider 失败'));
    } finally {
      setSavingProviders(false);
    }
  }, [providerDeleteTarget, token]);

  const handleCloseProviderModal = useCallback(() => {
    setProviderModalOpen(false);
    setProviderUnderEditId(null);
    setProviderForm(DEFAULT_PROVIDER_FORM);
  }, []);

  const handleSaveTemplates = useCallback(async () => {
    if (!token) {
      return;
    }
    setSavingPrompts(true);
    try {
      const response = await saveLlmTemplates(token, llmTemplates);
      setLlmTemplates(response.templates ?? []);
      setMessage('Prompt Templates 已保存。');
    } catch (templateError) {
      setError(extractErrorMessage(templateError, '保存 Prompt Templates 失败'));
    } finally {
      setSavingPrompts(false);
    }
  }, [llmTemplates, token]);

  const updateTemplateField = useCallback((templateId: string, key: keyof LlmPromptTemplate, value: unknown) => {
    setLlmTemplates((previous) =>
      previous.map((item) =>
        item.id === templateId
          ? {
              ...item,
              [key]: value
            }
          : item
      )
    );
  }, []);

  const navItems = [
    { key: 'overview', label: 'Agents', to: '/agents' },
    { key: 'chat', label: 'Chat', to: sessionId ? `/agents/chat/${sessionId}` : '/agents/chat' },
    { key: 'providers', label: 'LLM Providers', to: '/agents/llm/providers' },
    { key: 'prompts', label: 'Prompt Templates', to: '/agents/prompts' },
    { key: 'runs', label: 'Runs', to: '/agents/runs' },
    { key: 'audit', label: 'Audit', to: '/agents/audit' }
  ] as const;

  if (!token) {
    return <RouteError status={401} message="当前尚未登录，无法访问 Agents 页面。" />;
  }

  if (loading && agents.length === 0 && sessions.length === 0 && runs.length === 0) {
    return <LoadingIndicator message="正在加载 Agents 工作台..." />;
  }

  const renderOverview = () => (
    <>
      <section className={styles.hero}>
        <div className={styles.panel}>
          <h2 className={styles.panelTitle}>Agents Workbench</h2>
          <p className={styles.muted}>
            当前前端提供完整的 Agents 独立工作台入口：Agent 列表、Chat、LLM Providers、Prompt Templates、Runs、Audit。
          </p>
          <div className={styles.inlineActions}>
            {agents.slice(0, 3).map((item) => (
              <button key={item.agentId} type="button" className={styles.secondaryButton} onClick={() => navigate(`/agents/${item.agentId}`)}>
                {item.name}
              </button>
            ))}
            <button type="button" className={styles.primaryButton} onClick={() => navigate('/agents/llm/providers')}>
              打开 Provider 配置
            </button>
          </div>
        </div>
        <div className={styles.metricGrid}>
          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Registered Agents</span>
            <span className={styles.metricValue}>{agents.length}</span>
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
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Agents 列表</h2>
        </div>
        <div className={styles.cardGrid}>
          {agents.map((item) => (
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
                    <span key={capability} className={styles.token}>
                      {capability}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <strong>Examples</strong>
                <div className={styles.tokenRow}>
                  {item.examples.map((example) => (
                    <span key={example} className={styles.token}>
                      {example}
                    </span>
                  ))}
                </div>
              </div>
              <div className={styles.inlineActions}>
                <button type="button" className={styles.secondaryButton} onClick={() => navigate(`/agents/${item.agentId}`)}>
                  查看详情
                </button>
                <button type="button" className={styles.primaryButton} onClick={() => setSelectedAgentIdForChat(item.agentId)}>
                  设为 Chat Agent
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>
      <section className={styles.gridTwo}>
        <div className={styles.listPanel}>
          <h2 className={styles.panelTitle}>Recent Sessions</h2>
          {sessions.length === 0 ? (
            <div className={styles.empty}>当前还没有 chat session。</div>
          ) : (
            <div className={styles.listStack}>
              {sessions.slice(0, 6).map((item) => (
                <button key={item.sessionId} type="button" className={styles.listRow} onClick={() => navigate(`/agents/chat/${item.sessionId}`)}>
                  <strong>{item.title}</strong>
                  <span>{item.agentId}</span>
                  <span>{item.state}</span>
                  <span>{formatTimestamp(item.updatedAt)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className={styles.listPanel}>
          <h2 className={styles.panelTitle}>Recent Runs</h2>
          {runs.length === 0 ? (
            <div className={styles.empty}>当前还没有 action run。</div>
          ) : (
            <div className={styles.listStack}>
              {runs.slice(0, 6).map((item) => (
                <button key={item.runId} type="button" className={styles.listRow} onClick={() => navigate('/agents/runs')}>
                  <strong>{item.actionId}</strong>
                  <span>{item.status}</span>
                  <span>{item.progress}%</span>
                  <span>{formatTimestamp(item.updatedAt)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
    </>
  );

  const renderAgentDetail = () => {
    if (!selectedAgent) {
      return <div className={styles.empty}>未找到 Agent：{agentId}</div>;
    }
    return (
      <div className={styles.pageStack}>
        <section className={styles.panel}>
          <div className={styles.cardHeader}>
            <div>
              <h2 className={styles.panelTitle}>{selectedAgent.name}</h2>
              <p className={styles.muted}>{selectedAgent.description}</p>
            </div>
            <span className={`${styles.badge} ${selectedAgent.status === 'enabled' ? styles.badgeEnabled : styles.badgeDisabled}`}>
              {selectedAgent.status}
            </span>
          </div>
          <div className={styles.keyValueGrid}>
            <div className={styles.metricCard}>
              <span className={styles.metricLabel}>Agent ID</span>
              <span className={styles.metricValueSm}>{selectedAgent.agentId}</span>
            </div>
            <div className={styles.metricCard}>
              <span className={styles.metricLabel}>Updated</span>
              <span className={styles.metricValueSm}>{formatTimestamp(selectedAgent.updatedAt)}</span>
            </div>
            <div className={styles.metricCard}>
              <span className={styles.metricLabel}>Tool Permissions</span>
              <span className={styles.metricValueSm}>通过后端 capability 列表声明</span>
            </div>
          </div>
        </section>
        <section className={styles.gridTwo}>
          <div className={styles.listPanel}>
            <h3 className={styles.panelTitle}>Capabilities</h3>
            <div className={styles.tokenRow}>
              {selectedAgent.capabilities.map((capability) => (
                <span key={capability} className={styles.token}>
                  {capability}
                </span>
              ))}
            </div>
          </div>
          <div className={styles.listPanel}>
            <h3 className={styles.panelTitle}>Prompt Bindings / Examples</h3>
            <div className={styles.noteList}>
              {(selectedAgentExamples.length > 0 ? selectedAgentExamples : selectedAgent.examples).map((item) => (
                <div key={item} className={styles.noteItem}>
                  {item}
                </div>
              ))}
            </div>
          </div>
        </section>
        <section className={styles.listPanel}>
          <h3 className={styles.panelTitle}>Recent Runs</h3>
          {filteredAgentRuns.length === 0 ? (
            <div className={styles.empty}>当前 Agent 还没有 run。</div>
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
                {filteredAgentRuns.map((item) => (
                  <tr key={item.runId}>
                    <td>{item.runId}</td>
                    <td>{item.actionId}</td>
                    <td>{item.status}</td>
                    <td>
                      <div className={styles.progressCell}>
                        <div className={styles.progressTrack}>
                          <div className={styles.progressFill} style={{ width: `${item.progress}%` }} />
                        </div>
                        <span>{item.progress}%</span>
                      </div>
                    </td>
                    <td>{formatTimestamp(item.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    );
  };

  const renderChat = () => (
    <div className={styles.pageStack}>
      <section className={styles.gridTwo}>
        <div className={styles.panel}>
          <h2 className={styles.panelTitle}>Chat Workbench</h2>
          <div className={styles.formGrid}>
            <label className={styles.field}>
              <span>Agent</span>
              <select
                className={styles.select}
                value={selectedAgentIdForChat}
                onChange={(event) => setSelectedAgentIdForChat(event.target.value)}
              >
                <option value="">选择 Agent</option>
                {agents.map((item) => (
                  <option key={item.agentId} value={item.agentId}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              <span>New Session Title</span>
              <input className={styles.input} value={sessionTitle} onChange={(event) => setSessionTitle(event.target.value)} />
            </label>
          </div>
          <div className={styles.inlineActions}>
            <button type="button" className={styles.primaryButton} onClick={() => void handleCreateSession()}>
              创建 Session
            </button>
            {sessions.slice(0, 3).map((item) => (
              <button key={item.sessionId} type="button" className={styles.secondaryButton} onClick={() => navigate(`/agents/chat/${item.sessionId}`)}>
                {item.title}
              </button>
            ))}
          </div>
          <div className={styles.commandList}>
            {CHAT_COMMANDS.map((item) => (
              <button key={item.command} type="button" className={styles.commandChip} onClick={() => setChatInput(item.command)}>
                {item.command}
              </button>
            ))}
          </div>
        </div>
        <div className={styles.listPanel}>
          <h2 className={styles.panelTitle}>Action Confirmation</h2>
          <p className={styles.muted}>这里会统一通过 `/` 命令驱动 Agent；涉及写入的动作会先进入确认对话，再由用户显式确认。</p>
          <div className={styles.actionList}>
            {CHAT_ACTION_OPTIONS.map((item) => (
              <label key={item.id} className={styles.radioCard}>
                <input
                  type="radio"
                  checked={selectedActionId === item.id}
                  onChange={() => setSelectedActionId(item.id)}
                />
                <div>
                  <strong>{item.label}</strong>
                  <p>{item.description}</p>
                </div>
              </label>
            ))}
          </div>
          <button type="button" className={styles.primaryButton} disabled={!selectedSession} onClick={() => void handleTriggerAction()}>
            Confirm Action
          </button>
        </div>
      </section>
      <section className={styles.gridThree}>
        <div className={styles.listPanel}>
          <h3 className={styles.panelTitle}>Messages</h3>
          {selectedSession ? (
            <>
              <div ref={messageFeedRef} className={styles.messageFeed}>
                {selectedSession.messages.map((item) => (
                  <div key={item.messageId} className={styles.messageItem}>
                    <div className={styles.messageMeta}>
                      <strong>{item.role}</strong>
                      <span>{formatTimestamp(item.createdAt)}</span>
                    </div>
                    <div>{item.content}</div>
                  </div>
                ))}
              </div>
              <textarea className={styles.textarea} value={chatInput} onChange={(event) => setChatInput(event.target.value)} placeholder="输入策略需求，或输入 /help /examples /status ..." />
              <div className={styles.inlineActions}>
                <button type="button" className={styles.primaryButton} onClick={() => void handleSendMessage()}>
                  发送消息
                </button>
              </div>
            </>
          ) : (
            <div className={styles.empty}>请选择或创建一个 chat session。</div>
          )}
        </div>
        <div className={styles.listPanel}>
          <h3 className={styles.panelTitle}>Artifacts</h3>
          <pre className={styles.preBlock}>{formatJson(selectedSession?.artifacts ?? [])}</pre>
          {commandPreview ? (
            <>
              <h4 className={styles.subTitle}>Command Output</h4>
              <pre className={styles.preInline}>{commandPreview}</pre>
            </>
          ) : null}
        </div>
        <div className={styles.listPanel}>
          <h3 className={styles.panelTitle}>Run Progress Timeline</h3>
          {filteredSessionRuns.length === 0 ? (
            <div className={styles.empty}>当前 session 还没有 run。</div>
          ) : (
            <div className={styles.timeline}>
              {filteredSessionRuns.map((item) => (
                <button key={item.runId} type="button" className={styles.timelineItem} onClick={() => setSelectedRunId(item.runId)}>
                  <strong>{item.actionId}</strong>
                  <span>{item.status} · {item.progress}%</span>
                  <div className={styles.progressTrack}>
                    <div className={styles.progressFill} style={{ width: `${item.progress}%` }} />
                  </div>
                  <span>已用 {formatDuration(resolveElapsedMs(item, nowMs))}</span>
                  <span>预计 {formatDuration(item.estimatedDurationMs)}</span>
                  {item.error ? <span className={styles.inlineError}>{item.error}</span> : null}
                  <span>{formatTimestamp(item.updatedAt)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );

  const renderProviders = () => (
    <div className={styles.pageStack}>
      <section className={styles.panel}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.panelTitle}>LLM Providers</h2>
            <p className={styles.muted}>改为标准管理页：列表查看、弹窗新增/编辑、二次确认删除，当前生效的 Provider 单独高亮。</p>
          </div>
          <button type="button" className={styles.primaryButton} onClick={handleCreateProviderDraft}>
            新增 Provider
          </button>
        </div>
        <div className={styles.providerSummaryGrid}>
          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Active Provider</span>
            <span className={styles.metricValueSm}>{activeProvider?.name ?? '—'}</span>
          </div>
          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Configured</span>
            <span className={styles.metricValue}>{llmProviders.length}</span>
          </div>
          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Enabled</span>
            <span className={styles.metricValue}>{llmProviders.filter((item) => item.enabled !== false).length}</span>
          </div>
        </div>
      </section>
      <section className={styles.listPanel}>
        <h3 className={styles.panelTitle}>Configured Providers</h3>
        {llmProviders.length === 0 ? (
          <div className={styles.empty}>当前还没有 Provider。</div>
        ) : (
          <div className={styles.providerTableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Model</th>
                  <th>Base URL</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {llmProviders.map((item) => {
                  const isActive = item.providerId === activeProviderId;
                  return (
                    <tr key={item.providerId} className={isActive ? styles.activeProviderRow : undefined}>
                      <td>
                        <div className={styles.providerCellPrimary}>
                          <strong>{item.name}</strong>
                          <span className={styles.providerMeta}>{item.providerId}</span>
                        </div>
                      </td>
                      <td>{item.provider}</td>
                      <td>{item.model}</td>
                      <td className={styles.providerUrlCell}>{item.baseUrl ?? item.url ?? '—'}</td>
                      <td>
                        <span className={`${styles.badge} ${item.enabled === false ? styles.badgeDisabled : styles.badgeEnabled}`}>
                          {isActive ? 'Active' : item.enabled === false ? 'Disabled' : 'Configured'}
                        </span>
                      </td>
                      <td>
                        <div className={styles.providerRowActions}>
                          <button
                            type="button"
                            className={styles.secondaryButton}
                            disabled={savingProviders || isActive}
                            onClick={() => void handleActivateProvider(item.providerId ?? null)}
                          >
                            设为当前
                          </button>
                          <button type="button" className={styles.secondaryButton} onClick={() => handleEditProvider(item)}>
                            编辑
                          </button>
                          <button type="button" className={styles.secondaryButton} onClick={() => setProviderDeleteTarget(item)}>
                            删除
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className={styles.listPanel}>
        <h3 className={styles.panelTitle}>Recent LLM Logs</h3>
        {llmLogs.length === 0 ? (
          <div className={styles.empty}>当前还没有 LLM logs。</div>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Module</th>
                <th>Template</th>
                <th>Status</th>
                <th>Model</th>
                <th>Duration</th>
              </tr>
            </thead>
            <tbody>
              {llmLogs.slice(0, 10).map((item) => (
                <tr key={item.id}>
                  <td>{item.module}</td>
                  <td>{item.template_id ?? '—'}</td>
                  <td>{item.status}</td>
                  <td>{item.model ?? '—'}</td>
                  <td>{item.duration_ms ? `${item.duration_ms} ms` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <Modal
        open={providerModalOpen}
        onClose={handleCloseProviderModal}
        title={providerModalMode === 'edit' ? '编辑 LLM Provider' : '新增 LLM Provider'}
        subtitle={providerModalMode === 'edit' ? '修改现有 Provider 配置，不会自动切换为当前生效 Provider。' : '创建一个新的 LLM Provider，保存后会出现在配置列表中。'}
        size="md"
      >
        <div className={styles.formGrid}>
          <label className={styles.field}>
            <span>Provider Type</span>
            <select
              className={styles.select}
              value={providerForm.provider ?? 'local_http'}
              onChange={(event) =>
                setProviderForm((prev) => {
                  const nextIdentity = buildProviderIdentity(event.target.value);
                  return {
                    ...prev,
                    provider: event.target.value,
                    name: nextIdentity.name,
                    providerId: nextIdentity.providerId
                  };
                })
              }
            >
              {PROVIDER_TYPE_OPTIONS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>Provider Name</span>
            <input
              className={styles.input}
              value={providerForm.name ?? ''}
              onChange={(event) => setProviderForm((prev) => ({ ...prev, name: event.target.value }))}
            />
          </label>
          <label className={styles.field}>
            <span>Provider ID</span>
            <input
              className={styles.input}
              value={providerForm.providerId ?? ''}
              onChange={(event) => setProviderForm((prev) => ({ ...prev, providerId: event.target.value }))}
            />
          </label>
          <label className={styles.field}>
            <span>Base URL</span>
            <input
              className={styles.input}
              value={providerForm.baseUrl ?? providerForm.url}
              onChange={(event) => setProviderForm((prev) => ({ ...prev, baseUrl: event.target.value, url: event.target.value }))}
            />
          </label>
          <label className={styles.field}>
            <span>Model</span>
            <input className={styles.input} value={providerForm.model} onChange={(event) => setProviderForm((prev) => ({ ...prev, model: event.target.value }))} />
          </label>
          <label className={styles.field}>
            <span>Timeout Seconds</span>
            <input
              className={styles.input}
              type="number"
              value={providerForm.timeout_seconds}
              onChange={(event) => setProviderForm((prev) => ({ ...prev, timeout_seconds: Number(event.target.value) || 90 }))}
            />
          </label>
          <label className={`${styles.field} ${styles.fieldSpanTwo}`}>
            <span>Token</span>
            <input className={styles.input} value={providerForm.token} onChange={(event) => setProviderForm((prev) => ({ ...prev, token: event.target.value }))} />
          </label>
          <label className={styles.checkboxField}>
            <input
              type="checkbox"
              checked={providerForm.enabled ?? true}
              onChange={(event) => setProviderForm((prev) => ({ ...prev, enabled: event.target.checked }))}
            />
            <span>Enabled</span>
          </label>
          <label className={styles.checkboxField}>
            <input
              type="checkbox"
              checked={providerForm.is_new_session}
              onChange={(event) => setProviderForm((prev) => ({ ...prev, is_new_session: event.target.checked }))}
            />
            <span>Use new session</span>
          </label>
        </div>
        <div className={styles.inlineActions}>
          <button type="button" className={styles.secondaryButton} onClick={handleCloseProviderModal}>
            取消
          </button>
          {providerModalMode === 'edit' && providerUnderEditId && providerUnderEditId !== activeProviderId ? (
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={savingProviders}
              onClick={() => void handleActivateProvider(providerUnderEditId)}
            >
              设为当前 Provider
            </button>
          ) : null}
          <button type="button" className={styles.secondaryButton} disabled={testingProviders} onClick={() => void handleTestProviders()}>
            {testingProviders ? '测试中...' : '测试连接'}
          </button>
          <button type="button" className={styles.primaryButton} disabled={savingProviders} onClick={() => void handleSaveProviders()}>
            {savingProviders ? '保存中...' : providerModalMode === 'edit' ? '保存修改' : '创建 Provider'}
          </button>
        </div>
      </Modal>
      <Modal
        open={providerDeleteTarget !== null}
        onClose={() => setProviderDeleteTarget(null)}
        title="删除 LLM Provider"
        subtitle="删除后会立即从 Provider 列表中移除；如果删除的是当前生效 Provider，系统会自动切到下一个可用 Provider。"
        size="md"
      >
        <div className={styles.confirmBody}>
          <strong>{providerDeleteTarget?.name ?? providerDeleteTarget?.providerId}</strong>
          <p className={styles.muted}>Provider ID: {providerDeleteTarget?.providerId ?? '—'}</p>
          <p className={styles.muted}>此操作不可撤销。</p>
        </div>
        <div className={styles.inlineActions}>
          <button type="button" className={styles.secondaryButton} onClick={() => setProviderDeleteTarget(null)}>
            取消
          </button>
          <button type="button" className={styles.primaryButton} disabled={savingProviders} onClick={() => void handleDeleteProvider()}>
            {savingProviders ? '删除中...' : '确认删除'}
          </button>
        </div>
      </Modal>
    </div>
  );

  const renderPrompts = () => (
    <div className={styles.pageStack}>
      <section className={styles.pageStack}>
        <div className={styles.listPanel}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.panelTitle}>Prompt Templates</h2>
            <button type="button" className={styles.primaryButton} disabled={savingPrompts} onClick={() => void handleSaveTemplates()}>
              {savingPrompts ? '保存中...' : '保存 Templates'}
            </button>
          </div>
          <div className={styles.templateList}>
            {groupedTemplates.map((group) => (
              <section key={group.label} className={styles.stack}>
                <div className={styles.noteItem}>
                  <strong>{group.label}</strong>
                  <div className={styles.muted}>{group.items.length} 个模板</div>
                </div>
                {group.items.map((item) => (
                  <article key={item.id} className={styles.templateCard}>
                    <div className={styles.cardHeader}>
                      <div>
                        <strong>{item.name}</strong>
                        <div className={styles.muted}>{item.module} · {item.id}</div>
                      </div>
                      <label className={styles.checkboxField}>
                        <input type="checkbox" checked={item.enabled} onChange={(event) => updateTemplateField(item.id, 'enabled', event.target.checked)} />
                        <span>enabled</span>
                      </label>
                    </div>
                    <input className={styles.input} value={item.name} onChange={(event) => updateTemplateField(item.id, 'name', event.target.value)} />
                    <textarea className={styles.textarea} value={item.template} onChange={(event) => updateTemplateField(item.id, 'template', event.target.value)} />
                  </article>
                ))}
              </section>
            ))}
          </div>
        </div>
        <div className={styles.listPanel}>
          <h2 className={styles.panelTitle}>说明</h2>
          <div className={styles.noteItem}>
            <strong>已移除预览 / 试运行</strong>
            <div className={styles.muted}>
              该功能当前无法可靠填充变量，占位符缺失时只会改变标题而不会同步 payload，已按服务/模块分组保留模板编辑能力。
            </div>
          </div>
        </div>
      </section>
    </div>
  );

  const renderRuns = () => (
    <div className={styles.pageStack}>
      <section className={styles.gridTwo}>
        <div className={styles.listPanel}>
          <h2 className={styles.panelTitle}>Runs</h2>
          {runs.length === 0 ? (
            <div className={styles.empty}>当前还没有 run。</div>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Session</th>
                  <th>Agent</th>
                  <th>Status</th>
                  <th>Progress</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((item) => (
                  <tr key={item.runId} className={styles.clickableRow} onClick={() => setSelectedRunId(item.runId)}>
                    <td>{item.runId}</td>
                    <td>{item.sessionId}</td>
                    <td>{item.agentId}</td>
                    <td>{item.status}</td>
                    <td>
                      <div className={styles.progressCell}>
                        <div className={styles.progressTrack}>
                          <div className={styles.progressFill} style={{ width: `${item.progress}%` }} />
                        </div>
                        <span>{item.progress}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className={styles.listPanel}>
          <h2 className={styles.panelTitle}>Run Detail</h2>
          {selectedRun ? (
            <>
              <div className={styles.keyValueGrid}>
                <div className={styles.metricCard}>
                  <span className={styles.metricLabel}>Action</span>
                  <span className={styles.metricValueSm}>{selectedRun.actionId}</span>
                </div>
                <div className={styles.metricCard}>
                  <span className={styles.metricLabel}>Status</span>
                  <span className={styles.metricValueSm}>{selectedRun.status}</span>
                </div>
                <div className={styles.metricCard}>
                  <span className={styles.metricLabel}>Updated</span>
                  <span className={styles.metricValueSm}>{formatTimestamp(selectedRun.updatedAt)}</span>
                </div>
                <div className={styles.metricCard}>
                  <span className={styles.metricLabel}>Elapsed / ETA</span>
                  <span className={styles.metricValueSm}>
                    {formatDuration(selectedRunElapsedMs)} / {formatDuration(selectedRun.estimatedDurationMs)}
                  </span>
                </div>
              </div>
              <div className={styles.progressPanel}>
                <div className={styles.progressHeader}>
                  <strong>任务进度</strong>
                  <span>{selectedRun.progress}%</span>
                </div>
                <div className={styles.progressTrack}>
                  <div className={styles.progressFill} style={{ width: `${selectedRun.progress}%` }} />
                </div>
                {selectedRun.error ? <div className={styles.inlineError}>{selectedRun.error}</div> : null}
              </div>
              <div className={styles.timeline}>
                {selectedRun.steps.map((step) => (
                  <div key={step.stepId} className={styles.timelineItemStatic}>
                    <strong>{step.title}</strong>
                    <span>{step.status}</span>
                  </div>
                ))}
              </div>
              <h3 className={styles.subTitle}>Events</h3>
              <div className={styles.timeline}>
                {selectedRunEvents.map((event) => (
                  <div key={event.eventId} className={styles.timelineItemStatic}>
                    <strong>{event.kind}</strong>
                    <span>{event.message}</span>
                    <span>{formatTimestamp(event.createdAt)}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className={styles.empty}>请选择一个 run 查看详情。</div>
          )}
        </div>
      </section>
    </div>
  );

  const renderAudit = () => (
    <div className={styles.pageStack}>
      <section className={styles.gridTwo}>
        <div className={styles.listPanel}>
          <h2 className={styles.panelTitle}>AI Request / Response Logs</h2>
          <p className={styles.muted}>展示 Agents 相关的 LLM 调用日志，包括 request payload、response payload、耗时与错误。</p>
          {filteredAgentLlmLogs.length === 0 ? (
            <div className={styles.empty}>当前没有 Agents 相关的 AI 调用日志。</div>
          ) : (
            <div className={styles.timeline}>
              {filteredAgentLlmLogs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={styles.timelineItem}
                  onClick={() => setSelectedLlmLogId(item.id)}
                >
                  <strong>{item.module}</strong>
                  <span>{item.template_id ?? '—'}</span>
                  <span>{item.status} · {item.model ?? 'unknown model'}</span>
                  <span>{item.duration_ms ? `${item.duration_ms} ms` : '—'}</span>
                  <span>{formatTimestamp(item.timestamp)}</span>
                  {item.error ? <span className={styles.inlineError}>{item.error}</span> : null}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className={styles.listPanel}>
          <h2 className={styles.panelTitle}>Log Detail</h2>
          {selectedLlmLog ? (
            <div className={styles.pageStack}>
              <div className={styles.keyValueGrid}>
                <div className={styles.metricCard}>
                  <span className={styles.metricLabel}>Module</span>
                  <span className={styles.metricValueSm}>{selectedLlmLog.module}</span>
                </div>
                <div className={styles.metricCard}>
                  <span className={styles.metricLabel}>Status</span>
                  <span className={styles.metricValueSm}>{selectedLlmLog.status}</span>
                </div>
                <div className={styles.metricCard}>
                  <span className={styles.metricLabel}>Duration</span>
                  <span className={styles.metricValueSm}>{selectedLlmLog.duration_ms ? `${selectedLlmLog.duration_ms} ms` : '—'}</span>
                </div>
              </div>
              {selectedLlmLog.error ? <div className={styles.inlineError}>{selectedLlmLog.error}</div> : null}
              <h3 className={styles.subTitle}>Request</h3>
              <pre className={styles.preBlock}>{formatJson(selectedLlmLog.request_payload ?? {})}</pre>
              <h3 className={styles.subTitle}>Response</h3>
              <pre className={styles.preBlock}>{formatJson(selectedLlmLog.response_payload ?? {})}</pre>
            </div>
          ) : (
            <div className={styles.empty}>请选择一条 AI 调用日志查看详情。</div>
          )}
        </div>
      </section>
      <section className={styles.listPanel}>
        <h2 className={styles.panelTitle}>Agents Audit</h2>
        <p className={styles.muted}>使用统一 audit 事件流，并在前端过滤 `service=agents` 或 `event_name` 前缀为 `agent.` 的记录。</p>
        {filteredAuditEvents.length === 0 ? (
          <div className={styles.empty}>当前没有 agents audit 事件。</div>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Event</th>
                <th>Service</th>
                <th>Stage</th>
                <th>Correlation</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {filteredAuditEvents.map((item) => (
                <tr key={item.eventId}>
                  <td>{item.eventName}</td>
                  <td>{item.service}</td>
                  <td>{item.stage}</td>
                  <td>{item.correlationId ?? '—'}</td>
                  <td>{formatTimestamp(item.eventTime)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );

  return (
    <div className={layoutStyles.page}>
      <PageHeader
        title="Agents"
        description="独立 Agents 工作台：Agents、Chat、LLM Providers、Prompt Templates、Runs、Audit。"
        headerMeta={
          activeProvider ? <span className={styles.token}>{`Provider: ${activeProvider.name} · ${activeProvider.model}`}</span> : undefined
        }
        actions={[
          {
            label: loading ? '刷新中...' : '刷新',
            variant: 'outline',
            onClick: () => void refreshPage(),
            disabled: loading
          }
        ]}
      />
      <div className={styles.pageContent}>
        {error ? <div className={styles.errorBanner}>{error}</div> : null}
        {message ? <div className={styles.successBanner}>{message}</div> : null}
        <div className={styles.workspaceLayout}>
          <aside className={styles.sideRail}>
            <div className={styles.sideGroup}>
              <h3 className={styles.sideTitle}>Workspace</h3>
              <div className={styles.sideList}>
                {navItems.map((item) => (
                  <NavLink
                    key={item.key}
                    to={item.to}
                    className={({ isActive }) => `${styles.sideLink} ${isActive ? styles.sideLinkActive : ''}`}
                  >
                    {item.label}
                  </NavLink>
                ))}
              </div>
            </div>
            <div className={styles.sideGroup}>
              <h3 className={styles.sideTitle}>Available Agents</h3>
              <div className={styles.sideList}>
                {agents.map((item) => (
                  <button key={item.agentId} type="button" className={styles.sideButton} onClick={() => navigate(`/agents/${item.agentId}`)}>
                    {item.name}
                  </button>
                ))}
              </div>
            </div>
          </aside>
          <main className={styles.mainPanel}>
            {section === 'overview' ? renderOverview() : null}
            {section === 'agent' ? renderAgentDetail() : null}
            {section === 'chat' ? renderChat() : null}
            {section === 'providers' ? renderProviders() : null}
            {section === 'prompts' ? renderPrompts() : null}
            {section === 'runs' ? renderRuns() : null}
            {section === 'audit' ? renderAudit() : null}
          </main>
        </div>
      </div>
    </div>
  );
}

export default AgentsPage;

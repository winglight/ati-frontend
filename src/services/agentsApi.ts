import { resolveRequestUrl } from './config.js';
import { subscribeWebSocket, type WebSocketSubscription } from './websocketHub';

export interface AgentDefinition {
  agentId: string;
  name: string;
  description: string;
  status: 'enabled' | 'disabled';
  capabilities: string[];
  examples: string[];
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface AgentListResponse {
  items: AgentDefinition[];
  updatedAt?: string | null;
}

export interface AgentMessage {
  messageId: string;
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  createdAt: string;
  actions?: AgentUiAction[];
}

export interface AgentUiAction {
  actionId: string;
  label: string;
  command: string;
  requiresConfirmation?: boolean;
  variant?: 'primary' | 'secondary';
}

export interface AgentArtifact {
  artifactId: string;
  type: string;
  title: string;
  content?: unknown;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface AgentChatSession {
  sessionId: string;
  agentId: string;
  title: string;
  state: string;
  createdAt: string;
  updatedAt: string;
  artifacts?: AgentArtifact[];
  messages: AgentMessage[];
}

export interface AgentChatSessionListResponse {
  items: AgentChatSession[];
  updatedAt?: string | null;
}

export interface AgentChatSessionCreateRequest {
  agentId: string;
  title?: string | null;
  initialMessage?: string | null;
  context?: Record<string, unknown>;
}

export interface AgentActionRunStep {
  stepId: string;
  title: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
}

export interface AgentActionRun {
  runId: string;
  sessionId: string;
  agentId: string;
  actionId: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progress: number;
  steps: AgentActionRunStep[];
  createdAt: string;
  updatedAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  estimatedDurationMs?: number | null;
  error?: string | null;
}

export interface AgentRunListResponse {
  items: AgentActionRun[];
  updatedAt?: string | null;
}

export interface AgentRunEvent {
  eventId: string;
  runId: string;
  kind: string;
  message: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface AgentRunEventListResponse {
  items: AgentRunEvent[];
}

export interface AgentActionTriggerResponse {
  run: AgentActionRun;
}

export interface AgentSessionUpdateEvent {
  sessionId: string;
  agentId?: string;
  updatedAt?: string;
  session: AgentChatSession;
}

export interface AgentRunUpdateEvent {
  runId: string;
  sessionId: string;
  agentId?: string;
  updatedAt?: string;
  run: AgentActionRun;
  event?: AgentRunEvent | null;
}

class AgentsApiError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'AgentsApiError';
  }
}

const normaliseErrorText = (raw: string): string => {
  const text = raw.trim();
  if (!text) {
    return 'Agents request failed';
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object') {
      const detail = (parsed as { detail?: unknown }).detail;
      if (typeof detail === 'string' && detail.trim()) {
        return detail.trim();
      }
    }
  } catch {
    return text;
  }
  return text;
};

const requestJson = async <T>(path: string, token: string, init: RequestInit = {}): Promise<T> => {
  const response = await fetch(resolveRequestUrl(path), {
    ...init,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {})
    }
  });
  if (!response.ok) {
    const text = await response.text();
    throw new AgentsApiError(normaliseErrorText(text), response.status);
  }
  return (await response.json()) as T;
};

export const fetchAgents = async (token: string): Promise<AgentListResponse> =>
  requestJson('/agents', token);

export const fetchAgent = async (token: string, agentId: string): Promise<AgentDefinition> =>
  requestJson(`/agents/${encodeURIComponent(agentId)}`, token);

export const fetchAgentExamples = async (
  token: string,
  agentId: string
): Promise<{ agentId: string; examples: string[] }> =>
  requestJson(`/agents/${encodeURIComponent(agentId)}/examples`, token);

export const fetchAgentSessions = async (token: string): Promise<AgentChatSessionListResponse> =>
  requestJson('/agents/chat/sessions', token);

export const fetchAgentSession = async (token: string, sessionId: string): Promise<AgentChatSession> =>
  requestJson(`/agents/chat/sessions/${encodeURIComponent(sessionId)}`, token);

export const createAgentSession = async (
  token: string,
  payload: AgentChatSessionCreateRequest
): Promise<AgentChatSession> =>
  requestJson('/agents/chat/sessions', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const appendAgentMessage = async (
  token: string,
  sessionId: string,
  payload: { role: 'system' | 'user' | 'assistant' | 'tool'; content: string }
): Promise<AgentChatSession> =>
  requestJson(`/agents/chat/sessions/${encodeURIComponent(sessionId)}/messages`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

export const triggerAgentAction = async (
  token: string,
  sessionId: string,
  actionId: string
): Promise<AgentActionTriggerResponse> =>
  requestJson(`/agents/chat/sessions/${encodeURIComponent(sessionId)}/actions/${encodeURIComponent(actionId)}`, token, {
    method: 'POST'
  });

export const fetchAgentRuns = async (token: string): Promise<AgentRunListResponse> =>
  requestJson('/agents/runs', token);

export const fetchAgentRun = async (token: string, runId: string): Promise<AgentActionRun> =>
  requestJson(`/agents/runs/${encodeURIComponent(runId)}`, token);

export const fetchAgentRunEvents = async (
  token: string,
  runId: string
): Promise<AgentRunEventListResponse> =>
  requestJson(`/agents/runs/${encodeURIComponent(runId)}/events`, token);

const toAgentSessionUpdateEvent = (value: unknown): AgentSessionUpdateEvent | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  const session = raw.session;
  if (!session || typeof session !== 'object' || Array.isArray(session)) {
    return null;
  }
  const sessionId = typeof raw.sessionId === 'string' ? raw.sessionId : (session as { sessionId?: unknown }).sessionId;
  if (typeof sessionId !== 'string' || !sessionId) {
    return null;
  }
  return {
    sessionId,
    agentId: typeof raw.agentId === 'string' ? raw.agentId : undefined,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
    session: session as AgentChatSession
  };
};

const toAgentRunUpdateEvent = (value: unknown): AgentRunUpdateEvent | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  const run = raw.run;
  if (!run || typeof run !== 'object' || Array.isArray(run)) {
    return null;
  }
  const runId = typeof raw.runId === 'string' ? raw.runId : (run as { runId?: unknown }).runId;
  const sessionId = typeof raw.sessionId === 'string' ? raw.sessionId : (run as { sessionId?: unknown }).sessionId;
  if (typeof runId !== 'string' || !runId || typeof sessionId !== 'string' || !sessionId) {
    return null;
  }
  return {
    runId,
    sessionId,
    agentId: typeof raw.agentId === 'string' ? raw.agentId : undefined,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
    run: run as AgentActionRun,
    event:
      raw.event && typeof raw.event === 'object' && !Array.isArray(raw.event)
        ? (raw.event as AgentRunEvent)
        : null
  };
};

export const subscribeAgentSessionEvents = (options: {
  tokenProvider: () => string | null;
  sessionId?: string | null;
  onSubscribed?: () => void;
  onEvent: (event: AgentSessionUpdateEvent) => void;
  onError?: (error: Error) => void;
  onClose?: (event: CloseEvent) => void;
}): WebSocketSubscription => {
  const topic = 'agents.session';
  let subscribed = false;
  let disposed = false;
  let readyNotified = false;

  const sendSubscribe = (handle: WebSocketSubscription) => {
    if (!subscribed && handle.send({ action: 'subscribe', topics: [topic] })) {
      subscribed = true;
    }
  };

  const sendUnsubscribe = (handle: WebSocketSubscription) => {
    if (!subscribed) {
      return;
    }
    handle.send({ action: 'unsubscribe', topics: [topic] });
    subscribed = false;
  };

  const subscription = subscribeWebSocket({
    name: 'agents-session-events',
    path: '/ws/events',
    tokenProvider: options.tokenProvider,
    onOpen: () => {
      subscribed = false;
      sendSubscribe(subscription);
    },
    onMessage: (raw) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return;
      }
      const envelope = parsed as Record<string, unknown>;
      if (envelope.type === 'ack' && envelope.action === 'subscribe') {
        const topics = Array.isArray(envelope.topics) ? envelope.topics : [];
        if (!readyNotified && topics.includes(topic)) {
          readyNotified = true;
          options.onSubscribed?.();
        }
        return;
      }
      const payload = envelope.type === 'event' && envelope.event === topic ? toAgentSessionUpdateEvent(envelope.payload) : null;
      if (!payload) {
        return;
      }
      if (options.sessionId && payload.sessionId !== options.sessionId) {
        return;
      }
      options.onEvent(payload);
    },
    onError: () => options.onError?.(new Error('Agents session 实时通道异常')),
    onClose: (event) => {
      subscribed = false;
      options.onClose?.(event);
    }
  });
  sendSubscribe(subscription);

  return {
    send: subscription.send,
    isOpen: subscription.isOpen,
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      sendUnsubscribe(subscription);
      subscription.dispose();
    }
  };
};

export const subscribeAgentRunEvents = (options: {
  tokenProvider: () => string | null;
  sessionId?: string | null;
  runId?: string | null;
  onSubscribed?: () => void;
  onEvent: (event: AgentRunUpdateEvent) => void;
  onError?: (error: Error) => void;
  onClose?: (event: CloseEvent) => void;
}): WebSocketSubscription => {
  const topic = 'agents.run';
  let subscribed = false;
  let disposed = false;
  let readyNotified = false;

  const sendSubscribe = (handle: WebSocketSubscription) => {
    if (!subscribed && handle.send({ action: 'subscribe', topics: [topic] })) {
      subscribed = true;
    }
  };

  const sendUnsubscribe = (handle: WebSocketSubscription) => {
    if (!subscribed) {
      return;
    }
    handle.send({ action: 'unsubscribe', topics: [topic] });
    subscribed = false;
  };

  const subscription = subscribeWebSocket({
    name: 'agents-run-events',
    path: '/ws/events',
    tokenProvider: options.tokenProvider,
    onOpen: () => {
      subscribed = false;
      sendSubscribe(subscription);
    },
    onMessage: (raw) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return;
      }
      const envelope = parsed as Record<string, unknown>;
      if (envelope.type === 'ack' && envelope.action === 'subscribe') {
        const topics = Array.isArray(envelope.topics) ? envelope.topics : [];
        if (!readyNotified && topics.includes(topic)) {
          readyNotified = true;
          options.onSubscribed?.();
        }
        return;
      }
      const payload = envelope.type === 'event' && envelope.event === topic ? toAgentRunUpdateEvent(envelope.payload) : null;
      if (!payload) {
        return;
      }
      if (options.sessionId && payload.sessionId !== options.sessionId) {
        return;
      }
      if (options.runId && payload.runId !== options.runId) {
        return;
      }
      options.onEvent(payload);
    },
    onError: () => options.onError?.(new Error('Agents run 实时通道异常')),
    onClose: (event) => {
      subscribed = false;
      options.onClose?.(event);
    }
  });
  sendSubscribe(subscription);

  return {
    send: subscription.send,
    isOpen: subscription.isOpen,
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      sendUnsubscribe(subscription);
      subscription.dispose();
    }
  };
};

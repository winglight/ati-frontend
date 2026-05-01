import { resolveRequestUrl } from './config.js';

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

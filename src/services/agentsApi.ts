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

export interface AgentChatSession {
  sessionId: string;
  agentId: string;
  title: string;
  state: string;
  createdAt: string;
  updatedAt: string;
  messages: Array<{
    messageId: string;
    role: 'system' | 'user' | 'assistant' | 'tool';
    content: string;
    createdAt: string;
  }>;
}

export interface AgentChatSessionListResponse {
  items: AgentChatSession[];
  updatedAt?: string | null;
}

export interface AgentActionRun {
  runId: string;
  sessionId: string;
  agentId: string;
  actionId: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progress: number;
  steps: Array<{
    stepId: string;
    title: string;
    status: 'pending' | 'running' | 'completed' | 'failed';
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface AgentRunListResponse {
  items: AgentActionRun[];
  updatedAt?: string | null;
}

class AgentsApiError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'AgentsApiError';
  }
}

const requestJson = async <T>(path: string, token: string): Promise<T> => {
  const response = await fetch(resolveRequestUrl(path), {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`
    }
  });
  if (!response.ok) {
    const text = await response.text();
    throw new AgentsApiError(text || 'Agents request failed', response.status);
  }
  return (await response.json()) as T;
};

export const fetchAgents = async (token: string): Promise<AgentListResponse> =>
  requestJson('/agents', token);

export const fetchAgentSessions = async (token: string): Promise<AgentChatSessionListResponse> =>
  requestJson('/agents/chat/sessions', token);

export const fetchAgentRuns = async (token: string): Promise<AgentRunListResponse> =>
  requestJson('/agents/runs', token);

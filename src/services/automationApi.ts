import { resolveRequestUrl } from './config';

export interface AutomationGrant {
  id: string;
  active: boolean;
  authorized_at?: number;
}

export async function fetchAutomationEndpoint(signal: AbortSignal): Promise<string> {
  const response = await fetch(resolveRequestUrl('/.well-known/oauth-protected-resource/automation/mcp'), { signal });
  if (!response.ok) throw new Error('MCP endpoint discovery failed');
  const metadata: { resource?: string } = await response.json();
  if (!metadata.resource) throw new Error('MCP endpoint is missing');
  return metadata.resource;
}

export async function fetchAutomationGrants(token: string, offset: number, signal: AbortSignal): Promise<{
  items: AutomationGrant[];
  nextOffset: number | null;
}> {
  const response = await fetch(resolveRequestUrl(`/api/auth/mcp/grants?limit=50&offset=${offset}`), {
    credentials: 'include', signal, headers: { Authorization: `Bearer ${token}` }
  });
  if (!response.ok) throw new Error('MCP grant list request failed');
  return response.json();
}

export async function revokeAutomationGrant(token: string, id: string): Promise<void> {
  const response = await fetch(resolveRequestUrl(`/api/auth/mcp/grants/${encodeURIComponent(id)}/revoke`), {
    method: 'POST', credentials: 'include', headers: { Authorization: `Bearer ${token}`, 'X-ATI-CSRF': '1' }
  });
  if (!response.ok) throw new Error('MCP grant revocation failed');
}

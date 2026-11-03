import { resolveRequestUrl } from './config';
export interface AutomationTool { name: string; description: string; requiredScopes: string[] }
export interface AutomationCatalog { endpoint: string | null; configured: boolean; defaultScopes: string[]; scopes: string[]; tools: AutomationTool[] }
export interface AutomationGrant { id: string; client_id: string; scopes: string[]; resource: string; active: boolean }
export interface AutomationEvent { id: number; tool: string; status: string; at: number; request_id: string }
export async function automationRequest<T>(path: string, token: string, signal?: AbortSignal, method = 'GET'): Promise<T> {
  const response = await fetch(resolveRequestUrl(path), { method, credentials: 'include', signal,
    headers: { Authorization: `Bearer ${token}`, 'X-ATI-CSRF': '1' } });
  if (!response.ok) throw new Error(`AI / MCP: HTTP ${response.status}`);
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}

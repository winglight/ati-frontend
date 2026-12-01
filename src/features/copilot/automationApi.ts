import {resolveRequestUrl} from '@services/config';

export async function automationRequest<T>(getToken: () => string | null, path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const token = getToken();
  if (!token) throw new Error('COPILOT_AUTH_REQUIRED');
  const response = await fetch(resolveRequestUrl('/spec/copilot/automation' + path), {
    method, signal, credentials: 'include',
    headers: {Authorization: 'Bearer ' + token, Accept: 'application/json', 'X-ATI-CSRF': '1', 'Content-Type': 'application/json'},
    body: body ? JSON.stringify(body) : undefined,
  });
  const value = await response.json();
  if (!response.ok) throw new Error((typeof value.detail === 'string' ? value.detail : value.detail?.code) ?? 'COPILOT_AUTOMATION_UNAVAILABLE');
  return value as T;
}

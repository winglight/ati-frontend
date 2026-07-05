import { resolveRequestUrl } from './config.js';
import type { ToastDebugPayload } from '@store/slices/toastSlice';

export interface CloudIssuePayload {
  source: string;
  ticketType?: 'issue' | 'feedback' | string;
  feedbackTopic?: 'system_error' | 'usage_problem' | 'membership_problem' | string | null;
  origin?: 'user_submitted' | 'system_captured' | string;
  categorySystem?: string | null;
  categoryModule?: string | null;
  categoryPage?: string | null;
  priority?: string | null;
  page: string;
  action: string;
  message: string;
  frontendError?: string | null;
  backendError?: string | null;
  consoleTrace?: string | null;
  backendTrace?: string | null;
  request?: Record<string, unknown>;
  response?: Record<string, unknown>;
  context?: Record<string, unknown>;
}

export const issuePayloadFromToast = (
  message: string,
  debug?: ToastDebugPayload
): CloudIssuePayload => ({
  source: 'local-main',
  origin: 'user_submitted',
  categorySystem: 'local-main',
  categoryModule: debug?.action ?? 'frontend',
  categoryPage: debug?.page ?? (typeof window !== 'undefined' ? window.location.pathname : 'unknown'),
  priority: 'runtime',
  page: debug?.page ?? (typeof window !== 'undefined' ? window.location.href : 'unknown'),
  action: debug?.action ?? 'Frontend error toast',
  message,
  frontendError: message,
  backendError: debug?.response ?? null,
  consoleTrace: debug?.console ?? null,
  request: debug?.request ? { text: debug.request } : {},
  response: debug?.response ? { text: debug.response } : {},
  context: {
    expected: debug?.expected ?? null,
    result: debug?.result ?? null,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : null
  }
});

export const submitCloudIssue = async (token: string, payload: CloudIssuePayload): Promise<Record<string, unknown>> => {
  const response = await fetch(resolveRequestUrl('/cloud/issues'), {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || '提交 issue 失败');
  }
  return (await response.json()) as Record<string, unknown>;
};

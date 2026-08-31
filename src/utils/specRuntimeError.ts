export interface SpecRuntimeBlockingError {
  code: string;
  message: string;
  messageZh: string;
  detail: string;
  guidance: string;
  guidanceZh: string;
  occurredAt: string | null;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

const asText = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

export const resolveSpecRuntimeBlockingError = (
  runtimeState: Record<string, unknown> | null | undefined
): SpecRuntimeBlockingError | null => {
  const error = asRecord(runtimeState?.runtimeBlockingError);
  if (!error) return null;

  const code = asText(error.code);
  const message = asText(error.message);
  const detail = asText(error.detail);
  if (!code && !message && !detail) return null;

  return {
    code: code || 'runtime_blocked',
    message: message || 'This deployment cannot continue processing market data.',
    messageZh: asText(error.messageZh),
    detail,
    guidance: asText(error.guidance) || 'Fix the deployment configuration before restarting it.',
    guidanceZh: asText(error.guidanceZh) || '请先修复 deployment 配置，再重新启动。',
    occurredAt: asText(error.occurredAt) || null
  };
};

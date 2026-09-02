const TERMINAL_STATUS = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);

export interface PreviewRecoveryEnvelope {
  eventType: string;
  payload: Record<string, unknown>;
  lastStagePayload?: Record<string, unknown>;
}

export const previewRecoveryEnvelope = (
  record: Record<string, unknown>
): PreviewRecoveryEnvelope | null => {
  const status = String(record.status ?? '').toUpperCase();
  if (!TERMINAL_STATUS.has(status)) return null;
  const counts = record.counts && typeof record.counts === 'object'
    ? record.counts as Record<string, unknown>
    : {};
  const stages = Array.isArray(record.stages)
    ? record.stages.filter((stage): stage is Record<string, unknown> => Boolean(stage) && typeof stage === 'object')
    : [];
  const lastStage = stages.length ? stages[stages.length - 1] : undefined;
  const output = lastStage?.output && typeof lastStage.output === 'object'
    ? lastStage.output as Record<string, unknown>
    : undefined;
  const stageError = lastStage?.error && typeof lastStage.error === 'object'
    ? lastStage.error as Record<string, unknown>
    : undefined;
  const eventType = status === 'COMPLETED'
    ? 'screener.preview.completed'
    : status === 'CANCELLED'
      ? 'screener.preview.cancelled'
      : 'screener.preview.failed';
  return {
    eventType,
    payload: {
      ...counts,
      ...(stageError && Object.keys(stageError).length ? { error: stageError } : {})
    },
    ...(output ? { lastStagePayload: output } : {})
  };
};

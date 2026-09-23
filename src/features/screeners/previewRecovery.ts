const TERMINAL_STATUS = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);
const TERMINAL_EVENT = new Set([
  'screener.preview.completed',
  'screener.preview.failed',
  'screener.preview.cancelled'
]);

export interface PreviewRecoveryEnvelope {
  eventType: string;
  payload: Record<string, unknown>;
  lastStagePayload?: Record<string, unknown>;
}

export const mergePreviewEnvelopes = (
  recovery: PreviewRecoveryEnvelope | null,
  pushed: Record<string, unknown> | undefined
): PreviewRecoveryEnvelope | null => {
  if (!recovery && !pushed) return null;
  if (!pushed) return recovery;
  const pushedEventType = String(pushed.eventType ?? '');
  const recoveryEventType = String(recovery?.eventType ?? '');
  const terminalSource = TERMINAL_EVENT.has(pushedEventType)
    ? pushed
    : TERMINAL_EVENT.has(recoveryEventType)
      ? recovery
      : null;
  const pushedStage = pushed.lastStagePayload && typeof pushed.lastStagePayload === 'object'
    ? pushed.lastStagePayload as Record<string, unknown>
    : undefined;
  return {
    ...recovery,
    ...pushed,
    eventType: String(terminalSource?.eventType ?? pushedEventType ?? recoveryEventType),
    payload: (
      terminalSource?.payload && typeof terminalSource.payload === 'object'
        ? terminalSource.payload
        : pushed.payload && typeof pushed.payload === 'object'
          ? pushed.payload
          : recovery?.payload ?? {}
    ) as Record<string, unknown>,
    lastStagePayload: pushedStage ?? recovery?.lastStagePayload
  };
};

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

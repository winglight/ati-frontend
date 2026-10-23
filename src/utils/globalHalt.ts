import type { GlobalHaltDiagnosticsResponse } from '@services/riskApi';

// Matched rules and unread historical alerts are not persisted halt state.
export const storedHaltState = (
  diagnostics: GlobalHaltDiagnosticsResponse
): 'active' | 'clear' | 'unknown' => {
  if (diagnostics.daily_halt === true) return 'active';
  const until = diagnostics.halt_until;
  const untilTime = typeof until === 'string' ? Date.parse(until) : NaN;
  const serverTime = Date.parse(diagnostics.timestamp);
  if (Number.isFinite(untilTime) && untilTime > (Number.isFinite(serverTime) ? serverTime : Date.now())) {
    return 'active';
  }
  if (diagnostics.daily_halt === false && (until === null || Number.isFinite(untilTime))) return 'clear';
  return 'unknown';
};

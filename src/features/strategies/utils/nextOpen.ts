import type { StrategyRuntimeDetail } from '@features/dashboard/types';
import { DEFAULT_MARKET_TIMEZONE, formatWithTimezone, normalizeTimestampToUtc } from '@utils/timezone';

const toRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const readNextOpenAt = (record: Record<string, unknown> | null): string | null => {
  if (!record) {
    return null;
  }
  const candidate = record.next_open_at;
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : null;
};

export const resolveRuntimeNextOpenAt = (
  runtime: StrategyRuntimeDetail | null | undefined
): string | null => {
  if (!runtime) {
    return null;
  }
  const snapshot = toRecord(runtime.snapshot as unknown);
  const summary = toRecord(snapshot?.summary);
  const snapshotScheduleState = toRecord(snapshot?.schedule_state);
  const runtimeScheduleState = toRecord(runtime.scheduleState as unknown);
  const raw =
    readNextOpenAt(runtimeScheduleState) ??
    readNextOpenAt(snapshotScheduleState) ??
    readNextOpenAt(summary);
  if (!raw) {
    return null;
  }
  return normalizeTimestampToUtc(raw) ?? raw;
};

export const formatNextOpenCountdown = (
  nextOpenAt: string | null | undefined,
  nowMs = Date.now()
): string | null => {
  if (!nextOpenAt) {
    return null;
  }
  const targetMs = Date.parse(nextOpenAt);
  if (!Number.isFinite(targetMs)) {
    return null;
  }
  const diffSeconds = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const days = Math.floor(diffSeconds / 86400);
  const hours = Math.floor((diffSeconds % 86400) / 3600);
  const minutes = Math.floor((diffSeconds % 3600) / 60);
  const seconds = diffSeconds % 60;
  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return days > 0 ? `${days}d ${hh}:${mm}:${ss}` : `${hh}:${mm}:${ss}`;
};

const NEXT_OPEN_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
};

export const formatNextOpenAt = (
  nextOpenAt: string | null | undefined,
  locale: string | string[] = 'zh-CN',
  timezone: string | null = DEFAULT_MARKET_TIMEZONE
): string | null => {
  if (!nextOpenAt) {
    return null;
  }
  return formatWithTimezone(nextOpenAt, NEXT_OPEN_TIME_FORMAT, locale, timezone);
};

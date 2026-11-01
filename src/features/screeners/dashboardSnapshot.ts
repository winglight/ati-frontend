import type { ScreenerSummaryItem } from './types';

export interface DashboardVersion {
  streamId: string;
  streamStartedAt: string;
  sequence: number;
}

export interface DashboardSnapshot extends DashboardVersion {
  screenerId: string;
  item: ScreenerSummaryItem;
}

const record = (value: unknown): Record<string, unknown> | null => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null
);

// Runtime trace payloads can be replaced with a truncation marker. They are
// never a complete candidate projection and must not clear the last good page.
export function parseDashboardSnapshot(value: Record<string, unknown>): DashboardSnapshot | null {
  if (value.schemaVersion !== 'screener.dashboard-snapshot.v1' || value.complete !== true) return null;
  const item = record(value.payload);
  const definition = record(item?.definition);
  const candidateDefinition = record(item?.candidateDefinition);
  const recent = record(item?.recentCandidates);
  const id = typeof value.screenerId === 'string' ? value.screenerId : '';
  if (!id || !item || definition?.id !== id || candidateDefinition?.id !== id || !recent
    || !Array.isArray(recent.items) || recent.items.length > 100
    || recent.items.some((row) => !record(row) || record(row)?.truncated === true
      || record(record(row)?.fields)?.truncated === true)
    || recent.truncated === true || item.truncated === true
    || typeof value.streamId !== 'string' || !value.streamId
    || typeof value.streamStartedAt !== 'string' || !Number.isFinite(Date.parse(value.streamStartedAt))
    || typeof value.sequence !== 'number' || !Number.isSafeInteger(value.sequence) || value.sequence < 1
    || !(item.runtime === null || record(item.runtime))) return null;
  return {
    screenerId: id, streamId: value.streamId, streamStartedAt: value.streamStartedAt,
    sequence: value.sequence, item: item as unknown as ScreenerSummaryItem
  };
}

export function newerDashboardSnapshot(next: DashboardVersion, previous?: DashboardVersion): boolean {
  if (!previous) return true;
  if (next.streamId === previous.streamId) return next.sequence > previous.sequence;
  // A process restart starts a new stream, not sequence 1 of the old stream.
  // Late events from a retired producer cannot roll back the current snapshot.
  return Date.parse(next.streamStartedAt) > Date.parse(previous.streamStartedAt);
}

export const dashboardVersionKey = (version?: DashboardVersion): string =>
  version ? `${version.streamId}:${version.sequence}` : '';

import { buildZonedDate } from '@features/strategies/utils/dateAggregation';
import { getBrowserResolvedTimeZone } from './timezone';

const parseDateInput = (value: string): { year: number; month: number; day: number } | null => {
  const match = /^\s*(\d{4})-(\d{2})-(\d{2})\s*$/.exec(value);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null;
  }
  return { year, month, day };
};

export const buildSpecPerformanceRange = (
  startDate: string,
  endDate: string,
  timezone: string = getBrowserResolvedTimeZone() ?? 'UTC'
): { startTime?: string; endTime?: string } => {
  const start = parseDateInput(startDate);
  const end = parseDateInput(endDate);

  return {
    ...(start
      ? {
          startTime: buildZonedDate(
            { year: start.year, month: start.month - 1, date: start.day, hour: 0, minute: 0, second: 0, millisecond: 0 },
            timezone
          ).toISOString(),
        }
      : {}),
    ...(end
      ? {
          endTime: buildZonedDate(
            { year: end.year, month: end.month - 1, date: end.day, hour: 23, minute: 59, second: 59, millisecond: 999 },
            timezone
          ).toISOString(),
        }
      : {}),
  };
};

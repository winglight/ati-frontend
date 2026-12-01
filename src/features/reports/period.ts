import { buildZonedDate, formatDateKey } from '@utils/dateAggregation';
import { DEFAULT_MARKET_TIMEZONE } from '@utils/timezone';

export type Grain = 'day' | 'week' | 'month' | 'year';
export interface Period { grain: Grain; anchorDate: string }
const key = (d: Date) => d.toISOString().slice(0, 10);
export function inclusiveEnd(toExclusive: string) {
  const date = new Date(`${toExclusive}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return key(date);
}
export const today = () => formatDateKey(new Date(), DEFAULT_MARKET_TIMEZONE);
export function bounds(period: Period) {
  const d = new Date(`${period.anchorDate}T12:00:00Z`);
  if (period.grain === 'week') d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  if (period.grain === 'month') d.setUTCDate(1);
  if (period.grain === 'year') { d.setUTCMonth(0); d.setUTCDate(1); }
  const start = key(d);
  if (period.grain === 'day') d.setUTCDate(d.getUTCDate() + 1);
  if (period.grain === 'week') d.setUTCDate(d.getUTCDate() + 7);
  if (period.grain === 'month') d.setUTCMonth(d.getUTCMonth() + 1);
  if (period.grain === 'year') d.setUTCFullYear(d.getUTCFullYear() + 1);
  return { start, end: key(d) };
}
export function performanceRange(period: Period) {
  const interval = bounds(period);
  const zoned = (value: string) => {
    const [year, month, date] = value.split('-').map(Number);
    return buildZonedDate({ year, month: month-1, date, hour: 0, minute: 0, second: 0, millisecond: 0 }, DEFAULT_MARKET_TIMEZONE).toISOString();
  };
  return { startTime: zoned(interval.start), endTime: zoned(interval.end) };
}
export function shift(period: Period, delta: number): Period {
  const d = new Date(`${period.anchorDate}T12:00:00Z`);
  if (period.grain === 'day' || period.grain === 'week') d.setUTCDate(d.getUTCDate() + delta * (period.grain === 'day' ? 1 : 7));
  else {
    const day = d.getUTCDate(); d.setUTCDate(1);
    if (period.grain === 'month') d.setUTCMonth(d.getUTCMonth() + delta);
    else d.setUTCFullYear(d.getUTCFullYear() + delta);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth()+1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  }
  return { ...period, anchorDate: key(d) };
}

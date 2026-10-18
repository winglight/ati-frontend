/** Historical report dates are inclusive New York calendar dates, not UTC instants. */
export const MAX_INITIAL_BACKFILL_DAYS = 366;
const DAY_MS = 86_400_000;

function calendarDate(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) return null;
  return timestamp;
}

/** Keep the UI conservative: today may still be an unfinished exchange session. */
export function latestHistoricalDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const value = (type: string) => parts.find(part => part.type === type)?.value;
  const today = `${value('year')}-${value('month')}-${value('day')}`;
  return new Date(Date.parse(`${today}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
}

export function validateInitialBackfill(startDate: string, endDate: string, latestDate = latestHistoricalDate()): string | null {
  const start = calendarDate(startDate), end = calendarDate(endDate);
  if (start === null || end === null) return '请选择有效的开始日期和结束日期';
  if (start > end) return '开始日期不能晚于结束日期';
  if (endDate > latestDate) return '历史回填仅支持纽约时间昨日及更早的日期';
  if ((end - start) / DAY_MS + 1 > MAX_INITIAL_BACKFILL_DAYS) return `一次历史回填最多 ${MAX_INITIAL_BACKFILL_DAYS} 个日历日（含首尾）`;
  return null;
}

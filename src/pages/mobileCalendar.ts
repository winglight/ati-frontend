import type { PnLCalendarDayAggregate } from '@services/pnlCalendarApi';

export function buildMobileMonthCells(days: PnLCalendarDayAggregate[], anchor: string) {
  const [year, month] = anchor.split('-').map(Number);
  const cells: Array<{ date: string; day: number; aggregate?: PnLCalendarDayAggregate }> = [];
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return cells;
  const byDate = new Map(days.map(day => [day.date, day]));
  const total = new Date(Date.UTC(year, month, 0)).getUTCDate();
  for (let day = 1; day <= total; day++) {
    const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
    if (weekday >= 5) continue;
    if (!cells.length) for (let i = 0; i < weekday; i++) cells.push({ date: '', day: 0 });
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    cells.push({ date, day, aggregate: byDate.get(date) });
  }
  while (cells.length % 5) cells.push({ date: '', day: 0 });
  return cells;
}

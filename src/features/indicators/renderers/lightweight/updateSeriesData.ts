import type { Time } from 'lightweight-charts';

type Point = { time: Time };
const sameTime = (left: Time, right: Time): boolean =>
  left === right || (typeof left === 'object' && typeof right === 'object' &&
    left.year === right.year && left.month === right.month && left.day === right.day);
const copyPoint = <T extends Point>(point: T): T => ({
  ...point, time: typeof point.time === 'object' ? { ...point.time } : point.time
});
const samePoint = (left: Point, right: Point): boolean => {
  const a = left as Record<string, unknown>, b = right as Record<string, unknown>;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every(key => key === 'time' ? sameTime(left.time, right.time) : a[key] === b[key]);
};

/** Append/current-bar ticks are incremental; historical corrections and window
 * replacement retain setData semantics instead of silently dropping revisions. */
export function syncSeriesData<T extends Point>(
  series: { setData(data: T[]): void; update(data: T): void },
  next: T[],
  previous: T[] | null | undefined
): T[] {
  // Lightweight Charts annotates input points; never let those private fields
  // contaminate our comparison snapshot or caller-owned indicator data.
  const prefixCompatible = previous != null && previous.length > 0 &&
    next.length >= previous.length &&
    previous.every((point, index) => sameTime(point.time, next[index]!.time) &&
      (index === previous.length - 1 || samePoint(point, next[index]!)));
  if (!prefixCompatible) {
    if (previous == null || previous.length !== next.length ||
      previous.some((point, index) => !samePoint(point, next[index]!))) series.setData(next.map(copyPoint));
  } else {
    const last = previous.length - 1;
    if (!samePoint(previous[last]!, next[last]!)) series.update(copyPoint(next[last]!));
    for (let index = previous.length; index < next.length; index++) series.update(copyPoint(next[index]!));
  }
  return next.map(copyPoint);
}

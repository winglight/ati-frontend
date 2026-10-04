import { getBrowserResolvedTimeZone } from '@utils/timezone';

type DateLike = Date | string | number;

type ZonedDateParts = {
  year: number;
  month: number; // 1-based month
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
};

const normalizeZone = (value?: string | null): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
};

const resolveLocalTimezone = (preferred?: string | null): string => {
  const explicit = normalizeZone(preferred);
  if (explicit) {
    return explicit;
  }

  const envTz = normalizeZone(
    typeof process !== 'undefined' && process.env ? (process.env.TZ ?? null) : null
  );
  if (envTz) {
    return envTz;
  }

  const browser = normalizeZone(getBrowserResolvedTimeZone());
  if (browser) {
    return browser;
  }

  return 'UTC';
};

const buildFormatter = (timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });

const toDate = (value: DateLike): Date => {
  return value instanceof Date ? value : new Date(value);
};

const getDateParts = (value: DateLike, timeZone: string): ZonedDateParts => {
  const date = toDate(value);
  const parts = buildFormatter(timeZone).formatToParts(date);
  const lookup = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? '0');
  return {
    year: lookup('year'),
    month: lookup('month'),
    day: lookup('day'),
    hour: lookup('hour'),
    minute: lookup('minute'),
    second: lookup('second'),
    millisecond: date.getUTCMilliseconds()
  };
};

const toMondayBasedWeekday = (sundayBasedWeekday: number): number => {
  return (sundayBasedWeekday + 6) % 7;
};

const computeOffsetMs = (timeZone: string, date: Date): number => {
  const parts = getDateParts(date, timeZone);
  const zonedTime = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    parts.millisecond
  );
  return zonedTime - date.getTime();
};

export const buildZonedDate = (
  input: { year: number; month: number; date: number; hour?: number; minute?: number; second?: number; millisecond?: number },
  timezoneValue?: string | null
): Date => {
  const zone = resolveLocalTimezone(timezoneValue);
  const guess = Date.UTC(
    input.year,
    input.month,
    input.date,
    input.hour ?? 0,
    input.minute ?? 0,
    input.second ?? 0,
    input.millisecond ?? 0
  );
  // The offset at the UTC guess can differ from the offset at the requested
  // local time. Sample both sides of a transition instead of applying it once.
  const dayMs = 24 * 60 * 60 * 1000;
  const offsets = new Set(
    [-dayMs, 0, dayMs].map((delta) => computeOffsetMs(zone, new Date(guess + delta)))
  );
  const candidates = [...offsets].map((offset) => {
    const timestamp = guess - offset;
    return {
      timestamp,
      wallClock: timestamp + computeOffsetMs(zone, new Date(timestamp))
    };
  });
  // Match Date's compatible disambiguation: use the earlier occurrence of a
  // repeated time, and advance a nonexistent time by the transition gap.
  const exact = candidates
    .filter((candidate) => candidate.wallClock === guess)
    .sort((left, right) => left.timestamp - right.timestamp)[0];
  const resolved = exact ?? candidates
    .filter((candidate) => candidate.wallClock > guess)
    .sort((left, right) => left.wallClock - right.wallClock || left.timestamp - right.timestamp)[0];
  if (!resolved) {
    throw new RangeError(`Unable to resolve local date in ${zone}`);
  }
  return new Date(resolved.timestamp);
};

export const getLocalTimezone = (preferred?: string | null): string => resolveLocalTimezone(preferred);

export const getZonedDateParts = (value: DateLike, timezoneValue?: string | null): ZonedDateParts => {
  const zone = resolveLocalTimezone(timezoneValue);
  return getDateParts(value, zone);
};

export const formatDateKey = (input: DateLike, timezoneValue?: string | null): string => {
  const parts = getZonedDateParts(input, timezoneValue);
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
};

export const getMonthLayout = (
  year: number,
  monthIndex: number, // zero-based month index
  timezoneValue?: string | null
): { leadingWeekday: number; totalDays: number } => {
  const zone = resolveLocalTimezone(timezoneValue);
  const anchor = buildZonedDate({ year, month: monthIndex, date: 1 }, zone);
  const parts = getDateParts(anchor, zone);
  // The calendar header is Sunday-first, so keep the native Sunday-based index.
  // Date.UTC also makes the layout independent of the machine running the UI/tests.
  const leadingWeekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  const totalDays = new Date(Date.UTC(parts.year, parts.month, 0)).getUTCDate();
  return { leadingWeekday, totalDays };
};

const startOfDay = (value: DateLike, timezoneValue?: string | null) => {
  const zone = resolveLocalTimezone(timezoneValue);
  const parts = getDateParts(value, zone);
  return buildZonedDate({ year: parts.year, month: parts.month - 1, date: parts.day }, zone);
};

const endOfDay = (value: DateLike, timezoneValue?: string | null) => {
  const zone = resolveLocalTimezone(timezoneValue);
  const parts = getDateParts(value, zone);
  return buildZonedDate(
    {
      year: parts.year,
      month: parts.month - 1,
      date: parts.day,
      hour: 23,
      minute: 59,
      second: 59,
      millisecond: 999
    },
    zone
  );
};

const addDays = (value: Date, days: number, timezoneValue: string): Date => {
  const parts = getDateParts(value, timezoneValue);
  return buildZonedDate(
    {
      year: parts.year,
      month: parts.month - 1,
      date: parts.day + days,
      hour: parts.hour,
      minute: parts.minute,
      second: parts.second,
      millisecond: parts.millisecond
    },
    timezoneValue
  );
};

const resolvePeriodStart = (period: string, timezoneValue?: string | null, nowInput?: DateLike) => {
  const zone = resolveLocalTimezone(timezoneValue);
  const now = startOfDay(nowInput ?? Date.now(), zone);
  const nowParts = getDateParts(now, zone);
  const weekday = toMondayBasedWeekday(new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day)).getUTCDay());

  switch (period) {
    case 'day':
      return now;
    case 'week': {
      const offset = -weekday;
      return addDays(now, offset, zone);
    }
    case 'month':
      return buildZonedDate({ year: nowParts.year, month: nowParts.month - 1, date: 1 }, zone);
    case 'year':
    case 'ytd':
      return buildZonedDate({ year: nowParts.year, month: 0, date: 1 }, zone);
    default:
      if (period.endsWith('d')) {
        const days = Number.parseInt(period.slice(0, -1), 10);
        if (Number.isFinite(days)) {
          return addDays(now, -days, zone);
        }
      }
      if (period.endsWith('w')) {
        const weeks = Number.parseInt(period.slice(0, -1), 10);
        if (Number.isFinite(weeks)) {
          return addDays(now, -weeks * 7, zone);
        }
      }
      return null;
  }
};

export const buildPeriodRange = (
  period: string,
  options: { timezone?: string | null; now?: DateLike } = {}
): { startDate?: string; endDate?: string; timezone: string } => {
  const timezoneValue = resolveLocalTimezone(options.timezone);
  const endDate = endOfDay(options.now ?? Date.now(), timezoneValue);
  const start = resolvePeriodStart(period, timezoneValue, options.now);

  return {
    ...(start ? { startDate: start.toISOString() } : {}),
    endDate: endDate.toISOString(),
    timezone: timezoneValue
  };
};

export const __dateAggregationTestUtils = {
  resolveLocalTimezone,
  computeOffsetMs
};

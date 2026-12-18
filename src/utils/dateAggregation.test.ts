const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

const assertEqual = (left: unknown, right: unknown, message: string): void => {
  if (left !== right) {
    throw new Error(`${message}\nExpected: ${right}\nReceived: ${left}`);
  }
};

import { buildPeriodRange, buildZonedDate, formatDateKey, getMonthLayout } from './dateAggregation';

const utcRange = buildPeriodRange('day', { timezone: 'UTC', now: '2024-05-01T12:00:00Z' });
assertEqual(formatDateKey(utcRange.startDate!, 'UTC'), '2024-05-01', 'UTC day range should stay on the same date');

const negativeOffsetRange = buildPeriodRange('week', {
  timezone: 'Etc/GMT+8',
  now: '2024-05-05T12:00:00Z' // Sunday noon UTC
});
assertEqual(
  formatDateKey(negativeOffsetRange.startDate!, 'Etc/GMT+8'),
  '2024-04-29',
  'Week range should start on Monday in UTC-8 environments'
);

const positiveOffsetRange = buildPeriodRange('day', {
  timezone: 'Asia/Shanghai',
  now: '2024-05-01T10:30:00Z'
});
assertEqual(
  formatDateKey(positiveOffsetRange.startDate!, 'Asia/Shanghai'),
  '2024-05-01',
  'Day range should honor positive offsets without drifting to the previous month'
);

for (const zone of ['America/New_York', 'Asia/Shanghai', 'UTC']) {
  assertEqual(getMonthLayout(2026, 5, zone).leadingWeekday, 0, `June starts on Monday in ${zone}`);
  assertEqual(getMonthLayout(2026, 10, zone).leadingWeekday, 6, `November starts on Sunday in ${zone}`);
  assertEqual(getMonthLayout(2026, 11, zone).leadingWeekday, 1, `December starts on Tuesday in ${zone}`);
}

const pacificMonth = getMonthLayout(2024, 4, 'Pacific/Kiritimati');
const utcMonth = getMonthLayout(2024, 4, 'UTC');
assert(
  pacificMonth.leadingWeekday === utcMonth.leadingWeekday && pacificMonth.totalDays === utcMonth.totalDays,
  'Month layout should be stable across timezones when using zoned calculations'
);

const sydneySpringMidnight = buildZonedDate(
  { year: 2026, month: 9, date: 4 },
  'Australia/Sydney'
);
assertEqual(
  sydneySpringMidnight.toISOString(),
  '2026-10-03T14:00:00.000Z',
  'Midnight before the Sydney spring transition must use the pre-transition offset'
);
assertEqual(
  formatDateKey(sydneySpringMidnight, 'Australia/Sydney'),
  '2026-10-04',
  'Zoned midnight must not drift into the previous local date'
);

const sydneyFallMidnight = buildZonedDate(
  { year: 2026, month: 3, date: 5 },
  'Australia/Sydney'
);
assertEqual(sydneyFallMidnight.toISOString(), '2026-04-04T13:00:00.000Z', 'Sydney fall midnight uses daylight time');

const newYorkAfterSpring = buildZonedDate(
  { year: 2026, month: 2, date: 8, hour: 3, minute: 30 },
  'America/New_York'
);
assertEqual(newYorkAfterSpring.toISOString(), '2026-03-08T07:30:00.000Z', 'Post-transition wall time uses daylight time');

const newYorkGap = buildZonedDate(
  { year: 2026, month: 2, date: 8, hour: 2, minute: 30 },
  'America/New_York'
);
assertEqual(newYorkGap.toISOString(), '2026-03-08T07:30:00.000Z', 'Nonexistent wall times advance by the DST gap');

const newYorkFold = buildZonedDate(
  { year: 2026, month: 10, date: 1, hour: 1, minute: 30 },
  'America/New_York'
);
assertEqual(newYorkFold.toISOString(), '2026-11-01T05:30:00.000Z', 'Repeated wall times use their earlier occurrence');

const springWeek = buildPeriodRange('week', { timezone: 'America/New_York', now: '2026-03-08T16:00:00Z' });
assertEqual(springWeek.startDate, '2026-03-02T05:00:00.000Z', 'Week start stays at Monday midnight before spring DST');
assertEqual(springWeek.endDate, '2026-03-09T03:59:59.999Z', 'Spring transition day ends at local 23:59:59.999');

const springRolling = buildPeriodRange('7d', { timezone: 'America/New_York', now: '2026-03-09T16:00:00Z' });
assertEqual(springRolling.startDate, '2026-03-02T05:00:00.000Z', 'Rolling day ranges subtract local calendar days across spring DST');
const fallRolling = buildPeriodRange('1w', { timezone: 'America/New_York', now: '2026-11-02T17:00:00Z' });
assertEqual(fallRolling.startDate, '2026-10-26T04:00:00.000Z', 'Rolling week ranges subtract local calendar days across fall DST');

const sydneyWeek = buildPeriodRange('week', { timezone: 'Australia/Sydney', now: '2026-10-04T06:00:00Z' });
assertEqual(sydneyWeek.startDate, '2026-09-27T14:00:00.000Z', 'Sydney week starts at Monday midnight even when DST changes on Sunday');

const monthOverflow = buildZonedDate({ year: 2026, month: 12, date: 1 }, 'America/New_York');
assertEqual(monthOverflow.toISOString(), '2027-01-01T05:00:00.000Z', 'Calendar month navigation retains overflow normalization');

console.log('Date aggregation timezone tests passed');

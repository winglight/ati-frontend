import { buildSpecPerformanceRange } from './specPerformanceRange.js';

const assertEqual = (actual: unknown, expected: unknown, message: string): void => {
  if (actual !== expected) {
    throw new Error(`${message}\nExpected: ${expected}\nReceived: ${actual}`);
  }
};

const sameDay = buildSpecPerformanceRange('2026-05-29', '2026-05-29', 'America/New_York');

assertEqual(
  sameDay.startTime,
  '2026-05-29T04:00:00.000Z',
  'range start should align with America/New_York session midnight'
);
assertEqual(
  sameDay.endTime,
  '2026-05-30T03:59:59.999Z',
  'range end should align with America/New_York session end'
);

const customZone = buildSpecPerformanceRange('2026-01-02', '2026-01-02', 'UTC');
assertEqual(customZone.startTime, '2026-01-02T00:00:00.000Z', 'UTC ranges should keep UTC midnight');
assertEqual(customZone.endTime, '2026-01-02T23:59:59.999Z', 'UTC ranges should keep UTC day end');

const sydneySpring = buildSpecPerformanceRange('2026-10-04', '2026-10-04', 'Australia/Sydney');
assertEqual(sydneySpring.startTime, '2026-10-03T14:00:00.000Z', 'Sydney spring date filters start at the selected midnight');
assertEqual(sydneySpring.endTime, '2026-10-04T12:59:59.999Z', 'Sydney spring date filters include the complete 23-hour day');

const sydneyFall = buildSpecPerformanceRange('2026-04-05', '2026-04-05', 'Australia/Sydney');
assertEqual(sydneyFall.startTime, '2026-04-04T13:00:00.000Z', 'Sydney fall date filters start before the offset transition');
assertEqual(sydneyFall.endTime, '2026-04-05T13:59:59.999Z', 'Sydney fall date filters include the complete 25-hour day');

const nySpring = buildSpecPerformanceRange('2026-03-08', '2026-03-08', 'America/New_York');
assertEqual(nySpring.startTime, '2026-03-08T05:00:00.000Z', 'New York spring day starts in standard time');
assertEqual(nySpring.endTime, '2026-03-09T03:59:59.999Z', 'New York spring day ends in daylight time');

const nyFall = buildSpecPerformanceRange('2026-11-01', '2026-11-01', 'America/New_York');
assertEqual(nyFall.startTime, '2026-11-01T04:00:00.000Z', 'New York fall day starts in daylight time');
assertEqual(nyFall.endTime, '2026-11-02T04:59:59.999Z', 'New York fall day ends in standard time');

console.log('specPerformanceRange tests passed');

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

console.log('specPerformanceRange tests passed');

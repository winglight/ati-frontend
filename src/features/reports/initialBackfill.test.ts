import { latestHistoricalDate, validateInitialBackfill } from './initialBackfill';

const assert = (value: unknown, message: string): void => { if (!value) throw new Error(message); };
assert(validateInitialBackfill('', '', '2026-10-17'), 'Dates are required');
assert(validateInitialBackfill('2026-02-30', '2026-03-01', '2026-10-17'), 'Impossible calendar date is rejected');
assert(validateInitialBackfill('2026-10-17', '2026-10-16', '2026-10-17'), 'Reversed range is rejected');
assert(validateInitialBackfill('2026-10-17', '2026-10-18', '2026-10-17'), 'Unfinished/future New York dates are rejected');
assert(validateInitialBackfill('2024-01-01', '2024-12-31', '2026-10-17') === null, '366 inclusive leap-year dates are allowed');
assert(validateInitialBackfill('2024-01-01', '2025-01-01', '2026-10-17'), '367 inclusive dates are rejected');
assert(validateInitialBackfill('2026-10-16', '2026-10-16', '2026-10-17') === null, 'A single prior day is supported');
assert(latestHistoricalDate(new Date('2026-10-18T01:00:00Z')) === '2026-10-16', 'UTC midnight does not advance the New York date');
assert(latestHistoricalDate(new Date('2026-10-18T05:00:00Z')) === '2026-10-17', 'New York midnight advances the historical bound');
assert(latestHistoricalDate(new Date('2026-03-09T03:30:00Z')) === '2026-03-07', 'DST transition preserves New York calendar semantics');
console.log('Initial backfill inclusive New York date validation passed');

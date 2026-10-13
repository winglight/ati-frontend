import { bounds, shift, performanceRange } from './period.js';

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual)!==JSON.stringify(expected)) throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
equal(bounds({grain:'week',anchorDate:'2026-10-13'}),{start:'2026-10-12',end:'2026-10-19'});
equal(bounds({grain:'month',anchorDate:'2026-12-31'}),{start:'2026-12-01',end:'2027-01-01'});
equal(shift({grain:'month',anchorDate:'2026-01-31'},1),{grain:'month',anchorDate:'2026-02-28'});
equal(shift({grain:'year',anchorDate:'2024-02-29'},1),{grain:'year',anchorDate:'2025-02-28'});
const dst=performanceRange({grain:'day',anchorDate:'2026-11-01'});
equal(dst,{startTime:'2026-11-01T04:00:00.000Z',endTime:'2026-11-02T05:00:00.000Z'});
equal((Date.parse(dst.endTime)-Date.parse(dst.startTime))/3600000,25);

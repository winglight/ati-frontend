import { toResinOhlcvData } from './toResinOhlcvData';

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };

const data = toResinOhlcvData([
  { timestamp: '2026-08-20T10:05:00Z', open: 11, high: 13, low: 10, close: 12, volume: 20 },
  { timestamp: '2026-08-20T10:00:00Z', open: 10, high: 12, low: 9, close: 11, volume: null }
]);
assert(data.time[0] === Date.parse('2026-08-20T10:00:00Z'), 'Resin time must use UNIX milliseconds');
assert(data.close.join(',') === '11,12', 'bars should be sorted while keeping OHLC arrays aligned');
assert(data.volume.join(',') === '0,20', 'missing volume should normalize to zero');

let duplicateRejected = false;
try {
  toResinOhlcvData([
    { timestamp: '2026-08-20T10:00:00Z', open: 10, high: 12, low: 9, close: 11 },
    { timestamp: '2026-08-20T10:00:00Z', open: 11, high: 13, low: 10, close: 12 }
  ]);
} catch { duplicateRejected = true; }
assert(duplicateRejected, 'duplicate Resin timestamps should be rejected');

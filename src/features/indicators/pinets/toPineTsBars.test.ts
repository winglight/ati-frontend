import { toPineTsBars, toPineTsTimeframe } from './toPineTsBars';

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };
const bars = toPineTsBars([{
  timestamp: '2026-08-21T00:00:00.000Z',
  open: 10,
  high: 12,
  low: 9,
  close: 11,
  volume: 100
}], '5m');

assert(toPineTsTimeframe('1h') === '60' && toPineTsTimeframe('1d') === 'D', 'ATI timeframes should normalize to PineTS values');
assert(bars[0]?.openTime === Date.parse('2026-08-21T00:00:00.000Z'), 'bar open time should use the source timestamp');
assert(bars[0]?.closeTime === bars[0]!.openTime + 300_000 - 1, 'bar close time should follow the selected timeframe');

console.log('PineTS OHLCV conversion tests passed');

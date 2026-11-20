import { applyMarketPriceToBars, floorTimestampToInterval } from './barLifecycle';
import { resolveAggregationWindow } from '@services/marketApi';
import type { MarketBar } from '@features/dashboard/types';

const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

const base: MarketBar[] = [{
  timestamp: '2026-03-09T14:25:00.000Z',
  open: 100,
  high: 102,
  low: 99,
  close: 101,
  volume: 10
}];

assert(
  floorTimestampToInterval('2026-03-09T14:30:00.000Z', 300) === '2026-03-09T14:30:00.000Z',
  'exact boundary should stay in the new bucket'
);

const sameBucket = applyMarketPriceToBars(base, {
  price: 103,
  updatedAt: '2026-03-09T14:29:59.000Z',
  intervalSeconds: 300,
  existingBarIsProvisional: true
});
assert(sameBucket.bars.length === 1, 'same bucket should not append');
assert(sameBucket.bars[0]?.open === 100, 'same bucket should preserve open');
assert(sameBucket.bars[0]?.high === 103, 'same bucket should expand high');
assert(sameBucket.bars[0]?.close === 103, 'same bucket should update close');

const boundary = applyMarketPriceToBars(sameBucket.bars, {
  price: 104,
  updatedAt: '2026-03-09T14:30:00.000Z',
  intervalSeconds: 300
});
assert(boundary.bars.length === 2, 'boundary should append a new bucket');
assert(boundary.bars[1]?.timestamp === '2026-03-09T14:30:00.000Z', 'new bucket should align');
assert(boundary.bars[1]?.open === 104, 'new bucket should open from its first observed price');

const nextBoundary = applyMarketPriceToBars(boundary.bars, {
  price: 105,
  updatedAt: '2026-03-09T14:35:00.000Z',
  intervalSeconds: 300
});
assert(nextBoundary.bars.length === 3, 'successive boundaries should keep prior provisional bars');
assert(nextBoundary.bars[1]?.timestamp === '2026-03-09T14:30:00.000Z', 'prior provisional bar should remain');
assert(nextBoundary.bars[2]?.timestamp === '2026-03-09T14:35:00.000Z', 'new provisional bar should append');

const late = applyMarketPriceToBars(nextBoundary.bars, {
  price: 90,
  updatedAt: '2026-03-09T14:28:00.000Z',
  intervalSeconds: 300
});
assert(late.changed === false && late.reason === 'late', 'late ticker should not overwrite newer bars');
assert(late.bars === nextBoundary.bars, 'ignored ticker should preserve array identity');

const daily = applyMarketPriceToBars(base, {
  price: 106,
  updatedAt: '2026-03-10T00:00:00.000Z',
  intervalSeconds: 86400
});
assert(daily.changed === false && daily.reason === 'unsupported', 'daily bars must remain server/session aligned');

for (const timeframe of ['1m', '5m', '15m', '1h']) {
  const { intervalSeconds } = resolveAggregationWindow(timeframe);
  const first = applyMarketPriceToBars([], {
    price: 26599.25, updatedAt: '2026-11-20T02:00:03Z', intervalSeconds
  });
  const latest = applyMarketPriceToBars(first.bars, {
    price: 26430.5, updatedAt: '2026-11-20T02:00:08Z', intervalSeconds,
    existingBarIsProvisional: true
  });
  assert(latest.bars[0]?.close === 26430.5, `${timeframe} must reflect the latest price in the current bar`);
}

console.log('bar lifecycle tests passed');

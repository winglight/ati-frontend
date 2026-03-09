const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

import marketReducer, { setMarketKlineSnapshot, setTickerSnapshot, upsertMarketBar } from './marketSlice';

let state = marketReducer(undefined, { type: 'market/init' });

state = marketReducer(
  state,
  setMarketKlineSnapshot({
    symbol: 'MNQ',
    timeframe: '5m',
    intervalSeconds: 300,
    durationSeconds: 86400,
    bars: [
      {
        timestamp: '2026-03-09T14:25:00.000Z',
        open: 24300,
        high: 24310,
        low: 24298,
        close: 24305,
        volume: 10
      }
    ],
    end: '2026-03-09T14:25:00.000Z'
  })
);

state = marketReducer(
  state,
  upsertMarketBar({
    bar: {
      timestamp: '2026-03-09T14:26:00.000Z',
      open: 24305,
      high: 24316.75,
      low: 24303.75,
      close: 24308.75,
      volume: 1701
    },
    timeframe: '5m',
    intervalSeconds: 60,
    durationSeconds: 86400
  })
);

const aggregatedBar = state.kline?.bars[0];
assert(state.kline?.bars.length === 1, '1m realtime bars should be folded into the existing 5m bucket');
assert(aggregatedBar?.timestamp === '2026-03-09T14:25:00.000Z', 'aggregated bucket should stay anchored at 14:25');
assert(aggregatedBar?.open === 24300, 'aggregated 5m bucket should preserve the original open');
assert(aggregatedBar?.high === 24316.75, 'aggregated 5m bucket should raise the high from incoming 1m bars');
assert(aggregatedBar?.low === 24298, 'aggregated 5m bucket should preserve the lowest low');
assert(aggregatedBar?.close === 24308.75, 'aggregated 5m bucket should use the latest incoming close');
assert(aggregatedBar?.volume === 1711, 'aggregated 5m bucket should accumulate volume from incoming 1m bars');

state = marketReducer(
  state,
  setMarketKlineSnapshot({
    symbol: 'MNQ',
    timeframe: '1m',
    intervalSeconds: 60,
    durationSeconds: 3600,
    bars: [
      {
        timestamp: '2026-03-09T14:30:00.000Z',
        open: 24310,
        high: 24312,
        low: 24309.5,
        close: 24311,
        volume: 5
      }
    ],
    end: '2026-03-09T14:30:00.000Z'
  })
);

state = marketReducer(
  state,
  upsertMarketBar({
    bar: {
      timestamp: '2026-03-09T14:30:00.000Z',
      open: 24310,
      high: 24313,
      low: 24309.25,
      close: 24312.5,
      volume: 6
    },
    timeframe: '1m',
    intervalSeconds: 60,
    durationSeconds: 3600
  })
);

const replacedBar = state.kline?.bars[0];
assert(replacedBar?.volume === 6, 'same-interval realtime bars should replace the existing bucket instead of double-counting volume');
assert(replacedBar?.close === 24312.5, 'same-interval realtime bars should overwrite the latest close');

state = marketReducer(
  state,
  setMarketKlineSnapshot({
    symbol: 'MNQ',
    timeframe: '5m',
    intervalSeconds: 300,
    durationSeconds: 86400,
    bars: [
      {
        timestamp: '2026-03-09T14:25:00.000Z',
        open: 24300,
        high: 24310,
        low: 24298,
        close: 24305,
        volume: 10
      }
    ],
    end: '2026-03-09T14:25:00.000Z'
  })
);

state = marketReducer(
  state,
  setTickerSnapshot({
    symbol: 'MNQ',
    last: 24308.75,
    close: 24301,
    updatedAt: '2026-03-09T14:26:30.000Z'
  })
);

const partialFiveMinuteBar = state.kline?.bars[0];
assert(state.kline?.bars.length === 1, 'ticker updates inside an open 5m bucket should update the current bar');
assert(partialFiveMinuteBar?.timestamp === '2026-03-09T14:25:00.000Z', 'partial 5m bar should remain anchored to the active bucket');
assert(partialFiveMinuteBar?.close === 24308.75, 'ticker updates should move the current 5m close before the bucket closes');

state = marketReducer(
  state,
  setMarketKlineSnapshot({
    symbol: 'MNQ',
    timeframe: '5m',
    intervalSeconds: 300,
    durationSeconds: 86400,
    bars: [
      {
        timestamp: '2026-03-09T14:25:00.000Z',
        open: 24300,
        high: 24310,
        low: 24298,
        close: 24305,
        volume: 10
      }
    ],
    end: '2026-03-09T14:25:00.000Z'
  })
);

state = marketReducer(
  state,
  setTickerSnapshot({
    symbol: 'MNQ',
    last: 24312.25,
    close: 24301,
    updatedAt: '2026-03-09T14:30:10.000Z'
  })
);

const livePartialBar = state.kline?.bars[state.kline.bars.length - 1];
assert(state.kline?.bars.length === 2, 'ticker updates should create the next partial 5m bucket before close');
assert(livePartialBar?.timestamp === '2026-03-09T14:30:00.000Z', 'new partial 5m bucket should start at the floored current interval');
assert(livePartialBar?.open === 24305, 'new partial 5m bucket should open from the previous close');
assert(livePartialBar?.close === 24312.25, 'new partial 5m bucket should track live ticker price immediately');

console.log('marketSlice realtime aggregation tests passed');

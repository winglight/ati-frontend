const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

import marketReducer, {
  applyMarketPriceToKline,
  resetMarketHistory,
  setSelectedSymbol,
  setSelectedTimeframe,
  setBuiltinIndicatorSnapshot,
  setMarketKlineSnapshot,
  setMarketNewsList,
  setTickerSnapshot,
  upsertMarketBar
} from './marketSlice';
import { fetchMarketSnapshot } from '@store/thunks/fetchMarketSnapshot';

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
assert(state.kline?.bars.length === 1, 'ticker snapshots should not synthesize Kline bars');
assert(partialFiveMinuteBar?.timestamp === '2026-03-09T14:25:00.000Z', 'ticker snapshots should preserve the Kline bucket');
assert(partialFiveMinuteBar?.close === 24305, 'ticker snapshots should not overwrite bar-stream close prices');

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
assert(state.kline?.bars.length === 1, 'ticker snapshots should not create a new Kline bucket');
assert(livePartialBar?.timestamp === '2026-03-09T14:25:00.000Z', 'bar-stream bucket should remain authoritative');
assert(livePartialBar?.open === 24300, 'ticker snapshots should preserve the bar-stream open');
assert(livePartialBar?.close === 24305, 'ticker snapshots should preserve the bar-stream close');

state = marketReducer(
  state,
  applyMarketPriceToKline({
    symbol: 'MNQ',
    timeframe: '5m',
    intervalSeconds: 300,
    price: 24308.75,
    updatedAt: '2026-03-09T14:29:59.000Z'
  })
);
assert(state.kline?.bars.length === 1, 'same-bucket price event should update without appending');
assert(state.kline?.bars[0]?.close === 24305, 'same-bucket ticker should not overwrite an authoritative bar');

state = marketReducer(
  state,
  applyMarketPriceToKline({
    symbol: 'MNQ',
    timeframe: '5m',
    intervalSeconds: 300,
    price: 24312.25,
    updatedAt: '2026-03-09T14:30:00.000Z'
  })
);
state = marketReducer(
  state,
  applyMarketPriceToKline({
    symbol: 'MNQ',
    timeframe: '5m',
    intervalSeconds: 300,
    price: 24315,
    updatedAt: '2026-03-09T14:35:00.000Z'
  })
);
assert(state.kline?.bars.length === 3, 'successive price boundaries should persist both provisional bars');
assert(state.kline?.bars[1]?.timestamp === '2026-03-09T14:30:00.000Z', '14:30 provisional should remain');
assert(state.kline?.bars[2]?.timestamp === '2026-03-09T14:35:00.000Z', '14:35 provisional should append');
assert(Boolean(state.provisionalBarTimestamps['2026-03-09T14:30:00.000Z']), 'provisional metadata should be tracked');

state = marketReducer(
  state,
  applyMarketPriceToKline({
    symbol: 'MNQ',
    timeframe: '5m',
    intervalSeconds: 300,
    price: 24316,
    updatedAt: '2026-03-09T14:35:30.000Z',
    volumeDelta: 7
  })
);
assert(state.kline?.bars[2]?.volume === 7, 'ticker volume deltas should populate the latest provisional bar');

state = marketReducer(
  state,
  upsertMarketBar({
    symbol: 'MNQ',
    timeframe: '5m',
    intervalSeconds: 300,
    bar: {
      timestamp: '2026-03-09T14:30:00.000Z',
      open: 24309,
      high: 24320,
      low: 24307,
      close: 24318,
      volume: 99
    }
  })
);
assert(state.kline?.bars[1]?.close === 24318, 'authoritative bar should replace provisional OHLC');
assert(!state.provisionalBarTimestamps['2026-03-09T14:30:00.000Z'], 'authoritative bar should clear provisional metadata');
assert(state.kline?.bars[2]?.timestamp === '2026-03-09T14:35:00.000Z', 'newer provisional should survive reconciliation');

state = marketReducer(state, fetchMarketSnapshot.pending('snapshot-request', { symbol: 'MNQ', timeframe: '5m' }));
state = marketReducer(
  state,
  fetchMarketSnapshot.fulfilled(
    {
      symbol: 'MNQ',
      timeframe: '5m',
      kline: {
        symbol: 'MNQ',
        timeframe: '5m',
        intervalSeconds: 300,
        durationSeconds: 86400,
        bars: [
          {
            timestamp: '2026-03-09T14:30:00.000Z',
            open: 24309,
            high: 24320,
            low: 24307,
            close: 24318,
            volume: 99
          }
        ],
        end: '2026-03-09T14:30:00.000Z'
      },
      availability: null,
      ticker: null
    },
    'snapshot-request',
    {
      symbol: 'MNQ',
      timeframe: '5m',
      durationSeconds: 86400,
      requireRealtime: true
    }
  )
);
assert(state.kline?.bars.length === 2, 'snapshot refresh should retain a newer provisional bucket');
assert(state.kline?.bars[0]?.timestamp === '2026-03-09T14:30:00.000Z', 'snapshot should remain authoritative through its latest bucket');
assert(state.kline?.bars[1]?.timestamp === '2026-03-09T14:35:00.000Z', 'snapshot refresh should not erase the newer provisional bucket');
assert(Boolean(state.provisionalBarTimestamps['2026-03-09T14:35:00.000Z']), 'retained provisional metadata should survive snapshot refresh');

state = marketReducer(state, setSelectedSymbol('ES'));
state = marketReducer(state, setSelectedTimeframe('1m'));
state = marketReducer(state, upsertMarketBar({
  symbol: 'NQ',
  timeframe: '1m',
  intervalSeconds: 60,
  bar: { timestamp: '2026-03-09T14:40:00.000Z', open: 1, high: 1, low: 1, close: 1, volume: 1 }
}));
assert(state.kline === null, 'a late bar for another symbol must not initialize the selected stream');

state = marketReducer(state, setBuiltinIndicatorSnapshot({
  schemaVersion: 'market_indicator_series.v1',
  symbol: 'ES',
  timeframe: '1m',
  revision: 2,
  asOf: '2026-09-13T00:00:00Z',
  series: []
}));
state = marketReducer(state, setMarketNewsList({
  schemaVersion: 'market_news_list.v1',
  symbol: 'ES',
  revision: 3,
  asOf: '2026-09-13T00:00:00Z',
  items: []
}));
assert(state.builtinIndicators?.revision === 2, 'matching built-in indicators should be retained');
assert(state.news?.revision === 3, 'matching market news should be retained');

state = marketReducer(state, setSelectedSymbol('NQ'));
assert(state.builtinIndicators === null, 'symbol changes should clear built-in indicator data');
assert(state.news === null, 'symbol changes should clear market news data');

console.log('marketSlice realtime aggregation tests passed');

const retainedBars = state.kline?.bars;
state = marketReducer(state, fetchMarketSnapshot.pending('failed-refresh', { symbol: 'MNQ', timeframe: '5m' }));
state = marketReducer(state, fetchMarketSnapshot.rejected(
  new Error('HTTP 504'), 'failed-refresh', { symbol: 'MNQ', timeframe: '5m' }
));
assert(state.status === 'failed', 'the request error should remain visible for retry');
assert(state.kline?.bars === retainedBars, 'a failed history request must preserve displayed bars');

const snapshotArgs = (symbol: string) => ({
  symbol, timeframe: '1m', requestKey: `${symbol}|1m|300`
});
const snapshotPayload = (symbol: string) => ({
  ...snapshotArgs(symbol), availability: null, ticker: null,
  kline: {
    symbol, timeframe: '1m', intervalSeconds: 60, durationSeconds: 300,
    bars: [{ timestamp: '2026-10-01T00:00:00Z', open: 10, high: 12, low: 9, close: 11, volume: 5 }],
    end: '2026-10-01T00:00:00Z'
  }
});
// Revisit assets while a refresh for the previous chart is still in flight.
let switching = marketReducer(undefined, { type: 'init' });
for (const [index, symbol] of ['MNQ', 'SDEV', 'VEEA', 'MEDS', 'MNQ', 'SDEV'].entries()) {
  switching = marketReducer(switching, setSelectedSymbol(symbol));
  switching = marketReducer(switching, resetMarketHistory({ requestKey: snapshotArgs(symbol).requestKey, initialTargetBars: 300 }));
  assert(switching.status !== 'loading', 'switching must release the previous chart request');
  assert(switching.lastSnapshotAt === null, 'cleared chart data must not inherit the previous cooldown');
  const requestId = `switch-${index}`;
  switching = marketReducer(switching, fetchMarketSnapshot.pending(requestId, snapshotArgs(symbol)));
  if (index > 0) {
    switching = marketReducer(switching, fetchMarketSnapshot.fulfilled(snapshotPayload('OLD'), `refresh-${index - 1}`, snapshotArgs('OLD')));
    switching = marketReducer(switching, fetchMarketSnapshot.rejected(new Error('late failure'), `refresh-${index - 1}`, snapshotArgs('OLD')));
    assert(switching.status === 'loading', 'late success/failure must not change the current request status');
    assert(switching.kline === null, 'late responses must not populate the newly selected chart');
  }
  switching = marketReducer(switching, fetchMarketSnapshot.fulfilled(snapshotPayload(symbol), requestId, snapshotArgs(symbol)));
  assert(switching.status === 'succeeded' && switching.kline?.symbol === symbol, 'every visit must load the selected chart');
  switching = marketReducer(switching, fetchMarketSnapshot.pending(`refresh-${index}`, snapshotArgs(symbol)));
}
switching = marketReducer(switching, resetMarketHistory({ requestKey: 'SDEV|1m|600', initialTargetBars: 600 }));
assert(switching.status === 'idle', 'a new history plan must release the previous loading request');
switching = marketReducer(switching, fetchMarketSnapshot.fulfilled(snapshotPayload('SDEV'), 'refresh-5', snapshotArgs('SDEV')));
assert(switching.status === 'idle', 'a superseded completion must not relock the history plan');

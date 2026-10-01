import assert from 'node:assert/strict';
import test from 'node:test';
import { configureStore } from '@reduxjs/toolkit';
import type { RootState } from '@store/index';
import marketReducer, { resetMarketHistory, setSelectedSymbol } from '@store/slices/marketSlice';
import { fetchMarketSnapshot } from './fetchMarketSnapshot';

test('snapshot deduplication blocks only the same chart and allows revisits', async () => {
  const store = configureStore({ reducer: { market: marketReducer } });
  // Missing authentication deliberately ends admitted requests before any network IO.
  const getState = () => ({ ...store.getState(), auth: { token: null } }) as unknown as RootState;
  const oldArgs = { symbol: 'MEDS', timeframe: '1m', requestKey: 'MEDS|1m|300' };
  store.dispatch(fetchMarketSnapshot.pending('old-request', oldArgs));
  const duplicate = await fetchMarketSnapshot(oldArgs)(store.dispatch, getState, undefined);
  assert(fetchMarketSnapshot.rejected.match(duplicate));
  assert.equal(duplicate.meta.condition, true);

  const nextArgs = { symbol: 'MNQ', timeframe: '1m', requestKey: 'MNQ|1m|300' };
  const next = await fetchMarketSnapshot(nextArgs)(store.dispatch, getState, undefined);
  assert(fetchMarketSnapshot.rejected.match(next));
  assert.equal(next.meta.condition, false, 'a different chart must be admitted during loading');
  assert.match(next.error.message ?? '', /访问令牌/);

  for (const symbol of ['SDEV', 'VEEA', 'MEDS', 'MNQ']) {
    store.dispatch(setSelectedSymbol(symbol));
    const args = { ...nextArgs, symbol, requestKey: `${symbol}|1m|300` };
    store.dispatch(resetMarketHistory({ requestKey: args.requestKey, initialTargetBars: 300 }));
    const result = await fetchMarketSnapshot(args)(store.dispatch, getState, undefined);
    assert(fetchMarketSnapshot.rejected.match(result));
    assert.equal(result.meta.condition, false, `returning to ${symbol} must start a request`);
  }
});

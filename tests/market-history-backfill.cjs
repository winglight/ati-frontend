const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { createSlice, createAsyncThunk } = require('@reduxjs/toolkit');

// Execute the real thunk/reducer with only the network boundary mocked.
let responses = [], calls = [];
class MarketApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
const dedupeMarketBars = bars => [...new Map(bars.map(bar => [bar.timestamp, bar])).values()]
  .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
const api = {
  MarketApiError, dedupeMarketBars, mapMarketBar: value => value,
  fetchMarketHistorical: async (_token, params) => {
    calls.push(params);
    const result = responses.shift() ?? { items: [] };
    if (result instanceof Error) throw result;
    return result;
  }
};
const snapshot = createAsyncThunk('market/fetchSnapshot', async () => null);
const initialize = createAsyncThunk('dashboard/initialize', async () => null);
let earlier;
function load(file) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  const module = { exports: {} };
  const mocks = {
    '@reduxjs/toolkit': { createSlice, createAsyncThunk },
    '@services/marketApi': api,
    '@features/market/history/initialBarLoadPolicy': { EARLIER_PAGE_TARGET_BARS: 500, MAX_CACHED_KLINE_BARS: 20000 },
    '@store/thunks/fetchMarketSnapshot': { fetchMarketSnapshot: snapshot },
    '@store/thunks/fetchEarlierMarketBars': { fetchEarlierMarketBars: earlier },
    '@store/thunks/initializeDashboard': { initializeDashboard: initialize },
    '@features/market/bars/barLifecycle': { applyMarketPriceToBars: () => { throw new Error('unexpected live-price operation'); } }
  };
  vm.runInNewContext(compiled.outputText, {
    module, exports: module.exports, require: name => {
      if (!(name in mocks)) throw new Error(`Unmocked dependency ${name}`);
      return mocks[name];
    }, setTimeout: fn => setTimeout(fn, 0), clearTimeout, Date, console
  }, { filename: file });
  return module.exports;
}
earlier = load('src/store/thunks/fetchEarlierMarketBars.ts').fetchEarlierMarketBars;
const slice = load('src/store/slices/marketSlice.ts');
const reducer = slice.default;
const bar = timestamp => ({ timestamp, open: 10, high: 11, low: 9, close: 10, volume: 1 });
const key = 'QQQ|1d|test';
const before = '2026-06-29T04:00:00Z';
const args = { symbol: 'QQQ', timeframe: '1d', intervalSeconds: 86400, before, requestKey: key };
const kline = { symbol: 'QQQ', timeframe: '1d', intervalSeconds: 86400, durationSeconds: 86400 * 600, bars: [bar(before)], end: before };
function initial() {
  let state = reducer(undefined, { type: 'init' });
  state = reducer(state, slice.resetMarketHistory({ requestKey: key, initialTargetBars: 300 }));
  state = reducer(state, snapshot.pending('snapshot-1', { symbol: 'QQQ', timeframe: '1d', requestKey: key }));
  state = reducer(state, snapshot.fulfilled({ symbol: 'QQQ', timeframe: '1d', requestKey: key, kline,
    availability: { start: before, fileCount: 98 }, ticker: null }, 'snapshot-1', { symbol: 'QQQ', timeframe: '1d' }));
  return state;
}
async function run(queue, state = initial(), input = args, during) {
  responses = queue; calls = [];
  let current = state;
  const actions = [];
  const promise = earlier(input)(action => { actions.push(action); current = reducer(current, action); }, () => ({ auth: { token: 'test' }, market: current }), undefined);
  if (during) during(() => current, value => { current = value; }, promise);
  const result = await promise;
  return { state: current, result, actions };
}
(async () => {
  assert.equal(initial().history.hasEarlier, true, 'cache start must not disable older history');
  let out = await run([{ items: [bar('2026-06-26T04:00:00Z')] }]);
  assert.equal(out.result.meta.requestStatus, 'fulfilled');
  assert.equal(calls.length, 1);
  assert.equal(out.state.history.nextBefore, '2026-06-26T04:00:00Z');
  assert.equal(out.state.history.hasEarlier, true);
  out = await run([]);
  assert.equal(calls.length, 1, 'one request, no automatic rechecks');
  assert.equal(out.result.meta.requestStatus, 'rejected');
  assert.equal(out.state.history.nextBefore, before, 'empty cache must not skip cursor');
  assert.equal(out.state.history.earlierStatus, 'failed');
  assert.equal(out.state.history.hasEarlier, true);
  out = await run([new MarketApiError('missing', 404), { items: [bar('2026-06-26T04:00:00Z')] }]);
  assert.equal(out.result.meta.requestStatus, 'rejected');
  assert.equal(calls.length, 1, '404 does not fan out');
  out = await run([new MarketApiError('service', 503)]);
  assert.equal(calls.length, 1);
  assert.equal(out.result.meta.requestStatus, 'rejected');
  out = await run([{ items: [bar(before), bar('2026-06-26T04:00:00Z'), bar('2026-06-26T04:00:00Z')] }]);
  assert.equal(out.result.payload.bars.length, 1, 'filter end and dedupe');
  out = await run([{ items: [] }, { items: [bar('2026-06-26T04:00:00Z')] }], initial(), args, (_get, set) => {
    set(reducer(initial(), slice.resetMarketHistory({ requestKey: 'BTCUSD|1d|new', initialTargetBars: 300 })));
  });
  assert.equal(out.state.history.requestKey, 'BTCUSD|1d|new');
  assert.equal(out.state.history.nextBefore, null, 'late page cannot change new chart cursor');
  out = await run([], initial(), args, (_get, _set, promise) => promise.abort());
  assert.equal(out.result.meta.aborted, true);
  assert.ok(calls.length <= 1, 'abort stops further rechecks');
  const full = initial();
  const fullState = { ...full, kline: { ...kline, bars: Array(20000).fill(bar(before)) } };
  out = await run([], fullState);
  assert.equal(calls.length, 0, 'keep cache cap');
  assert.equal(out.result.meta.condition, true);
  responses = []; calls = [];
  const originalFetch = api.fetchMarketHistorical;
  api.fetchMarketHistorical = async (_token, params) => {
    calls.push(params);
    const friday = '2026-11-06T20:59:00Z';
    return { items: Date.parse(params.start) <= Date.parse(friday) ? [bar(friday)] : [] };
  };
  out = await run([], initial(), { ...args, timeframe: '1m', intervalSeconds: 60, before: '2026-11-09T14:30:00Z' });
  assert.equal(out.result.meta.requestStatus, 'fulfilled', 'expand over real weekend');
  assert.equal(out.result.payload.bars[0].timestamp, '2026-11-06T20:59:00Z');
  assert.equal(calls.length, 1);
  assert.ok(calls.every(call => call.end === calls[0].end));
  api.fetchMarketHistorical = originalFetch;
  // A snapshot/reset may replace Redux loading state while the HTTP request is
  // still active; the actual request lock must survive that reset.
  let release;
  api.fetchMarketHistorical = async (_token, params) => {
    calls.push(params);
    await new Promise(resolve => { release = resolve; });
    return { items: [bar('2026-06-26T04:00:00Z')] };
  };
  let blocked;
  const first = run([], initial(), args, () => {
    blocked = earlier(args)(() => {}, () => ({ auth: { token: 'test' }, market: initial() }), undefined);
  });
  assert.equal((await blocked).meta.condition, true, 'HTTP lock survives loading reset');
  assert.equal(calls.length, 1);
  release();
  await first;
  api.fetchMarketHistorical = originalFetch;
  out = await run([{ items: [bar('2026-06-26T04:00:00Z')] }]);
  assert.equal(out.result.meta.requestStatus, 'fulfilled', 'lock releases for next gesture');
  console.log('market-history-backfill: 12 scenarios passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

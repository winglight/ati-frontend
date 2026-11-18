import assert from 'node:assert/strict';
import { it } from 'node:test';
import { fetchScreenerDashboardSnapshot, fetchScreenerSummaries } from './screenersApi.js';

it('coalesces concurrent dashboard reads without tying them to one caller abort', async () => {
  const original = globalThis.fetch;
  let requests = 0;
  let finish: (response: Response) => void = () => {};
  globalThis.fetch = async () => {
    requests += 1;
    return new Promise(resolve => { finish = resolve; });
  };
  try {
    const firstCaller = new AbortController();
    const first = fetchScreenerDashboardSnapshot('shared', firstCaller.signal);
    const second = fetchScreenerDashboardSnapshot('shared');
    firstCaller.abort();
    finish(new Response(JSON.stringify({ sequence: 1 })));
    await assert.rejects(first, { name: 'AbortError' });
    assert.deepEqual(await second, { sequence: 1 });
    assert.equal(requests, 1);
  } finally { globalThis.fetch = original; }
});

it('loads persisted candidates independently of an empty current runtime', async () => {
  const originalFetch = globalThis.fetch;
  const paths: string[] = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), 'http://localhost');
    paths.push(url.pathname);
    const payload = url.pathname === '/screeners/summary'
      ? { items: [{ definition: { id: 's1', name: 'Test' }, runtime: { summary: { candidateCount: 0 } } }] }
      : url.pathname.endsWith('/s1') ? { id: 's1', customFields: [], filters: [], discoverySources: [] } : { candidateCount: 15, cycleCount: 9, items: [
          { id: 1, symbol: 'BIYA', cycle_id: 'latest', duplicate_count: 3 },
          { id: 3, symbol: 'VBIO', cycle_id: 'latest', duplicate_count: 8 },
          { id: 2, symbol: 'BIYA', cycle_id: 'second' }
        ] };
    if (url.pathname.endsWith('/candidates')) {
      assert.equal(url.searchParams.get('lifecycle'), 'CANDIDATE');
      assert.equal(url.searchParams.get('limit'), '100');
    }
    return new Response(JSON.stringify(payload), { status: 200 });
  };
  try {
    const response = await fetchScreenerSummaries();
    assert.deepEqual(paths, ['/screeners/summary', '/screeners/definitions/s1/runtime/candidates', '/screeners/definitions/s1']);
    assert.equal(response.items[0].runtime?.summary?.candidateCount, 0);
    assert.equal(response.items[0].recentCandidates?.candidateCount, 2);
    assert.equal(response.items[0].recentCandidates?.items.length, 2);
    assert.equal(response.items[0].recentCandidates?.items[0].duplicate_count, 3);
    assert.equal(response.items[0].recentCandidates?.cycleId, 'latest');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

it('keeps runtime controls available and surfaces candidate API failures', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => new Response(JSON.stringify(
    String(input).endsWith('/summary')
      ? { items: [{ definition: { id: 's1', name: 'Test' }, runtime: { state: 'RUNNING' } }] }
      : { code: 'screeners_database_unavailable' }
  ), { status: String(input).endsWith('/summary') ? 200 : 503 });
  try {
    const response = await fetchScreenerSummaries();
    assert.equal(response.items[0].runtime?.state, 'RUNNING');
    assert.equal(response.items[0].recentCandidatesError, 'screeners_database_unavailable');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

it('keeps mobile summaries metadata-only and reads four candidates for the selected scanner', async () => {
  const {fetchScreenerCandidates,fetchScreenerConditions} = await import('./screenersApi.js');
  const originalFetch = globalThis.fetch;
  const urls: URL[] = [];
  globalThis.fetch = async input => {
    const url = new URL(String(input), 'http://localhost'); urls.push(url);
    return new Response(JSON.stringify(url.pathname.endsWith('/summary')
      ? {items:[{definition:{id:'visible-fixture',name:'Visible'},runtime:{state:'PAUSED'}},
                {definition:{id:'hidden-fixture',name:'Hidden'},runtime:{state:'PAUSED'}}]}
      : {items:[],total:0}), {status:200});
  };
  try {
    const snapshot = await fetchScreenerSummaries(undefined,{summaryOnly:true});
    assert.equal(snapshot.items.length,2);
    assert.equal(urls.length,1,'summary must not prefetch every scanner definition and candidate page');
    assert.equal(urls[0].searchParams.get('view'),'mobile');
    await fetchScreenerCandidates('visible-fixture',{limit:4,lifecycle:'CANDIDATE',view:'mobile'});
    assert.equal(urls.length,2);
    assert.equal(urls[1].pathname,'/screeners/definitions/visible-fixture/runtime/candidates');
    assert.equal(urls[1].searchParams.get('view'),'mobile');
    assert.equal(urls[1].searchParams.get('limit'),'4');
    await fetchScreenerConditions('visible-fixture');
    assert.equal(urls[2].searchParams.get('view'),'conditions');
  } finally {globalThis.fetch=originalFetch;}
});

it('BUG646 selector bootstrap bypasses the sequential summary and does not prefetch hidden runtimes', async () => {
  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = async (input) => {
    urls.push(new URL(String(input), 'http://localhost').pathname);
    return new Response(JSON.stringify({ items: [{ id: 'first', name: 'First' }, { id: 'hidden', name: 'Hidden' }] }), { status: 200 });
  };
  try {
    const result = await fetchScreenerSummaries(undefined, { definitionsOnly: true });
    assert.deepEqual(urls, ['/screeners/definitions']);
    assert.equal(result.items.length, 2);
    assert.equal(result.items[0].runtime, null, 'unknown runtime is not fabricated as stopped or zero');
  } finally { globalThis.fetch = originalFetch; }
});


it('BUG728 maps real compact definition rows before requesting the selected dashboard', async () => {
  const { fetchScreenerDashboardSnapshot } = await import('./screenersApi.js');
  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = async input => {
    const path = new URL(String(input), 'http://localhost').pathname;
    urls.push(path);
    return new Response(JSON.stringify(path.endsWith('/definitions') ? {items: [
      {screener_id: 'first', name: 'First', revision: 2, timezone: 'America/New_York', adapterBinding: {bindingId: 'broker'}},
      {screener_id: 'hidden', name: 'Hidden'}
    ]} : {screenerId: 'first'}), {status: 200});
  };
  try {
    const result = await fetchScreenerSummaries(undefined, {definitionsOnly: true});
    assert.deepEqual(result.items.map(item => item.definition.id), ['first', 'hidden']);
    assert.equal(result.items[0].definition.timezone, 'America/New_York');
    assert.equal(result.items[0].definition.adapterBinding?.bindingId, 'broker');
    await fetchScreenerDashboardSnapshot(result.items[0].definition.id);
    assert.deepEqual(urls, ['/screeners/definitions', '/screeners/definitions/first/runtime/dashboard']);
  } finally { globalThis.fetch = originalFetch; }
});

it('BUG728 rejects missing and conflicting definition identities instead of creating undefined selection', async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const row of [{name: 'Missing'}, {screener_id: ''}, {id: 'undefined'}, {id: 'a', screener_id: 'b'}]) {
      globalThis.fetch = async () => new Response(JSON.stringify({items: [row]}), {status: 200});
      await assert.rejects(fetchScreenerSummaries(undefined, {definitionsOnly: true}), /screeners_invalid_response/);
    }
  } finally { globalThis.fetch = originalFetch; }
});

it('BUG728 never sends a dashboard request for corrupt selected identity', async () => {
  const {fetchScreenerDashboardSnapshot} = await import('./screenersApi.js');
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return new Response('{}'); };
  try {
    for (const id of [undefined, null, '', 'undefined', 'null']) {
      assert.throws(() => fetchScreenerDashboardSnapshot(id as unknown as string), /screeners_invalid_response/);
    }
    assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

it('BUG728 real selector thunk stores canonical IDs and loads only the chosen dashboard', async () => {
  const {configureStore} = await import('@reduxjs/toolkit');
  const {default: reducer} = await import('../store/slices/screenersSlice.js');
  const {loadScreenerSummaries, loadScreenerDashboard} = await import('../store/thunks/screeners.js');
  const store = configureStore({reducer: {screeners: reducer}});
  const originalFetch = globalThis.fetch;
  const paths: string[] = [];
  globalThis.fetch = async input => {
    const path = new URL(String(input), 'http://localhost').pathname;
    paths.push(path);
    return new Response(JSON.stringify(path.endsWith('/definitions') ? {items: [
      {screener_id: 'selected', name: 'Selected'}, {screener_id: 'other', name: 'Other'}
    ]} : {}), {status: 200});
  };
  try {
    await store.dispatch(loadScreenerSummaries({definitionsOnly: true}));
    assert.deepEqual(store.getState().screeners.order, ['selected', 'other']);
    assert.equal(store.getState().screeners.itemsById.undefined, undefined);
    await store.dispatch(loadScreenerDashboard(store.getState().screeners.order[0]));
    assert.deepEqual(paths, ['/screeners/definitions', '/screeners/definitions/selected/runtime/dashboard']);
  } finally { globalThis.fetch = originalFetch; }
});

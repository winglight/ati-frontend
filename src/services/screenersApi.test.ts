import assert from 'node:assert/strict';
import { it } from 'node:test';
import { fetchScreenerSummaries } from './screenersApi.js';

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

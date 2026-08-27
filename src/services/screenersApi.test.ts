import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { fetchScreenerSummaries } from './screenersApi.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('fetchScreenerSummaries', () => {
  it('accepts the canonical gateway summary envelope', async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({
      items: [{
        definition: { id: 'one', name: 'One' },
        runtime: { state: 'RUNNING' }
      }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });

    const result = await fetchScreenerSummaries();
    assert.equal(result.items[0]?.definition.id, 'one');
    assert.equal(result.items[0]?.runtime?.state, 'RUNNING');
  });

  it('accepts a legacy bare definition array', async () => {
    globalThis.fetch = async () => new Response(JSON.stringify([
      { id: 'legacy', name: 'Legacy Screener' }
    ]), { status: 200, headers: { 'Content-Type': 'application/json' } });

    const result = await fetchScreenerSummaries();
    assert.equal(result.items[0]?.definition.id, 'legacy');
    assert.equal(result.items[0]?.runtime, null);
  });

  it('falls back to definitions when the summary endpoint is unavailable', async () => {
    const paths: string[] = [];
    globalThis.fetch = async (input) => {
      const path = String(input);
      paths.push(path);
      if (path.endsWith('/screeners/summary')) {
        return new Response(JSON.stringify({ detail: 'Not Found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify({
        items: [{ id: 'fallback', name: 'Fallback Screener' }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    const result = await fetchScreenerSummaries();
    assert.deepEqual(paths, ['/screeners/summary', '/screeners/definitions']);
    assert.equal(result.items[0]?.definition.id, 'fallback');
  });

  it('falls back when a successful summary response has no JSON body', async () => {
    globalThis.fetch = async (input) => String(input).endsWith('/screeners/summary')
      ? new Response('', { status: 200, headers: { 'Content-Type': 'application/json' } })
      : new Response(JSON.stringify({ items: [{ id: 'stored', name: 'Stored Screener' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });

    const result = await fetchScreenerSummaries();
    assert.equal(result.items[0]?.definition.id, 'stored');
  });
});

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fetchLogs, LogsApiError} from './logsApi';
import logsReducer from '@store/slices/logsSlice';
import {fetchLogs as loadLogs} from '@store/thunks/logs';

test('scan limit preserves the real module catalog without returning log bodies', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({detail: {
    code: 'log_query_scan_limit', available_modules: ['algo_trader_backend', 'risk_service'], message: 'untrusted diagnostic'
  }}), {status: 413});
  try {
    await assert.rejects(fetchLogs(), error => error instanceof LogsApiError &&
      error.availableModules.join(',') === 'algo_trader_backend,risk_service' && !error.message.includes('untrusted diagnostic'));
  } finally {globalThis.fetch = previous;}
});

test('only the current failed query may update the recovery catalog', () => {
  const pending = logsReducer(undefined, loadLogs.pending('current', undefined));
  const payload = {message: 'Select one module', availableModules: ['algo_trader_backend']};
  const stale = logsReducer(pending, loadLogs.rejected(null, 'old', undefined, payload));
  assert.deepEqual(stale.availableModules, []);
  const current = logsReducer(pending, loadLogs.rejected(null, 'current', undefined, payload));
  assert.deepEqual(current.availableModules, payload.availableModules);
  assert.equal(current.error, payload.message);
  assert.equal(current.entries.length, 0);
});

test('recent snapshots keep totals unknown and send Request ID filtering to the server', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = new URL(String(input), 'http://localhost');
    assert.equal(url.searchParams.get('request_id'), 'request / target');
    return new Response(JSON.stringify({entries: [{message: 'server snapshot', sequence: 2}],
      pagination: {total: null}, query_status: {complete: false}}), {status: 200});
  };
  try {
    const result = await fetchLogs({requestId: 'request / target'});
    assert.equal(result.totalKnown, false);
    assert.equal(result.entries[0].message, 'server snapshot');
    const pending = logsReducer(undefined, loadLogs.pending('snapshot', undefined));
    const state = logsReducer(pending, loadLogs.fulfilled(result, 'snapshot', undefined));
    assert.equal(state.totalKnown, false);
    assert.equal(state.entries.length, 1);
  } finally {globalThis.fetch = previous;}
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import reducer, {
  initialScreenersState,
  screenersRealtimeUnavailable,
  screenersRealtimeEnvelopeReceived,
  screenersSnapshotRequested
} from './screenersSlice.js';
import { loadScreenerSummaries } from '@store/thunks/screeners';

describe('screenersSlice realtime ordering', () => {
  it('hydrates the one-request dashboard summary', () => {
    const state = reducer(initialScreenersState, loadScreenerSummaries.fulfilled({
      items: [{
        definition: { id: 'small-cap-hod', name: 'Small Cap HOD' },
        runtime: { state: 'RUNNING', summary: { candidateCount: 4 } }
      }]
    }, 'request-1'));
    assert.deepEqual(state.order, ['small-cap-hod']);
    assert.equal(state.itemsById['small-cap-hod'].runtime?.state, 'RUNNING');
  });

  it('fails safely when the summary endpoint returns an invalid payload', () => {
    const state = reducer(
      initialScreenersState,
      loadScreenerSummaries.fulfilled(null as never, 'request-invalid')
    );
    assert.equal(state.status, 'failed');
    assert.equal(state.error, 'screeners_invalid_response');
  });

  it('keeps live candidates and cycle results under runtime.summary after a REST snapshot', () => {
    const initial = reducer(initialScreenersState, loadScreenerSummaries.fulfilled({
      items: [{
        definition: { id: 'small-cap-hod', name: 'Small Cap HOD' },
        runtime: { state: 'PREPARING', enabled: true, summary: { candidateCount: 0 } }
      }]
    }, 'request-live-summary'));
    const cycle = {
      cycleId: 'cycle-1',
      cycleAt: '2026-09-30T12:27:57Z',
      symbols: [{ symbolKey: 'conid:101', symbol: 'TEST', rank: 1, status: 'WATCHING' }],
      status: 'SUCCESS'
    };
    const state = reducer(initial, screenersRealtimeEnvelopeReceived({
      event: 'screener.runtime.summary',
      payload: {
        schemaVersion: 'screener.runtime-event.v1',
        eventType: 'screener.runtime.summary',
        screenerId: 'small-cap-hod',
        payload: { state: 'RUNNING', candidateCount: 1, eventCount: 2, lastCycleResult: cycle }
      }
    }));
    const runtime = state.itemsById['small-cap-hod'].runtime;
    assert.equal(runtime?.state, 'RUNNING');
    assert.equal(runtime?.enabled, true);
    assert.equal(runtime?.summary?.candidateCount, 1);
    assert.equal(runtime?.summary?.eventCount, 2);
    assert.deepEqual(runtime?.summary?.lastCycleResult, cycle);
    assert.equal(state.itemsById['small-cap-hod'].definition.name, 'Small Cap HOD');
    assert.equal(state.realtime.needsSnapshot, true, 'a changed cycle must refresh persisted results');
    const acknowledged = reducer(state, screenersSnapshotRequested());
    const unchanged = reducer(acknowledged, screenersRealtimeEnvelopeReceived({
      event: 'screener.runtime.summary',
      payload: { screenerId: 'small-cap-hod', payload: { state: 'RUNNING', lastCycleResult: cycle } }
    }));
    assert.equal(unchanged.realtime.needsSnapshot, false, 'unchanged cycles must not repeat HTTP requests');
  });

  it('preserves saved rounds when an empty live cycle or reconnect snapshot arrives', () => {
    const recentCandidates = { items: [{ id: 1, symbol: 'BIYA', cycle_id: 'earlier' }], candidateCount: 15 };
    let state = reducer(initialScreenersState, loadScreenerSummaries.fulfilled({ items: [{
      definition: { id: 'small-cap-hod', name: 'Small Cap HOD' },
      runtime: { state: 'RUNNING' }, recentCandidates
    }] }, 'saved-rounds'));
    for (const payload of [
      { screenerId: 'small-cap-hod', payload: { state: 'RUNNING', candidateCount: 0, lastCycleResult: { symbols: [] } } },
      { screenerId: 'small-cap-hod', snapshot: true, payload: { state: 'RUNNING', summary: { candidateCount: 0 } } }
    ]) {
      state = reducer(state, screenersRealtimeEnvelopeReceived({ event: 'screener.runtime.summary', payload }));
      assert.deepEqual(state.itemsById['small-cap-hod'].recentCandidates, recentCandidates);
      assert.equal(state.itemsById['small-cap-hod'].runtime?.summary?.candidateCount, 0);
    }
  });

  it('ignores out-of-order deltas and detects a sequence gap', () => {
    let state = reducer(initialScreenersState, screenersRealtimeEnvelopeReceived({
      event: 'screener.runtime.summary',
      sequence: 10,
      payload: { screenerId: 'small-cap-hod', state: 'RUNNING' }
    }));
    state = reducer(state, screenersRealtimeEnvelopeReceived({
      event: 'screener.runtime.summary',
      sequence: 9,
      payload: { screenerId: 'small-cap-hod', state: 'ERROR' }
    }));
    assert.equal(state.itemsById['small-cap-hod'].runtime?.state, 'RUNNING');
    assert.equal(state.realtime.ignoredOutOfOrder, 1);

    state = reducer(state, screenersRealtimeEnvelopeReceived({
      event: 'screener.runtime.summary',
      sequence: 12,
      payload: { screenerId: 'small-cap-hod', state: 'DEGRADED' }
    }));
    assert.equal(state.realtime.needsSnapshot, true);
    assert.equal(state.itemsById['small-cap-hod'].runtime?.state, 'DEGRADED');
  });

  it('accepts a reconnect snapshot and clears the gap marker', () => {
    const base = {
      ...initialScreenersState,
      realtime: { ...initialScreenersState.realtime, lastSequence: 12, needsSnapshot: true }
    };
    const state = reducer(base, screenersRealtimeEnvelopeReceived({
      event: 'screener.runtime.summary',
      sequence: 20,
      payload: {
        snapshot: true,
        screenerId: 'small-cap-hod',
        runtime: { state: 'RUNNING', summary: { candidateCount: 7 } }
      }
    }));
    assert.equal(state.realtime.needsSnapshot, false);
    assert.equal(state.realtime.lastSequence, 20);
    assert.equal(state.itemsById['small-cap-hod'].runtime?.state, 'RUNNING');
  });

  it('unwraps the gateway snapshot payload instead of replacing runtime with its envelope', () => {
    const state = reducer(initialScreenersState, screenersRealtimeEnvelopeReceived({
      event: 'screener.runtime.summary',
      payload: {
        snapshot: true,
        screenerId: 'small-cap-hod',
        payload: {
          state: 'ADAPTER_UNAVAILABLE',
          enabled: true,
          summary: { candidateCount: 2 }
        }
      }
    }));
    assert.equal(state.itemsById['small-cap-hod'].runtime?.state, 'ADAPTER_UNAVAILABLE');
    assert.equal(state.itemsById['small-cap-hod'].runtime?.enabled, true);
  });

  it('stores preview stage output by run without mixing runtime state', () => {
    const state = reducer(initialScreenersState, screenersRealtimeEnvelopeReceived({
      event: 'screener.preview.event',
      payload: {
        runId: 'preview-1',
        eventType: 'screener.preview.stage.completed',
        payload: { stage: 'FILTERS', count: 2, top10: [{ symbol: 'ABCD' }] }
      }
    }));
    assert.equal(state.previewByRunId['preview-1'].eventType, 'screener.preview.stage.completed');
    assert.deepEqual(state.order, []);
  });

  it('keeps the last stage result when a terminal preview event arrives', () => {
    let state = reducer(initialScreenersState, screenersRealtimeEnvelopeReceived({
      event: 'screener.preview.event',
      payload: {
        runId: 'preview-1',
        eventType: 'screener.preview.stage.completed',
        payload: { stage: 'FILTERS', count: 2, top10: [{ symbol: 'ABCD' }] }
      }
    }));
    state = reducer(state, screenersRealtimeEnvelopeReceived({
      event: 'screener.preview.event',
      payload: {
        runId: 'preview-1',
        eventType: 'screener.preview.completed',
        payload: { filters: 2, stagesCompleted: 4 }
      }
    }));
    assert.equal(state.previewByRunId['preview-1'].eventType, 'screener.preview.completed');
    assert.deepEqual(state.previewByRunId['preview-1'].lastStagePayload, {
      stage: 'FILTERS', count: 2, top10: [{ symbol: 'ABCD' }]
    });
  });

  it('merges supplemental fields and status into the evaluated rows shown by Preview', () => {
    let state = reducer(initialScreenersState, screenersRealtimeEnvelopeReceived({
      event: 'screener.preview.event',
      payload: {
        runId: 'preview-1',
        eventType: 'screener.preview.stage.completed',
        payload: {
          stage: 'DISCOVERY',
          top10: [{ symbolKey: 'conid:1', symbol: 'ABCD' }],
          evaluated: [{ symbolKey: 'conid:1', symbol: 'ABCD', status: 'PASS' }]
        }
      }
    }));
    state = reducer(state, screenersRealtimeEnvelopeReceived({
      event: 'screener.preview.event',
      payload: {
        runId: 'preview-1',
        eventType: 'screener.preview.completed',
        payload: { discovery: 1 }
      }
    }));
    state = reducer(state, screenersRealtimeEnvelopeReceived({
      event: 'screener.preview.event',
      payload: {
        runId: 'preview-1',
        eventType: 'screener.preview.enrichment.updated',
        payload: {
          symbolKey: 'conid:1',
          status: 'LOADING',
          enrichmentStage: 'MARKET_SNAPSHOT',
          fields: { price: 10.25 }
        }
      }
    }));

    const payload = state.previewByRunId['preview-1'].lastStagePayload as Record<string, unknown>;
    const evaluated = payload.evaluated as Array<Record<string, unknown>>;
    assert.equal(state.previewByRunId['preview-1'].eventType, 'screener.preview.completed');
    assert.equal(evaluated[0].price, 10.25);
    assert.equal(evaluated[0].enrichmentStatus, 'LOADING');
    assert.equal(evaluated[0].enrichmentStage, 'MARKET_SNAPSHOT');
  });
});


describe('Screeners availability', () => {
  it('retains existing data and shared connection without scheduling retries', () => {
    const before = { ...initialScreenersState, order: ['existing'],
      realtime: { ...initialScreenersState.realtime, connected: true, needsSnapshot: true } };
    const after = reducer(before, screenersRealtimeUnavailable());
    assert.equal(after.status, 'failed');
    assert.equal(after.error, 'screeners_service_unavailable');
    assert.deepEqual(after.order, ['existing']);
    assert.equal(after.realtime.connected, true);
    assert.equal(after.realtime.needsSnapshot, false);
    assert.deepEqual(reducer(after, screenersRealtimeUnavailable()), after);
  });
  it('clears the unavailable error after a successful empty REST snapshot', () => {
    const failed = reducer(initialScreenersState, screenersRealtimeUnavailable());
    const recovered = reducer(failed, loadScreenerSummaries.fulfilled({ items: [] }, 'recovered'));
    assert.equal(recovered.status, 'succeeded');
    assert.equal(recovered.error, null);
  });
});

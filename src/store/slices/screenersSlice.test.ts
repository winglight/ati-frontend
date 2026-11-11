import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import reducer, {
  initialScreenersState,
  screenersRealtimeUnavailable,
  screenersRealtimeEnvelopeReceived,
  screenersSnapshotRequested,
  screenersScopeReset
} from './screenersSlice.js';
import { loadScreenerSummaries, loadScreenerDashboard } from '@store/thunks/screeners';

describe('screenersSlice realtime ordering', () => {
  it('hydrates the one-request dashboard summary', () => {
    const state = reducer(reducer(initialScreenersState, loadScreenerSummaries.pending('request-1', undefined)), loadScreenerSummaries.fulfilled({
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
      reducer(initialScreenersState, loadScreenerSummaries.pending('request-invalid', undefined)),
      loadScreenerSummaries.fulfilled(null as never, 'request-invalid')
    );
    assert.equal(state.status, 'failed');
    assert.equal(state.error, 'screeners_invalid_response');
  });

  it('keeps live candidates and cycle results under runtime.summary after a REST snapshot', () => {
    const initial = reducer(reducer(initialScreenersState, loadScreenerSummaries.pending('request-live-summary', undefined)), loadScreenerSummaries.fulfilled({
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
    assert.equal(state.realtime.needsSnapshot, false, 'a changed cycle waits for its persisted dashboard push, not N+1 HTTP');
    const acknowledged = reducer(state, screenersSnapshotRequested());
    const unchanged = reducer(acknowledged, screenersRealtimeEnvelopeReceived({
      event: 'screener.runtime.summary',
      payload: { screenerId: 'small-cap-hod', payload: { state: 'RUNNING', lastCycleResult: cycle } }
    }));
    assert.equal(unchanged.realtime.needsSnapshot, false, 'unchanged cycles must not repeat HTTP requests');
  });

  it('preserves saved rounds when an empty live cycle or reconnect snapshot arrives', () => {
    const recentCandidates = { items: [{ id: 1, symbol: 'BIYA', cycle_id: 'earlier' }], candidateCount: 15 };
    let state = reducer(reducer(initialScreenersState, loadScreenerSummaries.pending('saved-rounds', undefined)), loadScreenerSummaries.fulfilled({ items: [{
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
    const recovered = reducer(reducer(failed, loadScreenerSummaries.pending('recovered', undefined)), loadScreenerSummaries.fulfilled({ items: [] }, 'recovered'));
    assert.equal(recovered.status, 'succeeded');
    assert.equal(recovered.error, null);
  });
});


const dashboard = (id: string, sequence: number, symbol = 'TEST', streamId = 'epoch-1', streamStartedAt = '2026-11-01T01:00:00Z') => ({
  schemaVersion: 'screener.dashboard-snapshot.v1', eventType: 'screener.dashboard.snapshot',
  screenerId: id, streamId, streamStartedAt, sequence, complete: true, snapshot: true,
  payload: {
    definition: { id, name: `Name ${id}`, revision: 1 },
    candidateDefinition: { id, revision: 1, schemaVersion: 'screener.definition.v1', customFields: [] },
    runtime: { state: 'RUNNING' }, recentCandidates: { items: symbol ? [{ symbol, cycle_id: 'cycle-1' }] : [], limit: 100 }
  }
});
const pushed = (payload: Record<string, unknown>) => screenersRealtimeEnvelopeReceived({ event: 'screener.runtime.event', payload });

describe('BUG514 canonical dashboard push', () => {
  it('replaces only the changed screener without requesting HTTP or losing saved fields', () => {
    let state = reducer(initialScreenersState, pushed(dashboard('a', 1, 'AAA')));
    state = reducer(state, pushed(dashboard('b', 1, 'BBB')));
    state = reducer(state, pushed(dashboard('a', 2, 'NEW')));
    assert.equal(state.itemsById.a.recentCandidates?.items[0].symbol, 'NEW');
    assert.equal(state.itemsById.b.recentCandidates?.items[0].symbol, 'BBB');
    assert.equal(state.realtime.needsSnapshot, false);
    assert.deepEqual(state.dashboardRecovery, {});
  });

  it('scopes ordering per screener and safely accepts a complete sequence-gap snapshot', () => {
    let state = reducer(initialScreenersState, pushed(dashboard('a', 20)));
    state = reducer(state, pushed(dashboard('b', 1, 'BBB')));
    state = reducer(state, pushed(dashboard('a', 23, 'LATEST')));
    state = reducer(state, pushed(dashboard('a', 22, 'OLD')));
    state = reducer(state, pushed(dashboard('a', 23, 'DUPLICATE')));
    assert.equal(state.itemsById.a.recentCandidates?.items[0].symbol, 'LATEST');
    assert.equal(state.itemsById.b.recentCandidates?.items[0].symbol, 'BBB');
    assert.equal(state.realtime.needsSnapshot, false);
    assert.equal(state.realtime.ignoredOutOfOrder, 2);
  });

  it('accepts a restarted producer but rejects its predecessor arriving late', () => {
    let state = reducer(initialScreenersState, pushed(dashboard('a', 100)));
    state = reducer(state, pushed(dashboard('a', 1, 'NEW', 'epoch-2', '2026-11-01T02:00:00Z')));
    state = reducer(state, pushed(dashboard('a', 101, 'OLD')));
    assert.equal(state.itemsById.a.recentCandidates?.items[0].symbol, 'NEW');
  });

  it('does not mistake an empty complete page for truncation', () => {
    let state = reducer(initialScreenersState, pushed(dashboard('a', 1)));
    state = reducer(state, pushed(dashboard('a', 2, '')));
    assert.deepEqual(state.itemsById.a.recentCandidates?.items, []);
    assert.deepEqual(state.dashboardRecovery, {});
  });

  it('keeps last good data and repairs one screener once on truncation, never N+1', () => {
    let state = reducer(initialScreenersState, pushed(dashboard('a', 1)));
    state = reducer(state, pushed({ ...dashboard('a', 2), complete: false, payload: undefined, reason: 'snapshot_too_large' }));
    assert.equal(state.itemsById.a.recentCandidates?.items[0].symbol, 'TEST');
    assert.equal(state.dashboardRecovery.a.status, 'pending');
    assert.equal(state.realtime.needsSnapshot, false);
    state = reducer(state, loadScreenerDashboard.pending('repair-1', 'a'));
    state = reducer(state, loadScreenerDashboard.rejected(new Error('offline'), 'repair-1', 'a'));
    state = reducer(state, pushed({ ...dashboard('a', 3), complete: false, reason: 'snapshot_too_large' }));
    assert.equal(state.dashboardRecovery.a.status, 'failed', 'unchanged failure does not form a retry loop');
    state = reducer(state, pushed(dashboard('a', 4, 'RECOVERED')));
    assert.equal(state.itemsById.a.recentCandidates?.items[0].symbol, 'RECOVERED');
    assert.deepEqual(state.dashboardRecovery, {});
  });

  it('rejects malformed/id-mismatched snapshots instead of crossing screener scope', () => {
    const value = dashboard('a', 1);
    value.payload.definition.id = 'other';
    const state = reducer(initialScreenersState, pushed(value));
    assert.equal(state.itemsById.other, undefined);
    assert.equal(state.itemsById.a, undefined);
    assert.equal(state.dashboardRecovery.a.status, 'pending');
  });

  it('does not let an in-flight bootstrap overwrite a newer push', () => {
    let state = reducer(initialScreenersState, loadScreenerSummaries.pending('bootstrap', undefined));
    state = reducer(state, pushed(dashboard('a', 1, 'NEW')));
    state = reducer(state, loadScreenerSummaries.fulfilled({ items: [{ definition: { id: 'a', name: 'OLD' }, runtime: null }] }, 'bootstrap'));
    assert.equal(state.itemsById.a.recentCandidates?.items[0].symbol, 'NEW');
    assert.equal(state.itemsById.a.definition.name, 'Name a');
  });

  it('clears private snapshots and ignores a late repair after authentication scope reset', () => {
    let state = reducer(initialScreenersState, pushed(dashboard('a', 1)));
    state = reducer(state, pushed({ ...dashboard('a', 2), complete: false }));
    state = reducer(state, loadScreenerDashboard.pending('repair-1', 'a'));
    state = reducer(state, screenersScopeReset());
    state = reducer(state, loadScreenerDashboard.fulfilled(dashboard('a', 3), 'repair-1', 'a'));
    assert.deepEqual(state.itemsById, {});
    assert.deepEqual(state.dashboardVersions, {});
  });
});

it('BUG514 rejects stale bootstrap fulfilled/rejected after logout or a completed newer scope', () => {
  const oldData = { items: [{ definition: { id: 'old-private', name: 'Old scope' }, runtime: null }] };
  let state = reducer(initialScreenersState, loadScreenerSummaries.pending('old-request', undefined));
  state = reducer(state, screenersScopeReset());
  state = reducer(state, loadScreenerSummaries.fulfilled(oldData, 'old-request'));
  state = reducer(state, loadScreenerSummaries.rejected(new Error('old failure'), 'old-request', undefined));
  assert.deepEqual(state.itemsById, {});
  assert.equal(state.status, 'idle');
  assert.equal(state.error, null);
  state = reducer(state, loadScreenerSummaries.pending('new-request', undefined));
  state = reducer(state, loadScreenerSummaries.fulfilled({ items: [] }, 'new-request'));
  state = reducer(state, loadScreenerSummaries.fulfilled(oldData, 'old-request'));
  state = reducer(state, loadScreenerSummaries.rejected(new Error('old failure'), 'old-request', undefined));
  assert.deepEqual(state.itemsById, {});
  assert.equal(state.status, 'succeeded');
  assert.equal(state.error, null);
});

it('BUG646 selected dashboards load without repair flags and reject old/cancelled responses', () => {
  let state = reducer(initialScreenersState, loadScreenerDashboard.pending('first', 'a'));
  state = reducer(state, loadScreenerDashboard.pending('second', 'a'));
  state = reducer(state, loadScreenerDashboard.fulfilled(dashboard('a', 2, 'NEW'), 'second', 'a'));
  state = reducer(state, loadScreenerDashboard.fulfilled(dashboard('a', 1, 'OLD'), 'first', 'a'));
  assert.equal(state.itemsById.a.recentCandidates?.items[0].symbol, 'NEW');
  state = reducer(state, loadScreenerDashboard.pending('cancelled', 'b'));
  state = reducer(state, loadScreenerDashboard.rejected({name:'AbortError',message:'Aborted'}, 'cancelled', 'b'));
  state = reducer(state, loadScreenerDashboard.fulfilled(dashboard('b', 1), 'cancelled', 'b'));
  assert.equal(state.itemsById.b, undefined);
  state = reducer(state, loadScreenerDashboard.pending('late', 'a'));
  state = reducer(state, pushed(dashboard('a', 3, 'PUSHED')));
  state = reducer(state, loadScreenerDashboard.fulfilled(dashboard('a', 2, 'OLD'), 'late', 'a'));
  assert.equal(state.itemsById.a.recentCandidates?.items[0].symbol, 'PUSHED');
  assert.equal(state.dashboardRecovery.a, undefined);
});

import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type {
  ScreenerRealtimeEnvelope,
  ScreenerRuntimeSummary,
  ScreenerSummaryItem
} from '@features/screeners/types';
import { loadScreenerSummaries, loadScreenerDashboard } from '@store/thunks/screeners';
import {
  parseDashboardSnapshot, newerDashboardSnapshot, dashboardVersionKey,
  type DashboardVersion
} from '@features/screeners/dashboardSnapshot';

export interface ScreenersState {
  itemsById: Record<string, ScreenerSummaryItem>;
  order: string[];
  status: 'idle' | 'loading' | 'succeeded' | 'failed';
  error: string | null;
  realtime: {
    connected: boolean;
    lastSequence: number | null;
    needsSnapshot: boolean;
    ignoredOutOfOrder: number;
  };
  recentEventsById: Record<string, Record<string, unknown>[]>;
  previewByRunId: Record<string, Record<string, unknown>>;
  dashboardVersions: Record<string, DashboardVersion>;
  dashboardRecovery: Record<string, { key: string; status: 'pending' | 'loading' | 'failed'; requestId?: string }>;
  snapshotDashboardVersions: Record<string, string>;
  snapshotRequestId: string | null;
}

export const initialScreenersState: ScreenersState = {
  itemsById: {},
  order: [],
  status: 'idle',
  error: null,
  realtime: {
    connected: false,
    lastSequence: null,
    needsSnapshot: false,
    ignoredOutOfOrder: 0
  },
  recentEventsById: {},
  previewByRunId: {},
  dashboardVersions: {},
  dashboardRecovery: {},
  snapshotDashboardVersions: {},
  snapshotRequestId: null
};

const readId = (payload: Record<string, unknown>): string =>
  String(payload.screenerId ?? payload.screener_id ?? '').trim();

const applyDashboardSnapshot = (state: ScreenersState, payload: Record<string, unknown>): boolean => {
  const id = readId(payload);
  if (!id) return false;
  const snapshot = parseDashboardSnapshot(payload);
  if (!snapshot) {
    // One bounded, targeted repair per producer/error, not one GET per event.
    const key = `${String(payload.streamId ?? '')}:${String(payload.reason ?? 'invalid_snapshot')}`;
    if (state.dashboardRecovery[id]?.key !== key) {
      state.dashboardRecovery[id] = { key, status: 'pending' };
    }
    if (state.itemsById[id]) state.itemsById[id].recentCandidatesError = 'screeners_snapshot_incomplete';
    return false;
  }
  if (!newerDashboardSnapshot(snapshot, state.dashboardVersions[id])) {
    state.realtime.ignoredOutOfOrder += 1;
    return false;
  }
  state.dashboardVersions[id] = {
    streamId: snapshot.streamId, streamStartedAt: snapshot.streamStartedAt, sequence: snapshot.sequence
  };
  // This is a full, scoped replacement. A sequence gap needs no HTTP replay;
  // it does not describe a partial delta or all historical candidate pages.
  state.itemsById[id] = snapshot.item;
  delete state.dashboardRecovery[id];
  if (!state.order.includes(id)) state.order.push(id);
  return true;
};

const screenersSlice = createSlice({
  name: 'screeners',
  initialState: initialScreenersState,
  reducers: {
    screenersScopeReset: () => initialScreenersState,
    screenersRealtimeUnavailable(state) {
      state.status = 'failed';
      state.error = 'screeners_service_unavailable';
      // Do not reconnect the shared socket or turn unavailability into a retry loop.
      state.realtime.needsSnapshot = false;
    },
    screenersRealtimeConnectionChanged(state, action: PayloadAction<boolean>) {
      state.realtime.connected = action.payload;
    },
    screenersRealtimeEnvelopeReceived(state, action: PayloadAction<ScreenerRealtimeEnvelope>) {
      const envelope = action.payload;
      if (envelope.event === 'screener.runtime.event'
        && envelope.payload.eventType === 'screener.dashboard.snapshot') {
        applyDashboardSnapshot(state, envelope.payload);
        return;
      }
      const sequence = envelope.sequence ?? (
        typeof envelope.payload.sequence === 'number' ? envelope.payload.sequence : undefined
      );
      const isSnapshot = envelope.payload.snapshot === true;
      if (typeof sequence === 'number' && state.realtime.lastSequence !== null) {
        if (!isSnapshot && sequence <= state.realtime.lastSequence) {
          state.realtime.ignoredOutOfOrder += 1;
          return;
        }
        if (!isSnapshot && sequence > state.realtime.lastSequence + 1) {
          state.realtime.needsSnapshot = true;
        }
      }
      if (typeof sequence === 'number') {
        state.realtime.lastSequence = sequence;
      }
      if (isSnapshot && state.error === 'screeners_service_unavailable') {
        state.error = null;
        state.status = 'succeeded';
      }
      if (isSnapshot) {
        state.realtime.needsSnapshot = false;
      }

      if (envelope.event === 'screener.preview.event') {
        const runId = String(envelope.payload.runId ?? '').trim();
        if (runId) {
          const current = state.previewByRunId[runId] ?? {};
          const incomingEventType = String(envelope.payload.eventType ?? '');
          const currentEventType = String(current.eventType ?? '');
          const terminal = ['screener.preview.completed', 'screener.preview.failed', 'screener.preview.cancelled'].includes(currentEventType);
          const supplementalUpdate = incomingEventType === 'screener.preview.enrichment.updated'
            || incomingEventType === 'screener.preview.secondary-sort.updated';
          const eventType = terminal && supplementalUpdate
            ? currentEventType
            : incomingEventType;
          let stagePayload = incomingEventType === 'screener.preview.stage.completed'
            ? envelope.payload.payload
            : current.lastStagePayload;
          if (
            incomingEventType === 'screener.preview.enrichment.updated'
            && stagePayload && typeof stagePayload === 'object'
            && envelope.payload.payload && typeof envelope.payload.payload === 'object'
          ) {
            const existing = stagePayload as Record<string, unknown>;
            const update = envelope.payload.payload as Record<string, unknown>;
            const symbolKey = String(update.symbolKey ?? '');
            const mergeRows = (value: unknown) => {
              const rows = Array.isArray(value) ? [...value] : [];
              const rowIndex = rows.findIndex((row) => row && typeof row === 'object' && String((row as Record<string, unknown>).symbolKey ?? '') === symbolKey);
              if (rowIndex >= 0) {
                rows[rowIndex] = {
                  ...(rows[rowIndex] as Record<string, unknown>),
                  ...((update.fields as Record<string, unknown> | undefined) ?? {}),
                  enrichmentStatus: update.status,
                  enrichmentStage: update.enrichmentStage,
                  enrichmentErrors: update.errors,
                  enrichmentReasonCode: update.reasonCode
                };
              }
              return rows;
            };
            stagePayload = {
              ...existing,
              top10: mergeRows(existing.top10),
              evaluated: mergeRows(existing.evaluated)
            };
          }
          if (
            incomingEventType === 'screener.preview.secondary-sort.updated'
            && stagePayload && typeof stagePayload === 'object'
            && envelope.payload.payload && typeof envelope.payload.payload === 'object'
          ) {
            const existing = stagePayload as Record<string, unknown>;
            const update = envelope.payload.payload as Record<string, unknown>;
            stagePayload = {
              ...existing,
              ...update,
              top10: Array.isArray(update.top10) ? update.top10 : existing.top10,
              evaluated: Array.isArray(update.evaluated) ? update.evaluated : existing.evaluated
            };
          }
          state.previewByRunId[runId] = {
            ...current,
            ...envelope.payload,
            eventType,
            ...(stagePayload && typeof stagePayload === 'object' ? { lastStagePayload: stagePayload } : {})
          };
        }
        return;
      }
      const id = readId(envelope.payload);
      if (!id) {
        return;
      }
      if (envelope.event === 'screener.runtime.summary') {
        const incoming = (
          envelope.payload.runtime && typeof envelope.payload.runtime === 'object'
            ? envelope.payload.runtime
            : envelope.payload.payload && typeof envelope.payload.payload === 'object'
              ? envelope.payload.payload
            : envelope.payload
        ) as Record<string, unknown>;
        const current = state.itemsById[id];
        // REST/reconnect snapshots contain a runtime record with `summary`.
        // Live events contain the summary itself; keep the same store shape.
        const runtime: ScreenerRuntimeSummary = incoming.summary
          && typeof incoming.summary === 'object' && !Array.isArray(incoming.summary)
          ? { ...current?.runtime, ...incoming }
          : {
              ...current?.runtime,
              state: typeof incoming.state === 'string' ? incoming.state : current?.runtime?.state,
              summary: incoming
            };
        // Candidate/definition changes arrive as a canonical dashboard snapshot.
        // Do not fan a summary/enrichment event out into every screener's REST reads.
        state.itemsById[id] = {
          ...current,
          definition: current?.definition ?? { id, name: id },
          runtime
        };
        if (!state.order.includes(id)) {
          state.order.push(id);
        }
      } else {
        const events = state.recentEventsById[id] ?? [];
        state.recentEventsById[id] = [envelope.payload, ...events].slice(0, 20);
      }
    },
    screenersSnapshotRequested(state) {
      state.realtime.needsSnapshot = false;
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadScreenerSummaries.pending, (state, action) => {
        state.status = 'loading';
        state.error = null;
        state.snapshotRequestId = action.meta.requestId;
        state.snapshotDashboardVersions = Object.fromEntries(
          Object.entries(state.dashboardVersions).map(([id, version]) => [id, dashboardVersionKey(version)])
        );
      })
      .addCase(loadScreenerSummaries.fulfilled, (state, action) => {
        if (state.snapshotRequestId !== action.meta.requestId) return;
        if (!action.payload || !Array.isArray(action.payload.items)) {
          state.status = 'failed';
          state.error = 'screeners_invalid_response';
          return;
        }
        state.status = 'succeeded';
        state.error = null;
        const itemsById = Object.fromEntries(
          action.payload.items.map((item) => [item.definition.id, action.meta.arg?.definitionsOnly
            ? { ...state.itemsById[item.definition.id], ...item, runtime: state.itemsById[item.definition.id]?.runtime ?? null }
            : item])
        );
        // A slow bootstrap/reconnect response may predate a pushed change.
        // Retain only entries changed after that request began.
        for (const [id, version] of Object.entries(state.dashboardVersions)) {
          if (dashboardVersionKey(version) !== (state.snapshotDashboardVersions[id] ?? '')) {
            itemsById[id] = state.itemsById[id];
          }
        }
        state.itemsById = itemsById;
        state.order = Object.keys(itemsById);
        state.snapshotRequestId = null;
        state.realtime.needsSnapshot = false;
      })
      .addCase(loadScreenerSummaries.rejected, (state, action) => {
        if (state.snapshotRequestId !== action.meta.requestId) return;
        state.snapshotRequestId = null;
        if (action.meta.aborted) {
          state.status = state.order.length ? 'succeeded' : 'idle';
          return;
        }
        state.status = 'failed';
        state.error = action.payload ?? 'screeners_request_failed';
      })
      .addCase(loadScreenerDashboard.pending, (state, action) => {
        const pending = state.dashboardRecovery[action.meta.arg] ??= { key: 'selection', status: 'pending' };
        if (pending) {
          pending.status = 'loading';
          pending.requestId = action.meta.requestId;
        }
      })
      .addCase(loadScreenerDashboard.fulfilled, (state, action) => {
        const id = action.meta.arg;
        const pending = state.dashboardRecovery[id];
        if (!pending || pending.requestId !== action.meta.requestId) return;
        const snapshot = parseDashboardSnapshot(action.payload);
        if (snapshot?.screenerId === id && !newerDashboardSnapshot(snapshot, state.dashboardVersions[id])) {
          delete state.dashboardRecovery[id];
          return;
        }
        if (readId(action.payload) !== id || !applyDashboardSnapshot(state, action.payload)) {
          const current = state.dashboardRecovery[id];
          if (current) current.status = 'failed';
        }
      })
      .addCase(loadScreenerDashboard.rejected, (state, action) => {
        const pending = state.dashboardRecovery[action.meta.arg];
        if (pending?.requestId !== action.meta.requestId) return;
        if (action.meta.aborted) { delete state.dashboardRecovery[action.meta.arg]; return; }
        pending.status = 'failed';
      });
  }
});

export const {
  screenersScopeReset,
  screenersRealtimeUnavailable,
  screenersRealtimeConnectionChanged,
  screenersRealtimeEnvelopeReceived,
  screenersSnapshotRequested
} = screenersSlice.actions;

export default screenersSlice.reducer;

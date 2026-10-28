import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type {
  ScreenerRealtimeEnvelope,
  ScreenerRuntimeSummary,
  ScreenerSummaryItem
} from '@features/screeners/types';
import { loadScreenerSummaries } from '@store/thunks/screeners';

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
  previewByRunId: {}
};

const readId = (payload: Record<string, unknown>): string =>
  String(payload.screenerId ?? payload.screener_id ?? '').trim();

const screenersSlice = createSlice({
  name: 'screeners',
  initialState: initialScreenersState,
  reducers: {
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
        const previousCycle = current?.runtime?.summary?.lastCycleResult;
        const nextCycle = runtime.summary?.lastCycleResult;
        if (nextCycle && JSON.stringify(nextCycle) !== JSON.stringify(previousCycle)) {
          // Refresh persisted candidates after a cycle/enrichment update, without a polling timer.
          state.realtime.needsSnapshot = true;
        }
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
      .addCase(loadScreenerSummaries.pending, (state) => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(loadScreenerSummaries.fulfilled, (state, action) => {
        if (!action.payload || !Array.isArray(action.payload.items)) {
          state.status = 'failed';
          state.error = 'screeners_invalid_response';
          return;
        }
        state.status = 'succeeded';
        state.error = null;
        state.itemsById = Object.fromEntries(
          action.payload.items.map((item) => [item.definition.id, item])
        );
        state.order = action.payload.items.map((item) => item.definition.id);
        state.realtime.needsSnapshot = false;
      })
      .addCase(loadScreenerSummaries.rejected, (state, action) => {
        if (action.meta.aborted) {
          state.status = state.order.length ? 'succeeded' : 'idle';
          return;
        }
        state.status = 'failed';
        state.error = action.payload ?? 'screeners_request_failed';
      });
  }
});

export const {
  screenersRealtimeUnavailable,
  screenersRealtimeConnectionChanged,
  screenersRealtimeEnvelopeReceived,
  screenersSnapshotRequested
} = screenersSlice.actions;

export default screenersSlice.reducer;


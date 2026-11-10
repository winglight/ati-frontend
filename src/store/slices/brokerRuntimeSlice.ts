import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type {
  BrokerProfile,
  BrokerRuntimeSnapshot,
  BrokerSwitchOperation
} from '@services/brokerRuntimeApi';
import { activateBrokerAdapter, loadBrokerRuntime } from '@store/thunks/brokerRuntime';

export type BrokerRuntimeAvailability = 'unknown' | 'disabled' | 'available' | 'unavailable';
type RequestStatus = 'idle' | 'loading' | 'succeeded' | 'failed';

export interface BrokerRuntimeState {
  profiles: BrokerProfile[];
  activeProfileId: string | null;
  operation: BrokerSwitchOperation | null;
  gateActive: boolean;
  availability: BrokerRuntimeAvailability;
  loadStatus: RequestStatus;
  loadRequestId?: string;
  activateStatus: RequestStatus;
  pendingTargetId: string | null;
  pendingIdempotencyKey: string | null;
  error: string | null;
}

const initialState: BrokerRuntimeState = {
  profiles: [],
  activeProfileId: null,
  operation: null,
  gateActive: false,
  availability: 'unknown',
  loadStatus: 'idle',
  activateStatus: 'idle',
  pendingTargetId: null,
  pendingIdempotencyKey: null,
  error: null
};

const isTerminal = (operation: BrokerSwitchOperation): boolean =>
  ['blocked', 'completed', 'failed_rolled_back', 'failed_manual_intervention'].includes(
    operation.status
  );

export const shouldApplyBrokerOperation = (
  current: BrokerSwitchOperation | null,
  incoming: BrokerSwitchOperation
): boolean => {
  if (!current) return true;
  if (current.operationId === incoming.operationId) {
    return incoming.transitionSequence > current.transitionSequence;
  }
  if (!current.createdAt || !incoming.createdAt) return true;
  return incoming.createdAt >= current.createdAt;
};

const applyOperation = (
  state: BrokerRuntimeState,
  operation: BrokerSwitchOperation,
  event?: string
) => {
  if (!shouldApplyBrokerOperation(state.operation, operation)) return;
  state.operation = operation;
  state.gateActive = !isTerminal(operation) || operation.status === 'failed_manual_intervention';
  if (event === 'broker.adapter.changed' || operation.status === 'completed') {
    state.activeProfileId = operation.targetAdapterId;
    state.profiles.forEach((profile) => {
      profile.active = profile.profileId === operation.targetAdapterId;
    });
  } else if (operation.status === 'failed_rolled_back') {
    state.activeProfileId = operation.previousAdapterId;
    state.profiles.forEach((profile) => {
      profile.active = profile.profileId === operation.previousAdapterId;
    });
  }
  if (isTerminal(operation)) {
    state.activateStatus = operation.status === 'completed' ? 'succeeded' : 'failed';
    state.pendingTargetId = null;
    state.pendingIdempotencyKey = null;
  } else {
    state.activateStatus = 'loading';
    state.pendingTargetId = operation.targetAdapterId;
  }
};

const applySnapshot = (state: BrokerRuntimeState, snapshot: BrokerRuntimeSnapshot) => {
  state.profiles = snapshot.profiles;
  state.activeProfileId = snapshot.activeProfileId;
  state.gateActive = snapshot.gateActive;
  state.availability = snapshot.controlPlaneAvailable !== false ? 'available' : 'unavailable';
  state.loadStatus = 'succeeded';
  state.error = snapshot.error?.message ?? null;
  if (snapshot.operation && shouldApplyBrokerOperation(state.operation, snapshot.operation)) {
    state.operation = snapshot.operation;
    if (!isTerminal(snapshot.operation)) {
      state.activateStatus = 'loading';
      state.pendingTargetId = snapshot.operation.targetAdapterId;
    } else {
      state.activateStatus = snapshot.operation.status === 'completed' ? 'succeeded' : 'failed';
      state.pendingTargetId = null;
      state.pendingIdempotencyKey = null;
    }
  }
};

const brokerRuntimeSlice = createSlice({
  name: 'brokerRuntime',
  initialState,
  reducers: {
    prepareBrokerActivation(
      state,
      action: PayloadAction<{ adapterId: string; idempotencyKey: string }>
    ) {
      state.pendingTargetId = action.payload.adapterId;
      state.pendingIdempotencyKey = action.payload.idempotencyKey;
      state.activateStatus = 'idle';
      state.error = null;
    },
    cancelBrokerActivation(state) {
      if (state.activateStatus !== 'loading') {
        state.pendingTargetId = null;
        state.pendingIdempotencyKey = null;
      }
    },
    hydrateBrokerRuntimeSnapshot(state, action: PayloadAction<BrokerRuntimeSnapshot>) {
      applySnapshot(state, action.payload);
    },
    hydrateBrokerRuntimeEvent(
      state,
      action: PayloadAction<{ event: string; operation: BrokerSwitchOperation }>
    ) {
      applyOperation(state, action.payload.operation, action.payload.event);
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadBrokerRuntime.pending, (state, action) => {
        state.loadStatus = 'loading';
        state.loadRequestId = action.meta.requestId;
      })
      .addCase(loadBrokerRuntime.fulfilled, (state, action) => {
        if (state.loadRequestId !== action.meta.requestId) return;
        state.loadRequestId = undefined;
        applySnapshot(state, action.payload);
      })
      .addCase(loadBrokerRuntime.rejected, (state, action) => {
        if (state.loadRequestId !== action.meta.requestId) return;
        state.loadRequestId = undefined;
        const error = action.payload;
        state.loadStatus = 'failed';
        state.availability = error?.status === 404 ? 'disabled' : 'unavailable';
        state.error = error?.message ?? action.error.message ?? 'Broker runtime is unavailable';
      })
      .addCase(activateBrokerAdapter.pending, (state, action) => {
        state.activateStatus = 'loading';
        state.pendingTargetId = action.meta.arg.adapterId;
        state.pendingIdempotencyKey = action.meta.arg.idempotencyKey;
        state.error = null;
      })
      .addCase(activateBrokerAdapter.fulfilled, (state, action) => {
        applyOperation(state, action.payload);
      })
      .addCase(activateBrokerAdapter.rejected, (state, action) => {
        state.activateStatus = 'failed';
        state.error = action.payload?.message ?? action.error.message ?? 'Broker switch failed';
      });
  }
});

export const {
  cancelBrokerActivation,
  hydrateBrokerRuntimeEvent,
  hydrateBrokerRuntimeSnapshot,
  prepareBrokerActivation
} = brokerRuntimeSlice.actions;
export default brokerRuntimeSlice.reducer;

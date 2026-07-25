const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

import reducer, { hydrateBrokerRuntimeEvent, hydrateBrokerRuntimeSnapshot } from './brokerRuntimeSlice.js';
import type { BrokerSwitchOperation } from '../../services/brokerRuntimeApi.js';

const operation = (
  status: BrokerSwitchOperation['status'],
  sequence: number,
  overrides: Partial<BrokerSwitchOperation> = {}
): BrokerSwitchOperation => ({
  operationId: 'op-1',
  previousAdapterId: 'sim',
  targetAdapterId: 'ibkr_paper',
  status,
  correlationId: null,
  createdAt: '2026-07-16T00:00:00Z',
  updatedAt: `2026-07-16T00:00:0${sequence}Z`,
  transitionSequence: sequence,
  blockers: [],
  errorCode: null,
  errorMessage: null,
  ...overrides
});

let state = reducer(undefined, { type: 'init' });
const reconnectState = reducer(
  undefined,
  hydrateBrokerRuntimeSnapshot({
    registryMode: true,
    activeProfileId: 'sim',
    profiles: [],
    operation: operation('verifying_target', 4),
    gateActive: true
  })
);
assert(reconnectState.activateStatus === 'loading', 'Reconciliation should restore in-progress status');
assert(reconnectState.pendingTargetId === 'ibkr_paper', 'Reconciliation should restore pending target');

state = reducer(
  state,
  hydrateBrokerRuntimeSnapshot({
    registryMode: true,
    activeProfileId: 'sim',
    profiles: [
      {
        profileId: 'sim', displayName: 'Sim', environment: 'SIMULATED', enabled: true,
        installed: true, configured: true, configurationStatus: 'valid', active: true,
        adapterVersion: null, protocolVersion: null, executionMode: null, dryRun: null, diagnosticCodes: [], capabilities: null
      },
      {
        profileId: 'ibkr_paper', displayName: 'IBKR', environment: 'PAPER', enabled: true,
        installed: true, configured: true, configurationStatus: 'valid', active: false,
        adapterVersion: null, protocolVersion: null, executionMode: null, dryRun: null, diagnosticCodes: [], capabilities: null
      }
    ],
    operation: null,
    gateActive: false
  })
);
state = reducer(
  state,
  hydrateBrokerRuntimeEvent({ event: 'broker.adapter.switch.validating', operation: operation('validating', 2) })
);
state = reducer(
  state,
  hydrateBrokerRuntimeEvent({ event: 'broker.adapter.switch.started', operation: operation('gating', 1) })
);
assert(state.operation?.status === 'validating', 'Out-of-order event must not replace a newer sequence');

state = reducer(
  state,
  hydrateBrokerRuntimeEvent({ event: 'broker.adapter.switch.completed', operation: operation('completed', 6) })
);
assert(state.activeProfileId === 'ibkr_paper', 'Completed event should select target profile');
assert(state.gateActive === false, 'Completed event should clear projected gate');
assert(state.pendingIdempotencyKey === null, 'Terminal event should clear pending idempotency state');

state = reducer(
  state,
  hydrateBrokerRuntimeEvent({
    event: 'broker.adapter.switch.failed',
    operation: operation('failed_rolled_back', 5, {
      operationId: 'op-2',
      previousAdapterId: 'sim',
      targetAdapterId: 'ibkr_paper',
      createdAt: '2026-07-16T01:00:00Z'
    })
  })
);
assert(state.activeProfileId === 'sim', 'Rolled-back operation should restore previous profile');
assert(state.gateActive === false, 'Successful rollback should clear projected gate');

state = reducer(
  state,
  hydrateBrokerRuntimeEvent({
    event: 'broker.adapter.switch.failed',
    operation: operation('failed_manual_intervention', 6, {
      operationId: 'op-2',
      previousAdapterId: 'sim',
      createdAt: '2026-07-16T01:00:00Z'
    })
  })
);
assert(state.gateActive === true, 'Manual intervention must keep selector gate projected active');
assert(state.activateStatus === 'failed', 'Manual intervention should be a terminal failed activation');

state = reducer(
  state,
  hydrateBrokerRuntimeEvent({
    event: 'broker.adapter.switch.blocked',
    operation: operation('blocked', 1, {
      operationId: 'op-old',
      createdAt: '2026-07-15T23:00:00Z'
    })
  })
);
assert(state.operation?.operationId === 'op-2', 'Older operation must not replace the current operation');

console.log('brokerRuntimeSlice tests passed');

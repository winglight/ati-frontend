const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

import {
  activateBrokerAdapter,
  BrokerRuntimeApiError,
  changeBrokerExecutionMode,
  createBrokerSwitchIdempotencyKey,
  fetchBrokerAdapters,
  mapBrokerRuntimeSnapshot,
  validateBrokerAdapter
} from './brokerRuntimeApi.js';
import { fetchBrokerAccountEquity } from './brokerProfilesApi.js';

const snapshot = mapBrokerRuntimeSnapshot({
  registry_mode: true,
  active_profile_id: 'ibkr_paper',
  profiles: [
    {
      profile_id: 'sim_primary',
      adapter_type: 'sim',
      display_name: 'Sim Adapter',
      environment: 'SIMULATED',
      enabled: true,
      installed: true,
      configured: true,
      configuration_status: 'valid',
      active: false
    },
    {
      profile_id: 'ibkr_paper',
      display_name: 'IBKR Paper Adapter',
      broker_account: {display_name: 'Research paper account'},
      environment: 'PAPER',
      enabled: true,
      installed: true,
      configured: true,
      configuration_status: 'valid',
      active: true,
      execution_mode: 'dry_run',
      dry_run: true,
      capabilities: {
        asset_classes: ['STK', 'FUT'],
        order_types: ['MKT', 'LMT'],
        time_in_force: ['DAY'],
        market_data_streams: ['historical_bars'],
        account_features: ['summary', 'positions'],
        supports_fractional: false,
        supports_shorting: true,
        supports_replace: false,
        supports_partial_fills: true,
        supports_screener: true,
        supports_options: false,
        supports_futures: true,
        symbol_examples: { STK: ['AAPL'] },
        native: { credential: 'must-be-ignored' }
      },
      diagnostic_codes: ['safe-code']
    },
    {
      profile_id: 'ccxt_crypto',
      display_name: 'OKX Demo Spot + Perpetual',
      environment: 'PAPER',
      enabled: true,
      installed: true,
      configured: true,
      active: false,
      perpetual_safety_summary: {
        paperOnly: true,
        executionTargetId: 'okx-perpetual-demo-paper-1',
        marketDataTargetId: 'okx-perpetual-demo-market-1',
        positionMode: 'ONE_WAY',
        marginMode: 'ISOLATED',
        leverageDecimal: '2',
        readiness: 'trading_ready',
        reconciliationReady: true,
        markAgeSeconds: 1.2,
        indexAgeSeconds: 1.5,
        fundingAgeSeconds: 2,
        minimumLiquidationDistanceDecimal: '0.5',
        fundingExposureDecimal: '-0.06',
        credential: 'must-be-ignored'
      }
    }
  ],
  switch: null,
  gate_active: false,
  credential: 'must-be-ignored'
});

assert(snapshot.profiles.length === 3, 'Profile mapper should preserve backend order');
assert(snapshot.profiles[0]?.adapterType === 'sim', 'Profile mapper should retain Adapter Type identity');
assert(snapshot.activeProfileId === 'ibkr_paper', 'Snapshot should map active profile id');
assert(snapshot.profiles[1]?.accountDisplayName === 'Research paper account', 'Registered account names must survive the runtime projection');
assert(snapshot.profiles[0]?.accountDisplayName === null, 'Missing names must remain missing rather than becoming account IDs');
assert(snapshot.profiles[1]?.executionMode === 'dry_run', 'Execution mode should be projected');
assert(snapshot.profiles[1]?.dryRun === true, 'Dry-run switch state should be projected');
assert(
  snapshot.profiles[1]?.capabilities?.assetClasses.join(',') === 'STK,FUT',
  'Public manifest capabilities should be projected'
);
assert(
  !('native' in ((snapshot.profiles[1]?.capabilities ?? {}) as unknown as Record<string, unknown>)),
  'Native capability metadata must not enter frontend state'
);
assert(
  !('credential' in (snapshot as unknown as Record<string, unknown>)),
  'Runtime projection must ignore credentials'
);
assert(
  snapshot.profiles[2]?.perpetualSafety?.fundingExposureDecimal === '-0.06',
  'Safe perpetual funding exposure should be projected'
);
assert(
  !('credential' in ((snapshot.profiles[2]?.perpetualSafety ?? {}) as unknown as Record<string, unknown>)),
  'Perpetual safety projection must ignore unknown sensitive fields'
);
assert(mapBrokerRuntimeSnapshot({ profiles: [] }).profiles.length === 0, 'Empty profile list should remain empty');

const keyA = createBrokerSwitchIdempotencyKey();
const keyB = createBrokerSwitchIdempotencyKey();
assert(keyA.startsWith('broker-switch-'), 'Idempotency key should use the broker switch namespace');
assert(keyA !== keyB, 'Independent confirmations should generate distinct idempotency keys');

const originalFetch = globalThis.fetch;
const capturedRequests: Array<{ url: string; init?: RequestInit }> = [];

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  capturedRequests.push({ url: String(input), init });
  return new Response(
    JSON.stringify({
      operation_id: 'op-1',
      previous_adapter_id: 'sim',
      target_adapter_id: 'ibkr_paper',
      status: 'gating',
      transition_sequence: 0,
      blockers: [],
      created_at: '2026-07-16T00:00:00Z',
      updated_at: '2026-07-16T00:00:00Z',
      authorized_overrides: ['must-be-ignored'],
      override_reason: 'must-be-ignored'
    }),
    { status: 202, headers: { 'content-type': 'application/json' } }
  );
}) as typeof fetch;

const operation = await activateBrokerAdapter('ibkr_paper', 'idem-1');
assert(operation.operationId === 'op-1', 'Activate should map operation response');
const capturedRequest = capturedRequests[0];
assert(capturedRequest?.init?.body === '{}', 'Normal UI activate body must be exactly empty JSON');
const headers = new Headers(capturedRequest?.init?.headers);
assert(headers.get('Idempotency-Key') === 'idem-1', 'Activate must send the stable idempotency key');
assert(
  !('authorizedOverrides' in (operation as unknown as Record<string, unknown>)),
  'Operation UI projection must ignore maintenance overrides'
);

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  capturedRequests.push({ url: String(input), init });
  return new Response(
    JSON.stringify({
      adapter_id: 'sim',
      valid: false,
      blockers: [{
        code: 'broker_switch_deployment_running',
        source: 'strategy-spec',
        message: 'Strategy Spec deployments are running',
        details: { count: 1 }
      }]
    }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
}) as typeof fetch;

const validation = await validateBrokerAdapter('sim');
assert(validation.valid === false, 'Full switch preflight should retain a failed result');
assert(
  validation.blockers[0]?.details.count === 1,
  'Full switch preflight should retain the exact running deployment count'
);
assert(
  capturedRequests[1]?.url.endsWith('/runtime/broker-adapters/sim/validate'),
  'Full switch preflight should use the target validation endpoint'
);

globalThis.fetch = ((_: string | URL | Request, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener(
      'abort',
      () => reject(new DOMException('The operation was aborted', 'AbortError')),
      { once: true }
    );
  })) as typeof fetch;
try {
  await validateBrokerAdapter('ibkr_paper', undefined, 1);
  throw new Error('A hanging adapter preflight should time out');
} catch (error) {
  assert(error instanceof BrokerRuntimeApiError, 'Validation timeout should map to BrokerRuntimeApiError');
  assert(
    (error as BrokerRuntimeApiError).code === 'broker_runtime_request_timeout',
    'Validation timeout should expose a stable error code'
  );
}

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  capturedRequests.push({ url: String(input), init });
  return new Response(
    JSON.stringify({
      profile_id: 'projectx_topstep',
      previous_execution_mode: 'dry_run',
      execution_mode: 'read_only',
      changed: true,
      status: 'completed',
      operation_id: 'bmode-1'
    }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
}) as typeof fetch;

const modeChange = await changeBrokerExecutionMode('projectx_topstep', 'read_only');
assert(modeChange.executionMode === 'read_only', 'Execution-mode response should be mapped');
const modeRequest = capturedRequests[2];
assert(
  modeRequest?.url.endsWith('/runtime/broker-adapters/projectx_topstep/execution-mode'),
  'Execution-mode request should use the controlled settings endpoint'
);
assert(
  modeRequest?.init?.body === JSON.stringify({ execution_mode: 'read_only', confirm: true }),
  'Execution-mode request should include explicit confirmation'
);

globalThis.fetch = (async () =>
  new Response(
    JSON.stringify({
      detail: { code: 'broker_switch_positions_present', message: 'Position exists' }
    }),
    { status: 409, headers: { 'content-type': 'application/json' } }
  )) as typeof fetch;

try {
  await fetchBrokerAdapters();
  throw new Error('409 response should throw');
} catch (error) {
  assert(error instanceof BrokerRuntimeApiError, '409 should map to BrokerRuntimeApiError');
  const apiError = error as BrokerRuntimeApiError;
  assert(apiError.code === 'broker_switch_positions_present', 'Business code should be retained');
  assert(apiError.system === false, '409 should be classified as a business failure');
}

for (const scenario of [
  { status: 404, body: JSON.stringify({ detail: 'not found' }), system: false },
  { status: 500, body: JSON.stringify({ detail: 'unexpected failure' }), system: true },
  { status: 502, body: '<html>bad gateway</html>', system: true }
]) {
  globalThis.fetch = (async () =>
    new Response(scenario.body, {
      status: scenario.status,
      headers: { 'content-type': 'application/json' }
    })) as typeof fetch;
  try {
    await fetchBrokerAdapters();
    throw new Error(`${scenario.status} response should throw`);
  } catch (error) {
    assert(error instanceof BrokerRuntimeApiError, `${scenario.status} should map to BrokerRuntimeApiError`);
    const apiError = error as BrokerRuntimeApiError;
    assert(apiError.status === scenario.status, `${scenario.status} should be retained`);
    assert(apiError.system === scenario.system, `${scenario.status} system classification should be stable`);
  }
}

globalThis.fetch = (async () => {
  throw new TypeError('network unavailable');
}) as typeof fetch;
try {
  await fetchBrokerAdapters();
  throw new Error('Network error should throw');
} catch (error) {
  assert(error instanceof BrokerRuntimeApiError, 'Network error should map to BrokerRuntimeApiError');
  assert((error as BrokerRuntimeApiError).system === true, 'Network error should be a system failure');
}

globalThis.fetch = (async (input: string | URL | Request) => {
  capturedRequests.push({ url: String(input) });
  return new Response(
    JSON.stringify({ profile_id: 'alpaca/main', items: [] }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
}) as typeof fetch;
const equity = await fetchBrokerAccountEquity('token', 'alpaca/main');
assert(equity.items.length === 0, 'Empty Broker equity history should be retained');
assert(
  capturedRequests[capturedRequests.length - 1]?.url.endsWith('/runtime/broker-accounts/alpaca%2Fmain/equity'),
  'Broker equity request must encode the Profile ID'
);

globalThis.fetch = originalFetch;
console.log('brokerRuntimeApi tests passed');

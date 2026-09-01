import {
  formatSpecApiErrorDetail,
  mapSpecDeploymentSummary,
  mapSpecRuntimeLogGroups,
  SpecApiError
} from './specApi.js';

const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

const mapped = mapSpecDeploymentSummary({
  deploymentId: 4,
  packageId: 2,
  versionId: 9,
  packageKey: 'spec-alpha',
  packageName: 'Spec Alpha',
  deploymentVersion: 3,
  versionNo: 7,
  versionLabel: 'v7',
  runtimeProfileKey: 'strategy-spec-service-default',
  status: 'running',
  symbol: 'MNQ',
  runtimeOverride: { quantity: 1 },
  runtimeState: { symbol: 'MNQ' },
  subscriptionBindings: [{ topic: 'market.bar-MNQ-5m' }],
  compatibilitySnapshot: { compatible: true },
  deploymentValidation: { ok: true },
  requiresDeploymentUpdate: true,
  deploymentType: 'SCREENER_ONE_SHOT',
  oneShotState: 'WAITING_FOR_ENTRY',
  armedAt: '2026-05-29T11:59:00Z',
  assignedSymbol: 'MNQ',
  assignedSymbolKey: 'FUT:MNQ',
  assignedContract: { symbol: 'MNQ' },
  oneShotVersion: 2,
  updatedAt: '2026-05-29T12:00:00Z',
});

assert(mapped !== null, 'valid deployment payload should be mapped');
assert(mapped?.deploymentId === 4, 'deployment id should be preserved');
assert(mapped?.symbol === 'MNQ', 'deployment list symbol should be preserved');
assert(mapped?.runtimeState.symbol === 'MNQ', 'runtime state payload should be preserved');
assert(Array.isArray(mapped?.subscriptionBindings), 'subscription bindings should stay as arrays');
assert(mapped?.deploymentType === 'SCREENER_ONE_SHOT', 'one-shot deployment type should be preserved');
assert(mapped?.assignedSymbolKey === 'FUT:MNQ', 'assigned symbol key should be preserved');
assert(mapped?.oneShotVersion === 2, 'one-shot version should be preserved');
assert(mapped?.requiresDeploymentUpdate === true, 'deployment update requirement should be preserved');
assert(mapSpecDeploymentSummary({ deploymentId: 'bad' }) === null, 'invalid payloads should be rejected');

const runtimeLogGroups = mapSpecRuntimeLogGroups({
  subscription: [{ id: 1, payload: { reasonCode: 'live_push_unprocessed' } }],
  processing: [{ id: 2 }],
  signal: 'invalid',
  risk: [],
  order: []
});
assert(runtimeLogGroups?.subscription.length === 1, 'subscription diagnostics should be mapped');
assert(runtimeLogGroups?.processing.length === 1, 'processing diagnostics should be mapped');
assert(runtimeLogGroups?.signal.length === 0, 'invalid diagnostic groups should become empty arrays');
assert(mapSpecRuntimeLogGroups(null) === null, 'missing runtime log groups should be rejected');

const perpetualMapped = mapSpecDeploymentSummary({
  deploymentId: 5,
  packageId: 2,
  versionId: 10,
  packageKey: 'spec-perpetual',
  packageName: 'Spec Perpetual',
  deploymentVersion: 1,
  versionNo: 1,
  versionLabel: 'v1',
  runtimeProfileKey: 'strategy-spec-service-default',
  status: 'running',
  symbol: 'BTC/USDT',
  subscriptionBindings: [
    { symbol: 'BTC/USDT', metadata: { assetClass: 'CRYPTO_PERPETUAL' } }
  ]
});
assert(
  perpetualMapped?.instrumentType === 'CRYPTO_PERPETUAL',
  'SPEC deployment mapping must retain explicit perpetual binding metadata'
);

const compatibilityDetail = {
  code: 'broker_adapter_compatibility_acknowledgement_required',
  compatibility: {
    adapterId: 'alpaca_paper',
    environment: 'PAPER',
    supportedAssetClasses: ['ETF', 'STK'],
    requestedAssetClasses: ['NON_OPTION'],
    requestedSymbols: ['MNQ'],
    compatible: false,
    requiresSymbolChange: true,
    defaultAssetClass: null,
    recommendedSymbols: []
  }
};
const compatibilityError = new SpecApiError(
  formatSpecApiErrorDetail(compatibilityDetail),
  409,
  compatibilityDetail
);
assert(
  compatibilityError.message === 'broker_adapter_compatibility_acknowledgement_required',
  'structured SPEC errors should use their code instead of [object Object]'
);
console.log('specApi mapping tests passed');

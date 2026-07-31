import {
  formatSpecApiErrorDetail,
  mapSpecDeploymentSummary,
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
  updatedAt: '2026-05-29T12:00:00Z',
});

assert(mapped !== null, 'valid deployment payload should be mapped');
assert(mapped?.deploymentId === 4, 'deployment id should be preserved');
assert(mapped?.symbol === 'MNQ', 'deployment list symbol should be preserved');
assert(mapped?.runtimeState.symbol === 'MNQ', 'runtime state payload should be preserved');
assert(Array.isArray(mapped?.subscriptionBindings), 'subscription bindings should stay as arrays');
assert(mapSpecDeploymentSummary({ deploymentId: 'bad' }) === null, 'invalid payloads should be rejected');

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

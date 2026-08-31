const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

import {
  isBrokerProfileSelectable,
  nextProjectXSafeExecutionMode
} from './BrokerAdapterSelector.js';
import {
  resolveBrokerCapabilities,
  resolveBrokerTradingProducts
} from '../modals/BrokerAdapterHelpModal.js';
import type { BrokerProfile } from '../../services/brokerRuntimeApi.js';

const profile = (overrides: Partial<BrokerProfile>): BrokerProfile => ({
  profileId: 'alpaca_paper',
  brokerAccountId: 'account-uuid',
  maskedAccount: '***1234',
  adapterType: 'alpaca_paper',
  displayName: 'Alpaca Paper',
  environment: 'PAPER',
  enabled: true,
  installed: true,
  configured: true,
  configurationStatus: 'valid',
  active: false,
  adapterVersion: null,
  protocolVersion: null,
  executionMode: null,
  dryRun: null,
  diagnosticCodes: [],
  capabilities: null,
  ...overrides
});

assert(isBrokerProfileSelectable(profile({})) === true, 'Configured inactive profile should be selectable');
assert(isBrokerProfileSelectable(profile({ active: true })) === false, 'Active profile cannot be selected again');
assert(isBrokerProfileSelectable(profile({ configured: false })) === false, 'Unconfigured profile is disabled');
assert(isBrokerProfileSelectable(profile({ installed: false })) === false, 'Uninstalled profile is disabled');
assert(isBrokerProfileSelectable(profile({ enabled: false })) === false, 'Disabled profile is disabled');
assert(nextProjectXSafeExecutionMode('dry_run') === 'read_only', 'Disabling dry-run should select read-only');
assert(nextProjectXSafeExecutionMode('read_only') === 'dry_run', 'Enabling dry-run should select local simulation');
assert(nextProjectXSafeExecutionMode('provider_api') === null, 'The settings switch must never enter or exit provider_api');
const activeIbkr = profile({
  profileId: 'ibkr_paper',
  active: true,
  capabilities: {
    assetClasses: ['STK', 'FUT', 'CRYPTO'],
    orderTypes: [],
    timeInForce: [],
    marketDataStreams: [],
    accountFeatures: [],
    supportsFractional: false,
    supportsShorting: true,
    supportsReplace: false,
    supportsPartialFills: true,
    supportsScreener: true,
    supportsOptions: false,
    supportsFutures: true,
    symbolExamples: {}
  }
});
assert(
  resolveBrokerTradingProducts(activeIbkr, resolveBrokerCapabilities(activeIbkr)).join(',') === 'STK,FUT',
  'IBKR trading products must match implemented order methods and exclude market-data-only assets'
);
const okxDemo = profile({ profileId: 'ccxt_crypto', displayName: 'OKX Demo Spot + Perpetual (CCXT)' });
const okxCapabilities = resolveBrokerCapabilities(okxDemo);
assert(okxCapabilities?.assetClasses.join(',') === 'CRYPTO_SPOT,CRYPTO_PERPETUAL', 'OKX Demo must expose both isolated crypto domains');
assert(okxCapabilities?.orderTypes.join(',') === 'MKT,LMT', 'OKX Demo order scope must stay bounded');
assert(okxCapabilities?.timeInForce.join(',') === 'GTC,IOC', 'OKX Demo must expose the union of target-scoped policies');
assert(okxCapabilities?.supportsShorting === true, 'OKX Demo perpetual context must declare shorting');
assert(
  resolveBrokerTradingProducts(okxDemo, okxCapabilities).join(',') === 'CRYPTO_SPOT,CRYPTO_PERPETUAL',
  'OKX Demo trading product must come from the reviewed frontend capability boundary'
);

console.log('BrokerAdapterSelector behavior tests passed');

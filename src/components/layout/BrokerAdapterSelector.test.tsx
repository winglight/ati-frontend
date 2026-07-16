const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

import { isBrokerProfileSelectable } from './BrokerAdapterSelector.js';
import type { BrokerProfile } from '../../services/brokerRuntimeApi.js';

const profile = (overrides: Partial<BrokerProfile>): BrokerProfile => ({
  profileId: 'alpaca_paper',
  displayName: 'Alpaca Paper',
  environment: 'PAPER',
  enabled: true,
  installed: true,
  configured: true,
  configurationStatus: 'valid',
  active: false,
  adapterVersion: null,
  protocolVersion: null,
  diagnosticCodes: [],
  ...overrides
});

assert(isBrokerProfileSelectable(profile({})) === true, 'Configured inactive profile should be selectable');
assert(isBrokerProfileSelectable(profile({ active: true })) === false, 'Active profile cannot be selected again');
assert(isBrokerProfileSelectable(profile({ configured: false })) === false, 'Unconfigured profile is disabled');
assert(isBrokerProfileSelectable(profile({ installed: false })) === false, 'Uninstalled profile is disabled');
assert(isBrokerProfileSelectable(profile({ enabled: false })) === false, 'Disabled profile is disabled');

console.log('BrokerAdapterSelector behavior tests passed');

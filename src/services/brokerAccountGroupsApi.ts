import { requestBrokerProfile } from './brokerProfilesApi';

export interface BrokerLogicalAccount {
  id: string;
  identity_status?: 'AVAILABLE' | 'HISTORY_UNVERIFIED';
  masked?: string | null;
  display_name?: string | null;
  currency?: string | null;
  status?: string | null;
  last_snapshot_at?: string | null;
  environment: 'PAPER' | 'LIVE' | 'UNKNOWN';
  environment_source: string;
}

export interface BrokerAccountGroup {
  profile_id: string;
  revision: number;
  execution_account_id: string | null;
  observed: {
    status: 'REGISTERED' | 'UNKNOWN' | 'UNAVAILABLE';
    account_id: string | null;
    environment: 'PAPER' | 'LIVE' | 'UNKNOWN';
    environment_source: string;
    identity_hash?: string;
    masked?: string;
  };
  accounts: BrokerLogicalAccount[];
}

const path = (profileId: string) => `/runtime/broker-accounts/${encodeURIComponent(profileId)}/accounts`;

const validateGroup = (value: BrokerAccountGroup, profileId: string): BrokerAccountGroup => {
  if (!value || value.profile_id !== profileId || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      !value.observed || !['REGISTERED', 'UNKNOWN', 'UNAVAILABLE'].includes(value.observed.status) ||
      !Array.isArray(value.accounts) || value.accounts.some(account => !account || typeof account.id !== 'string')) {
    throw new Error('Account observation response is incomplete');
  }
  return value;
};

export const fetchBrokerAccountGroup = async (token: string, profileId: string): Promise<BrokerAccountGroup> =>
  validateGroup(await requestBrokerProfile<BrokerAccountGroup>(path(profileId), token), profileId);

export const registerObservedBrokerAccount = (
  token: string, group: BrokerAccountGroup, environment: 'PAPER' | 'LIVE'
): Promise<BrokerAccountGroup> => requestBrokerProfile<BrokerAccountGroup>(`${path(group.profile_id)}/register-observed`, token, {
  method: 'POST',
  headers: { 'If-Match': String(group.revision) },
  body: JSON.stringify({ expected_identity_hash: group.observed.identity_hash, environment, confirm_environment: true })
}).then(result => validateGroup(result, group.profile_id));

/** Identity-only event fingerprint: equity/price ticks must not cause REST reloads. */
export function accountSnapshotIdentity(payload: unknown, profileId?: string): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const value = payload as Record<string, unknown>;
  const account = value.account && typeof value.account === 'object' ? value.account as Record<string, unknown> : value;
  const observedProfile = value.broker_profile_id ?? account.broker_profile_id;
  if (profileId && observedProfile !== profileId) return null;
  const native = typeof account.account === 'string' ? account.account : typeof value.account === 'string' ? value.account : '';
  const logical = typeof value.broker_account_id === 'string' ? value.broker_account_id : typeof account.broker_account_id === 'string' ? account.broker_account_id : '';
  if (!native && !logical) return null;
  return JSON.stringify([value.broker_profile_id ?? account.broker_profile_id ?? '', logical, native]);
}


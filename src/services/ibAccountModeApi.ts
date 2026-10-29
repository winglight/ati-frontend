import { requestBrokerProfile } from './brokerProfilesApi';

export type IBAccountMode = 'paper' | 'live';
export interface IBModeOperation {
  operation_id: string;
  status: string;
  previous_adapter_id: string;
  target_adapter_id: string;
  error_message?: string | null;
  blockers?: Array<{ code: string; message: string }>;
}
export interface IBModeSnapshot {
  profile_id: string;
  mode: IBAccountMode | null;
  connected: boolean;
  identity_hash: string | null;
  gate_active: boolean;
  recovery_required: boolean;
  operation: IBModeOperation | null;
}
export const ibModeTerminal = (operation: IBModeOperation | null) => !operation ||
  ['completed', 'blocked', 'failed_rolled_back', 'failed_manual_intervention'].includes(operation.status);
const path = (profile: string) => `/runtime/broker-accounts/${encodeURIComponent(profile)}/ib-account-mode`;
export const fetchIBAccountMode = (token: string, profile: string) =>
  requestBrokerProfile<IBModeSnapshot>(path(profile), token);
export const switchIBAccountMode = (token: string, profile: string, state: IBModeSnapshot,
  mode: IBAccountMode, confirmLive: boolean, key: string) => requestBrokerProfile<IBModeOperation>(path(profile), token, {
    method: 'POST', headers: { 'Idempotency-Key': key },
    body: JSON.stringify({ mode, expected_mode: state.mode, expected_identity_hash: state.identity_hash, confirm_live: confirmLive })
  });
export const recoverIBAccountMode = (token: string, profile: string) =>
  requestBrokerProfile<IBModeOperation>(`${path(profile)}/recover`, token, { method: 'POST' });

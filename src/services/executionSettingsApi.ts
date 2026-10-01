import { requestBrokerProfile } from './brokerProfilesApi';

export interface OrderPreferences {
  entryOrderType: 'MKT' | 'LMT';
  exitOrderType: 'MKT' | 'LMT';
  timeInForce: 'BROKER_DEFAULT' | 'DAY' | 'GTC' | 'IOC' | 'FOK';
  limitOffsetTicks: number;
  quoteMaxAgeSeconds: number;
  marketFallback: boolean;
}
export interface GlobalExecutionSettings {
  defaults: OrderPreferences;
  quoteAgeCeilingSeconds: number;
  allowMarketFallback: boolean;
  requestTimeoutSeconds: number;
}
export interface AssetOrderRule {
  ruleId: string;
  assetClass?: string;
  instrumentId?: string;
  preferences: Partial<OrderPreferences>;
}
export interface AccountOrderSettings {
  preferences: Partial<OrderPreferences>;
  assetRules: AssetOrderRule[];
}
export interface SettingsSnapshot<T> { revision: number; settings: T }
export interface SettingsResponse<T> extends SettingsSnapshot<T> { defaults: T; defaultsVersion: string }
export interface AccountOrderResponse extends SettingsResponse<AccountOrderSettings> {
  accountId: string | null;
  profileId: string;
  global: SettingsSnapshot<GlobalExecutionSettings>;
}
const accountPath = (profileId: string) => `/runtime/broker-accounts/${encodeURIComponent(profileId)}/order-settings`;
export const fetchGlobalExecutionSettings = (token: string): Promise<SettingsResponse<GlobalExecutionSettings>> =>
  requestBrokerProfile('/runtime/execution-settings', token);
export const fetchAccountOrderSettings = (token: string, profileId: string): Promise<AccountOrderResponse> =>
  requestBrokerProfile(accountPath(profileId), token);
export const saveGlobalExecutionSettings = (token: string, snapshot: SettingsSnapshot<GlobalExecutionSettings>): Promise<SettingsSnapshot<GlobalExecutionSettings>> =>
  requestBrokerProfile('/runtime/execution-settings', token, { method: 'PUT', body: JSON.stringify(snapshot) });
export const saveAccountOrderSettings = (token: string, profileId: string, snapshot: SettingsSnapshot<AccountOrderSettings>): Promise<SettingsSnapshot<AccountOrderSettings>> =>
  requestBrokerProfile(accountPath(profileId), token, { method: 'PUT', body: JSON.stringify(snapshot) });

import { createAsyncThunk } from '@reduxjs/toolkit';
import {
  checkoutSubscription,
  completeOnboarding,
  fetchLicenseSnapshot,
  LicenseApiError,
  startOnboarding,
  syncCloudLicense,
  type LicenseSnapshot
} from '@services/licenseApi';
import type { RootState } from '@store/index';

export const loadLicenseSnapshot = createAsyncThunk<LicenseSnapshot, void, { rejectValue: string }>(
  'license/loadSnapshot',
  async (_, thunkAPI) => {
    try {
      return await fetchLicenseSnapshot();
    } catch (error) {
      return thunkAPI.rejectWithValue(
        error instanceof LicenseApiError ? error.message : '加载授权状态失败'
      );
    }
  }
);

export const startLicenseOnboarding = createAsyncThunk<
  { activation_session_id: string },
  { selectedPlanCode?: string | null; selectedBillingInterval?: 'monthly' | 'yearly'; returnUrl?: string },
  { rejectValue: string }
>('license/startOnboarding', async (payload, thunkAPI) => {
  try {
    const response = await startOnboarding({
      selected_plan_code: payload.selectedPlanCode,
      selected_billing_interval: payload.selectedBillingInterval,
      return_url: payload.returnUrl
    });
    return { activation_session_id: response.activation_session_id };
  } catch (error) {
    return thunkAPI.rejectWithValue(
      error instanceof LicenseApiError ? error.message : '启动授权引导失败'
    );
  }
});

export const runLicenseCheckout = createAsyncThunk<
  Record<string, unknown>,
  { planCode: string; billingInterval: 'monthly' | 'yearly'; useTrial: boolean },
  { rejectValue: string; state: RootState }
>('license/runCheckout', async (payload, thunkAPI) => {
  const state = thunkAPI.getState();
  const token = state.auth.token;
  if (!token) {
    return thunkAPI.rejectWithValue('请先登录云端账号');
  }
  try {
    return await checkoutSubscription(token, {
      activation_session_id: state.license.snapshot?.activation_session_id ?? null,
      plan_code: payload.planCode,
      billing_interval: payload.billingInterval,
      use_trial: payload.useTrial
    });
  } catch (error) {
    return thunkAPI.rejectWithValue(
      error instanceof LicenseApiError ? error.message : '创建订阅失败'
    );
  }
});

export const completeLicenseOnboarding = createAsyncThunk<
  LicenseSnapshot,
  void,
  { rejectValue: string; state: RootState }
>('license/completeOnboarding', async (_, thunkAPI) => {
  const state = thunkAPI.getState();
  const token = state.auth.token;
  if (!token) {
    return thunkAPI.rejectWithValue('请先登录云端账号');
  }
  try {
    return await completeOnboarding(token, state.license.snapshot?.activation_session_id ?? null);
  } catch (error) {
    return thunkAPI.rejectWithValue(
      error instanceof LicenseApiError ? error.message : '激活本地环境失败'
    );
  }
});

export const syncCloudLicenseFromCallback = createAsyncThunk<
  LicenseSnapshot,
  {
    cloudSessionToken: string;
    cloudGatewayUrl?: string | null;
    cloudRuntimeToken?: string | null;
    cloudRuntimeTokenExpiresAt?: string | null;
  },
  { rejectValue: string; state: RootState }
>('license/syncCloudFromCallback', async (payload, thunkAPI) => {
  const state = thunkAPI.getState();
  const token = state.auth.token;
  if (!token) {
    return thunkAPI.rejectWithValue('请先登录本地账号后再同步云端授权');
  }
  try {
    return await syncCloudLicense(token, {
      cloud_session_token: payload.cloudSessionToken,
      cloud_gateway_url: payload.cloudGatewayUrl ?? null,
      cloud_runtime_token: payload.cloudRuntimeToken ?? null,
      cloud_runtime_token_expires_at: payload.cloudRuntimeTokenExpiresAt ?? null
    });
  } catch (error) {
    return thunkAPI.rejectWithValue(
      error instanceof LicenseApiError ? error.message : '同步云端授权失败'
    );
  }
});

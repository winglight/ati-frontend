import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { LicenseSnapshot } from '@services/licenseApi';
import {
  completeLicenseOnboarding,
  loadLicenseSnapshot,
  runLicenseCheckout,
  startLicenseOnboarding,
  syncCloudLicenseFromCallback
} from '@store/thunks/license';

type RequestStatus = 'idle' | 'loading' | 'succeeded' | 'failed';

interface LicenseState {
  snapshot: LicenseSnapshot | null;
  status: RequestStatus;
  onboardingStatus: RequestStatus;
  checkoutStatus: RequestStatus;
  error?: string;
}

const initialState: LicenseState = {
  snapshot: null,
  status: 'idle',
  onboardingStatus: 'idle',
  checkoutStatus: 'idle'
};

const licenseSlice = createSlice({
  name: 'license',
  initialState,
  reducers: {
    licenseRealtimeRequested(state) {
      if (!state.snapshot) {
        state.status = 'loading';
      }
      state.error = undefined;
    },
    hydrateLicenseSnapshot(state, action: PayloadAction<LicenseSnapshot>) {
      state.snapshot = action.payload;
      state.status = 'succeeded';
      state.error = undefined;
    },
    licenseRealtimeFailed: {
      reducer(state, action: PayloadAction<string | undefined>) {
        if (!state.snapshot) {
          state.status = 'failed';
        }
        state.error = action.payload ?? '接收授权推送失败';
      },
      prepare(message?: string) {
        return { payload: message };
      }
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadLicenseSnapshot.pending, (state) => {
        state.status = 'loading';
        state.error = undefined;
      })
      .addCase(loadLicenseSnapshot.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.snapshot = action.payload;
        state.error = undefined;
      })
      .addCase(loadLicenseSnapshot.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload ?? action.error.message;
      })
      .addCase(startLicenseOnboarding.pending, (state) => {
        state.onboardingStatus = 'loading';
        state.error = undefined;
      })
      .addCase(startLicenseOnboarding.fulfilled, (state, action) => {
        state.onboardingStatus = 'succeeded';
        if (state.snapshot) {
          state.snapshot.activation_session_id = action.payload.activation_session_id;
        }
      })
      .addCase(startLicenseOnboarding.rejected, (state, action) => {
        state.onboardingStatus = 'failed';
        state.error = action.payload ?? action.error.message;
      })
      .addCase(runLicenseCheckout.pending, (state) => {
        state.checkoutStatus = 'loading';
        state.error = undefined;
      })
      .addCase(runLicenseCheckout.fulfilled, (state, action) => {
        state.checkoutStatus = 'succeeded';
        if (state.snapshot) {
          state.snapshot.subscription = action.payload.subscription as LicenseSnapshot['subscription'];
          state.snapshot.allowed_services = (action.payload.allowed_services as string[]) ?? state.snapshot.allowed_services;
          state.snapshot.service_policies =
            (action.payload.service_policies as LicenseSnapshot['service_policies']) ??
            state.snapshot.service_policies;
        }
      })
      .addCase(runLicenseCheckout.rejected, (state, action) => {
        state.checkoutStatus = 'failed';
        state.error = action.payload ?? action.error.message;
      })
      .addCase(completeLicenseOnboarding.pending, (state) => {
        state.onboardingStatus = 'loading';
        state.error = undefined;
      })
      .addCase(completeLicenseOnboarding.fulfilled, (state, action) => {
        state.onboardingStatus = 'succeeded';
        state.snapshot = action.payload;
      })
      .addCase(completeLicenseOnboarding.rejected, (state, action) => {
        state.onboardingStatus = 'failed';
        state.error = action.payload ?? action.error.message;
      })
      .addCase(syncCloudLicenseFromCallback.pending, (state) => {
        state.onboardingStatus = 'loading';
        state.error = undefined;
      })
      .addCase(syncCloudLicenseFromCallback.fulfilled, (state, action) => {
        state.onboardingStatus = 'succeeded';
        state.snapshot = action.payload;
      })
      .addCase(syncCloudLicenseFromCallback.rejected, (state, action) => {
        state.onboardingStatus = 'failed';
        state.error = action.payload ?? action.error.message;
      });
  }
});

export const { hydrateLicenseSnapshot, licenseRealtimeFailed, licenseRealtimeRequested } =
  licenseSlice.actions;
export default licenseSlice.reducer;

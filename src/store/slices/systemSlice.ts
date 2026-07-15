import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import {
  mapManagedServiceStatusResult,
  mapSystemInfo,
  type ManagedServiceStatusListResponse,
  type ServiceStatusEntry,
  type SystemInfo,
  type SystemInfoResponse
} from '@services/systemApi';
import { loadServiceStatuses, loadSystemInfo } from '@store/thunks/system';

type RequestStatus = 'idle' | 'loading' | 'succeeded' | 'failed';

interface SystemState {
  info: SystemInfo | null;
  services: ServiceStatusEntry[];
  infoStatus: RequestStatus;
  servicesStatus: RequestStatus;
  infoError?: string;
  servicesError?: string;
  infoUpdatedAt?: string | null;
  servicesUpdatedAt?: string | null;
}

const initialState: SystemState = {
  info: null,
  services: [],
  infoStatus: 'idle',
  servicesStatus: 'idle'
};

const systemInfoEqual = (left: SystemInfo | null, right: SystemInfo | null): boolean => {
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  return (
    left.name === right.name &&
    left.version === right.version &&
    left.appEnv === right.appEnv &&
    left.demoMode === right.demoMode &&
    left.displayVersion === right.displayVersion &&
    left.debug === right.debug &&
    left.docsUrl === right.docsUrl &&
    left.redocUrl === right.redocUrl &&
    left.openapiUrl === right.openapiUrl &&
    left.requestId === right.requestId &&
    left.timestamp === right.timestamp &&
    left.brokerAdapter.kind === right.brokerAdapter.kind &&
    left.brokerAdapter.label === right.brokerAdapter.label &&
    left.brokerAdapter.description === right.brokerAdapter.description &&
    left.brokerAdapter.environment === right.brokerAdapter.environment &&
    left.brokerAdapter.adapterVersion === right.brokerAdapter.adapterVersion &&
    left.brokerAdapter.protocolVersion === right.brokerAdapter.protocolVersion &&
    left.brokerAdapter.status === right.brokerAdapter.status
  );
};

const serviceStatusesEqual = (left: ServiceStatusEntry[], right: ServiceStatusEntry[]): boolean => {
  if (left === right) {
    return true;
  }
  if (left.length !== right.length) {
    return false;
  }
  return left.every((service, index) => {
    const other = right[index];
    return Boolean(
      other &&
        service.name === other.name &&
        service.url === other.url &&
        service.status === other.status &&
        service.error === other.error &&
        service.kind === other.kind &&
        service.fetchedAt === other.fetchedAt
    );
  });
};

const systemSlice = createSlice({
  name: 'system',
  initialState,
  reducers: {
    hydrateSystemInfo(state, action: PayloadAction<SystemInfoResponse>) {
      const nextInfo = mapSystemInfo(action.payload);
      const changed = !systemInfoEqual(state.info, nextInfo);
      if (changed) {
        state.info = nextInfo;
        state.infoUpdatedAt = new Date().toISOString();
      }
      state.infoStatus = 'succeeded';
      state.infoError = undefined;
    },
    hydrateManagedServiceStatuses(
      state,
      action: PayloadAction<ManagedServiceStatusListResponse | null | undefined>
    ) {
      const result = mapManagedServiceStatusResult(action.payload);
      const nextServices: ServiceStatusEntry[] = result.services.map((service) => ({
        name: service.name,
        url: service.healthUrl,
        status: service.status === 'offline' ? 'error' : service.status === 'online' ? 'online' : 'unknown',
        error: service.error,
        kind: 'service',
        fetchedAt: service.lastChecked
      }));
      const changed = !serviceStatusesEqual(state.services, nextServices);
      if (changed) {
        state.services = nextServices;
        state.servicesUpdatedAt = new Date().toISOString();
      }
      state.servicesStatus = 'succeeded';
      state.servicesError = undefined;
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadSystemInfo.pending, (state) => {
        state.infoStatus = 'loading';
        state.infoError = undefined;
      })
      .addCase(loadSystemInfo.fulfilled, (state, action) => {
        state.infoStatus = 'succeeded';
        state.info = action.payload;
        state.infoUpdatedAt = new Date().toISOString();
      })
      .addCase(loadSystemInfo.rejected, (state, action) => {
        state.infoStatus = 'failed';
        state.infoError = action.error.message ?? '加载系统信息失败';
      })
      .addCase(loadServiceStatuses.pending, (state) => {
        state.servicesStatus = 'loading';
        state.servicesError = undefined;
      })
      .addCase(loadServiceStatuses.fulfilled, (state, action) => {
        state.servicesStatus = 'succeeded';
        state.services = action.payload;
        state.servicesUpdatedAt = new Date().toISOString();
      })
      .addCase(loadServiceStatuses.rejected, (state, action) => {
        state.servicesStatus = 'failed';
        state.servicesError = action.error.message ?? '加载服务状态失败';
      });
  }
});

export const { hydrateManagedServiceStatuses, hydrateSystemInfo } = systemSlice.actions;
export default systemSlice.reducer;

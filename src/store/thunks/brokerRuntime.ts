import { createAsyncThunk } from '@reduxjs/toolkit';
import i18n from '@i18n';
import {
  activateBrokerAdapter as activateBrokerAdapterRequest,
  BrokerRuntimeApiError,
  fetchBrokerAdapters,
  fetchBrokerSwitchOperation,
  isBrokerSwitchTerminal,
  type BrokerRuntimeSnapshot,
  type BrokerSwitchOperation
} from '@services/brokerRuntimeApi';
import type { RootState } from '@store/index';
import { addToast } from '@store/slices/toastSlice';

export interface BrokerRuntimeRejectedValue {
  message: string;
  status?: number;
  code: string | null;
  requestId: string | null;
  system: boolean;
}

const rejectValueFromError = (error: BrokerRuntimeApiError): BrokerRuntimeRejectedValue => ({
  message: error.message,
  status: error.status,
  code: error.code,
  requestId: error.requestId,
  system: error.system
});

export const loadBrokerRuntime = createAsyncThunk<
  BrokerRuntimeSnapshot,
  void,
  { rejectValue: BrokerRuntimeRejectedValue }
>(
  'brokerRuntime/load',
  async (_, thunkAPI) => {
    try {
      return await fetchBrokerAdapters();
    } catch (error) {
      const apiError =
        error instanceof BrokerRuntimeApiError
          ? error
          : new BrokerRuntimeApiError(
              error instanceof Error ? error.message : 'Broker runtime is unavailable',
              { system: true }
            );
      return thunkAPI.rejectWithValue(rejectValueFromError(apiError));
    }
  }
);

export interface ActivateBrokerAdapterArgs {
  adapterId: string;
  idempotencyKey: string;
}

export const activateBrokerAdapter = createAsyncThunk<
  BrokerSwitchOperation,
  ActivateBrokerAdapterArgs,
  { state: RootState; rejectValue: BrokerRuntimeRejectedValue }
>('brokerRuntime/activate', async ({ adapterId, idempotencyKey }, thunkAPI) => {
  try {
    let operation = await activateBrokerAdapterRequest(adapterId, idempotencyKey);
    const deadline = Date.now() + 5 * 60 * 1000;
    while (!isBrokerSwitchTerminal(operation)) {
      if (Date.now() >= deadline) {
        throw new BrokerRuntimeApiError(
          `Broker adapter switch ${operation.operationId} did not finish within five minutes`,
          { system: true }
        );
      }
      await new Promise((resolve) => globalThis.setTimeout(resolve, 1000));
      operation = await fetchBrokerSwitchOperation(operation.operationId);
    }
    const toast = brokerSwitchToast(operation);
    if (toast) thunkAPI.dispatch(toast);
    return operation;
  } catch (error) {
    const apiError =
      error instanceof BrokerRuntimeApiError
        ? error
        : new BrokerRuntimeApiError(
            error instanceof Error ? error.message : 'Broker adapter switch request failed',
            { system: true }
          );
    const businessFailure = apiError.status === 409 || apiError.system === false;
    thunkAPI.dispatch(
      addToast({
        message: apiError.message,
        variant: businessFailure ? 'warning' : 'error',
        duration: 5000,
        statusCode: apiError.status,
        preventDuplicates: true,
        debug: businessFailure
          ? undefined
          : {
              action: 'activate broker adapter',
              expected: 'Backend accepts a controlled adapter switch operation',
              result: apiError.message,
              request: `target=${adapterId}`,
              response: apiError.requestId ? `request_id=${apiError.requestId}` : undefined
            }
      })
    );
    return thunkAPI.rejectWithValue(rejectValueFromError(apiError));
  }
});

export const brokerSwitchToast = (operation: BrokerSwitchOperation) => {
  if (operation.status === 'blocked') {
    const reason = operation.blockers.map((item) => item.message).filter(Boolean).join('; ');
    return addToast({
      message: reason || i18n.t('topbar.broker_switch.toast.blocked'),
      variant: 'warning',
      duration: 5000,
      preventDuplicates: true
    });
  }
  if (operation.status === 'completed') {
    return addToast({
      message: i18n.t('topbar.broker_switch.toast.completed', {
        adapter: operation.targetAdapterId
      }),
      variant: 'success',
      duration: 5000,
      preventDuplicates: true
    });
  }
  if (operation.status === 'failed_rolled_back') {
    return addToast({
      message:
        operation.errorMessage ||
        i18n.t('topbar.broker_switch.toast.rolled_back', {
          adapter: operation.previousAdapterId
        }),
      variant: 'warning',
      duration: 5000,
      preventDuplicates: true,
      debug: {
        action: 'broker adapter switch',
        expected: `Activate ${operation.targetAdapterId}`,
        result: operation.errorMessage ?? operation.errorCode ?? operation.status,
        response: `operation_id=${operation.operationId}`
      }
    });
  }
  if (operation.status === 'failed_manual_intervention') {
    return addToast({
      message: i18n.t('topbar.broker_switch.toast.manual_intervention', {
        operation: operation.operationId
      }),
      variant: 'error',
      duration: 5000,
      preventDuplicates: true,
      debug: {
        action: 'broker adapter switch',
        expected: 'Target activation or previous-adapter rollback completes',
        result: operation.errorMessage ?? operation.errorCode ?? operation.status,
        response: `operation_id=${operation.operationId}`
      }
    });
  }
  return null;
};

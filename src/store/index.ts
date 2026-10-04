import { configureStore } from '@reduxjs/toolkit';
import marketSubscriptionsReducer from './slices/marketSubscriptionsSlice';
import accountReducer from './slices/accountSlice';
import authReducer from './slices/authSlice';
import marketReducer from './slices/marketSlice';
import notificationsReducer from './slices/notificationsSlice';
import notificationSettingsReducer from './slices/notificationSettingsSlice';
import ordersReducer from './slices/ordersSlice';
import realtimeReducer from './slices/realtimeSlice';
import riskReducer from './slices/riskSlice';

import uiReducer from './slices/uiSlice';
import documentationReducer from './slices/documentationSlice';
import systemReducer from './slices/systemSlice';
import logsReducer from './slices/logsSlice';
import monitorReducer from './slices/monitorSlice';
import toastReducer from './slices/toastSlice';
import licenseReducer from './slices/licenseSlice';
import brokerRuntimeReducer from './slices/brokerRuntimeSlice';
import screenersReducer from './slices/screenersSlice';

const enableReduxRuntimeChecks = import.meta.env?.MODE === 'test';

export const store = configureStore({
  reducer: {
    ui: uiReducer,
    auth: authReducer,
    account: accountReducer,
    orders: ordersReducer,
    risk: riskReducer,

    notifications: notificationsReducer,
    notificationSettings: notificationSettingsReducer,
    market: marketReducer,
    marketSubscriptions: marketSubscriptionsReducer,
    realtime: realtimeReducer,
    documentation: documentationReducer,
    system: systemReducer,
    license: licenseReducer,
    logs: logsReducer,
    monitor: monitorReducer,
    toast: toastReducer,
    brokerRuntime: brokerRuntimeReducer,
    screeners: screenersReducer
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({
      immutableCheck: enableReduxRuntimeChecks,
      serializableCheck: enableReduxRuntimeChecks
    })
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
export type AppStore = typeof store;

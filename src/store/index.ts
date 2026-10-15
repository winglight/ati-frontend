import { checkCurrentEula } from './thunks/auth';
import { combineReducers } from 'redux';
import { browserSession } from '@services/browserSession';
import { sessionUserFromToken } from '@services/authApi';
import { logout, sessionRestored, recoveryUnavailable, requireEulaConsent } from './slices/authSlice';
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

const combinedReducer = combineReducers({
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
});

export const store = configureStore({
  devTools: false,
  reducer: (state: ReturnType<typeof combinedReducer> | undefined, action) => {
    if (action.type === logout.type || (action.type === sessionRestored.type && state?.auth.user && state.auth.user.username !== action.payload.user.username)) {
      state = undefined;
    }
    return combinedReducer(state, action);
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({
      immutableCheck: enableReduxRuntimeChecks,
      serializableCheck: enableReduxRuntimeChecks
    })
});

browserSession.subscribe((event) => {
  if (event.type === 'session') {
    store.dispatch(sessionRestored({ token: event.token, user: sessionUserFromToken(event.token) }));
    void store.dispatch(checkCurrentEula());
  } else if (event.type === 'ended') store.dispatch(logout());
  else store.dispatch(recoveryUnavailable(event.message));
});

if (typeof window !== 'undefined') window.addEventListener('ati:eula-required', () => {
  store.dispatch(requireEulaConsent());
  void store.dispatch(checkCurrentEula());
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
export type AppStore = typeof store;

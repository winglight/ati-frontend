import type { AppDispatch } from '@store/index';
import { logout } from '@store/slices/authSlice';
import {
  canRecoverStoredSession,
  loadStoredSession,
  persistAccessToken
} from '@store/thunks/auth';

let recoveryInFlight = false;

export const recoverStoredSessionOrLogout = (dispatch: AppDispatch): boolean => {
  if (recoveryInFlight) {
    return true;
  }
  persistAccessToken(null);
  dispatch(logout());
  if (!canRecoverStoredSession()) {
    return false;
  }
  recoveryInFlight = true;
  void dispatch(loadStoredSession()).finally(() => {
    recoveryInFlight = false;
  });
  return true;
};

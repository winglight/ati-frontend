import type { AppDispatch } from '@store/index';
import { logout } from '@store/slices/authSlice';
import { canRecoverStoredSession, loadStoredSession } from '@store/thunks/auth';

export const recoverStoredSessionOrLogout = (dispatch: AppDispatch): boolean => {
  if (!canRecoverStoredSession()) {
    dispatch(logout());
    return false;
  }
  void dispatch(loadStoredSession());
  return true;
};

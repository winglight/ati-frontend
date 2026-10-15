import type { AppDispatch } from '@store/index';
import { browserSession } from '@services/browserSession';

// HTTP, startup and every WS subscriber join the exact same recovery promise.
// Only a refresh endpoint's definitive 401 may end the session.
export const recoverStoredSessionOrLogout = (_dispatch: AppDispatch): boolean => {
  void browserSession.recover().catch(() => undefined);
  return true;
};

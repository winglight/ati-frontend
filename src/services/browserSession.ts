import { clearSessionCaches } from './sessionCache';
import { login, refreshBrowserSession, logoutBrowserSession } from './authApi';
import { resolveRequestUrl } from './config';
import { BrowserSession as SharedBrowserSession, createBrowserSession, type SessionDependencies } from '../utils/auth-session';
export {clearLegacyBrowserCredentials, SessionSupersededError, type SessionEvent} from '../utils/auth-session';

// Preserve the existing test/consumer constructor with main-UI cache cleanup.
export class BrowserSession extends SharedBrowserSession {
  constructor(dependencies: SessionDependencies) {
    super({...dependencies, clearCaches: clearSessionCaches});
  }
}
export const browserSession = createBrowserSession({
  endpoint: resolveRequestUrl('/api/auth/refresh'),
  refresh: refreshBrowserSession,
  login,
  logout: logoutBrowserSession,
  clearCaches: clearSessionCaches
});

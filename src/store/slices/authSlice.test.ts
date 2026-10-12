import assert from 'node:assert/strict';
import authReducer from './authSlice.js';
import { loadStoredSession, loginWithCredentials } from '../thunks/auth.js';

const session = {
  token: 'signed-session-token',
  user: { username: 'admin', roles: ['admin'], expiresAt: '2100-01-01T00:00:00Z' }
};

const initial = authReducer(undefined, { type: 'init' });
const credentials = { username: 'admin', password: 'test-only', autoLogin: false, eulaAccepted: true };
const signingIn = authReducer(initial, loginWithCredentials.pending('login', credentials));
const signedIn = authReducer(signingIn, loginWithCredentials.fulfilled(session, 'login', credentials));
assert.equal(signedIn.status, 'authenticated', 'Successful login must unlock routes without waiting for a websocket snapshot');
assert.equal(signedIn.token, session.token);
assert.equal(signedIn.user?.username, session.user.username);

const restoring = authReducer(initial, loadStoredSession.pending('restore', undefined));
const restored = authReducer(restoring, loadStoredSession.fulfilled(session, 'restore', undefined));
assert.equal(restored.status, 'authenticated', 'Restored session must unlock routes without waiting for a websocket snapshot');
assert.equal(restored.token, session.token);

console.log('Auth session route readiness regression tests passed');

import { createAsyncThunk } from '@reduxjs/toolkit';
import { AuthApiError, sessionUserFromToken, type SessionUser } from '@services/authApi';
import { browserSession, SessionSupersededError } from '@services/browserSession';
import { acceptCurrentEula, fetchCurrentEula, LicenseApiError } from '@services/licenseApi';
import type { RootState } from '@store/index';

interface AuthPayload { token: string; user: SessionUser; generation: number }
export interface AuthFailure { message: string; terminal: boolean; superseded: boolean }
const failure = (error: unknown): AuthFailure => ({
  message: error instanceof Error ? error.message : '认证服务暂时不可用，请重试。',
  terminal: error instanceof AuthApiError && error.status === 401,
  superseded: error instanceof SessionSupersededError
});

export const loadStoredSession = createAsyncThunk<AuthPayload, void | { explicitRecovery: true }, { rejectValue: AuthFailure }>(
  'auth/loadStoredSession', async (options, thunkAPI) => {
    try {
      const token = await (options?.explicitRecovery ? browserSession.recoverExplicitly() : browserSession.recover());
      return { token, user: sessionUserFromToken(token), generation: browserSession.getGeneration() };
    } catch (error) { return thunkAPI.rejectWithValue(failure(error)); }
  }
);

interface LoginCredentials { username: string; password: string; acceptedEulaVersion?: string }
// Credentials exist only in this short-lived handoff, never in Redux action meta.arg.
const loginCredentials = new Map<string, LoginCredentials>();
const loginOperation = createAsyncThunk<AuthPayload, string, { rejectValue: AuthFailure; state: RootState }>(
  'auth/loginWithCredentials', async (id, thunkAPI) => {
    const credentials = loginCredentials.get(id);
    loginCredentials.delete(id);
    try {
      if (!credentials) throw new AuthApiError('登录请求已结束，请重试');
      const { generation } = await browserSession.authenticate(credentials.username, credentials.password, thunkAPI.signal);
      if (generation !== browserSession.getGeneration()) throw new SessionSupersededError();
      if (credentials.acceptedEulaVersion) {
        // The explicit checkbox authorizes only the exact version displayed at login.
        await thunkAPI.dispatch(acceptSessionEula(credentials.acceptedEulaVersion));
        if (generation !== browserSession.getGeneration()) throw new SessionSupersededError();
      }
      const currentToken = browserSession.getToken();
      if (!currentToken) throw new SessionSupersededError();
      return { token: currentToken, user: sessionUserFromToken(currentToken), generation };
    } catch (error) { return thunkAPI.rejectWithValue(failure(error)); }
  }
);
export const loginWithCredentials = Object.assign(
  (credentials: LoginCredentials) => (dispatch: import('@store/index').AppDispatch) => {
    const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    loginCredentials.set(id, credentials);
    try {
      const operation = dispatch(loginOperation(id));
      void operation.finally(() => loginCredentials.delete(id));
      return operation;
    } catch (error) {
      loginCredentials.delete(id);
      throw error;
    }
  },
  { pending: loginOperation.pending, fulfilled: loginOperation.fulfilled, rejected: loginOperation.rejected }
);

export const logoutSession = createAsyncThunk<void, void, { rejectValue: string }>(
  'auth/logoutSession', async (_, thunkAPI) => {
    try { await browserSession.logout(); }
    catch { return thunkAPI.rejectWithValue('本机已退出，但服务器注销尚未完成。请联网后重试退出。'); }
  }
);

export const checkCurrentEula = createAsyncThunk<
  { eula: import('@services/licenseApi').EulaPayload; token: string }, void, { rejectValue: string }
>('auth/checkCurrentEula', async (_, thunkAPI) => {
  const token = browserSession.getToken();
  if (!token) return thunkAPI.rejectWithValue('请先登录');
  try {
    const eula = await fetchCurrentEula(token);
    return { eula, token };
  } catch { return thunkAPI.rejectWithValue('暂时无法确认协议状态，您的会话仍保留。请重试。'); }
});

export const acceptSessionEula = createAsyncThunk<
  { eula: import('@services/licenseApi').EulaPayload; token: string }, string | undefined, { rejectValue: string; state: RootState }
>('auth/acceptSessionEula', async (version, thunkAPI) => {
  const generation = browserSession.getGeneration();
  const token = browserSession.getToken();
  if (!token) return thunkAPI.rejectWithValue('请先登录');
  try {
    const expectedVersion = version ?? thunkAPI.getState().auth.eula?.version;
    if (!expectedVersion) return thunkAPI.rejectWithValue('请先加载当前协议');
    // Also protect older servers that do not yet enforce the version field.
    const current = await fetchCurrentEula(token);
    if (current.version !== expectedVersion) {
      await thunkAPI.dispatch(checkCurrentEula());
      return thunkAPI.rejectWithValue('协议版本已更新，请重新阅读并勾选同意。');
    }
    if (generation !== browserSession.getGeneration()) throw new SessionSupersededError();
    const activeToken = browserSession.getToken();
    if (!activeToken) throw new SessionSupersededError();
    const eula = await acceptCurrentEula(activeToken, expectedVersion);
    if (generation !== browserSession.getGeneration()) throw new SessionSupersededError();
    // Renewal can start its own read while this explicit acceptance is pending.
    // Reconcile the server result with the current token instead of leaving an
    // older unaccepted read as the final UI state.
    if (thunkAPI.getState().auth.consentRequestId !== thunkAPI.requestId || activeToken !== browserSession.getToken()) {
      await thunkAPI.dispatch(checkCurrentEula());
    }
    return { eula, token: activeToken };
  } catch (error) {
    if (error instanceof LicenseApiError && error.status === 409) {
      await thunkAPI.dispatch(checkCurrentEula());
    }
    return thunkAPI.rejectWithValue('协议确认未完成。请重试，或刷新查看最新版本。');
  }
});

export const __AUTH_TESTING__ = { pendingCredentialHandoffs: (): number => loginCredentials.size };

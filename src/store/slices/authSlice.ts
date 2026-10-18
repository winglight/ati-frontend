import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { SessionUser } from '@services/authApi';
import { initializeDashboard } from '@store/thunks/initializeDashboard';
import {
  loadStoredSession,
  loginWithCredentials, checkCurrentEula, acceptSessionEula
} from '@store/thunks/auth';
import { createPublicSession, isAnonymousAccessAllowed } from '@store/publicSession';
import type { Language } from '../../i18n';

type AuthStatus = 'idle' | 'loading' | 'authenticated' | 'unauthenticated' | 'unavailable';

interface AuthState {
  status: AuthStatus;
  user: SessionUser | null;
  token: string | null;
  error?: string;
  requestId?: string;
  eula?: import('@services/licenseApi').EulaPayload;
  consentStatus?: 'checking' | 'required' | 'accepted' | 'unavailable';
  consentError?: string;
  consentRequestId?: string;
}

const allowAnonymous = isAnonymousAccessAllowed();

const createAnonymousSession = (): { user: SessionUser; token: string } => {
  const session = createPublicSession();
  return { user: session.user, token: session.token };
};

const createUnauthenticatedState = (): AuthState => ({
  status: 'unauthenticated',
  user: null,
  token: null
});

const createDefaultState = (): AuthState => {
  if (allowAnonymous) {
    const session = createAnonymousSession();
    return {
      status: 'authenticated',
      user: session.user,
      token: session.token
    };
  }
  return createUnauthenticatedState();
};

const createInitialState = (): AuthState => allowAnonymous ? createDefaultState() : {
  status: 'loading', user: null, token: null
};

const initialState: AuthState = createInitialState();

const resetToDefaultState = (state: AuthState) => {
  const nextState = createDefaultState();
  state.status = nextState.status;
  state.user = nextState.user;
  state.token = nextState.token;
};

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setToken(state, action: PayloadAction<string | null>) {
      state.token = action.payload;
    },
    setUserLanguage(state, action: PayloadAction<Language>) {
      if (state.user) {
        state.user.language = action.payload;
      }
    },
    hydrateCurrentUser(state, action: PayloadAction<SessionUser>) {
      state.user = action.payload;
      state.status = 'authenticated';
      state.error = undefined;
    },
    requireEulaConsent(state) { state.consentStatus = 'required'; },
    sessionRestored(state, action: PayloadAction<{ token: string; user: SessionUser }>) {
      const sameAcceptedUser = state.user?.username === action.payload.user.username && state.consentStatus === 'accepted';
      state.token = action.payload.token;
      state.user = action.payload.user;
      state.status = 'authenticated';
      // Revalidating the same user's accepted session must not remount every route.
      if (!sameAcceptedUser) state.consentStatus = 'checking';
      state.error = undefined;
    },
    recoveryUnavailable(state, action: PayloadAction<string>) {
      state.status = state.token && state.user ? 'authenticated' : 'unavailable';
      state.error = action.payload;
    },
    logout(state) {
      resetToDefaultState(state);
      state.error = undefined;
      state.requestId = undefined;
      state.eula = undefined;
      state.consentStatus = undefined;
      state.consentError = undefined;
      state.consentRequestId = undefined;
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadStoredSession.pending, (state, action) => {
        if (!state.token) state.status = 'loading';
        state.requestId = action.meta.requestId;
        state.error = undefined;
      })
      .addCase(loadStoredSession.fulfilled, (state, action) => {
        if (state.requestId !== action.meta.requestId) return;
        state.status = 'authenticated';
        state.token = action.payload.token;
        state.user = action.payload.user;
        state.error = undefined;
        state.requestId = undefined;
      })
      .addCase(loadStoredSession.rejected, (state, action) => {
        if (state.requestId !== action.meta.requestId || action.payload?.superseded) return;
        state.requestId = undefined;
        state.error = action.payload?.message ?? action.error.message;
        if (action.payload?.terminal) resetToDefaultState(state);
        else state.status = state.token && state.user ? 'authenticated' : 'unavailable';
      })
      .addCase(loginWithCredentials.pending, (state, action) => {
        state.status = 'loading';
        state.requestId = action.meta.requestId;
        state.error = undefined;
      })
      .addCase(loginWithCredentials.fulfilled, (state, action) => {
        if (state.requestId !== action.meta.requestId) return;
        state.status = 'authenticated';
        state.token = action.payload.token;
        state.user = action.payload.user;
        state.error = undefined;
        state.requestId = undefined;
      })
      .addCase(loginWithCredentials.rejected, (state, action) => {
        if (state.requestId !== action.meta.requestId || action.payload?.superseded) return;
        state.requestId = undefined;
        state.error = action.payload?.message ?? action.error.message;
        state.status = state.token && state.user ? 'authenticated' : 'unauthenticated';
      })
      .addCase(checkCurrentEula.pending, (state, action) => {
        if (state.consentStatus !== 'accepted') state.consentStatus = 'checking';
        state.consentRequestId = action.meta.requestId; state.consentError = undefined;
      })
      .addCase(checkCurrentEula.fulfilled, (state, action) => {
        if (state.consentRequestId !== action.meta.requestId || state.token !== action.payload.token) return;
        state.eula = action.payload.eula;
        state.consentStatus = action.payload.eula.accepted ? 'accepted' : 'required';
        state.consentRequestId = undefined;
      })
      .addCase(checkCurrentEula.rejected, (state, action) => {
        if (state.consentRequestId !== action.meta.requestId) return;
        state.consentStatus = 'unavailable'; state.consentError = action.payload; state.consentRequestId = undefined;
      })
      .addCase(acceptSessionEula.pending, (state, action) => {
        state.consentStatus = 'checking'; state.consentRequestId = action.meta.requestId; state.consentError = undefined;
      })
      .addCase(acceptSessionEula.fulfilled, (state, action) => {
        if (state.consentRequestId !== action.meta.requestId || state.token !== action.payload.token) return;
        state.eula = action.payload.eula;
        state.consentStatus = action.payload.eula.accepted ? 'accepted' : 'required';
        state.consentRequestId = undefined;
      })
      .addCase(acceptSessionEula.rejected, (state, action) => {
        if (state.consentRequestId !== action.meta.requestId) return;
        state.consentStatus = 'required'; state.consentError = action.payload; state.consentRequestId = undefined;
      })
      .addCase(initializeDashboard.pending, (state) => {
        state.error = undefined;
      })
      .addCase(initializeDashboard.fulfilled, (state, action) => {
        state.user = action.payload.user;
      })
      .addCase(initializeDashboard.rejected, (state, action) => {
        state.error = action.error.message;
      });
  }
});

export const { hydrateCurrentUser, setToken, setUserLanguage, logout, sessionRestored, recoveryUnavailable, requireEulaConsent } = authSlice.actions;

export default authSlice.reducer;

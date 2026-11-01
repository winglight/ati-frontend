import { useCallback } from 'react';
import { useStore } from 'react-redux';
import { browserSession } from '@services/browserSession';
import { useAppSelector } from '@store/hooks';
import type { RootState } from '@store/index';

// Credentials rotate within a session. Data subscriptions belong to the user /
// permissions / login generation, not to the short-lived credential string.
export function authenticatedScope(state: Pick<RootState, 'auth'>, generation: number): string | null {
  const { token, user } = state.auth;
  return token ? JSON.stringify([generation, user?.username ?? null, [...(user?.roles ?? [])].sort()]) : null;
}

export function useAuthenticatedScope() {
  const store = useStore<RootState>();
  const scopeKey = useAppSelector((state) => authenticatedScope(state, browserSession.getGeneration()));
  const getToken = useCallback(() => {
    const state = store.getState();
    return authenticatedScope(state, browserSession.getGeneration()) === scopeKey ? state.auth.token : null;
  }, [scopeKey, store]);
  return { scopeKey, getToken };
}

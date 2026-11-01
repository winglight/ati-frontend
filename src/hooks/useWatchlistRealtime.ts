import { useCallback, useEffect, useRef } from 'react';
import type { WatchlistGroup } from '@features/dashboard/types';
import { getWatchlistVersion } from '@services/watchlistApi';
import { subscribeWatchlistRealtime, WatchlistSnapshotOrder } from '@services/watchlistRealtime';

/** Stable authenticated identity, not access-token lifetime, owns the subscription. */
export const useWatchlistRealtime = ({ scopeKey, getToken, onSnapshot }: {
  scopeKey: string | null;
  getToken: () => string | null;
  onSnapshot: (groups: WatchlistGroup[]) => void;
}) => {
  const callback = useRef(onSnapshot);
  callback.current = onSnapshot;
  const state = useRef({ scopeKey, order: new WatchlistSnapshotOrder() });
  if (state.current.scopeKey !== scopeKey) state.current = { scopeKey, order: new WatchlistSnapshotOrder() };
  const applyGroups = useCallback((groups: WatchlistGroup[], expectedScope = scopeKey) => {
    if (!expectedScope || expectedScope !== state.current.scopeKey || !getToken()) return;
    if (state.current.order.accept(getWatchlistVersion(groups))) callback.current(groups);
  }, [scopeKey, getToken]);
  useEffect(() => {
    if (!scopeKey) return;
    let disposed = false;
    const current = state.current;
    const subscription = subscribeWatchlistRealtime({
      tokenProvider: getToken,
      onOpen: () => { if (!disposed) current.order.reconnected(); },
      onSnapshot: (groups) => {
        if (disposed || current !== state.current || !getToken()) return;
        if (current.order.accept(getWatchlistVersion(groups), true)) callback.current(groups);
      }
    });
    return () => { disposed = true; subscription.dispose(); };
  }, [scopeKey, getToken]);
  return applyGroups;
};

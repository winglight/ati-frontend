import { useEffect } from 'react';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { loadScreenerSummaries } from '@store/thunks/screeners';
import {
  screenersRealtimeConnectionChanged,
  screenersRealtimeEnvelopeReceived,
  screenersSnapshotRequested
} from '@store/slices/screenersSlice';
import { subscribeScreenersRealtime } from '@services/screenersRealtime';

export const useScreenersFeed = () => {
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token);
  const state = useAppSelector((root) => root.screeners);

  useEffect(() => {
    if (!token) {
      return;
    }
    let task = dispatch(loadScreenerSummaries());
    // Persisted cycle projections can be enriched after the live summary arrives.
    const refresh = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        task.abort();
        task = dispatch(loadScreenerSummaries());
      }
    }, 30_000);
    return () => {
      task.abort();
      window.clearInterval(refresh);
    };
  }, [dispatch, token]);

  useEffect(() => {
    if (!token) {
      return;
    }
    const subscription = subscribeScreenersRealtime({
      tokenProvider: () => token,
      onConnectionChange: (connected) => dispatch(screenersRealtimeConnectionChanged(connected)),
      onEnvelope: (envelope) => dispatch(screenersRealtimeEnvelopeReceived(envelope))
    });
    return () => subscription.dispose();
  }, [dispatch, token]);

  useEffect(() => {
    if (!token || !state.realtime.needsSnapshot || state.status === 'loading') {
      return;
    }
    dispatch(screenersSnapshotRequested());
    void dispatch(loadScreenerSummaries());
  }, [dispatch, state.realtime.needsSnapshot, state.status, token]);

  return state;
};

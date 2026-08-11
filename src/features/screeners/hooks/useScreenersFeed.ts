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
    if (!token || state.status !== 'idle') {
      return;
    }
    const task = dispatch(loadScreenerSummaries());
    return () => task.abort();
  }, [dispatch, state.status, token]);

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
    const task = dispatch(loadScreenerSummaries());
    return () => task.abort();
  }, [dispatch, state.realtime.needsSnapshot, state.status, token]);

  return state;
};

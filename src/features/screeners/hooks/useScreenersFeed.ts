import { useEffect, useRef } from 'react';
import { useStore } from 'react-redux';
import type { RootState } from '@store/index';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { loadScreenerSummaries, loadScreenerDashboard } from '@store/thunks/screeners';
import { useAuthenticatedScope } from '../../../hooks/useAuthenticatedScope';
import {
  screenersRealtimeUnavailable,
  screenersRealtimeConnectionChanged,
  screenersRealtimeEnvelopeReceived,
  screenersSnapshotRequested,
  screenersScopeReset
} from '@store/slices/screenersSlice';
import { subscribeScreenersRealtime } from '@services/screenersRealtime';

export const useScreenersFeed = ({summaryOnly = false}: {summaryOnly?:boolean} = {}) => {
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const { scopeKey, getToken } = useAuthenticatedScope();
  const state = useAppSelector((root) => root.screeners);
  const repairs = useRef(new Map<string, { abort: () => void }>());
  const gapRequest = useRef<{ abort: () => void } | null>(null);

  useEffect(() => {
    dispatch(screenersScopeReset());
    if (!scopeKey) {
      return;
    }
    const activeRepairs = repairs.current;
    const task = dispatch(loadScreenerSummaries(summaryOnly ? {summaryOnly:true} : undefined));
    return () => {
      task.abort();
      gapRequest.current?.abort();
      gapRequest.current = null;
      activeRepairs.forEach((repair) => repair.abort());
      activeRepairs.clear();
    };
  }, [dispatch, scopeKey, summaryOnly]);

  useEffect(() => {
    if (!scopeKey) {
      return;
    }
    let opened = false;
    let reconnectTask: { abort: () => void } | null = null;
    const subscription = subscribeScreenersRealtime({
      tokenProvider: getToken,
      onUnavailable: () => { if (getToken()) dispatch(screenersRealtimeUnavailable()); },
      onConnectionChange: (connected) => {
        if (!getToken()) return;
        dispatch(screenersRealtimeConnectionChanged(connected));
        if (connected && opened) {
          reconnectTask?.abort();
          reconnectTask = dispatch(loadScreenerSummaries(summaryOnly ? {summaryOnly:true} : undefined));
        }
        if (connected) opened = true;
      },
      onEnvelope: (envelope) => { if (getToken()) dispatch(screenersRealtimeEnvelopeReceived(envelope)); }
    });
    return () => { reconnectTask?.abort(); subscription.dispose(); };
  }, [dispatch, getToken, scopeKey, summaryOnly]);

  useEffect(() => {
    // Scope reset runs earlier in this commit. Never act on the previous
    // render's repair flags with the next user's credentials.
    const current = store.getState().screeners;
    if (!scopeKey || !getToken() || !current.realtime.needsSnapshot || current.status === 'loading') {
      return;
    }
    dispatch(screenersSnapshotRequested());
    const task = dispatch(loadScreenerSummaries(summaryOnly ? {summaryOnly:true} : undefined));
    gapRequest.current = task;
    void task.finally(() => {
      if (gapRequest.current === task) gapRequest.current = null;
    });
  }, [dispatch, getToken, store, state.realtime.needsSnapshot, state.status, scopeKey, summaryOnly]);

  useEffect(() => {
    // Mobile repairs its selected, compact projection; never load hidden dashboards.
    if (!scopeKey || !getToken() || summaryOnly) return;
    for (const [id, repair] of Object.entries(store.getState().screeners.dashboardRecovery)) {
      if (repair.status !== 'pending') continue;
      const task = dispatch(loadScreenerDashboard(id));
      repairs.current.set(id, task);
      void task.finally(() => {
        if (repairs.current.get(id) === task) repairs.current.delete(id);
      });
    }
  }, [dispatch, getToken, store, scopeKey, state.dashboardRecovery, summaryOnly]);

  return state;
};

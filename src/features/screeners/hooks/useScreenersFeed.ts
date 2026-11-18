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

export const useScreenersFeed = ({summaryOnly = false, definitionsOnly = false, selectedId}: {summaryOnly?:boolean; definitionsOnly?:boolean; selectedId?: string | null} = {}) => {
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const { scopeKey, getToken } = useAuthenticatedScope();
  const state = useAppSelector((root) => root.screeners);
  const activeId = definitionsOnly ? (selectedId && state.itemsById[selectedId] ? selectedId : state.order[0]) : undefined;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const repairs = useRef(new Map<string, { abort: () => void }>());
  const gapRequest = useRef<{ abort: () => void } | null>(null);

  useEffect(() => {
    dispatch(screenersScopeReset());
    if (!scopeKey) {
      return;
    }
    const activeRepairs = repairs.current;
    const task = dispatch(loadScreenerSummaries(definitionsOnly ? {definitionsOnly:true} : summaryOnly ? {summaryOnly:true} : undefined));
    return () => {
      task.abort();
      gapRequest.current?.abort();
      gapRequest.current = null;
      activeRepairs.forEach((repair) => repair.abort());
      activeRepairs.clear();
    };
  }, [dispatch, scopeKey, summaryOnly, definitionsOnly]);

  useEffect(() => {
    if (!scopeKey) {
      return;
    }
    let disposed = false;
    let opened = false;
    let reconnectTask: { abort: () => void } | null = null;
    const subscription = subscribeScreenersRealtime({
      tokenProvider: getToken,
      onUnavailable: () => { if (!disposed && getToken()) dispatch(screenersRealtimeUnavailable()); },
      onConnectionChange: (connected) => {
        if (disposed || !getToken()) return;
        dispatch(screenersRealtimeConnectionChanged(connected));
        if (connected && opened) {
          reconnectTask?.abort();
          const id = activeIdRef.current;
          reconnectTask = definitionsOnly && id
            ? dispatch(loadScreenerDashboard(id))
            : dispatch(loadScreenerSummaries(definitionsOnly ? {definitionsOnly:true} : summaryOnly ? {summaryOnly:true} : undefined));
        }
        if (connected) opened = true;
      },
      onEnvelope: (envelope) => {
        const id = String(envelope.payload.screenerId ?? envelope.payload.screener_id ?? '');
        if (disposed || !getToken()) return;
        // Preview events are keyed by runId (including unsaved/new definitions).
        // Observe sequence metadata for hidden runtime events without storing
        // their payload, otherwise intentional filtering looks like packet loss.
        const selected = !definitionsOnly || id === activeIdRef.current || envelope.event === 'screener.preview.event';
        if (!selected && envelope.payload.eventType === 'screener.dashboard.snapshot') return;
        dispatch(screenersRealtimeEnvelopeReceived(selected ? envelope : {
          ...envelope, payload: { sequence: envelope.payload.sequence }
        }));
      }
    });
    return () => { disposed = true; reconnectTask?.abort(); subscription.dispose(); };
  }, [dispatch, getToken, scopeKey, summaryOnly, definitionsOnly]);

  useEffect(() => () => {
    gapRequest.current?.abort();
    gapRequest.current = null;
  }, [activeId]);

  useEffect(() => {
    // Scope reset runs earlier in this commit. Never act on the previous
    // render's repair flags with the next user's credentials.
    const current = store.getState().screeners;
    if (!scopeKey || !getToken() || !current.realtime.needsSnapshot || current.status === 'loading') {
      return;
    }
    dispatch(screenersSnapshotRequested());
    const task = definitionsOnly && activeId
      ? dispatch(loadScreenerDashboard(activeId))
      : dispatch(loadScreenerSummaries(definitionsOnly ? {definitionsOnly:true} : summaryOnly ? {summaryOnly:true} : undefined));
    gapRequest.current = task;
    void task.finally(() => {
      if (gapRequest.current === task) gapRequest.current = null;
    });
  }, [dispatch, getToken, store, state.realtime.needsSnapshot, state.status, scopeKey, summaryOnly, definitionsOnly, activeId]);

  useEffect(() => {
    // Mobile repairs its selected, compact projection; never load hidden dashboards.
    if (!scopeKey || !getToken() || summaryOnly) return;
    if (definitionsOnly) {
      for (const [id, task] of repairs.current) {
        if (id !== activeId) { task.abort(); repairs.current.delete(id); }
      }
    }
    for (const [id, repair] of Object.entries(store.getState().screeners.dashboardRecovery)) {
      if (repair.status !== 'pending' || (definitionsOnly && id !== activeId) || repairs.current.has(id)) continue;
      const task = dispatch(loadScreenerDashboard(id));
      repairs.current.set(id, task);
      void task.finally(() => {
        if (repairs.current.get(id) === task) repairs.current.delete(id);
      });
    }
  }, [dispatch, getToken, store, scopeKey, state.dashboardRecovery, summaryOnly, definitionsOnly, activeId]);

  return state;
};

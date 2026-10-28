import { useEffect } from 'react';
import { useStore } from 'react-redux';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import type { RootState } from '@store/index';
import { logsStreamReceived, logsStreamStatusChanged } from '@store/slices/logsSlice';
import { subscribeLogs } from '@services/logsApi';
import { expandLevels } from '@utils/logLevels';

interface SharedLogStream {
  key: string;
  controller: AbortController;
  owners: Set<object>;
}
const streams = new WeakMap<object, SharedLogStream>();

export const useLogsStream = (active: boolean) => {
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const token = useAppSelector((state) => state.auth.token);
  const { filters, page, pageSize, autoTail, status } = useAppSelector((state) => state.logs);
  useEffect(() => {
    if (!active || !token || !autoTail || page !== 1 || status !== 'succeeded') return;
    const params = {
      limit: pageSize, levels: expandLevels(filters.levels),
      start: filters.start ?? undefined, end: filters.end ?? undefined,
      search: filters.search || undefined, module: filters.module
    };
    const key = JSON.stringify([token, params]);
    const owner = {};
    let shared = streams.get(store);
    if (!shared || shared.key !== key) {
      shared?.controller.abort();
      const controller = new AbortController();
      shared = { key, controller, owners: new Set() };
      streams.set(store, shared);
      dispatch(logsStreamStatusChanged({ status: 'connecting' }));
      void subscribeLogs({
        ...params, afterSequence: store.getState().logs.latestSequence ?? undefined
      }, token, controller.signal, (payload) => {
        if (!controller.signal.aborted && streams.get(store)?.controller === controller) {
          dispatch(logsStreamReceived(payload));
        }
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) dispatch(logsStreamStatusChanged({
          status: 'failed', error: error instanceof Error ? error.message : 'Log stream failed'
        }));
      });
    }
    const current = shared;
    current.owners.add(owner);
    return () => {
      current.owners.delete(owner);
      if (!current.owners.size) {
        current.controller.abort();
        if (streams.get(store) === current) {
          streams.delete(store);
          dispatch(logsStreamStatusChanged({ status: 'idle' }));
        }
      }
    };
  }, [active, token, autoTail, page, pageSize, status, filters, dispatch, store]);
};


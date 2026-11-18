import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useStore } from 'react-redux';
import PanelCard from '@features/dashboard/components/PanelCard';
import { useTranslation } from '@i18n';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import type { RootState } from '@store/index';
import { loadScreenerSummaries, loadScreenerDashboard } from '@store/thunks/screeners';
import { controlScreenerRuntime, ScreenersApiError, type ScreenerRuntimeCommand } from '@services/screenersApi';
import { useScreenersFeed } from '../hooks/useScreenersFeed';
import { formatScreenerError } from '../errors';
import ScreenerRow from './ScreenerRow';
import type { ScreenerDetailTab } from './ScreenerDetailModal';
import styles from './screeners.module.css';

const ScreenerDetailModal = lazy(() => import('./ScreenerDetailModal'));

export default function ScreenersPanel({compact=false,workspace=false}:{compact?:boolean;workspace?:boolean}) {
  useWorkbenchLocale();
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const token = useAppSelector((current) => current.auth.token);
  const [focusId, setFocusId] = useState<string|null>(null);
  const state = useScreenersFeed({definitionsOnly: workspace, selectedId: focusId});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedTab, setSelectedTab] = useState<ScreenerDetailTab>('overview');
  const [candidateAction, setCandidateAction] = useState<{ kind: 'watch' | 'trade'; symbol: string } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controlRef = useRef<AbortController | null>(null);
  const refreshTasks = useRef<Array<{abort: () => void}>>([]);
  const selected = selectedId ? state.itemsById[selectedId] ?? null : null;
  const visibleError = error ?? state.error;

  const focusedId = focusId && state.itemsById[focusId] ? focusId : state.order[0];
  useEffect(() => {
    if (!workspace || !focusedId) return;
    if (store.getState().screeners.dashboardVersions[focusedId]) return;
    const task = dispatch(loadScreenerDashboard(focusedId));
    return () => { task.abort(); };
  }, [dispatch, focusedId, store, workspace]);

  useEffect(() => {
    setBusyId(null);
    setError(null);
    return () => {
      controlRef.current?.abort();
      refreshTasks.current.forEach(task => task.abort());
      refreshTasks.current = [];
    };
  }, [focusedId]);

  const control = async (id: string, command: ScreenerRuntimeCommand) => {
    setBusyId(id);
    setError(null);
    controlRef.current?.abort();
    const controller = new AbortController();
    controlRef.current = controller;
    try {
      await controlScreenerRuntime(id, command, token, controller.signal);
      if (controller.signal.aborted) return;
      if (workspace) {
        const task = dispatch(loadScreenerDashboard(id));
        refreshTasks.current.push(task);
        await task.unwrap();
      }
      else await dispatch(loadScreenerSummaries()).unwrap();
    } catch (reason) {
      if (!controller.signal.aborted) {
        if (reason instanceof ScreenersApiError && reason.code === 'screener_runtime_already_active') {
          if (workspace) {
            const task = dispatch(loadScreenerDashboard(id));
            refreshTasks.current.push(task);
            await task;
          }
          else await dispatch(loadScreenerSummaries());
        } else {
          setError(reason instanceof Error ? reason.message : 'screeners_request_failed');
        }
      }
    } finally {
      if (!controller.signal.aborted) setBusyId(null);
    }
  };

  const refreshOnce = () => {
    refreshTasks.current.forEach(task => task.abort());
    refreshTasks.current = [dispatch(loadScreenerSummaries(workspace ? {definitionsOnly: true} : undefined))];
    if (workspace && focusedId) refreshTasks.current.push(dispatch(loadScreenerDashboard(focusedId)));
  };

  return (
    <PanelCard
      title={t('screeners_panel.title')}
      actions={[{ label: t('screeners_panel.actions.add'), onClick: () => setCreateOpen(true) }]}
    >
      {visibleError ? <div className={styles.error} role="alert">{formatScreenerError(visibleError, t)}</div> : null}
      {state.status === 'loading' && !state.order.length ? <div className={styles.empty}>{t('screeners_panel.loading')}</div> : null}
      {state.status !== 'loading' && !state.order.length ? <div className={styles.empty}>{t('screeners_panel.empty')}</div> : null}
      <div className={workspace ? styles.workspaceLayout : undefined}>
      {workspace ? <aside className={styles.workspaceList} aria-label={wt("扫描器列表")}>{state.order.map(id => <button type="button" key={id} aria-pressed={id === focusedId} onClick={() => setFocusId(id)}><strong>{state.itemsById[id].definition.name}</strong><small>{state.itemsById[id].runtime?.state ?? '—'}</small></button>)}</aside> : null}
      <div className={compact ? styles.compactRows : styles.rows}>
        {workspace && focusedId && state.dashboardRecovery[focusedId]?.status === 'loading' ? <p role="status">{t('screeners_panel.loading')}</p> : null}
        {workspace && focusedId && state.dashboardRecovery[focusedId]?.status === 'failed' ? <p role="alert">{formatScreenerError('screeners_request_failed', t)} <button type="button" onClick={() => { refreshTasks.current.push(dispatch(loadScreenerDashboard(focusedId))); }}>{t('system_error.boundary.retry')}</button></p> : null}
        {(workspace ? state.order.filter(id => id === focusedId && Boolean(state.dashboardVersions[id])) : state.order).map((id) => (
          compact ? <button key={id} type="button" className={styles.compactRow} onClick={() => { setSelectedTab('overview'); setSelectedId(id); }}><span><strong>{state.itemsById[id].definition.name}</strong><small>{state.itemsById[id].runtime?.state ?? '—'}</small></span><span>{wt("候选")}<strong>{state.itemsById[id].recentCandidates?.candidateCount ?? state.itemsById[id].recentCandidates?.total ?? '—'}</strong><small>{state.itemsById[id].runtime?.heartbeat_at ? new Date(state.itemsById[id].runtime!.heartbeat_at!).toLocaleTimeString() : wt("等待运行")}</small></span></button> : <ScreenerRow
            key={id}
            item={state.itemsById[id]}
            busy={busyId === id || (workspace && state.dashboardRecovery[id]?.status === 'loading')}
            onOpen={() => { setSelectedTab('overview'); setSelectedId(id); }}
            onOpenLogs={() => { setSelectedTab('logs'); setSelectedId(id); }}
            onControl={(command) => void control(id, command)}
            onWatch={(symbol) => { setCandidateAction({ kind: 'watch', symbol }); setSelectedTab('results'); setSelectedId(id); }}
            onTrade={(symbol) => { setCandidateAction({ kind: 'trade', symbol }); setSelectedTab('results'); setSelectedId(id); }}
          />
        ))}
      </div>
      </div>
      {selected || createOpen ? (
        <Suspense fallback={null}>
          <ScreenerDetailModal
            item={selected}
            createMode={createOpen}
            initialTab={selectedTab}
            initialCandidateAction={candidateAction?.kind}
            initialSymbol={candidateAction?.symbol}
            onClose={() => { setSelectedId(null); setSelectedTab('overview'); setCandidateAction(null); setCreateOpen(false); }}
            onChanged={refreshOnce}
          />
        </Suspense>
      ) : null}
    </PanelCard>
  );
}

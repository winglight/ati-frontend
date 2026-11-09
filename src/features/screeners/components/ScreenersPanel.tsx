import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import PanelCard from '@features/dashboard/components/PanelCard';
import { useTranslation } from '@i18n';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { loadScreenerSummaries } from '@store/thunks/screeners';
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
  const token = useAppSelector((current) => current.auth.token);
  const state = useScreenersFeed();
  const [focusId, setFocusId] = useState<string|null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedTab, setSelectedTab] = useState<ScreenerDetailTab>('overview');
  const [candidateAction, setCandidateAction] = useState<{ kind: 'watch' | 'trade'; symbol: string } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controlRef = useRef<AbortController | null>(null);
  const selected = selectedId ? state.itemsById[selectedId] ?? null : null;
  const visibleError = error ?? state.error;

  useEffect(() => () => controlRef.current?.abort(), []);

  const control = async (id: string, command: ScreenerRuntimeCommand) => {
    setBusyId(id);
    setError(null);
    controlRef.current?.abort();
    const controller = new AbortController();
    controlRef.current = controller;
    try {
      await controlScreenerRuntime(id, command, token, controller.signal);
      await dispatch(loadScreenerSummaries()).unwrap();
    } catch (reason) {
      if (!controller.signal.aborted) {
        if (reason instanceof ScreenersApiError && reason.code === 'screener_runtime_already_active') {
          await dispatch(loadScreenerSummaries());
        } else {
          setError(reason instanceof Error ? reason.message : 'screeners_request_failed');
        }
      }
    } finally {
      if (!controller.signal.aborted) setBusyId(null);
    }
  };

  const refreshOnce = () => void dispatch(loadScreenerSummaries());

  return (
    <PanelCard
      title={t('screeners_panel.title')}
      actions={[{ label: t('screeners_panel.actions.add'), onClick: () => setCreateOpen(true) }]}
    >
      {visibleError ? <div className={styles.error} role="alert">{formatScreenerError(visibleError, t)}</div> : null}
      {state.status === 'loading' && !state.order.length ? <div className={styles.empty}>{t('screeners_panel.loading')}</div> : null}
      {state.status !== 'loading' && !state.order.length ? <div className={styles.empty}>{t('screeners_panel.empty')}</div> : null}
      <div className={workspace ? styles.workspaceLayout : undefined}>
      {workspace ? <aside className={styles.workspaceList} aria-label={wt("扫描器列表")}>{state.order.map(id => <button type="button" key={id} aria-pressed={id === (focusId ?? state.order[0])} onClick={() => setFocusId(id)}><strong>{state.itemsById[id].definition.name}</strong><small>{state.itemsById[id].runtime?.state ?? 'STOPPED'}</small></button>)}</aside> : null}
      <div className={compact ? styles.compactRows : styles.rows}>
        {(workspace ? state.order.filter(id => id === (focusId ?? state.order[0])) : state.order).map((id) => (
          compact ? <button key={id} type="button" className={styles.compactRow} onClick={() => { setSelectedTab('overview'); setSelectedId(id); }}><span><strong>{state.itemsById[id].definition.name}</strong><small>{state.itemsById[id].runtime?.state ?? 'STOPPED'}</small></span><span>{wt("候选")}<strong>{state.itemsById[id].recentCandidates?.candidateCount ?? state.itemsById[id].recentCandidates?.total ?? '—'}</strong><small>{state.itemsById[id].runtime?.heartbeat_at ? new Date(state.itemsById[id].runtime!.heartbeat_at!).toLocaleTimeString() : wt("等待运行")}</small></span></button> : <ScreenerRow
            key={id}
            item={state.itemsById[id]}
            busy={busyId === id}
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

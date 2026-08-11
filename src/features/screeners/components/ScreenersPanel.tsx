import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import PanelCard from '@features/dashboard/components/PanelCard';
import { useAppDispatch } from '@store/hooks';
import { loadScreenerSummaries } from '@store/thunks/screeners';
import { controlScreenerRuntime, type ScreenerRuntimeCommand } from '@services/screenersApi';
import { useScreenersFeed } from '../hooks/useScreenersFeed';
import ScreenerRow from './ScreenerRow';
import styles from './screeners.module.css';

const ScreenerDetailModal = lazy(() => import('./ScreenerDetailModal'));

export default function ScreenersPanel() {
  const dispatch = useAppDispatch();
  const state = useScreenersFeed();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controlRef = useRef<AbortController | null>(null);
  const selected = selectedId ? state.itemsById[selectedId] ?? null : null;

  useEffect(() => () => controlRef.current?.abort(), []);

  const control = async (id: string, command: ScreenerRuntimeCommand) => {
    setBusyId(id);
    setError(null);
    controlRef.current?.abort();
    const controller = new AbortController();
    controlRef.current = controller;
    try {
      await controlScreenerRuntime(id, command, controller.signal);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed');
    } finally {
      if (!controller.signal.aborted) setBusyId(null);
    }
  };

  const refreshOnce = () => void dispatch(loadScreenerSummaries());

  return (
    <PanelCard
      title="Screeners"
      subtitle="实时发现、筛选、事件检测与策略启动"
      headerMeta={<span className={state.realtime.connected ? styles.live : styles.offline}>{state.realtime.connected ? '● LIVE' : '○ CONNECTING'}</span>}
      actions={[{ label: '+ Screener', variant: 'primary', onClick: () => setCreateOpen(true) }]}
    >
      {error || state.error ? <div className={styles.error}>{error ?? state.error}</div> : null}
      {state.status === 'loading' && !state.order.length ? <div className={styles.empty}>正在加载 Screeners…</div> : null}
      {state.status !== 'loading' && !state.order.length ? <div className={styles.empty}>尚未创建 Screener。创建第一个 Small Cap HOD Momentum。</div> : null}
      <div className={styles.rows}>
        {state.order.map((id) => (
          <ScreenerRow key={id} item={state.itemsById[id]} busy={busyId === id} onOpen={() => setSelectedId(id)} onControl={(command) => void control(id, command)} />
        ))}
      </div>
      {selected || createOpen ? (
        <Suspense fallback={null}>
          <ScreenerDetailModal
            item={selected}
            createMode={createOpen}
            onClose={() => { setSelectedId(null); setCreateOpen(false); }}
            onChanged={refreshOnce}
          />
        </Suspense>
      ) : null}
    </PanelCard>
  );
}

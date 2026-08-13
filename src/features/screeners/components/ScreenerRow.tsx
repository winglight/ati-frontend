import type { ScreenerSummaryItem } from '../types';
import styles from './screeners.module.css';

const number = (value: unknown): string => typeof value === 'number' ? value.toLocaleString() : '0';

interface Props {
  item: ScreenerSummaryItem;
  onOpen: () => void;
  onControl: (command: 'start' | 'pause' | 'resume' | 'stop') => void;
  busy?: boolean;
}

export default function ScreenerRow({ item, onOpen, onControl, busy }: Props) {
  const state = String(item.runtime?.state ?? 'STOPPED').toUpperCase();
  const summary = item.runtime?.summary ?? {};
  const candidateCount = summary.candidateCount ?? summary.candidates ?? 0;
  const qualifiedCount = summary.qualifiedCount ?? summary.qualified ?? 0;
  const watchingCount = summary.watchingCount ?? summary.watching ?? 0;
  const eventCount = summary.eventCount ?? summary.eventsToday ?? 0;
  const active = ['RUNNING', 'PREPARING', 'DEGRADED', 'RECOVERING', 'ADAPTER_UNAVAILABLE'].includes(state);
  const pausable = ['RUNNING', 'DEGRADED', 'RECOVERING'].includes(state);
  const paused = state === 'PAUSED';
  const adapter = item.definition.adapterBinding;
  const adapterLabel = [adapter?.provider, adapter?.environment].filter(Boolean).join(' · ') || 'Adapter unavailable';
  return (
    <article className={styles.screenerRow}>
      <button type="button" className={styles.rowMain} onClick={onOpen}>
        <span className={styles.rowIdentity}>
          <strong>{item.definition.name}</strong>
          <small>{adapterLabel} · US Stocks</small>
        </span>
        <span className={`${styles.statePill} ${styles[`state${state}`] ?? ''}`}><i />{state}</span>
        <span className={styles.rowMetrics}>
          <span><b>{number(candidateCount)}</b><small>Candidates</small></span>
          <span><b>{number(qualifiedCount)}</b><small>Qualified</small></span>
          <span><b>{number(watchingCount)}</b><small>Watching</small></span>
          <span><b>{number(eventCount)}</b><small>Events</small></span>
        </span>
        <span className={styles.lastEvent}>
          <small>Last update</small>
          <b>{item.runtime?.heartbeat_at ?? item.runtime?.updated_at ?? item.definition.updated_at ?? '—'}</b>
        </span>
      </button>
      <div className={styles.rowActions}>
        {!active && !paused ? <button type="button" disabled={busy} onClick={() => onControl('start')}>启动</button> : null}
        {pausable ? <button type="button" disabled={busy} onClick={() => onControl('pause')}>暂停</button> : null}
        {paused ? <button type="button" disabled={busy} onClick={() => onControl('resume')}>继续</button> : null}
        {active || paused ? <button type="button" disabled={busy} onClick={() => onControl('stop')}>停止</button> : null}
        <button type="button" onClick={onOpen}>详情</button>
      </div>
    </article>
  );
}

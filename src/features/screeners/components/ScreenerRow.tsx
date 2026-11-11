import type { ScreenerSummaryItem } from '../types';
import styles from './screeners.module.css';
import { formatBrowserDateTime } from '../formatBrowserDateTime';
import { useTranslation } from '@i18n';
import { candidateColumns } from '../candidateFields';
import ScreenerResultsTable from './ScreenerResultsTable';

const number = (value: unknown): string => typeof value === 'number' ? value.toLocaleString() : '0';
const record = (value: unknown): Record<string, unknown> => (
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
);
const text = (value: unknown): string => value == null || value === '' ? '—' : String(value);

const errorParts = (value: unknown): { code: string; details: string } => {
  const error = record(value);
  const nested = record(error.details);
  const code = text(error.code ?? error.reasonCode ?? nested.code ?? nested.type ?? 'Screening failed');
  const details = [
    error.type,
    error.message,
    error.resource,
    error.path,
    nested.type,
    nested.message,
    nested.resource,
    nested.path
  ].filter((part) => part != null && part !== '').map(String);
  return { code, details: Array.from(new Set(details)).join(' · ') || '—' };
};

interface Props {
  item: ScreenerSummaryItem;
  onOpen: () => void;
  onOpenLogs: () => void;
  onControl: (command: 'start' | 'pause' | 'resume' | 'stop') => void;
  onWatch: (symbol: string) => void;
  onTrade: (symbol: string) => void;
  busy?: boolean;
}

export default function ScreenerRow({ item, onOpen, onOpenLogs, onControl, onWatch, onTrade, busy }: Props) {
  const { t } = useTranslation();
  const runtimeKnown = item.runtime !== null && item.runtime !== undefined;
  const state = String(item.runtime?.state ?? '—').toUpperCase();
  const summary = item.runtime?.summary ?? {};
  const lastCycle = record(summary.lastCycleResult);
  const recent = item.recentCandidates;
  const cycleItems: Record<string, unknown>[] = recent ? recent.items.map((value) => ({
    ...value, symbolKey: value.symbol_key, status: value.lifecycle,
    cycleAt: value.cycle_at
  })) : Array.isArray(lastCycle.symbols)
    ? lastCycle.symbols.map(record).filter((value) => text(value.symbol) !== '—')
    : [];
  const runtimeError = summary.error ?? summary.lastError ?? lastCycle.error;
  const error = runtimeError == null ? null : errorParts(runtimeError);
  const cycleAt = cycleItems[0]?.cycleAt ?? lastCycle.cycleAt
    ?? summary.updatedAt
    ?? item.runtime?.heartbeat_at
    ?? item.runtime?.updated_at
    ?? item.definition.updated_at;
  const candidateCount = recent?.candidateCount ?? summary.candidateCount ?? summary.candidates ?? 0;
  const qualifiedCount = summary.qualifiedCount ?? summary.qualified ?? 0;
  const watchingCount = summary.watchingCount ?? summary.watching ?? 0;
  const eventCount = summary.eventCount ?? summary.eventsToday ?? 0;
  const active = ['RUNNING', 'PREPARING', 'DEGRADED', 'RECOVERING', 'ADAPTER_UNAVAILABLE'].includes(state);
  const pausable = ['RUNNING', 'DEGRADED', 'RECOVERING'].includes(state);
  const paused = state === 'PAUSED';
  const adapter = item.definition.adapterBinding;
  const timezone = item.definition.timezone ?? 'America/New_York';
  const adapterLabel = [adapter?.provider, adapter?.environment].filter(Boolean).join(' · ') || 'Adapter unavailable';
  const errorState = Boolean(error) || ['ERROR', 'DEGRADED', 'ADAPTER_UNAVAILABLE'].includes(state);

  return (
    <article className={styles.screenerRow}>
      <div
        className={styles.rowMain}
        role="button"
        tabIndex={0}
        onClick={onOpen}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onOpen();
          }
        }}
      >
        <span className={styles.rowIdentity}>
          <strong>{item.definition.name}</strong>
          <small>{adapterLabel} · US Stocks</small>
        </span>
        {errorState ? (
          <button
            type="button"
            className={`${styles.statePill} ${styles.statePillButton} ${styles[`state${state}`] ?? ''}`}
            aria-haspopup="dialog"
            onClick={(event) => {
              event.stopPropagation();
              onOpenLogs();
            }}
          ><i />{state}</button>
        ) : <span className={`${styles.statePill} ${styles[`state${state}`] ?? ''}`}><i />{state}</span>}
        <span className={styles.rowMetrics}>
          <span><b>{runtimeKnown ? number(candidateCount) : '—'}</b><small title="Latest candidate batch">Candidates</small></span>
          <span><b>{runtimeKnown ? number(qualifiedCount) : '—'}</b><small>Qualified</small></span>
          <span><b>{runtimeKnown ? number(watchingCount) : '—'}</b><small>Watching</small></span>
          <span><b>{runtimeKnown ? number(eventCount) : '—'}</b><small>Events</small></span>
        </span>
      </div>
      <div className={styles.rowActions}>
        {runtimeKnown && !active && !paused ? <button type="button" disabled={busy} onClick={() => onControl('start')}>{t('screeners.detail.start')}</button> : null}
        {pausable ? <button type="button" disabled={busy} onClick={() => onControl('pause')}>{t('screeners.detail.pause')}</button> : null}
        {paused ? <button type="button" disabled={busy} onClick={() => onControl('resume')}>{t('screeners.detail.resume')}</button> : null}
        {active || paused ? <button type="button" disabled={busy} onClick={() => onControl('stop')}>{t('screeners.detail.stop')}</button> : null}
        <button type="button" onClick={onOpen}>{t('screeners.detail.details')}</button>
      </div>
      <section className={styles.rowRecent} aria-label={cycleItems.length ? 'Recent screening results' : 'Recent error log'}>
        <header>
          <strong>{cycleItems.length ? 'Recent screening results' : error ? 'Recent error log' : 'Recent screening results'}</strong>
          <small>{formatBrowserDateTime(cycleAt, timezone)} · {timezone}</small>
        </header>
        {recent && item.recentCandidatesError ? <small role="alert">Unable to refresh saved results: {item.recentCandidatesError}</small> : null}
        <div className={styles.rowRecentTableWrap}>
            {cycleItems.length ? (
              <ScreenerResultsTable
                items={cycleItems} empty="" showCycleHeader={false} showStatus={false}
                matchPreviewColumns columns={candidateColumns(item.candidateDefinition, t)}
                timezone={timezone} onWatch={onWatch} onTrade={onTrade}
              />
            ) : <table className={styles.rowRecentTable}>{error ? (
              <>
                <thead><tr><th>Time</th><th>Status</th><th>Error</th><th>Details</th></tr></thead>
                <tbody><tr><td>{formatBrowserDateTime(cycleAt, timezone)}</td><td>ERROR</td><td><code>{error.code}</code></td><td>{error.details}</td></tr></tbody>
              </>
            ) : (
              <tbody><tr><td className={styles.rowRecentEmpty}>{item.recentCandidatesError ? `Unable to load saved screening results: ${item.recentCandidatesError}` : lastCycle.status === 'SUCCESS' ? 'Latest screening cycle completed with no candidates.' : lastCycle.status === 'ENRICHING' ? 'Latest screening cycle is enriching candidates.' : 'No screening results or errors yet.'}</td></tr></tbody>
            )}</table>}
        </div>
      </section>
    </article>
  );
}

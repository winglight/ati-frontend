import type { ScreenerSummaryItem } from '../types';
import styles from './screeners.module.css';
import { formatBrowserDateTime } from '../formatBrowserDateTime';
import { useTranslation } from '@i18n';
import { BASE_CANDIDATE_FIELD_KEYS } from '../candidateFields';

const number = (value: unknown): string => typeof value === 'number' ? value.toLocaleString() : '0';
const record = (value: unknown): Record<string, unknown> => (
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
);
const text = (value: unknown): string => value == null || value === '' ? '—' : String(value);
const fieldLabel = (key: string): string => key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
const chartHref = (symbol: string) => `/?symbol=${encodeURIComponent(symbol)}#market-monitor`;
const fieldValue = (value: unknown, key: string): string => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return text(value);
  if (['volume', 'float_shares', 'floatShares'].includes(key)) return Math.round(value).toLocaleString();
  return value.toFixed(2);
};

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
  const state = String(item.runtime?.state ?? 'STOPPED').toUpperCase();
  const summary = item.runtime?.summary ?? {};
  const lastCycle = record(summary.lastCycleResult);
  const cycleItems = Array.isArray(lastCycle.symbols)
    ? lastCycle.symbols.map(record).filter((value) => text(value.symbol) !== '—')
    : [];
  const runtimeError = summary.error ?? summary.lastError ?? lastCycle.error;
  const error = runtimeError == null ? null : errorParts(runtimeError);
  const cycleAt = lastCycle.cycleAt
    ?? summary.updatedAt
    ?? item.runtime?.heartbeat_at
    ?? item.runtime?.updated_at
    ?? item.definition.updated_at;
  const fieldKeys = Array.from(new Set([
    ...BASE_CANDIDATE_FIELD_KEYS,
    ...cycleItems.flatMap((value) => Object.keys(record(value.fields)))
  ]));
  const candidateCount = summary.candidateCount ?? summary.candidates ?? 0;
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
          <span><b>{number(candidateCount)}</b><small>Candidates</small></span>
          <span><b>{number(qualifiedCount)}</b><small>Qualified</small></span>
          <span><b>{number(watchingCount)}</b><small>Watching</small></span>
          <span><b>{number(eventCount)}</b><small>Events</small></span>
        </span>
      </div>
      <div className={styles.rowActions}>
        {!active && !paused ? <button type="button" disabled={busy} onClick={() => onControl('start')}>启动</button> : null}
        {pausable ? <button type="button" disabled={busy} onClick={() => onControl('pause')}>暂停</button> : null}
        {paused ? <button type="button" disabled={busy} onClick={() => onControl('resume')}>继续</button> : null}
        {active || paused ? <button type="button" disabled={busy} onClick={() => onControl('stop')}>停止</button> : null}
        <button type="button" onClick={onOpen}>详情</button>
      </div>
      <section className={styles.rowRecent} aria-label={cycleItems.length ? 'Recent screening results' : 'Recent error log'}>
        <header>
          <strong>{cycleItems.length ? 'Recent screening results' : error ? 'Recent error log' : 'Recent screening results'}</strong>
          <small>{formatBrowserDateTime(cycleAt, timezone)} · {timezone}</small>
        </header>
        <div className={styles.rowRecentTableWrap}>
          <table className={styles.rowRecentTable}>
            {cycleItems.length ? (
              <>
                <thead><tr><th>{t('screeners.table.rank')}</th><th>{t('screeners.table.symbol')}</th><th>{t('screeners.table.status')}</th>{fieldKeys.map((key) => <th key={key}>{key === 'price' ? t('screeners.preview.columns.price') : key === 'bid' ? t('screeners.preview.columns.bid') : key === 'ask' ? t('screeners.preview.columns.ask') : key === 'volume' ? t('screeners.preview.columns.volume') : key === 'change_pct' ? t('screeners.preview.columns.change') : key === 'high_of_day' ? t('screeners.preview.columns.highOfDay') : key === 'sector' ? t('screeners.table.sector') : key === 'industry' ? t('screeners.table.industry') : fieldLabel(key)}</th>)}<th>{t('screeners.table.actions')}</th></tr></thead>
                <tbody>{cycleItems.map((value, index) => {
                  const fields = record(value.fields);
                  const symbol = text(value.symbol);
                  return <tr key={text(value.symbolKey ?? value.symbol ?? index)}><td>{text(value.rank ?? index + 1)}</td><td><a className={styles.symbolLink} href={chartHref(symbol)} target="_blank" rel="noreferrer"><code>{symbol}</code></a></td><td>{text(value.status ?? (Object.keys(fields).length ? 'AVAILABLE' : 'PENDING_FIELDS'))}</td>{fieldKeys.map((key) => <td key={key}>{fieldValue(fields[key] ?? value[key], key)}</td>)}<td className={styles.candidateActions}><button type="button" className={styles.secondaryButton} onClick={(event) => { event.stopPropagation(); onWatch(symbol); }}>{t('screeners.detail.watch')}</button><button type="button" className={styles.primaryButton} onClick={(event) => { event.stopPropagation(); onTrade(symbol); }}>{t('screeners.detail.trade')}</button></td></tr>;
                })}</tbody>
              </>
            ) : error ? (
              <>
                <thead><tr><th>Time</th><th>Status</th><th>Error</th><th>Details</th></tr></thead>
                <tbody><tr><td>{formatBrowserDateTime(cycleAt, timezone)}</td><td>ERROR</td><td><code>{error.code}</code></td><td>{error.details}</td></tr></tbody>
              </>
            ) : (
              <tbody><tr><td className={styles.rowRecentEmpty}>No screening results or errors yet.</td></tr></tbody>
            )}
          </table>
        </div>
      </section>
    </article>
  );
}

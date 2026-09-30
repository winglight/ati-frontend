import styles from './screeners.module.css';
import { useTranslation } from '@i18n';
import { formatBrowserDateTime, formatBrowserTime } from '../formatBrowserDateTime';
import { useState } from 'react';
import AddToWatchlistButton from '@components/AddToWatchlistButton';

interface Props {
  items: Array<Record<string, unknown>>;
  empty: string;
  selectedSymbol?: string;
  onSelect?: (symbol: string) => void;
  onWatch?: (symbol: string) => void;
  onTrade?: (symbol: string) => void;
  expandable?: boolean;
  timezone?: string;
  showCycleHeader?: boolean;
  showCycleColumn?: boolean;
  columns?: Array<{ key: string; label: string }>;
  matchPreviewColumns?: boolean;
  showStatus?: boolean;
}

const text = (value: unknown) => value == null || value === '' ? '—' : String(value);
const fieldLabel = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
const chartHref = (symbol: string) => `/?symbol=${encodeURIComponent(symbol)}#market-monitor`;
const fieldValue = (value: unknown, key: string) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return text(value);
  if (['volume', 'sessionCumVolume', 'float_shares', 'floatShares'].includes(key)) {
    return Math.round(value).toLocaleString();
  }
  return value.toFixed(2);
};

const errorText = (value: unknown): string => {
  if (!value || typeof value !== 'object') return '—';
  const error = value as Record<string, unknown>;
  const details = error.details && typeof error.details === 'object'
    ? error.details as Record<string, unknown>
    : {};
  return text(error.reasonCode ?? details.message ?? details.code ?? details.type ?? error.stage);
};

export default function ScreenerResultsTable({ items, empty, selectedSymbol, onSelect, onWatch, onTrade, expandable = false, timezone, showCycleHeader = true, showCycleColumn = false, columns, matchPreviewColumns = false, showStatus = true }: Props) {
  const { t } = useTranslation();
  const [expandedCycles, setExpandedCycles] = useState<Set<string>>(() => new Set());
  const [expandedLogs, setExpandedLogs] = useState<Set<string>>(() => new Set());
  if (!items.length) return <div className={styles.empty}>{empty}</div>;
  const fieldKeys = columns?.map((column) => column.key) ?? Array.from(new Set([
    'sector',
    'industry',
    'subIndustry',
    ...items.flatMap((item) => (
      item.fields && typeof item.fields === 'object' ? Object.keys(item.fields) : []
    ))
  ])).sort((left, right) => left.localeCompare(right));
  const groupedCycles = Array.from(items.reduce((groups, item) => {
    const cycleId = String(item.cycle_id ?? item.updated_at ?? 'latest');
    const group = groups.get(cycleId) ?? [];
    group.push(item);
    groups.set(cycleId, group);
    return groups;
  }, new Map<string, Array<Record<string, unknown>>>()));
  const cycles: Array<[string, Array<Record<string, unknown>>]> = showCycleColumn
    ? [['all', items]]
    : groupedCycles;
  const cycleTone = new Map(groupedCycles.map(([cycleId], index) => [cycleId, index % 2]));
  const visibleDuplicateCounts = items.reduce((counts, item) => {
    const symbolKey = String(item.symbol_key ?? item.symbol ?? '');
    if (symbolKey) counts.set(symbolKey, (counts.get(symbolKey) ?? 0) + 1);
    return counts;
  }, new Map<string, number>());

  return (
    <div className={styles.resultCycles}>{cycles.map(([cycleId, cycleItems], cycleIndex) => {
      const summaryItems = cycleItems.filter((item) => item.summary_visible !== false);
      const expanded = expandedCycles.has(cycleId);
      const visibleItems = expandable && !expanded ? summaryItems : cycleItems;
      return <section className={`${styles.resultCycle} ${cycleIndex % 2 ? styles.resultCycleAlt : styles.resultCyclePrimary}`} key={cycleId}>
        {showCycleHeader ? <header><strong>{formatBrowserDateTime(cycleItems[0]?.cycle_at ?? cycleItems[0]?.updated_at, timezone)}</strong><span>{t('screeners.detail.cycleCandidates', { count: cycleItems.length })}</span>{expandable && cycleItems.length > summaryItems.length ? <button type="button" className={styles.secondaryButton} onClick={() => setExpandedCycles((current) => { const next = new Set(current); if (expanded) next.delete(cycleId); else next.add(cycleId); return next; })}>{t(expanded ? 'screeners.detail.hideDetails' : 'screeners.detail.details')}</button> : null}</header> : null}
        <div className={styles.tableWrap}><table className={styles.traceTable}>
        <thead>
          <tr>{showCycleColumn ? <th>{t('screeners.table.time')}</th> : null}{matchPreviewColumns ? null : <th>{t('screeners.table.rank')}</th>}<th>{t('screeners.table.symbol')}</th>{showStatus ? <th>{t('screeners.table.status')}</th> : null}{fieldKeys.map((key) => <th key={key}>{columns?.find((column) => column.key === key)?.label ?? (key === 'float_shares' || key === 'floatShares' ? t('screeners.table.floatShares') : fieldLabel(key))}</th>)}{matchPreviewColumns ? null : <th>{t('screeners.table.supplemental')}</th>}<th>{t('screeners.table.actions')}</th></tr>
        </thead>
        <tbody>{visibleItems.map((item, index) => {
          const fields = item.fields && typeof item.fields === 'object'
            ? item.fields as Record<string, unknown>
            : {};
          const itemCycleId = String(item.cycle_id ?? cycleId);
          const symbolKey = String(item.symbol_key ?? item.symbol ?? '');
          const duplicateCount = Math.max(
            1,
            Number(item.duplicate_count ?? 1),
            visibleDuplicateCounts.get(symbolKey) ?? 1
          );
          const rowClasses = [
            showCycleColumn ? (cycleTone.get(itemCycleId) ? styles.candidateGroupAlt : styles.candidateGroupPrimary) : '',
            selectedSymbol === String(item.symbol ?? '') ? styles.selectedResultRow : ''
          ].filter(Boolean).join(' ');
          return (
            <tr
              key={`${itemCycleId}:${String(item.symbol_key ?? item.symbol ?? index)}`}
              className={rowClasses || undefined}
              onClick={() => onSelect?.(String(item.symbol ?? ''))}
            >
              {showCycleColumn ? <td>{formatBrowserTime(item.cycle_at ?? item.updated_at, timezone)}</td> : null}
              {matchPreviewColumns ? null : <td>{text(item.rank ?? index + 1)}</td>}
              <td onClick={(event) => event.stopPropagation()}><a className={styles.symbolLink} href={chartHref(String(item.symbol ?? ''))} target="_blank" rel="noreferrer"><code>{text(item.symbol)}{duplicateCount > 1 ? ` * ${duplicateCount}` : ''}</code></a></td>
              {showStatus ? <td>{text(item.lifecycle ?? fields.classificationStatus)}</td> : null}
              {fieldKeys.map((key) => <td key={key}>{fieldValue(fields[key] ?? item[key], key)}</td>)}
              {matchPreviewColumns ? null : <td>{item.error ? <details className={styles.candidateWarning}><summary>{errorText(item.error)}</summary><pre>{JSON.stringify(item.error, null, 2)}</pre></details> : text(item.supplemental_fields_ready === false ? t('screeners.detail.fieldsPending') : t('screeners.detail.fieldsReady'))}</td>}
              <td className={styles.candidateActions} onClick={(event) => event.stopPropagation()}>
                {onWatch ? <button type="button" className={styles.secondaryButton} onClick={() => onWatch(String(item.symbol ?? ''))}>{t('screeners.detail.watch')}</button> : <AddToWatchlistButton symbol={String(item.symbol ?? '')} className={styles.secondaryButton} />}
                {onTrade ? <button type="button" className={styles.primaryButton} onClick={() => onTrade(String(item.symbol ?? ''))}>{t('screeners.detail.trade')}</button> : null}
                {item.error ? (() => {
                  const logKey = `${String(item.cycle_id ?? cycleId)}:${String(item.symbol_key ?? item.symbol ?? index)}`;
                  const expandedLog = expandedLogs.has(logKey);
                  return <>
                    <button type="button" className={styles.secondaryButton} onClick={() => setExpandedLogs((current) => {
                      const next = new Set(current);
                      if (expandedLog) next.delete(logKey); else next.add(logKey);
                      return next;
                    })}>{t('screeners.detail.log')}</button>
                    {expandedLog ? <pre className={styles.candidateWarning}>{JSON.stringify(item.error, null, 2)}</pre> : null}
                  </>;
                })() : null}
              </td>
            </tr>
          );
        })}</tbody>
        </table></div>
      </section>;
    })}</div>
  );
}

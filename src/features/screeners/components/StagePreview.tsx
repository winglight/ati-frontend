import styles from './screeners.module.css';
import { useTranslation } from '@i18n';
import AddToWatchlistButton from '@components/AddToWatchlistButton';

interface Props {
  status?: 'RUNNING' | 'COMPLETED' | 'FAILED';
  error?: string | null;
  count?: number | null;
  items?: Array<Record<string, unknown>>;
  columns?: Array<{ key: string; label: string }>;
  evaluatedCount?: number | null;
}

const INTEGER_FIELDS = new Set(['volume', 'float_shares', 'floatShares']);

const formatFieldValue = (field: unknown, key: string) => {
  if (typeof field === 'number' && Number.isFinite(field)) {
    return INTEGER_FIELDS.has(key) ? String(Math.round(field)) : field.toFixed(2);
  }
  return String(field);
};

const value = (item: Record<string, unknown>, key: string) => {
  const field = item[key];
  if (field != null && field !== '') return formatFieldValue(field, key);
  return '—';
};

const chartHref = (symbol: string) => `/?symbol=${encodeURIComponent(symbol)}#market-monitor`;

export default function StagePreview({ status = 'RUNNING', error, count, items = [], columns = [], evaluatedCount }: Props) {
  const { t } = useTranslation();
  const displayValue = (item: Record<string, unknown>, key: string) => value(item, key);
  const visibleColumns = columns.length ? columns : [
    { key: 'sector', label: t('screeners.table.sector') },
    { key: 'industry', label: t('screeners.table.industry') },
    { key: 'subIndustry', label: t('screeners.table.subIndustry') }
  ];
  return (
    <aside className={styles.previewBox}>
      <div>
        <strong>{t('screeners.preview.title')}</strong>
        <span>{status === 'RUNNING' ? t('screeners.preview.running') : status === 'FAILED' ? t('screeners.preview.failed') : t('screeners.preview.summary', { count: count ?? 0, evaluated: evaluatedCount ?? items.length })}</span>
      </div>
      {error ? <p className={styles.previewError} role="alert">{error}</p> : null}
      {items.length ? (
        <div className={styles.previewTableWrap}>
          <table className={styles.previewTable}>
            <thead><tr><th>{t('screeners.table.symbol')}</th><th>{t('screeners.table.status')}</th>{visibleColumns.map((column) => <th key={column.key}>{column.label}</th>)}<th>{t('screeners.table.actions')}</th></tr></thead>
            <tbody>{items.slice(0, 10).map((item, index) => (
              <tr key={`${displayValue(item, 'symbolKey')}-${index}`}>
                <td><a className={styles.symbolLink} href={chartHref(displayValue(item, 'symbol'))} target="_blank" rel="noreferrer"><code>{displayValue(item, 'symbol')}</code></a></td>
                <td>{displayValue(item, item.enrichmentStatus ? 'enrichmentStatus' : 'status')}</td>
                {visibleColumns.map((column) => <td key={column.key}>{displayValue(item, column.key)}</td>)}
                <td><AddToWatchlistButton symbol={displayValue(item, 'symbol')} className={styles.secondaryButton} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : null}
    </aside>
  );
}

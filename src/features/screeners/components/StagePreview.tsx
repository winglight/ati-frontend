import styles from './screeners.module.css';
import { useTranslation } from '@i18n';

interface Props {
  status?: 'RUNNING' | 'COMPLETED' | 'FAILED';
  error?: string | null;
  count?: number | null;
  items?: Array<Record<string, unknown>>;
  columns?: Array<{ key: string; label: string }>;
  evaluatedCount?: number | null;
}

const value = (item: Record<string, unknown>, key: string) => {
  const field = item[key];
  return field == null || field === '' ? '—' : String(field);
};

export default function StagePreview({ status = 'RUNNING', error, count, items = [], columns = [], evaluatedCount }: Props) {
  const { t } = useTranslation();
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
            <thead><tr><th>{t('screeners.table.symbol')}</th><th>{t('screeners.table.status')}</th>{visibleColumns.map((column) => <th key={column.key}>{column.label}</th>)}</tr></thead>
            <tbody>{items.slice(0, 10).map((item, index) => (
              <tr key={`${value(item, 'symbolKey')}-${index}`}>
                <td><code>{value(item, 'symbol')}</code></td>
                <td>{value(item, 'status')}</td>
                {visibleColumns.map((column) => <td key={column.key}>{value(item, column.key)}</td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : null}
    </aside>
  );
}

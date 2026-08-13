import styles from './screeners.module.css';
import { useTranslation } from '@i18n';

interface Props {
  items: Array<Record<string, unknown>>;
  empty: string;
  selectedSymbol?: string;
  onSelect?: (symbol: string) => void;
  onWatch?: (symbol: string) => void;
  onTrade?: (symbol: string) => void;
}

const text = (value: unknown) => value == null || value === '' ? '—' : String(value);
const fieldLabel = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ');

const errorText = (value: unknown): string => {
  if (!value || typeof value !== 'object') return '—';
  const error = value as Record<string, unknown>;
  const details = error.details && typeof error.details === 'object'
    ? error.details as Record<string, unknown>
    : {};
  return text(error.reasonCode ?? details.message ?? details.code ?? details.type ?? error.stage);
};

export default function ScreenerResultsTable({ items, empty, selectedSymbol, onSelect, onWatch, onTrade }: Props) {
  const { t } = useTranslation();
  if (!items.length) return <div className={styles.empty}>{empty}</div>;
  const fieldKeys = Array.from(new Set(items.flatMap((item) => (
    item.fields && typeof item.fields === 'object' ? Object.keys(item.fields) : []
  )))).sort((left, right) => left.localeCompare(right));

  return (
    <div className={styles.tableWrap}>
      <table className={styles.traceTable}>
        <thead>
          <tr><th>{t('screeners.table.updated')}</th><th>{t('screeners.table.symbol')}</th><th>{t('screeners.table.status')}</th>{fieldKeys.map((key) => <th key={key}>{fieldLabel(key)}</th>)}<th>{t('screeners.table.error')}</th><th>{t('screeners.table.actions')}</th></tr>
        </thead>
        <tbody>{items.map((item, index) => {
          const fields = item.fields && typeof item.fields === 'object'
            ? item.fields as Record<string, unknown>
            : {};
          return (
            <tr
              key={String(item.symbol_key ?? item.id ?? index)}
              className={selectedSymbol === String(item.symbol ?? '') ? styles.selectedResultRow : undefined}
              onClick={() => onSelect?.(String(item.symbol ?? ''))}
            >
              <td>{text(item.updated_at ?? item.last_seen_at)}</td>
              <td><code>{text(item.symbol)}</code></td>
              <td>{text(item.lifecycle ?? fields.classificationStatus)}</td>
              {fieldKeys.map((key) => <td key={key}>{text(fields[key])}</td>)}
              <td>{item.error ? <details className={styles.candidateError}><summary>{errorText(item.error)}</summary><pre>{JSON.stringify(item.error, null, 2)}</pre></details> : '—'}</td>
              <td className={styles.candidateActions} onClick={(event) => event.stopPropagation()}>
                <button type="button" className={styles.secondaryButton} onClick={() => onWatch?.(String(item.symbol ?? ''))}>{t('screeners.detail.watch')}</button>
                <button type="button" className={styles.primaryButton} onClick={() => onTrade?.(String(item.symbol ?? ''))}>{t('screeners.detail.trade')}</button>
              </td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

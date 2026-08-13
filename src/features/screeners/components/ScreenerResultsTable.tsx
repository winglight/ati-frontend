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

export default function ScreenerResultsTable({ items, empty, selectedSymbol, onSelect, onWatch, onTrade }: Props) {
  const { t } = useTranslation();
  if (!items.length) return <div className={styles.empty}>{empty}</div>;

  return (
    <div className={styles.tableWrap}>
      <table className={styles.traceTable}>
        <thead>
          <tr><th>{t('screeners.table.updated')}</th><th>{t('screeners.table.symbol')}</th><th>{t('screeners.table.sector')}</th><th>{t('screeners.table.industry')}</th><th>{t('screeners.table.subIndustry')}</th><th>{t('screeners.table.status')}</th><th>{t('screeners.table.fields')}</th><th>{t('screeners.table.actions')}</th></tr>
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
              <td>{text(fields.sector)}</td>
              <td>{text(fields.industry)}</td>
              <td>{text(fields.subIndustry)}</td>
              <td>{text(item.lifecycle ?? fields.classificationStatus)}</td>
              <td><pre>{JSON.stringify(fields, null, 2)}</pre></td>
              <td className={styles.candidateActions} onClick={(event) => event.stopPropagation()}>
                <button type="button" onClick={() => onWatch?.(String(item.symbol ?? ''))}>{t('screeners.detail.watch')}</button>
                <button type="button" onClick={() => onTrade?.(String(item.symbol ?? ''))}>{t('screeners.detail.trade')}</button>
              </td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

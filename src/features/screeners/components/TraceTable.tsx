import styles from './screeners.module.css';
import { useTranslation } from '@i18n';

interface Props {
  items: Array<Record<string, unknown>>;
  empty: string;
}

export default function TraceTable({ items, empty }: Props) {
  const { t } = useTranslation();
  if (!items.length) {
    return <div className={styles.empty}>{empty}</div>;
  }
  return (
    <div className={styles.tableWrap}>
      <table className={styles.traceTable}>
        <thead><tr><th>{t('screeners.table.time')}</th><th>{t('screeners.table.stageSymbol')}</th><th>{t('screeners.table.status')}</th><th>{t('screeners.table.trace')}</th></tr></thead>
        <tbody>
          {items.map((item, index) => (
            <tr key={String(item.id ?? item.event_id ?? index)}>
              <td>{String(item.occurred_at ?? item.updated_at ?? item.created_at ?? '—')}</td>
              <td>{String(item.stage_key ?? item.symbol ?? item.event_type ?? '—')}</td>
              <td>{String(item.status ?? item.lifecycle ?? item.state ?? '—')}</td>
              <td><pre>{JSON.stringify(item.error ?? item.output ?? item.payload ?? item.fields ?? {}, null, 2)}</pre></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

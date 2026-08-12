import styles from './screeners.module.css';
import { useTranslation } from '@i18n';

interface Props {
  count?: number | null;
  items?: Array<Record<string, unknown>>;
}

const value = (item: Record<string, unknown>, key: string) => {
  const field = item[key];
  return field == null || field === '' ? '—' : String(field);
};

export default function StagePreview({ count, items = [] }: Props) {
  const { t } = useTranslation();
  return (
    <aside className={styles.previewBox}>
      <div>
        <strong>{t('screeners.preview.title')}</strong>
        <span>{count == null ? t('screeners.preview.running') : t('screeners.preview.symbols', { count })}</span>
      </div>
      {items.length ? (
        <div className={styles.previewTableWrap}>
          <table className={styles.previewTable}>
            <thead><tr><th>{t('screeners.table.symbol')}</th><th>{t('screeners.table.sector')}</th><th>{t('screeners.table.industry')}</th><th>{t('screeners.table.subIndustry')}</th></tr></thead>
            <tbody>{items.slice(0, 10).map((item, index) => (
              <tr key={`${value(item, 'symbolKey')}-${index}`}>
                <td><code>{value(item, 'symbol')}</code></td>
                <td>{value(item, 'sector')}</td>
                <td>{value(item, 'industry')}</td>
                <td>{value(item, 'subIndustry')}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : null}
    </aside>
  );
}

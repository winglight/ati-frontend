import styles from './screeners.module.css';

interface Props {
  count?: number | null;
  items?: Array<Record<string, unknown>>;
}

const value = (item: Record<string, unknown>, key: string) => {
  const field = item[key];
  return field == null || field === '' ? '—' : String(field);
};

export default function StagePreview({ count, items = [] }: Props) {
  return (
    <aside className={styles.previewBox}>
      <div>
        <strong>预览结果</strong>
        <span>{count == null ? '正在运行…' : `${count} 个 Symbols`}</span>
      </div>
      {items.length ? (
        <div className={styles.previewTableWrap}>
          <table className={styles.previewTable}>
            <thead><tr><th>Symbol</th><th>Sector</th><th>Industry</th><th>Sub-industry</th></tr></thead>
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

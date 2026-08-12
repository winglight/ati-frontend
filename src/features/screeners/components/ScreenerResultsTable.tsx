import styles from './screeners.module.css';

interface Props {
  items: Array<Record<string, unknown>>;
  empty: string;
  selectedSymbol?: string;
  onSelect?: (symbol: string) => void;
}

const text = (value: unknown) => value == null || value === '' ? '—' : String(value);

export default function ScreenerResultsTable({ items, empty, selectedSymbol, onSelect }: Props) {
  if (!items.length) return <div className={styles.empty}>{empty}</div>;

  return (
    <div className={styles.tableWrap}>
      <table className={styles.traceTable}>
        <thead>
          <tr><th>更新时间</th><th>Symbol</th><th>Sector</th><th>Industry</th><th>Sub-industry</th><th>状态</th><th>字段</th></tr>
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
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

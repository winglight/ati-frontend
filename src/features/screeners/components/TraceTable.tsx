import styles from './screeners.module.css';

interface Props {
  items: Array<Record<string, unknown>>;
  empty: string;
}

export default function TraceTable({ items, empty }: Props) {
  if (!items.length) {
    return <div className={styles.empty}>{empty}</div>;
  }
  return (
    <div className={styles.tableWrap}>
      <table className={styles.traceTable}>
        <thead><tr><th>时间</th><th>阶段 / Symbol</th><th>状态</th><th>输入 / 输出 / 错误</th></tr></thead>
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

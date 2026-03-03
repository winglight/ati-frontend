import { useEffect, useState } from 'react';
import Modal from './Modal';
import styles from './LlmLogViewerModal.module.css';
import { fetchLlmLogs, type LlmLogEntry } from '@services/llmApi';
import { useAppSelector } from '@store/hooks';

interface LlmLogViewerModalProps {
  open: boolean;
  module: string;
  title?: string;
  onClose: () => void;
  fetchLogs?: (params: { module: string; limit?: number }) => Promise<{ items: LlmLogEntry[] }>;
}

const formatTimestamp = (value: string | null | undefined): string => {
  if (!value) {
    return '—';
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return `${parsed.toLocaleDateString()} ${parsed.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })}`;
};

function LlmLogViewerModal({ open, module, title, onClose, fetchLogs }: LlmLogViewerModalProps) {
  const token = useAppSelector((state) => state.auth.token);
  const [items, setItems] = useState<LlmLogEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    if (!fetchLogs && !token) {
      return;
    }
    setLoading(true);
    setError(null);
    const runner = (fetchLogs
      ? fetchLogs({ module, limit: 30 })
      : fetchLlmLogs(token ?? '', { module, limit: 30 })) as Promise<{ items?: LlmLogEntry[] }>;
    runner
      .then((response: { items?: LlmLogEntry[] }) => {
        const rows = response.items ?? [];
        setItems(rows);
        setSelectedId(rows[0]?.id ?? null);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : '加载 AI 日志失败');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [fetchLogs, module, open, token]);

  const selected = items.find((entry) => entry.id === selectedId) ?? null;

  return (
    <Modal open={open} onClose={onClose} title={title ?? 'AI 调用日志'} size="lg">
      <div className={styles.container}>
        {loading ? <div className={styles.empty}>加载中…</div> : null}
        {error ? <div className={styles.error}>{error}</div> : null}
        {!loading && !error && items.length === 0 ? <div className={styles.empty}>暂无日志</div> : null}
        {!loading && !error && items.length > 0 ? (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>时间</th>
                  <th>状态</th>
                  <th>模型</th>
                  <th>耗时(ms)</th>
                  <th>日志ID</th>
                </tr>
              </thead>
              <tbody>
                {items.map((entry) => (
                  <tr
                    key={entry.id}
                    className={entry.id === selectedId ? styles.rowActive : undefined}
                    onClick={() => setSelectedId(entry.id)}
                  >
                    <td>{formatTimestamp(entry.timestamp)}</td>
                    <td className={styles.badge}>{entry.status}</td>
                    <td>{entry.model ?? '—'}</td>
                    <td>{entry.duration_ms ? `${entry.duration_ms}` : '—'}</td>
                    <td className={styles.idCell}>{entry.id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {!loading && !error && selected ? (
          <div className={styles.detailPanel}>
            <div className={styles.sectionTitle}>请求</div>
            <pre className={styles.codeBlock}>
              {JSON.stringify(selected.request_payload ?? {}, null, 2)}
            </pre>
            <div className={styles.sectionTitle}>响应</div>
            <pre className={styles.codeBlock}>
              {JSON.stringify(selected.response_payload ?? {}, null, 2)}
            </pre>
            {selected.error ? (
              <>
                <div className={styles.sectionTitle}>错误</div>
                <pre className={styles.codeBlock}>{selected.error}</pre>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

export default LlmLogViewerModal;

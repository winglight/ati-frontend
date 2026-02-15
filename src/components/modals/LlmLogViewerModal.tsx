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

function LlmLogViewerModal({ open, module, title, onClose }: LlmLogViewerModalProps) {
  const token = useAppSelector((state) => state.auth.token);
  const [items, setItems] = useState<LlmLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !token) {
      return;
    }
    setLoading(true);
    setError(null);
    fetchLlmLogs(token, { module, limit: 30 })
      .then((response) => {
        setItems(response.items ?? []);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : '加载 AI 日志失败');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [module, open, token]);

  return (
    <Modal open={open} onClose={onClose} title={title ?? 'AI 调用日志'} size="lg">
      <div className={styles.container}>
        {loading ? <div className={styles.empty}>加载中…</div> : null}
        {error ? <div className={styles.error}>{error}</div> : null}
        {!loading && !error && items.length === 0 ? <div className={styles.empty}>暂无日志</div> : null}
        {!loading && !error && items.length > 0 ? (
          <div className={styles.list}>
            {items.map((entry) => (
              <article key={entry.id} className={styles.item}>
                <div className={styles.metaRow}>
                  <span>{formatTimestamp(entry.timestamp)}</span>
                  <span className={styles.badge}>{entry.status}</span>
                  <span>{entry.model ?? '—'}</span>
                  <span>{entry.duration_ms ? `${entry.duration_ms} ms` : '—'}</span>
                </div>
                <div className={styles.sectionTitle}>请求</div>
                <pre className={styles.codeBlock}>
                  {JSON.stringify(entry.request_payload ?? {}, null, 2)}
                </pre>
                <div className={styles.sectionTitle}>响应</div>
                <pre className={styles.codeBlock}>
                  {JSON.stringify(entry.response_payload ?? {}, null, 2)}
                </pre>
                {entry.error ? (
                  <>
                    <div className={styles.sectionTitle}>错误</div>
                    <pre className={styles.codeBlock}>{entry.error}</pre>
                  </>
                ) : null}
              </article>
            ))}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

export default LlmLogViewerModal;

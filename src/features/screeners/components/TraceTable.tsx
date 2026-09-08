import styles from './screeners.module.css';
import { useTranslation } from '@i18n';
import { formatBrowserDateTime } from '../formatBrowserDateTime';

interface Props {
  items: Array<Record<string, unknown>>;
  empty: string;
  timezone?: string;
}

export default function TraceTable({ items, empty, timezone }: Props) {
  const { t } = useTranslation();
  if (!items.length) {
    return <div className={styles.empty}>{empty}</div>;
  }
  return (
    <div className={styles.tableWrap}>
      <table className={styles.traceTable}>
        <thead><tr><th>{t('screeners.table.time')}</th><th>{t('screeners.table.stage')}</th><th>{t('screeners.table.status')}</th><th>{t('screeners.table.symbol')}</th><th>{t('screeners.table.reason')}</th><th>{t('screeners.table.resource')}</th><th>{t('screeners.table.request')}</th><th>{t('screeners.table.message')}</th></tr></thead>
        <tbody>
          {items.map((item, index) => {
            const error = item.error && typeof item.error === 'object' ? item.error as Record<string, unknown> : {};
            const details = error.details && typeof error.details === 'object' ? error.details as Record<string, unknown> : {};
            const cause = error.cause && typeof error.cause === 'object' ? error.cause as Record<string, unknown> : {};
            const request = error.request && typeof error.request === 'object' ? error.request as Record<string, unknown> : cause.request && typeof cause.request === 'object' ? cause.request as Record<string, unknown> : {};
            const requestText = [request.method, request.url ?? details.path].filter(Boolean).join(' ') || '—';
            const message = cause.message ?? error.message ?? details.causeType ?? details.type ?? error.code ?? item.reason_code ?? item.status ?? '—';
            const trace = { input: item.input ?? {}, output: item.output ?? {}, error: item.error ?? null };
            return (
              <tr key={String(item.id ?? item.event_id ?? index)}>
                <td>{formatBrowserDateTime(item.occurred_at ?? item.updated_at ?? item.created_at, timezone)}</td>
                <td>{String(item.stage_key ?? item.event_type ?? '—')}</td>
                <td>{String(item.status ?? '—')}</td>
                <td>{String(item.symbol_key ?? item.symbol ?? '—')}</td>
                <td>{String(item.reason_code ?? error.reasonCode ?? error.code ?? '—')}</td>
                <td>{String(details.resource ?? '—')}</td>
                <td><code>{requestText}</code></td>
                <td><details className={styles.logDetails}><summary>{String(message)}</summary><pre>{JSON.stringify(trace, null, 2)}</pre></details></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

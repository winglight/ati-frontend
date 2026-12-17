import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@i18n';
import { money, tone } from './AccountReport';
import { combinationDaysRequest, COMBINATION_DAYS_PAGE_SIZE, type Combination, type CombinationDaysPage } from './reportsApi';
import styles from './Reports.module.css';

const statusHintReasons = new Set([
  'HISTORICAL_ARCHIVE_PENDING',
  'REPORT_BEFORE_FROZEN_ORIGIN',
  'REPORT_NEW_INPUT',
  'REPORT_PORTFOLIO_CAPITAL_CHANGED',
  'REPORT_PORTFOLIO_PREVIOUS_DAY_PENDING',
  'REPORT_SCREENER_REVISION_CHANGED',
  'REPORT_SESSION_NOT_FINAL',
]);

/** Mounted per report, so closing or switching combinations always starts at page 1. */
export default function CombinationDaysTable({ combination, token, refreshVersion, calculationVersion }: {
  combination: Combination; token: string; refreshVersion: number; calculationVersion: number;
}) {
  const { t } = useTranslation();
  const label = (key: string, values?: Record<string, unknown>) => t(`reports.combinations.${key}`, values);
  const { comboId, revision, currency } = combination;
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<(CombinationDaysPage & { token: string }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);
  const previousScope = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const requestSequence = ++sequence.current;
    const scope = JSON.stringify([comboId, page, token, refreshVersion, calculationVersion, reload]);
    // Coalesce a burst of pushed revisions into one current-page read, without polling.
    const delay = previousScope.current === scope ? 100 : 0;
    previousScope.current = scope;
    setLoading(true);
    setError(null);
    const read = async () => {
      try {
        const response = await combinationDaysRequest(comboId, page, token, controller.signal);
        if (controller.signal.aborted || requestSequence !== sequence.current) return;
        const lastPage = Math.max(1, Math.ceil(response.total / COMBINATION_DAYS_PAGE_SIZE));
        if (page > lastPage) {
          setData(null);
          setPage(lastPage);
          return;
        }
        setData({ ...response, token });
      } catch (err) {
        if (!controller.signal.aborted && requestSequence === sequence.current) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!controller.signal.aborted && requestSequence === sequence.current) setLoading(false);
      }
    };
    const timer = delay ? setTimeout(() => void read(), delay) : undefined;
    if (!delay) void read();
    return () => {
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [comboId, revision, page, token, refreshVersion, calculationVersion, reload]);

  const current = data?.token === token ? data : null;
  const pages = Math.max(1, Math.ceil((current?.total ?? 0) / COMBINATION_DAYS_PAGE_SIZE));
  const visible = !error && current?.page === page ? current.items : [];
  const reasonLabel = (reason: string) => label(`reasons.${reason}`, {
    defaultValue: /^[A-Z][A-Z0-9_]+$/.test(reason) ? label('reasonUnavailable') : reason,
  });
  return <section aria-label={label('historyDays')} aria-busy={loading}>
    <div className={styles.toolbar}>
      <span className={styles.muted}>{label('newestFirst')}</span>
      <button className={styles.secondaryButton} disabled={loading} onClick={() => setReload(value => value + 1)}>{label('refreshDays')}</button>
    </div>
    {error && <div className={styles.notice} role="alert"><span className={styles.negative}>{label('daysFailed', { error })}</span> <button className={styles.secondaryButton} onClick={() => setReload(value => value + 1)}>{label('retry')}</button></div>}
    {loading && <p className={styles.muted} role="status">{label('loading')}</p>}
    <div className={styles.tablePanel}><table className={styles.table}>
      <thead><tr><th>{label('date')}</th><th>{label('selectedStocks')}</th><th>{label('roundTrips')}</th><th>{label('netPnl')}</th><th>{label('state')}</th><th>{label('dataNotes')}</th></tr></thead>
      <tbody>{visible.map(day => {
        const reason = day.reason ? reasonLabel(day.reason) : null;
        const statusHint = day.reason !== null && statusHintReasons.has(day.reason);
        const failure = statusHint ? null : reason;
        return <tr key={day.date}>
          <td>{day.date}</td><td>{day.selectedCount ?? '—'}</td><td>{day.tradeCount ?? '—'}</td>
          <td className={tone(day.netRealizedPnl ?? null)}>{money(day.netRealizedPnl ?? null, currency)}</td>
          <td>
            <span className={day.state === 'FAILED' ? styles.negative : undefined}>
              {label(`states.${day.state}`, { defaultValue: label('unknownState') })}
            </span>
            {statusHint && <small>{reason}</small>}
            {day.instrumentReferences?.map(spec => <small className={styles.replayStatusNote} key={spec.instrumentId}>
              {label('instrumentReferenceEvidence', { symbol: spec.symbol, tick: spec.tickSize, at: spec.observedAt })}
            </small>)}
          </td>
          <td>
            {failure && <div className={styles.negative}>{failure}</div>}
            {day.jobId && <details><summary>{label('job')}</summary><span className={styles.jobId}>{day.jobId}</span></details>}
            {!failure && !day.jobId && '—'}
          </td>
        </tr>;
      })}</tbody>
    </table></div>
    {!loading && !error && current?.total === 0 && <p className={styles.muted}>{label('noHistoryDays')}</p>}
    <nav className={styles.toolbar} aria-label={label('historyPagination')}>
      <button className={styles.secondaryButton} disabled={loading || page <= 1} onClick={() => setPage(value => Math.max(1, value - 1))}>{label('previousPage')}</button>
      {current && <span aria-live="polite">{label('historyPage', { page, pages, total: current.total, pageSize: COMBINATION_DAYS_PAGE_SIZE })}</span>}
      <button className={styles.secondaryButton} disabled={loading || !current || page >= pages} onClick={() => setPage(value => Math.min(pages, value + 1))}>{label('nextPage')}</button>
    </nav>
  </section>;
}

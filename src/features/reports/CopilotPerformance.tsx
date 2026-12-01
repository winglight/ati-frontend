import { useEffect, useState } from 'react';
import { useTranslation } from '@i18n';
import { DEFAULT_MARKET_TIMEZONE } from '@utils/timezone';
import { automationRequest } from '../copilot/automationApi';
import { inclusiveEnd } from './period';
import styles from './Reports.module.css';

type TaskOption = { id: string; environment: string; config: { name: string } };
type Report = {
  metrics: Record<string, string | number | null>;
  quality: { status: string };
  usage: Record<string, number | string | null>;
  activity: Record<string, number>;
  assessments: Record<string, { calls: number; tokens: number; durationMs: number }> | null;
  openQuantity: string;
  netAfterAi: string | null;
  scope: { accountId: string; environment: string };
  fills: Array<{
    id: string; orderId: string; at: string; symbol: string; qty: string; price: string; net: string | null;
    attribution: {
      operationId: string; turnId: string; planId: string; taskId?: string; revision?: number;
      cause: string; execution: string;
    };
  }>;
};

const emptyFilters = { taskId: '', revision: '', symbol: '', cause: '', execution: '' };
const metrics = ['grossRealizedPnl', 'fees', 'netRealizedPnl', 'completedTradeCount', 'winRate', 'profitFactor', 'maxDrawdown'];

export default function CopilotPerformance({ id, token, from, toExclusive, refreshVersion }: {
  id: string; token: string; from: string; toExclusive: string; refreshVersion: number;
}) {
  const { t, i18n } = useTranslation();
  const label = (key: string) => t('copilot.automation.' + key);
  const [tasks, setTasks] = useState<TaskOption[]>([]);
  const [filters, setFilters] = useState(emptyFilters);
  const [applied, setApplied] = useState(emptyFilters);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    void automationRequest<{items: TaskOption[]}>(() => token, '/tasks', 'GET', undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) setTasks(result.items); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ start: from, end: inclusiveEnd(toExclusive), matchedReporting: 'true' });
    for (const [key, value] of Object.entries(applied)) {
      if (value.trim()) query.set(key, value.trim());
    }
    setBusy(true);
    void automationRequest<Report>(() => token, '/performance?' + query, 'GET', undefined, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        setReport(result);
        setError('');
      })
      .catch((error: Error) => {
        if (controller.signal.aborted) return;
        setReport(null);
        setError(error.message);
      })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [token, from, toExclusive, applied, refreshVersion]);

  const dateTime = new Intl.DateTimeFormat(i18n.resolvedLanguage, {
    timeZone: DEFAULT_MARKET_TIMEZONE, dateStyle: 'medium', timeStyle: 'medium',
  });
  return <section id={id} className={styles.copilotPerformance} aria-label={t('reports.account.copilotDetails')}>
    <form className={styles.form} onSubmit={event => {
      event.preventDefault();
      setReport(null);
      setApplied({ ...filters });
    }}>
      <div className={styles.copilotFilters}>
        <label>{label('task')}
          <select value={filters.taskId} onChange={event => setFilters({ ...filters, taskId: event.target.value })}>
            <option value="">{label('all')}</option>
            {tasks.map(task => <option key={task.id} value={task.id}>{task.config.name} · {task.environment}</option>)}
          </select>
        </label>
        {(['revision', 'symbol'] as const).map(key => <label key={key}>{label(key)}
          <input type={key === 'revision' ? 'number' : 'text'} min={key === 'revision' ? 1 : undefined}
            value={filters[key]} onChange={event => setFilters({ ...filters, [key]: event.target.value })}/>
        </label>)}
        {(['cause', 'execution'] as const).map(key => <label key={key}>{label(key)}
          <select value={filters[key]} onChange={event => setFilters({ ...filters, [key]: event.target.value })}>
            <option value="">{label('all')}</option>
            {(key === 'cause' ? ['manual', 'scheduled', 'session_open', 'watch_hit', 'watch_invalidated', 'watch_expired', 'review', 'unknown']
              : ['manual', 'automatic']).map(value => <option key={value} value={value}>{label(value)}</option>)}
          </select>
        </label>)}
      </div>
      <div><button type="submit" disabled={busy}>{label('apply')}</button></div>
    </form>
    {busy && <p role="status">{t('common.loading')}</p>}
    {error && <p role="alert">{t('copilot.errors.' + error, { defaultValue: t('reports.account.copilotUnavailable') })}</p>}
    {report && <>
      <p className={styles.muted}>{report.scope.environment} · {label('dateBasis')} · {report.metrics.currency ?? '—'}</p>
      {report.quality.status === 'INCOMPLETE' && <p role="status">{t('reports.account.pendingReview')}</p>}
      <dl className={styles.copilotStats}>
        {metrics.map(key => <div key={key}><dt>{label(key)}</dt><dd>{report.metrics[key] == null ? '—' : key === 'winRate'
          ? new Intl.NumberFormat(i18n.resolvedLanguage, {style: 'percent', maximumFractionDigits: 1}).format(Number(report.metrics[key]))
          : report.metrics[key]}</dd></div>)}
      </dl>
      <p>{t('copilot.automation.usage', { analyses: report.usage.analyses, measured: report.usage.measured, tokens: report.usage.billedTokens })}</p>
      <dl className={styles.copilotStats}>
        {Object.entries({
          ...report.activity, openQuantity: report.openQuantity, watchesHit: report.usage.watchesHit,
          plans: report.usage.plans, aiCost: report.usage.cost, netAfterAi: report.netAfterAi,
        }).map(([key, value]) => <div key={key}><dt>{label(key)}</dt><dd>{value ?? label('unavailable')}</dd></div>)}
      </dl>
      {report.assessments && Object.entries(report.assessments).map(([event, usage]) =>
        <p key={event}>{label(event)} · {usage.calls} · {usage.tokens} token</p>)}
      {report.fills.length > 0 && <ul className={styles.copilotFills}>{report.fills.map((fill, index) => <li key={fill.id + ':' + index}>
        {dateTime.format(new Date(fill.at))} · {fill.symbol} · {fill.qty} @ {fill.price} · {fill.net ?? '—'}
        {' · '}{label(fill.attribution.cause)} · {label(fill.attribution.execution)}
        {fill.attribution.revision != null && ' · v' + fill.attribution.revision}
        <details><summary>{label('references')}</summary>
          <p>{label('orderId')} {fill.orderId}</p>
          <p>{label('planId')} {fill.attribution.planId} · {fill.attribution.operationId}</p>
          <p>{label('turnId')} {fill.attribution.turnId}</p>
        </details>
      </li>)}</ul>}
    </>}
  </section>;
}

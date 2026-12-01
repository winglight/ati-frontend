import {useEffect, useId, useRef, useState} from 'react';
import {useTranslation} from '@i18n';
import {resolveRequestUrl} from '@services/config';
import {subscribeWebSocket} from '@services/websocketHub';
import styles from './AssessmentSettings.module.css';

type Config = {
  name: string; symbol: string; timeframe: string; session: string; timezone: string;
  start: string | null; end: string | null; interval: number; mode: string;
  prompt: string; autoExecute: boolean; quantity: number;
};
type Account = {accountId: string; environment: string};
type Task = Account & {
  id: string; revision: number; enabled: boolean; config: Config;
  status?: string; nextAt?: number; decision?: string; reason?: string; planState?: string;
  watches?: Array<{source: string; direction: string; price: string; invalidation?: string | null; until: number}>;
};
type Report = {
  metrics: Record<string, string | number | null>; quality: {status: string};
  usage: Record<string, number | string | null>;
  activity: Record<string, number>;
  assessments: Record<string, {calls: number; tokens: number; durationMs: number}> | null;
  openQuantity: string;
  netAfterAi: string | null;
  scope: Account;
  fills: Array<{id: string; orderId: string; at: string; symbol: string; qty: string; price: string; net: string | null;
    attribution: {operationId: string; turnId: string; planId: string; taskId?: string; revision?: number; cause: string; execution: string}}>;
};
type Props = {getToken: () => string | null; ownerKey: string};

async function request<T>(getToken: Props['getToken'], path: string, method = 'GET', body?: unknown): Promise<T> {
  const token = getToken();
  if (!token) throw new Error('COPILOT_AUTH_REQUIRED');
  const response = await fetch(resolveRequestUrl('/spec/copilot/automation' + path), {
    method, credentials: 'include',
    headers: {Authorization: 'Bearer ' + token, Accept: 'application/json', 'X-ATI-CSRF': '1', 'Content-Type': 'application/json'},
    body: body ? JSON.stringify(body) : undefined,
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.detail?.code ?? 'COPILOT_AUTOMATION_UNAVAILABLE');
  return value as T;
}

function newTask(prompt: string): Config {
  return {name: 'MNQ', symbol: 'MNQ', timeframe: '5m', session: 'ETH', timezone: 'America/New_York',
    start: null, end: null, interval: 15, mode: 'hybrid', prompt, autoExecute: false, quantity: 1};
}

function useUpdates(getToken: Props['getToken'], ownerKey: string, refresh: () => void, orders = false) {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let connected = false;
    const topics = ['copilot.conditional.changed', ...(orders ? ['orders.status', 'orders.fill', 'orders.sync'] : [])];
    const socket = subscribeWebSocket({
      name: 'copilot-automation:' + ownerKey, path: '/ws/events', tokenProvider: getToken,
      onOpen: () => {
        socket.send({action: 'subscribe', topics});
        if (connected) refreshRef.current();
        connected = true;
      },
      onMessage: raw => {
        try {
          const event = JSON.parse(raw);
          if (event.type !== 'event' || !topics.includes(event.event)) return;
          clearTimeout(timer);
          timer = setTimeout(() => refreshRef.current(), 200);
        } catch { /* Malformed push hints are ignored. */ }
      },
    });
    return () => { clearTimeout(timer); socket.dispose(); };
  }, [getToken, orders, ownerKey]);
}

export function AutomationPerformance({getToken, ownerKey, initialTask = ''}: Props & {initialTask?: string}) {
  const {t} = useTranslation();
  const parts = new Intl.DateTimeFormat('en', {timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'})
    .formatToParts(new Date());
  const today = ['year', 'month', 'day'].map(kind => parts.find(part => part.type === kind)?.value).join('-');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [filters, setFilters] = useState({start: today.slice(0, 8) + '01', end: today, taskId: initialTask,
    revision: '', symbol: '', cause: '', execution: ''});
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const readSequence = useRef(0);
  const applied = useRef(filters);
  const refresh = async (query = applied.current) => {
    const sequence = ++readSequence.current;
    setBusy(true);
    try {
      const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value));
      const result = await request<Report>(getToken, '/performance?' + params.toString());
      if (sequence === readSequence.current) { setReport(result); setError(''); }
    } catch (error) {
      if (sequence === readSequence.current) { setReport(null); setError(String((error as Error).message)); }
    } finally {
      if (sequence === readSequence.current) setBusy(false);
    }
  };
  useEffect(() => {
    void request<{items: Task[]}>(getToken, '/tasks').then(result => setTasks(result.items)).catch(() => undefined);
    void refresh();
    return () => { ++readSequence.current; };
  // Filters apply on submit. Push hints read the last applied filters.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getToken, ownerKey]);
  useUpdates(getToken, ownerKey, () => void refresh(), true);
  const metrics = ['grossRealizedPnl', 'fees', 'netRealizedPnl', 'completedTradeCount', 'winRate', 'profitFactor', 'maxDrawdown'];
  return <section aria-label={t('copilot.automation.performance')}>
    <form onSubmit={event => { event.preventDefault(); applied.current = filters; void refresh(filters); }}>
      <div className={styles.fields}>
        {(['start', 'end', 'symbol', 'revision'] as const).map(key =>
          <label className={styles.field} key={key}>{t('copilot.automation.' + key)}
            <input type={key === 'revision' ? 'number' : key === 'symbol' ? 'text' : 'date'}
              value={filters[key]} onChange={event => setFilters({...filters, [key]: event.target.value})}/>
          </label>)}
        <label className={styles.field}>{t('copilot.automation.task')}
          <select value={filters.taskId} onChange={event => setFilters({...filters, taskId: event.target.value})}>
            <option value="">{t('copilot.automation.all')}</option>
            {tasks.map(task => <option key={task.id} value={task.id}>{task.config.name} · {task.environment}</option>)}
          </select>
        </label>
        {(['cause', 'execution'] as const).map(key =>
          <label key={key} className={styles.field}>{t('copilot.automation.' + key)}
            <select value={filters[key]} onChange={event => setFilters({...filters, [key]: event.target.value})}>
              <option value="">{t('copilot.automation.all')}</option>
              {(key === 'cause' ? ['manual', 'scheduled', 'session_open', 'watch_hit', 'watch_invalidated', 'watch_expired', 'review']
                : ['manual', 'automatic']).map(value => <option key={value} value={value}>{t('copilot.automation.' + value)}</option>)}
            </select>
          </label>)}
      </div>
      <button type="submit" disabled={busy}>{t('copilot.automation.apply')}</button>
    </form>
    {busy && <p role="status">{t('common.loading')}</p>}
    {error && <p role="alert">{error}</p>}
    {report && <>
      <p>{report.scope.environment} · {t('copilot.automation.dateBasis')} · {report.metrics.currency ?? '—'} · {report.quality.status}</p>
      <dl className={styles.fields}>
        {metrics.map(key => <div key={key}><dt>{t('copilot.automation.' + key)}</dt>
          <dd>{report.metrics[key] == null ? '—' : key === 'winRate'
            ? new Intl.NumberFormat(undefined, {style: 'percent', maximumFractionDigits: 1}).format(Number(report.metrics[key]))
            : report.metrics[key]}</dd></div>)}
      </dl>
      <p>{t('copilot.automation.usage', {analyses: report.usage.analyses, measured: report.usage.measured, tokens: report.usage.billedTokens})}</p>
      <dl className={styles.fields}>
        {Object.entries({
          ...report.activity, openQuantity: report.openQuantity, watchesHit: report.usage.watchesHit,
          plans: report.usage.plans, aiCost: report.usage.cost, netAfterAi: report.netAfterAi,
        }).map(([key, value]) => <div key={key}><dt>{t('copilot.automation.' + key)}</dt>
          <dd>{value ?? t('copilot.automation.unavailable')}</dd>
        </div>)}
      </dl>
      {report.assessments && Object.entries(report.assessments).map(([event, usage]) =>
        <p key={event}>{t('copilot.automation.' + event)} · {usage.calls} · {usage.tokens} token</p>)}
      <ul>{report.fills.map((fill, index) => <li key={fill.id + ':' + index}>
        {new Date(fill.at).toLocaleString()} · {fill.symbol} · {fill.qty} @ {fill.price} · {fill.net ?? '—'}
        {' · '}{t('copilot.automation.' + fill.attribution.cause)}
        {fill.attribution.revision != null && ' · v' + fill.attribution.revision}
        <details><summary>{t('copilot.automation.references')}</summary>
          <p>{t('copilot.automation.orderId')} {fill.orderId}</p>
          <p>{t('copilot.automation.planId')} {fill.attribution.planId} · {fill.attribution.operationId}</p>
          <p>{t('copilot.automation.turnId')} {fill.attribution.turnId}</p>
        </details>
      </li>)}</ul>
    </>}
  </section>;
}

export default function AutomationSettings({getToken, ownerKey, symbols}: Props & {symbols?: ReadonlyArray<{symbol: string}>}) {
  const {t} = useTranslation();
  const symbolList = useId();
  const creationId = useRef<string>();
  const [config, setConfig] = useState(() => newTask(t('copilot.chartPrompt')));
  const [account, setAccount] = useState<Account | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [selected, setSelected] = useState('');
  const [revision, setRevision] = useState(0);
  const [performance, setPerformance] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const task = tasks.find(item => item.id === selected);
  const formDirty = selected ? JSON.stringify(task?.config) !== JSON.stringify(config) : true;
  const readSequence = useRef(0);
  const refresh = async () => {
    const sequence = ++readSequence.current;
    try {
      const response = await request<{items: Task[]; account: Account | null}>(getToken, '/tasks');
      if (sequence === readSequence.current) { setTasks(response.items); setAccount(response.account); }
    } catch (error) {
      if (sequence === readSequence.current) setError((error as Error).message);
    }
  };
  useEffect(() => { void refresh(); return () => { ++readSequence.current; }; },
  // Refresh for a changed authenticated owner.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [getToken, ownerKey]);
  useUpdates(getToken, ownerKey, () => void refresh());
  const choose = (id: string) => {
    const next = tasks.find(item => item.id === id);
    setSelected(id);
    creationId.current = undefined;
    setRevision(next?.revision ?? 0);
    setConfig(next?.config ?? newTask(t('copilot.chartPrompt')));
    setError('');
  };
  function change<K extends keyof Config>(key: K, value: Config[K]) {
    setConfig(previous => ({...previous, [key]: value}));
  }
  const save = async (enable?: boolean) => {
    if (!account && enable !== false) return;
    setBusy(true);
    setError('');
    try {
      if (!selected && !creationId.current) creationId.current = crypto.randomUUID().replace(/-/g, '');
      const path = '/tasks' + (selected ? '/' + encodeURIComponent(selected) : '');
      const result = enable == null
        ? await request<Task>(getToken, path + '?accountId=' + encodeURIComponent(account!.accountId), selected ? 'PUT' : 'POST', {revision, config, requestId: selected ? undefined : creationId.current})
        : await request<Task>(getToken, path + '/toggle', 'POST', {revision, enabled: enable});
      setTasks(items => [...items.filter(item => item.id !== result.id), result]);
      setRevision(result.revision);
      setSelected(result.id);
      setConfig(result.config);
      void refresh();
    } catch (error) {
      setError((error as Error).message);
    } finally { setBusy(false); }
  };
  if (performance) return <>
    <button type="button" onClick={() => setPerformance(false)}>{t('copilot.automation.back')}</button>
    <AutomationPerformance getToken={getToken} ownerKey={ownerKey} initialTask={selected}/>
  </>;
  const unavailable = task && (task.accountId !== account?.accountId || task.environment !== account?.environment);
  const invalidWindow = Boolean(config.start) !== Boolean(config.end) || Boolean(config.start && config.start === config.end);
  const selects: Record<'timeframe' | 'session' | 'mode', string[]> = {
    timeframe: ['1m', '5m', '15m', '30m', '1h'], session: ['ETH', 'RTH'], mode: ['hybrid', 'scheduled', 'event'],
  };
  return <form className={styles.automationForm} onSubmit={event => { event.preventDefault(); void save(); }}>
    {error && <p role="alert">{error}</p>}
    {!account && <p role="status">{t('copilot.automation.accountUnavailable')}</p>}
    {account && <p>{account.environment} · {account.accountId}</p>}
    <div className={styles.fields}>
      <label className={styles.field}>{t('copilot.automation.task')}
        <select value={selected} disabled={busy} onChange={event => choose(event.target.value)}>
          <option value="">{t('copilot.automation.newTask')}</option>
          {tasks.map(item => <option key={item.id} value={item.id}>{item.config.name} · {item.environment}</option>)}
        </select>
      </label>
      {(['name', 'symbol', 'timezone'] as const).map(key =>
        <label className={styles.field} key={key}>{t('copilot.automation.' + key)}
          <input required value={config[key]} list={key === 'symbol' ? symbolList : undefined}
            onChange={event => change(key, key === 'symbol' ? event.target.value.toUpperCase() : event.target.value)}/>
        </label>)}
      <datalist id={symbolList}>{[...new Set(['MNQ', ...(symbols ?? []).map(item => item.symbol)])]
        .map(symbol => <option key={symbol} value={symbol}/>)}</datalist>
      {(Object.keys(selects) as Array<keyof typeof selects>).map(key =>
        <label className={styles.field} key={key}>{t('copilot.automation.' + key)}
          <select value={config[key]} onChange={event => change(key, event.target.value)}>
            {selects[key].map(value => <option key={value} value={value}>{key === 'timeframe' ? value : t('copilot.automation.' + value)}</option>)}
          </select>
        </label>)}
      {(['start', 'end'] as const).map(key =>
        <label className={styles.field} key={key}>{t('copilot.automation.' + key)}
          <input type="time" value={config[key] ?? ''} onChange={event => change(key, event.target.value || null)}/>
        </label>)}
      <label className={styles.field}>{t('copilot.automation.' + (config.mode === 'hybrid' ? 'reviewInterval' : 'interval'))}
        <input type="number" required min={1} max={240} value={config.interval} onChange={event => change('interval', Number(event.target.value))}/>
      </label>
      <label className={styles.field}>{t('copilot.automation.prompt')}
        <textarea required rows={3} maxLength={6000} value={config.prompt} onChange={event => change('prompt', event.target.value)}/>
      </label>
      <label className={styles.field}>
        <input type="checkbox" disabled={config.timeframe !== '5m' && !config.autoExecute} checked={config.autoExecute}
          onChange={event => change('autoExecute', event.target.checked)}/>
        {t('copilot.automation.autoExecute')}
      </label>
      {config.autoExecute && <label className={styles.field}>{t('copilot.automation.quantity')}
        <input type="number" required min={1} max={100} value={config.quantity} onChange={event => change('quantity', Number(event.target.value))}/>
      </label>}
    </div>
    {task && <p role="status">
      {task.enabled ? t('copilot.automation.' + (task.status ?? 'observing')) : t('copilot.automation.paused')}
      {task.nextAt && ' · ' + new Date(task.nextAt * 1000).toLocaleString()}
      {task.planState && ' · ' + task.planState}
      {task.decision && ' · ' + task.decision}
      {task.reason && ' · ' + task.reason}
    </p>}
    {task?.watches?.map(watch => <p key={watch.source + watch.direction + watch.price}>
      {t('copilot.automation.' + watch.source)} · {t('copilot.automation.' + watch.direction)} {watch.price}
      {watch.invalidation && ' · ' + t('copilot.automation.invalidation') + ' ' + watch.invalidation}
      {' · '}{new Date(watch.until * 1000).toLocaleTimeString()}
    </p>)}
    <div className={styles.actions}>
      <button type="submit" disabled={busy || !account || unavailable || !formDirty || invalidWindow || config.autoExecute && config.timeframe !== '5m'}>{t('modals.common.save')}</button>
      {task && <button type="button" disabled={busy || (!task.enabled && (formDirty || unavailable))}
        onClick={() => void save(!task.enabled)}>{t('copilot.automation.' + (task.enabled ? 'pause' : 'enable'))}</button>}
      <button type="button" onClick={() => setPerformance(true)}>{t('copilot.automation.performance')}</button>
    </div>
  </form>;
}

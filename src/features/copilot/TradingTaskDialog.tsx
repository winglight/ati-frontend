import {useId, useState} from 'react';
import Modal from '@components/modals/Modal';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import {useTranslation} from '@i18n';
import {DEFAULT_MARKET_TIMEZONE} from '@utils/timezone';
import {automationRequest, type TaskConfig, type TradingAccount, type TradingTask} from './automationApi';
import styles from './TradingConversation.module.css';

const timezones = [...new Set([
  DEFAULT_MARKET_TIMEZONE, 'UTC', 'America/Chicago', 'America/Los_Angeles',
  'Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Singapore', 'Asia/Tokyo', 'Europe/London',
  ...((Intl as typeof Intl & {supportedValuesOf?: (key: 'timeZone') => string[]}).supportedValuesOf?.('timeZone') ?? []),
])];
const options = {timeframe: ['1m', '5m', '15m', '30m', '1h'], session: ['ETH', 'RTH'],
  mode: ['hybrid', 'scheduled', 'event']} as const;
const defaultMaxInitialStopPoints = 100;

export default function TradingTaskDialog({task, account, symbols, getToken, onClose, onSave}: {
  task?: TradingTask; account: TradingAccount; symbols?: ReadonlyArray<{symbol: string}>;
  getToken: () => string | null; onClose: () => void; onSave: (task: TradingTask) => void;
}) {
  const {t} = useTranslation();
  const symbolList = useId();
  const cooldownHelpId = useId();
  const maxStopHelpId = useId();
  const trailStopHelpId = useId();
  const label = (key: string) => t('copilot.automation.' + key);
  const [config, setConfig] = useState<TaskConfig>(() => task?.config ?? {
    name: 'MNQ', symbol: 'MNQ', timeframe: '5m', session: 'ETH', timezone: DEFAULT_MARKET_TIMEZONE,
    start: null, end: null, interval: 15, mode: 'hybrid', prompt: t('copilot.chartPrompt'), autoExecute: false,
    quantity: 1, cooldownMinutes: 5, trailStop: true, maxInitialStopPoints: defaultMaxInitialStopPoints,
  });
  const [enabled, setEnabled] = useState(task?.enabled ?? false);
  const [requestId] = useState(() => task ? undefined : crypto.randomUUID().replace(/-/g, ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const invalidWindow = Boolean(config.start) !== Boolean(config.end) || Boolean(config.start && config.start === config.end);
  const maxStopPoints = config.maxInitialStopPoints ?? defaultMaxInitialStopPoints;
  const validMaxStop = Number.isFinite(maxStopPoints) && maxStopPoints > 0;
  const unchanged = task && enabled === task.enabled && JSON.stringify(task.config) === JSON.stringify(config);

  function change<K extends keyof TaskConfig>(key: K, value: TaskConfig[K]) {
    setConfig(previous => ({...previous, [key]: value}));
  }
  async function save() {
    setBusy(true);
    setError('');
    try {
      const path = task ? '/tasks/' + encodeURIComponent(task.id) : '/tasks';
      onSave(await automationRequest<TradingTask>(
        getToken, path + '?accountId=' + encodeURIComponent(account.accountId),
        task ? 'PUT' : 'POST', {revision: task?.revision ?? 0, config, enabled, requestId},
      ));
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <Modal open onClose={() => {if (!busy) onClose();}} title={label(task ? 'editTask' : 'newTask')} size="lg">
    <form className={styles.editor} onSubmit={event => {
      event.preventDefault();
      if (!busy && !unchanged && !invalidWindow && validMaxStop) void save();
    }}>
      {error && <p className={styles.error} role="alert">{t('copilot.errors.' + error, {defaultValue: label('saveError')})}</p>}
      <div className={styles.fields}>
        <label className={buttons.field}>{label('name')}
          <input required maxLength={100} value={config.name} onChange={event => change('name', event.target.value)}/>
        </label>
        <label className={buttons.field}>{label('symbol')}
          <input required maxLength={24} pattern={'[A-Z0-9.\\-]{1,24}'} value={config.symbol} list={symbolList}
            onChange={event => change('symbol', event.target.value.toUpperCase())}/>
        </label>
        <datalist id={symbolList}>{[...new Set(['MNQ', ...(symbols ?? []).map(item => item.symbol)])]
          .map(symbol => <option key={symbol} value={symbol}/>)}</datalist>
        {Object.entries(options).map(([key, values]) => {
          const field = key as keyof typeof options;
          return <label className={buttons.field} key={field}>{label(field)}
            <select value={config[field]} onChange={event => change(field, event.target.value)}>
              {values.map(value => <option key={value} value={value}>{field === 'timeframe' ? value : label(value)}</option>)}
            </select>
          </label>;
        })}
        <label className={buttons.field}>{label('timezone')}
          <select value={config.timezone} onChange={event => change('timezone', event.target.value)}>
            {[...new Set([timezones[0], config.timezone, ...timezones])].map(zone => <option key={zone} value={zone}>{zone}</option>)}
          </select>
        </label>
        {(['start', 'end'] as const).map(key =>
          <label className={buttons.field} key={key}>{label(key)}
            <input type="time" value={config[key] ?? ''} onChange={event => change(key, event.target.value || null)}/>
          </label>)}
        <label className={buttons.field}>{label(config.mode === 'hybrid' ? 'reviewInterval' : 'interval')}
          <input type="number" required min={1} max={240} value={config.interval}
            onChange={event => change('interval', Number(event.target.value))}/>
        </label>
        <label className={buttons.field}>{label('cooldownMinutes')}
          <input type="number" required min={1} max={240} step={1} value={config.cooldownMinutes ?? 5}
            aria-describedby={cooldownHelpId} onChange={event => change('cooldownMinutes', Number(event.target.value))}/>
        </label>
        <label className={buttons.field}>{label('maxInitialStopPoints')}
          <input type="number" required min={0} step="any" value={maxStopPoints || ''}
            aria-describedby={maxStopHelpId}
            onChange={event => change('maxInitialStopPoints', Number(event.target.value))}/>
        </label>
        {config.autoExecute && <label className={buttons.field}>{label('quantity')}
          <input type="number" required min={1} max={100} value={config.quantity}
            onChange={event => change('quantity', Number(event.target.value))}/>
        </label>}
      </div>
      <p id={cooldownHelpId} className={styles.muted}>{label('cooldownHelp')}</p>
      <p id={maxStopHelpId} className={styles.muted}>{label('maxInitialStopHelp')}</p>
      {invalidWindow && <p className={styles.error} role="status">{label('invalidWindow')}</p>}
      {config.start && config.end && config.end < config.start && <p className={styles.muted}>{label('endsNextDay')}</p>}
      {config.interval > 0 && config.interval % 5 !== 0 && <p className={styles.muted}>
        {t('copilot.automation.roundedInterval', {minutes: Math.ceil(config.interval / 5) * 5})}
      </p>}
      <label className={buttons.field}>{label('prompt')}
        <textarea required rows={4} maxLength={6000} value={config.prompt} onChange={event => change('prompt', event.target.value)}/>
      </label>
      <label className={buttons.toggle}>
        <input type="checkbox" disabled={config.timeframe !== '5m' && !config.autoExecute} checked={config.autoExecute}
          onChange={event => change('autoExecute', event.target.checked)}/>
        {label('autoExecute')}
      </label>
      <label className={buttons.toggle}>
        <input type="checkbox" checked={config.trailStop ?? true} aria-describedby={trailStopHelpId}
          onChange={event => change('trailStop', event.target.checked)}/>
        {label('trailStop')}
      </label>
      <p id={trailStopHelpId} className={styles.muted}>{label('trailStopHelp')}</p>
      <label className={buttons.toggle}>
        <input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)}/>
        {label('enableSchedule')}
      </label>
      <p className={styles.muted}>{label('enableScheduleHelp')}</p>
      <div className={buttons.actions}>
        <button type="button" className={buttons.secondaryButton} disabled={busy} onClick={onClose}>{t('modals.common.cancel')}</button>
        <button type="submit" className={buttons.primaryButton}
          disabled={busy || unchanged || invalidWindow || !validMaxStop || config.autoExecute && config.timeframe !== '5m'}>{t('modals.common.save')}</button>
      </div>
    </form>
  </Modal>;
}

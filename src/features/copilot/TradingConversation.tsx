import {useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import Modal from '@components/modals/Modal';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import WorkspaceIcon from '@features/workbench/WorkspaceIcon';
import {useTranslation} from '@i18n';
import type {BrokerProfile} from '@services/brokerRuntimeApi';
import {subscribeWebSocket} from '@services/websocketHub';
import {automationRequest, type TradingAccount, type TradingRun, type TradingRunPage, type TradingTask} from './automationApi';
import CopilotMarkdown from './CopilotMarkdown';
import {tradePlanPresentation} from './TradePlans';
import TradingTaskDialog from './TradingTaskDialog';
import styles from './TradingConversation.module.css';

const topic = 'copilot.conditional.changed';
const conclusions = new Set(['OBSERVATION', 'HOLD', 'CONDITIONAL', 'IMMEDIATE']);
type TaskList = {items: TradingTask[]; account: TradingAccount | null};
type Dialog = {kind: 'create'} | {kind: 'edit' | 'delete'; task: TradingTask};
type TaskStatus = Pick<TradingTask, 'status' | 'nextAt' | 'decision' | 'planState' | 'planExpiresAt' | 'cooldownUntil'>;

function mergeRuns(previous: TradingRun[], incoming: TradingRun[]) {
  const byId = new Map(previous.map(run => [run.id, run]));
  for (const run of incoming) {
    const existing = byId.get(run.id);
    if (!existing || run.updatedAt > existing.updatedAt || (run.updatedAt === existing.updatedAt
      && (run.planMonitor?.revision ?? 0) >= (existing.planMonitor?.revision ?? 0))) byId.set(run.id, run);
  }
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
}

export default function TradingConversation({id, labelledBy, getToken, ownerKey, actionHost, brokerProfile, symbols}: {
  id: string; labelledBy: string; getToken: () => string | null; ownerKey: string;
  actionHost: HTMLElement | null; brokerProfile?: BrokerProfile;
  symbols?: ReadonlyArray<{symbol: string}>;
}) {
  const {t, i18n} = useTranslation();
  const label = (key: string) => t('copilot.automation.' + key);
  const conclusion = (decision?: string | null) => decision && conclusions.has(decision)
    ? t('copilot.recommendation.' + decision) : label('noConclusion');
  const dateTime = (seconds: number, timeZone?: string, timeStyle: 'short' | 'medium' = 'short') => {
    const options = {dateStyle: 'short', timeStyle} as const;
    try {
      return new Intl.DateTimeFormat(i18n.resolvedLanguage, {...options, timeZone}).format(seconds * 1000);
    } catch {
      return new Intl.DateTimeFormat(i18n.resolvedLanguage, options).format(seconds * 1000);
    }
  };
  const headingId = useId();
  const [tasks, setTasks] = useState<TaskList | null>(null);
  const [taskStatuses, setTaskStatuses] = useState<Record<string, TaskStatus & {revision: number}>>({});
  const [runs, setRuns] = useState<TradingRun[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [firstPage, setFirstPage] = useState(false);
  const [connection, setConnection] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [taskError, setTaskError] = useState('');
  const [runError, setRunError] = useState('');
  const [editError, setEditError] = useState('');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const refreshTasks = useRef(() => {});
  const refreshRuns = useRef(() => {});
  const earlier = useRef<AbortController | null>(null);

  useEffect(() => {
    const reads = new Map<string, AbortController>();
    let opened = false;
    let subscribed = false;
    let taskUpdate: ReturnType<typeof setTimeout> | undefined;
    async function read<T>(path: string, apply: (value: T) => void, fail: (error: string) => void) {
      reads.get(path)?.abort();
      const controller = new AbortController();
      reads.set(path, controller);
      try {
        const value = await automationRequest<T>(getToken, path, 'GET', undefined, controller.signal);
        if (!controller.signal.aborted) apply(value);
      } catch (error) {
        if (!controller.signal.aborted) fail((error as Error).message);
      } finally {
        if (reads.get(path) === controller) reads.delete(path);
      }
    }
    refreshTasks.current = () => void read<TaskList>('/tasks', value => {
      setTasks(value);
      setTaskError('');
    }, setTaskError);
    refreshRuns.current = () => void read<TradingRunPage>('/runs', value => {
      earlier.current?.abort();
      earlier.current = null;
      // A pushed run may have arrived before the initial or reconnect read.
      setRuns(previous => mergeRuns(previous.filter(run => !value.items[0] || value.items.some(item => item.id === run.id)
        || run.createdAt >= value.items[0].createdAt), value.items));
      setNextCursor(value.nextCursor);
      setFirstPage(true);
      setRunError('');
    }, setRunError);
    const sync = () => {
      refreshTasks.current();
      refreshRuns.current();
    };
    // Read once even when the push connection cannot currently be established.
    const initial = setTimeout(sync, 250);
    const socket = subscribeWebSocket({
      name: 'copilot-trading:' + ownerKey, path: '/ws/events', tokenProvider: getToken,
      onOpen: () => {
        opened = true;
        subscribed = false;
        socket.send({action: 'subscribe', topics: [topic]});
      },
      onClose: () => {
        subscribed = false;
        setConnection(opened ? 'disconnected' : 'connecting');
      },
      onError: () => setConnection('disconnected'),
      onMessage: raw => {
        try {
          const message = JSON.parse(raw);
          if (message.type === 'ack' && message.action === 'subscribe' && message.topics?.includes(topic)) {
            if (!subscribed) {
              subscribed = true;
              setConnection('connected');
              setTaskStatuses({});
              clearTimeout(initial);
              sync();
            }
            return;
          }
          if (message.type !== 'event' || message.event !== topic || message.payload?.automation !== true) return;
          const runId = message.payload.runId;
          if (typeof runId === 'string' && /^[0-9a-f]{32}$/.test(runId)) {
            void read<TradingRun>('/runs/' + runId, run => {
              setRuns(previous => mergeRuns(previous, [run]));
              setRunError('');
            }, setRunError);
          } else if (message.payload.resync === true) {
            sync();
          } else if (message.payload.taskChanged === true) {
            clearTimeout(taskUpdate);
            taskUpdate = setTimeout(() => refreshTasks.current(), 120);
          } else if (message.payload.runtime && typeof message.payload.operationId === 'string'
            && Number.isInteger(message.payload.revision)) {
            const {operationId, revision, runtime} = message.payload;
            const {status, nextAt, decision, planState, planExpiresAt, cooldownUntil} = runtime;
            setTaskStatuses(previous => ({
              ...previous,
              [operationId]: {status, nextAt, decision, planState, planExpiresAt, cooldownUntil, revision},
            }));
          }
        } catch { /* Ignore malformed frames. */ }
      },
    });
    return () => {
      clearTimeout(initial);
      clearTimeout(taskUpdate);
      socket.dispose();
      for (const controller of reads.values()) controller.abort();
      earlier.current?.abort();
      earlier.current = null;
    };
  }, [getToken, ownerKey]);

  async function loadEarlier() {
    if (!nextCursor || earlier.current) return;
    const controller = new AbortController();
    earlier.current = controller;
    try {
      const value = await automationRequest<TradingRunPage>(
        getToken, '/runs?before=' + encodeURIComponent(nextCursor), 'GET', undefined, controller.signal,
      );
      if (!controller.signal.aborted) {
        setRuns(previous => mergeRuns(previous, value.items));
        setNextCursor(value.nextCursor);
        setRunError('');
      }
    } catch (error) {
      if (!controller.signal.aborted) setRunError((error as Error).message);
    } finally {
      if (earlier.current === controller) earlier.current = null;
    }
  }

  async function changeTask(task: TradingTask, remove: boolean) {
    setEditError('');
    setBusy(true);
    const path = '/tasks/' + encodeURIComponent(task.id);
    try {
      if (remove) {
        await automationRequest<void>(getToken, path + '?revision=' + task.revision, 'DELETE');
        setTasks(current => current && {...current, items: current.items.filter(item => item.id !== task.id)});
        setDialog(null);
      } else {
        const saved = await automationRequest<TradingTask>(getToken, path + '/toggle', 'POST',
          {revision: task.revision, enabled: !task.enabled});
        setTasks(current => current && {...current, items: current.items.map(item => item.id === saved.id ? saved : item)});
      }
    } catch (error) {
      setEditError((error as Error).message);
      refreshTasks.current();
    } finally {
      setBusy(false);
    }
  }

  const errorText = (error: string) => t('copilot.errors.' + error, {defaultValue: label('requestError')});
  const monitorState = (state: string) => t(['copilot.conditional.status.' + state, 'copilot.automation.monitor_' + state], {
    defaultValue: label('monitorStatusUnavailable'),
  });
  const monitorExpiry = (expiry: number, zone?: string) => t('copilot.conditional.expires', {time: dateTime(expiry, zone)});
  const account = tasks?.account;
  const matchingProfile = brokerProfile && account &&
    (brokerProfile.brokerAccountId ? brokerProfile.brokerAccountId === account.accountId
      : brokerProfile.profileId === account.profileId) ? brokerProfile : undefined;
  const accountName = [matchingProfile?.accountDisplayName, matchingProfile?.displayName]
    .map(name => name?.trim()).find(name => name && name !== matchingProfile?.profileId
      && name !== account?.accountId && name !== matchingProfile?.maskedAccount);
  const newTask = label('newTask');
  return <section id={id} aria-labelledby={labelledBy} role="tabpanel" className={styles.panel}>
    {actionHost && createPortal(<button type="button" className={`${buttons.primaryButton} ${styles.newTaskButton}`}
      aria-label={newTask} title={newTask} disabled={!account || busy}
      onClick={() => {setEditError(''); setDialog({kind: 'create'});}}>
      <WorkspaceIcon name="plus" size={17}/>
    </button>, actionHost)}
    <section aria-labelledby={headingId + '-tasks'} className={styles.section}>
      <header className={styles.header}>
        <div><h3 id={headingId + '-tasks'}>{label('taskList')}</h3>
          {account && <p className={styles.muted}>{accountName ? `${accountName} · ${account.environment}` : account.environment}</p>}
        </div>
      </header>
      {taskError && <p role="alert" className={styles.error}>{errorText(taskError)}{' '}
        <button type="button" className={buttons.secondaryButton} onClick={() => refreshTasks.current()}>{t('common.retry')}</button>
      </p>}
      {editError && dialog?.kind !== 'delete' && <p role="alert" className={styles.error}>{errorText(editError)}</p>}
      {!taskError && !tasks && <p role="status" className={styles.muted}>{t('common.loading')}</p>}
      {tasks && !tasks.account && <p className={styles.muted}>{label('accountUnavailable')}</p>}
      {tasks?.items.length === 0 && <p className={styles.empty}>{label('noTasks')}</p>}
      {tasks?.items.length ? <ul className={styles.taskList}>{tasks.items.map(saved => {
        const live = taskStatuses[saved.id];
        const task = live && live.revision === saved.revision ? {...saved, ...live} : saved;
        const current = task.accountId === tasks.account?.accountId && task.environment === tasks.account.environment;
        const status = task.enabled ? task.status ?? 'observing' : 'paused';
        const toggleLabel = label(task.enabled ? 'pause' : 'enable');
        return <li key={task.id} className={styles.task}>
          {task.config.mode !== 'event' && <a href={'/reports?tab=optimization&route=copilot&automation='+encodeURIComponent(task.id)}
            title={i18n.language.startsWith('zh')?'打开定时任务详情与提示词优化':'Open scheduled task details and prompt optimization'}>{task.config.name}</a>}
          <div className={styles.identity}>
            <strong title={task.config.name !== task.config.symbol ? task.config.name : undefined}>
              {conclusion(task.enabled ? task.decision : null)}
            </strong>
            <span className={styles.status} data-enabled={task.enabled}>
              {label(status.startsWith('COPILOT_') ? 'taskUnavailable' : status)}
            </span>
          </div>
          <div className={`${styles.muted} ${styles.taskConfig}`}>
            {task.config.symbol} · {task.config.timeframe} · {task.environment} · {label(task.config.mode)} · {task.config.interval} {label('minutes')}
          </div>
          <div className={styles.taskSchedule}>
            <p className={styles.muted}>{label(task.config.session)} · {task.config.timezone}
              {task.config.start && ' · ' + task.config.start + '–' + task.config.end}</p>
            {task.enabled && task.nextAt && <p className={styles.muted}>{label('nextRun')} {dateTime(task.nextAt, task.config.timezone, 'medium')}</p>}
            {task.enabled && task.cooldownUntil && <p className={styles.muted}>
              {t('copilot.automation.cooldownUntil', {time: dateTime(task.cooldownUntil, task.config.timezone, 'medium')})}
            </p>}
            {task.enabled && (task.planState || status.startsWith('COPILOT_')) && <p className={styles.muted}>
              {[task.planState && monitorState(task.planState),
                task.planExpiresAt && monitorExpiry(task.planExpiresAt, task.config.timezone),
                status.startsWith('COPILOT_') && errorText(status)].filter(Boolean).join(' · ')}
            </p>}
          </div>
          <div className={styles.actions}>
            <button type="button" className={`${buttons.secondaryButton} ${styles.iconAction}`} disabled={busy || !current}
              aria-label={label('edit')} title={label('edit')} onClick={() => setDialog({kind: 'edit', task})}>
              <WorkspaceIcon name="edit" size={16}/>
            </button>
            <button type="button" className={`${buttons.secondaryButton} ${styles.iconAction}`} disabled={busy || !task.enabled && !current}
              aria-label={toggleLabel} title={toggleLabel} onClick={() => void changeTask(task, false)}>
              <WorkspaceIcon name={task.enabled ? 'pause' : 'play'} size={16}/>
            </button>
            <button type="button" className={`${buttons.dangerButton} ${styles.iconAction}`} disabled={busy}
              aria-label={label('delete')} title={label('delete')} onClick={() => {setEditError(''); setDialog({kind: 'delete', task});}}>
              <WorkspaceIcon name="trash" size={16}/>
            </button>
          </div>
        </li>;
      })}</ul> : null}
    </section>
    <section aria-labelledby={headingId + '-runs'} className={styles.section}>
      <header className={styles.header}>
        <h3 id={headingId + '-runs'}>{label('runList')}</h3>
        <span className={styles.connection} role="status" data-connected={connection === 'connected'}>{t('copilot.' + connection)}</span>
      </header>
      {runError && <p role="alert" className={styles.error}>{errorText(runError)}{' '}
        <button type="button" className={buttons.secondaryButton} onClick={() => refreshRuns.current()}>{t('common.retry')}</button>
      </p>}
      {!firstPage && !runError && <p role="status" className={styles.muted}>{t('common.loading')}</p>}
      {firstPage && !runs.length && <p className={styles.empty}>{label('noRuns')}</p>}
      <ol className={styles.runList} aria-live="polite">{runs.map(run => {
        const {plans} = tradePlanPresentation('chat', run);
        const recordedError = run.errorCode === 'COPILOT_REQUEST_FAILED' ? null : run.errorCode;
        const runErrorCode = recordedError || (run.state === 'outcome_unknown' ? 'COPILOT_OUTCOME_UNKNOWN'
          : run.state === 'failed' ? 'COPILOT_AUTOMATION_FAILURE_UNRECORDED' : null);
        const failure = runErrorCode && t('copilot.errors.' + runErrorCode, {
          defaultValue: label('runFailureUnavailable'),
        });
        const monitor = run.planMonitor;
        const suggestion = run.suggestedPlan;
        const monitorReason = monitor?.reason && t([
          'copilot.conditional.reason.' + monitor.reason + '_' + monitor.status,
          'copilot.conditional.reason.' + monitor.reason,
          'copilot.errors.' + monitor.reason,
        ], {defaultValue: label('monitorReasonUnavailable')});
        return <li key={run.id} className={styles.run}>
        <details>
          <summary>
            <strong title={run.name !== run.symbol ? run.name : undefined}>
              {conclusion(run.state === 'completed' ? run.recommendation : null)}
            </strong>
            <span className={styles.muted}>{run.symbol} · {run.timeframe} · {run.environment} · {label(run.cause)}</span>
            {failure && <span className={styles.status} data-state="error">{label('runErrorBadge')}</span>}
            <time className={styles.muted} dateTime={new Date(run.createdAt * 1000).toISOString()}>{dateTime(run.createdAt, undefined, 'medium')}</time>
            {failure && <span className={`${styles.error} ${styles.runFailure}`}>{failure}</span>}
            {monitor && <span className={`${styles.muted} ${styles.runFailure}`}>
              {[monitorState(monitor.status), monitorReason,
                monitor.reviewAt && ['waiting_review', 'waiting_data_review'].includes(monitor.status)
                  && t('copilot.automation.monitorNextReview', {time: dateTime(monitor.reviewAt)}),
                monitor.expiresAt && ['waiting_breakout', 'waiting_retest', 'waiting_entry', 'waiting_touch', 'waiting_price'].includes(monitor.status)
                  && monitorExpiry(monitor.expiresAt)].filter(Boolean).join(' · ')}
            </span>}
          </summary>
          <div className={styles.output}>
            <p className={styles.muted}>{label('revision')} {run.revision}</p>
            {monitor?.lastBarEnd && <p className={styles.muted}>
              {t('copilot.automation.monitorLastClose', {time: dateTime(Date.parse(monitor.lastBarEnd) / 1000)})}
            </p>}
            {monitor?.touchAt && <p className={styles.muted}>
              {t('copilot.automation.monitorFirstTouch', {time: dateTime(Date.parse(monitor.touchAt) / 1000)})}
            </p>}
            {monitor && run.answer && <p className={styles.muted}>{label('originalAnalysis')}</p>}
            {run.answer && <CopilotMarkdown plans={plans}>{run.answer}</CopilotMarkdown>}
            {suggestion && <p>
              {label('suggestedLevels')} · {t('copilot.plans.' + (suggestion.side === 'buy' ? 'long' : 'short'))}
              {' · '}{label('entryPrice')} {suggestion.entryPrice} · {label('stopLoss')} {suggestion.stopLossPrice} · {label('takeProfit')} {suggestion.takeProfitPrices.join(' / ')}
            </p>}
            {run.analysisNotes?.map(code => <p key={code} className={styles.muted}>
              {t(['copilot.automation.analysisReason.' + code, 'copilot.conditional.reason.' + code, 'copilot.errors.' + code], {
                defaultValue: label('analysisNoteUnavailable'),
              })}
            </p>)}
            {plans.map(plan => <p key={plan.id}>
              {plan.symbol} · {t(plan.side === 'buy' ? 'copilot.conditional.long' : 'copilot.conditional.short', {defaultValue: plan.side.toUpperCase()})}
              {' · '}{label('entryPrice')} {plan.entryPrice} · {label('stopLoss')} {plan.stopLossPrice} · {label('takeProfit')} {plan.takeProfitPrices.join(' / ')}
            </p>)}
            {run.watches?.map((watch, index) => <p key={index}>
              {label(watch.source)} · {label(watch.direction)} {watch.price}
              {watch.invalidation && ' · ' + label('invalidation') + ' ' + watch.invalidation}
              {' · '}{dateTime(watch.until)}
            </p>)}
            {!run.answer && (run.state === 'queued' || run.state === 'running') && <p role="status" className={styles.muted}>{t('copilot.pending')}</p>}
          </div>
        </details>
      </li>;
      })}</ol>
      {nextCursor && <button type="button" className={buttons.secondaryButton} onClick={() => void loadEarlier()}>{t('copilot.earlier')}</button>}
    </section>
    {dialog && dialog.kind !== 'delete' && tasks?.account && <TradingTaskDialog
      task={dialog.kind === 'edit' ? dialog.task : undefined} account={tasks.account} getToken={getToken} symbols={symbols}
      onClose={() => setDialog(null)} onSave={saved => {
        setTasks(current => current && {...current, items: [...current.items.filter(item => item.id !== saved.id), saved]});
        setDialog(null);
      }}/>}
    {dialog?.kind === 'delete' && <Modal open title={label('deleteTask')} onClose={() => {if (!busy) setDialog(null);}}>
      <p>{t('copilot.automation.deleteConfirm', {name: dialog.task.config.name})}</p>
      {editError && <p role="alert" className={styles.error}>{errorText(editError)}</p>}
      <div className={buttons.actions}>
        <button type="button" className={buttons.secondaryButton} disabled={busy} onClick={() => setDialog(null)}>{t('modals.common.cancel')}</button>
        <button type="button" className={buttons.dangerButton} disabled={busy} onClick={() => void changeTask(dialog.task, true)}>{label('delete')}</button>
      </div>
    </Modal>}
  </section>;
}

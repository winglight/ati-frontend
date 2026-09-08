import { useEffect, useMemo, useRef, useState } from 'react';
import Modal from '@components/modals/Modal';
import {
  controlScreenerRuntime,
  fetchScreenerCandidates,
  fetchScreenerCapability,
  fetchScreenerDefinition,
  fetchScreenerLogs,
  updateScreenerDefinition
} from '@services/screenersApi';
import { addWatchlistItem, fetchWatchlist } from '@services/watchlistApi';
import { createSpecDeployment, fetchSpecPackages, type SpecPackageSummary } from '@services/specApi';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { addToast } from '@store/slices/toastSlice';
import { useTranslation } from '@i18n';
import type { WatchlistGroup } from '@features/dashboard/types';
import type {
  ScreenerCapabilityProfile,
  ScreenerDefinition,
  ScreenerSummaryItem
} from '../types';
import { formatScreenerError } from '../errors';
import ScreenerWizard, { type ScreenerWizardHandle } from './ScreenerWizard';
import CandidateDateNavigator from './CandidateDateNavigator';
import ScreenerResultsTable from './ScreenerResultsTable';
import TraceTable from './TraceTable';
import styles from './screeners.module.css';
import { zonedLocalDateTimeToUtc } from '../formatBrowserDateTime';

export type ScreenerDetailTab = 'overview' | 'results' | 'logs' | 'configuration' | 'actions';
type Tab = ScreenerDetailTab;
const TAB_KEYS: Tab[] = ['overview', 'results', 'logs', 'configuration', 'actions'];
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const resultFieldKey = (key: string): string => ({
  priceAbove: 'price',
  priceBelow: 'price',
  volumeAbove: 'volume',
  volumeBelow: 'volume',
  floatSharesAbove: 'float_shares',
  floatSharesBelow: 'float_shares'
}[key] ?? key);
const fieldLabel = (key: string): string => key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ');

const formatCycleTime = (value: unknown, timezone: string): string => {
  if (!value) return '—';
  const raw = String(value);
  const date = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(raw) ? raw : `${raw}Z`);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: timezone
  }).format(date);
};

interface Props {
  item: ScreenerSummaryItem | null;
  createMode?: boolean;
  initialTab?: ScreenerDetailTab;
  onClose: () => void;
  onChanged: () => void;
}

export default function ScreenerDetailModal({ item, createMode, initialTab, onClose, onChanged }: Props) {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const itemId = item?.definition.id ?? null;
  const itemTimezone = item?.definition.timezone ?? 'America/New_York';
  const tabs: Array<[Tab, string]> = TAB_KEYS.map((key) => [key, t(`screeners.detail.tabs.${key}`)]);
  const [tab, setTab] = useState<Tab>(createMode ? 'configuration' : initialTab ?? 'overview');
  const [definition, setDefinition] = useState<ScreenerDefinition | null>(null);
  const [capability, setCapability] = useState<ScreenerCapabilityProfile | null>(null);
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [candidateTotal, setCandidateTotal] = useState(0);
  const [cycleCount, setCycleCount] = useState(0);
  const [candidateCycleId, setCandidateCycleId] = useState<string | null>(null);
  const [candidateCycleAt, setCandidateCycleAt] = useState<string | null>(null);
  const [previousCycleId, setPreviousCycleId] = useState<string | null>(null);
  const [nextCycleId, setNextCycleId] = useState<string | null>(null);
  const [candidateDate, setCandidateDate] = useState<string | null>(null);
  const [previousTradingDate, setPreviousTradingDate] = useState<string | null>(null);
  const [nextTradingDate, setNextTradingDate] = useState<string | null>(null);
  const [candidateTimezone, setCandidateTimezone] = useState('America/New_York');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [selectedSymbol, setSelectedSymbol] = useState('');
  const [watchlistGroups, setWatchlistGroups] = useState<WatchlistGroup[]>([]);
  const [watchlistGroupId, setWatchlistGroupId] = useState('');
  const [specPackages, setSpecPackages] = useState<SpecPackageSummary[]>([]);
  const [specPackageId, setSpecPackageId] = useState(0);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [candidateAction, setCandidateAction] = useState<'watch' | 'trade' | null>(null);
  const [oneShotDeadline, setOneShotDeadline] = useState('');
  const token = useAppSelector((state) => state.auth.token);
  const recentRuntimeEvents = useAppSelector((state) => itemId ? state.screeners.recentEventsById[itemId] ?? [] : []);
  const requestControllers = useRef(new Set<AbortController>());
  const handledRuntimeEvent = useRef<Record<string, unknown> | undefined>(recentRuntimeEvents[0]);
  const wizardRef = useRef<ScreenerWizardHandle | null>(null);
  const [wizardSaveState, setWizardSaveState] = useState({ canSave: false, busy: false });

  useEffect(() => () => {
    requestControllers.current.forEach((controller) => controller.abort());
    requestControllers.current.clear();
  }, []);

  useEffect(() => {
    if (!itemId || createMode) return;
    const controller = new AbortController();
    setLoading(true);
    void fetchScreenerDefinition(itemId, controller.signal)
      .then(setDefinition)
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [createMode, itemId]);

  useEffect(() => {
    if (tab !== 'configuration' || capability) return;
    const controller = new AbortController();
    setLoading(true);
    void fetchScreenerCapability(controller.signal)
      .then(setCapability)
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [capability, tab]);

  useEffect(() => {
    if (!itemId || (tab !== 'results' && tab !== 'logs')) return;
    const controller = new AbortController();
    setLoading(true);
    setItems([]);
    setOffset(0);
    const request = tab === 'logs'
      ? fetchScreenerLogs(itemId, 0, 50, controller.signal)
      : fetchScreenerCandidates(itemId, { offset: 0, limit: 10, lifecycle: 'WATCHING', signal: controller.signal });
    void request
      .then((page) => {
        setItems(page.items);
        setOffset(tab === 'logs' ? page.items.length : 0);
        setTotal(page.total ?? page.items.length);
        setCandidateTotal(page.candidateCount ?? page.items.length);
        setHasMore(page.hasMore ?? (typeof page.total === 'number' && page.items.length < page.total));
        if (tab === 'results') {
          setCandidateDate(page.sessionDate ?? null);
          setPreviousTradingDate(page.previousTradingDate ?? null);
          setNextTradingDate(page.nextTradingDate ?? null);
          setCandidateTimezone(page.timezone ?? itemTimezone);
          setCycleCount(page.cycleCount ?? 0);
          setCandidateCycleId(page.cycleId ?? null);
          setCandidateCycleAt(page.cycleAt ?? null);
          setPreviousCycleId(page.previousCycleId ?? null);
          setNextCycleId(page.nextCycleId ?? null);
        }
      })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [itemId, itemTimezone, tab]);

  useEffect(() => {
    const event = recentRuntimeEvents[0];
    if (!event || handledRuntimeEvent.current === event) return;
    handledRuntimeEvent.current = event;
    if (tab !== 'results' || offset !== 0 || !candidateCycleId) return;
    if (String(event.eventType ?? '') !== 'screener.runtime.trace') return;
    const payload = record(event.payload);
    if (String(payload.stage ?? '') !== 'RESULTS') return;
    const input = record(payload.input);
    if (String(input.cycleId ?? '') !== candidateCycleId) return;
    const output = record(payload.output);
    const symbolKey = String(payload.symbolKey ?? '');
    if (!symbolKey) return;
    const lifecycle = String(payload.status ?? '');
    const alreadyVisible = items.some((candidate) => String(candidate.symbol_key ?? '') === symbolKey);
    if (lifecycle === 'WATCHING' && !alreadyVisible) {
      setCandidateTotal((current) => current + 1);
      setTotal((current) => current + 1);
    } else if (lifecycle !== 'WATCHING' && alreadyVisible) {
      setCandidateTotal((current) => Math.max(0, current - 1));
      setTotal((current) => Math.max(0, current - 1));
    }
    setItems((current) => {
      const existingIndex = current.findIndex((candidate) => String(candidate.symbol_key ?? '') === symbolKey);
      if (lifecycle !== 'WATCHING') {
        return existingIndex < 0 ? current : current.filter((_, index) => index !== existingIndex);
      }
      const next = {
        cycle_id: input.cycleId,
        cycle_at: input.cycleAt,
        rank: input.rank,
        symbol_key: symbolKey,
        symbol: output.symbol ?? symbolKey,
        lifecycle,
        fields: record(output.fields),
        supplemental_fields_ready: output.supplementalFieldsReady !== false
      };
      const merged = existingIndex < 0
        ? [...current, next]
        : current.map((candidate, index) => index === existingIndex ? { ...candidate, ...next } : candidate);
      return merged
        .sort((left, right) => Number(left.rank ?? 0) - Number(right.rank ?? 0))
        .slice(0, 10);
    });
  }, [candidateCycleId, items, offset, recentRuntimeEvents, tab]);

  useEffect(() => {
    if ((tab !== 'actions' && candidateAction === null) || !token) return;
    const controller = new AbortController();
    setLoading(true);
    const needsWatchlist = tab === 'actions' || candidateAction === 'watch';
    const needsPackages = tab === 'actions' || candidateAction === 'trade';
    void Promise.all([
      needsWatchlist ? fetchWatchlist(token) : Promise.resolve(null),
      needsPackages ? fetchSpecPackages(token) : Promise.resolve(null)
    ])
      .then(([groups, packages]) => {
        if (groups) {
          setWatchlistGroups(groups);
          setWatchlistGroupId((current) => current || groups[0]?.id || '');
        }
        if (packages) {
          const published = packages.filter((pkg) => pkg.lifecycleStatus === 'published' && pkg.latestVersionId);
          setSpecPackages(published);
          setSpecPackageId((current) => current || published[0]?.id || 0);
        }
      })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_action_options_failed'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [candidateAction, tab, token]);

  const openCandidateAction = (kind: 'watch' | 'trade', symbol: string) => {
    setSelectedSymbol(symbol);
    setCandidateAction(kind);
    setActionMessage(null);
  };

  const requestClose = () => {
    if (dirty && !window.confirm(t('screeners.wizard.discardConfirm'))) return;
    onClose();
  };

  const loadMore = async () => {
    if (!item || loading || tab !== 'logs') return;
    const controller = new AbortController();
    requestControllers.current.add(controller);
    setLoading(true);
    try {
      const page = await fetchScreenerLogs(item.definition.id, offset, 50, controller.signal);
      setItems((current) => [...current, ...page.items]);
      setOffset((current) => current + page.items.length);
      setHasMore(page.hasMore ?? (typeof page.total === 'number' && offset + page.items.length < page.total));
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed');
    } finally {
      requestControllers.current.delete(controller);
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const loadCandidatePage = async (
    nextOffset: number,
    targetDate: string | null = candidateDate,
    targetCycleId: string | null = candidateCycleId
  ) => {
    if (!item || loading || nextOffset < 0 || (nextOffset > 0 && nextOffset >= total)) return;
    const controller = new AbortController();
    requestControllers.current.add(controller);
    setLoading(true);
    try {
      const page = await fetchScreenerCandidates(item.definition.id, {
        offset: nextOffset,
        limit: 10,
        lifecycle: 'WATCHING',
        signal: controller.signal,
        sessionDate: targetDate,
        cycleId: targetCycleId
      });
      setItems(page.items);
      setOffset(nextOffset);
      setTotal(page.total ?? page.items.length);
      setCandidateTotal(page.candidateCount ?? page.items.length);
      setHasMore(page.hasMore ?? nextOffset + 10 < (page.total ?? 0));
      setCandidateDate(page.sessionDate ?? targetDate);
      setPreviousTradingDate(page.previousTradingDate ?? null);
      setNextTradingDate(page.nextTradingDate ?? null);
      setCandidateTimezone(page.timezone ?? item.definition.timezone ?? 'America/New_York');
      setCycleCount(page.cycleCount ?? 0);
      setCandidateCycleId(page.cycleId ?? null);
      setCandidateCycleAt(page.cycleAt ?? null);
      setPreviousCycleId(page.previousCycleId ?? null);
      setNextCycleId(page.nextCycleId ?? null);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed');
    } finally {
      requestControllers.current.delete(controller);
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const selectCandidateDate = (date: string) => {
    setOffset(0);
    setCandidateDate(date);
    void loadCandidatePage(0, date, null);
  };

  const selectCandidateCycle = (cycleId: string) => {
    setOffset(0);
    void loadCandidatePage(0, candidateDate, cycleId);
  };

  const setTelegramNotification = async (enabled: boolean) => {
    if (!definition) return;
    setLoading(true);
    setError(null);
    try {
      const saved = await updateScreenerDefinition({
        ...definition,
        actions: { ...definition.actions, browserNotification: true, telegramNotification: enabled }
      } as ScreenerDefinition);
      setDefinition(saved);
      setActionMessage(t(enabled ? 'screeners.detail.telegramAdded' : 'screeners.detail.telegramRemoved'));
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'screeners_request_failed');
    } finally {
      setLoading(false);
    }
  };

  const addSelectedToWatchlist = async () => {
    if (!token || !selectedSymbol || !watchlistGroupId) return;
    setLoading(true);
    setError(null);
    try {
      const groups = await addWatchlistItem(token, watchlistGroupId, selectedSymbol);
      setWatchlistGroups(groups);
      setActionMessage(t('screeners.detail.watchlistAdded', { symbol: selectedSymbol }));
      setCandidateAction(null);
      dispatch(addToast({ message: t('screeners.detail.watchlistAdded', { symbol: selectedSymbol }), variant: 'success' }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'screeners_watchlist_add_failed');
    } finally {
      setLoading(false);
    }
  };

  const createSelectedDeployment = async () => {
    if (!token || !selectedSymbol || !specPackageId) return;
    const pkg = specPackages.find((item) => item.id === specPackageId);
    if (!pkg?.latestVersionId) return;
    setLoading(true);
    setError(null);
    try {
      const deployment = await createSpecDeployment(token, {
        packageId: pkg.id,
        versionId: pkg.latestVersionId,
        runtimeProfileKey: 'strategy-spec-service-default',
        symbolOverride: selectedSymbol,
        runtimeOverride: { _screenerSource: { screenerId: definition?.id, source: 'manual-result-selection' } }
      });
      setActionMessage(t('screeners.detail.deploymentCreated', { symbol: selectedSymbol, deployment: deployment.deploymentId }));
      setCandidateAction(null);
      dispatch(addToast({ message: t('screeners.detail.deploymentCreated', { symbol: selectedSymbol, deployment: deployment.deploymentId }), variant: 'success' }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'screeners_deployment_create_failed');
    } finally {
      setLoading(false);
    }
  };

  const createOneShotDeployment = async () => {
    if (!token || !definition || !specPackageId) return;
    const pkg = specPackages.find((candidate) => candidate.id === specPackageId);
    if (!pkg?.latestVersionId) return;
    setLoading(true);
    setError(null);
    try {
      const deployment = await createSpecDeployment(token, {
        packageId: pkg.id,
        versionId: pkg.latestVersionId,
        runtimeProfileKey: 'strategy-spec-service-default',
        deploymentType: 'SCREENER_ONE_SHOT',
        screenerBinding: {
          screenerId: definition.id,
          screenerRevision: definition.revision,
          selectionPolicy: 'FIRST_QUALIFIED',
          deadlineAt: oneShotDeadline
            ? zonedLocalDateTimeToUtc(oneShotDeadline, displayTimezone)
            : null
        }
      });
      dispatch(addToast({ message: t('screeners.detail.oneShotCreated', { deployment: deployment.deploymentId }), variant: 'success' }));
      setActionMessage(t('screeners.detail.oneShotCreated', { deployment: deployment.deploymentId }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'screeners_one_shot_create_failed');
    } finally {
      setLoading(false);
    }
  };

  const runtimeState = String(item?.runtime?.state ?? 'STOPPED').toUpperCase();
  const runtimeCommands: Array<'start' | 'pause' | 'resume' | 'stop'> = runtimeState === 'RUNNING'
    ? ['pause', 'stop']
    : runtimeState === 'PAUSED'
      ? ['resume', 'stop']
      : ['PREPARING', 'DEGRADED', 'RECOVERING'].includes(runtimeState)
        ? ['pause', 'stop']
        : runtimeState === 'ADAPTER_UNAVAILABLE'
        ? ['stop']
        : ['start'];
  const scheduleWarning = (() => {
    if (!definition) return false;
    const timezone = String(definition.runtime.timezone ?? 'America/New_York');
    const start = String(definition.runtime.sessionStart ?? '07:30');
    const end = String(definition.runtime.sessionEnd ?? '11:00');
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
    const now = `${parts.find((part) => part.type === 'hour')?.value ?? '00'}:${parts.find((part) => part.type === 'minute')?.value ?? '00'}`;
    return now < start || now > end;
  })();

  const control = async (command: 'start' | 'pause' | 'resume' | 'stop') => {
    if (!item) return;
    const controller = new AbortController();
    requestControllers.current.add(controller);
    setLoading(true);
    setError(null);
    try {
      await controlScreenerRuntime(item.definition.id, command, token, controller.signal);
      onChanged();
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed');
    } finally {
      requestControllers.current.delete(controller);
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const saveConfiguration = async () => {
    await wizardRef.current?.save();
  };

  const configuredTimezone = definition?.runtime.timezone;
  const displayTimezone = typeof configuredTimezone === 'string'
    ? configuredTimezone
    : item?.definition.timezone ?? candidateTimezone;
  const latestCycle = record(item?.runtime?.summary?.lastCycleResult);
  const overviewItems = Array.isArray(latestCycle.symbols)
    ? latestCycle.symbols.map((value, index) => ({
        ...record(value),
        cycle_id: latestCycle.cycleId ?? 'latest',
        cycle_at: latestCycle.cycleAt,
        rank: record(value).rank ?? index + 1
      }))
    : [];
  const overviewError = latestCycle.error ?? item?.runtime?.summary?.lastError;
  const candidateColumns = useMemo(() => {
    const base = [
      { key: 'price', label: t('screeners.preview.columns.price') },
      { key: 'bid', label: t('screeners.preview.columns.bid') },
      { key: 'ask', label: t('screeners.preview.columns.ask') },
      { key: 'volume', label: t('screeners.preview.columns.volume') },
      { key: 'change_pct', label: t('screeners.preview.columns.change') },
      { key: 'high_of_day', label: t('screeners.preview.columns.highOfDay') },
      { key: 'sector', label: t('screeners.table.sector') },
      { key: 'industry', label: t('screeners.table.industry') }
    ];
    if (!definition) return base;
    const customNames = new Map(
      definition.customFields.map((field) => [String(field.key), String(field.name ?? field.key)])
    );
    const configuredKeys = [
      ...definition.discoverySources.flatMap((source) => Object.keys(record(source.parameters))),
      ...definition.filters.map((filter) => String(filter.fieldKey ?? ''))
    ].map(resultFieldKey).filter(Boolean);
    const configured = configuredKeys.map((key) => ({
      key,
      label: key === 'float_shares'
        ? t('screeners.table.floatShares')
        : customNames.get(key) ?? fieldLabel(key)
    }));
    return [...base, ...configured.filter((column, index) => (
      !base.some((item) => item.key === column.key)
      && configured.findIndex((item) => item.key === column.key) === index
    ))];
  }, [definition, t]);

  return (
    <Modal
      open
      title={createMode ? t('screeners.detail.createTitle') : item?.definition.name ?? t('screeners.detail.title')}
      size="xl"
      onClose={requestClose}
      headerActions={!createMode && tab === 'configuration' ? (
        <button type="button" className={styles.headerSaveButton} disabled={!wizardSaveState.canSave} onClick={() => void saveConfiguration()}>
          {wizardSaveState.busy ? t('screeners.wizard.saving') : t('screeners.wizard.save')}
        </button>
      ) : null}
    >
      <nav className={styles.modalTabs} aria-label={t('screeners.detail.title')}>
        {tabs.filter(([key]) => !createMode || key === 'configuration').map(([key, label]) => (
          <button type="button" key={key} className={tab === key ? styles.tabActive : undefined} onClick={() => setTab(key)}>{label}</button>
        ))}
      </nav>
      {error ? <div className={styles.error} role="alert">{formatScreenerError(error, t)}</div> : null}
      {tab === 'overview' ? (
        <div className={styles.overviewGrid}>
          <section><small>{t('screeners.detail.status')}</small><strong>{item?.runtime?.state ?? 'STOPPED'}</strong></section>
          <section><small>{t('screeners.detail.revision')}</small><strong>{definition?.revision ?? item?.definition.revision ?? '—'}</strong></section>
          <div className={styles.overviewContent}>
            <h3>{overviewItems.length || overviewError ? t('screeners.detail.latestCycle') : t('screeners.detail.runPlan')}</h3>
            {overviewItems.length ? <ScreenerResultsTable items={overviewItems} empty={t('screeners.detail.resultsEmpty')} timezone={displayTimezone} /> : overviewError ? (
              <TraceTable items={[{ occurred_at: latestCycle.cycleAt, stage_key: 'RESULTS', error: overviewError }]} empty={t('screeners.detail.logsEmpty')} timezone={displayTimezone} />
            ) : definition ? (
              <dl className={styles.runPlan}>
                <div><dt>{t('screeners.detail.schedule')}</dt><dd>{String(definition.runtime.sessionStart ?? '—')}–{String(definition.runtime.sessionEnd ?? '—')} · {String(definition.runtime.timezone ?? '—')}</dd></div>
                <div><dt>{t('screeners.wizard.primaryScanCode')}</dt><dd>{String(definition.discoverySources[0]?.catalogKey ?? '—')}</dd></div>
                <div><dt>{t('screeners.wizard.filterConditions')}</dt><dd>{t('screeners.detail.conditionCount', { count: definition.filters.length })}</dd></div>
                <div><dt>{t('screeners.wizard.steps.detector')}</dt><dd>{String(definition.detector?.type ?? '—')}</dd></div>
              </dl>
            ) : <div className={styles.empty}>{t('screeners.detail.loading')}</div>}
            <div className={styles.runtimeControls}>
              <strong>{t('screeners.detail.runtimeControls')}</strong>
              {scheduleWarning ? <p className={styles.scheduleWarning}>{t('screeners.detail.outsideSchedule')}</p> : null}
              <div>{runtimeCommands.map((command) => <button type="button" key={command} disabled={loading} onClick={() => void control(command)}>{t(`screeners.detail.${command}`)}</button>)}</div>
            </div>
          </div>
        </div>
      ) : null}
      {tab === 'results' ? <section className={styles.candidatesPanel}>
        <div className={styles.candidatesToolbar}>
          <CandidateDateNavigator
            screenerId={item?.definition.id ?? ''}
            selectedDate={candidateDate}
            previousTradingDate={previousTradingDate}
            nextTradingDate={nextTradingDate}
            disabled={loading || !item}
            onSelect={selectCandidateDate}
          />
          <div className={styles.candidatesSummary}>{t('screeners.detail.cycleAndCandidateTotal', { cycles: cycleCount, count: candidateTotal })}</div>
          <div className={styles.cycleNavigator}>
            <button type="button" className={styles.dateArrow} aria-label={t('screeners.detail.previousCycle')} disabled={loading || !previousCycleId} onClick={() => previousCycleId && selectCandidateCycle(previousCycleId)}>‹</button>
            <strong>{formatCycleTime(candidateCycleAt, displayTimezone)}</strong>
            <button type="button" className={styles.dateArrow} aria-label={t('screeners.detail.nextCycle')} disabled={loading || !nextCycleId} onClick={() => nextCycleId && selectCandidateCycle(nextCycleId)}>›</button>
          </div>
        </div>
        <ScreenerResultsTable items={items} empty={loading ? t('screeners.detail.loading') : t('screeners.detail.resultsEmpty')} selectedSymbol={selectedSymbol} onSelect={setSelectedSymbol} onWatch={(symbol) => openCandidateAction('watch', symbol)} onTrade={(symbol) => openCandidateAction('trade', symbol)} timezone={displayTimezone} showCycleHeader={false} columns={candidateColumns} matchPreviewColumns />
        <div className={styles.pagination}><button type="button" className={styles.secondaryButton} disabled={loading || offset <= 0} onClick={() => void loadCandidatePage(Math.max(0, offset - 10))}>{t('screeners.detail.previousPage')}</button><span>{t('screeners.detail.pageOf', { page: total ? Math.floor(offset / 10) + 1 : 0, pages: Math.ceil(total / 10) })}</span><button type="button" className={styles.secondaryButton} disabled={loading || !hasMore} onClick={() => void loadCandidatePage(offset + 10)}>{t('screeners.detail.nextPage')}</button></div>
      </section> : null}
      {tab === 'logs' ? <><TraceTable items={items} empty={loading ? t('screeners.detail.loading') : t('screeners.detail.logsEmpty')} timezone={displayTimezone} />{hasMore ? <button type="button" className={styles.loadMore} disabled={loading} onClick={() => void loadMore()}>{t('screeners.detail.loadMore')}</button> : null}</> : null}
      {tab === 'configuration' ? capability && (createMode || definition) ? (
        createMode && !capability.v1StartAllowed ? (
          <section className={styles.unsupportedAdapter} role="alert">
            <strong>{t('screeners.detail.unsupportedTitle')}</strong>
            <p>{t('screeners.detail.unsupportedBody', { adapter: `${capability.adapter.displayName} (${capability.adapter.id})` })}</p>
            <button type="button" onClick={onClose}>{t('screeners.detail.unsupportedAction')}</button>
          </section>
        ) : (
          <ScreenerWizard ref={wizardRef} editing={!createMode} capability={capability} definition={definition} onDirtyChange={setDirty} onSaveStateChange={setWizardSaveState} onSaved={(saved) => {
            setDefinition(saved);
            setDirty(false);
            dispatch(addToast({ message: t('screeners.wizard.saved', { revision: saved.revision }), variant: 'success' }));
            onChanged();
            onClose();
          }} />
        )
      ) : <div className={styles.empty}>{loading ? t('screeners.detail.capabilityLoading') : t('screeners.detail.capabilityUnavailable')}</div> : null}
      {tab === 'actions' ? (
        <div className={styles.actionPanel}>
          <section className={styles.actionCard}>
            <strong>{t('screeners.detail.notification')}</strong>
            <label><input type="checkbox" checked readOnly disabled /> {t('screeners.detail.browserFixed')}</label>
            <label><input type="checkbox" checked={Boolean(definition?.actions.telegramNotification)} disabled={loading || !definition} onChange={(event) => void setTelegramNotification(event.target.checked)} /> {t('screeners.detail.telegram')}</label>
          </section>
          <section className={styles.actionCard}>
            <strong>{t('screeners.detail.automation')}</strong>
            <p>{t('screeners.detail.automationHint')}</p>
            <div className={styles.oneShotControls}>
              <select aria-label={t('screeners.detail.selectStrategy')} value={specPackageId} onChange={(event) => setSpecPackageId(Number(event.target.value))}><option value={0}>{t('screeners.detail.selectStrategy')}</option>{specPackages.map((pkg) => <option key={pkg.id} value={pkg.id}>{pkg.name} · {pkg.latestVersionLabel}</option>)}</select>
              <input aria-label={t('screeners.detail.oneShotDeadlineTimezone', { timezone: displayTimezone })} title={t('screeners.detail.oneShotDeadlineTimezone', { timezone: displayTimezone })} type="datetime-local" value={oneShotDeadline} onChange={(event) => setOneShotDeadline(event.target.value)} />
              <button type="button" className={styles.primaryButton} disabled={loading || !specPackageId || !definition} onClick={() => void createOneShotDeployment()}>{t('screeners.detail.armOneShot')}</button>
            </div>
          </section>
          {actionMessage ? <div className={styles.success}>{actionMessage}</div> : null}
        </div>
      ) : null}
      {candidateAction ? (
        <Modal open title={`${selectedSymbol} · ${t(`screeners.detail.${candidateAction}`)}`} size="md" onClose={() => setCandidateAction(null)}>
          <div className={styles.candidateActionModal}>
            {candidateAction === 'watch' ? (
              <label className={styles.fieldLabel}><span>{t('screeners.detail.selectWatchlist')}</span><select value={watchlistGroupId} onChange={(event) => setWatchlistGroupId(event.target.value)}><option value="">{t('screeners.detail.selectWatchlist')}</option>{watchlistGroups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
            ) : (
              <label className={styles.fieldLabel}><span>{t('screeners.detail.selectStrategy')}</span><select value={specPackageId} onChange={(event) => setSpecPackageId(Number(event.target.value))}><option value={0}>{t('screeners.detail.selectStrategy')}</option>{specPackages.map((pkg) => <option key={pkg.id} value={pkg.id}>{pkg.name} · {pkg.latestVersionLabel}</option>)}</select></label>
            )}
            <div className={styles.modalActionRow}><button type="button" className={styles.secondaryButton} onClick={() => setCandidateAction(null)}>{t('modals.common.cancel')}</button><button type="button" className={styles.primaryButton} disabled={loading || (candidateAction === 'watch' ? !watchlistGroupId : !specPackageId)} onClick={() => void (candidateAction === 'watch' ? addSelectedToWatchlist() : createSelectedDeployment())}>{t('modals.common.save')}</button></div>
          </div>
        </Modal>
      ) : null}
    </Modal>
  );
}

import { useEffect, useRef, useState } from 'react';
import Modal from '@components/modals/Modal';
import {
  controlScreenerRuntime,
  fetchScreenerCandidates,
  fetchScreenerCapability,
  fetchScreenerDefinition,
  fetchScreenerEvents,
  updateScreenerDefinition
} from '@services/screenersApi';
import { addWatchlistItem, fetchWatchlist } from '@services/watchlistApi';
import { createSpecDeployment, fetchSpecPackages, type SpecPackageSummary } from '@services/specApi';
import { useAppSelector } from '@store/hooks';
import { useTranslation } from '@i18n';
import type { WatchlistGroup } from '@features/dashboard/types';
import type {
  ScreenerCapabilityProfile,
  ScreenerDefinition,
  ScreenerSummaryItem
} from '../types';
import ScreenerWizard from './ScreenerWizard';
import ScreenerResultsTable from './ScreenerResultsTable';
import TraceTable from './TraceTable';
import styles from './screeners.module.css';

type Tab = 'overview' | 'results' | 'logs' | 'configuration' | 'actions';
const TAB_KEYS: Tab[] = ['overview', 'results', 'logs', 'configuration', 'actions'];

interface Props {
  item: ScreenerSummaryItem | null;
  createMode?: boolean;
  onClose: () => void;
  onChanged: () => void;
}

export default function ScreenerDetailModal({ item, createMode, onClose, onChanged }: Props) {
  const { t } = useTranslation();
  const tabs: Array<[Tab, string]> = TAB_KEYS.map((key) => [key, t(`screeners.detail.tabs.${key}`)]);
  const [tab, setTab] = useState<Tab>(createMode ? 'configuration' : 'overview');
  const [definition, setDefinition] = useState<ScreenerDefinition | null>(null);
  const [capability, setCapability] = useState<ScreenerCapabilityProfile | null>(null);
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [selectedSymbol, setSelectedSymbol] = useState('');
  const [watchlistGroups, setWatchlistGroups] = useState<WatchlistGroup[]>([]);
  const [watchlistGroupId, setWatchlistGroupId] = useState('');
  const [specPackages, setSpecPackages] = useState<SpecPackageSummary[]>([]);
  const [specPackageId, setSpecPackageId] = useState(0);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const token = useAppSelector((state) => state.auth.token);
  const requestControllers = useRef(new Set<AbortController>());

  useEffect(() => () => {
    requestControllers.current.forEach((controller) => controller.abort());
    requestControllers.current.clear();
  }, []);

  useEffect(() => {
    if (!item || createMode) return;
    const controller = new AbortController();
    setLoading(true);
    void fetchScreenerDefinition(item.definition.id, controller.signal)
      .then(setDefinition)
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [createMode, item]);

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
    if (!item || (tab !== 'results' && tab !== 'logs' && tab !== 'actions')) return;
    const controller = new AbortController();
    setLoading(true);
    setItems([]);
    setOffset(0);
    const loader = tab === 'logs' ? fetchScreenerEvents : fetchScreenerCandidates;
    void loader(item.definition.id, 0, 50, controller.signal)
      .then((page) => {
        setItems(page.items);
        setOffset(page.items.length);
        setHasMore(page.hasMore ?? (typeof page.total === 'number' && page.items.length < page.total));
      })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [item, tab]);

  useEffect(() => {
    if (tab !== 'actions' || !token) return;
    const controller = new AbortController();
    setLoading(true);
    void Promise.all([fetchWatchlist(token), fetchSpecPackages(token)])
      .then(([groups, packages]) => {
        setWatchlistGroups(groups);
        setWatchlistGroupId((current) => current || groups[0]?.id || '');
        const published = packages.filter((pkg) => pkg.lifecycleStatus === 'published' && pkg.latestVersionId);
        setSpecPackages(published);
        setSpecPackageId((current) => current || published[0]?.id || 0);
      })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_action_options_failed'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [tab, token]);

  const requestClose = () => {
    if (dirty && !window.confirm(t('screeners.wizard.discardConfirm'))) return;
    onClose();
  };

  const loadMore = async () => {
    if (!item || loading) return;
    const controller = new AbortController();
    requestControllers.current.add(controller);
    setLoading(true);
    const loader = tab === 'logs' ? fetchScreenerEvents : fetchScreenerCandidates;
    try {
      const page = await loader(item.definition.id, offset, 50, controller.signal);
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
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'screeners_deployment_create_failed');
    } finally {
      setLoading(false);
    }
  };

  const control = async (command: 'start' | 'pause' | 'resume' | 'stop') => {
    if (!item) return;
    const controller = new AbortController();
    requestControllers.current.add(controller);
    setLoading(true);
    setError(null);
    try {
      await controlScreenerRuntime(item.definition.id, command, controller.signal);
      onChanged();
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed');
    } finally {
      requestControllers.current.delete(controller);
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  return (
    <Modal open title={createMode ? t('screeners.detail.createTitle') : item?.definition.name ?? t('screeners.detail.title')} size="xl" onClose={requestClose}>
      <nav className={styles.modalTabs} aria-label={t('screeners.detail.title')}>
        {tabs.filter(([key]) => !createMode || key === 'configuration').map(([key, label]) => (
          <button type="button" key={key} className={tab === key ? styles.tabActive : undefined} onClick={() => setTab(key)}>{label}</button>
        ))}
      </nav>
      {error ? <div className={styles.error} role="alert">{error}</div> : null}
      {tab === 'overview' ? (
        <div className={styles.overviewGrid}>
          <section><small>{t('screeners.detail.status')}</small><strong>{item?.runtime?.state ?? 'STOPPED'}</strong></section>
          <section><small>{t('screeners.detail.adapterBinding')}</small><strong>{definition?.adapterBinding.adapterId ?? '—'}</strong><span>{definition?.adapterBinding.bindingId ?? '—'}</span></section>
          <section><small>{t('screeners.detail.discoveryCombination')}</small><strong>{t('screeners.detail.intersection')}</strong></section>
          <section><small>{t('screeners.detail.revision')}</small><strong>{definition?.revision ?? item?.definition.revision ?? '—'}</strong></section>
          <pre className={styles.summaryJson}>{JSON.stringify(item?.runtime?.summary ?? {}, null, 2)}</pre>
        </div>
      ) : null}
      {tab === 'results' ? <><ScreenerResultsTable items={items} empty={loading ? t('screeners.detail.loading') : t('screeners.detail.resultsEmpty')} selectedSymbol={selectedSymbol} onSelect={setSelectedSymbol} />{hasMore ? <button type="button" className={styles.loadMore} disabled={loading} onClick={() => void loadMore()}>{t('screeners.detail.loadMore')}</button> : null}</> : null}
      {tab === 'logs' ? <><p className={styles.retentionHint}>{t('screeners.detail.retention')}</p><TraceTable items={items} empty={loading ? t('screeners.detail.loading') : t('screeners.detail.logsEmpty')} />{hasMore ? <button type="button" className={styles.loadMore} disabled={loading} onClick={() => void loadMore()}>{t('screeners.detail.loadMore')}</button> : null}</> : null}
      {tab === 'configuration' ? capability && (createMode || definition) ? (
        createMode && !capability.v1StartAllowed ? (
          <section className={styles.unsupportedAdapter} role="alert">
            <strong>{t('screeners.detail.unsupportedTitle')}</strong>
            <p>{t('screeners.detail.unsupportedBody', { adapter: `${capability.adapter.displayName} (${capability.adapter.id})` })}</p>
            <button type="button" onClick={onClose}>{t('screeners.detail.unsupportedAction')}</button>
          </section>
        ) : (
          <ScreenerWizard capability={capability} definition={definition} onDirtyChange={setDirty} onSaved={(saved) => { setDefinition(saved); onChanged(); }} />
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
            <strong>{t('screeners.detail.resultActions')}</strong>
            <label className={styles.fieldLabel}><span>{t('screeners.detail.candidateSymbol')}</span><select value={selectedSymbol} onChange={(event) => setSelectedSymbol(event.target.value)}><option value="">{t('screeners.detail.select')}</option>{items.map((candidate) => <option key={String(candidate.symbol_key ?? candidate.symbol)} value={String(candidate.symbol ?? '')}>{String(candidate.symbol ?? candidate.symbol_key ?? '')}</option>)}</select></label>
            <div className={styles.inlineAction}>
              <select value={watchlistGroupId} onChange={(event) => setWatchlistGroupId(event.target.value)}><option value="">{t('screeners.detail.selectWatchlist')}</option>{watchlistGroups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select>
              <button type="button" disabled={loading || !selectedSymbol || !watchlistGroupId} onClick={() => void addSelectedToWatchlist()}>{t('screeners.detail.addWatchlist')}</button>
            </div>
            <div className={styles.inlineAction}>
              <select value={specPackageId} onChange={(event) => setSpecPackageId(Number(event.target.value))}><option value={0}>{t('screeners.detail.selectStrategy')}</option>{specPackages.map((pkg) => <option key={pkg.id} value={pkg.id}>{pkg.name} · {pkg.latestVersionLabel}</option>)}</select>
              <button type="button" disabled={loading || !selectedSymbol || !specPackageId} onClick={() => void createSelectedDeployment()}>{t('screeners.detail.createDeployment')}</button>
            </div>
            <small>{t('screeners.detail.manualDeploymentHint')}</small>
          </section>
          <section className={styles.actionCard}>
            <strong>{t('screeners.detail.automation')}</strong>
            <p>{t('screeners.detail.automationDesignPending')}</p>
          </section>
          {actionMessage ? <div className={styles.success}>{actionMessage}</div> : null}
          <strong>{t('screeners.detail.runtimeControls')}</strong>
          <div><button type="button" disabled={loading} onClick={() => void control('start')}>{t('screeners.detail.start')}</button><button type="button" disabled={loading} onClick={() => void control('pause')}>{t('screeners.detail.pause')}</button><button type="button" disabled={loading} onClick={() => void control('resume')}>{t('screeners.detail.resume')}</button><button type="button" disabled={loading} onClick={() => void control('stop')}>{t('screeners.detail.stop')}</button></div>
        </div>
      ) : null}
    </Modal>
  );
}

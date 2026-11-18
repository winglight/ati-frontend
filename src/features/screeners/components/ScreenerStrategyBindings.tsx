import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@i18n';
import { fetchSpecPackages, type SpecPackageSummary } from '@services/specApi';
import { resolveRequestUrl } from '@services/config';
import Modal from '@components/modals/Modal';
import styles from './screeners.module.css';

interface Binding {
  bindingId: string;
  packageId: number;
  versionId: number;
  strategyName: string;
  versionLabel: string;
  enabled: boolean;
  executionStatus?: string;
  revision: number;
}

async function request(token: string, path: string, signal?: AbortSignal, body?: unknown, method = 'POST'): Promise<Binding[]> {
  const response = await fetch(resolveRequestUrl(`/spec/screener-bindings${path}`), {
    signal,
    method: body ? method : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const payload = await response.json().catch(() => null) as { items?: Binding[] } | null;
  if (!response.ok || !Array.isArray(payload?.items)) throw new Error('requestFailed');
  return payload.items;
}

export default function ScreenerStrategyBindings({ token, sessionScope = token, screenerId, initialPackageId }: {
  token: string; sessionScope?: string; screenerId: string; initialPackageId?: number;
}) {
  const { t } = useTranslation('screenerBindings');
  const [items, setItems] = useState<Binding[]>([]);
  const [packages, setPackages] = useState<SpecPackageSummary[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [uncheckedBindings, setUncheckedBindings] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [listLoading, setListLoading] = useState(true);
  const [packagesLoading, setPackagesLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [listError, setListError] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const busyRef = useRef(false);
  const saveController = useRef<AbortController | null>(null);
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const enabled = items.filter(item => item.enabled);
  const pinnedVersions = new Set(enabled.map(item => item.versionId));
  const editablePackages = packages.filter(pkg => pkg.latestVersionId && !pinnedVersions.has(pkg.latestVersionId));
  const pending = selected.filter(id => editablePackages.some(pkg => pkg.id === id));
  const removals = enabled.filter(item => uncheckedBindings.includes(item.bindingId));
  const changed = pending.length > 0 || removals.length > 0;

  useEffect(() => {
    const controller = new AbortController();
    setItems([]);
    setEditing(false);
    setSelected([]);
    setUncheckedBindings([]);
    setSaved(false);
    setBusy(false);
    setListLoading(true);
    setListError(false);
    request(tokenRef.current, `?${new URLSearchParams({ screenerId })}`, controller.signal)
      .then(response => { if (!controller.signal.aborted) setItems(response); })
      .catch(() => { if (!controller.signal.aborted) setListError(true); })
      .finally(() => { if (!controller.signal.aborted) setListLoading(false); });
    return () => {
      controller.abort();
      saveController.current?.abort();
      busyRef.current = false;
    };
  }, [sessionScope, screenerId]);

  useEffect(() => {
    if (!editing) return;
    const controller = new AbortController();
    setPackages([]);
    setPackagesLoading(true);
    fetchSpecPackages(tokenRef.current, controller.signal)
      .then(response => {
        if (controller.signal.aborted) return;
        const available = response.filter(pkg => pkg.usage === 'SCREENER' && pkg.latestVersionId);
        setPackages(available);
        setSelected(initialPackageId && available.some(pkg => pkg.id === initialPackageId) ? [initialPackageId] : []);
      })
      .catch(() => { if (!controller.signal.aborted) setEditorError('packagesFailed'); })
      .finally(() => { if (!controller.signal.aborted) setPackagesLoading(false); });
    return () => controller.abort();
  }, [editing, initialPackageId, sessionScope]);

  const closeEditor = () => {
    if (busyRef.current) return;
    setEditing(false);
    setSelected([]);
    setUncheckedBindings([]);
    setEditorError(null);
  };

  const openEditor = () => {
    setSelected([]);
    setUncheckedBindings([]);
    setEditorError(null);
    setSaved(false);
    setBusy(false);
    setEditing(true);
  };

  function togglePinned(item: Binding, checked: boolean) {
    setUncheckedBindings(current => checked ? current.filter(id => id !== item.bindingId) : [...current, item.bindingId]);
    if (!checked && packages.some(pkg => pkg.id === item.packageId && pkg.latestVersionId === item.versionId)) {
      setSelected(current => current.filter(id => id !== item.packageId));
    }
  }

  async function pauseBinding(item: Binding, signal: AbortSignal) {
    const response = await request(tokenRef.current, `/${encodeURIComponent(item.bindingId)}`, signal,
      { enabled: false, expectedRevision: item.revision }, 'PATCH');
    if (signal.aborted) return;
    setItems(response);
    if (!response.some(binding => binding.bindingId === item.bindingId && !binding.enabled)) {
      throw new Error('requestFailed');
    }
  }

  async function save() {
    if (busyRef.current || packagesLoading || !changed) return;
    const versions = pending.map(id => editablePackages.find(pkg => pkg.id === id));
    if (versions.some(pkg => !pkg?.latestVersionId)) {
      setEditorError('versionUnavailable');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setEditorError(null);
    setSaved(false);
    const controller = new AbortController();
    saveController.current = controller;
    try {
      for (const item of removals) {
        await pauseBinding(item, controller.signal);
        if (controller.signal.aborted) return;
        setUncheckedBindings(current => current.filter(id => id !== item.bindingId));
      }
      for (const pkg of versions) {
        if (!pkg?.latestVersionId) continue;
        const response = await request(tokenRef.current, '', controller.signal, {
          screenerId, packageId: pkg.id, versionId: pkg.latestVersionId
        });
        if (controller.signal.aborted) return;
        setItems(response);
        if (!response.some(item => item.packageId === pkg.id && item.versionId === pkg.latestVersionId && item.enabled)) {
          throw new Error('executionNotEnabled');
        }
        setSelected(current => current.filter(id => id !== pkg.id));
      }
      setListError(false);
      setSaved(true);
      setEditing(false);
    } catch (reason) {
      if (!controller.signal.aborted) setEditorError(reason instanceof Error && reason.message === 'executionNotEnabled' ? 'executionNotEnabled' : 'requestFailed');
    } finally {
      if (!controller.signal.aborted) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  async function pause(item: Binding) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setSaved(false);
    const controller = new AbortController();
    saveController.current = controller;
    try {
      await pauseBinding(item, controller.signal);
      if (!controller.signal.aborted) setListError(false);
    } catch {
      if (!controller.signal.aborted) setListError(true);
    } finally {
      if (!controller.signal.aborted) { busyRef.current = false; setBusy(false); }
    }
  }

  return <div className={styles.actionPanel}>
    <section className={styles.actionCard}>
      {listLoading ? <p role="status">{t('loading')}</p> : enabled.map(item => <div key={item.bindingId}>
        <strong>{item.strategyName} · {item.versionLabel}</strong>
        {item.executionStatus === 'HELD' && <span role="status"> · {t('held')}</span>}
        <div className={styles.bindingActions}>
          <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void pause(item)}>{t('pause')}</button>
        </div>
      </div>)}
      {!listLoading && !listError && !enabled.length && <p>{t('unbound')}</p>}
      {listError && <p role="alert">{t('requestFailed')}</p>}
      <div className={styles.bindingActions}>
        <button type="button" className={styles.primaryButton} disabled={listLoading || busy} onClick={openEditor}>{t('configure')}</button>
      </div>
    </section>
    {saved && <p role="status">{t('saved')}</p>}
    <Modal open={editing} onClose={closeEditor} title={t('configure')} size="lg"
      footer={<div className={styles.bindingActions}>
        <button type="button" className={styles.secondaryButton} disabled={busy} onClick={closeEditor}>{t('cancel')}</button>
        <button type="button" className={styles.primaryButton} disabled={busy || packagesLoading || !changed} onClick={() => void save()}>
          {t(busy ? 'saving' : 'save')}
        </button>
      </div>}>
      <div className={styles.bindingToolbar}>
        <button type="button" className={styles.secondaryButton} disabled={busy || packagesLoading || (!editablePackages.length && !removals.length)} onClick={() => { setSelected(editablePackages.map(pkg => pkg.id)); setUncheckedBindings([]); }}>{t('selectAll')}</button>
        <button type="button" className={styles.secondaryButton} disabled={busy || packagesLoading || pending.length + enabled.length === removals.length} onClick={() => { setSelected([]); setUncheckedBindings(enabled.map(item => item.bindingId)); }}>{t('clear')}</button>
        <span>{t('selected', { count: pending.length + enabled.length - removals.length })}</span>
      </div>
      {packagesLoading ? <p role="status">{t('loading')}</p> : <div className={styles.bindingOptions}>
        {enabled.map(item => <label key={item.bindingId} className={styles.bindingOption}>
          <input type="checkbox" disabled={busy} checked={!uncheckedBindings.includes(item.bindingId)}
            onChange={event => togglePinned(item, event.target.checked)} />
          <span>{item.strategyName} · {item.versionLabel}</span>
        </label>)}
        {editablePackages.map(pkg => <label key={pkg.id} className={styles.bindingOption}>
          <input type="checkbox" disabled={busy} checked={pending.includes(pkg.id)}
            onChange={event => setSelected(current => event.target.checked ? [...current, pkg.id] : current.filter(id => id !== pkg.id))} />
          <span>{pkg.name} · {pkg.latestVersionLabel}</span>
        </label>)}
        {!packages.length && !enabled.length && !editorError && <p>{t('noPackages')}</p>}
      </div>}
      {editorError && <p role="alert">{t(editorError)}</p>}
    </Modal>
  </div>;
}

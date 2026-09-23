import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import ExecutionSettingsEditor from './ExecutionSettingsEditor';
import Modal from '@components/modals/Modal';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { loadBrokerRuntime } from '@store/thunks/brokerRuntime';
import {
  activateBrokerAccount,
  createBrokerAccount,
  deleteBrokerAccount,
  fetchBrokerAccounts,
  fetchBrokerAdapterTypes,
  updateBrokerAccount,
  validateBrokerAccount,
  type BrokerAccountProfile,
  type BrokerAdapterType,
  BrokerProfilesApiError
} from '@services/brokerProfilesApi';
import {
  fetchBrokerAccountEquity as fetchBrokerEquityCurve,
  type BrokerAccountEquityRow
} from '@services/pnlShareApi';
import { formatDateKey } from '@features/strategies/utils/dateAggregation';
import { DEFAULT_MARKET_TIMEZONE } from '@utils/timezone';
import { subscribeWebSocket } from '@services/websocketHub';
import styles from './BrokerAccountsModal.module.css';
import BrokerAccountRiskSettings from './BrokerAccountRiskSettings';

interface Props {
  open: boolean;
  onClose: () => void;
}

const secretFields = (adapter: BrokerAdapterType | null): string[] => {
  const schema = adapter?.config_schema_json;
  const explicit = schema?.secret_fields ?? schema?.['x-secret-fields'] ?? [];
  const writeOnly = Object.entries(schema?.properties ?? {})
    .filter(([, value]) => value.writeOnly)
    .map(([key]) => key);
  return [...new Set([...explicit, ...writeOnly])];
};

type EquityRange = 'week' | 'month' | 'year' | 'ytd';

const resolveEquityRange = (range: EquityRange): { start: string; end: string } => {
  const end = formatDateKey(new Date(), DEFAULT_MARKET_TIMEZONE);
  if (range === 'ytd') return { start: `${end.slice(0, 4)}-01-01`, end };
  const days = range === 'week' ? 7 : range === 'month' ? 30 : 365;
  const [year, month, day] = end.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, day - days + 1)).toISOString().slice(0, 10);
  return { start, end };
};

const buildEquityPoints = (
  rows: BrokerAccountEquityRow[],
  currentEquity: number | null
): Array<{ label: string; value: number }> => {
  const points = rows
    .map((row) => ({ label: row.trading_date_ny, value: Number(row.latest_equity) }))
    .filter((point) => point.label && Number.isFinite(point.value));
  if (points.length) return points;
  return currentEquity != null && Number.isFinite(currentEquity)
    ? [{ label: '', value: currentEquity }, { label: '', value: currentEquity }]
    : [];
};

function EquityCurve({ points }: { points: Array<{ label: string; value: number }> }) {
  const gradientId = useId().replace(/:/g, '');
  const width = 640;
  const height = 190;
  const pad = 18;
  const values = points.map((point) => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 1);
  const coordinates = points.map((point, index) => ({
    ...point,
    x: pad + (index / Math.max(points.length - 1, 1)) * (width - pad * 2),
    y: pad + ((max - point.value) / span) * (height - pad * 2)
  }));
  const path = coordinates.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ');
  const lastCoordinate = coordinates[coordinates.length - 1];
  const area = `${path} L ${lastCoordinate?.x ?? width - pad} ${height - pad} L ${coordinates[0]?.x ?? pad} ${height - pad} Z`;

  return (
    <svg className={styles.equityChart} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Equity curve">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.32" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75].map((ratio) => (
        <line key={ratio} x1={pad} x2={width - pad} y1={height * ratio} y2={height * ratio} className={styles.chartGridLine} />
      ))}
      <path d={area} fill={`url(#${gradientId})`} />
      <path d={path} className={styles.equityLine} />
      <circle cx={lastCoordinate?.x} cy={lastCoordinate?.y} r="4" className={styles.equityEndDot} />
    </svg>
  );
}

function BrokerAccountsModal({ open, onClose }: Props) {
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token) ?? 'anonymous';
  const isAdmin = useAppSelector((state) => state.auth.user?.roles?.includes('admin') ?? false);
  const [types, setTypes] = useState<BrokerAdapterType[]>([]);
  const [profiles, setProfiles] = useState<BrokerAccountProfile[]>([]);
  const [equityRows, setEquityRows] = useState<BrokerAccountEquityRow[]>([]);
  const [equityRange, setEquityRange] = useState<EquityRange>('week');
  const [equityStatus, setEquityStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'basic' | 'risk' | 'orders'>('basic');
  const demoMode = useAppSelector((state) => state.system.info?.demoMode ?? false);

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const [adapterTypes, snapshot] = await Promise.all([
        fetchBrokerAdapterTypes(token),
        fetchBrokerAccounts(token)
      ]);
      setTypes(adapterTypes);
      setProfiles(snapshot.profiles);
      setSelectedId((current) => current ?? snapshot.profiles[0]?.profile_id ?? null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load broker accounts');
    } finally {
      setBusy(false);
    }
  }, [token]);

  useEffect(() => {
    if (open) void load();
  }, [load, open]);

  useEffect(() => {
    if (!open) return undefined;
    const subscription = subscribeWebSocket({
      name: 'ws',
      tokenProvider: () => token,
      onOpen: () => {
        subscription.send({ action: 'subscribe', topics: ['broker.profile.operation'] });
      },
      onMessage: (raw) => {
        try {
          const message = JSON.parse(raw) as { type?: string; event?: string };
          if (message.type === 'event' && message.event === 'broker.profile.operation') {
            void load();
            void dispatch(loadBrokerRuntime());
          }
        } catch {
          // The shared socket also carries non-JSON control frames in tests/proxies.
        }
      }
    });
    return () => {
      subscription.send({ action: 'unsubscribe', topics: ['broker.profile.operation'] });
      subscription.dispose();
    };
  }, [dispatch, load, open, token]);

  const selected = profiles.find((profile) => profile.profile_id === selectedId) ?? null;
  const selectedBrokerAccountId = selected?.broker_account?.id?.trim() || null;

  useEffect(() => {
    let current = true;
    if (!open || !selectedBrokerAccountId || settingsTab !== 'basic' || creating) {
      setEquityRows([]);
      setEquityStatus('idle');
      return () => { current = false; };
    }
    setEquityRows([]);
    setEquityStatus('loading');
    const range = resolveEquityRange(equityRange);
    void fetchBrokerEquityCurve(token, selectedBrokerAccountId, range)
      .then((result) => {
        if (!current) return;
        setEquityRows(result.items);
        setEquityStatus('succeeded');
      })
      .catch(() => {
        if (!current) return;
        setEquityRows([]);
        setEquityStatus('failed');
      });
    return () => { current = false; };
  }, [equityRange, open, selectedBrokerAccountId, token, settingsTab, creating]);

  const currentEquity = selected?.fund_state?.equity == null
    ? null
    : Number(selected.fund_state.equity);
  const equityPoints = buildEquityPoints(
    equityRows,
    currentEquity != null && Number.isFinite(currentEquity) ? currentEquity : null
  );
  const createTypes = types.filter(
    (item) => item.available && item.management_mode === 'api_multi_account'
  );
  const selectedType = useMemo(
    () => types.find((item) => item.adapter_type === form.adapter_type) ?? createTypes[0] ?? null,
    [createTypes, form.adapter_type, types]
  );
  const configFields = Object.entries(selectedType?.config_schema_json?.properties ?? {})
    .filter(([key, value]) => !value.writeOnly && !secretFields(selectedType).includes(key));

  const requestClose = () => {
    if (dirty && !globalThis.confirm('Discard unsaved broker account changes?')) return;
    setCreating(false);
    setEditingId(null);
    setForm({});
    setDirty(false);
    onClose();
  };

  const submit = async () => {
    if (!selectedType) return;
    setBusy(true);
    setError(null);
    const secrets = Object.fromEntries(secretFields(selectedType).map((key) => [key, form[key] ?? '']));
    const config = Object.fromEntries(
      configFields
        .map(([key]) => [key, form[key] ?? ''] as const)
        .filter(([, value]) => value !== '')
    );
    try {
      if (editingId) {
        const editing = profiles.find((profile) => profile.profile_id === editingId);
        if (!editing) throw new Error('Broker account changed while editing');
        const replaceSecrets = Object.values(secrets).some((value) => value !== '');
        await updateBrokerAccount(token, editingId, editing.revision, {
          display_name: form.display_name || editing.display_name,
          config,
          secret_action: replaceSecrets ? 'replace' : 'keep',
          ...(replaceSecrets ? { secrets } : {})
        });
      } else {
        await createBrokerAccount(token, {
          profile_id: form.profile_id,
          adapter_type: selectedType.adapter_type,
          display_name: form.display_name || form.profile_id,
          config,
          secrets
        });
      }
      setCreating(false);
      setEditingId(null);
      setForm({});
      setDirty(false);
      await load();
      await dispatch(loadBrokerRuntime());
    } catch (reason) {
      // Refresh after a failed edit in case another request won the
      // optimistic lock. Keep the form so the user's input is not lost.
      if (editingId) {
        try {
          await load();
        } catch {
          // Keep the mutation error as the actionable message.
        }
      }
      setError(
        reason instanceof BrokerProfilesApiError && reason.status === 412
          ? 'Broker account changed while editing. Latest version loaded; review and save again.'
          : reason instanceof Error
            ? reason.message
            : 'Unable to create broker account'
      );
    } finally {
      setBusy(false);
    }
  };

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
      await dispatch(loadBrokerRuntime());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Broker account operation failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={requestClose}
      title="Broker Accounts"
      subtitle="Manage configured accounts for installed adapters. Adapter software is installed from the host updater."
      size="xl"
    >
      <div className={styles.layout}>
        <aside className={styles.sidebar}>
          <div className={styles.sidebarHeader}>
            <strong>Accounts</strong>
            {isAdmin ? <button type="button" className={styles.primaryButton} disabled={busy || createTypes.length === 0} onClick={() => {
              if (dirty && !globalThis.confirm('Discard unsaved broker account changes?')) return;
              setDirty(false);
              setCreating(true);
              setEditingId(null);
              setSelectedId(null);
              setForm({ adapter_type: createTypes[0]?.adapter_type ?? '' });
            }}>Add account</button> : <small>Read only</small>}
          </div>
          {profiles.map((profile) => (
            <button
              type="button"
              key={profile.profile_id}
              className={profile.profile_id === selectedId ? styles.selected : styles.profile}
              onClick={() => {
                if (profile.profile_id === selectedId && !creating) return;
                if (dirty && !globalThis.confirm('Discard unsaved broker account changes?')) return;
                setDirty(false); setCreating(false); setEditingId(null); setSelectedId(profile.profile_id);
              }}
            >
              <span>{profile.display_name}</span>
              <small>{profile.adapter_type} · {profile.broker_account?.masked ?? 'unverified'}</small>
              <small>{profile.active ? 'Active' : profile.configured ? 'Configured' : 'Configuration required'}</small>
            </button>
          ))}
          {!busy && profiles.length === 0 ? <p className={styles.empty}>No broker accounts configured.</p> : null}
        </aside>
        <section className={styles.details}>
          {error ? <div role="alert" className={styles.error}>{error}</div> : null}
          {busy ? <p>Loading…</p> : null}
          {creating ? (
            <form onSubmit={(event) => { event.preventDefault(); void submit(); }} className={styles.form}>
              <h3>{editingId ? 'Edit Broker account' : 'Add an account from an installed adapter'}</h3>
              <label>Adapter type<select disabled={Boolean(editingId)} value={selectedType?.adapter_type ?? ''} onChange={(event) => {
                setForm({ adapter_type: event.target.value }); setDirty(true);
              }}>{createTypes.map((item) => <option key={item.adapter_type} value={item.adapter_type}>{item.display_name}</option>)}</select></label>
              <label>Profile ID<input disabled={Boolean(editingId)} required pattern="[a-z][a-z0-9_]{1,63}" value={form.profile_id ?? ''} onChange={(event) => { setForm({ ...form, profile_id: event.target.value }); setDirty(true); }} /></label>
              <label>Display name<input required value={form.display_name ?? ''} onChange={(event) => { setForm({ ...form, display_name: event.target.value }); setDirty(true); }} /></label>
              {configFields.map(([key, definition]) => <label key={key}>{definition.title ?? key}<input required={selectedType?.config_schema_json?.required?.includes(key)} value={form[key] ?? ''} onChange={(event) => { setForm({ ...form, [key]: event.target.value }); setDirty(true); }} /></label>)}
              {secretFields(selectedType).map((key) => <label key={key}>{key}<input type="password" autoComplete="new-password" required={!editingId} placeholder={editingId ? 'Leave blank to keep current credential' : undefined} value={form[key] ?? ''} onChange={(event) => { setForm({ ...form, [key]: event.target.value }); setDirty(true); }} /></label>)}
              <div className={styles.actions}><button type="button" className={styles.secondaryButton} onClick={() => { setCreating(false); setEditingId(null); setDirty(false); }}>Cancel</button><button type="submit" className={styles.primaryButton} disabled={busy}>{editingId ? 'Save changes' : 'Create account'}</button></div>
            </form>
          ) : selected ? (
            <div className={styles.accountDetails}>
              <div><h3>{selected.display_name}</h3><span className={styles.badge}>{selected.active ? 'Active' : selected.configured ? 'Configured' : 'Configuration required'}</span></div>
              <div className={styles.actions} aria-label="Account settings">
                {([['basic', 'Basic settings'], ['risk', 'Risk settings'], ['orders', 'Order settings']] as const).map(([tab, label]) => <button key={tab} type="button" aria-pressed={settingsTab === tab} className={settingsTab === tab ? styles.primaryButton : styles.secondaryButton} onClick={() => {
                  if (tab === settingsTab) return;
                  if (dirty && !globalThis.confirm('Discard unsaved broker account changes?')) return;
                  setDirty(false); setSettingsTab(tab);
                }}>{label}</button>)}
              </div>
              {settingsTab === 'orders' ? selectedBrokerAccountId ? (
                open ? <ExecutionSettingsEditor key={selected.profile_id} profileId={selected.profile_id} token={token} readOnly={!isAdmin || demoMode} onDirtyChange={setDirty} /> : null
              ) : <p className={styles.empty}>Verify this account before configuring its order settings.</p> : settingsTab === 'risk' ? selectedBrokerAccountId ? (
                open ? <BrokerAccountRiskSettings key={selectedBrokerAccountId} accountId={selectedBrokerAccountId} token={token} readOnly={!isAdmin || demoMode} onDirtyChange={setDirty} /> : null
              ) : <p className={styles.empty}>Verify this account before configuring its risk settings.</p> : <>
              <dl>
                <div><dt>Adapter</dt><dd>{selected.adapter_type}</dd></div>
                <div><dt>Account</dt><dd>{selected.broker_account?.masked ?? 'Unverified'}</dd></div>
                <div><dt>Management</dt><dd>{selected.management_mode === 'deployment_singleton' ? 'Deployment-managed' : 'API-managed'}</dd></div>
                <div><dt>Equity</dt><dd>{selected.fund_state?.equity ?? '—'} {selected.fund_state?.currency ?? ''}</dd></div>
                <div><dt>Buying power</dt><dd>{selected.fund_state?.buying_power ?? '—'}</dd></div>
                <div><dt>Freshness</dt><dd>{selected.fund_state?.quality ?? 'unknown'} · {selected.fund_state?.broker_observed_at ?? '—'}</dd></div>
              </dl>
              <div className={styles.equityPreview}>
                <div className={styles.equityHeader}>
                  <strong>Equity curve</strong>
                  <div className={styles.rangeSwitch} aria-label="Equity curve range">
                    {([['week', '1W'], ['month', '1M'], ['year', '1Y'], ['ytd', 'YTD']] as Array<[EquityRange, string]>).map(([range, label]) => (
                      <button key={range} type="button" className={equityRange === range ? styles.rangeActive : undefined} onClick={() => setEquityRange(range)}>{label}</button>
                    ))}
                  </div>
                </div>
                <div className={styles.equityChartShell}>
                  {equityPoints.length ? <EquityCurve points={equityPoints} /> : (
                    <small>{equityStatus === 'loading' ? 'Loading equity curve…' : 'Equity curve is unavailable.'}</small>
                  )}
                  {equityStatus === 'loading' && equityPoints.length ? <span className={styles.chartLoading}>Loading…</span> : null}
                </div>
                <div className={styles.chartAxisLabels}>
                  <span>{equityPoints[0]?.label || resolveEquityRange(equityRange).start}</span>
                  <span>{equityPoints[equityPoints.length - 1]?.label || resolveEquityRange(equityRange).end}</span>
                </div>
              </div>
              {selected.management_mode === 'deployment_singleton' ? (
                <div className={styles.deploymentNotice}><strong>Multiple accounts: Not supported</strong><p>To replace the IB account, run the documented maintenance script on the host.</p></div>
              ) : isAdmin ? (
                <div className={styles.actions}>
                  <button type="button" className={styles.secondaryButton} disabled={busy || selected.active} onClick={() => {
                    const configValues = Object.fromEntries(
                      Object.entries(selected.config ?? {}).map(([key, value]) => [key, String(value ?? '')])
                    );
                    setEditingId(selected.profile_id);
                    setCreating(true);
                    setForm({
                      adapter_type: selected.adapter_type,
                      profile_id: selected.profile_id,
                      display_name: selected.display_name,
                      ...configValues
                    });
                    setDirty(false);
                  }}>Edit</button>
                  <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void run(() => validateBrokerAccount(token, selected.profile_id))}>Validate</button>
                  <button type="button" className={styles.primaryButton} disabled={busy || selected.active || !selected.enabled || !selected.installed || !selected.configured} onClick={() => void run(() => activateBrokerAccount(token, selected.profile_id))}>Set active</button>
                  <button type="button" className={styles.dangerButton} disabled={busy || selected.active} onClick={() => {
                    if (globalThis.confirm(`Delete ${selected.display_name}?`)) void run(() => deleteBrokerAccount(token, selected.profile_id, selected.revision));
                  }}>Delete</button>
                </div>
              ) : <p className={styles.empty}>You have read-only access to Broker Accounts.</p>}
              </>}
            </div>
          ) : !busy ? <p className={styles.empty}>Select an account or add a new one.</p> : null}
        </section>
      </div>
    </Modal>
  );
}

export default BrokerAccountsModal;

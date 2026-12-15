import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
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
  refreshBrokerAccountFunds,
  updateBrokerAccount,
  type BrokerAccountProfile,
  type BrokerAdapterType,
  BrokerProfilesApiError
} from '@services/brokerProfilesApi';
import {
  fetchBrokerAccountEquity as fetchBrokerEquityCurve,
  type BrokerAccountEquityRow
} from '@services/pnlShareApi';
import { formatDateKey } from '@utils/dateAggregation';
import { DEFAULT_MARKET_TIMEZONE } from '@utils/timezone';
import { subscribeWebSocket } from '@services/websocketHub';
import styles from './BrokerAccountsModal.module.css';
import BrokerAccountRiskSettings from './BrokerAccountRiskSettings';
import IBFlexSettings from './IBFlexSettings';
import IBOptionsFeeSettings from './IBOptionsFeeSettings';
import IBAccountGroup from './IBAccountGroup';
import type { BrokerLogicalAccount } from '@services/brokerAccountGroupsApi';
import { useTranslation } from '@i18n';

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
  const { i18n } = useTranslation();
  const english = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
  const l = (en: string, zh: string) => english ? en : zh;
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token) ?? 'anonymous';
  const actorKey = useAppSelector((state) => state.auth.user?.username) ?? 'anonymous';
  const isAdmin = useAppSelector((state) => state.auth.user?.roles?.includes('admin') ?? false);
  const [types, setTypes] = useState<BrokerAdapterType[]>([]);
  const [profiles, setProfiles] = useState<BrokerAccountProfile[]>([]);
  const [equityRows, setEquityRows] = useState<BrokerAccountEquityRow[]>([]);
  const [equityRange, setEquityRange] = useState<EquityRange>('week');
  const [equityStatus, setEquityStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewedAccount, setViewedAccount] = useState<{ profileId: string; account: BrokerLogicalAccount } | null>(null);
  const [observedExecutionTarget, setObservedExecutionTarget] = useState<{ profileId: string; accountId: string | null } | null>(null);
  const executionTargetRef = useRef('');
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [riskDraftVersion, setRiskDraftVersion] = useState(0);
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
      setSelectedId((current) => snapshot.profiles.some(profile => profile.profile_id === current) ? current : snapshot.profiles.find(profile => profile.active)?.profile_id ?? snapshot.profiles[0]?.profile_id ?? null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : i18n.t('topbar.broker_switch.accounts_load_error'));
    } finally {
      setBusy(false);
    }
  }, [i18n, token]);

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
            void dispatch(loadBrokerRuntime({ refresh: true }));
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
  useEffect(() => {
    if (selected?.adapter_type === 'ibkr_paper' && selected.broker_account && viewedAccount?.profileId !== selected.profile_id) {
      setViewedAccount({ profileId: selected.profile_id, account: { ...selected.broker_account, environment: 'UNKNOWN', environment_source: 'UNKNOWN' } });
    }
  }, [selected, viewedAccount?.profileId]);
  const viewingAccount = viewedAccount?.profileId === selectedId ? viewedAccount.account : selected?.broker_account;
  const selectedBrokerAccountId = viewingAccount?.id?.trim() || null;
  const riskAccountEnvironment = viewingAccount?.environment === 'UNKNOWN'
    ? selected?.environment : viewingAccount?.environment ?? selected?.environment;
  const viewingExecutionAccount = selectedBrokerAccountId === selected?.broker_account?.id &&
    (selected?.adapter_type !== 'ibkr_paper' || (observedExecutionTarget?.profileId === selectedId && observedExecutionTarget.accountId === selectedBrokerAccountId));
  const selectedFunds = viewingExecutionAccount ? selected?.fund_state : null;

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
  }, [equityRange, open, selectedBrokerAccountId, selected?.fund_state?.broker_observed_at, token, settingsTab, creating]);

  const currentEquity = selectedFunds?.equity == null
    ? null
    : Number(selectedFunds.equity);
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
  const okxAccount = selectedType?.adapter_type === 'ccxt_crypto';
  const okxProduction = form.okx_environment === 'LIVE' || (!form.okx_environment && form.live === 'true');
  const configFields = Object.entries(selectedType?.config_schema_json?.properties ?? {})
    .filter(([key, value]) => !value.writeOnly && !secretFields(selectedType).includes(key) &&
      !(okxAccount && (key === 'sandbox' || key === 'live')));

  const requestClose = () => {
    if (dirty && !globalThis.confirm(l('Discard unsaved broker account changes?', '放弃尚未保存的经纪商账户修改？'))) return;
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
    const config: Record<string, unknown> = Object.fromEntries(
      configFields
        .map(([key, definition]) => [key, form[key] ?? definition.default ?? ''] as const)
        .filter(([, value]) => value !== '')
    );
    if (okxAccount) {
      config.sandbox = !okxProduction;
      config.live = okxProduction;
    }
    try {
      if (editingId) {
        const editing = profiles.find((profile) => profile.profile_id === editingId);
        if (!editing) throw new Error(l('Broker account changed while editing', '编辑期间经纪商账户已发生变化'));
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
      await dispatch(loadBrokerRuntime({ refresh: true }));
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
          ? l('Broker account changed while editing. Latest version loaded; review and save again.', '编辑期间经纪商账户已发生变化。已加载最新版本，请检查后再次保存。')
          : reason instanceof Error
            ? reason.message
            : l('Unable to create broker account', '无法创建经纪商账户')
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
      await dispatch(loadBrokerRuntime({ refresh: true }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : l('Broker account operation failed', '经纪商账户操作失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={requestClose}
      title={l('Broker Accounts', '经纪商账户')}
      subtitle={l('Manage configured accounts for installed adapters. Adapter software is installed from the host updater.', '管理已安装适配器的账户配置。适配器软件由主机更新器安装。')}
      size="xl"
    >
      <div className={styles.layout}>
        <aside className={styles.sidebar}>
          <div className={styles.sidebarHeader}>
            <strong>{l('Accounts', '账户')}</strong>
            {isAdmin ? <button type="button" className={styles.primaryButton} disabled={busy || createTypes.length === 0} onClick={() => {
              if (dirty && !globalThis.confirm(l('Discard unsaved broker account changes?', '放弃尚未保存的经纪商账户修改？'))) return;
              setDirty(false);
              setCreating(true);
              setEditingId(null);
              setSelectedId(null);
              setForm({ adapter_type: createTypes[0]?.adapter_type ?? '' });
            }}>{l('Add account', '添加账户')}</button> : <small>{l('Read only', '只读')}</small>}
          </div>
          {profiles.map((profile) => (
            <button
              type="button"
              key={profile.profile_id}
              className={profile.profile_id === selectedId ? styles.selected : styles.profile}
              onClick={() => {
                if (profile.profile_id === selectedId && !creating) return;
                if (dirty && !globalThis.confirm(l('Discard unsaved broker account changes?', '放弃尚未保存的经纪商账户修改？'))) return;
                setDirty(false); setCreating(false); setEditingId(null); setSelectedId(profile.profile_id);
              }}
            >
              <span>{profile.display_name}</span>
              <small>{profile.adapter_type} · {profile.broker_account?.masked ?? l('awaiting account data', '等待账户数据')}</small>
              <small>{profile.active ? l('Active', '已启用') : profile.configured ? l('Configured', '已配置') : l('Configuration required', '需要配置')}</small>
            </button>
          ))}
          {!busy && profiles.length === 0 ? <p className={styles.empty}>{l('No broker accounts configured.', '尚未配置经纪商账户。')}</p> : null}
        </aside>
        <section className={styles.details}>
          {error ? <div role="alert" className={styles.error}>{error}</div> : null}
          {busy ? <p>{l('Loading…', '加载中…')}</p> : null}
          {creating ? (
            <form onSubmit={(event) => { event.preventDefault(); void submit(); }} className={styles.form}>
              <h3>{editingId ? l('Edit broker account', '编辑经纪商账户') : l('Add an account from an installed adapter', '从已安装的适配器添加账户')}</h3>
              <label>{l('Adapter type', '适配器类型')}<select disabled={Boolean(editingId)} value={selectedType?.adapter_type ?? ''} onChange={(event) => {
                setForm({ adapter_type: event.target.value }); setDirty(true);
              }}>{createTypes.map((item) => <option key={item.adapter_type} value={item.adapter_type}>{item.display_name}</option>)}</select></label>
              <label>{l('Profile ID', '配置 ID')}<input disabled={Boolean(editingId)} required pattern="[a-z][a-z0-9_]{1,63}" value={form.profile_id ?? ''} onChange={(event) => { setForm({ ...form, profile_id: event.target.value }); setDirty(true); }} /></label>
              <label>{l('Display name', '显示名称')}<input required value={form.display_name ?? ''} onChange={(event) => { setForm({ ...form, display_name: event.target.value }); setDirty(true); }} /></label>
              {okxAccount && <label>{l('Trading environment', '交易环境')}
                <select aria-describedby="okx-environment-description" disabled={Boolean(editingId)}
                  value={okxProduction ? 'LIVE' : 'PAPER'}
                  onChange={(event) => { setForm({ ...form, okx_environment: event.target.value }); setDirty(true); }}>
                  <option value="PAPER">{l('OKX Demo', 'OKX 模拟')}</option>
                  <option value="LIVE">{l('OKX Production', 'OKX 实盘')}</option>
                </select>
                <small id="okx-environment-description">{l(
                  'Use credentials for the selected environment. Production orders use real funds once the account is active.',
                  '请使用所选环境的凭据。启用实盘账户后，订单会使用实际资金。'
                )}</small>
              </label>}
              {configFields.map(([key, definition]) => <label key={key}>{key === 'alpaca_data_feed' ? l('Stock data feed', '股票行情源') : key === 'alpaca_options_feed' ? l('Options data feed', '期权行情源') : definition.title ?? key}{definition.enum ? <select required={selectedType?.config_schema_json?.required?.includes(key)} value={form[key] ?? definition.default ?? ''} onChange={(event) => { setForm({ ...form, [key]: event.target.value }); setDirty(true); }}>
                {!definition.default && <option value="">{l('Select…', '请选择…')}</option>}
                {definition.enum.map(value => <option key={value} value={value}>{value.toUpperCase()}</option>)}
              </select> : <input required={selectedType?.config_schema_json?.required?.includes(key)} value={form[key] ?? definition.default ?? ''} onChange={(event) => { setForm({ ...form, [key]: event.target.value }); setDirty(true); }} />}{definition.description && <small>{definition.description}</small>}</label>)}
              {secretFields(selectedType).map((key) => <label key={key}>{key}<input type="password" autoComplete="new-password" required={!editingId} placeholder={editingId ? l('Leave blank to keep current credential', '留空以保留当前凭据') : undefined} value={form[key] ?? ''} onChange={(event) => { setForm({ ...form, [key]: event.target.value }); setDirty(true); }} /></label>)}
              <div className={styles.actions}><button type="button" className={styles.secondaryButton} onClick={() => { setCreating(false); setEditingId(null); setDirty(false); }}>{l('Cancel', '取消')}</button><button type="submit" className={styles.primaryButton} disabled={busy}>{editingId ? l('Save changes', '保存修改') : l('Create account', '创建账户')}</button></div>
            </form>
          ) : selected ? (
            <div className={styles.accountDetails}>
              <div><h3>{selected.display_name}</h3><span className={styles.badge}>{selected.active ? l('Active', '已启用') : selected.configured ? l('Configured', '已配置') : l('Configuration required', '需要配置')}</span></div>
              {selected.adapter_type === 'ibkr_paper' && open ? <IBAccountGroup
                key={selected.profile_id} profileId={selected.profile_id} token={token}
                selectedAccountId={selectedBrokerAccountId} readOnly={!isAdmin || demoMode}
                onExecutionTarget={accountId => {
                  setObservedExecutionTarget({ profileId: selected.profile_id, accountId });
                  const targetKey = `${selected.profile_id}:${accountId ?? ''}`;
                  if (executionTargetRef.current !== targetKey) {
                    executionTargetRef.current = targetKey;
                    if (selected.broker_account?.id !== accountId) void load();
                  }
                }}
                onSelect={account => {
                  if (account.id === selectedBrokerAccountId) return;
                  if (dirty && !globalThis.confirm(l('Discard unsaved broker account changes?', '放弃尚未保存的经纪商账户修改？'))) return;
                  setDirty(false); setViewedAccount({ profileId: selected.profile_id, account });
                }}
              /> : null}
              <div className={styles.actions} aria-label={l('Account settings', '账户设置')}>
                {([['basic', l('Basic settings', '基础设置')], ['risk', l('Risk settings', '风控设置')], ['orders', l('Order settings', '订单设置')]] as const).map(([tab, label]) => <button key={tab} type="button" aria-pressed={settingsTab === tab} className={settingsTab === tab ? styles.primaryButton : styles.secondaryButton} onClick={() => {
                  if (tab === settingsTab) return;
                  if (dirty && !globalThis.confirm(l('Discard unsaved broker account changes?', '放弃尚未保存的经纪商账户修改？'))) return;
                  if (dirty && settingsTab === 'risk') setRiskDraftVersion(value => value + 1);
                  setDirty(false); setSettingsTab(tab);
                }}>{label}</button>)}
              </div>
              {/* Load the selected account policy alongside basic details, and retain it
                  while switching tabs. No timers, account mutation or default fallback. */}
              {open && selectedBrokerAccountId ? <div hidden={settingsTab !== 'risk'}>
                <BrokerAccountRiskSettings key={`${selected.profile_id}:${selectedBrokerAccountId}:${riskDraftVersion}`}
                  accountId={selectedBrokerAccountId} adapterId={selected.adapter_type} environment={riskAccountEnvironment}
                  token={token} readOnly={!isAdmin || demoMode} onDirtyChange={setDirty} />
              </div> : null}
              {settingsTab === 'orders' ? selectedBrokerAccountId && !viewingExecutionAccount ? <p>{l('This is not the execution target. Viewing an account does not change execution settings for the active target.', '此账户不是执行目标。查看账户不会修改当前执行目标的订单设置。')}</p> : selectedBrokerAccountId ? (
                open ? <ExecutionSettingsEditor key={selected.profile_id} profileId={selected.profile_id} token={token} readOnly={!isAdmin || demoMode} onDirtyChange={setDirty} /> : null
              ) : <p className={styles.empty}>{l('Account settings become available after the broker reports its account identity.', '经纪商返回账户身份后才可设置订单。')}</p> : settingsTab === 'risk' ? selectedBrokerAccountId ? null : <p className={styles.empty}>{l('Risk settings become available after the broker reports its account identity.', '经纪商返回账户身份后才可设置风控。')}</p> : <>
              <dl>
                <div><dt>{l('Adapter', '适配器')}</dt><dd>{selected.adapter_type}</dd></div>
                <div><dt>{l('Account', '账户')}</dt><dd>{viewingAccount?.masked ?? l('Awaiting account data', '等待账户数据')}</dd></div>
                <div><dt>{l('Management', '管理方式')}</dt><dd>{selected.management_mode === 'deployment_singleton' ? l('Deployment-managed', '由部署管理') : l('API-managed', '由 API 管理')}</dd></div>
                <div><dt>{l('Equity', '账户净值')}</dt><dd>{selectedFunds?.equity ?? '—'} {selectedFunds?.currency ?? ''}</dd></div>
                <div><dt>{l('Buying power', '购买力')}</dt><dd>{selectedFunds?.buying_power ?? '—'}</dd></div>
                <div><dt>{l('Source quality / time', '来源质量 / 时点')}</dt><dd>{selectedFunds?.quality ?? l('unknown', '未知')} · {selectedFunds?.broker_observed_at ?? '—'}</dd></div>
              </dl>
              <div className={styles.equityPreview}>
                <div className={styles.equityHeader}>
                  <strong>{l('Equity curve', '净值曲线')}</strong>
                  <div className={styles.rangeSwitch} aria-label={l('Equity curve range', '净值曲线范围')}>
                    {([['week', '1W'], ['month', '1M'], ['year', '1Y'], ['ytd', 'YTD']] as Array<[EquityRange, string]>).map(([range, label]) => (
                      <button key={range} type="button" className={equityRange === range ? styles.rangeActive : undefined} onClick={() => setEquityRange(range)}>{label}</button>
                    ))}
                  </div>
                </div>
                <div className={styles.equityChartShell}>
                  {equityPoints.length ? <EquityCurve points={equityPoints} /> : (
                    <small>{equityStatus === 'loading' ? l('Loading equity curve…', '正在加载净值曲线…') : l('Equity curve is unavailable.', '净值曲线暂不可用。')}</small>
                  )}
                  {equityStatus === 'loading' && equityPoints.length ? <span className={styles.chartLoading}>{l('Loading…', '加载中…')}</span> : null}
                </div>
                <div className={styles.chartAxisLabels}>
                  <span>{equityPoints[0]?.label || resolveEquityRange(equityRange).start}</span>
                  <span>{equityPoints[equityPoints.length - 1]?.label || resolveEquityRange(equityRange).end}</span>
                </div>
              </div>
              {selected.management_mode === 'deployment_singleton' ? (
                <div className={styles.deploymentNotice}><strong>{l('One connection, separate account histories', '一个连接，独立账户历史')}</strong><p>{l('Use the IB connection controls to switch Paper/Live here. Viewing or registering an account does not switch Gateway or start strategies.', '使用此处 IB 连接控制切换 Paper/Live。查看或登记账户不会切换 Gateway 或启动策略。')}</p>
                  {selected.adapter_type === 'ibkr_paper' && open ? <IBOptionsFeeSettings key={`fees:${actorKey}:${selected.profile_id}`} actorKey={actorKey} profile={selected} token={token} readOnly={!isAdmin || demoMode} onSaved={load} /> : null}
                  {selected.adapter_type === 'ibkr_paper' && open ? <IBFlexSettings key={selected.profile_id} profile={selected} token={token} readOnly={!isAdmin || demoMode} onDirtyChange={setDirty} onSaved={load} /> : null}
                </div>
              ) : isAdmin ? (
                <div className={styles.actions}>
                  <button type="button" className={styles.secondaryButton} disabled={busy || demoMode || !selected.enabled || !selectedBrokerAccountId}
                    onClick={() => void run(() => refreshBrokerAccountFunds(token, selected.profile_id))}>{l('Refresh funds', '刷新资金')}</button>
                  <button type="button" className={styles.secondaryButton} disabled={busy || selected.active} onClick={() => {
                    const configValues = Object.fromEntries(
                      Object.entries(selected.config ?? {})
                        .filter(([, value]) => value != null && value !== '')
                        .map(([key, value]) => [key, String(value)])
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
                  }}>{l('Edit', '编辑')}</button>
                  <button type="button" className={styles.primaryButton} disabled={busy || selected.active || !selected.enabled || !selected.installed || !selected.configured} onClick={() => void run(() => activateBrokerAccount(token, selected.profile_id))}>{l('Set active', '设为启用')}</button>
                  <button type="button" className={styles.dangerButton} disabled={busy || selected.active} onClick={() => {
                    if (globalThis.confirm(l(`Delete ${selected.display_name}?`, `删除 ${selected.display_name}？`))) void run(() => deleteBrokerAccount(token, selected.profile_id, selected.revision));
                  }}>{l('Delete', '删除')}</button>
                </div>
              ) : <p className={styles.empty}>{l('You have read-only access to Broker Accounts.', '你对经纪商账户只有只读权限。')}</p>}
              </>}
            </div>
          ) : !busy ? <p className={styles.empty}>{l('Select an account or add a new one.', '请选择账户或添加新账户。')}</p> : null}
        </section>
      </div>
    </Modal>
  );
}

export default BrokerAccountsModal;


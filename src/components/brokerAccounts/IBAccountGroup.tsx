import { useEffect, useRef, useState } from 'react';
import Modal from '@components/modals/Modal';
import { subscribeWebSocket } from '@services/websocketHub';
import { clearGlobalHalt, fetchGlobalHaltDiagnostics } from '@services/riskApi';
import { accountSnapshotIdentity, fetchBrokerAccountGroup, registerObservedBrokerAccount,
  type BrokerAccountGroup, type BrokerLogicalAccount } from '@services/brokerAccountGroupsApi';
import { useTranslation } from '@i18n';
import styles from './BrokerAccountsModal.module.css';

interface Props {
  profileId: string;
  token: string;
  selectedAccountId: string | null;
  readOnly: boolean;
  onSelect: (account: BrokerLogicalAccount) => void;
  onExecutionTarget?: (accountId: string | null) => void;
}

export default function IBAccountGroup({ profileId, token, selectedAccountId, readOnly, onSelect, onExecutionTarget }: Props) {
  const { i18n } = useTranslation();
  const english = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
  const l = (en: string, zh: string) => english ? en : zh;
  const [group, setGroup] = useState<BrokerAccountGroup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resetTarget, setResetTarget] = useState<(BrokerLogicalAccount & { scopeHash?: string; haltStateHash?: string }) | null>(null);
  const [registration, setRegistration] = useState<BrokerAccountGroup | null>(null);
  const [environment, setEnvironment] = useState<'PAPER' | 'LIVE' | ''>('');
  const [busy, setBusy] = useState(false);
  const [uncertainResets, setUncertainResets] = useState<Set<string>>(() => new Set());
  const [uncertainLabel, setUncertainLabel] = useState(false);
  const pending = useRef(false);
  const alive = useRef(true);
  const contextGeneration = useRef(0);
  const latestRevision = useRef(0);
  const reload = useRef<(verifyLabel?: boolean) => void>(() => {});
  const targetCallback = useRef(onExecutionTarget);
  targetCallback.current = onExecutionTarget;
  useEffect(() => { setResetTarget(null); setRegistration(null); }, [profileId, token, readOnly]);

  useEffect(() => {
    alive.current = true;
    contextGeneration.current += 1;
    latestRevision.current = 0;
    pending.current = false; setBusy(false);
    setGroup(null); setError(null); setNotice(null); setLoadError(null);
    setUncertainResets(new Set()); setUncertainLabel(false);
    let active = true;
    let inFlight = false;
    let refreshPending = false;
    let verifyPending = false;
    let disconnected = false;
    let lastIdentity: string | null = null;
    const load = (verifyLabel = false) => {
      if (inFlight) { refreshPending = true; verifyPending ||= verifyLabel; return; }
      inFlight = true;
      void fetchBrokerAccountGroup(token, profileId).then(value => {
        if (active) {
          if (value.revision < latestRevision.current) return;
          latestRevision.current = value.revision;
          const observed = disconnected ? { ...value.observed, status: 'UNAVAILABLE' as const } : value.observed;
          setGroup(current => current && current.revision > value.revision ? current : { ...value, observed });
          setLoadError(null);
          if (verifyLabel) setUncertainLabel(false);
          targetCallback.current?.(value.execution_account_id);
        }
      }).catch(reason => {
        if (active) setLoadError(reason instanceof Error ? reason.message : 'Account observation unavailable');
      }).finally(() => { inFlight = false; if (active && refreshPending) { refreshPending = false; const verify = verifyPending; verifyPending = false; load(verify); } });
    };
    reload.current = load;
    load();
    const subscription = subscribeWebSocket({
      name: 'ws', tokenProvider: () => token,
      onOpen: () => {
        disconnected = false;
        subscription.send({ action: 'subscribe', topics: ['account.snapshot'] });
        lastIdentity = null;
        load();
      },
      onClose: () => {
        disconnected = true;
        if (active) setGroup(current => current ? { ...current, observed: { ...current.observed, status: 'UNAVAILABLE' } } : current);
      },
      onMessage: raw => {
        try {
          const event = JSON.parse(raw) as { type?: string; event?: string; payload?: unknown; data?: unknown };
          if (event.type !== 'event' || event.event !== 'account.snapshot') return;
          const identity = accountSnapshotIdentity(event.payload ?? event.data, profileId);
          if (identity && identity !== lastIdentity) { lastIdentity = identity; load(); }
        } catch { /* shared socket control frames are not account snapshots */ }
      }
    });
    return () => {
      active = false; alive.current = false;
      contextGeneration.current += 1;
      subscription.send({ action: 'unsubscribe', topics: ['account.snapshot'] });
      subscription.dispose();
    };
  }, [profileId, token]);

  const selected = group?.accounts.find(account => account.id === selectedAccountId) ?? null;
  const label = (account: BrokerLogicalAccount) => `${account.environment_source === 'USER_CONFIRMED' ? account.environment : 'UNKNOWN'} · ${account.display_name || account.masked || l('Registered account', '已登记账户')}`;
  const verifyReset = async (accountId: string, generation: number) => {
    try {
      const current = await fetchGlobalHaltDiagnostics(token, accountId, { fresh: true });
      if (typeof current.daily_halt !== 'boolean' || !(current.halt_until === null ||
          (typeof current.halt_until === 'string' && Number.isFinite(Date.parse(current.halt_until))))) {
        throw new Error('Risk readback is incomplete');
      }
      if (!alive.current || generation !== contextGeneration.current) return;
      setUncertainResets(current => { const next = new Set(current); next.delete(accountId); return next; });
      setError(l('The reset response was not received. Current risk state has been read back; any further reset requires a new confirmation.', '未收到重置结果，已重新读取当前风控状态；再次重置需要重新确认。'));
    } catch {
      if (!alive.current || generation !== contextGeneration.current) return;
      setUncertainResets(current => new Set(current).add(accountId));
      setError(l('Reset outcome is unknown and readback failed. Verify its status before another reset.', '重置结果未知且状态读取失败，请先核对状态，不能直接重复重置。'));
    }
  };
  const reset = async () => {
    if (!resetTarget || pending.current || readOnly) return;
    const target = resetTarget;
    const generation = contextGeneration.current;
    pending.current = true; setBusy(true); setError(null); setNotice(null);
    setResetTarget(null);
    try {
      const result = await clearGlobalHalt(token, target.id, target.scopeHash, target.haltStateHash);
      if (!alive.current || generation !== contextGeneration.current) return;
      if (result.cleared === true && result.currentAccountRiskStillApplies !== true && result.targetChanged !== true) {
        setNotice(l(`${label(target)}: halt cleared. Other accounts were not changed. New risk events may halt again.`, `${label(target)}：已解除该账户暂停，其他账户未更改。新的风险事件仍可能再次触发。`));
      } else {
        setError(l('The selected account is not confirmed clear. Its risk target changed or a new halt applies; refresh its details.', '尚未确认该账户已解除：风险目标可能变化或已有新风控触发，请刷新详情。'));
      }
      setResetTarget(null); reload.current();
    } catch {
      if (alive.current && generation === contextGeneration.current) {
        setUncertainResets(current => new Set(current).add(target.id));
        await verifyReset(target.id, generation);
      }
    } finally { if (alive.current && generation === contextGeneration.current) { pending.current = false; setBusy(false); } }
  };

  const register = async () => {
    if (!registration || !environment || pending.current || readOnly) return;
    const generation = contextGeneration.current;
    pending.current = true; setBusy(true); setError(null);
    setRegistration(null);
    try {
      const result = await registerObservedBrokerAccount(token, registration, environment);
      if (!alive.current || generation !== contextGeneration.current) return;
      if (result.revision >= latestRevision.current) {
        latestRevision.current = result.revision;
        setGroup(result); targetCallback.current?.(result.execution_account_id);
      }
      setNotice(l('Account environment label saved. Gateway was not switched.', '账户环境标签已保存；未切换 Gateway。'));
    } catch {
      if (!alive.current || generation !== contextGeneration.current) return;
      setUncertainLabel(true);
      try {
        const result = await fetchBrokerAccountGroup(token, profileId);
        if (!alive.current || generation !== contextGeneration.current) return;
        if (result.revision >= latestRevision.current) {
          latestRevision.current = result.revision; setGroup(result);
          targetCallback.current?.(result.execution_account_id);
        }
        setUncertainLabel(false);
        setError(l('Label response was not received. Account state was read back; review it before a new confirmation.', '未收到标签保存结果，已重新读取账户状态；请查看后重新确认。'));
      } catch {
        if (alive.current && generation === contextGeneration.current) setError(l('Label outcome is unknown. Refresh observation before trying again.', '标签保存结果未知，请先刷新观察状态再操作。'));
      }
    } finally { if (alive.current && generation === contextGeneration.current) { pending.current = false; setBusy(false); } }
  };

  return <section aria-label={l('IB account group', 'IB 账户组')}>
    <p className={styles.deploymentNotice}>{l('Choose an account to view or reset its risk. Actual Paper/Live switching is performed by the host deployment script, not these account buttons.', '选择账户仅用于查看或重置其风控。真实 Paper/Live 切换由主机部署脚本执行，点击账户按钮不会切换环境。')}</p>
    {error && !resetTarget && !registration ? <p role="alert" className={styles.error}>{error}</p> : null}
    {loadError ? <p role="alert" className={styles.error}>{loadError}</p> : null}
    {notice ? <p role="status">{notice}</p> : null}
    {group ? <>
      <p>{l('Gateway observed', 'Gateway 实际观察')}：{group.observed.status === 'UNAVAILABLE' ? l('Unavailable / reconnecting', '暂不可用 / 重连中') : group.observed.environment_source === 'USER_CONFIRMED' ? group.observed.environment : 'UNKNOWN'} · {group.observed.masked || '—'}</p>
      <div className={styles.actions}>
        {group.accounts.map(account => <button key={account.id} type="button" disabled={busy} aria-pressed={selectedAccountId === account.id} className={selectedAccountId === account.id ? styles.primaryButton : styles.secondaryButton} onClick={() => { setNotice(null); onSelect(account); }}>
          {l('View', '查看')} {label(account)}{account.id === group.observed.account_id ? l(' · Connected', ' · 当前连接') : ''}{account.id === group.execution_account_id ? l(' · Execution target', ' · 执行目标') : ''}{account.status === 'disabled' ? l(' · Retained account', ' · 保留账户') : ''}
        </button>)}
      </div>
      {!group.accounts.length ? <p>{l('No registered accounts yet. Unknown environment is not assumed to be Paper.', '尚无已登记账户；未知环境不会默认视为 Paper。')}</p> : null}
      <div className={styles.actions}>
        <button type="button" className={styles.secondaryButton} onClick={() => reload.current(true)} disabled={busy}>{l('Refresh observation', '刷新观察')}</button>
        {Array.from(uncertainResets).map(accountId => <button key={accountId} type="button" disabled={busy} onClick={() => void verifyReset(accountId, contextGeneration.current)}>{l('Verify reset outcome', '核对重置结果')} · {group.accounts.find(account => account.id === accountId)?.masked || l('Selected account', '所选账户')}</button>)}
        {!readOnly && selected ? <button type="button" className={styles.secondaryButton} disabled={busy || uncertainResets.has(selected.id)} onClick={() => {
          setResetTarget(selected);
          setError(null);
          const generation = contextGeneration.current;
          // Diagnostic identity is not a reset prerequisite. When available,
          // capture its scope for a server-side stale-target check.
          void fetchGlobalHaltDiagnostics(token, selected.id, { fresh: true }).then(result => {
            if (alive.current && generation === contextGeneration.current) setResetTarget(current => current?.id === selected.id ? { ...current, scopeHash: result.riskIdentity?.scopeHash || undefined, haltStateHash: result.haltStateHash || undefined } : current);
          }).catch(() => { /* The explicit logical-account reset remains available. */ });
        }}>{l('Reset selected account halt', '重置选中账户暂停')}</button> : null}
        {!readOnly && group.observed.status !== 'UNAVAILABLE' && group.observed.identity_hash && group.observed.environment_source !== 'USER_CONFIRMED' ? <button type="button" className={styles.secondaryButton} disabled={busy || uncertainLabel} onClick={() => { setRegistration(group); setEnvironment(''); setError(null); }}>{l('Confirm account environment label', '确认账户环境标签')}</button> : null}
      </div>
    </> : <p>{l('Loading registered accounts…', '正在加载已登记账户…')}</p>}
    <Modal open={Boolean(resetTarget)} title={l('Reset this account only', '仅重置此账户')} onClose={() => { if (!busy) setResetTarget(null); }}>
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}
      <p>{resetTarget ? label(resetTarget) : ''}</p>
      <p>{l('This does not switch Gateway, change account bindings, or clear another account. Identity mismatch does not prevent this reset.', '此操作不切换 Gateway、不修改账户绑定，也不解除其他账户风控。连接身份不匹配不影响此账户重置。')}</p>
      <div className={styles.actions}><button type="button" disabled={busy} onClick={() => setResetTarget(null)}>{l('Cancel', '取消')}</button><button type="button" disabled={busy} onClick={() => void reset()}>{l('Confirm reset', '确认重置')}</button></div>
    </Modal>
    <Modal open={Boolean(registration)} title={l('Confirm account environment label', '确认账户环境标签')} onClose={() => { if (!busy) setRegistration(null); }}>
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}
      <p>{registration?.observed.masked}</p>
      <p>{l('Confirm the environment label for the account observed by Gateway. This optional label does not gate trading or risk reset, and does not switch Gateway. Account name and port are not proof.', '确认 Gateway 已观察账户的环境标签。此辅助标签不阻塞交易或风控重置，也不会切换 Gateway；账户名称和端口不是环境证明。')}</p>
      <label>{l('Confirmed environment', '确认的环境')}<select value={environment} disabled={busy} onChange={event => setEnvironment(event.target.value as 'PAPER' | 'LIVE' | '')}><option value="">{l('Select…', '请选择…')}</option><option value="PAPER">PAPER</option><option value="LIVE">LIVE</option></select></label>
      {environment === 'LIVE' ? <p className={styles.error}>{l('LIVE represents a real-money account. Account ledgers and risk remain isolated.', 'LIVE 表示真实资金账户。各账户账本与风控仍独立隔离。')}</p> : null}
      <div className={styles.actions}><button type="button" disabled={busy} onClick={() => setRegistration(null)}>{l('Cancel', '取消')}</button><button type="button" disabled={busy || !environment} onClick={() => void register()}>{l('Save label only', '仅保存标签')}</button></div>
    </Modal>
  </section>;
}

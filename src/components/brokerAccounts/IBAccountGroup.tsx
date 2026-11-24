import { useEffect, useRef, useState } from 'react';
import Modal from '@components/modals/Modal';
import { subscribeWebSocket } from '@services/websocketHub';
import { clearGlobalHalt, fetchGlobalHaltDiagnostics } from '@services/riskApi';
import { accountSnapshotIdentity, fetchBrokerAccountGroup, registerObservedBrokerAccount,
  type BrokerAccountGroup, type BrokerLogicalAccount } from '@services/brokerAccountGroupsApi';
import { useTranslation } from '@i18n';
import styles from './BrokerAccountsModal.module.css';
import IBAccountModeSwitch from './IBAccountModeSwitch';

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
  const currentAccounts = group?.accounts.filter(account => account.identity_status !== 'HISTORY_UNVERIFIED') ?? [];
  const historicalAccounts = group?.accounts.filter(account => account.identity_status === 'HISTORY_UNVERIFIED') ?? [];
  const label = (account: BrokerLogicalAccount) => `${account.identity_status === 'HISTORY_UNVERIFIED' ? l('Historical record · ', '历史记录 · ') : ''}${account.environment_source === 'USER_CONFIRMED' ? account.environment : 'UNKNOWN'} · ${account.display_name || account.masked || l('Registered account', '已登记账户')}`;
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
        const until = result.haltRelease?.until ? new Date(result.haltRelease.until).toLocaleString() : null;
        setNotice(until ? l(`${label(target)}: global halt released until ${until}. Existing order and position limits still apply. Other accounts were not changed.`, `${label(target)}：全局暂停已解除，有效至 ${until}。现有单笔和仓位限额继续生效，其他账户未更改。`) : l(`${label(target)}: halt cleared. Other accounts were not changed.`, `${label(target)}：已解除暂停，其他账户未更改。`));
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
    <IBAccountModeSwitch profileId={profileId} token={token} readOnly={readOnly} onChanged={() => reload.current()} />
    <p className={styles.deploymentNotice}>{l('Choose an account below to view or reset its risk. Use the connection switch above to change Paper/Live.', '下方账户按钮用于查看或重置其风控；使用上方连接切换按钮切换 Paper/Live。')}</p>
    {error && !resetTarget && !registration ? <p role="alert" className={styles.error}>{error}</p> : null}
    {loadError ? <p role="alert" className={styles.error}>{loadError}</p> : null}
    {notice ? <p role="status">{notice}</p> : null}
    {group ? <>
      <p>{l('Gateway observed', 'Gateway 实际观察')}：{group.observed.status === 'UNAVAILABLE' ? l('Unavailable / reconnecting', '暂不可用 / 重连中') : group.observed.environment_source === 'USER_CONFIRMED' ? group.observed.environment : 'UNKNOWN'} · {group.observed.masked || '—'}</p>
      <div className={styles.actions}>
        {currentAccounts.map(account => <button key={account.id} type="button" disabled={busy} aria-pressed={selectedAccountId === account.id} className={selectedAccountId === account.id ? styles.primaryButton : styles.secondaryButton} onClick={() => { setNotice(null); onSelect(account); }}>
          {l('View', '查看')} {label(account)}{account.id === group.observed.account_id ? l(' · Connected', ' · 当前连接') : ''}{account.id === group.execution_account_id ? l(' · Execution target', ' · 执行目标') : ''}{account.status === 'disabled' ? l(' · Retained account', ' · 保留账户') : ''}
        </button>)}
      </div>
      {historicalAccounts.length ? <details open={selected?.identity_status === 'HISTORY_UNVERIFIED' || undefined}>
        <summary>{l('Historical records — identity unavailable', '历史记录 — 身份不可验证')} ({historicalAccounts.length})</summary>
        <p>{l('These retained ledgers are not additional verified IB accounts. Matching masked endings do not prove identity; records and risk histories are never merged.', '这些保留账本不代表额外的已确认 IB 账户。掩码尾号相同不能证明身份，不会合并记录或风控历史。')}</p>
        <div className={styles.actions}>{historicalAccounts.map(account => <button key={account.id} type="button" disabled={busy} aria-pressed={selectedAccountId === account.id} className={selectedAccountId === account.id ? styles.primaryButton : styles.secondaryButton} onClick={() => { setNotice(null); onSelect(account); }}>
          {l('View historical record', '查看历史记录')} · {label(account)}{account.id === group.execution_account_id ? l(' · Execution target', ' · 执行目标') : ''}
        </button>)}</div>
      </details> : null}
      <details>
        <summary>{l('What do these controls do? How do I switch accounts?', '这些按钮有什么用？如何切换账户？')}</summary>
        <ul>
          <li>{l('View selects the details and risk ledger shown here; it does not change the trading account.', '查看仅选择此处显示的详情和风控账本，不改变交易账户。')}</li>
          <li>{l('Refresh observation reloads the connected Gateway identity and registered records; it does not reconnect or switch Gateway.', '刷新观察重新读取 Gateway 连接身份和登记记录，不重连或切换 Gateway。')}</li>
          <li>{l('Reset selected account halt clears only that account’s risk halt after confirmation. It is not a switch or a data reset.', '重置选中账户暂停在确认后仅解除该账户风控暂停，不切换账户，也不清空数据。')}</li>
          <li>{l('Confirm account environment label only records your PAPER/LIVE label for the connected account; it does not switch accounts.', '确认账户环境标签仅记录当前连接账户的 PAPER/LIVE 标签，不切换账户。')}</li>
          <li>{l('Use Switch to PAPER/LIVE above to change the actual connection. The server checks strategies, orders and positions, switches the Gateway, verifies the account and refreshes services. Failures roll back or keep trading blocked for recovery.', '使用上方“切换到 PAPER/LIVE”改变实际连接。服务器检查策略、订单和仓位，切换 Gateway、核验账户并刷新服务；失败时回滚，或保持交易拦截等待恢复。')}</li>
        </ul>
      </details>
      {!group.accounts.length ? <p>{l('No registered accounts yet. Unknown environment is not assumed to be Paper.', '尚无已登记账户；未知环境不会默认视为 Paper。')}</p> : null}
      <div className={styles.actions}>
        <button type="button" className={styles.secondaryButton} onClick={() => reload.current(true)} disabled={busy}>{l('Refresh observation', '刷新观察')}</button>
        {Array.from(uncertainResets).map(accountId => <button key={accountId} type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void verifyReset(accountId, contextGeneration.current)}>{l('Verify reset outcome', '核对重置结果')} · {group.accounts.find(account => account.id === accountId)?.masked || l('Selected account', '所选账户')}</button>)}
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
    <Modal open={Boolean(resetTarget)} title={l('Reset this account only', '仅重置此账户')} onClose={() => { if (!busy) setResetTarget(null); }}
      footer={<>
        <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => setResetTarget(null)}>{l('Cancel', '取消')}</button>
        <button type="button" className={styles.primaryButton} disabled={busy} onClick={() => void reset()}>{l('Confirm reset', '确认重置')}</button>
      </>}>
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}
      <p>{resetTarget ? label(resetTarget) : ''}</p>
      <p>{l('Release this account’s automatic global halt for 24 hours, including across midnight and service restarts. On expiry, the existing policy is evaluated again. Order, position and protective exit limits continue to apply.', '解除该账户自动全局暂停24小时，跨午夜和服务重启仍有效。到期后按原规则重新评估；单笔、仓位和保护性退出限额继续生效。')}</p>
    </Modal>
    <Modal open={Boolean(registration)} title={l('Confirm account environment label', '确认账户环境标签')} onClose={() => { if (!busy) setRegistration(null); }}
      footer={<>
        <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => setRegistration(null)}>{l('Cancel', '取消')}</button>
        <button type="button" className={styles.primaryButton} disabled={busy || !environment} onClick={() => void register()}>{l('Save label only', '仅保存标签')}</button>
      </>}>
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}
      <p>{registration?.observed.masked}</p>
      <p>{l('Confirm the environment label for the account observed by Gateway. This optional label does not gate trading or risk reset, and does not switch Gateway. Account name and port are not proof.', '确认 Gateway 已观察账户的环境标签。此辅助标签不阻塞交易或风控重置，也不会切换 Gateway；账户名称和端口不是环境证明。')}</p>
      <label>{l('Confirmed environment', '确认的环境')}<select value={environment} disabled={busy} onChange={event => setEnvironment(event.target.value as 'PAPER' | 'LIVE' | '')}><option value="">{l('Select…', '请选择…')}</option><option value="PAPER">PAPER</option><option value="LIVE">LIVE</option></select></label>
      {environment === 'LIVE' ? <p className={styles.error}>{l('LIVE represents a real-money account. Account ledgers and risk remain isolated.', 'LIVE 表示真实资金账户。各账户账本与风控仍独立隔离。')}</p> : null}
    </Modal>
  </section>;
}


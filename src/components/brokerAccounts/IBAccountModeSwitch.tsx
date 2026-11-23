import { useEffect, useRef, useState } from 'react';
import Modal from '@components/modals/Modal';
import { useTranslation } from '@i18n';
import { fetchIBAccountMode, switchIBAccountMode, recoverIBAccountMode, ibModeTerminal,
  type IBAccountMode, type IBModeSnapshot } from '@services/ibAccountModeApi';
import styles from './BrokerAccountsModal.module.css';
import { subscribeWebSocket } from '@services/websocketHub';

interface Props { profileId: string; token: string; readOnly: boolean; onChanged?: () => void }
export default function IBAccountModeSwitch({ profileId, token, readOnly, onChanged }: Props) {
  const { i18n } = useTranslation();
  const en = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
  const l = (english: string, chinese: string) => en ? english : chinese;
  const unavailableMessage = useRef('');
  unavailableMessage.current = l('Connection status unavailable', '无法读取连接状态');
  const [state, setState] = useState<IBModeSnapshot | null>(null);
  const [target, setTarget] = useState<IBAccountMode | null>(null);
  const [confirmLive, setConfirmLive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const pending = useRef(false);
  const generation = useRef(0);
  const refresh = useRef<() => Promise<void>>(async () => {});
  const callback = useRef(onChanged); callback.current = onChanged;
  useEffect(() => {
    const scopeGeneration = generation;
    const context = ++scopeGeneration.current;
    let active = true;
    let notifiedId = '', reading = false, dirty = false;
    setState(null); setTarget(null); setError(null); setUncertain(false); setBusy(false); pending.current = false;
    const load = async () => {
      if (readOnly) return;
      dirty = true;
      if (reading) return;
      reading = true;
      while (dirty && active) {
        dirty = false;
        try {
          const next = await fetchIBAccountMode(token, profileId);
          if (!active || scopeGeneration.current !== context) return;
          setState(next); setError(null); setUncertain(false);
          if (next.operation && ibModeTerminal(next.operation) && !next.gate_active && notifiedId !== next.operation.operation_id) {
            if (notifiedId || pending.current) callback.current?.();
            notifiedId = next.operation.operation_id;
          } else if (next.operation && !ibModeTerminal(next.operation)) {
            notifiedId = 'pending';
          }
        } catch (reason) {
          if (active && scopeGeneration.current === context) setError(reason instanceof Error ? reason.message : unavailableMessage.current);
        }
      }
      reading = false;
    };
    refresh.current = load;
    if (readOnly) return () => { active = false; scopeGeneration.current++; };
    const topic = 'broker.profile.operation';
    const subscription = subscribeWebSocket({name:'ib-account-mode',path:'/ws/events',tokenProvider:()=>token,
      onOpen:()=>{if(active){subscription.send({action:'subscribe',topics:[topic]});void load();}},
      onMessage:raw=>{
        try{
          const event=JSON.parse(raw);
          if(active&&event.type==='event'&&event.event===topic&&event.payload?.profile_id===profileId
            &&event.payload?.operation_type==='ib_account_mode')void load();
        }catch{/* Ignore non-JSON frames. */}
      },
    });
    void load();
    return () => { active = false; scopeGeneration.current++; subscription.dispose(); };
  }, [profileId, token, readOnly]);
  const submit = async (recover = false) => {
    if (pending.current || readOnly || (!recover && (!state || !target))) return;
    const context = generation.current;
    const nextMode = target;
    pending.current = true; setBusy(true); setError(null); setTarget(null);
    try {
      const operation = recover ? await recoverIBAccountMode(token, profileId) :
        await switchIBAccountMode(token, profileId, state!, nextMode!, confirmLive, crypto.randomUUID());
      if (generation.current !== context) return;
      setState(current => current ? { ...current, operation, gate_active: !ibModeTerminal(operation) } : current);
      await refresh.current();
    } catch (reason) {
      if (generation.current !== context) return;
      // A lost acknowledgement is never treated as a failed mutation/retry.
      setUncertain(true);
      setError(reason instanceof Error ? reason.message : l('Switch outcome unknown; refresh status', '切换结果未知，请刷新状态'));
    } finally {
      if (generation.current === context) { pending.current = false; setBusy(false); }
    }
  };
  const blocked = busy || uncertain || !state?.connected || !state.mode || !state.identity_hash || state.gate_active || !ibModeTerminal(state.operation);
  if (readOnly) return null;
  return <section aria-label={l('IB Paper/Live connection', 'IB Paper/Live 连接')}>
    <p>{l('Trading connection', '交易连接')}：<strong>{state?.mode?.toUpperCase() ?? l('Unverified', '尚未确认')}</strong></p>
    <p>{l('Stop strategies and cancel open orders before switching. Strategies stay stopped after switching.', '切换前请停止策略并撤销未完成订单。切换后策略保持停止。')}</p>
    <div className={styles.actions}>
      {(['paper', 'live'] as const).map(mode => <button key={mode} type="button" disabled={blocked || state?.mode === mode}
        className={styles.secondaryButton} onClick={() => { setTarget(mode); setConfirmLive(false); }}>
        {l('Switch to', '切换到')} {mode.toUpperCase()}</button>)}
      <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void refresh.current()}>{l('Refresh switch status', '刷新切换状态')}</button>
      {state?.recovery_required ? <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void submit(true)}>{l('Restore previous connection', '恢复原连接')}</button> : null}
    </div>
    {state?.operation ? <p role="status">{l('Switch status', '切换状态')}：{state.operation.status}
      {state.operation.error_message ? ` · ${state.operation.error_message}` : ''}
      {state.operation.blockers?.map(item => <span key={item.code}> · {item.message}</span>)}</p> : null}
    {error ? <p role="alert" className={styles.error}>{error}</p> : null}
    <Modal open={target !== null} title={l(`Switch IB to ${target?.toUpperCase() ?? ''}`, `将 IB 切换到 ${target?.toUpperCase() ?? ''}`)}
      onClose={() => { if (!busy) setTarget(null); }}
      footer={<>
        <button type="button" className={styles.secondaryButton} onClick={() => setTarget(null)}>{l('Cancel', '取消')}</button>
        <button type="button" className={styles.primaryButton} disabled={blocked || (target === 'live' && !confirmLive)} onClick={() => void submit()}>{l('Confirm connection switch', '确认切换连接')}</button>
      </>}>
      <p>{l('The connection will be interrupted while the Gateway and broker services switch. Account histories and risk ledgers are retained separately.', '切换 Gateway 和券商服务期间连接会中断，账户历史与风控账本将分别保留。')}</p>
      {target === 'live' ? <label className={styles.connectionConfirmation}><input type="checkbox" checked={confirmLive} onChange={event => setConfirmLive(event.target.checked)} />
        {l('I confirm switching to the real-money LIVE account.', '我确认切换到使用真实资金的 LIVE 账户。')}</label> : null}
    </Modal>
  </section>;
}

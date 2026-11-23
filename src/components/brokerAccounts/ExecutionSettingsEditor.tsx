import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@i18n';
import {
  fetchAccountOrderSettings, fetchGlobalExecutionSettings, saveAccountOrderSettings, saveGlobalExecutionSettings,
  type AccountOrderSettings, type GlobalExecutionSettings, type SettingsSnapshot
} from '@services/executionSettingsApi';
import OrderPreferenceFields from './OrderPreferenceFields';
import styles from './BrokerAccountsModal.module.css';

interface Props { token: string; profileId?: string; readOnly: boolean; onDirtyChange: (dirty: boolean) => void; onSaved?: (settings: GlobalExecutionSettings) => void }
interface Draft {
  revision: number;
  global: GlobalExecutionSettings;
  account?: AccountOrderSettings;
  defaults: GlobalExecutionSettings | AccountOrderSettings;
}

export default function ExecutionSettingsEditor({ token, profileId, readOnly, onDirtyChange, onSaved }: Props) {
  const { i18n } = useTranslation();
  const english = (i18n.resolvedLanguage ?? i18n.language).startsWith('en');
  const l = (en: string, zh: string) => english ? en : zh;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    setDraft(null); setError(null); setSaving(false);
    const request = profileId ? fetchAccountOrderSettings(token, profileId).then(result => ({ revision: result.revision, global: result.global.settings, account: result.settings, defaults: result.defaults })) :
      fetchGlobalExecutionSettings(token).then(result => ({ revision: result.revision, global: result.settings, defaults: result.defaults }));
    void request.then(result => { if (current === generation.current) setDraft(result); }).catch(reason => { if (current === generation.current) setError(String(reason instanceof Error ? reason.message : reason)); });
    return () => { generation.current = current + 1; };
  }, [token, profileId, retry]);

  const change = (next: Draft) => { setDraft(next); onDirtyChange(true); };
  const save = async () => {
    if (!draft || readOnly || saving) return;
    const current = generation.current;
    setSaving(true); setError(null);
    try {
      if (profileId && draft.account) {
        const result = await saveAccountOrderSettings(token, profileId, { revision: draft.revision, settings: draft.account });
        if (current !== generation.current) return;
        setDraft({ ...draft, revision: result.revision, account: result.settings });
      } else {
        const result: SettingsSnapshot<GlobalExecutionSettings> = await saveGlobalExecutionSettings(token, { revision: draft.revision, settings: draft.global });
        if (current !== generation.current) return;
        setDraft({ ...draft, revision: result.revision, global: result.settings });
        onSaved?.(result.settings);
      }
      onDirtyChange(false);
    } catch (reason) {
      if (current === generation.current) setError(String(reason instanceof Error ? reason.message : reason));
    } finally { if (current === generation.current) setSaving(false); }
  };

  return <form className={styles.executionForm} onSubmit={event => { event.preventDefault(); void save(); }}>
    <p>{l('Inheritance: global → account → asset class → instrument → deployment preference. Broker capabilities and global limits remain mandatory.', '继承顺序：全局 → 账户 → 资产类别 → 具体合约 → 部署偏好。经纪商能力和全局限制始终必须满足。')}</p>
    <p>{l('Ordinary exit preferences do not replace protective stop orders.', '普通退出订单偏好不替代保护性止损订单。')}</p>
    {error ? <div role="alert" className={styles.error}>{error} <button type="button" className={styles.secondaryButton} disabled={saving} onClick={() => {
      if (draft && !globalThis.confirm(l('Discard edits and reload settings?', '放弃当前编辑并重新加载设置？'))) return;
      onDirtyChange(false); setRetry(value => value + 1);
    }}>{l('Reload', '重新加载')}</button></div> : null}
    {!draft && !error ? <p>{l('Loading execution settings…', '正在加载执行设置…')}</p> : null}
    {draft ? <>
      <OrderPreferenceFields value={draft.account?.preferences ?? draft.global.defaults} defaults={draft.global.defaults} inherited={Boolean(profileId)} disabled={readOnly || saving} onChange={preferences => change(draft.account ? { ...draft, account: { ...draft.account, preferences } } : { ...draft, global: { ...draft.global, defaults: { ...draft.global.defaults, ...preferences } } })} />
      {draft.account ? <section className={styles.assetRules}><h4>{l('Asset exceptions', '按资产设置例外')}</h4>
        {draft.account.assetRules.map((rule, index) => <fieldset key={rule.ruleId} disabled={readOnly || saving}><legend>{l('Asset rule', '资产规则')} {index + 1}</legend>
          <label>{l('Match', '匹配范围')}<select value={rule.assetClass !== undefined ? 'class' : 'instrument'} onChange={event => {
            const next = { ruleId: rule.ruleId, preferences: rule.preferences, ...(event.target.value === 'class' ? { assetClass: 'STK' } : { instrumentId: '' }) };
            change({ ...draft, account: { ...draft.account!, assetRules: draft.account!.assetRules.map((item, i) => i === index ? next : item) } });
          }}><option value="class">{l('Asset class', '资产类别')}</option><option value="instrument">{l('Exact instrument ID', '精确合约 ID')}</option></select></label>
          <label>{rule.assetClass !== undefined ? l('Asset class', '资产类别') : l('Canonical instrument ID', '标准合约 ID')}{rule.assetClass !== undefined ? <select value={rule.assetClass} onChange={event => change({ ...draft, account: { ...draft.account!, assetRules: draft.account!.assetRules.map((item, i) => i === index ? { ...item, assetClass: event.target.value } : item) } })}>{[['STK', l('Stocks', '股票')], ['FUT', l('Futures', '期货')], ['OPT', l('Options', '期权')], ['CRYPTO_SPOT', l('Crypto spot', '加密现货')], ['CRYPTO_PERPETUAL', l('Crypto perpetual', '加密永续')], ['CASH', l('Forex', '外汇')]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select> : <input required value={rule.instrumentId ?? ''} onChange={event => change({ ...draft, account: { ...draft.account!, assetRules: draft.account!.assetRules.map((item, i) => i === index ? { ...item, instrumentId: event.target.value } : item) } })} />}</label>
          <OrderPreferenceFields value={rule.preferences} defaults={draft.global.defaults} inherited disabled={readOnly || saving} onChange={preferences => change({ ...draft, account: { ...draft.account!, assetRules: draft.account!.assetRules.map((item, i) => i === index ? { ...item, preferences } : item) } })} />
          {!readOnly ? <button type="button" className={styles.secondaryButton} onClick={() => change({ ...draft, account: { ...draft.account!, assetRules: draft.account!.assetRules.filter((_, i) => i !== index) } })}>{l('Remove exception', '移除例外')}</button> : null}
        </fieldset>)}
        {!readOnly ? <button type="button" className={styles.secondaryButton} disabled={saving || draft.account.assetRules.length >= 200} onClick={() => change({ ...draft, account: { ...draft.account!, assetRules: [...draft.account!.assetRules, { ruleId: crypto.randomUUID(), assetClass: 'STK', preferences: {} }] } })}>{l('Add asset exception', '添加资产例外')}</button> : null}
      </section> : <fieldset className={styles.form} disabled={readOnly || saving}><legend>{l('System limits', '系统限制')}</legend>
        <label>{l('Quote age ceiling (seconds)', '行情延迟上限（秒）')}<input required type="number" min={.01} max={300} step={.01} value={Number.isNaN(draft.global.quoteAgeCeilingSeconds) ? '' : draft.global.quoteAgeCeilingSeconds} onChange={event => change({ ...draft, global: { ...draft.global, quoteAgeCeilingSeconds: event.target.value === '' ? NaN : Number(event.target.value) } })} /></label>
        <label>{l('Request timeout (seconds)', '请求超时（秒）')}<input required type="number" min={.01} max={120} step={.01} value={Number.isNaN(draft.global.requestTimeoutSeconds) ? '' : draft.global.requestTimeoutSeconds} onChange={event => change({ ...draft, global: { ...draft.global, requestTimeoutSeconds: event.target.value === '' ? NaN : Number(event.target.value) } })} /></label>
        <label><input type="checkbox" checked={draft.global.allowMarketFallback} onChange={event => change({ ...draft, global: { ...draft.global, allowMarketFallback: event.target.checked } })} />{l('Permit market fallback', '允许使用转市价机制')}</label>
      </fieldset>}
      {!readOnly ? <div className={styles.actions}><button type="button" className={styles.secondaryButton} disabled={saving} onClick={() => change(draft.account ? { ...draft, account: structuredClone(draft.defaults as AccountOrderSettings) } : { ...draft, global: structuredClone(draft.defaults as GlobalExecutionSettings) })}>{l('Restore defaults', '恢复默认')}</button><button type="submit" className={styles.primaryButton} disabled={saving}>{saving ? l('Saving…', '保存中…') : l('Save settings', '保存设置')}</button></div> : null}
    </> : null}
  </form>;
}

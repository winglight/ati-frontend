import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchAccountRiskSettings, saveGlobalRiskSettings, type GlobalRiskSettingsPayload } from '@services/riskApi';
import { useTranslation } from '@i18n';
import styles from './BrokerAccountsModal.module.css';

interface Props {
  accountId: string;
  token: string;
  readOnly: boolean;
  onDirtyChange: (dirty: boolean) => void;
}

type NumericField = Exclude<keyof GlobalRiskSettingsPayload, 'weekend_force_close'>;
const fields: Array<{ key: NumericField; en: string; zh: string; min: number; step: number; optional?: boolean; factor?: number; max?: number }> = [
  { key: 'max_drawdown_ratio', en: 'Maximum intraday equity drawdown (%)', zh: '日内账户净值最大回撤（%）', min: 0, max: 100, step: .01, factor: 100 },
  { key: 'max_loss_streak_trades', en: 'Consecutive losing trades', zh: '连续亏损笔数', min: 1, step: 1 },
  { key: 'consecutive_loss_days_threshold', en: 'Consecutive losing days', zh: '连续亏损天数', min: 1, step: 1 },
  { key: 'halt_duration_days', en: 'Trading halt duration (days)', zh: '暂停交易天数', min: 1, step: 1 },
  { key: 'single_trade_max_loss', en: 'Maximum loss per trade (account currency)', zh: '单笔最大亏损（账户币种）', min: .01, step: .01, optional: true },
  { key: 'daily_max_loss', en: 'Maximum daily loss (account currency)', zh: '每日最大亏损（账户币种）', min: .01, step: .01, optional: true }
];

export default function BrokerAccountRiskSettings({ accountId, token, readOnly, onDirtyChange }: Props) {
  const { i18n } = useTranslation();
  const english = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
  const l = (en: string, zh: string) => english ? en : zh;
  const [values, setValues] = useState<Partial<Record<NumericField, string>>>({});
  const [weekend, setWeekend] = useState(false);
  const [defaults, setDefaults] = useState<GlobalRiskSettingsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const active = useRef(false);
  const restore = useCallback((settings: GlobalRiskSettingsPayload) => {
    setValues(Object.fromEntries(fields.map(field => [field.key, settings[field.key] == null ? '' : String(Number(settings[field.key]) * (field.factor ?? 1))])));
    setWeekend(settings.weekend_force_close ?? false);
  }, []);

  useEffect(() => {
    let current = true;
    active.current = true;
    setLoaded(false);
    setError(null);
    void fetchAccountRiskSettings(token, accountId).then(response => {
      if (!current) return;
      restore(response.settings);
      setDefaults(response.defaults);
      setLoaded(true);
    }).catch(reason => { if (current) setError(String(reason instanceof Error ? reason.message : reason)); });
    return () => { current = false; active.current = false; };
  }, [accountId, token, retry, restore]);

  const save = async () => {
    const payload = Object.fromEntries(fields.map(field => [field.key, values[field.key] === '' && field.optional ? null : Number(values[field.key]) / (field.factor ?? 1)])) as unknown as GlobalRiskSettingsPayload;
    payload.weekend_force_close = weekend;
    setSaving(true);
    setError(null);
    try {
      const saved = await saveGlobalRiskSettings(token, accountId, payload);
      if (!active.current) return;
      restore(saved);
      onDirtyChange(false);
    } catch (reason) {
      if (active.current) setError(String(reason instanceof Error ? reason.message : reason));
    } finally {
      if (active.current) setSaving(false);
    }
  };

  return <form className={styles.form} onSubmit={event => { event.preventDefault(); if (!readOnly && loaded && !saving) void save(); }}>
    <p>{l('Settings apply only to this account. Saving does not clear an existing trading halt.', '设置仅作用于当前查看的账户；保存不会解除已有交易暂停。')}</p>
    {error ? <div role="alert" className={styles.error}>{error}{!loaded ? <button type="button" onClick={() => setRetry(value => value + 1)}>{l('Retry', '重试')}</button> : null}</div> : null}
    {!loaded && !error ? <p>{l('Loading account settings…', '正在加载账户设置…')}</p> : null}
    {loaded ? <>
      {fields.map(field => <label key={field.key}>{l(field.en, field.zh)}<input type="number" required={!field.optional} min={field.min} max={field.max} step={field.step} value={values[field.key] ?? ''} placeholder={field.optional ? l('Not enabled', '未启用') : undefined} disabled={readOnly || saving} onChange={event => { setValues(previous => ({ ...previous, [field.key]: event.target.value })); onDirtyChange(true); }} /></label>)}
      <label><input type="checkbox" disabled={readOnly || saving} checked={weekend} onChange={event => { setWeekend(event.target.checked); onDirtyChange(true); }} />{l('Close before weekend / scheduled halt', '周末／例行停盘前强制平仓')}</label>
      {!readOnly ? <div className={styles.actions}><button type="button" className={styles.secondaryButton} disabled={!defaults || saving} onClick={() => { if (defaults) { restore(defaults); onDirtyChange(true); } }}>{l('Restore defaults', '恢复默认')}</button><button type="submit" className={styles.primaryButton} disabled={saving}>{saving ? l('Saving…', '保存中…') : l('Save account risk', '保存账户风控')}</button></div> : null}
    </> : null}
  </form>;
}

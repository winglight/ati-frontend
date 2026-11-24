import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchAccountRiskSettings, saveGlobalRiskSettings, RiskApiError, type GlobalRiskSettingsPayload, type PositionLimitSymbol } from '@services/riskApi';
import { useTranslation } from '@i18n';
import Modal from '@components/modals/Modal';
import styles from './BrokerAccountsModal.module.css';

interface Props {
  accountId: string;
  adapterId?: string;
  environment?: string;
  token: string;
  readOnly: boolean;
  onDirtyChange: (dirty: boolean) => void;
}

type NumericField = Exclude<keyof GlobalRiskSettingsPayload, 'weekend_force_close' | 'stop_loss_execution' | 'position_quantity_limits'>;
const fields: Array<{ key: NumericField; en: string; zh: string; min: number; step: number; optional?: boolean; factor?: number; max?: number }> = [
  { key: 'max_drawdown_ratio', en: 'Maximum intraday equity drawdown (%)', zh: '日内账户净值最大回撤（%）', min: 0, max: 100, step: .01, factor: 100 },
  { key: 'max_loss_streak_trades', en: 'Consecutive losing trades', zh: '连续亏损笔数', min: 1, step: 1 },
  { key: 'consecutive_loss_days_threshold', en: 'Consecutive losing days', zh: '连续亏损天数', min: 1, step: 1 },
  { key: 'halt_duration_days', en: 'Trading halt duration (days)', zh: '暂停交易天数', min: 1, step: 1 },
  { key: 'single_trade_max_loss', en: 'Maximum loss per trade (account currency)', zh: '单笔最大亏损（账户币种）', min: .01, step: .01, optional: true },
  { key: 'daily_max_loss', en: 'Maximum daily loss (account currency)', zh: '每日最大亏损（账户币种）', min: .01, step: .01, optional: true }
];

export default function BrokerAccountRiskSettings({ accountId, adapterId, environment, token, readOnly, onDirtyChange }: Props) {
  const { i18n } = useTranslation();
  const english = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
  const l = (en: string, zh: string) => english ? en : zh;
  const [values, setValues] = useState<Partial<Record<NumericField, string>>>({});
  const [weekend, setWeekend] = useState(false);
  const [stopExecution, setStopExecution] = useState<'broker_stp' | 'risk_market'>('broker_stp');
  const [quantityLimits, setQuantityLimits] = useState<Record<PositionLimitSymbol, string>>({ MNQ: '', QQQ: '' });
  const quantitySymbols: PositionLimitSymbol[] = [];
  if (adapterId === 'ibkr_paper' && (environment === 'PAPER' || environment === 'LIVE')) quantitySymbols.push('MNQ');
  if ((adapterId === 'ibkr_paper' || adapterId === 'alpaca_paper') && environment === 'PAPER') quantitySymbols.push('QQQ');
  const [defaults, setDefaults] = useState<GlobalRiskSettingsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [configurationRequired, setConfigurationRequired] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  const savePending = useRef(false);
  const [result, setResult] = useState<{ success: boolean; message: string } | null>(null);
  const restore = useCallback((settings: GlobalRiskSettingsPayload) => {
    setValues(Object.fromEntries(fields.map(field => [field.key, settings[field.key] == null ? '' : String(Number(settings[field.key]) * (field.factor ?? 1))])));
    setWeekend(settings.weekend_force_close ?? false);
    setStopExecution(settings.stop_loss_execution ?? 'broker_stp');
    setQuantityLimits({
      MNQ: String(settings.position_quantity_limits?.MNQ ?? ''),
      QQQ: String(settings.position_quantity_limits?.QQQ ?? ''),
    });
  }, []);

  useEffect(() => {
    let current = true;
    const scope = ++generation.current;
    savePending.current = false;
    setSaving(false);
    setResult(null);
    setLoaded(false);
    setError(null);
    setConfigurationRequired(false);
    setDefaults(null);
    setValues({});
    setWeekend(false);
    setQuantityLimits({ MNQ: '', QQQ: '' });
    void fetchAccountRiskSettings(token, accountId).then(response => {
      if (!current) return;
      restore(response.settings);
      setDefaults(response.defaults);
      setLoaded(true);
    }).catch(reason => {
      if (!current) return;
      setError(String(reason instanceof Error ? reason.message : reason));
      if (reason instanceof RiskApiError && reason.status === 409 && reason.message.startsWith('ACCOUNT_RISK_SETTINGS_REQUIRED')) {
        // Missing policy is not a usable default or a legacy-derived draft.
        setConfigurationRequired(true);
        setLoaded(true);
      }
    });
    return () => { current = false; generation.current = scope + 1; };
  }, [accountId, token, retry, restore]);

  const save = async () => {
    if (savePending.current) return;
    const scope = generation.current;
    setResult(null);
    const invalid = fields.some(field => {
      const raw = (values[field.key] ?? '').trim();
      if (!raw) return !field.optional;
      const value = Number(raw);
      return !Number.isFinite(value) || value < field.min || (field.max != null && value > field.max)
        || (field.step === 1 && !Number.isInteger(value));
    });
    if (invalid) {
      const message = l('Enter valid values for every required account risk field before saving.', '保存前请为所有必填账户风控字段输入有效数值。');
      setError(message);
      setResult({ success: false, message });
      return;
    }
    const payload = Object.fromEntries(fields.map(field => [field.key, !(values[field.key] ?? '').trim() && field.optional ? null : Number(values[field.key]) / (field.factor ?? 1)])) as unknown as GlobalRiskSettingsPayload;
    payload.weekend_force_close = weekend;
    payload.stop_loss_execution = stopExecution;
    if (quantitySymbols.length) {
      const caps: GlobalRiskSettingsPayload['position_quantity_limits'] = {};
      for (const symbol of quantitySymbols) {
        const raw = quantityLimits[symbol].trim();
        if (!raw) continue;
        const quantity = Number(raw);
        if (!Number.isSafeInteger(quantity) || quantity < 1) {
          const message = l('Position quantity limits must be positive whole numbers.', '持仓数量上限必须为正整数。');
          setError(message);
          setResult({ success: false, message });
          return;
        }
        caps[symbol] = quantity;
      }
      payload.position_quantity_limits = caps;
    }
    savePending.current = true;
    setSaving(true);
    setError(null);
    try {
      const saved = await saveGlobalRiskSettings(token, accountId, payload);
      if (generation.current !== scope) return;
      restore(saved);
      setConfigurationRequired(false);
      onDirtyChange(false);
      setResult({ success: true, message: l('Account risk settings saved. Existing trading halts are unchanged.', '账户风控设置已保存，已有交易暂停状态保持不变。') });
    } catch (reason) {
      if (generation.current === scope) {
        const message = String(reason instanceof Error ? reason.message : reason);
        setError(message);
        setResult({ success: false, message });
      }
    } finally {
      if (generation.current === scope) { savePending.current = false; setSaving(false); }
    }
  };

  return <><form noValidate className={styles.form} onSubmit={event => { event.preventDefault(); if (!readOnly && loaded && !saving) void save(); }}>
    <p>{l('Settings apply only to this account. Saving does not clear an existing trading halt.', '设置仅作用于当前查看的账户；保存不会解除已有交易暂停。')}</p>
    {error ? <div role="alert" className={styles.error}>{error}{!loaded ? <button type="button" className={styles.secondaryButton} onClick={() => setRetry(value => value + 1)}>{l('Retry', '重试')}</button> : null}</div> : null}
    {!loaded && !error ? <p>{l('Loading account settings…', '正在加载账户设置…')}</p> : null}
    {configurationRequired ? <p role="status">{l('Account risk settings are missing; checks requiring these settings cannot be evaluated. Any legacy configuration shown is reference only, not effective for this account. Enter and save a complete account policy; no fallback values have been copied. This does not add an entry block or clear an existing halt.', '缺少账户级风控配置，依赖这些配置的检查无法评估。若显示旧配置，其仅供参考，未生效到账户。请完整填写并明确保存；此表单未复制任何回退值。此状态不新增开仓阻断，也不会解除已有风控暂停。')}</p> : null}
    {loaded ? <>
      <label>{l('Stop-loss execution', '止损执行方式')}<select value={stopExecution} disabled={readOnly || saving}
        onChange={event => { setStopExecution(event.target.value === 'risk_market' ? 'risk_market' : 'broker_stp'); onDirtyChange(true); }}>
        <option value="broker_stp">{l('Broker stop order (STP)', '券商止损单（STP）')}</option>
        <option value="risk_market">{l('Risk market exit on price crossing', '风控订阅触价后市价平仓')}</option>
      </select></label>
      {fields.map(field => <label key={field.key}>{l(field.en, field.zh)}<input type="number" required={!field.optional} min={field.min} max={field.max} step={field.step} value={values[field.key] ?? ''} placeholder={field.optional ? l('Not enabled', '未启用') : undefined} disabled={readOnly || saving} onChange={event => { setValues(previous => ({ ...previous, [field.key]: event.target.value })); onDirtyChange(true); }} /></label>)}
      {quantitySymbols.length ? <fieldset className={styles.form}>
        <legend>{l('Position quantity limits', '持仓数量上限')}</legend>
        <p>{l('Each limit caps both the size of an opening order and the total position after it fills.', '每项上限同时约束单笔开仓数量及成交后的合计持仓。')}</p>
        {quantitySymbols.map(symbol => <label key={symbol}>
          {symbol === 'MNQ' ? l('MNQ futures (contracts)', 'MNQ 期货（手）') : l('QQQ ETF (shares)', 'QQQ ETF（股）')}
          <input type="number" min={1} max={Number.MAX_SAFE_INTEGER} step={1} value={quantityLimits[symbol]}
            placeholder={environment === 'LIVE' ? l('Required for live futures', '实盘期货必填') : l('No limit', '无上限')}
            disabled={readOnly || saving} onChange={event => {
              setQuantityLimits(previous => ({ ...previous, [symbol]: event.target.value }));
              onDirtyChange(true);
            }} />
        </label>)}
      </fieldset> : null}
      <label><input type="checkbox" disabled={readOnly || saving} checked={weekend} onChange={event => { setWeekend(event.target.checked); onDirtyChange(true); }} />{l('Close before weekend / scheduled halt', '周末／例行停盘前强制平仓')}</label>
      {!readOnly ? <div className={styles.actions}><button type="button" className={styles.secondaryButton} disabled={!defaults || saving} onClick={() => { if (defaults) { restore(defaults); onDirtyChange(true); } }}>{l('Restore defaults', '恢复默认')}</button><button type="submit" className={styles.primaryButton} disabled={saving}>{saving ? l('Saving…', '保存中…') : l('Save account risk', '保存账户风控')}</button></div> : null}
    </> : null}
  </form>
    <Modal open={result !== null} title={result?.success ? l('Saved', '保存成功') : l('Save failed', '保存失败')}
      onClose={() => setResult(null)} actions={[{ label: l('OK', '确定') }]}>
      <p role={result?.success ? 'status' : 'alert'}>{result?.message}</p>
    </Modal>
  </>;
}


import type { OrderPreferences } from '@services/executionSettingsApi';
import { useTranslation } from '@i18n';
import styles from './BrokerAccountsModal.module.css';

interface Props {
  value: Partial<OrderPreferences>;
  defaults: OrderPreferences;
  inherited?: boolean;
  disabled: boolean;
  onChange: (value: Partial<OrderPreferences>) => void;
}
const fields = [
  { key: 'entryOrderType', en: 'Entry order', zh: '入场订单', options: ['MKT', 'LMT'] },
  { key: 'exitOrderType', en: 'Ordinary exit order', zh: '普通退出订单', options: ['MKT', 'LMT'] },
  { key: 'timeInForce', en: 'Time in force', zh: '订单有效期', options: ['BROKER_DEFAULT', 'DAY', 'GTC', 'IOC', 'FOK'] },
  { key: 'limitOffsetTicks', en: 'Limit offset (ticks)', zh: '限价偏移（tick 数）', min: 0, max: 100, step: 1 },
  { key: 'quoteMaxAgeSeconds', en: 'Maximum quote age (seconds)', zh: '行情最大允许延迟（秒）', min: .01, max: 300, step: .01 },
  { key: 'marketFallback', en: 'Allow market fallback', zh: '允许转市价', options: ['false', 'true'] }
] as const;

export default function OrderPreferenceFields({ value, defaults, inherited = false, disabled, onChange }: Props) {
  const { i18n } = useTranslation();
  const english = (i18n.resolvedLanguage ?? i18n.language).startsWith('en');
  return <div className={styles.form}>{fields.map(field => {
    const overridden = value[field.key] !== undefined;
    const update = (raw: string) => onChange({ ...value, [field.key]: field.key === 'marketFallback' ? raw === 'true' : 'options' in field ? raw : Number(raw) });
    return <div key={field.key} className={styles.preferenceField}>
      {inherited ? <label className={styles.inheritControl}><input type="checkbox" disabled={disabled} checked={overridden} onChange={event => {
        const next = { ...value };
        if (event.target.checked) Object.assign(next, { [field.key]: defaults[field.key] });
        else delete next[field.key];
        onChange(next);
      }} />{english ? 'Override' : '单独设置'} {english ? field.en : field.zh}</label> : null}
      {overridden || !inherited ? <label>{english ? field.en : field.zh}{'options' in field ?
        <select disabled={disabled} value={String(value[field.key])} onChange={event => update(event.target.value)}>{field.options.map(option => <option key={option} value={option}>{option === 'BROKER_DEFAULT' ? (english ? 'Broker default' : '经纪商默认') : option === 'true' ? (english ? 'Allowed' : '允许') : option === 'false' ? (english ? 'Disabled' : '不允许') : option}</option>)}</select> :
        <input type="number" required min={field.min} max={field.max} step={field.step} disabled={disabled} value={value[field.key] === undefined || Number.isNaN(value[field.key]) ? '' : Number(value[field.key])} onChange={event => onChange({ ...value, [field.key]: event.target.value === '' ? NaN : Number(event.target.value) })} />
      }</label> : <small>{english ? 'Inherited from the preceding matching level' : '继承前一级匹配设置'}</small>}
    </div>;
  })}</div>;
}

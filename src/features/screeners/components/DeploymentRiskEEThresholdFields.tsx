import type { SpecRiskEEEditablePayload } from '@services/specApi';
import { useTranslation } from '@i18n';
import styles from './screeners.module.css';

const labels: Record<string, { en: string; zh: string }> = {
  value: { en: 'Distance', zh: '距离' }, rr: { en: 'Take-profit target', zh: '止盈目标' }, atrMultiple: { en: 'ATR multiple', zh: 'ATR 倍数' }, atrMultiplier: { en: 'ATR multiple', zh: 'ATR 倍数' },
  riskRatio: { en: 'Take-profit risk multiple', zh: '止盈风险倍数' }, activateAtRR: { en: 'Activation profit', zh: '启动盈利' }, activationR: { en: 'Activation profit', zh: '启动盈利' },
  maxRiskPerTrade: { en: 'Risk per trade limit', zh: '每笔风险上限' }, maxDailyLoss: { en: 'Daily loss limit', zh: '每日亏损上限' }, maxQuantity: { en: 'Order quantity limit', zh: '单笔数量上限' },
  maxSymbolPosition: { en: 'Position limit per symbol', zh: '单标的仓位上限' }, maxOpenPositions: { en: 'Open-position limit', zh: '持仓数量上限' },
  maxTradesPerDay: { en: 'Daily trade limit', zh: '每日交易次数上限' }, maxHoldingBars: { en: 'Maximum holding bars', zh: '最长持仓 Bar 数' },
  offsetR: { en: 'Break-even offset', zh: '保本偏移' }, offsetRR: { en: 'Break-even offset', zh: '保本偏移' }, offsetPoints: { en: 'Protection offset', zh: '保护偏移' },
  givebackRatio: { en: 'Profit giveback ratio', zh: '利润回吐比例' }, minimumLockedR: { en: 'Minimum locked profit', zh: '最低锁定盈利' }, distance: { en: 'Protection distance', zh: '保护距离' },
  fraction: { en: 'Retracement ratio', zh: '回撤比例' }, bufferAtr: { en: 'ATR buffer', zh: 'ATR 缓冲' }, threshold: { en: 'Stage activation threshold', zh: '阶段启动阈值' }, minimumBars: { en: 'Minimum holding bars', zh: '最少持仓 Bar 数' },
};
const ruleLabel = (rule = '', language: 'en' | 'zh' = 'zh') => {
  for (const [prefix, en, zh] of [['hard_stop', 'Initial stop', '初始止损'], ['take_profit', 'Take profit', '止盈'],
    ['trailing_stop', 'Trailing protection', '追踪保护'], ['break_even', 'Break even', '保本'], ['time_stop', 'Time exit', '限时退出']]) {
    if (rule.startsWith(prefix)) return language === 'en' ? en : zh;
  }
  return rule;
};

export const deploymentThresholdLabel = (field: NonNullable<SpecRiskEEEditablePayload['thresholds']>[number], language: 'en' | 'zh' = 'zh') =>
  `${field.section === 'risk' ? 'Risk' : 'EE'} · ${ruleLabel(field.rule, language)} · ${labels[field.parameter ?? '']?.[language] ?? field.parameter ?? ''}`;

export const invalidDeploymentThresholds = (value: SpecRiskEEEditablePayload | null): boolean =>
  Boolean(value?.thresholds?.some((field) => !Number.isFinite(field.value)
    || (typeof field.minimum === 'number' && field.value < field.minimum) || (field.exclusiveMinimum && field.value <= 0)
    || (field.integer && !Number.isInteger(field.value))));

export default function DeploymentRiskEEThresholdFields({ value, onChange, section }: {
  value: SpecRiskEEEditablePayload;
  onChange: (value: SpecRiskEEEditablePayload) => void;
  section?: 'risk' | 'ee';
}) {
  const { i18n } = useTranslation();
  const language: 'en' | 'zh' = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? 'en' : 'zh';
  const l = (en: string, zh: string) => language === 'en' ? en : zh;
  return <>
    <div className={styles.fieldLabel}><strong>{l('Risk & EE · deployment thresholds', 'Risk & EE · 部署阈值')}</strong>
      <span>{l('Adjust values of existing rules. Rule modes, timeframes, and account settings remain inherited.', '调整已有规则的数值；规则模式、周期和账户设置保持继承。')}</span></div>
    {(value.thresholds ?? []).filter((field) => !section || field.section === section).map((field) => <label key={field.key} className={styles.fieldLabel}>
      <span title={field.rule}>{deploymentThresholdLabel(field, language)}{field.unit ? ` (${field.unit})` : ''}</span>
      <input type="number" required min={field.exclusiveMinimum ? undefined : field.minimum ?? undefined}
        step={field.integer ? '1' : 'any'} value={Number.isFinite(field.value) ? field.value : ''}
        onChange={(event) => onChange({ ...value, thresholds: value.thresholds?.map((item) => item.key === field.key
          ? { ...item, value: event.target.valueAsNumber } : item) })} />
    </label>)}
    {!value.thresholds?.length && <span>{l('This strategy has no thresholds that can be adjusted during deployment.', '此策略未定义可在部署时调整的阈值。')}</span>}
  </>;
}

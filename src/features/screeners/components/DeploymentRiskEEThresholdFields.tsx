import type { SpecRiskEEEditablePayload } from '@services/specApi';
import styles from './screeners.module.css';

const labels: Record<string, string> = {
  value: '距离', rr: '止盈目标', atrMultiple: 'ATR 倍数', atrMultiplier: 'ATR 倍数',
  riskRatio: '止盈风险倍数', activateAtRR: '启动盈利', activationR: '启动盈利',
  maxRiskPerTrade: '每笔风险上限', maxDailyLoss: '每日亏损上限', maxQuantity: '单笔数量上限',
  maxSymbolPosition: '单标的仓位上限', maxOpenPositions: '持仓数量上限',
  maxTradesPerDay: '每日交易次数上限', maxHoldingBars: '最长持仓 Bar 数',
  offsetR: '保本偏移', offsetRR: '保本偏移', offsetPoints: '保护偏移',
  givebackRatio: '利润回吐比例', minimumLockedR: '最低锁定盈利', distance: '保护距离',
  fraction: '回撤比例', bufferAtr: 'ATR 缓冲', threshold: '阶段启动阈值', minimumBars: '最少持仓 Bar 数',
};
const ruleLabel = (rule = '') => {
  for (const [prefix, label] of [['hard_stop', '初始止损'], ['take_profit', '止盈'],
    ['trailing_stop', '追踪保护'], ['break_even', '保本'], ['time_stop', '限时退出']]) {
    if (rule.startsWith(prefix)) return label;
  }
  return rule;
};

export const deploymentThresholdLabel = (field: NonNullable<SpecRiskEEEditablePayload['thresholds']>[number]) =>
  `${field.section === 'risk' ? 'Risk' : 'EE'} · ${ruleLabel(field.rule)} · ${labels[field.parameter ?? ''] ?? field.parameter ?? ''}`;

export const invalidDeploymentThresholds = (value: SpecRiskEEEditablePayload | null): boolean =>
  Boolean(value?.thresholds?.some((field) => !Number.isFinite(field.value)
    || (typeof field.minimum === 'number' && field.value < field.minimum) || (field.exclusiveMinimum && field.value <= 0)
    || (field.integer && !Number.isInteger(field.value))));

export default function DeploymentRiskEEThresholdFields({ value, onChange, section }: {
  value: SpecRiskEEEditablePayload;
  onChange: (value: SpecRiskEEEditablePayload) => void;
  section?: 'risk' | 'ee';
}) {
  return <>
    <div className={styles.fieldLabel}><strong>Risk & EE · 部署阈值</strong>
      <span>调整已有规则的数值；规则模式、周期和账户设置保持继承。</span></div>
    {(value.thresholds ?? []).filter((field) => !section || field.section === section).map((field) => <label key={field.key} className={styles.fieldLabel}>
      <span title={field.rule}>{deploymentThresholdLabel(field)}{field.unit ? ` (${field.unit})` : ''}</span>
      <input type="number" required min={field.exclusiveMinimum ? undefined : field.minimum ?? undefined}
        step={field.integer ? '1' : 'any'} value={Number.isFinite(field.value) ? field.value : ''}
        onChange={(event) => onChange({ ...value, thresholds: value.thresholds?.map((item) => item.key === field.key
          ? { ...item, value: event.target.valueAsNumber } : item) })} />
    </label>)}
    {!value.thresholds?.length && <span>此策略未定义可在部署时调整的阈值。</span>}
  </>;
}

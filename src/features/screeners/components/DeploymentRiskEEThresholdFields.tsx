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
  const riskRules: Record<string, { en: string; zh: string }> = {
    max_trades: { en: 'Daily trade limit', zh: '每日交易次数' },
    max_trades_per_day: { en: 'Daily trade limit', zh: '每日交易次数' },
    max_order_quantity: { en: 'Order quantity', zh: '订单数量' },
    max_risk_per_trade: { en: 'Risk per trade', zh: '每笔风险' },
    max_symbol_position: { en: 'Position per symbol', zh: '单标的仓位' },
    max_open_positions: { en: 'Open positions', zh: '持仓数量' },
    max_position_age: { en: 'Position age', zh: '持仓时长' },
    max_notional: { en: 'Order notional', zh: '订单名义金额' },
    daily_max_loss: { en: 'Daily loss', zh: '每日亏损' },
  };
  if (riskRules[rule]) return riskRules[rule][language];
  for (const [prefix, en, zh] of [['hard_stop', 'Initial stop', '初始止损'], ['take_profit', 'Take profit', '止盈'],
    ['trailing_stop', 'Trailing protection', '追踪保护'], ['break_even', 'Break even', '保本'], ['time_stop', 'Time exit', '限时退出']]) {
    if (rule.startsWith(prefix)) return language === 'en' ? en : zh;
  }
  return rule.replace(/[_.-]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
};

type Threshold = NonNullable<SpecRiskEEEditablePayload['thresholds']>[number];
const groups = [
  { key: 'preEntry', section: 'risk', en: 'Pre-entry', zh: '入场前' },
  { key: 'order', section: 'risk', en: 'Order', zh: '订单' },
  { key: 'position', section: 'risk', en: 'Position', zh: '持仓' },
  { key: 'account', section: 'risk', en: 'Account', zh: '账户' },
  { key: 'initial', section: 'ee', en: 'Initial protection', zh: '初始保护' },
  { key: 'tracking', section: 'ee', en: 'Staged protection', zh: '分阶段保护' },
  { key: 'profit', section: 'ee', en: 'Break-even floors and profit realization', zh: '保本底线与利润兑现' },
  { key: 'state', section: 'ee', en: 'Optional exits', zh: '可选退出' },
] as const;

const thresholdGroup = (field: Threshold): string => {
  const rule = field.rule ?? '';
  if (field.section === 'risk') {
    // Match Studio's semantic grouping, including packages with legacy scopes.
    if (['max_order_quantity', 'max_quantity', 'max_notional', 'max_risk_per_trade'].includes(rule)
      || ['maxRiskPerTrade', 'maxQuantity'].includes(field.parameter ?? '')) return 'order';
    if (['max_symbol_position', 'max_open_positions', 'max_position_age', 'max_unrealized_loss'].includes(rule)
      || ['maxSymbolPosition', 'maxOpenPositions', 'maxPositionFraction'].includes(field.parameter ?? '')) return 'position';
    const scope = field.key.split('/')[2];
    if (['preEntry', 'order', 'position', 'account'].includes(scope)) return scope;
    if (field.parameter === 'maxDailyLoss' || rule === 'daily_max_loss') return 'account';
    return 'preEntry';
  }
  if (rule.startsWith('trailing') || field.key.includes('/protectionStages/')) return 'tracking';
  if (rule.startsWith('hard_stop')) return 'initial';
  const layerIndex = field.key.split('/').indexOf('layers');
  const layer = layerIndex < 0 ? '' : field.key.split('/')[layerIndex + 1];
  if (layer === 'state' || rule.startsWith('time_stop')) return 'state';
  if (layer === 'profit' || rule.startsWith('take_profit') || rule.startsWith('break_even')) return 'profit';
  return 'initial';
};

const thresholdRuleKey = (field: Threshold): string => {
  const parts = field.key.split('/');
  const paramsIndex = parts.indexOf('params');
  return paramsIndex < 0 ? field.rule ?? field.key : parts.slice(0, paramsIndex).join('/');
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
  const fields = (value.thresholds ?? []).filter((field) => !section || field.section === section);
  return <div className={styles.deploymentThresholds}>
    <div className={styles.fieldLabel}><strong>{l('Risk & EE Spec', 'Risk & EE Spec')}</strong>
      <span>{l('Adjust values of existing rules. Rule modes, timeframes, and account settings remain inherited.', '调整已有规则的数值；规则模式、周期和账户设置保持继承。')}</span></div>
    {(['risk', 'ee'] as const).filter((kind) => !section || section === kind).map((kind) => {
      const sectionFields = fields.filter((field) => (field.section ?? 'ee') === kind);
      if (!sectionFields.length) return null;
      return <section key={kind} className={styles.deploymentSpecSection} aria-label={kind === 'risk' ? 'Risk Spec' : 'EE Spec'}>
        <h3>{kind === 'risk' ? 'Risk Spec' : 'EE Spec'}</h3>
        {groups.filter((group) => group.section === kind).map((group) => {
          const groupFields = sectionFields.filter((field) => thresholdGroup(field) === group.key);
          if (!groupFields.length) return null;
          const rules = [...new Set(groupFields.map(thresholdRuleKey))];
          return <fieldset key={group.key} className={styles.deploymentThresholdGroup}>
            <legend>{group[language]}</legend>
            <div className={styles.deploymentRuleGrid}>{rules.map((key) => {
              const ruleFields = groupFields.filter((field) => thresholdRuleKey(field) === key);
              return <div key={key} className={styles.deploymentRuleCard}>
                <strong>{ruleLabel(ruleFields[0].rule, language)}</strong>
                <div className={styles.deploymentParameterGrid}>{ruleFields.map((field) => <label key={field.key} className={styles.fieldLabel}>
                  <span title={field.rule}>{labels[field.parameter ?? '']?.[language] ?? field.parameter}{field.unit ? ` (${field.unit})` : ''}</span>
                  <input type="number" required aria-label={`${deploymentThresholdLabel(field, language)}${field.unit ? ` (${field.unit})` : ''}`}
                    min={field.exclusiveMinimum ? undefined : field.minimum ?? undefined} step={field.integer ? '1' : 'any'}
                    value={Number.isFinite(field.value) ? field.value : ''}
                    onChange={(event) => onChange({ ...value, thresholds: value.thresholds?.map((item) => item.key === field.key
                      ? { ...item, value: event.target.valueAsNumber } : item) })} />
                </label>)}</div>
              </div>;
            })}</div>
          </fieldset>;
        })}
      </section>;
    })}
    {!fields.length && <span>{l('This strategy has no thresholds that can be adjusted during deployment.', '此策略未定义可在部署时调整的阈值。')}</span>}
  </div>;
}

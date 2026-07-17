import clsx from 'clsx';
import PanelCard, { PanelAction } from './PanelCard';
import i18n, { useTranslation } from '@i18n';
import styles from './RiskRulesPanel.module.css';
import type { RiskRuleItem } from '../types';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

interface RiskRulesPanelProps {
  rules: RiskRuleItem[];
  onViewRule: (rule: RiskRuleItem) => void;
  onEditRule?: (rule: RiskRuleItem) => void;
  onToggleRule?: (rule: RiskRuleItem) => void;
  onRefresh?: () => void;
}

const formatNumber = (value?: number | null, digits = 2): string => {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return '-';
  }
  return value.toFixed(digits);
};

const formatLastEvent = (timestamp?: string | null): string => {
  if (!timestamp) {
    return '—';
  }
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toLocaleString();
};

const parseExitConfig = (notes?: string | null): Record<string, unknown> | null => {
  if (!notes) {
    return null;
  }
  const text = notes.trim();
  if (!text.startsWith('exit_config:')) {
    return null;
  }
  const payload = text.slice('exit_config:'.length).trim();
  if (!payload) {
    return null;
  }
  try {
    const parsed = JSON.parse(payload);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

const formatExitModeLabel = (mode?: string | null): string => {
  const key = (mode ?? '').trim().toLowerCase();
  if (key === 'atr') {
    return 'ATR';
  }
  if (key === 'trail_atr') {
    return l('Trailing ATR', '追踪 ATR');
  }
  if (key === 'fixed_rr') {
    return l('Fixed RR', '固定 RR');
  }
  return l('Strategy Exit', '策略退出');
};

const STOP_MODE_LABELS: Record<string, string> = {
  fixed_price: l('Fixed Price', '固定价格'),
  offset: l('Offset', '偏移'),
  atr: 'ATR',
  inherit: l('Inherit Template', '继承模板')
};

const TP_MODE_LABELS: Record<string, string> = {
  fixed_price: l('Fixed Price', '固定价格'),
  offset: l('Offset', '偏移'),
  rr: 'RR',
  partial: l('Partial', '分批'),
  atr: 'ATR',
  inherit: l('Inherit Template', '继承模板')
};

const toText = (value?: unknown): string => {
  if (typeof value === 'string') {
    return value;
  }
  if (value == null) {
    return '';
  }
  return String(value);
};

const formatRuleTypeLabel = (rule: RiskRuleItem): string => {
  const exitConfig = parseExitConfig(rule.notes);
  if (exitConfig && rule.symbol) {
    return formatExitModeLabel((exitConfig.exit_mode as string | undefined) ?? null);
  }
  if (rule.type === 'atr_trailing') {
    return l('ATR Trailing', 'ATR 跟踪');
  }
  return rule.type === 'trailing' ? l('Price Trailing', '价格跟踪') : l('Fixed', '固定');
};

const isTemplateRule = (rule: RiskRuleItem): boolean => {
  const notes = (rule.notes ?? '').toLowerCase();
  return !rule.symbol && notes.includes('template_name');
};

const formatRuleSymbolLabel = (rule: RiskRuleItem, globalLabel: string): string => {
  if (rule.symbol) {
    return rule.symbol;
  }
  const notes = (rule.notes ?? '').toLowerCase();
  if (notes.includes('template_name')) {
    return l('Template', '模板');
  }
  return globalLabel;
};

const formatStopModeLabel = (rule: RiskRuleItem): string => {
  const exitConfig = parseExitConfig(rule.notes);
  if (exitConfig && rule.symbol) {
    const mode = toText(exitConfig.stop_loss_mode).trim().toLowerCase();
    return STOP_MODE_LABELS[mode] ?? (mode ? mode : '—');
  }
  return rule.type === 'atr_trailing' ? 'ATR' : l('Offset', '偏移');
};

const formatTakeModeLabel = (rule: RiskRuleItem): string => {
  const exitConfig = parseExitConfig(rule.notes);
  if (exitConfig && rule.symbol) {
    const mode = toText(exitConfig.take_profit_mode).trim().toLowerCase();
    return TP_MODE_LABELS[mode] ?? (mode ? mode : '—');
  }
  return rule.type === 'atr_trailing' ? 'ATR' : l('Offset', '偏移');
};

const formatStopConfigLabel = (rule: RiskRuleItem): string => {
  const exitConfig = parseExitConfig(rule.notes);
  if (exitConfig && rule.symbol) {
    const mode = toText(exitConfig.stop_loss_mode).trim().toLowerCase();
    const price = Number(exitConfig.stop_loss_price);
    const offset = Number(exitConfig.stop_loss_offset);
    if (mode === 'fixed_price' && Number.isFinite(price)) {
      return l(`Fixed ${formatNumber(price)}`, `固定价 ${formatNumber(price)}`);
    }
    if (mode === 'atr' && Number.isFinite(offset)) {
      return `ATR×${formatNumber(offset)}`;
    }
    if (mode === 'offset' && Number.isFinite(offset)) {
      return l(`Offset ${formatNumber(offset)}`, `偏移 ${formatNumber(offset)}`);
    }
    if (mode === 'inherit') {
      return l('Inherit Template', '继承模板');
    }
    return '—';
  }
  if (rule.stopLossOffset != null && !Number.isNaN(rule.stopLossOffset)) {
    return l(`Offset ${formatNumber(rule.stopLossOffset)}`, `偏移 ${formatNumber(rule.stopLossOffset)}`);
  }
  return '—';
};

const formatTakeConfigLabel = (rule: RiskRuleItem): string => {
  const exitConfig = parseExitConfig(rule.notes);
  if (exitConfig && rule.symbol) {
    const mode = toText(exitConfig.take_profit_mode).trim().toLowerCase();
    const price = Number(exitConfig.take_profit_price);
    const offset = Number(exitConfig.take_profit_offset);
    if (mode === 'fixed_price' && Number.isFinite(price)) {
      return l(`Fixed ${formatNumber(price)}`, `固定价 ${formatNumber(price)}`);
    }
    if (mode === 'atr' && Number.isFinite(offset)) {
      return `ATR×${formatNumber(offset)}`;
    }
    if (mode === 'rr' && Number.isFinite(offset)) {
      return `RR×${formatNumber(offset)}`;
    }
    if (mode === 'offset' && Number.isFinite(offset)) {
      return l(`Offset ${formatNumber(offset)}`, `偏移 ${formatNumber(offset)}`);
    }
    if (mode === 'partial') {
      return l('Partial Take Profit', '分批止盈');
    }
    if (mode === 'inherit') {
      return l('Inherit Template', '继承模板');
    }
    return '—';
  }
  if (rule.takeProfitOffset != null && !Number.isNaN(rule.takeProfitOffset)) {
    return l(`Offset ${formatNumber(rule.takeProfitOffset)}`, `偏移 ${formatNumber(rule.takeProfitOffset)}`);
  }
  return '—';
};

function RiskRulesPanel({ rules, onViewRule, onEditRule, onToggleRule, onRefresh }: RiskRulesPanelProps) {
  const { t } = useTranslation();
  const actions: PanelAction[] = [onRefresh ? { label: t('dashboard.risk_rules.actions.refresh'), onClick: onRefresh } : null].filter(Boolean) as PanelAction[];
  const visibleRules = rules.filter((rule) => !isTemplateRule(rule));

  return (
    <PanelCard title={t('dashboard.risk_rules.title')} actions={actions}>
      <div className={styles.tableScroller}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>{t('dashboard.risk_rules.columns.symbol')}</th>
              <th>{t('dashboard.risk_rules.columns.status')}</th>
              <th>{l('Exit Mode', '退出模式')}</th>
              <th>{l('SL Mode', 'SL 模式')}</th>
              <th>{l('TP Mode', 'TP 模式')}</th>
              <th>{l('SL Configuration', 'SL 配置')}</th>
              <th>{l('TP Configuration', 'TP 配置')}</th>
              <th>{t('dashboard.risk_rules.columns.latest_event')}</th>
              <th>{t('dashboard.risk_rules.columns.events_count')}</th>
              <th>{t('dashboard.risk_rules.columns.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {visibleRules.map((rule) => (
              <tr key={rule.id}>
                <td>
                  <button type="button" className={styles.ruleButton} onClick={() => onViewRule(rule)}>
                    {formatRuleSymbolLabel(rule, t('dashboard.risk_rules.global'))}
                  </button>
                </td>
                <td className={rule.enabled ? styles.enabled : styles.disabled}>
                  {rule.enabled
                    ? t('dashboard.risk_rules.status.enabled')
                    : t('dashboard.risk_rules.status.disabled')}
                </td>
                <td>{formatRuleTypeLabel(rule)}</td>
                <td>{formatStopModeLabel(rule)}</td>
                <td>{formatTakeModeLabel(rule)}</td>
                <td>{formatStopConfigLabel(rule)}</td>
                <td>{formatTakeConfigLabel(rule)}</td>
                <td>{formatLastEvent(rule.metrics?.lastEventAt)}</td>
                <td>{rule.metrics?.events ?? 0}</td>
                <td>
                  <div className={styles.rowActions}>
                    <button type="button" className={styles.actionButton} onClick={() => onViewRule(rule)}>
                      {l('Details', '详情')}
                    </button>
                    {onEditRule ? (
                      <button type="button" className={styles.actionButton} onClick={() => onEditRule(rule)}>
                        {l('Edit', '编辑')}
                      </button>
                    ) : null}
                    {onToggleRule ? (
                      <button
                        type="button"
                        className={clsx(
                          styles.actionButton,
                          rule.enabled ? styles.toggleDisable : styles.toggleEnable
                        )}
                        onClick={() => onToggleRule(rule)}
                      >
                        {rule.enabled
                          ? t('dashboard.risk_rules.actions.disable')
                          : t('dashboard.risk_rules.actions.enable')}
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </PanelCard>
  );
}

export default RiskRulesPanel;

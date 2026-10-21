import i18n from '@i18n';
import type { SpecRuntimeEventSummary } from '@services/specApi';

const localize = (en: string, zh: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? en : zh;

// Read-only presentation of a narrowly identified non-entry observation.
// Do not reinterpret actual execution failures, or infer current EE policy from old logs.
export const describeExitSignalObservation = (
  event: SpecRuntimeEventSummary
): { label: string; message: string } | null => {
  const payload = event.payload;
  if (event.eventType !== 'signal' || event.eventName !== 'signal.ignored'
    || !payload || payload.orderSubmitted !== false
    || payload.reason !== 'action_not_supported_by_entry_order_path'
    || payload.error || !String(payload.symbol ?? '').trim()
    || !['info', 'warning'].includes(event.severity)) return null;
  const action = String(payload.action ?? '').trim().toUpperCase();
  if (action !== 'EXIT_LONG' && action !== 'EXIT_SHORT') return null;
  const details: Record<string, [string, string]> = {
    exit_signal_observation_exit_engine_missing: ['No exit engine was configured at the time.', '当时未配置退出引擎。'],
    exit_signal_observation_exit_engine_disabled: ['The exit engine was disabled at the time.', '当时退出引擎已关闭。'],
    exit_signal_observation_strategy_exit_policy_missing: ['No strategy exit policy was configured at the time.', '当时未配置策略退出规则。'],
    exit_signal_observation_reverse_signal_rule_missing: ['No reverse-signal exit rule was configured at the time.', '当时未配置反向信号退出规则。'],
    exit_signal_observation_reverse_signal_rule_disabled: ['The reverse-signal exit rule was disabled at the time.', '当时反向信号退出规则已关闭。'],
    exit_signal_observation_not_consumed_by_risk_route: ['Risk did not consume this exit signal.', 'Risk 未处理该退出信号。'],
    exit_signal_observation_ml_authority: ['This signal remained under ML authority.', '该信号由 ML 执行权限路径管理。']
  };
  const detail = details[String(payload.observationReason ?? '')];
  return {
    label: `${action} · ${localize('Observed', '仅观察')}`,
    message: [
      localize('Exit observed only; no entry order submitted.', '仅记录退出信号，未提交入场订单。'),
      detail ? localize(...detail) : null,
      localize('Exit execution is not verified.', '不代表退出已执行。')
    ].filter(Boolean).join(' ')
  };
};

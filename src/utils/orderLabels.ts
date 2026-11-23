import type { OrderItem } from '@features/dashboard/types';
import i18n from '../i18n';

const AUTO_STOP_REASON_PREFIX = 'auto_stop:';

// Map auto-stop reason codes to translation keys
const AUTO_STOP_REASON_KEYS: Record<string, string> = {
  loss_breach: 'dashboard.orders.card.origin.auto_stop.reason.loss_breach'
};

const RISK_RULE_LABEL_KEYS: Record<string, string> = {
  TP: 'dashboard.orders.card.origin.risk.tp',
  TIME: 'dashboard.orders.card.origin.risk.time',
  SL: 'dashboard.orders.card.origin.risk.sl'
};

const normaliseOrderTag = (value: string | null | undefined): string | null => {
  if (!value) {
    return null;
  }
  const text = value.trim();
  if (!text) {
    return null;
  }
  // Keep generic English for unknown tags; these are rarely shown
  if (text === 'reverse-position') {
    return i18n.t('dashboard.orders.card.origin.tags.reverse_order', 'reverse order');
  }
  if (text === 'close-position') {
    return i18n.t('dashboard.orders.card.origin.tags.close_order', 'close order');
  }
  return text;
};

const hasVersionSuffix = (value: string): boolean => /\bv[12]\b/i.test(value) || /spec v[12]/i.test(value);

const inferSpecFlavor = (order: OrderItem): 'v1' | 'v2' | null => {
  if (order.packageId != null || order.deploymentId != null) {
    return 'v2';
  }
  return null;
};

const decorateStrategyLabel = (order: OrderItem, value: string | null): string | null => {
  if (!value) {
    return null;
  }
  if (value === 'EE' || value === '手动' || value === '系统' || value === '策略') {
    return value;
  }
  if (hasVersionSuffix(value)) {
    return value;
  }
  const flavor = inferSpecFlavor(order);
  if (flavor === null) {
    return value;
  }
  return `${value} ${flavor}`;
};

export const resolveOrderSourceLabel = (order: OrderItem): string => {
  const candidates = [order.orderSource, order.source];
  for (const candidate of candidates) {
    if (candidate?.trim().toLowerCase() === 'agent') return 'Agent';
    const label = normaliseOrderTag(candidate);
    if (label) {
      return label;
    }
  }
  return '—';
};

export const resolveOrderStrategyLabel = (order: OrderItem): string => {
  const rawSource = order.orderSource ?? order.source ?? '';
  const source = typeof rawSource === 'string' ? rawSource.trim().toLowerCase() : '';
  if (source === 'agent') return 'Agent';
  if (source === 'copilot') return 'Copilot';
  const notes = (order.notes ?? '').toLowerCase();
  const ruleId = (order.ruleId ?? '').toLowerCase();
  const strategyName = normaliseOrderTag(order.strategyName) ?? normaliseOrderTag(order.strategy);
  const decoratedStrategyName = decorateStrategyLabel(order, strategyName);
  const isStrategyIntentExit = source === 'risk' && Boolean(strategyName) && notes.includes('strategy intent');
  const isExitEngineOrder =
    ruleId.includes('exit rule:') || notes.includes('exit rule:') || notes.includes('exit_config:') || notes.includes('strategy_exit');

  if (isStrategyIntentExit && decoratedStrategyName) {
    return `${i18n.t('dashboard.orders.card.origin.strategy_prefix')}-${decoratedStrategyName}`;
  }

  if (source === 'risk') {
    if (ruleId.split(':').pop() === 'no_overnight_positions' || order.exitReasonSemantic === 'session_close') {
      return `${i18n.t('dashboard.orders.card.origin.risk_prefix')}-${i18n.t('dashboard.orders.card.position_effect.session_close')}`;
    }
    if (order.exitReasonSemantic === 'take_profit') {
      return `${i18n.t('dashboard.orders.card.origin.risk_prefix')}-${i18n.t('dashboard.orders.card.origin.risk.tp')}`;
    }
    if (isExitEngineOrder) {
      const riskExit = i18n.language === 'zh' ? '退出' : 'Exit';
      return `${i18n.t('dashboard.orders.card.origin.risk_prefix')}-${riskExit}`;
    }
    const ruleCode = (order.ruleId ?? '').toUpperCase();
    switch (ruleCode) {
      case 'TP':
        return `${i18n.t('dashboard.orders.card.origin.risk_prefix')}-${i18n.t('dashboard.orders.card.origin.risk.tp')}`;
      case 'TIME':
        return `${i18n.t('dashboard.orders.card.origin.risk_prefix')}-${i18n.t('dashboard.orders.card.origin.risk.time')}`;
      case 'SL':
      default:
        return `${i18n.t('dashboard.orders.card.origin.risk_prefix')}-${i18n.t('dashboard.orders.card.origin.risk.sl')}`;
    }
  }
  if (source === 'strategy') {
    if (decoratedStrategyName) {
      return `${i18n.t('dashboard.orders.card.origin.strategy_prefix')}-${decoratedStrategyName}`;
    }
    return i18n.t('dashboard.orders.card.origin.strategy_prefix');
  }

  const candidates = [decoratedStrategyName, order.ruleId, order.source, order.orderSource];
  for (const candidate of candidates) {
    if (candidate?.trim().toLowerCase() === 'agent') return 'Agent';
    const label = normaliseOrderTag(candidate);
    if (label) {
      return label;
    }
  }
  return '—';
};

const resolveAutoStopReasonLabel = (notes: OrderItem['notes']): string | null => {
  if (!notes || typeof notes !== 'string') {
    return null;
  }

  if (!notes.includes(AUTO_STOP_REASON_PREFIX)) {
    return null;
  }

  const match = notes.match(/auto_stop:([a-zA-Z0-9_-]+)/);
  if (!match) {
    return null;
  }

  const reasonCode = match[1].trim().toLowerCase();
  const defaultLabel = i18n.t('dashboard.orders.card.origin.auto_stop.default');
  if (!reasonCode) {
    return defaultLabel;
  }

  const key = AUTO_STOP_REASON_KEYS[reasonCode];
  if (key) {
    return i18n.t(key);
  }
  const l = i18n.language === 'zh' ? '（' : '(';
  const r = i18n.language === 'zh' ? '）' : ')';
  return `${defaultLabel}${l}${reasonCode}${r}`;
};

export const resolveOrderOriginLabel = (order: OrderItem): string | null => {
  const rawSource = order.orderSource ?? order.source ?? '';
  const source = typeof rawSource === 'string' ? rawSource.trim().toLowerCase() : '';
  const notes = (order.notes ?? '').toLowerCase();
  const ruleId = (order.ruleId ?? '').toLowerCase();

  const autoStopReasonLabel = resolveAutoStopReasonLabel(order.notes);

  if (source === 'manual' || source === 'dashboard') {
    const base = i18n.t('dashboard.orders.card.origin.manual');
    if (!autoStopReasonLabel) {
      return base;
    }
    const l = i18n.language === 'zh' ? '（' : '(';
    const r = i18n.language === 'zh' ? '）' : ')';
    return `${base}${l}${autoStopReasonLabel}${r}`;
  }

  if (
    source === 'risk'
    && (
      ruleId.includes('exit rule:')
      || notes.includes('exit rule:')
      || notes.includes('exit_config:')
      || notes.includes('strategy_exit')
    )
  ) {
    return 'EE';
  }

  const strategyLabel = resolveOrderStrategyLabel(order);
  const baseLabel = strategyLabel === '—' ? null : strategyLabel;

  if (!autoStopReasonLabel) {
    return baseLabel;
  }

  if (baseLabel) {
    const l = i18n.language === 'zh' ? '（' : '(';
    const r = i18n.language === 'zh' ? '）' : ')';
    return `${baseLabel}${l}${autoStopReasonLabel}${r}`;
  }

  return autoStopReasonLabel;
};

export const resolveOrderActionStatus = (order: OrderItem, fallback?: string): string => {
  const normalizeTag = (value: unknown): string | null => {
    if (typeof value !== 'string') {
      return null;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    return trimmed.toLowerCase();
  };

  const raw = order.raw && typeof order.raw === 'object' ? (order.raw as Record<string, unknown>) : null;
  const rawPayload =
    raw && typeof raw.raw_payload === 'object' && raw.raw_payload
      ? (raw.raw_payload as Record<string, unknown>)
      : null;
  const rawMetadata =
    raw && typeof raw.metadata === 'object' && raw.metadata
      ? (raw.metadata as Record<string, unknown>)
      : null;
  const rawPayloadMetadata =
    rawPayload && typeof rawPayload.metadata === 'object' && rawPayload.metadata
      ? (rawPayload.metadata as Record<string, unknown>)
      : null;

  const sources = [
    order.source,
    order.orderSource,
    order.strategyName,
    order.strategy,
    raw?.source,
    raw?.order_source,
    raw?.strategy_name,
    raw?.strategy,
    rawPayload?.source,
    rawPayload?.strategy_name,
    rawPayload?.strategy
  ]
    .map(normalizeTag)
    .filter((value): value is string => Boolean(value));
  const notes = (order.notes ?? '').toLowerCase();
  const ruleId = (order.ruleId ?? '').toLowerCase();

  const labelOpen = i18n.t('dashboard.orders.card.position_effect.open', 'Entry');
  const labelClose = i18n.t('dashboard.orders.card.position_effect.close', 'Exit');
  const labelExit = i18n.t('dashboard.orders.card.position_effect.exit', 'Exit');
  const labelTakeProfit = i18n.t('dashboard.orders.card.position_effect.take_profit', 'Take Profit');
  const labelStopLoss = i18n.t('dashboard.orders.card.position_effect.stop_loss', 'Stop Loss');
  const labelTimeout = i18n.t('dashboard.orders.card.position_effect.timeout', 'Timeout');
  const labelRiskPrefix = i18n.t('dashboard.orders.card.origin.risk_prefix');
  const executionKind = (order.executionKind ?? '').trim().toLowerCase();
  const reasonValue = [order.exitReasonSemantic, raw?.exit_reason_semantic, rawPayload?.exit_reason_semantic,
    rawMetadata?.exit_reason_semantic, rawPayloadMetadata?.exit_reason_semantic]
    .find(value => typeof value === 'string' && value.trim());
  const exitReasonSemantic = normalizeTag(typeof reasonValue === 'string' ? reasonValue : null);

  if (exitReasonSemantic === 'session_close') {
    return `${labelExit}-${i18n.t('dashboard.orders.card.position_effect.session_close')}`;
  }

  if (exitReasonSemantic === 'protection_failure') {
    return `${labelExit}-${i18n.t('copilot.plans.protection_failure')}`;
  }
  if (exitReasonSemantic === 'take-profit' || exitReasonSemantic === 'take_profit') {
    return `${labelExit}-${labelTakeProfit}`;
  }
  if (exitReasonSemantic === 'stop-loss' || exitReasonSemantic === 'stop_loss') {
    return `${labelExit}-${labelStopLoss}`;
  }
  if (exitReasonSemantic === 'timeout' || exitReasonSemantic === 'time') {
    return `${labelExit}-${labelTimeout}`;
  }

  const effectTags = [
    order.positionEffect,
    raw?.position_effect,
    raw?.positionEffect,
    raw?.offset,
    raw?.intent,
    rawPayload?.position_effect,
    rawPayload?.positionEffect,
    rawPayload?.offset,
    rawPayload?.intent,
    rawMetadata?.position_effect,
    rawMetadata?.positionEffect,
    rawMetadata?.offset,
    rawMetadata?.intent,
    rawPayloadMetadata?.position_effect,
    rawPayloadMetadata?.positionEffect,
    rawPayloadMetadata?.offset,
    rawPayloadMetadata?.intent,
  ]
    .map(normalizeTag)
    .filter((value): value is string => Boolean(value));

  const isExplicitExitTag = (value: string): boolean => {
    const normalized = value.replace(/[\s_]+/g, '-').trim();
    return (
      normalized === 'close' ||
      normalized === 'exit' ||
      normalized === 'flatten' ||
      normalized === 'close-position' ||
      normalized === 'position-close' ||
      normalized === 'offset-close' ||
      normalized === 'close-position-only' ||
      normalized.startsWith('close-') ||
      normalized.startsWith('flatten-')
    );
  };

  if (notes.includes('strategy_exit_take_profit')) {
    return `${labelExit}-${labelTakeProfit}`;
  }
  if (notes.includes('strategy_exit_stop_loss')) {
    return `${labelExit}-${labelStopLoss}`;
  }
  if (notes.includes('strategy_exit_timeout')) {
    return `${labelExit}-${labelTimeout}`;
  }

  // Specific persisted exit evidence must win over generic CLOSE/exit tags.
  const reverseReason = [exitReasonSemantic, ...sources, ...effectTags].some(
    value => ['reverse-signal', 'reverse_signal', 'strategy_reversal', 'strategy_reverse_signal'].includes(value ?? '')
  ) || /\b(?:reverse_signal|strategy_reversal|strategy_reverse_signal)\b/.test(notes);
  if (reverseReason) {
    return `${labelExit}-${i18n.t('dashboard.orders.card.position_effect.strategy_reversal', 'Strategy reversal signal')}`;
  }
  if (exitReasonSemantic) {
    return `${labelExit}-${String(reasonValue).trim()}`;
  }
  // An explicitly opening order is not an exit merely because its source is Risk.
  if (['open', 'entry'].includes(normalizeTag(order.positionEffect) ?? '')) return labelOpen;
  const riskRule = (order.ruleId ?? '').trim().toUpperCase();
  if (sources.includes('risk') && RISK_RULE_LABEL_KEYS[riskRule]) {
    return `${labelRiskPrefix}-${i18n.t(RISK_RULE_LABEL_KEYS[riskRule])}`;
  }

  const isExitEngineOrder =
    ruleId.includes('exit rule:') || notes.includes('exit rule:') || notes.includes('exit_config:');

  // Handle custom strategy stop loss notes (e.g. buy_the_dip_exit_sl)
  if (notes.includes('strategy_exit') && notes.includes('_sl')) {
    return `${labelClose}-${labelStopLoss}`;
  }

  // Handle custom strategy take profit notes (e.g. buy_the_dip_exit_tp)
  if (notes.includes('strategy_exit') && notes.includes('_tp')) {
    return `${labelClose}-${labelTakeProfit}`;
  }

  if (sources.includes('risk') && (isExitEngineOrder || notes.includes('strategy_exit'))) {
    return labelClose;
  }

  if (executionKind === 'intent' && !effectTags.some(tag => isExplicitExitTag(tag) || ['reduce', 'reverse'].includes(tag))) {
    return labelOpen;
  }

  const isRiskByNotes =
    notes.includes('risk.') ||
    notes.includes('loss_breach') ||
    notes.includes('loss_duration_breach') ||
    notes.includes('unrealized_loss_threshold') ||
    notes.includes('unrealized_loss_duration_threshold');

  if (sources.includes('risk') || isRiskByNotes) {
    const ruleCode = (order.ruleId ?? '').trim().toUpperCase();
    let ruleLabelKey: string | undefined;
    if (ruleCode && RISK_RULE_LABEL_KEYS[ruleCode]) {
      ruleLabelKey = RISK_RULE_LABEL_KEYS[ruleCode];
    } else if (notes.includes('loss_duration_breach') || notes.includes('unrealized_loss_duration_threshold')) {
      ruleLabelKey = RISK_RULE_LABEL_KEYS.TIME;
    } else if (notes.includes('loss_breach') || notes.includes('unrealized_loss_threshold')) {
      ruleLabelKey = RISK_RULE_LABEL_KEYS.SL;
    }
    if (!ruleLabelKey) return labelClose;
    const ruleLabel = i18n.t(ruleLabelKey);
    return `${labelRiskPrefix}-${ruleLabel}`;
  }

  const explicitEffect = normalizeTag(order.positionEffect);
  if (explicitEffect === 'open' || explicitEffect === 'entry') {
    return labelOpen;
  }
  if (explicitEffect === 'close' || explicitEffect === 'reduce' || explicitEffect === 'reverse' || explicitEffect === 'exit') {
    return labelClose;
  }
  if (executionKind === 'exit') {
    return labelClose;
  }
  if (executionKind === 'intent') {
    return labelOpen;
  }

  if (effectTags.some(isExplicitExitTag)) {
    return labelClose;
  }

  if (notes.includes('strategy_exit')) {
    return labelClose;
  }
  if (notes.includes('strategy_entry')) {
    return labelOpen;
  }

  const isCloseTag = (value: string): boolean => {
    const normalized = value.replace(/_/g, '-').replace(/\s+/g, ' ').trim();
    if (
      normalized === 'close' ||
      normalized === 'close order' ||
      normalized === 'close-position' ||
      normalized === 'close_order' ||
      normalized === 'closeposition'
    ) {
      return true;
    }
    return normalized.startsWith('close order') || normalized.startsWith('close-position');
  };

  const isReverseTag = (value: string): boolean => {
    const normalized = value.replace(/_/g, '-').replace(/\s+/g, ' ').trim();
    if (
      normalized === 'reverse' ||
      normalized === 'reverse order' ||
      normalized === 'reverse-position' ||
      normalized === 'reverse_order' ||
      normalized === 'reverseposition'
    ) {
      return true;
    }
    return normalized.startsWith('reverse order') || normalized.startsWith('reverse-position');
  };

  if (sources.some((source) => isCloseTag(source) || isReverseTag(source))) {
    return labelClose;
  }
  return order.positionEffect || fallback || labelOpen;
};


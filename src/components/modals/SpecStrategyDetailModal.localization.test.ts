import i18n from '../../i18n/index.js';
import type { SpecRuntimeEventSummary } from '../../services/specApi.js';
import {
  buildEventBadge,
  describeRiskCheckStatus,
  localizeSubscriptionReason
} from './SpecStrategyDetailModal.js';

const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

await i18n.changeLanguage('en');

const localized = localizeSubscriptionReason({
  reasonCode: 'live_push_unprocessed',
  timeframe: '1h',
  reason: '1h 已收到 market-data 实时 push，但 deployment 尚未处理到最新 bar。',
});
assert(
  localized?.startsWith('1h received a real-time market-data push') === true,
  'English subscription status must use the reason code instead of the Chinese backend reason'
);
assert(
  !/[\u3400-\u9fff]/u.test(localized ?? ''),
  'English subscription status must not contain Chinese text'
);

const unknownLocalized = localizeSubscriptionReason({
  reason: '未知的中文订阅错误',
});
assert(
  unknownLocalized === 'The subscription requires attention. Refresh the runtime status for current recovery details.',
  'Unknown Chinese backend reasons must use the English fallback in English mode'
);

const signalEvent = (action: string): SpecRuntimeEventSummary => ({
  id: 1,
  eventScope: 'deployment',
  eventType: 'signal',
  eventName: 'strategy.signal',
  severity: 'info',
  payload: { action }
});

assert(
  buildEventBadge(signalEvent('BUY')).className === 'logBadgeSuccess',
  'BUY signal badges must use the green success style'
);
assert(
  buildEventBadge(signalEvent('SELL')).className === 'logBadgeDanger',
  'SELL signal badges must use the red danger style'
);
assert(
  buildEventBadge(signalEvent('HOLD')).className === 'logBadgeNeutral',
  'HOLD represents routine waiting and must use a neutral badge'
);

assert(
  describeRiskCheckStatus({
    level: 'critical',
    message: 'risk-budget sizing inputs are incomplete',
    actions: [{ action: 'block_order' }]
  }) === 'Blocked',
  'Critical risk events without status/result must be rendered as Blocked'
);

assert(
  describeRiskCheckStatus({ message: 'diagnostic only' }) === 'Unknown',
  'Risk events without an explicit or inferable result must not default to Passed'
);

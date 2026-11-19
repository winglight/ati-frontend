import { mapNotificationRecord } from './notificationsApi';
import {
  buildGlobalHaltLocalizedContent,
  buildOrderNotificationContent,
  resolveNotificationContent
} from '@utils/notificationLocalization';

const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

const notification = mapNotificationRecord({
  id: 'system-1',
  title: '服务重启通知',
  message: 'market-data 服务重启已完成。',
  metadata: {
    localized_content: {
      zh: { title: '服务重启通知', message: 'market-data 服务重启已完成。' },
      en: { title: 'Service Restart Notification', message: 'The market-data service restart completed.' }
    }
  }
});

const english = resolveNotificationContent(notification, 'en-US');
assert(english.title === 'Service Restart Notification', 'English title should be selected');
assert(english.message === 'The market-data service restart completed.', 'English message should be selected');

const chinese = resolveNotificationContent(notification, 'zh-CN');
assert(chinese.title === '服务重启通知', 'Chinese title should be selected');
assert(chinese.message === 'market-data 服务重启已完成。', 'Chinese message should be selected');

const fallback = resolveNotificationContent(
  mapNotificationRecord({ id: 'legacy', title: 'Original', message: 'Original message' }),
  'en'
);
assert(fallback.title === 'Original' && fallback.message === 'Original message', 'Legacy notifications should remain readable');
assert(mapNotificationRecord({ id: 'utc-naive', created_at: '2026-11-04T00:25:10' }).timestamp === '2026-11-04T00:25:10.000Z',
  'Notifications must preserve UTC server timestamps before browser formatting');

const globalHaltLocalizedContent = buildGlobalHaltLocalizedContent('daily', {
  event: 'GLOBAL_TRADING_HALTED',
  scope: 'daily',
  until: '2026-08-12T04:00:00+00:00',
  remaining_seconds: 7200,
  trigger_drawdown: 1,
  drawdown_ratio: 0.0542,
  max_drawdown_ratio: 0.05
});
assert(
  globalHaltLocalizedContent?.en?.title === 'Risk Alert · daily',
  'Global halt should expose an English risk alert title'
);
assert(
  globalHaltLocalizedContent?.en?.message?.includes('Drawdown 5.42% ≥ threshold 5.00%'),
  'Global halt should format the structured drawdown reason in English'
);
assert(
  !/[\u3400-\u9fff]/u.test(globalHaltLocalizedContent?.en?.message ?? ''),
  'English global halt content must not contain Chinese text'
);
assert(
  globalHaltLocalizedContent?.zh?.message?.includes('回撤率 5.42% ≥ 阈值 5.00%'),
  'Global halt should retain a Chinese localized message'
);

const stalePrice = mapNotificationRecord({ id: 'stale-price', title: '最新行情延迟告警', message: 'UUUU 最新价格已延迟 5.3 秒，Market Data 正在重新订阅。' });
assert(resolveNotificationContent(stalePrice, 'en-US').title === 'Latest Price Delay Alert', 'Persisted stale-price title must be English');
assert(resolveNotificationContent(stalePrice, 'en-US').message === 'UUUU latest price is delayed by 5.3 seconds. Market Data is resubscribing.', 'Persisted stale-price message must retain symbol and delay');
assert(resolveNotificationContent(stalePrice, 'zh-CN').message === stalePrice.message, 'Chinese message must remain unchanged');
assert(resolveNotificationContent({ ...stalePrice, message: 'Custom message' }, 'en').message === 'Custom message', 'Unknown messages must not be rewritten');
assert(resolveNotificationContent({ ...stalePrice, title: 'Custom title' }, 'en').message === stalePrice.message, 'Unknown titles must not trigger legacy translation');
assert(resolveNotificationContent({ ...stalePrice, localizedContent: { en: { title: 'Structured title', message: 'Structured message' } } }, 'en').message === 'Structured message', 'Explicit localized content must take precedence');
assert(resolveNotificationContent({ ...stalePrice, localizedContent: { en: { title: 'Structured title', message: ' ' } } }, 'en').message.includes('5.3 seconds'), 'Blank localized fields must use known legacy translation');
assert(resolveNotificationContent({ ...stalePrice, message: 'BRK B 最新价格已延迟 12 秒，Market Data 正在重新订阅。' }, 'en').message.startsWith('BRK B latest price is delayed by 12 seconds.'), 'Symbols with spaces and integer delay must be preserved');

const unknownStalePrice = { ...stalePrice, message: 'VX 最新价格已延迟 None 秒，Market Data 正在重新订阅。' };
assert(resolveNotificationContent(unknownStalePrice, 'en').title === 'Latest Price Delay Alert', 'Legacy None delay alerts must have an English title');
assert(resolveNotificationContent(unknownStalePrice, 'en').message === 'VX latest price delay is unknown. Market Data is resubscribing.', 'An unknown historical delay must remain unknown in English');
assert(resolveNotificationContent(unknownStalePrice, 'zh').message === unknownStalePrice.message, 'The original Chinese unknown-delay evidence must remain unchanged');
assert(resolveNotificationContent({ ...unknownStalePrice, localizedContent: { en: { title: 'Source title', message: 'Source message' } } }, 'en').message === 'Source message', 'Explicit source translations must still win for unknown delay');
assert(resolveNotificationContent({ ...unknownStalePrice, message: 'VX 最新价格已延迟 unavailable 秒，Market Data 正在重新订阅。' }, 'en').title === stalePrice.title, 'Unrecognized historical message contracts must not be rewritten');

const legacyOrderRejection = mapNotificationRecord({
  id: '1951', title: '订单被拒绝', message: 'MNQ (1951) 被交易所拒绝', level: 'error',
  metadata: { event: 'order_rejected' }
});
const englishOrderRejection = resolveNotificationContent(legacyOrderRejection, 'en-US');
assert(englishOrderRejection.title === 'Order rejected', 'Legacy order notifications follow the display language');
assert(englishOrderRejection.message === 'MNQ (1951) was rejected.', 'The English alert preserves the order identity and avoids guessing who rejected it');
assert(resolveNotificationContent(legacyOrderRejection, 'zh').message === 'MNQ (1951) 被拒绝。', 'Chinese accounts retain localized order alerts');
const filledOrder = buildOrderNotificationContent('order_filled', 'MNQ', '1', '1866');
assert(filledOrder.en.message === 'MNQ (1866) was filled. Filled quantity 1.', 'Live notifications include order ID and fill quantity in English');

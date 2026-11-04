import { mapNotificationRecord } from './notificationsApi';
import {
  buildGlobalHaltLocalizedContent,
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

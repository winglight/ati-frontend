import type { NotificationItem } from '@features/dashboard/types';
import i18n from '@i18n';

export interface ResolvedNotificationContent {
  title: string;
  message: string;
}

export const resolveNotificationContent = (
  notification: NotificationItem,
  language = i18n.resolvedLanguage ?? i18n.language
): ResolvedNotificationContent => {
  const locale = language.toLowerCase().startsWith('en') ? 'en' : 'zh';
  const localized = notification.localizedContent?.[locale];
  return {
    title: localized?.title?.trim() || notification.title,
    message: localized?.message?.trim() || notification.message
  };
};

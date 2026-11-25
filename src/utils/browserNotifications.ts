import type { NotificationItem } from '@features/dashboard/types';
import type { NotificationSettingsResponse } from '@services/notificationSettingsApi';
import { resolveNotificationContent } from '@utils/notificationLocalization';
import i18n from '@i18n';

export const COPILOT_NOTIFICATION_LABELS = {
  copilot_reply: { en: 'Copilot replies', zh: 'Copilot 新回复' },
  copilot_order_intercepted: { en: 'Copilot order interceptions', zh: 'Copilot 订单拦截' },
  copilot_order_assessed: { en: 'Copilot order assessments', zh: 'Copilot 订单评估' }
};

export const isCopilotNotification = (event?: string | null): event is keyof typeof COPILOT_NOTIFICATION_LABELS =>
  typeof event === 'string' && Object.prototype.hasOwnProperty.call(COPILOT_NOTIFICATION_LABELS, event);

export const copilotBrowserNotificationsEnabled = (event: string | null | undefined, settings: NotificationSettingsResponse | null) =>
  isCopilotNotification(event) && settings?.modules?.[event]?.chrome !== false;

export const hasBrowserNotificationSupport = (): boolean =>
  typeof window !== 'undefined' && 'Notification' in window;

let permissionRequest: Promise<boolean> | undefined;

export const requestPermissionIfNeeded = async (): Promise<boolean> => {
  if (!hasBrowserNotificationSupport()) return false;
  if (Notification.permission !== 'default') return Notification.permission === 'granted';
  try {
    permissionRequest ??= Notification.requestPermission()
      .then((permission) => permission === 'granted')
      .finally(() => { permissionRequest = undefined; });
    return await permissionRequest;
  } catch (error) {
    console.warn('请求浏览器通知权限失败：', error);
    return false;
  }
};

export const showBrowserNotification = (notification: NotificationItem) => {
  if (!hasBrowserNotificationSupport() || Notification.permission !== 'granted') return;
  const language = i18n.resolvedLanguage ?? i18n.language;
  const content = resolveNotificationContent(notification, language);
  const title = content.title || (language.startsWith('en') ? 'Notification' : '通知');
  const timestamp = new Date(notification.timestamp);
  const body = isCopilotNotification(notification.event) && Number.isFinite(timestamp.getTime())
    ? `${timestamp.toLocaleString(language)}\n${content.message}`
    : content.message;
  try {
    new Notification(title, {
      body,
      tag: notification.id,
      data: {
        event: notification.event,
        status: notification.status,
        channel: notification.channel
      }
    });
  } catch (error) {
    console.warn('发送浏览器通知失败：', error);
  }
};

import type { NotificationItem } from '@features/dashboard/types';
import i18n from '@i18n';

export interface ResolvedNotificationContent {
  title: string;
  message: string;
}

type RiskAlertMetricValue = number | string | null;

const metricNumber = (
  metrics: Record<string, RiskAlertMetricValue>,
  key: string
): number | null => {
  const raw = metrics[key];
  if (raw == null || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
};

const metricTriggered = (
  metrics: Record<string, RiskAlertMetricValue>,
  key: string
): boolean => {
  const value = metrics[key];
  return value === 1 || value === '1' || value === 'true';
};

const formatNumber = (value: number | null): string => value == null ? '—' : value.toFixed(2);
const formatPercent = (value: number | null): string => value == null ? '—' : `${(value * 100).toFixed(2)}%`;

export const formatRemainingDuration = (
  secondsValue: number | null,
  locale: 'en' | 'zh'
): string | null => {
  if (secondsValue == null || secondsValue <= 0) return null;
  const t = i18n.getFixedT(locale);
  let seconds = Math.max(0, Math.floor(secondsValue));
  const days = Math.floor(seconds / 86_400);
  seconds %= 86_400;
  const hours = Math.floor(seconds / 3_600);
  seconds %= 3_600;
  const minutes = Math.floor(seconds / 60);
  seconds %= 60;
  const parts: string[] = [];
  if (days) parts.push(t('notifications.global_halt.duration.day', { count: days }));
  if (hours) parts.push(t('notifications.global_halt.duration.hour', { count: hours }));
  if (minutes) parts.push(t('notifications.global_halt.duration.minute', { count: minutes }));
  if (seconds && !parts.length) {
    parts.push(t('notifications.global_halt.duration.second', { count: seconds }));
  }
  return parts.join(locale === 'en' ? ' ' : '') || null;
};

// Old persisted diagnostics contain server-language strings. Translate only
// known reason contracts; numeric loss reasons come from structured metrics.
export const localizeHaltReason = (reason: string, locale: 'en' | 'zh'): string => {
  const parts = reason.split(/[；;]/).map((part) => part.trim()).filter(Boolean);
  if (parts.length > 1) return parts.map((part) => localizeHaltReason(part, locale)).join(locale === 'en' ? '; ' : '；');
  if (['账户停交易保护仍在生效', '全局停交易保护仍在生效'].includes(reason)) {
    return i18n.getFixedT(locale)('notifications.global_halt.fallback_reason');
  }
  const weekend = ['周末强制平仓后暂停交易', 'Weekend trading pause after scheduled liquidation'];
  if (weekend.includes(reason)) return locale === 'en' ? weekend[1] : weekend[0];
  const patterns: [RegExp, string][] = [
    [/^回撤率 (.+) ≥ 阈值 (.+)$/, 'drawdown'],
    [/^连续亏损笔数 (.+) ≥ 阈值 (.+)$/, 'loss_streak_trades'],
    [/^当日(?:\s*PnL|盈亏) (.+) [≤<] 阈值 (.+)$/, 'daily_max_loss'],
    [/^当日已实现盈亏 (.+) [≤<] 阈值 (.+)$/, 'daily_realized_max_loss'],
    [/^连续亏损天数 (.+) ≥ 阈值 (.+)$/, 'loss_streak_days']
  ];
  for (const [pattern, key] of patterns) {
    const match = reason.match(pattern);
    if (match) return i18n.getFixedT(locale)(`notifications.global_halt.reason.${key}`, { value: match[1], threshold: match[2] });
  }
  return reason;
};

const buildGlobalHaltContentForLocale = (
  symbol: string,
  metrics: Record<string, RiskAlertMetricValue>,
  locale: 'en' | 'zh'
): { title: string; message: string } => {
  const t = i18n.getFixedT(locale);
  const scope = String(metrics.scope || symbol || 'global');
  const reasons: string[] = [];
  if (metricTriggered(metrics, 'trigger_drawdown')) {
    reasons.push(t('notifications.global_halt.reason.drawdown', {
      value: formatPercent(metricNumber(metrics, 'drawdown_ratio')),
      threshold: formatPercent(metricNumber(metrics, 'max_drawdown_ratio'))
    }));
  }
  if (metricTriggered(metrics, 'trigger_loss_streak_trades')) {
    reasons.push(t('notifications.global_halt.reason.loss_streak_trades', {
      value: formatNumber(metricNumber(metrics, 'loss_streak_trades')),
      threshold: formatNumber(metricNumber(metrics, 'max_loss_streak_trades'))
    }));
  }
  if (metricTriggered(metrics, 'trigger_daily_max_loss')) {
    const dailyMaxLoss = metricNumber(metrics, 'daily_max_loss');
    const reason = metrics.daily_pnl_basis === 'BROKER_REALIZED_PNL' ? 'daily_realized_max_loss' : 'daily_max_loss';
    reasons.push(t(`notifications.global_halt.reason.${reason}`, {
      value: formatNumber(metricNumber(metrics, 'daily_pnl')),
      threshold: formatNumber(dailyMaxLoss == null ? null : -Math.abs(dailyMaxLoss))
    }));
  }
  if (metricTriggered(metrics, 'trigger_loss_streak_days')) {
    reasons.push(t('notifications.global_halt.reason.loss_streak_days', {
      value: formatNumber(metricNumber(metrics, 'loss_streak_days')),
      threshold: formatNumber(metricNumber(metrics, 'consecutive_loss_days_threshold'))
    }));
  }
  if (!reasons.length && typeof metrics.halt_reason_summary === 'string' && metrics.halt_reason_summary.trim()) {
    reasons.push(localizeHaltReason(metrics.halt_reason_summary, locale));
  }
  if (!reasons.length) reasons.push(t('notifications.global_halt.fallback_reason'));

  const messageParts = [t('notifications.global_halt.headline', { scope })];
  const remainingDuration = formatRemainingDuration(
    metricNumber(metrics, 'remaining_seconds'),
    locale
  );
  if (remainingDuration) {
    messageParts.push(t('notifications.global_halt.remaining', { duration: remainingDuration }));
  }
  const until = String(metrics.until || '').trim();
  if (until) messageParts.push(t('notifications.global_halt.resume', { until }));
  messageParts.push(t('notifications.global_halt.triggered_rules', {
    reasons: reasons.join(locale === 'en' ? '; ' : '；')
  }));
  messageParts.push(t('notifications.global_halt.outcome'));
  return {
    title: t('notifications.global_halt.title', { scope }),
    message: messageParts.join(' ')
  };
};

export const buildGlobalHaltLocalizedContent = (
  symbol: string,
  metrics: Record<string, RiskAlertMetricValue> | null | undefined
): NotificationItem['localizedContent'] | undefined => {
  if (!metrics || metrics.event !== 'GLOBAL_TRADING_HALTED') return undefined;
  return {
    en: buildGlobalHaltContentForLocale(symbol, metrics, 'en'),
    zh: buildGlobalHaltContentForLocale(symbol, metrics, 'zh')
  };
};

// Persisted market-data notifications predate localized_content. Match the
// complete known server contract only; never rewrite arbitrary notification text.
const localizeLegacyMarketData = (
  notification: NotificationItem,
  locale: 'en' | 'zh'
): ResolvedNotificationContent | undefined => {
  if (locale !== 'en' || notification.title !== '最新行情延迟告警') return undefined;
  const match = notification.message.match(/^(.+) 最新价格已延迟 (\d+(?:\.\d+)?|None) 秒，Market Data 正在重新订阅。$/);
  if (!match) return undefined;
  return {
    title: 'Latest Price Delay Alert',
    message: match[2] === 'None'
      ? `${match[1]} latest price delay is unknown. Market Data is resubscribing.`
      : `${match[1]} latest price is delayed by ${match[2]} seconds. Market Data is resubscribing.`
  };
};

export type OrderNotificationEvent = 'order_filled' | 'order_cancelled' | 'order_rejected' | 'order_inactive';

export const buildOrderNotificationContent = (
  event: OrderNotificationEvent, order: string | undefined, quantity?: string | null, identifier?: string | null
): Record<'en' | 'zh', ResolvedNotificationContent> => {
  const format = (lng: 'en' | 'zh') => {
    const subject = `${order || i18n.t('notifications.order_status.order', { lng })}${identifier ? ` (${identifier})` : ''}`;
    return {
      title: i18n.t(`notifications.order_status.${event}.title`, { lng }),
      message: event === 'order_filled' && quantity
        ? i18n.t('notifications.order_status.order_filled.with_quantity', { lng, order: subject, quantity })
        : i18n.t(`notifications.order_status.${event}.message`, { lng, order: subject })
    };
  };
  return { en: format('en'), zh: format('zh') };
};

const legacyOrderTemplates = {
  order_filled: { title: '订单已成交', message: /^(.+?) 已成交(?:，成交量 (\S+))?$/ },
  order_cancelled: { title: '订单已撤销', message: /^(.+) 已撤销$/ },
  order_rejected: { title: '订单被拒绝', message: /^(.+) 被交易所拒绝$/ },
  order_inactive: { title: '订单已失效', message: /^(.+) 已失效$/ }
};

const localizeLegacyOrder = (notification: NotificationItem, locale: 'en' | 'zh') => {
  const event = notification.event as OrderNotificationEvent;
  if (!Object.prototype.hasOwnProperty.call(legacyOrderTemplates, event)) return undefined;
  const template = legacyOrderTemplates[event];
  if (notification.title !== template.title) return undefined;
  const match = notification.message.match(template.message);
  if (!match) return undefined;
  const anonymous = match[1].match(/^订单(?: \(([^)]+)\))?$/);
  return buildOrderNotificationContent(event, anonymous ? undefined : match[1], match[2], anonymous?.[1])[locale];
};

export const resolveNotificationContent = (
  notification: NotificationItem,
  language = i18n.resolvedLanguage ?? i18n.language
): ResolvedNotificationContent => {
  const locale = language.toLowerCase().startsWith('en') ? 'en' : 'zh';
  const localized = notification.localizedContent?.[locale];
  const legacy = localizeLegacyOrder(notification, locale) ?? localizeLegacyMarketData(notification, locale);
  return {
    title: localized?.title?.trim() || legacy?.title || notification.title,
    message: localized?.message?.trim() || legacy?.message || notification.message
  };
};

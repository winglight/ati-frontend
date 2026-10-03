import i18n from '../i18n';

// Presentation only: retain API/filter values and leave unknown business data intact.
const ORDER_STATUS_ZH: Record<string, string> = {
  working: '挂单中', pending: '待处理', pending_submit: '待提交', pendingsubmit: '待提交',
  submitted: '已提交', presubmitted: '预提交', pre_submitted: '预提交',
  pendingcancel: '撤单中', pending_cancel: '撤单中',
  filled: '已成交', partially_filled: '部分成交', partiallyfilled: '部分成交',
  cancelled: '已撤销', canceled: '已撤销', apicancelled: '已由 API 撤销',
  rejected: '已拒绝', inactive: '已失效', closed: '已关闭', open: '未完成', expired: '已过期'
};
const ORDER_ACTION_ZH: Record<string, string> = {
  buy: '买入', sell: '卖出', long: '做多', short: '做空',
  close: '平仓', close_long: '平多', close_short: '平空', exit: '退出',
  reverse: '反手', hold: '持有', stop_loss: '止损', take_profit: '止盈'
};
const displayCode = (value: string | null | undefined, labels: Record<string, string>): string => {
  if (!value) return '-';
  if (!(i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('zh')) return value;
  return labels[value.trim().toLowerCase()] ?? value;
};
export const displayOrderStatus = (value: string | null | undefined): string => displayCode(value, ORDER_STATUS_ZH);
export const displayOrderAction = (value: string | null | undefined): string => displayCode(value, ORDER_ACTION_ZH);
export const displayLogLevel = (value: string): string => {
  const level = value.toUpperCase();
  return i18n.t(`logs.level_labels.${level}`, value);
};

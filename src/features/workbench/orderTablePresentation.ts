import type {OrderItem} from '@features/dashboard/types';
import {normalizeServerTimestampToUtc} from '@utils/timezone';

export type OrderDeploymentNames = Readonly<Record<number, string>>;

const deploymentReference = /^spec-deployment:(\d+)$/i;
const clean = (value: string | null | undefined): string | null => value?.trim() || null;

export function orderDeploymentId(order: OrderItem): number | null {
  if (Number.isSafeInteger(order.deploymentId) && Number(order.deploymentId) > 0) return Number(order.deploymentId);
  for (const value of [order.strategyName, order.strategy, order.orderSource, order.source]) {
    const match = clean(value)?.match(deploymentReference);
    if (match && Number.isSafeInteger(Number(match[1])) && Number(match[1]) > 0) return Number(match[1]);
  }
  return null;
}

export function orderStrategyName(order: OrderItem): string | null {
  for (const value of [order.strategyName, order.strategy]) {
    const name = clean(value);
    if (name && !deploymentReference.test(name)) return name;
  }
  return null;
}

export function formatOrderNumber(value: number | null | undefined, locale: string, quantity = false): string {
  if (value == null || !Number.isFinite(value)) return '—';
  // Avoid rendering a negative zero after rounding small commissions/PnL.
  const rounded = Math.abs(value) < 0.0005 ? 0 : value;
  return rounded.toLocaleString(locale, {minimumFractionDigits: quantity ? 0 : 2, maximumFractionDigits: 3});
}

export function orderExecutionTime(order: OrderItem): string | null {
  const value = clean(order.executedAt);
  return (order.filled > 0 || order.status === 'filled') && value && Number.isFinite(Date.parse(value)) ? value : null;
}


/** Age is based only on placement, never fills or later broker updates. */
export function formatOrderAge(createdAt: string | null | undefined, now: number, locale: string): string {
  const normalized = normalizeServerTimestampToUtc(createdAt);
  const placed = normalized ? Date.parse(normalized) : NaN;
  if (!Number.isFinite(placed) || !Number.isFinite(now)) return '—';
  const seconds = Math.max(0, Math.floor((now - placed) / 1000));
  const [divisor, unit] = seconds >= 86400 ? [86400, 'day'] : seconds >= 3600 ? [3600, 'hour'] : seconds >= 60 ? [60, 'minute'] : [1, 'second'];
  return new Intl.NumberFormat(locale, {style: 'unit', unit: String(unit), unitDisplay: locale.startsWith('zh') ? 'short' : 'long', maximumFractionDigits: 0}).format(Math.floor(seconds / Number(divisor)));
}

import type {OrderItem} from '@features/dashboard/types';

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

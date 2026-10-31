import type { Combination } from './reportsApi';

/** All command, result and failure publications advance the durable revision. */
export const newerCombination = (current: Combination, incoming: Combination): Combination =>
  incoming.comboId === current.comboId && incoming.revision >= current.revision ? incoming : current;

export function mergeCombination(items: Combination[], incoming: Combination): Combination[] {
  return items.some(item => item.comboId === incoming.comboId)
    ? items.map(item => newerCombination(item, incoming))
    : [...items, incoming];
}

/** Ignore unrelated trading events and old servers' invalidation-only messages. */
export function combinationFromEvent(message: unknown): Combination | null {
  if (!message || typeof message !== 'object') return null;
  const event = message as Record<string, unknown>;
  if (event.type !== 'event' || event.event !== 'strategy_spec.reports') return null;
  const payload = event.payload as Record<string, unknown> | undefined;
  if (payload?.reportType !== 'combination') return null;
  const combination = payload.combination as Combination | undefined;
  if (!combination || typeof combination.comboId !== 'string' || combination.comboId !== payload.reportId
      || !Number.isSafeInteger(combination.revision) || !Array.isArray(combination.days)) return null;
  return combination;
}

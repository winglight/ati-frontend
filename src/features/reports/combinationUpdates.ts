import type { Combination } from './reportsApi';

/** Every backend list, response and push uses the same summary DTO.
 * Historical detail is read separately through the paginated /days endpoint.
 * Commands, results and failures advance its durable revision. Equal revisions
 * cannot replace an already accepted snapshot with a duplicate or partial view. */
export const newerCombination = (current: Combination, incoming: Combination): Combination =>
  incoming.comboId === current.comboId && incoming.revision > current.revision ? incoming : current;

export function mergeCombination(items: Combination[], incoming: Combination): Combination[] {
  return items.some(item => item.comboId === incoming.comboId)
    ? items.map(item => newerCombination(item, incoming))
    : [...items, incoming];
}

/** A list refresh is authoritative for membership; preserve only newer facts
 * for its members and snapshots received after the request began. */
export function reconcileCombinationList(current: Combination[], listed: Combination[], afterRequest: Combination[]): Combination[] {
  const result = listed.map(item => {
    const existing = current.find(candidate => candidate.comboId === item.comboId);
    return existing ? newerCombination(existing, item) : item;
  });
  return afterRequest.reduce(mergeCombination, result);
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

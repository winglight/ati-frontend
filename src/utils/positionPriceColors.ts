/** Shared semantic colors for position prices and their K-line overlays, in every theme. */
export const POSITION_PRICE_COLORS = {
  cost: '#c084fc',
  latest: '#f59e0b',
  stopLoss: '#f87171',
  takeProfit: '#22c55e'
};

export function positionPriceStyle(
  kind: keyof typeof POSITION_PRICE_COLORS,
  value: number | null | undefined
): { color?: string } {
  return value != null && Number.isFinite(value) ? { color: POSITION_PRICE_COLORS[kind] } : {};
}

import type { MarketBar, OrderItem, TradeMarker } from '@features/dashboard/types';
import { extractRootSymbol } from '@features/dashboard/utils/priceFormatting';
import { resolveAggregationWindow } from '@services/marketApi';
const parseUtcStoredTimestampMs = (value: string | null | undefined): number | null => {
  if (!value?.trim()) return null;
  const text = value.trim();
  const result = Date.parse(/(Z|z|[+-]\d{2}:?\d{2})$/.test(text) ? text : `${text.replace(' ', 'T')}Z`);
  return Number.isFinite(result) ? result : null;
};

const resolveOrderPositionEffect = (order: OrderItem): 'open' | 'close' | null => {
  const raw = order.raw ?? {};
  const candidates = [order.positionEffect, raw.position_effect, raw.positionEffect];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const normalized = candidate.trim().toLowerCase().replace(/[\s_]+/g, '-');
    if (normalized === 'open' || normalized === 'entry' || normalized === 'o') return 'open';
    if (
      normalized === 'close' || normalized === 'closed' || normalized === 'exit' ||
      normalized === 'reduce' || normalized === 'reverse' || normalized === 'c'
    ) return 'close';
  }
  return null;
};

export const buildOrderTradeMarkers = (
  orders: OrderItem[],
  bars: MarketBar[],
  selectedSymbol: string,
  intervalSeconds: number | null | undefined,
  selectedTimeframe?: string
): TradeMarker[] => {
  // Use the selected timeframe while the previous snapshot is still visible.
  if (resolveAggregationWindow(selectedTimeframe).intervalSeconds >= 3600) return [];
  if (!orders.length || !bars.length) return [];
  const timestamps = bars
    .map((bar) => parseUtcStoredTimestampMs(bar.timestamp))
    .filter((value): value is number => value !== null);
  if (!timestamps.length) return [];

  const start = Math.min(...timestamps);
  const end = Math.max(...timestamps) + Math.max(1, intervalSeconds ?? 1) * 1000;
  const targetSymbol = extractRootSymbol(selectedSymbol);

  return orders.flatMap((order): TradeMarker[] => {
    const orderSymbol = extractRootSymbol(order.symbol);
    if (targetSymbol && orderSymbol && orderSymbol !== targetSymbol) return [];
    if (order.status !== 'filled' || (order.side !== 'buy' && order.side !== 'sell')) return [];
    const timestampMs = parseUtcStoredTimestampMs(
      order.executedAt ?? order.updatedAt ?? order.createdAt ?? null
    );
    if (timestampMs === null || timestampMs < start || timestampMs > end) return [];
    const price = order.fillPrice ?? order.price ?? null;
    if (typeof price !== 'number' || !Number.isFinite(price)) return [];
    const quantity = Number.isFinite(order.filled) && order.filled > 0 ? order.filled : order.quantity;
    return [{
      id: order.id,
      // Use the already-normalized instant. Passing a timezone-less string to
      // Lightweight Charts would make the browser parse it as local time again.
      timestamp: timestampMs,
      side: order.side,
      price,
      quantity,
      positionEffect: resolveOrderPositionEffect(order)
    }];
  });
};


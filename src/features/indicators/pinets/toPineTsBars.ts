import type { MarketBar } from '@features/dashboard/types';
import type { PineTsMarketBar } from './types';

const TIMEFRAME_MS: Record<string, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '1d': 86_400_000
};

export const toPineTsTimeframe = (timeframe: string): string => ({
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '1h': '60',
  '1d': 'D'
})[timeframe] ?? timeframe;

export const toPineTsBars = (bars: MarketBar[], timeframe: string): PineTsMarketBar[] => {
  const duration = TIMEFRAME_MS[timeframe] ?? 60_000;
  return bars.map((bar) => {
    const openTime = Date.parse(bar.timestamp);
    const open = bar.open ?? bar.close;
    const close = bar.close ?? bar.open;
    const high = bar.high ?? (open != null && close != null ? Math.max(open, close) : null);
    const low = bar.low ?? (open != null && close != null ? Math.min(open, close) : null);
    if (!Number.isFinite(openTime) || open == null || close == null || high == null || low == null) {
      throw new Error(`Invalid OHLCV bar for PineTS: ${bar.timestamp}`);
    }
    return {
      open,
      high,
      low,
      close,
      volume: Number.isFinite(bar.volume) ? bar.volume ?? 0 : 0,
      openTime,
      closeTime: openTime + duration - 1
    };
  });
};

import type { MarketBar } from '@features/dashboard/types';

export interface ResinOhlcvData {
  time: number[];
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  volume: number[];
}

export const toResinOhlcvData = (bars: MarketBar[]): ResinOhlcvData => {
  const normalized = bars.map((bar) => {
    // Resin and its Lightweight Charts adapter exchange UNIX milliseconds.
    const time = Date.parse(bar.timestamp);
    const open = bar.open ?? bar.close;
    const close = bar.close ?? bar.open;
    const high = bar.high ?? (open != null && close != null ? Math.max(open, close) : null);
    const low = bar.low ?? (open != null && close != null ? Math.min(open, close) : null);
    if (
      !Number.isFinite(time) || open == null || close == null || high == null || low == null ||
      ![open, close, high, low].every(Number.isFinite) || high < Math.max(open, close) || low > Math.min(open, close)
    ) throw new Error(`Invalid OHLCV bar at ${bar.timestamp}`);
    return { time, open, high, low, close, volume: Number.isFinite(bar.volume) ? bar.volume ?? 0 : 0 };
  }).sort((left, right) => left.time - right.time);
  for (let index = 1; index < normalized.length; index += 1) {
    if (normalized[index]!.time <= normalized[index - 1]!.time) throw new Error('OHLCV timestamps must be unique and strictly increasing');
  }
  return {
    time: normalized.map((bar) => bar.time), open: normalized.map((bar) => bar.open),
    high: normalized.map((bar) => bar.high), low: normalized.map((bar) => bar.low),
    close: normalized.map((bar) => bar.close), volume: normalized.map((bar) => bar.volume)
  };
};

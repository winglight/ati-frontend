import type { MarketBar } from '@features/dashboard/types';

export interface MarketPriceEvent {
  price: number;
  updatedAt: string;
  intervalSeconds: number;
  existingBarIsProvisional?: boolean;
  volumeDelta?: number | null;
}

export interface ApplyMarketPriceResult {
  bars: MarketBar[];
  provisionalTimestamp: string | null;
  changed: boolean;
  reason: 'updated' | 'created' | 'late' | 'invalid' | 'unsupported' | 'empty';
}

export const floorTimestampToInterval = (
  timestamp: string,
  intervalSeconds: number
): string | null => {
  if (!timestamp || !Number.isFinite(intervalSeconds) || intervalSeconds <= 0) {
    return null;
  }
  const timestampMs = Date.parse(timestamp);
  if (!Number.isFinite(timestampMs)) {
    return null;
  }
  const intervalMs = intervalSeconds * 1000;
  return new Date(Math.floor(timestampMs / intervalMs) * intervalMs).toISOString();
};

export const applyMarketPriceToBars = (
  bars: MarketBar[],
  event: MarketPriceEvent
): ApplyMarketPriceResult => {
  if (!Number.isFinite(event.price) || event.price < 0) {
    return { bars, provisionalTimestamp: null, changed: false, reason: 'invalid' };
  }
  // Daily and higher bars are session/calendar aligned by the market-data
  // service. Epoch flooring them in the browser would create incorrect bars
  // around exchange sessions and DST boundaries.
  if (event.intervalSeconds >= 24 * 60 * 60) {
    return { bars, provisionalTimestamp: null, changed: false, reason: 'unsupported' };
  }
  const bucketTimestamp = floorTimestampToInterval(event.updatedAt, event.intervalSeconds);
  if (!bucketTimestamp) {
    return { bars, provisionalTimestamp: null, changed: false, reason: 'invalid' };
  }
  const volumeDelta = Number.isFinite(event.volumeDelta) && (event.volumeDelta ?? 0) > 0
    ? event.volumeDelta ?? 0
    : 0;

  if (!bars.length) {
    const created: MarketBar = {
      timestamp: bucketTimestamp,
      open: event.price,
      high: event.price,
      low: event.price,
      close: event.price,
      volume: volumeDelta
    };
    return { bars: [created], provisionalTimestamp: bucketTimestamp, changed: true, reason: 'empty' };
  }

  const lastBar = bars[bars.length - 1];
  if (!lastBar) {
    return { bars, provisionalTimestamp: null, changed: false, reason: 'invalid' };
  }
  const lastTimestampMs = Date.parse(lastBar.timestamp);
  const bucketTimestampMs = Date.parse(bucketTimestamp);
  if (!Number.isFinite(lastTimestampMs) || !Number.isFinite(bucketTimestampMs)) {
    return { bars, provisionalTimestamp: null, changed: false, reason: 'invalid' };
  }
  if (bucketTimestampMs < lastTimestampMs) {
    return { bars, provisionalTimestamp: null, changed: false, reason: 'late' };
  }

  if (bucketTimestampMs === lastTimestampMs) {
    if (!event.existingBarIsProvisional) {
      return { bars, provisionalTimestamp: null, changed: false, reason: 'late' };
    }
    const updated: MarketBar = {
      ...lastBar,
      high: Math.max(lastBar.high, lastBar.open, event.price),
      low: Math.min(lastBar.low, lastBar.open, event.price),
      close: event.price,
      volume: (lastBar.volume ?? 0) + volumeDelta
    };
    return {
      bars: [...bars.slice(0, -1), updated],
      provisionalTimestamp: bucketTimestamp,
      changed: true,
      reason: 'updated'
    };
  }

  const created: MarketBar = {
    timestamp: bucketTimestamp,
    open: event.price,
    high: event.price,
    low: event.price,
    close: event.price,
    volume: volumeDelta
  };
  return {
    bars: [...bars, created],
    provisionalTimestamp: bucketTimestamp,
    changed: true,
    reason: 'created'
  };
};

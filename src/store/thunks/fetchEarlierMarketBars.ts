import { createAsyncThunk } from '@reduxjs/toolkit';
import type { RootState } from '@store/index';
import type { MarketBar } from '@features/dashboard/types';
import { dedupeMarketBars, fetchMarketHistorical, mapMarketBar, MarketApiError } from '@services/marketApi';
import {
  EARLIER_PAGE_TARGET_BARS,
  MAX_CACHED_KLINE_BARS
} from '@features/market/history/initialBarLoadPolicy';

export interface FetchEarlierMarketBarsArgs {
  symbol: string;
  timeframe: string;
  intervalSeconds: number;
  before: string;
  requestKey: string;
  targetBars?: number;
}

export interface FetchEarlierMarketBarsPayload {
  requestKey: string;
  bars: MarketBar[];
  hasEarlier: boolean;
  nextBefore: string | null;
  emptyWindows: number;
  exhaustedReason: 'beginning' | 'max_cached' | null;
}

const MAX_EMPTY_WINDOWS = 3;

export const fetchEarlierMarketBars = createAsyncThunk<
  FetchEarlierMarketBarsPayload,
  FetchEarlierMarketBarsArgs,
  { state: RootState }
>(
  'market/fetchEarlierBars',
  async (args, thunkAPI) => {
    const token = thunkAPI.getState().auth.token;
    if (!token) throw new Error('缺少访问令牌，无法获取更早行情数据');

    const cachedCount = thunkAPI.getState().market.kline?.bars.length ?? 0;
    const remainingCapacity = Math.max(0, MAX_CACHED_KLINE_BARS - cachedCount);
    const targetBars = Math.min(
      remainingCapacity,
      Math.max(1, args.targetBars ?? EARLIER_PAGE_TARGET_BARS)
    );
    if (targetBars <= 0) {
      return {
        requestKey: args.requestKey,
        bars: [],
        hasEarlier: false,
        nextBefore: null,
        emptyWindows: 0,
        exhaustedReason: 'max_cached' as const
      };
    }
    const intervalMs = Math.max(1, args.intervalSeconds) * 1000;
    const sessionGapFactor = args.intervalSeconds >= 86400 ? 2 : 3;
    const windowSpanMs = intervalMs * targetBars * sessionGapFactor;
    const availabilityStart = thunkAPI.getState().market.availability?.start;
    const availabilityStartMs = availabilityStart ? Date.parse(availabilityStart) : Number.NaN;
    let endMs = Date.parse(args.before) - 1;
    if (!Number.isFinite(endMs)) throw new Error('最早 K 线时间无效');

    const collected: MarketBar[] = [];
    let attempts = 0;
    let emptyWindows = 0;
    let reachedAvailabilityStart = false;
    while (attempts < MAX_EMPTY_WINDOWS && collected.length < targetBars) {
      const startMs = endMs - windowSpanMs;
      let bars: MarketBar[] = [];
      try {
        const response = await fetchMarketHistorical(token, {
          symbol: args.symbol,
          timeframe: args.timeframe,
          start: new Date(startMs).toISOString(),
          end: new Date(endMs).toISOString()
        });
        bars = (response.items ?? [])
          .map(mapMarketBar)
          .filter((bar): bar is MarketBar => Boolean(bar));
      } catch (error) {
        // An empty historical window is expected around market closures. Keep
        // exploring older windows; transport/server failures remain retryable.
        if (!(error instanceof MarketApiError) || error.status !== 404) throw error;
      }
      collected.push(...bars);
      attempts += 1;
      if (!bars.length) emptyWindows += 1;
      if (collected.length >= targetBars) break;
      if (Number.isFinite(availabilityStartMs) && startMs <= availabilityStartMs) {
        reachedAvailabilityStart = true;
        break;
      }
      endMs = startMs - 1;
    }

    const bars = dedupeMarketBars(collected)
      .filter((bar) => Date.parse(bar.timestamp) < Date.parse(args.before))
      .slice(-targetBars);
    const oldest = bars[0]?.timestamp ?? new Date(endMs + 1).toISOString();
    const oldestMs = Date.parse(oldest);
    const hasEarlier = !reachedAvailabilityStart && (
      !Number.isFinite(availabilityStartMs) || oldestMs > availabilityStartMs
    );
    return {
      requestKey: args.requestKey,
      bars,
      hasEarlier,
      nextBefore: hasEarlier ? oldest : null,
      emptyWindows,
      exhaustedReason: hasEarlier ? null : 'beginning'
    };
  },
  {
    condition: (args, { getState }) => {
      const history = getState().market.history;
      const cachedCount = getState().market.kline?.bars.length ?? 0;
      return history.requestKey === args.requestKey &&
        history.earlierStatus !== 'loading' &&
        history.hasEarlier &&
        cachedCount < MAX_CACHED_KLINE_BARS;
    }
  }
);

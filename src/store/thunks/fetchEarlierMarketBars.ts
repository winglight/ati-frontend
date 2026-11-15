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

// One explicit gesture issues one bounded read. Empty cache is retryable, not
// permission to scan progressively older windows or poll automatically.

const activePages = new Set<string>();

export const fetchEarlierMarketBars = createAsyncThunk<
  FetchEarlierMarketBarsPayload,
  FetchEarlierMarketBarsArgs,
  { state: RootState }
>(
  'market/fetchEarlierBars',
  async (args, thunkAPI) => {
    const token = thunkAPI.getState().auth.token;
    if (!token) throw new Error('缺少访问令牌，无法获取更早行情数据');

    activePages.add(args.requestKey);
    try {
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
      // A single bounded window crosses ordinary weekend gaps without follow-up scans.
      const windowSpanMs = Math.max(intervalMs * targetBars * sessionGapFactor, 4 * 86400_000);
      const endMs = Date.parse(args.before) - 1;
      if (!Number.isFinite(endMs)) throw new Error('最早 K 线时间无效');
      let bars: MarketBar[] = [];
      let emptyWindows = 0;
      {
        const startMs = endMs - windowSpanMs;
        if (thunkAPI.signal.aborted) throw new Error('Historical request aborted');
        try {
          const response = await fetchMarketHistorical(token, {
            symbol: args.symbol,
            timeframe: args.timeframe,
            start: new Date(startMs).toISOString(),
            end: new Date(endMs).toISOString()
          });
          bars = dedupeMarketBars((response.items ?? [])
            .map(mapMarketBar)
            .filter((bar): bar is MarketBar => Boolean(bar)))
            .filter((bar) => Date.parse(bar.timestamp) >= startMs && Date.parse(bar.timestamp) <= endMs)
            .slice(-targetBars);
        } catch (error) {
          if (!(error instanceof MarketApiError) || error.status !== 404) throw error;
        }
        if (!bars.length) emptyWindows += 1;
      }
      if (!bars.length) {
        // There is no broker-history exhaustion receipt in this API. Keep the
        // original cursor retryable instead of claiming the cache edge is history's beginning.
        throw new Error('更早行情尚未返回，历史回补可能仍在进行，请稍后重试');
      }
      const oldest = bars[0].timestamp;
      const hasEarlier = bars.length < remainingCapacity;
      return {
        requestKey: args.requestKey,
        bars,
        hasEarlier,
        nextBefore: hasEarlier ? oldest : null,
        emptyWindows,
        exhaustedReason: hasEarlier ? null : 'max_cached'
      };
    } finally {
      activePages.delete(args.requestKey);
    }
  },
  {
    condition: (args, { getState }) => {
      const history = getState().market.history;
      const cachedCount = getState().market.kline?.bars.length ?? 0;
      return !activePages.has(args.requestKey) &&
        history.requestKey === args.requestKey &&
        history.earlierStatus !== 'loading' &&
        history.hasEarlier &&
        cachedCount < MAX_CACHED_KLINE_BARS;
    }
  }
);



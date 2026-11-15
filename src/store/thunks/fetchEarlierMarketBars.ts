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

// Historical responses are immediate cache reads while gaps are filled in the
// background. Extend the same page backwards; never skip an empty cache window.
const BACKFILL_RECHECKS = 3;
const BACKFILL_RECHECK_MS = 1000;

const waitForBackfill = (signal: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  const abort = () => {
    clearTimeout(timer);
    reject(new Error('Historical request aborted'));
  };
  const timer = setTimeout(() => {
    signal.removeEventListener('abort', abort);
    resolve();
  }, BACKFILL_RECHECK_MS);
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
});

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
    const endMs = Date.parse(args.before) - 1;
    if (!Number.isFinite(endMs)) throw new Error('最早 K 线时间无效');
    let bars: MarketBar[] = [];
    let emptyWindows = 0;
    for (let attempt = 0; attempt <= BACKFILL_RECHECKS; attempt += 1) {
      // Keep the end anchored while expanding across overnight/weekend gaps.
      // A pending near-edge backfill remains included in every recheck.
      const startMs = endMs - windowSpanMs * (attempt + 1);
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
      if (bars.length) break;
      emptyWindows += 1;
      if (attempt < BACKFILL_RECHECKS) await waitForBackfill(thunkAPI.signal);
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


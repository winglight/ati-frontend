import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import type {
  DepthSnapshot,
  MarketAvailability,
  MarketBar,
  MarketConnectionStatus,
  MarketKlineSnapshot,
  MarketSubscriptionState,
  MarketTickerSnapshot,
  SymbolInfo,
  TimeframeOption
} from '@features/dashboard/types';
import { initializeDashboard } from '@store/thunks/initializeDashboard';
import { fetchMarketSnapshot } from '@store/thunks/fetchMarketSnapshot';
import { dedupeMarketBars } from '@services/marketApi';

type RequestStatus = 'idle' | 'loading' | 'succeeded' | 'failed';

const MAX_KLINE_POINTS = 5_000;
const MIN_KLINE_POINTS = 300;

interface MarketState {
  depth: DepthSnapshot | null;
  symbols: SymbolInfo[];
  selectedSymbol: string | null;
  timeframes: TimeframeOption[];
  selectedTimeframe: string | null;
  kline: MarketKlineSnapshot | null;
  availability: MarketAvailability | null;
  ticker: MarketTickerSnapshot | null;
  status: RequestStatus;
  error?: string;
  lastSnapshotKey: string | null;
  lastSnapshotAt: number | null;
  lastSnapshotEmpty: boolean;
  subscription: MarketSubscriptionState;
}

const initialState: MarketState = {
  depth: null,
  symbols: [],
  selectedSymbol: null,
  timeframes: [],
  selectedTimeframe: null,
  kline: null,
  availability: null,
  ticker: null,
  status: 'idle',
  lastSnapshotKey: null,
  lastSnapshotAt: null,
  lastSnapshotEmpty: false,
  subscription: {
    status: 'idle',
    metadata: null,
    error: null,
    connectionStatus: 'idle'
  }
};

interface UpsertMarketBarPayload {
  bar: MarketBar;
  symbol?: string | null;
  timeframe?: string | null;
  intervalSeconds?: number;
  durationSeconds?: number;
}

const resolveKlineLimit = (intervalSeconds?: number, durationSeconds?: number): number => {
  if (
    typeof intervalSeconds === 'number' &&
    intervalSeconds > 0 &&
    typeof durationSeconds === 'number' &&
    durationSeconds > 0
  ) {
    const windowBars = Math.ceil(durationSeconds / intervalSeconds);
    // Keep a little headroom for in-flight updates and out-of-order bars.
    return Math.max(MIN_KLINE_POINTS, Math.min(MAX_KLINE_POINTS, windowBars * 2));
  }
  return MAX_KLINE_POINTS;
};

const trimBars = (bars: MarketBar[], limit: number): MarketBar[] => {
  if (!Number.isFinite(limit) || bars.length <= limit) {
    return bars;
  }
  return bars.slice(bars.length - limit);
};

const floorTimestampToInterval = (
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
  const bucketMs = Math.floor(timestampMs / (intervalSeconds * 1000)) * intervalSeconds * 1000;
  return new Date(bucketMs).toISOString();
};

const normalizeBarForTargetInterval = (
  bar: MarketBar,
  targetIntervalSeconds: number,
  sourceIntervalSeconds?: number
): { bar: MarketBar; aggregated: boolean } => {
  if (
    !Number.isFinite(targetIntervalSeconds) ||
    targetIntervalSeconds <= 0 ||
    !Number.isFinite(sourceIntervalSeconds) ||
    sourceIntervalSeconds == null ||
    sourceIntervalSeconds <= 0 ||
    sourceIntervalSeconds >= targetIntervalSeconds ||
    targetIntervalSeconds % sourceIntervalSeconds !== 0
  ) {
    return { bar, aggregated: false };
  }

  const bucketTimestamp = floorTimestampToInterval(bar.timestamp, targetIntervalSeconds);
  if (!bucketTimestamp) {
    return { bar, aggregated: false };
  }

  return {
    bar: {
      ...bar,
      timestamp: bucketTimestamp
    },
    aggregated: true
  };
};

const mergeBars = (existing: MarketBar, incoming: MarketBar): MarketBar => ({
  timestamp: existing.timestamp,
  open: existing.open,
  high: Math.max(existing.high, incoming.high),
  low: Math.min(existing.low, incoming.low),
  close: incoming.close,
  volume: (existing.volume ?? 0) + (incoming.volume ?? 0)
});

const tickerSnapshotsEqual = (
  left: MarketTickerSnapshot | null,
  right: MarketTickerSnapshot | null
): boolean => {
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  return (
    left.symbol === right.symbol &&
    left.updatedAt === right.updatedAt &&
    left.last === right.last &&
    left.close === right.close &&
    left.bid === right.bid &&
    left.ask === right.ask &&
    left.midPrice === right.midPrice &&
    left.spread === right.spread &&
    left.change === right.change &&
    left.changePercent === right.changePercent
  );
};

const normalizeKlineSnapshot = (snapshot: MarketKlineSnapshot): MarketKlineSnapshot => {
  const limit = resolveKlineLimit(snapshot.intervalSeconds, snapshot.durationSeconds);
  const deduped = dedupeMarketBars(snapshot.bars ?? []);
  const bars = trimBars(deduped, limit);
  return {
    ...snapshot,
    bars,
    end: bars.length ? bars[bars.length - 1].timestamp : null
  };
};

const marketSlice = createSlice({
  name: 'market',
  initialState,
  reducers: {
    setSelectedSymbol(state, action: PayloadAction<string>) {
      state.selectedSymbol = action.payload;
    },
    setSelectedTimeframe(state, action: PayloadAction<string>) {
      state.selectedTimeframe = action.payload;
    },
    updateDepthSnapshot(state, action: PayloadAction<DepthSnapshot>) {
      state.depth = action.payload;
    },
    setMarketKlineSnapshot(state, action: PayloadAction<MarketKlineSnapshot | null>) {
      const snapshot = action.payload;
      if (!snapshot) {
        state.kline = null;
        return;
      }
      const normalizedSnapshot = normalizeKlineSnapshot(snapshot);
      const limit = resolveKlineLimit(
        normalizedSnapshot.intervalSeconds,
        normalizedSnapshot.durationSeconds
      );
      if (
        state.kline &&
        state.kline.symbol === normalizedSnapshot.symbol &&
        state.kline.timeframe === normalizedSnapshot.timeframe
      ) {
        const mergedBars = trimBars(
          dedupeMarketBars([
          ...state.kline.bars,
          ...normalizedSnapshot.bars
          ]),
          limit
        );
        state.kline = {
          ...state.kline,
          ...normalizedSnapshot,
          bars: mergedBars,
          end: mergedBars.length ? mergedBars[mergedBars.length - 1].timestamp : null
        };
      } else {
        state.kline = normalizedSnapshot;
      }
    },
    setMarketAvailability(state, action: PayloadAction<MarketAvailability | null>) {
      state.availability = action.payload;
    },
    setTickerSnapshot(state, action: PayloadAction<MarketTickerSnapshot | null>) {
      if (tickerSnapshotsEqual(state.ticker, action.payload)) {
        return;
      }
      state.ticker = action.payload;
    },
    upsertMarketBar(state, action: PayloadAction<UpsertMarketBarPayload>) {
      const { bar, symbol, timeframe, intervalSeconds, durationSeconds } = action.payload;
      if (!state.kline) {
        state.kline = {
          symbol: symbol ?? state.selectedSymbol ?? '',
          timeframe: timeframe ?? state.selectedTimeframe ?? '',
          intervalSeconds: intervalSeconds ?? 0,
          durationSeconds: durationSeconds ?? 0,
          bars: [],
          end: null
        };
      }
      const snapshot = state.kline;
      if (!snapshot) {
        return;
      }
      if (symbol && symbol !== snapshot.symbol) {
        snapshot.symbol = symbol;
      }
      const timeframeChanged = Boolean(timeframe && timeframe !== snapshot.timeframe);
      if (timeframeChanged && timeframe) {
        snapshot.timeframe = timeframe;
      }
      if (intervalSeconds !== undefined && (timeframeChanged || snapshot.intervalSeconds <= 0)) {
        snapshot.intervalSeconds = intervalSeconds;
      }
      if (durationSeconds !== undefined) {
        snapshot.durationSeconds = durationSeconds;
      }
      const limit = resolveKlineLimit(snapshot.intervalSeconds, snapshot.durationSeconds);
      const { bar: normalizedBar, aggregated } = normalizeBarForTargetInterval(
        bar,
        snapshot.intervalSeconds,
        intervalSeconds
      );
      const existingIndex = snapshot.bars.findIndex((item) => item.timestamp === normalizedBar.timestamp);
      let nextBars: MarketBar[];
      if (existingIndex >= 0) {
        nextBars = snapshot.bars.map((item, index) =>
          index === existingIndex
            ? aggregated
              ? mergeBars(item, normalizedBar)
              : normalizedBar
            : item
        );
      } else {
        nextBars = [...snapshot.bars, normalizedBar];
      }
      nextBars.sort((left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp));
      nextBars = trimBars(nextBars, limit);
      snapshot.bars = nextBars;
      snapshot.end = nextBars.length ? nextBars[nextBars.length - 1].timestamp : null;
    },
    setMarketSubscriptionPending(
      state,
      action: PayloadAction<{ symbol: string | null; timeframe: string | null; topics: string[] }>
    ) {
      state.subscription = {
        status: 'pending',
        error: null,
        metadata: {
          id: null,
          symbol: action.payload.symbol,
          timeframe: action.payload.timeframe,
          topics: action.payload.topics,
          capabilities: null
        },
        connectionStatus: state.subscription.connectionStatus === 'idle'
          ? 'connecting'
          : state.subscription.connectionStatus
      };
    },
    setMarketSubscriptionReady(
      state,
      action: PayloadAction<{
        id: string | null;
        symbol: string | null;
        timeframe: string | null;
        topics: string[];
        capabilities?: Record<string, unknown> | null;
      }>
    ) {
      state.subscription = {
        status: 'ready',
        error: null,
        metadata: {
          id: action.payload.id,
          symbol: action.payload.symbol,
          timeframe: action.payload.timeframe,
          topics: action.payload.topics,
          capabilities: action.payload.capabilities ?? null
        },
        connectionStatus: 'connected'
      };
    },
    setMarketSubscriptionFailed(
      state,
      action: PayloadAction<{ error: string; symbol: string | null; timeframe: string | null }>
    ) {
      const previousTopics = state.subscription.metadata?.topics ?? [];
      state.subscription = {
        status: 'failed',
        error: action.payload.error,
        metadata: {
          id: null,
          symbol: action.payload.symbol,
          timeframe: action.payload.timeframe,
          topics: previousTopics,
          capabilities: null
        },
        connectionStatus: 'failed'
      };
    },
    resetMarketSubscription(state) {
      state.subscription = {
        status: 'idle',
        error: null,
        metadata: null,
        connectionStatus: 'idle'
      };
    },
    setMarketConnectionStatus(
      state,
      action: PayloadAction<{ status: MarketConnectionStatus; error?: string | null }>
    ) {
      state.subscription.connectionStatus = action.payload.status;
      if (action.payload.error !== undefined) {
        state.subscription.error = action.payload.error;
      }
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(initializeDashboard.pending, (state) => {
        state.status = 'loading';
        state.error = undefined;
      })
      .addCase(initializeDashboard.fulfilled, (state, action) => {
        const { depth, symbols, selectedSymbol, timeframes, selectedTimeframe } =
          action.payload.snapshot;
        state.status = 'succeeded';
        state.depth = depth;
        state.symbols = symbols;
        state.selectedSymbol = selectedSymbol;
        state.timeframes = timeframes;
        state.selectedTimeframe = selectedTimeframe;
        state.kline = action.payload.snapshot.marketKline
          ? normalizeKlineSnapshot(action.payload.snapshot.marketKline)
          : state.kline;
        state.availability = action.payload.snapshot.marketAvailability ?? state.availability;
        state.ticker = action.payload.snapshot.marketTicker ?? state.ticker;
      })
      .addCase(initializeDashboard.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.error.message;
      })
      .addCase(fetchMarketSnapshot.pending, (state, action) => {
        state.status = 'loading';
        state.error = undefined;
        const { symbol, timeframe, durationSeconds, requireRealtime } = action.meta.arg;
        state.lastSnapshotKey = `${symbol}__${timeframe}__${durationSeconds ?? ''}__${requireRealtime ? 'realtime' : 'historical'}`;
        state.lastSnapshotAt = Date.now();
        state.lastSnapshotEmpty = false;
      })
      .addCase(fetchMarketSnapshot.fulfilled, (state, action) => {
        state.status = 'succeeded';
        if (action.payload.kline) {
          state.kline = normalizeKlineSnapshot(action.payload.kline);
        }
        state.availability = action.payload.availability ?? null;
        state.ticker = action.payload.ticker ?? null;
        state.lastSnapshotEmpty = !action.payload.kline;
      })
      .addCase(fetchMarketSnapshot.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.error.message;
        state.lastSnapshotEmpty = false;
      });
  }
});

export const {
  setSelectedSymbol,
  setSelectedTimeframe,
  updateDepthSnapshot,
  setMarketKlineSnapshot,
  setMarketAvailability,
  setTickerSnapshot,
  upsertMarketBar,
  setMarketSubscriptionPending,
  setMarketSubscriptionReady,
  setMarketSubscriptionFailed,
  resetMarketSubscription,
  setMarketConnectionStatus
} = marketSlice.actions;

export default marketSlice.reducer;

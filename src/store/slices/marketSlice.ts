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
import { applyMarketPriceToBars } from '@features/market/bars/barLifecycle';
import { MAX_CACHED_KLINE_BARS } from '@features/market/history/initialBarLoadPolicy';
import { fetchEarlierMarketBars } from '@store/thunks/fetchEarlierMarketBars';
import type { BuiltInIndicatorSnapshot, MarketNewsList } from '@services/marketApi';

type RequestStatus = 'idle' | 'loading' | 'succeeded' | 'failed';

export { MAX_CACHED_KLINE_BARS };

export interface KlineHistoryPagingState {
  requestKey: string;
  initialStatus: 'idle' | 'measuring' | 'loading' | 'ready' | 'failed';
  earlierStatus: 'idle' | 'loading' | 'failed' | 'exhausted';
  initialTargetBars: number;
  oldestTimestamp: string | null;
  nextBefore: string | null;
  availabilityStart: string | null;
  hasEarlier: boolean;
  error: string | null;
  consecutiveEmptyWindows: number;
  boundaryReason: 'beginning' | 'max_cached' | null;
}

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
  snapshotRequestId: string | null;
  lastSnapshotKey: string | null;
  lastSnapshotAt: number | null;
  lastSnapshotEmpty: boolean;
  provisionalBarTimestamps: Record<string, true>;
  history: KlineHistoryPagingState;
  subscription: MarketSubscriptionState;
  builtinIndicators: BuiltInIndicatorSnapshot | null;
  news: MarketNewsList | null;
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
  snapshotRequestId: null,
  lastSnapshotKey: null,
  lastSnapshotAt: null,
  lastSnapshotEmpty: false,
  provisionalBarTimestamps: {},
  history: {
    requestKey: '',
    initialStatus: 'idle',
    earlierStatus: 'idle',
    initialTargetBars: 0,
    oldestTimestamp: null,
    nextBefore: null,
    availabilityStart: null,
    hasEarlier: false,
    error: null,
    consecutiveEmptyWindows: 0,
    boundaryReason: null
  },
  subscription: {
    status: 'idle',
    metadata: null,
    error: null,
    connectionStatus: 'idle'
  },
  builtinIndicators: null,
  news: null
};

interface UpsertMarketBarPayload {
  bar: MarketBar;
  symbol?: string | null;
  timeframe?: string | null;
  intervalSeconds?: number;
  durationSeconds?: number;
}

interface ApplyMarketPriceToKlinePayload {
  symbol: string;
  timeframe: string;
  price: number;
  updatedAt: string;
  intervalSeconds: number;
  volumeDelta?: number | null;
}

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
    left.lastSize === right.lastSize &&
    left.volume === right.volume &&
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
  const deduped = dedupeMarketBars(snapshot.bars ?? []);
  const bars = trimBars(deduped, MAX_CACHED_KLINE_BARS);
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
      if (state.selectedSymbol !== action.payload) {
        state.snapshotRequestId = null;
        state.status = 'idle';
        state.error = undefined;
        state.lastSnapshotKey = null;
        state.lastSnapshotAt = null;
        state.lastSnapshotEmpty = false;
        state.provisionalBarTimestamps = {};
        state.kline = null;
        state.availability = null;
        state.ticker = null;
        state.builtinIndicators = null;
        state.news = null;
      }
      state.selectedSymbol = action.payload;
    },
    setSelectedTimeframe(state, action: PayloadAction<string>) {
      if (state.selectedTimeframe !== action.payload) {
        state.snapshotRequestId = null;
        state.status = 'idle';
        state.error = undefined;
        state.lastSnapshotKey = null;
        state.lastSnapshotAt = null;
        state.lastSnapshotEmpty = false;
        state.provisionalBarTimestamps = {};
        state.kline = null;
        state.availability = null;
        state.ticker = null;
        state.builtinIndicators = null;
      }
      state.selectedTimeframe = action.payload;
    },
    resetMarketHistory(
      state,
      action: PayloadAction<{
        requestKey: string;
        initialTargetBars: number;
        initialStatus?: KlineHistoryPagingState['initialStatus'];
      }>
    ) {
      if (state.history.requestKey !== action.payload.requestKey && state.snapshotRequestId) {
        state.snapshotRequestId = null;
        state.status = 'idle';
        state.lastSnapshotKey = null;
        state.lastSnapshotAt = null;
        state.lastSnapshotEmpty = false;
      }
      state.history = {
        requestKey: action.payload.requestKey,
        initialStatus: action.payload.initialStatus ?? 'idle',
        earlierStatus: 'idle',
        initialTargetBars: action.payload.initialTargetBars,
        oldestTimestamp: null,
        nextBefore: null,
        availabilityStart: null,
        hasEarlier: false,
        error: null,
        consecutiveEmptyWindows: 0,
        boundaryReason: null
      };
    },
    updateDepthSnapshot(state, action: PayloadAction<DepthSnapshot>) {
      state.depth = action.payload;
    },
    setMarketKlineSnapshot(state, action: PayloadAction<MarketKlineSnapshot | null>) {
      const snapshot = action.payload;
      if (!snapshot) {
        state.kline = null;
        state.provisionalBarTimestamps = {};
        return;
      }
      const normalizedSnapshot = normalizeKlineSnapshot(snapshot);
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
          MAX_CACHED_KLINE_BARS
        );
        for (const bar of normalizedSnapshot.bars) {
          delete state.provisionalBarTimestamps[bar.timestamp];
        }
        const retained = new Set(mergedBars.map((bar) => bar.timestamp));
        for (const timestamp of Object.keys(state.provisionalBarTimestamps)) {
          if (!retained.has(timestamp)) delete state.provisionalBarTimestamps[timestamp];
        }
        state.kline = {
          ...state.kline,
          ...normalizedSnapshot,
          bars: mergedBars,
          end: mergedBars.length ? mergedBars[mergedBars.length - 1].timestamp : null
        };
      } else {
        state.kline = normalizedSnapshot;
        state.provisionalBarTimestamps = {};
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
    setBuiltinIndicatorSnapshot(state, action: PayloadAction<BuiltInIndicatorSnapshot | null>) {
      const incoming = action.payload;
      if (!incoming) {
        state.builtinIndicators = null;
        return;
      }
      if (
        state.selectedSymbol &&
        incoming.symbol.trim().toUpperCase() !== state.selectedSymbol.trim().toUpperCase()
      ) return;
      if (
        state.selectedTimeframe &&
        incoming.timeframe.replace(/^bar_/, '') !== state.selectedTimeframe.replace(/^bar_/, '')
      ) return;
      if (state.builtinIndicators && incoming.revision < state.builtinIndicators.revision) return;
      state.builtinIndicators = incoming;
    },
    setMarketNewsList(state, action: PayloadAction<MarketNewsList | null>) {
      const incoming = action.payload;
      if (!incoming) {
        state.news = null;
        return;
      }
      if (
        state.selectedSymbol &&
        incoming.symbol.trim().toUpperCase() !== state.selectedSymbol.trim().toUpperCase()
      ) return;
      if (state.news && incoming.revision < state.news.revision) return;
      state.news = incoming;
    },
    applyMarketPriceToKline(state, action: PayloadAction<ApplyMarketPriceToKlinePayload>) {
      const { symbol, timeframe, price, updatedAt, intervalSeconds, volumeDelta } = action.payload;
      if (!symbol || !timeframe || !Number.isFinite(intervalSeconds) || intervalSeconds <= 0) return;
      if (!state.kline) {
        state.kline = {
          symbol,
          timeframe,
          intervalSeconds,
          durationSeconds: 0,
          bars: [],
          end: null
        };
      }
      const snapshot = state.kline;
      if (
        snapshot.symbol.trim().toUpperCase() !== symbol.trim().toUpperCase() ||
        snapshot.timeframe !== timeframe
      ) {
        return;
      }
      const bucketTimestamp = floorTimestampToInterval(updatedAt, intervalSeconds);
      const result = applyMarketPriceToBars(snapshot.bars, {
        price,
        updatedAt,
        intervalSeconds,
        volumeDelta,
        existingBarIsProvisional: Boolean(bucketTimestamp && state.provisionalBarTimestamps[bucketTimestamp])
      });
      if (!result.changed) return;
      snapshot.bars = trimBars(result.bars, MAX_CACHED_KLINE_BARS);
      snapshot.end = snapshot.bars[snapshot.bars.length - 1]?.timestamp ?? null;
      if (result.provisionalTimestamp) {
        state.provisionalBarTimestamps[result.provisionalTimestamp] = true;
      }
      const retained = new Set(snapshot.bars.map((bar) => bar.timestamp));
      for (const timestamp of Object.keys(state.provisionalBarTimestamps)) {
        if (!retained.has(timestamp)) delete state.provisionalBarTimestamps[timestamp];
      }
    },
    upsertMarketBar(state, action: PayloadAction<UpsertMarketBarPayload>) {
      const { bar, symbol, timeframe, intervalSeconds, durationSeconds } = action.payload;
      if (
        symbol && state.selectedSymbol &&
        symbol.trim().toUpperCase() !== state.selectedSymbol.trim().toUpperCase()
      ) return;
      if (timeframe && state.selectedTimeframe && timeframe !== state.selectedTimeframe) return;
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
      if (symbol && snapshot.symbol && symbol.trim().toUpperCase() !== snapshot.symbol.trim().toUpperCase()) return;
      if (timeframe && snapshot.timeframe && timeframe !== snapshot.timeframe) return;
      const timeframeChanged = Boolean(timeframe && timeframe !== snapshot.timeframe);
      if (intervalSeconds !== undefined && (timeframeChanged || snapshot.intervalSeconds <= 0)) {
        snapshot.intervalSeconds = intervalSeconds;
      }
      if (durationSeconds !== undefined) {
        snapshot.durationSeconds = durationSeconds;
      }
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
              : normalizedBar.volume == null && item.volume != null
                ? { ...normalizedBar, volume: item.volume }
                : normalizedBar
            : item
        );
      } else {
        nextBars = [...snapshot.bars, normalizedBar];
      }
      nextBars.sort((left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp));
      nextBars = trimBars(nextBars, MAX_CACHED_KLINE_BARS);
      snapshot.bars = nextBars;
      snapshot.end = nextBars.length ? nextBars[nextBars.length - 1].timestamp : null;
      delete state.provisionalBarTimestamps[normalizedBar.timestamp];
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
        if (action.payload.snapshot.marketKline) state.provisionalBarTimestamps = {};
        state.availability = action.payload.snapshot.marketAvailability ?? state.availability;
        state.ticker = action.payload.snapshot.marketTicker ?? state.ticker;
      })
      .addCase(initializeDashboard.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.error.message;
      })
      .addCase(fetchMarketSnapshot.pending, (state, action) => {
        state.snapshotRequestId = action.meta.requestId;
        state.status = 'loading';
        state.error = undefined;
        const { symbol, timeframe, durationSeconds, targetBars, minimumBars, requireRealtime } = action.meta.arg;
        state.lastSnapshotKey = `${symbol}__${timeframe}__${durationSeconds ?? ''}${targetBars === undefined ? '' : `__${targetBars}`}${minimumBars === undefined ? '' : `__min-${minimumBars}`}__${requireRealtime ? 'realtime' : 'historical'}`;
        state.lastSnapshotAt = Date.now();
        state.lastSnapshotEmpty = false;
        if (state.history.requestKey.startsWith(`${symbol}|${timeframe}|`)) {
          state.history.initialStatus = 'loading';
          state.history.error = null;
        }
      })
      .addCase(fetchMarketSnapshot.fulfilled, (state, action) => {
        if (state.snapshotRequestId !== action.meta.requestId) return;
        state.snapshotRequestId = null;
        if (action.payload.requestKey && state.history.requestKey !== action.payload.requestKey) {
          state.status = 'idle';
          state.lastSnapshotKey = null;
          state.lastSnapshotAt = null;
          return;
        }
        state.status = 'succeeded';
        if (action.payload.kline) {
          const authoritative = normalizeKlineSnapshot(action.payload.kline);
          const sameStream = state.kline &&
            state.kline.symbol.trim().toUpperCase() === authoritative.symbol.trim().toUpperCase() &&
            state.kline.timeframe === authoritative.timeframe;
          const authoritativeLastMs = Date.parse(authoritative.bars[authoritative.bars.length - 1]?.timestamp ?? '');
          const newerProvisional = sameStream && Number.isFinite(authoritativeLastMs)
            ? state.kline!.bars.filter((bar) =>
                Date.parse(bar.timestamp) > authoritativeLastMs && Boolean(state.provisionalBarTimestamps[bar.timestamp])
              )
            : [];
          const mergedBars = trimBars(dedupeMarketBars([...authoritative.bars, ...newerProvisional]), MAX_CACHED_KLINE_BARS);
          state.kline = { ...authoritative, bars: mergedBars, end: mergedBars[mergedBars.length - 1]?.timestamp ?? null };
          state.provisionalBarTimestamps = Object.fromEntries(
            newerProvisional.map((bar) => [bar.timestamp, true as const])
          );
        }
        state.availability = action.payload.availability ?? null;
        state.ticker = action.payload.ticker ?? null;
        state.lastSnapshotEmpty = !action.payload.kline;
        if (
          state.history.requestKey.startsWith(`${action.payload.symbol}|${action.payload.timeframe}|`) ||
          state.history.requestKey === action.payload.requestKey
        ) {
          const bars = action.payload.kline?.bars ?? [];
          const oldestTimestamp = bars[0]?.timestamp ?? null;
          const availabilityStart = action.payload.availability?.start;
          state.history.initialStatus = 'ready';
          state.history.oldestTimestamp = oldestTimestamp;
          state.history.nextBefore = oldestTimestamp;
          state.history.availabilityStart = availabilityStart ?? null;
          state.history.consecutiveEmptyWindows = 0;
          state.history.boundaryReason = null;
          state.history.hasEarlier = Boolean(
            oldestTimestamp &&
            (!availabilityStart || Date.parse(oldestTimestamp) > Date.parse(availabilityStart)) &&
            bars.length < MAX_CACHED_KLINE_BARS
          );
        }
      })
      .addCase(fetchMarketSnapshot.rejected, (state, action) => {
        if (state.snapshotRequestId !== action.meta.requestId) return;
        state.snapshotRequestId = null;
        state.lastSnapshotAt = null;
        state.status = 'failed';
        state.error = action.error.message;
        state.lastSnapshotEmpty = false;
        if (state.history.requestKey.startsWith(`${action.meta.arg.symbol}|${action.meta.arg.timeframe}|`)) {
          state.history.initialStatus = 'failed';
          state.history.error = action.error.message ?? '首次行情加载失败';
        }
      })
      .addCase(fetchEarlierMarketBars.pending, (state, action) => {
        if (state.history.requestKey !== action.meta.arg.requestKey) return;
        state.history.earlierStatus = 'loading';
        state.history.error = null;
      })
      .addCase(fetchEarlierMarketBars.fulfilled, (state, action) => {
        if (state.history.requestKey !== action.payload.requestKey || !state.kline) return;
        const merged = dedupeMarketBars([...action.payload.bars, ...state.kline.bars]);
        state.kline.bars = merged.slice(-MAX_CACHED_KLINE_BARS);
        state.kline.end = state.kline.bars[state.kline.bars.length - 1]?.timestamp ?? null;
        state.history.oldestTimestamp = state.kline.bars[0]?.timestamp ?? null;
        state.history.nextBefore = action.payload.nextBefore;
        state.history.consecutiveEmptyWindows = action.payload.bars.length
          ? 0
          : state.history.consecutiveEmptyWindows + action.payload.emptyWindows;
        const maxCached = state.kline.bars.length >= MAX_CACHED_KLINE_BARS;
        state.history.hasEarlier = action.payload.hasEarlier && !maxCached;
        state.history.boundaryReason = maxCached ? 'max_cached' : action.payload.exhaustedReason;
        state.history.earlierStatus = state.history.hasEarlier ? 'idle' : 'exhausted';
      })
      .addCase(fetchEarlierMarketBars.rejected, (state, action) => {
        if (state.history.requestKey !== action.meta.arg.requestKey) return;
        state.history.earlierStatus = 'failed';
        state.history.error = action.error.message ?? '加载更早行情失败';
      });
  }
});

export const {
  setSelectedSymbol,
  setSelectedTimeframe,
  resetMarketHistory,
  updateDepthSnapshot,
  setMarketKlineSnapshot,
  setMarketAvailability,
  setTickerSnapshot,
  setBuiltinIndicatorSnapshot,
  setMarketNewsList,
  applyMarketPriceToKline,
  upsertMarketBar,
  setMarketSubscriptionPending,
  setMarketSubscriptionReady,
  setMarketSubscriptionFailed,
  resetMarketSubscription,
  setMarketConnectionStatus
} = marketSlice.actions;

export default marketSlice.reducer;

import { createAsyncThunk } from '@reduxjs/toolkit';
import type { RootState } from '@store/index';
import type { MarketSnapshotResult } from '@services/marketApi';
import { loadMarketSnapshot } from '@services/marketApi';

export interface FetchMarketSnapshotArgs {
  symbol: string;
  timeframe: string;
  durationSeconds?: number;
  targetBars?: number;
  minimumBars?: number;
  refreshAvailability?: boolean;
  requireRealtime?: boolean;
  force?: boolean;
  requestKey?: string;
}

export type FetchMarketSnapshotPayload = MarketSnapshotResult & {
  symbol: string;
  timeframe: string;
  requestKey?: string;
};

const SNAPSHOT_REQUEST_COOLDOWN_MS = 5000;
const EMPTY_SNAPSHOT_COOLDOWN_MS = 60000;

const buildSnapshotKey = (args: FetchMarketSnapshotArgs): string =>
  `${args.symbol}__${args.timeframe}__${args.durationSeconds ?? ''}${args.targetBars === undefined ? '' : `__${args.targetBars}`}${args.minimumBars === undefined ? '' : `__min-${args.minimumBars}`}__${args.requireRealtime ? 'realtime' : 'historical'}`;

export const fetchMarketSnapshot = createAsyncThunk<
  FetchMarketSnapshotPayload,
  FetchMarketSnapshotArgs,
  { state: RootState }
>(
  'market/fetchSnapshot',
  async ({ symbol, timeframe, durationSeconds, targetBars, minimumBars, refreshAvailability, requireRealtime, requestKey }, thunkAPI) => {
    const state = thunkAPI.getState();
    const token = state.auth.token;
    if (!token) {
      throw new Error('缺少访问令牌，无法获取行情数据');
    }

    const snapshot = await loadMarketSnapshot(token, {
      symbol,
      timeframe,
      durationSeconds,
      targetBars,
      minimumBars,
      refreshAvailability,
      requireRealtime
    });

    return {
      ...snapshot,
      symbol,
      timeframe,
      requestKey
    };
  },
  {
    condition: (args, { getState }) => {
      if (args.force) {
        return true;
      }
      const state = getState();
      const market = state.market;
      const key = buildSnapshotKey(args);
      // A request for the previous chart must not block the newly selected chart.
      if (market.status === 'loading' && market.lastSnapshotKey === key) {
        return false;
      }
      if (!market.lastSnapshotAt || market.lastSnapshotKey !== key) {
        return true;
      }
      const now = Date.now();
      const elapsed = now - market.lastSnapshotAt;
      const cooldown = market.lastSnapshotEmpty
        ? EMPTY_SNAPSHOT_COOLDOWN_MS
        : SNAPSHOT_REQUEST_COOLDOWN_MS;
      return elapsed >= cooldown;
    }
  }
);

import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { ActiveSubscriptionSummaryPayload } from '@services/marketApi';
interface MarketSubscriptionsState {
  items: ActiveSubscriptionSummaryPayload[];
  status: 'idle' | 'updating';
  error: string | null;
  updatedAt: string | null;
  telemetry?: Record<string, unknown>;
  streamingEnabled: boolean;
}
const initialState: MarketSubscriptionsState = { items: [], status: 'idle', error: null, updatedAt: null, streamingEnabled: true };
const slice = createSlice({
  name: 'marketSubscriptions', initialState,
  reducers: {
    setMarketDataSubscriptions(state, action: PayloadAction<Partial<Pick<MarketSubscriptionsState, 'items' | 'updatedAt' | 'telemetry' | 'error'>>>) {
      Object.assign(state, action.payload);
    },
    setMarketDataSubscriptionsStatus(state, action: PayloadAction<{ status: 'idle' | 'updating'; error?: string | null }>) {
      Object.assign(state, action.payload);
    },
    setMarketDataSubscriptionsStreamingEnabled(state, action: PayloadAction<boolean>) {
      state.streamingEnabled = action.payload;
    }
  }
});
export const { setMarketDataSubscriptions, setMarketDataSubscriptionsStatus, setMarketDataSubscriptionsStreamingEnabled } = slice.actions;
export default slice.reducer;

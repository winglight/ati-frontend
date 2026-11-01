import { createAsyncThunk } from '@reduxjs/toolkit';
import { fetchScreenerSummaries, fetchScreenerDashboardSnapshot } from '@services/screenersApi';
import type { ScreenerSummaryItem } from '@features/screeners/types';

export const loadScreenerSummaries = createAsyncThunk<
  { items: ScreenerSummaryItem[] },
  void,
  { rejectValue: string }
>('screeners/loadSummaries', async (_, { rejectWithValue, signal }) => {
  try {
    return await fetchScreenerSummaries(signal);
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    return rejectWithValue(error instanceof Error ? error.message : 'screeners_request_failed');
  }
});

export const loadScreenerDashboard = createAsyncThunk<
  Record<string, unknown>, string, { rejectValue: string }
>('screeners/loadDashboard', async (id, { rejectWithValue, signal }) => {
  try {
    return await fetchScreenerDashboardSnapshot(id, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    return rejectWithValue(error instanceof Error ? error.message : 'screeners_request_failed');
  }
});

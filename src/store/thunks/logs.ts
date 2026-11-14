import { createAsyncThunk } from '@reduxjs/toolkit';
import type { RootState } from '@store/index';
import {
  type LogQueryParams,
  type LogQueryResult,
  LogsApiError,
  fetchLogs as fetchLogsRequest
} from '@services/logsApi';
import { expandLevels } from '../../utils/logLevels';

export interface FetchLogsArgs extends Partial<LogQueryParams> {}

export const fetchLogs = createAsyncThunk<
  LogQueryResult,
  FetchLogsArgs | undefined,
  { state: RootState; rejectValue: string | {message: string; availableModules: string[]} }
>('logs/fetchLogs', async (params, { getState, rejectWithValue }) => {
  const state = getState();
  const current = state.logs;

  const requestedLevels = params?.levels ?? current.filters.levels;
  const effectiveLevels = expandLevels(requestedLevels ?? []);

  const query: LogQueryParams = {
    page: params?.page ?? current.page,
    pageSize: params?.pageSize ?? current.pageSize,
    levels: effectiveLevels,
    start: params?.start ?? current.filters.start,
    end: params?.end ?? current.filters.end,
    search: params?.search ?? (current.filters.search || undefined),
    module: params?.module ?? current.filters.module ?? 'all',
    requestId: params?.requestId ?? current.filters.requestId
  };

  // Strip empty arrays to avoid sending redundant params
  if (query.levels && query.levels.length === 0) {
    delete query.levels;
  }
  if (!query.search) {
    delete query.search;
  }
  if (!query.start) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    query.start = today.toISOString();
  }

  try {
    return await fetchLogsRequest(query);
  } catch (error) {
    if (error instanceof LogsApiError) {
      return rejectWithValue({message: error.message, availableModules: error.availableModules});
    }
    throw error;
  }
});

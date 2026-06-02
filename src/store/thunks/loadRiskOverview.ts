import { createAsyncThunk } from '@reduxjs/toolkit';
import type { RiskRuleItem } from '@features/dashboard/types';
import type { RootState } from '@store/index';
import type { RiskEventItem, RiskMetricsSummary } from '@features/risk/types';
import {
  fetchRiskOverview,
  mapRiskEvents,
  mapRiskMetrics,
  mapRiskRules
} from '@services/riskApi';

export interface RiskOverviewPayload {
  rules: RiskRuleItem[];
  metrics: RiskMetricsSummary | null;
  events: RiskEventItem[];
}

export const loadRiskOverview = createAsyncThunk<
  RiskOverviewPayload,
  void,
  { state: RootState }
>('risk/loadOverview', async (_, thunkAPI) => {
  const token = thunkAPI.getState().auth.token;
  if (!token) {
    throw new Error('缺少访问令牌，无法加载风控数据');
  }

  const overview = await fetchRiskOverview(token, { limit: 30 });

  const metrics = mapRiskMetrics(overview.metrics);
  const rules = mapRiskRules(overview.rules.items ?? [], metrics.rules);
  const events = mapRiskEvents(overview.events.items ?? []);

  return {
    rules,
    metrics,
    events
  };
});

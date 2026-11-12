import { today } from '../features/reports/period';

export interface StrategyDailyMetric {
  deploymentId: number;
  tradingDate?: string | null;
  dailyPnl: number | null;
}

// The backend defines the New York trading day and closed execution accounting.
// Do not substitute range totals or infer zero when current-day evidence is absent.
export function todayRealizedPnl(metric: StrategyDailyMetric | null | undefined, deploymentId: number | null): number | null {
  return metric?.deploymentId === deploymentId && metric.tradingDate === today() &&
    typeof metric.dailyPnl === 'number' && Number.isFinite(metric.dailyPnl) ? metric.dailyPnl : null;
}

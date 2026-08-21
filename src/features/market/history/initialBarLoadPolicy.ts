const MIN_INITIAL_BARS = 300;
const MAX_INITIAL_BARS = 800;
const DEFAULT_CHART_WIDTH = 736;
const DEFAULT_BAR_SPACING = 8;

const BASELINE_BARS: Record<string, number> = {
  '1m': 600,
  '5m': 600,
  '15m': 500,
  '30m': 500,
  '1h': 400,
  '4h': 400,
  '1d': 300
};

const normalizeTimeframe = (value: string): string =>
  value.trim().replace(/^bar_/, '').replace(/mo$/i, 'M');

export interface InitialBarLoadPlan {
  visibleBars: number;
  targetBars: number;
  durationSeconds: number;
  sessionGapFactor: number;
}

export const resolveInitialBarLoadPlan = (
  timeframe: string,
  intervalSeconds: number,
  chartWidth = DEFAULT_CHART_WIDTH
): InitialBarLoadPlan => {
  const safeWidth = Number.isFinite(chartWidth) && chartWidth > 0 ? Math.max(320, chartWidth) : DEFAULT_CHART_WIDTH;
  const safeInterval = Number.isFinite(intervalSeconds) && intervalSeconds > 0 ? intervalSeconds : 300;
  const normalized = normalizeTimeframe(timeframe);
  const visibleBars = Math.ceil(safeWidth / DEFAULT_BAR_SPACING);
  const baseline = BASELINE_BARS[normalized] ?? 400;
  const targetBars = Math.max(
    MIN_INITIAL_BARS,
    Math.min(MAX_INITIAL_BARS, Math.max(visibleBars * 2, baseline))
  );
  const sessionGapFactor = safeInterval >= 24 * 60 * 60 ? 2 : 3;
  return {
    visibleBars,
    targetBars,
    durationSeconds: safeInterval * targetBars * sessionGapFactor,
    sessionGapFactor
  };
};

export const EARLIER_PAGE_TARGET_BARS = 500;
export const MAX_CACHED_KLINE_BARS = 20_000;

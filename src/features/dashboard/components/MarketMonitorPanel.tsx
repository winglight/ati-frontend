import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@i18n';
import type {
  MarketAvailability,
  MarketBar,
  MarketConnectionStatus,
  MarketSubscriptionState,
  MarketTickerSnapshot,
  OrderItem,
  PositionItem,
  RiskRuleItem,
  SymbolInfo,
  TradeMarker,
  TimeframeOption
} from '../types';
import type { SaveRiskRuleArgs } from '@store/thunks/riskRules';
import type { PriceOverlay } from './CandlestickChart';
import PineEnabledMarketChart from './PineEnabledMarketChart';
import type { ResinIndicatorLayer } from './PineEnabledMarketChart';
import IndicatorControls from '@features/indicators/components/IndicatorControls';
import AddToWatchlistButton from '@components/AddToWatchlistButton';
import MarketNewsPanel from './MarketNewsPanel';
import type { BuiltInIndicatorSnapshot, MarketNewsList } from '@services/marketApi';
// 已移除 DOM 趋势图组件引用
import SymbolCombobox from './SymbolCombobox';
import styles from './MarketMonitorPanel.module.css';
import { extractRootSymbol, formatPriceWithTick } from '../utils/priceFormatting';

const l = (english: string, chinese: string) =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;


interface MarketMonitorPanelProps {
  symbols: SymbolInfo[];
  selectedSymbol: string;
  timeframes: TimeframeOption[];
  selectedTimeframe: string;
  bars: MarketBar[];
  orders?: OrderItem[];
  intervalSeconds?: number | null;
  ticker: MarketTickerSnapshot | null;
  availability: MarketAvailability | null;
  subscription: MarketSubscriptionState;
  connectionStatus: MarketConnectionStatus;
  subscriptionNotice?: string | null;
  monitorActive: boolean;
  authToken?: string | null;
  builtinIndicators?: BuiltInIndicatorSnapshot | null;
  marketNews?: MarketNewsList | null;
  position: PositionItem | null;
  riskRule: RiskRuleItem | null;
  riskRuleSaving: boolean;
  lastSavedRuleId?: string;
  onSymbolChange: (symbol: string) => void;
  onTimeframeChange: (timeframe: string) => void;
  onToggleMonitor: () => void;
  onRefresh: () => void;
  onLoadEarlier?: () => void;
  onLoadLater?: () => void;
  loadingEarlier?: boolean;
  initialHistoryLoading?: boolean;
  historyEarlierStatus?: 'idle' | 'loading' | 'failed' | 'exhausted';
  historyBoundaryReason?: 'beginning' | 'max_cached' | null;
  historyError?: string | null;
  onChartViewportWidthChange?: (width: number) => void;
  onSaveRiskRule: (input: SaveRiskRuleArgs) => void;
  onToggleRiskRule: (rule: RiskRuleItem, enabled: boolean) => void;
  onRetryConnection: () => void;
  exitTarget?: { sl: number | null; tp: number | null } | null;
}

const DEBUG_MARKET_MONITOR = import.meta.env?.VITE_DEBUG_MARKET_MONITOR === 'true';
const TIMESTAMP_TIMEZONE_SUFFIX = /(Z|z|[+-]\d{2}:?\d{2})$/;

const parseUtcStoredTimestampMs = (value: string | null | undefined): number | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  const normalized = TIMESTAMP_TIMEZONE_SUFFIX.test(trimmed)
    ? trimmed
    : `${trimmed.replace(' ', 'T')}Z`;
  const parsed = new Date(normalized).getTime();
  return Number.isFinite(parsed) ? parsed : null;
};

export const hasFilledOrderAfterBarRange = (
  orders: OrderItem[],
  bars: MarketBar[],
  selectedSymbol: string,
  intervalSeconds: number | null | undefined
): boolean => {
  if (!orders.length || !bars.length) return false;
  const latestBarMs = Math.max(
    ...bars
      .map((bar) => parseUtcStoredTimestampMs(bar.timestamp))
      .filter((value): value is number => value !== null)
  );
  if (!Number.isFinite(latestBarMs)) return false;
  const barEndMs = latestBarMs + Math.max(1, intervalSeconds ?? 1) * 1000;
  const targetSymbol = extractRootSymbol(selectedSymbol);
  return orders.some((order) => {
    if (order.status !== 'filled') return false;
    const orderSymbol = extractRootSymbol(order.symbol);
    if (targetSymbol && orderSymbol && orderSymbol !== targetSymbol) return false;
    const timestampMs = parseUtcStoredTimestampMs(
      order.executedAt ?? order.updatedAt ?? order.createdAt ?? null
    );
    return timestampMs !== null && timestampMs >= barEndMs;
  });
};

const resolveOrderPositionEffect = (order: OrderItem): 'open' | 'close' | null => {
  const raw = order.raw ?? {};
  const candidates = [order.positionEffect, raw.position_effect, raw.positionEffect];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const normalized = candidate.trim().toLowerCase().replace(/[\s_]+/g, '-');
    if (normalized === 'open' || normalized === 'entry' || normalized === 'o') return 'open';
    if (
      normalized === 'close' || normalized === 'closed' || normalized === 'exit' ||
      normalized === 'reduce' || normalized === 'reverse' || normalized === 'c'
    ) return 'close';
  }
  return null;
};

export const buildOrderTradeMarkers = (
  orders: OrderItem[],
  bars: MarketBar[],
  selectedSymbol: string,
  intervalSeconds: number | null | undefined
): TradeMarker[] => {
  if (!orders.length || !bars.length) return [];
  const timestamps = bars
    .map((bar) => parseUtcStoredTimestampMs(bar.timestamp))
    .filter((value): value is number => value !== null);
  if (!timestamps.length) return [];

  const start = Math.min(...timestamps);
  const end = Math.max(...timestamps) + Math.max(1, intervalSeconds ?? 1) * 1000;
  const targetSymbol = extractRootSymbol(selectedSymbol);

  return orders.flatMap((order): TradeMarker[] => {
    const orderSymbol = extractRootSymbol(order.symbol);
    if (targetSymbol && orderSymbol && orderSymbol !== targetSymbol) return [];
    if (order.status !== 'filled' || (order.side !== 'buy' && order.side !== 'sell')) return [];
    const timestampMs = parseUtcStoredTimestampMs(
      order.executedAt ?? order.updatedAt ?? order.createdAt ?? null
    );
    if (timestampMs === null || timestampMs < start || timestampMs > end) return [];
    const price = order.fillPrice ?? order.price ?? null;
    if (typeof price !== 'number' || !Number.isFinite(price)) return [];
    const quantity = Number.isFinite(order.filled) && order.filled > 0 ? order.filled : order.quantity;
    return [{
      id: order.id,
      // Use the already-normalized instant. Passing a timezone-less string to
      // Lightweight Charts would make the browser parse it as local time again.
      timestamp: timestampMs,
      side: order.side,
      price,
      quantity,
      positionEffect: resolveOrderPositionEffect(order)
    }];
  });
};

const numberFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const currencyFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const formatNumber = (value: number | null | undefined, fractionDigits = 2): string => {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  if (fractionDigits !== 2) {
    return value.toFixed(fractionDigits);
  }
  return numberFormatter.format(value);
};

const formatPercent = (value: number | null | undefined): string => {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
};

const formatCurrency = (value: number | null | undefined): string => {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return currencyFormatter.format(value);
};

export const selectBestTickerPrice = (
  snapshot: MarketTickerSnapshot | null | undefined
): number | null => {
  if (!snapshot) {
    return null;
  }
  const { midPrice, last, bid, ask, close } = snapshot;
  for (const candidate of [midPrice, last, bid, ask, close]) {
    if (candidate != null && Number.isFinite(candidate)) {
      return candidate;
    }
  }
  return null;
};

// 已移除 DOM 信号时间格式化，避免保留无用函数

const pickMetricValue = (rule: RiskRuleItem | null, keys: string[]): number | null => {
  if (!rule?.metrics?.metrics) {
    return null;
  }
  for (const key of keys) {
    const candidate = rule.metrics.metrics[key];
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return candidate;
    }
  }
  return null;
};

export interface TrailingSnapshot {
  peak: number | null;
  trough: number | null;
}

const MIN_TAKE_PROFIT_GAP = 1e-6;

export const advanceTrailingSnapshot = (
  previous: TrailingSnapshot | null,
  position: PositionItem,
  price: number | null
): TrailingSnapshot => {
  const baseline = Number.isFinite(position.avgPrice) ? position.avgPrice : price;
  if (position.direction === 'long') {
    const peakBaseline = previous?.peak ?? baseline ?? null;
    const troughBaseline = previous?.trough ?? baseline ?? null;
    const peak =
      price != null && Number.isFinite(price)
        ? Math.max(peakBaseline ?? price, price)
        : peakBaseline;
    return {
      peak: peak ?? null,
      trough: troughBaseline ?? null
    };
  }
  const peakBaseline = previous?.peak ?? baseline ?? null;
  const troughBaseline = previous?.trough ?? baseline ?? null;
  const trough =
    price != null && Number.isFinite(price)
      ? Math.min(troughBaseline ?? price, price)
      : troughBaseline;
  return {
    peak: peakBaseline ?? null,
    trough: trough ?? null
  };
};

export const resolveRiskPrice = (
  rule: RiskRuleItem | null,
  type: 'stopLoss' | 'takeProfit',
  position: PositionItem | null,
  currentPrice: number | null,
  trailingSnapshot: TrailingSnapshot | null
): number | null => {
  if (!rule) {
    return null;
  }
  const metric = pickMetricValue(rule, type === 'stopLoss'
    ? ['stop_loss_price', 'sl_price', 'stop_loss']
    : ['take_profit_price', 'tp_price', 'take_profit']);
  if (metric != null) {
    return metric;
  }
  if (rule.type === 'trailing' || rule.type === 'atr_trailing') {
    if (rule.type === 'trailing' && type === 'takeProfit') {
      return null;
    }
    if (!position) {
      return null;
    }
    const avgPrice = position.avgPrice;
    if (avgPrice == null || Number.isNaN(avgPrice)) {
      return null;
    }
    const price = currentPrice != null && Number.isFinite(currentPrice) ? currentPrice : null;
    const distance =
      rule.trailingDistance != null && Number.isFinite(rule.trailingDistance)
        ? Math.abs(rule.trailingDistance)
        : null;
    const percent =
      rule.trailingPercent != null && Number.isFinite(rule.trailingPercent)
        ? Math.abs(rule.trailingPercent)
        : null;
    if (position.direction === 'long') {
      const peak = trailingSnapshot?.peak ?? (price ?? avgPrice);
      if (peak == null || Number.isNaN(peak)) {
        return null;
      }
      let threshold = 0;
      if (distance != null) {
        threshold = Math.max(threshold, distance);
      }
      if (percent != null && peak > avgPrice) {
        threshold = Math.max(threshold, (peak - avgPrice) * percent);
      }
      const stop = peak - threshold;
      if (type === 'stopLoss') {
        return stop;
      }
      const desired = price ?? peak;
      return Math.max(desired, stop + Math.max(MIN_TAKE_PROFIT_GAP, 0));
    }
    const trough = trailingSnapshot?.trough ?? (price ?? avgPrice);
    if (trough == null || Number.isNaN(trough)) {
      return null;
    }
    let threshold = 0;
    if (distance != null) {
      threshold = Math.max(threshold, distance);
    }
    if (percent != null && avgPrice > trough) {
      threshold = Math.max(threshold, (avgPrice - trough) * percent);
    }
    const stop = trough + threshold;
    if (type === 'stopLoss') {
      return stop;
    }
    const desired = price ?? trough;
    return Math.min(desired, stop - Math.max(MIN_TAKE_PROFIT_GAP, 0));
  }
  const explicit =
    type === 'stopLoss' ? rule.stopLossPrice : rule.takeProfitPrice;
  if (explicit != null && Number.isFinite(explicit)) {
    return explicit;
  }
  const base = position?.avgPrice;
  if (base == null || Number.isNaN(base)) {
    return null;
  }
  const offset = type === 'stopLoss' ? rule.stopLossOffset : rule.takeProfitOffset;
  if (offset == null || Number.isNaN(offset)) {
    return null;
  }
  const direction = position?.direction;
  if (direction !== 'long' && direction !== 'short') {
    return null;
  }
  const distance = Math.abs(offset);
  if (distance <= 0) {
    return null;
  }
  if (type === 'stopLoss') {
    return direction === 'long' ? base - distance : base + distance;
  }
  return direction === 'long' ? base + distance : base - distance;
};

interface DistributionMarker {
  key: 'low' | 'open' | 'close' | 'high';
  label: string;
  value: number | null;
  percent: number;
}

const DISTRIBUTION_LABEL_MAP: Record<DistributionMarker['key'], string> = {
  low: 'Low',
  open: 'Open',
  close: 'Close',
  high: 'High'
};

const DISTRIBUTION_SORT_WEIGHT: Record<DistributionMarker['key'], number> = {
  low: 0,
  close: 1,
  open: 2,
  high: 3
};

type MarkerAlignment = 'center' | 'left' | 'right' | 'farLeft' | 'farRight';

type EnrichedDistributionMarker = DistributionMarker & {
  displayValue: string;
  accessibleLabel: string;
  tooltip: string;
  alignment: MarkerAlignment;
  displayPercent: number;
};

const clampPercent = (value: number | null, fallback: number): number => {
  const boundedFallback = Math.max(0, Math.min(100, fallback));
  if (value == null || Number.isNaN(value)) {
    return boundedFallback;
  }
  return Math.max(0, Math.min(100, value));
};

const clampPercentWithPadding = (value: number, padding: number): number => {
  const effectivePadding = Math.max(0, Math.min(50, padding));
  const bounded = Math.max(0, Math.min(100, value));
  return Math.max(effectivePadding, Math.min(100 - effectivePadding, bounded));
};

const distributeMarkerPercents = (markers: Array<{ percent: number }>): number[] => {
  if (!markers.length) {
    return [];
  }
  if (markers.length === 1) {
    return [50];
  }

  const MIN_GAP = 18;
  const EDGE_PADDING = 6;
  const slotStep = markers.length > 1 ? (100 - EDGE_PADDING * 2) / (markers.length - 1) : 0;
  const blended = markers.map((marker, index) => {
    const slot = EDGE_PADDING + slotStep * index;
    return clampPercentWithPadding(marker.percent * 0.32 + slot * 0.68, EDGE_PADDING);
  });

  for (let index = 1; index < blended.length; index++) {
    blended[index] = Math.max(blended[index]!, blended[index - 1]! + MIN_GAP);
  }

  for (let index = blended.length - 2; index >= 0; index--) {
    blended[index] = Math.min(blended[index]!, blended[index + 1]! - MIN_GAP);
  }

  return blended.map((value) => clampPercentWithPadding(value, EDGE_PADDING));
};

const isFiniteNumber = (value: number | null | undefined): value is number =>
  value != null && Number.isFinite(value);

const computeDistribution = (
  bars: MarketBar[],
  markerValues: { open: number | null; close: number | null; fallbackOpen?: number | null; fallbackClose?: number | null }
) => {
  if (!bars.length) {
    return { low: null, high: null, markers: [] as DistributionMarker[] };
  }
  const lows = bars
    .map((bar) => bar.low)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const highs = bars
    .map((bar) => bar.high)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  if (!lows.length || !highs.length) {
    return { low: null, high: null, markers: [] as DistributionMarker[] };
  }
  const low = Math.min(...lows);
  const high = Math.max(...highs);
  const range = high - low;
  const percentFor = (value: number | null): number | null => {
    if (!isFiniteNumber(value) || range <= 0) {
      return null;
    }
    const ratio = ((value - low) / range) * 100;
    if (!Number.isFinite(ratio)) {
      return null;
    }
    return Math.max(0, Math.min(100, ratio));
  };
  const resolvedOpen = isFiniteNumber(markerValues.open)
    ? markerValues.open
    : isFiniteNumber(markerValues.fallbackOpen)
      ? markerValues.fallbackOpen
      : null;
  const resolvedClose = isFiniteNumber(markerValues.close)
    ? markerValues.close
    : isFiniteNumber(markerValues.fallbackClose)
      ? markerValues.fallbackClose
      : null;
  const markers: DistributionMarker[] = [
    { key: 'low', label: 'L', value: low, percent: 0 },
    {
      key: 'open',
      label: 'O',
      value: resolvedOpen,
      percent: clampPercent(percentFor(resolvedOpen), 0)
    },
    {
      key: 'close',
      label: 'C',
      value: resolvedClose,
      percent: clampPercent(percentFor(resolvedClose), 50)
    },
    { key: 'high', label: 'H', value: high, percent: 100 }
  ];
  return { low, high, markers };
};

  function MarketMonitorPanel({
  symbols,
  selectedSymbol,
  timeframes,
  selectedTimeframe,
  bars,
  orders = [],
  intervalSeconds = null,
  ticker,
  subscription,
  connectionStatus: realtimeConnectionStatus,
  monitorActive,
  authToken = null,
  builtinIndicators = null,
  marketNews = null,
  position,
  onSymbolChange,
  onTimeframeChange,
    onToggleMonitor,
    onLoadEarlier,
    onLoadLater,
    loadingEarlier = false,
    initialHistoryLoading = false,
    historyEarlierStatus = 'idle',
    historyBoundaryReason = null,
    historyError = null,
    onChartViewportWidthChange,
    onRetryConnection,
  exitTarget = null
}: MarketMonitorPanelProps) {
  const [indicatorLayers, setIndicatorLayers] = useState<ResinIndicatorLayer[]>([]);
  const handleIndicatorLayersChange = useCallback((layers: ResinIndicatorLayer[]) => {
    setIndicatorLayers(layers);
  }, []);
  const { t } = useTranslation();

  const timeframeLabelMap: Record<string, string> = useMemo(
    () => ({
      '1m': t('dashboard.kline.timeframe.1m'),
      '5m': t('dashboard.kline.timeframe.5m'),
      '15m': t('dashboard.kline.timeframe.15m'),
      '1h': t('dashboard.kline.timeframe.1h'),
      '1d': t('dashboard.kline.timeframe.1d')
    }),
    [t]
  );
  const tickerBestPrice = selectBestTickerPrice(ticker);
  const renderableBars = bars;
  const orderTradeMarkers = useMemo(
    () => buildOrderTradeMarkers(orders, renderableBars, selectedSymbol, intervalSeconds),
    [intervalSeconds, orders, renderableBars, selectedSymbol]
  );
  const needsLatestBars = useMemo(
    () => hasFilledOrderAfterBarRange(orders, renderableBars, selectedSymbol, intervalSeconds),
    [intervalSeconds, orders, renderableBars, selectedSymbol]
  );
  useEffect(() => {
    if (needsLatestBars) onLoadLater?.();
  }, [needsLatestBars, onLoadLater]);
  const latestBar = renderableBars.length > 0 ? renderableBars[renderableBars.length - 1] : undefined;
  const previousBar = renderableBars.length > 1 ? renderableBars[renderableBars.length - 2] : undefined;
  const referencePrice = ticker?.close ?? previousBar?.close ?? latestBar?.open ?? null;
  const fallbackPrice = position?.markPrice ?? null;
  const effectiveLastPrice = tickerBestPrice ?? fallbackPrice ?? latestBar?.close ?? null;
  const subscriptionStatus = subscription.status;
  const subscriptionError = subscription.error;
  const changeValue =
    ticker?.change ??
    (effectiveLastPrice !== null && referencePrice !== null ? effectiveLastPrice - referencePrice : null);
  const changePercent =
    ticker?.changePercent ?? (changeValue !== null && referencePrice ? (changeValue / referencePrice) * 100 : null);

  const effectiveClosePrice = tickerBestPrice ?? latestBar?.close ?? null;
  const distribution = useMemo(
    () =>
      computeDistribution(renderableBars, {
        open: latestBar?.open ?? null,
        close: effectiveClosePrice,
        fallbackOpen: previousBar?.close ?? previousBar?.open ?? null,
        fallbackClose: previousBar?.close ?? previousBar?.open ?? null
      }),
    [
      renderableBars,
      effectiveClosePrice,
      latestBar?.open,
      previousBar?.close,
      previousBar?.open
    ]
  );
  useEffect(() => {
    if (!DEBUG_MARKET_MONITOR) {
      return;
    }
    console.info('[MarketMonitorPanel] subscription state updated', subscription);
  }, [subscription]);

  useEffect(() => {
    if (!DEBUG_MARKET_MONITOR) {
      return;
    }
    console.info('[MarketMonitorPanel] ticker snapshot updated', ticker);
  }, [ticker]);

  useEffect(() => {
    if (!DEBUG_MARKET_MONITOR) {
      return;
    }
    const latestBar = bars.length > 0 ? bars[bars.length - 1] : null;
    console.info('[MarketMonitorPanel] bars updated', { count: bars.length, latestBar });
  }, [bars]);

  // Reference monitor-related props in debug mode to avoid unused warnings
  useEffect(() => {
    if (!DEBUG_MARKET_MONITOR) {
      return;
    }
    console.info('[MarketMonitorPanel] monitor state', {
      active: monitorActive,
      toggleFnPresent: typeof onToggleMonitor === 'function'
    });
  }, [monitorActive, onToggleMonitor]);

  const hasPosition = Boolean(position && Number.isFinite(position.quantity) && position.quantity !== 0);

  const positionSymbol = position?.symbol ?? selectedSymbol;
  const symbolMetadata = useMemo(() => {
    const target = positionSymbol?.toUpperCase() ?? selectedSymbol?.toUpperCase();
    if (!target) {
      return null;
    }
    const direct = symbols.find((item) => item.symbol.toUpperCase() === target);
    if (direct) {
      return direct;
    }
    const root = target.replace(/\d+.*/, '');
    return symbols.find((item) => item.symbol.toUpperCase() === root) ?? null;
  }, [positionSymbol, selectedSymbol, symbols]);
  const priceTickSize = symbolMetadata?.tickSize ?? undefined;

  const formattedLastPrice = formatPriceWithTick(effectiveClosePrice, positionSymbol, {
    tickSize: priceTickSize
  });
  const formattedLow = formatPriceWithTick(distribution.low, positionSymbol, {
    tickSize: priceTickSize
  });
  const formattedHigh = formatPriceWithTick(distribution.high, positionSymbol, {
    tickSize: priceTickSize
  });
  const changeValueClass =
    changeValue != null && !Number.isNaN(changeValue)
      ? changeValue >= 0
        ? styles.metricPositive
        : styles.metricNegative
      : '';
  const changePercentClass =
    changePercent != null && !Number.isNaN(changePercent)
      ? changePercent >= 0
        ? styles.metricPositive
        : styles.metricNegative
      : '';
  const changePercentDisplay = formatPercent(changePercent);
  const changePercentInline =
    changePercentDisplay === '—' ? changePercentDisplay : `(${changePercentDisplay})`;

  const exitStopLossPrice =
    exitTarget?.sl != null && Number.isFinite(exitTarget.sl) ? exitTarget.sl : null;
  const exitTakeProfitPrice =
    exitTarget?.tp != null && Number.isFinite(exitTarget.tp) ? exitTarget.tp : null;
  // Keep chart overlays consistent with the position card by using Exit Engine targets only.
  const overlayStopLossPrice =
    hasPosition && exitStopLossPrice != null ? exitStopLossPrice : null;
  const overlayTakeProfitPrice =
    hasPosition && exitTakeProfitPrice != null ? exitTakeProfitPrice : null;

  const overlays = useMemo<PriceOverlay[]>(() => {
    const next: PriceOverlay[] = [];
    if (effectiveLastPrice !== null && Number.isFinite(effectiveLastPrice)) {
      next.push({
        id: 'last-price',
        price: effectiveLastPrice,
        label: `${t('dashboard.kline.overlay.latest')} ${formatNumber(effectiveLastPrice)}`,
        color: '#f59e0b'
      });
    }
    if (hasPosition && position?.avgPrice != null && Number.isFinite(position.avgPrice)) {
      next.push({
        id: 'avg-price',
        price: position.avgPrice,
        label: `${t('dashboard.kline.overlay.cost')} ${formatNumber(position.avgPrice)}`,
        color: '#c084fc'
      });
    }
    if (overlayStopLossPrice != null) {
      next.push({
        id: 'stop-loss',
        price: overlayStopLossPrice,
        label: `SL ${formatNumber(overlayStopLossPrice)}`,
        color: '#f87171',
        dashed: true
      });
    }
    if (overlayTakeProfitPrice != null) {
      next.push({
        id: 'take-profit',
        price: overlayTakeProfitPrice,
        label: `TP ${formatNumber(overlayTakeProfitPrice)}`,
        color: '#22c55e',
        dashed: true
      });
    }
    return next;
  }, [
    effectiveLastPrice,
    hasPosition,
    overlayStopLossPrice,
    overlayTakeProfitPrice,
    position,
    t
  ]);

  const distributionMarkers = useMemo<EnrichedDistributionMarker[]>(
    () => {
      const sorted = [...distribution.markers].sort((a, b) => {
        if (a.percent !== b.percent) {
          return a.percent - b.percent;
        }
        return DISTRIBUTION_SORT_WEIGHT[a.key] - DISTRIBUTION_SORT_WEIGHT[b.key];
      });
      const enriched = sorted.map<EnrichedDistributionMarker>((marker) => {
        let value: string;
        if (marker.key === 'low') {
          value = formattedLow;
        } else if (marker.key === 'high') {
          value = formattedHigh;
        } else if (marker.key === 'close') {
          value = formattedLastPrice;
        } else {
          value = formatPriceWithTick(marker.value, positionSymbol);
        }
        const markerLabel = DISTRIBUTION_LABEL_MAP[marker.key];
        const tooltipValue = isFiniteNumber(marker.value)
          ? formatPriceWithTick(marker.value, positionSymbol, { tickSize: priceTickSize })
          : value;
        return {
          ...marker,
          displayValue: value,
          accessibleLabel: `${markerLabel} ${tooltipValue}`,
          tooltip: `${markerLabel}: ${tooltipValue}`,
          alignment: 'center',
          displayPercent: marker.percent
        };
      });

      const percentGroups = new Map<string, number[]>();
      enriched.forEach((marker, index) => {
        const key = marker.percent.toFixed(4);
        const group = percentGroups.get(key);
        if (group) {
          group.push(index);
        } else {
          percentGroups.set(key, [index]);
        }
      });

      percentGroups.forEach((indexes) => {
        if (indexes.length <= 1) {
          return;
        }

        const alignments: MarkerAlignment[] = (() => {
          switch (indexes.length) {
            case 2:
              return ['left', 'right'];
            case 3:
              return ['farLeft', 'center', 'farRight'];
            case 4:
              return ['farLeft', 'left', 'right', 'farRight'];
            default:
              return new Array(indexes.length).fill('center');
          }
        })();

        indexes.forEach((markerIndex, orderIndex) => {
          enriched[markerIndex] = {
            ...enriched[markerIndex],
            alignment: alignments[orderIndex] ?? 'center'
          };
        });
      });

      const displayPercents = distributeMarkerPercents(enriched);
      return enriched.map((marker, index) => {
        return {
          ...marker,
          displayPercent: displayPercents[index] ?? marker.percent
        };
      });
    },
    [
      distribution.markers,
      formattedHigh,
      formattedLastPrice,
      formattedLow,
      positionSymbol,
      priceTickSize
    ]
  );

  const connectionVisualStatus =
    realtimeConnectionStatus === 'failed' || subscriptionStatus === 'failed'
      ? 'disconnected'
      : realtimeConnectionStatus === 'connected' && subscriptionStatus === 'ready'
        ? 'connected'
        : 'connecting';
  const connectionStatusLabel = connectionVisualStatus === 'connected'
    ? l('Realtime connected', '实时连接正常')
    : connectionVisualStatus === 'connecting'
      ? l('Realtime connecting', '实时连接中')
      : l(
          `Realtime disconnected${subscriptionError ? `: ${subscriptionError}` : ''}`,
          `实时连接已断开${subscriptionError ? `：${subscriptionError}` : ''}`
        );
  // 删除 DOM 与信号摘要逻辑

  return (
    <section className={styles.panel}>
      <div className={styles.body}>
        <div className={styles.marketWorkspace}>
        <div className={styles.chartStack}>
          <div className={styles.chartHeader}>
            <div className={styles.chartHeaderTop}>
              <div className={styles.marketSummary}>
                <div className={styles.symbolControl}>
                  <SymbolCombobox value={selectedSymbol} symbols={symbols} onChange={onSymbolChange} />
                </div>
                <div className={styles.toolbarChangeValues}>
                  <span className={`${styles.summaryValuePrimary} ${changeValueClass}`.trim()}>
                    {formatCurrency(changeValue)}
                  </span>
                  <span
                    className={`${styles.summaryValueSecondary} ${styles.summaryInlinePercent} ${changePercentClass}`.trim()}
                  >
                    {changePercentInline}
                  </span>
                </div>
                {distributionMarkers.length ? (
                  <div className={styles.toolbarDistribution}>
                    <div className={styles.rangeTrack}>
                      <div className={styles.rangeRail} />
                      {distributionMarkers.map((marker) => {
                        const variantKey = `rangeMarker${
                          marker.key.charAt(0).toUpperCase() + marker.key.slice(1)
                        }` as keyof typeof styles;
                        const variantClass = styles[variantKey] ?? '';
                        const alignmentKey = `rangeMarkerAlign${
                          marker.alignment.charAt(0).toUpperCase() + marker.alignment.slice(1)
                        }` as keyof typeof styles;
                        const alignmentClass = styles[alignmentKey] ?? '';
                        return (
                          <div
                            key={marker.key}
                            className={`${styles.rangeMarker} ${styles.toolbarRangeMarker} ${variantClass} ${alignmentClass}`.trim()}
                            aria-label={marker.accessibleLabel}
                            title={marker.tooltip}
                          >
                            <span className={`${styles.rangeMarkerDot} ${styles.toolbarRangeMarkerDot}`.trim()} aria-hidden="true" />
                            <span className={`${styles.rangeMarkerLabel} ${styles.toolbarRangeMarkerLabel}`.trim()} aria-hidden="true">
                              {marker.label}
                            </span>
                            <span className={`${styles.rangeMarkerValue} ${styles.toolbarRangeMarkerValue}`.trim()} aria-hidden="true">
                              {marker.displayValue}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
                {connectionVisualStatus === 'disconnected' ? (
                  <button
                    type="button"
                    className={`${styles.connectionStatusIcon} ${styles.connectionDisconnected}`.trim()}
                    data-connection-status={connectionVisualStatus}
                    aria-label={`${connectionStatusLabel}. ${l('Retry connection', '点击重试连接')}`}
                    title={`${connectionStatusLabel}. ${l('Click to retry', '点击重试')}`}
                    onClick={onRetryConnection}
                  />
                ) : (
                  <span
                    className={`${styles.connectionStatusIcon} ${
                      connectionVisualStatus === 'connected' ? styles.connectionConnected : styles.connectionConnecting
                    }`.trim()}
                    data-connection-status={connectionVisualStatus}
                    role="status"
                    aria-label={connectionStatusLabel}
                    title={connectionStatusLabel}
                  />
                )}
              </div>
              <div className={styles.chartControls}>
                <div className={styles.chartControlGroup}>
                  {timeframes.map((timeframe) => (
                    <button
                      key={timeframe.value}
                      type="button"
                      className={`${styles.compactButton} ${
                        timeframe.value === selectedTimeframe ? styles.compactButtonActive : ''
                      }`.trim()}
                      onClick={() => onTimeframeChange(timeframe.value)}
                    >
                      {timeframeLabelMap[timeframe.value] ?? timeframe.label}
                    </button>
                  ))}
                </div>
                <IndicatorControls
                  token={authToken}
                  bars={renderableBars}
                  symbol={selectedSymbol}
                  timeframe={selectedTimeframe}
                  onLayersChange={handleIndicatorLayersChange}
                />
                <AddToWatchlistButton symbol={selectedSymbol} className={styles.actionButton} iconOnly />
                <button
                  type="button"
                  className={styles.actionButton}
                  onClick={() => onToggleMonitor()}
                  aria-label={t('dashboard.kline.controls.hide_aria')}
                  title={t('dashboard.kline.controls.hide')}
                >
                  ×
                </button>
              </div>
            </div>
          </div>
          <PineEnabledMarketChart
            bars={renderableBars}
            height={620}
            overlays={overlays}
            tradeMarkers={orderTradeMarkers}
            intervalSeconds={intervalSeconds}
            loadingMore={loadingEarlier}
            initialLoading={initialHistoryLoading}
            onLoadEarlier={onLoadEarlier}
            onLoadLater={onLoadLater}
            onViewportWidthChange={onChartViewportWidthChange}
            indicatorLayers={indicatorLayers}
            builtinIndicators={builtinIndicators}
          />
          {historyEarlierStatus === 'failed' ? (
            <div className={styles.historyFeedback} role="status" aria-live="polite">
              <span>{t('dashboard.kline.chart.history_failed', 'Failed to load earlier bars')}</span>
              {historyError ? <span title={historyError}> · {historyError}</span> : null}
              <button type="button" onClick={onLoadEarlier}>{t('common.retry', 'Retry')}</button>
            </div>
          ) : historyEarlierStatus === 'exhausted' ? (
            <div className={styles.historyFeedback} role="status" aria-live="polite">
              {historyBoundaryReason === 'max_cached'
                ? t('dashboard.kline.chart.history_maximum', 'Maximum cached history reached')
                : t('dashboard.kline.chart.history_beginning', 'Beginning of available history')}
            </div>
          ) : null}
        </div>
        <MarketNewsPanel token={authToken} news={marketNews} />
        </div>
      </div>
    </section>
  );
}

export default MarketMonitorPanel;

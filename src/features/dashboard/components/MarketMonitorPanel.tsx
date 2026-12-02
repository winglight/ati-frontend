import { POSITION_PRICE_COLORS } from '@utils/positionPriceColors';
import { displayedPositionStop } from '@pages/dashboardExitTargets';
import { buildOrderTradeMarkers } from '@features/market/tradeMarkers';
export { buildOrderTradeMarkers } from '@features/market/tradeMarkers';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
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
  TimeframeOption
} from '../types';
import type { SaveRiskRuleArgs } from '@store/thunks/riskRules';
import type { PriceOverlay } from './CandlestickChart';
import PineEnabledMarketChart, {
  DEFAULT_BUILTIN_INDICATOR_VISIBILITY,
  type BuiltinIndicatorId,
  type BuiltinIndicatorSettings,
  type BuiltinIndicatorSettingsMap,
  type BuiltinIndicatorVisibility,
  type ResinIndicatorLayer
} from './PineEnabledMarketChart';
import IndicatorControls from '@features/indicators/components/IndicatorControls';
import MarketNewsPanel from './MarketNewsPanel';
import MarketAssetSummary from './MarketAssetSummary';
import PanelResizeHandle from '@features/workbench/PanelResizeHandle';

import { type BuiltInIndicatorSnapshot } from '@services/marketApi';
// 已移除 DOM 趋势图组件引用
import SymbolCombobox from './SymbolCombobox';
import { useTopModalDismiss } from '@utils/modalDismiss';
import { useLatestBarRecovery } from '@features/market/history/useLatestBarRecovery';
import type { PositionExitField, StrategyPositionExitSummary } from '@services/riskApi';
import { computeRiskTargets, priceFromDirectionalOffset } from '@utils/riskDefaults';
import styles from './MarketMonitorPanel.module.css';
import { extractRootSymbol, normalizePriceByTick } from '../utils/priceFormatting';

const l = (english: string, chinese: string) =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;


interface MarketMonitorPanelProps {
  workspaceControls?: import('react').ReactNode;
  viewportHeight?: number;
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
  authToken?: string | null;
  builtinIndicators?: BuiltInIndicatorSnapshot | null;


  builtinIndicatorsError?: string | null;
  position: PositionItem | null;
  riskRule: RiskRuleItem | null;
  showDisabledRiskReference?: boolean;
  riskRuleSaving: boolean;
  lastSavedRuleId?: string;
  onSymbolChange: (symbol: string) => void;
  onTimeframeChange: (timeframe: string) => void;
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
  exitTarget?: { sl: number | null; tp: number | null; strategyPositions?: StrategyPositionExitSummary[] } | null;
  onChangeExitLevel?: (row: StrategyPositionExitSummary, field: PositionExitField, price: number) => void;
}

const DEBUG_MARKET_MONITOR = import.meta.env?.VITE_DEBUG_MARKET_MONITOR === 'true';
const TIMESTAMP_TIMEZONE_SUFFIX = /(Z|z|[+-]\d{2}:?\d{2})$/;
const NEWS_WIDTH_KEY = 'ati.marketNews.width';
const MIN_NEWS_WIDTH = 280;
const MAX_NEWS_WIDTH = 600;

function savedNewsWidth() {
  try {
    const value = Number(window.localStorage.getItem(NEWS_WIDTH_KEY));
    if (Number.isFinite(value) && value >= MIN_NEWS_WIDTH && value <= MAX_NEWS_WIDTH) return value;
  } catch { /* Storage can be unavailable in private browsing. */ }
  return 360;
}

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

export const latestFilledOrderAfterBarRange = (
  orders: OrderItem[],
  bars: MarketBar[],
  selectedSymbol: string,
  intervalSeconds: number | null | undefined
): number | null => {
  if (!orders.length || !bars.length) return null;
  const latestBarMs = Math.max(
    ...bars
      .map((bar) => parseUtcStoredTimestampMs(bar.timestamp))
      .filter((value): value is number => value !== null)
  );
  if (!Number.isFinite(latestBarMs)) return null;
  const barEndMs = latestBarMs + Math.max(1, intervalSeconds ?? 1) * 1000;
  const targetSymbol = extractRootSymbol(selectedSymbol);
  let latestFill: number | null = null;
  for (const order of orders) {
    if (order.status !== 'filled') continue;
    const orderSymbol = extractRootSymbol(order.symbol);
    if (targetSymbol && orderSymbol && orderSymbol !== targetSymbol) continue;
    const timestampMs = parseUtcStoredTimestampMs(
      order.executedAt ?? order.updatedAt ?? order.createdAt ?? null
    );
    if (timestampMs !== null && timestampMs >= barEndMs) {
      latestFill = Math.max(latestFill ?? timestampMs, timestampMs);
    }
  }
  return latestFill;
};

export const hasFilledOrderAfterBarRange = (
  orders: OrderItem[], bars: MarketBar[], selectedSymbol: string,
  intervalSeconds: number | null | undefined
): boolean => latestFilledOrderAfterBarRange(orders, bars, selectedSymbol, intervalSeconds) !== null;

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

export function buildFixedRiskRuleOverlays(
  rule: RiskRuleItem | null,
  position: PositionItem | null,
  showDisabledReference = false
): PriceOverlay[] {
  if (rule?.type !== 'fixed' || (!rule.enabled && !showDisabledReference) || !position || !rule.symbol ||
      rule.symbol.trim().toUpperCase() !== position.symbol.trim().toUpperCase() ||
      !Number.isFinite(position.quantity) || position.quantity === 0) return [];

  const description = rule.enabled
    ? l('Risk reference', '风控参考')
    : l('Saved reference (risk disabled)', '已保存参考（风控停用）');
  const levels = [
    { id: 'sl', offset: rule.stopLossOffset, absolute: rule.stopLossPrice, color: POSITION_PRICE_COLORS.stopLoss },
    { id: 'tp', offset: rule.takeProfitOffset, absolute: rule.takeProfitPrice, color: POSITION_PRICE_COLORS.takeProfit },
  ];
  const overlays: PriceOverlay[] = [];
  for (const { id, offset, absolute, color } of levels) {
    const price = absolute ?? (offset == null || offset === 0 ? null
      : priceFromDirectionalOffset(position.avgPrice, offset, position.direction));
    if (price == null || !Number.isFinite(price) || price <= 0) continue;
    overlays.push({ id: `risk-rule:${id}`, price, label: `${id.toUpperCase()} · ${description}`, color, dashed: true });
  }
  return overlays;
}

function MarketMonitorPanel({
  viewportHeight,
  symbols,
  workspaceControls,
  selectedSymbol,
  timeframes,
  selectedTimeframe,
  bars,
  orders = [],
  intervalSeconds = null,
  ticker,
  subscription,
  connectionStatus: realtimeConnectionStatus,
  authToken = null,
  builtinIndicators = null,


  builtinIndicatorsError = null,
  position,
  riskRule,
  showDisabledRiskReference,
  onSymbolChange,
  onTimeframeChange,
    onLoadEarlier,
    onLoadLater,
    loadingEarlier = false,
    initialHistoryLoading = false,
    historyEarlierStatus = 'idle',
    historyBoundaryReason = null,
    historyError = null,
    onChartViewportWidthChange,
    onRetryConnection,
  exitTarget = null,
  onChangeExitLevel
}: MarketMonitorPanelProps) {
  const { t } = useTranslation();
  const [indicatorLayers, setIndicatorLayers] = useState<ResinIndicatorLayer[]>([]);
  const [builtinPreference, setBuiltinPreference] = useState<{ visibility: BuiltinIndicatorVisibility; settings: BuiltinIndicatorSettingsMap }>(() => {
    const defaults = { visibility: DEFAULT_BUILTIN_INDICATOR_VISIBILITY, settings: {} };
    try {
      if (typeof window === 'undefined') return defaults;
      const raw = window.localStorage.getItem('ati.builtinIndicators.v1');
      if (!raw) return defaults;
      const parsed = JSON.parse(raw) as { visibility?: Partial<BuiltinIndicatorVisibility>; settings?: BuiltinIndicatorSettingsMap };
      const persistedVisibility = { ...defaults.visibility, ...(parsed.visibility ?? {}) };
      for (const [id, settings] of Object.entries(parsed.settings ?? {})) {
        if (typeof settings?.visible === 'boolean' && id in persistedVisibility) {
          persistedVisibility[id as BuiltinIndicatorId] = settings.visible;
        }
      }
      return {
        visibility: persistedVisibility,
        settings: parsed.settings ?? {}
      };
    } catch { return defaults; }
  });
  const builtinIndicatorVisibility = builtinPreference.visibility;
  const builtinIndicatorSettings = builtinPreference.settings;

  const [newsVisible, setNewsVisible] = useState(true);
  const selectedInstrument = symbols.find(item => item.symbol === selectedSymbol);
  const newsSymbol = selectedInstrument?.secType === 'FUT'
    ? extractRootSymbol(selectedSymbol)
    : selectedSymbol.trim().toUpperCase();
  const newsOpen = Boolean(newsVisible && authToken && newsSymbol);
  const newsLabel = t(newsOpen ? 'dashboard.news.hide' : 'dashboard.news.show');
  const [preferredNewsWidth, setPreferredNewsWidth] = useState(savedNewsWidth);
  const [workspaceWidth, setWorkspaceWidth] = useState(0);
  const marketWorkspaceRef = useRef<HTMLDivElement>(null);
  const newsWidthLimit = workspaceWidth
    ? Math.min(MAX_NEWS_WIDTH, Math.max(MIN_NEWS_WIDTH, Math.floor(workspaceWidth * 0.48)))
    : MAX_NEWS_WIDTH;
  const newsWidth = Math.min(preferredNewsWidth, newsWidthLimit);
  useEffect(() => {
    const workspace = marketWorkspaceRef.current;
    if (!newsOpen || !workspace) return;
    const measure = () => setWorkspaceWidth(workspace.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(workspace);
    measure();
    return () => observer.disconnect();
  }, [newsOpen]);
  const resizeNews = (width: number) => {
    setPreferredNewsWidth(width);
    try { window.localStorage.setItem(NEWS_WIDTH_KEY, String(width)); } catch { /* Resizing still works. */ }
  };
  const [fullscreen, setFullscreen] = useState(false);
  const fullscreenPanelRef = useRef<HTMLElement>(null);
  useTopModalDismiss(fullscreen, () => setFullscreen(false), { outsideRefs: [fullscreenPanelRef], autoFocus: false, trapFocus: false });
  const [chartHeight, setChartHeight] = useState(viewportHeight ?? 620);
  const chartFrameRef = useRef<HTMLDivElement>(null);
  const handleIndicatorLayersChange = useCallback((layers: ResinIndicatorLayer[]) => {
    setIndicatorLayers(layers);
  }, []);
  const handleToggleBuiltin = useCallback((id: BuiltinIndicatorId) => {
    setBuiltinPreference((current) => {
      const visible = !current.visibility[id];
      return { visibility: { ...current.visibility, [id]: visible }, settings: { ...current.settings, [id]: { ...current.settings[id], visible } } };
    });
  }, []);
  const handleSaveBuiltinSettings = useCallback((id: BuiltinIndicatorId, settings: BuiltinIndicatorSettings) => {
    setBuiltinPreference((current) => ({
      visibility: current.visibility,
      settings: { ...current.settings, [id]: { ...current.settings[id], ...settings } }
    }));
  }, []);
  useEffect(() => {
    try { window.localStorage.setItem('ati.builtinIndicators.v1', JSON.stringify(builtinPreference)); } catch { /* storage is optional */ }
  }, [builtinPreference]);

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
    () => buildOrderTradeMarkers(orders, renderableBars, selectedSymbol, intervalSeconds, selectedTimeframe),
    [intervalSeconds, orders, renderableBars, selectedSymbol, selectedTimeframe]
  );
  const latestUncoveredFill = useMemo(
    () => latestFilledOrderAfterBarRange(orders, renderableBars, selectedSymbol, intervalSeconds),
    [intervalSeconds, orders, renderableBars, selectedSymbol]
  );
  useLatestBarRecovery(
    latestUncoveredFill === null ? null : `${selectedSymbol}|${intervalSeconds}|${latestUncoveredFill}`,
    onLoadLater
  );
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

  const hasPosition = Boolean(position && Number.isFinite(position.quantity) && position.quantity !== 0);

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
        color: POSITION_PRICE_COLORS.latest
      });
    }
    if (hasPosition && position?.avgPrice != null && Number.isFinite(position.avgPrice)) {
      next.push({
        id: 'avg-price',
        price: position.avgPrice,
        label: `${t('dashboard.kline.overlay.cost')} ${formatNumber(position.avgPrice)}`,
        color: POSITION_PRICE_COLORS.cost
      });
    }
    const scoped = hasPosition
      ? (exitTarget?.strategyPositions ?? []).filter(row =>
          row.contract_id === position?.contractId && row.position_qty !== 0)
      : [];
    for (const row of scoped) {
      const editable = row.price_editable && Boolean(onChangeExitLevel);
      const suggested = editable && effectiveLastPrice != null ? computeRiskTargets({
        symbol: selectedSymbol, avgPrice: effectiveLastPrice,
        direction: row.position_qty > 0 ? 'long' : 'short'
      }) : null;
      const owner = scoped.length > 1 ? ` · ${row.strategy_name}` : '';
      const proof = row.confirmed_protection;
      const stop = displayedPositionStop(row.stop_loss_price,row);
      const savedUnconfirmed = stop.pending;
      const confirmed = row.confirmed_stop_price;
      const pending = savedUnconfirmed != null || (row.stop_loss_execution === 'broker_stp' && row.stop_loss_price != null
        && (confirmed == null || Math.abs(confirmed - row.stop_loss_price) > 1e-8));
      if (pending && stop.price!=null && (confirmed!=null||stop.source==='recorded')) next.push({
        id: `${row.position_id}:broker-stop`, price: stop.source==='recorded'?stop.price:confirmed!,
        label: `SL ${stop.source==='recorded'?t('dashboard.positions.sl_last_recorded_short'):l('confirmed', '已确认')}${owner}`,
        dashed:stop.source==='recorded',
        color: POSITION_PRICE_COLORS.stopLoss
      });
      for (const field of ['sl', 'tp'] as const) {
        const saved = field === 'sl' ? savedUnconfirmed ?? stop.price : row.take_profit_price;
        const price = saved ?? (field === 'sl' ? suggested?.stopLossPrice : suggested?.takeProfitPrice);
        if (price == null || !Number.isFinite(price)) continue;
        const label = field.toUpperCase();
        const source = saved == null ? '' : field === 'sl' && stop.source==='recorded'
          ? ' ' + t('dashboard.positions.sl_last_recorded_short')
          : field === 'sl' && proof?.stop_loss_source === 'broker_stp'
          ? ' ' + l('confirmed', '已确认')
          : (field === 'sl' && proof?.stop_loss_source === 'risk_market') ||
            (field === 'tp' && proof?.take_profit_source === 'risk_trigger') ? ' ' + l('Risk trigger', 'Risk 触发价') : '';
        next.push({ id: `${row.position_id}:${field}`, price, dashed: true, draggable: editable,
          label: `${saved == null ? l('Set', '设置') + ' ' : ''}${label}${field === 'sl' && pending ? ' ' + l(savedUnconfirmed!=null?'saved, broker unverified':'pending', savedUnconfirmed!=null?'已保存，券商状态未核实':'待确认') : source}${owner}`,
          color: field === 'sl' ? POSITION_PRICE_COLORS.stopLoss : POSITION_PRICE_COLORS.takeProfit,
          onDrag: value => {
            const rounded = normalizePriceByTick(value, selectedSymbol, {
              tickSize: selectedInstrument?.tickSize ?? (selectedInstrument?.secType === 'STK' ? .01 : null)
            });
            if (rounded != null) onChangeExitLevel?.(row, field, rounded);
          }
        });
      }
    }
    if (overlayStopLossPrice != null && !scoped.length) {
      next.push({
        id: 'stop-loss',
        price: overlayStopLossPrice,
        label: `SL ${formatNumber(overlayStopLossPrice)}`,
        color: POSITION_PRICE_COLORS.stopLoss,
        dashed: true
      });
    }
    if (overlayTakeProfitPrice != null && !scoped.length) {
      next.push({
        id: 'take-profit',
        price: overlayTakeProfitPrice,
        label: `TP ${formatNumber(overlayTakeProfitPrice)}`,
        color: POSITION_PRICE_COLORS.takeProfit,
        dashed: true
      });
    }
    for (const reference of buildFixedRiskRuleOverlays(riskRule, position, showDisabledRiskReference)) {
      if (!next.some(overlay => overlay.color === reference.color && overlay.price === reference.price)) {
        next.push(reference);
      }
    }
    return next;
  }, [
    effectiveLastPrice,
    hasPosition,
    exitTarget,
    onChangeExitLevel,
    overlayStopLossPrice,
    overlayTakeProfitPrice,
    position,
    riskRule,
    showDisabledRiskReference,
    selectedInstrument?.tickSize,
    selectedInstrument?.secType,
    selectedSymbol,
    t
  ]);

  useEffect(() => {
    if ((viewportHeight != null || fullscreen) && chartFrameRef.current) {
      const frame = chartFrameRef.current;
      const resize = () => setChartHeight(Math.max(1, Math.floor(frame.getBoundingClientRect().height)));
      const observer = new ResizeObserver(resize);
      observer.observe(frame); resize();
      return () => observer.disconnect();
    }
    setChartHeight(620);
  }, [fullscreen, viewportHeight]);

  useEffect(() => {
    if (!fullscreen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [fullscreen]);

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
    <section ref={fullscreenPanelRef} className={`${styles.panel} ${fullscreen ? styles.panelFullscreen : ''} ${viewportHeight != null || fullscreen ? styles.panelFitted : ''}`.trim()}>
      <div className={styles.body}>
        <div ref={marketWorkspaceRef}
          className={`${styles.marketWorkspace} ${newsOpen ? '' : styles.marketWorkspaceChartOnly}`.trim()}
          style={newsOpen ? { '--news-width': `${newsWidth}px` } as CSSProperties : undefined}>
        <div className={styles.chartStack}>
          <div className={styles.chartHeader}>
            <div className={styles.chartHeaderTop}>
              {viewportHeight == null ? <div className={styles.marketSummary}>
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
              </div> : null}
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
                {workspaceControls}
                <IndicatorControls
                  triggerClassName={styles.actionButton}
                  token={authToken}
                  bars={renderableBars}
                  symbol={selectedSymbol}
                  timeframe={selectedTimeframe}
                  onLayersChange={handleIndicatorLayersChange}
                  builtinIndicators={builtinIndicators}
                  builtinVisibility={builtinIndicatorVisibility}
                  onToggleBuiltin={handleToggleBuiltin}
                  builtinSettings={builtinIndicatorSettings}
                  onSaveBuiltinSettings={handleSaveBuiltinSettings}
                  builtinIndicatorsError={builtinIndicatorsError}
                />
                <button
                  type="button"
                  className={`${styles.actionButton} ${newsOpen ? styles.compactButtonActive : ''}`.trim()}
                  onClick={() => setNewsVisible(visible => !visible)}
                  disabled={!authToken || !newsSymbol}
                  aria-pressed={newsOpen}
                  aria-label={newsLabel}
                  title={newsLabel}
                >
                  N
                </button>

                <button
                  type="button"
                  className={styles.actionButton}
                  onClick={() => setFullscreen((active) => !active)}
                  aria-pressed={fullscreen}
                  aria-label={fullscreen ? l('Exit full screen', '退出全屏') : l('Full screen', '全屏')}
                  title={fullscreen ? l('Exit full screen', '退出全屏') : l('Full screen', '全屏')}
                >
                  {fullscreen ? '↙' : '□'}
                </button>
              </div>
            </div>
          </div>
          <div data-chart-frame ref={chartFrameRef} className={styles.chartFrame}>
          <PineEnabledMarketChart
            dataKey={selectedSymbol + ":" + selectedTimeframe}
            bars={renderableBars}
            height={chartHeight}
            overlays={overlays}
            tradeMarkers={orderTradeMarkers}
            intervalSeconds={intervalSeconds}
            loadingMore={loadingEarlier}
            initialLoading={initialHistoryLoading}
            onLoadEarlier={onLoadEarlier}
            onViewportWidthChange={onChartViewportWidthChange}
            indicatorLayers={indicatorLayers}
            builtinIndicators={builtinIndicators}
            builtinIndicatorVisibility={builtinIndicatorVisibility}
            builtinIndicatorSettings={builtinIndicatorSettings}
          />
          </div>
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
        {newsOpen && authToken && <>
          <div className={styles.newsDivider}>
            <PanelResizeHandle axis="x" reverse label={t('dashboard.news.resize')}
              value={newsWidth} min={MIN_NEWS_WIDTH} max={newsWidthLimit} onChange={resizeNews} />
          </div>
          <MarketNewsPanel
            key={`${authToken}:${selectedSymbol}`}
            token={authToken}
            symbol={newsSymbol}
            fitted={viewportHeight != null || fullscreen}
            summary={<MarketAssetSummary token={authToken} symbol={selectedSymbol}
              instrument={selectedInstrument} ticker={ticker} subscription={subscription.metadata} />}
          />
        </>}
        </div>
      </div>
    </section>
  );
}

export default MarketMonitorPanel;


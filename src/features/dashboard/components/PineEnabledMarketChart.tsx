import { chartVolume, volumePoints } from './chartVolume';
import { bindHistoryLoadGestures } from '../../market/history/historyLoadGestures';
import { syncSeriesData } from '../../indicators/renderers/lightweight/updateSeriesData';
import type { IndicatorRenderHandle } from '../../indicators/renderers/lightweight/LightweightChartsIndicatorRenderer';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { captureIndicatorPaneLayout, restoreIndicatorPaneLayout } from './indicatorPaneLayout';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  HistogramSeries,
  LineStyle,
  TickMarkType,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LogicalRange,
  type MouseEventParams,
  type SeriesMarker,
  type SeriesType,
  type Time,
  type UTCTimestamp
} from 'lightweight-charts';
import { useTranslation } from '@i18n';
import type { MarketBar, TradeMarker } from '../types';
import type { PriceOverlay } from './CandlestickChart';
import { formatWithTimezone } from '../../../utils/timezone.js';
import styles from './PineEnabledMarketChart.module.css';
import { type ResinBars, type ResinViz } from '@nullarch/resin-lightweight-charts';
import { resinToIndicatorRenderSpec } from '@features/indicators/adapters/resin/resinToIndicatorRenderSpec';
import { LightweightChartsIndicatorRenderer } from '@features/indicators/renderers/lightweight/LightweightChartsIndicatorRenderer';
import type { IndicatorRenderSpec } from '@features/indicators/render-spec/types';
import type { BuiltInIndicatorSnapshot } from '@services/marketApi';

export interface ResinIndicatorLayer {
  id: string;
  visible: boolean;
  viz?: ResinViz;
  data?: ResinBars;
  renderSpec?: IndicatorRenderSpec;
  title?: string;
  runtimeVersion?: string;
  dataRevision?: string;
}

interface PineEnabledMarketChartProps {
  bars: MarketBar[];
  dataKey?: string;
  height?: number;
  overlays?: PriceOverlay[];
  tradeMarkers?: TradeMarker[];
  intervalSeconds?: number | null;
  loadingMore?: boolean;
  initialLoading?: boolean;
  onLoadEarlier?: () => void;
  onViewportWidthChange?: (width: number) => void;
  indicatorLayers?: ResinIndicatorLayer[];
  builtinIndicators?: BuiltInIndicatorSnapshot | null;
  builtinIndicatorVisibility?: BuiltinIndicatorVisibility;
  builtinIndicatorSettings?: BuiltinIndicatorSettingsMap;
}

const PRICE_LABEL_SPACING = 20;

function placeProtectionLabels(labels: { id: string; y: number; text: string }[], paneHeight: number) {
  const margin = PRICE_LABEL_SPACING / 2;
  let previous = -margin;
  const ordered = labels.sort((a, b) => a.y - b.y);
  for (const label of ordered) {
    label.y = Math.max(label.y, previous + PRICE_LABEL_SPACING);
    previous = label.y;
  }
  let next = paneHeight + margin;
  for (const label of [...ordered].reverse()) {
    label.y = Math.min(label.y, next - PRICE_LABEL_SPACING);
    next = label.y;
  }
  return ordered;
}

export type BuiltinIndicatorId = 'ema3' | 'rsi14' | 'cvd' | 'atr14';
export type BuiltinIndicatorVisibility = Record<BuiltinIndicatorId, boolean>;
export interface BuiltinIndicatorSettings {
  visible?: boolean;
  title?: string;
  color?: string;
  lineWidth?: number;
}
export type BuiltinIndicatorSettingsMap = Partial<Record<BuiltinIndicatorId, BuiltinIndicatorSettings>>;

export const DEFAULT_BUILTIN_INDICATOR_VISIBILITY: BuiltinIndicatorVisibility = {
  ema3: true,
  rsi14: true,
  cvd: true,
  atr14: true
};

export const VOLUME_PANE_INDEX = 0;
export const VOLUME_SCALE_MARGINS = { top: 0.8, bottom: 0 } as const;

export const builtinRenderSpec = (
  snapshot: BuiltInIndicatorSnapshot,
  visibility: BuiltinIndicatorVisibility,
  settings: BuiltinIndicatorSettingsMap = {}
): IndicatorRenderSpec => {
  const visibleSeries = snapshot.series.filter((series) =>
    visibility[series.id as BuiltinIndicatorId] ?? true
  );
  const paneIndex = new Map<string, number>([['main', 0]]);
  let nextPane = 1;
  for (const paneKey of ['rsi', 'cvd', 'atr']) {
    if (visibleSeries.some((series) => series.paneKey === paneKey)) {
      paneIndex.set(paneKey, nextPane);
      nextPane += 1;
    }
  }
  return {
    schemaVersion: 1,
    indicatorId: 'builtin-market-indicators',
    runtime: { id: 'market-service', version: '1' },
    title: 'Built-in indicators',
    overlay: false,
    dataRevision: String(snapshot.revision),
    panes: [
      { id: 'main', index: 0, title: 'Price' },
      ...[...paneIndex.entries()]
        .filter(([paneKey]) => paneKey !== 'main')
        .map(([paneKey, index]) => ({
          id: paneKey,
          index,
          title: visibleSeries.find((series) => series.paneKey === paneKey)?.title ?? paneKey
        }))
    ],
    plots: visibleSeries.map((series) => ({
      id: series.id,
      title: settings[series.id as BuiltinIndicatorId]?.title?.trim() || series.title,
      pane: paneIndex.get(series.paneKey) ?? (series.placement === 'overlay' ? 0 : 1),
      style: series.style,
      color: settings[series.id as BuiltinIndicatorId]?.color || series.color,
      lineWidth: Math.min(4, Math.max(1, Math.round(settings[series.id as BuiltinIndicatorId]?.lineWidth ?? 2))) as 1 | 2 | 3 | 4,
      points: series.points
    })),
    candles: [],
    horizontalLines: visibleSeries.flatMap((series) =>
      (series.horizontalLines ?? []).map((line, index) => ({
        id: `${series.id}:line:${index}`,
        pane: paneIndex.get(series.paneKey) ?? 1,
        price: line.price,
        color: line.color,
        title: line.title,
        lineWidth: 1
      }))
    ),
    markers: [],
    drawingLines: [],
    drawingBoxes: [],
    drawingLabels: [],
    tables: [],
    barColors: [],
    diagnostics: { warnings: [], unsupported: [] }
  };
};

interface NormalizedBar {
  source: MarketBar;
  time: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

const normalizeBars = (bars: MarketBar[]): NormalizedBar[] => {
  const byTimestamp = new Map<number, NormalizedBar>();
  for (const bar of bars) {
    const timestampMs = Date.parse(bar.timestamp);
    const open = bar.open ?? bar.close;
    const close = bar.close ?? bar.open;
    const high = bar.high ?? (open != null && close != null ? Math.max(open, close) : null);
    const low = bar.low ?? (open != null && close != null ? Math.min(open, close) : null);
    if (
      !Number.isFinite(timestampMs) ||
      open == null || close == null || high == null || low == null ||
      ![open, close, high, low].every(Number.isFinite) ||
      high < Math.max(open, close) ||
      low > Math.min(open, close)
    ) continue;
    byTimestamp.set(timestampMs, {
      source: bar,
      time: Math.floor(timestampMs / 1000) as UTCTimestamp,
      open,
      high,
      low,
      close,
      volume: chartVolume(bar.volume)
    });
  }
  return [...byTimestamp.values()].sort((left, right) => left.time - right.time);
};

const toLocale = (language: string): string =>
  language.toLowerCase().startsWith('zh') ? 'zh-CN' : language.toLowerCase().startsWith('en') ? 'en-US' : language;

export const formatChartTickMark = (
  time: Time,
  tickMarkType: TickMarkType,
  locale: string
): string | null => {
  if (typeof time !== 'number') return null;
  const value = new Date(time * 1000);
  switch (tickMarkType) {
    case TickMarkType.Year:
      return formatWithTimezone(value, { year: 'numeric' }, locale, null);
    case TickMarkType.Month:
      return formatWithTimezone(value, { month: 'short' }, locale, null);
    case TickMarkType.DayOfMonth:
      return formatWithTimezone(value, { month: '2-digit', day: '2-digit' }, locale, null);
    case TickMarkType.TimeWithSeconds:
      return formatWithTimezone(value, {
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
      }, locale, null);
    case TickMarkType.Time:
    default:
      return formatWithTimezone(value, {
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      }, locale, null);
  }
};

const markerLabel = (marker: TradeMarker): string => {
  if (marker.warning === 'execution_outside_bar_range') return '?';
  if (marker.label) return marker.label;
  return marker.positionEffect === 'open' ? 'O' : marker.positionEffect === 'close' ? 'C' : '?';
};

const findMarkerTime = (
  marker: TradeMarker,
  bars: NormalizedBar[],
  intervalSeconds: number | null | undefined
): UTCTimestamp | null => {
  const markerMs = typeof marker.timestamp === 'number'
    ? marker.timestamp
    : Date.parse(marker.timestamp);
  if (!Number.isFinite(markerMs)) return null;
  const markerSeconds = markerMs / 1000;
  for (let index = bars.length - 1; index >= 0; index -= 1) {
    const current = bars[index]!;
    const next = bars[index + 1];
    const end = next?.time ?? current.time + Math.max(1, intervalSeconds ?? 1);
    if (markerSeconds >= current.time && markerSeconds < end) return current.time;
  }
  return null;
};

export default function PineEnabledMarketChart({
  bars,
  dataKey,
  height = 400,
  overlays = [],
  tradeMarkers = [],
  intervalSeconds = null,
  loadingMore = false,
  initialLoading = false,
  onLoadEarlier,
  onViewportWidthChange,
  indicatorLayers = [],
  builtinIndicators = null,
  builtinIndicatorVisibility = DEFAULT_BUILTIN_INDICATOR_VISIBILITY,
  builtinIndicatorSettings = {}
}: PineEnabledMarketChartProps) {
  const { t, i18n } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const markerPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLinesRef = useRef(new Map<string, IPriceLine>());
  const overlaysRef = useRef(overlays);
  overlaysRef.current = overlays;
  const dragRef = useRef<{ overlay: PriceOverlay; pointerId: number; startY: number; price: number } | null>(null);
  const indicatorHandlesRef = useRef(new Map<string, { offset: number; handle: IndicatorRenderHandle }>());
  const indicatorPaneLayoutRef = useRef(new Map<string, number>());
  const indicatorPaneKeysRef = useRef<string[]>(['main']);
  const callbacksRef = useRef({ onLoadEarlier, loadingMore, initialLoading, onViewportWidthChange, height });
  const dataIdentityRef = useRef<{ first: number | null; last: number | null; length: number } | null>(null);
  const candleDataRef = useRef<CandlestickData[] | null>(null);
  const volumeDataRef = useRef<HistogramData[] | null>(null);
  const datasetKeyRef = useRef(dataKey);
  const overlaySignatureRef = useRef('');
  const latestRangeRef = useRef<LogicalRange | null>(null);
  const [hoveredTime, setHoveredTime] = useState<number | null>(null);
  const [protectionLabels, setProtectionLabels] = useState<{ id: string; y: number; text: string }[]>([]);
  const hasProtectionLabels = overlays.some(overlay => overlay.tooltip);
  const locale = toLocale(i18n.language || 'en-US');
  const initialChartOptions = useRef({height, locale});
  const normalizedBars = useMemo(() => normalizeBars(bars), [bars]);
  const normalizedBarsByTime = useMemo(
    () => new Map(normalizedBars.map((bar) => [bar.time, bar])),
    [normalizedBars]
  );
  const displayedBar = useMemo(() => {
    if (hoveredTime !== null) {
      const hovered = normalizedBarsByTime.get(hoveredTime as UTCTimestamp);
      if (hovered) return hovered;
    }
    return normalizedBars[normalizedBars.length - 1] ?? null;
  }, [hoveredTime, normalizedBars, normalizedBarsByTime]);
  const numberFormatter = useMemo(() => new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6
  }), [locale]);
  const volumeFormatter = useMemo(() => new Intl.NumberFormat(locale, {
    maximumFractionDigits: 2
  }), [locale]);
  const percentFormatter = useMemo(() => new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }), [locale]);
  const displayedChange = displayedBar ? displayedBar.close - displayedBar.open : null;
  const displayedChangePercent = displayedBar && displayedBar.open !== 0
    ? ((displayedBar.close - displayedBar.open) / displayedBar.open) * 100
    : null;
  const formatSigned = (value: number): string => `${value > 0 ? '+' : ''}${numberFormatter.format(value)}`;
  const indicatorBarColors = useMemo(() => {
    const colors = new Map<number, string>();
    for (const layer of indicatorLayers) {
      if (!layer.visible) continue;
      if (layer.renderSpec) {
        const times = layer.data?.time
          ? Array.from(layer.data.time, (time) => Math.floor(Number(time) / 1000))
          : layer.renderSpec.plots[0]?.points.map((point) => point.time) ??
            layer.renderSpec.candles[0]?.points.map((point) => point.time) ?? [];
        layer.renderSpec.barColors.forEach((color, index) => {
          const time = times[index];
          if (color && time !== undefined) colors.set(time, color);
        });
      } else if (layer.viz && layer.data?.time) {
        for (const entry of layer.viz.barcolors) {
          for (let sourceIndex = 0; sourceIndex < layer.data.close.length; sourceIndex += 1) {
            const targetIndex = sourceIndex + entry.offset;
            const timeMs = Number(layer.data.time[targetIndex]);
            const color = entry.colors?.[sourceIndex] ?? entry.color;
            if (color && Number.isFinite(timeMs)) colors.set(Math.floor(timeMs / 1000), color);
          }
        }
      }
    }
    return colors;
  }, [indicatorLayers]);
  const indicatorTables = useMemo(() => indicatorLayers.flatMap((layer) =>
    layer.visible ? (layer.renderSpec?.tables ?? []) : []
  ), [indicatorLayers]);

  callbacksRef.current = { onLoadEarlier, loadingMore, initialLoading, onViewportWidthChange, height };

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const {height, locale} = initialChartOptions.current;
    const indicatorHandles = indicatorHandlesRef.current;

    const chart = createChart(container, {
      width: Math.max(1, container.clientWidth),
      height,
      layout: {
        background: { type: ColorType.Solid, color: '#ffffff' },
        textColor: '#475569',
        panes: { separatorColor: '#e2e8f0', separatorHoverColor: '#94a3b8', enableResize: true },
        attributionLogo: true
      },
      grid: {
        vertLines: { color: 'rgba(148, 163, 184, 0.10)' },
        horzLines: { color: 'rgba(148, 163, 184, 0.14)' }
      },
      crosshair: { vertLine: { labelBackgroundColor: '#334155' }, horzLine: { labelBackgroundColor: '#334155' } },
      localization: {
        locale,
        timeFormatter: (time: Time) => {
          if (typeof time !== 'number') return String(time);
          return formatWithTimezone(new Date(time * 1000), {
            month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
          }, locale, null) ?? '';
        }
      },
      timeScale: {
        rightOffset: 8,
        barSpacing: 8,
        minBarSpacing: 2,
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: formatChartTickMark
      }
    });
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#23856e', downColor: '#c65b66', borderUpColor: '#23856e', borderDownColor: '#c65b66',
      wickUpColor: '#23856e', wickDownColor: '#c65b66'
    });
    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: ''
    }, VOLUME_PANE_INDEX);
    volumeSeries.priceScale().applyOptions({ scaleMargins: VOLUME_SCALE_MARGINS });
    const markerPlugin = createSeriesMarkers(candleSeries, []);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    markerPluginRef.current = markerPlugin;

    const handleRangeChange = (range: LogicalRange | null) => {
      latestRangeRef.current = range;
    };
    const unbindHistoryGestures = bindHistoryLoadGestures(container, () => {
      const { loadingMore, initialLoading, onLoadEarlier } = callbacksRef.current;
      if (loadingMore || initialLoading || !onLoadEarlier) return false;
      const range = latestRangeRef.current;
      const info = range ? candleSeries.barsInLogicalRange(range) : null;
      if (!info || info.barsBefore >= 30) return false;
      onLoadEarlier();
      return true;
    });
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleRangeChange);
    const handleCrosshairMove = (param: MouseEventParams<Time>) => {
      setHoveredTime(typeof param.time === 'number' ? param.time : null);
    };
    chart.subscribeCrosshairMove(handleCrosshairMove);

    const resize = () => {
      const width = Math.max(1, Math.round(container.getBoundingClientRect().width || container.clientWidth));
      chart.applyOptions({ width, height: callbacksRef.current.height });
      callbacksRef.current.onViewportWidthChange?.(width);
    };
    resize();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
    observer?.observe(container);
    window.addEventListener('resize', resize);

    return () => {
      unbindHistoryGestures();
      window.removeEventListener('resize', resize);
      observer?.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRangeChange);
      chart.unsubscribeCrosshairMove(handleCrosshairMove);
      markerPlugin.detach();
      indicatorPaneLayoutRef.current = captureIndicatorPaneLayout(chart.panes(), indicatorPaneKeysRef.current, indicatorPaneLayoutRef.current);
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      markerPluginRef.current = null;
      priceLinesRef.current.clear();
      overlaySignatureRef.current = '';
      indicatorHandles.clear();
      dataIdentityRef.current = null;
      candleDataRef.current = null;
      volumeDataRef.current = null;
    };
  }, []);

  // Layout and formatter changes update the existing canvas, not its identity.
  useEffect(() => {
    chartRef.current?.applyOptions({ height, localization: {
      locale,
      timeFormatter: (time: Time) => typeof time !== 'number' ? String(time) :
        formatWithTimezone(new Date(time * 1000), {
          month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
        }, locale, null) ?? ''
    } });
  }, [height, locale]);

  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chart || !candleSeries || !volumeSeries) return;
    if (datasetKeyRef.current !== dataKey) {
      datasetKeyRef.current = dataKey;
      dataIdentityRef.current = null;
      candleDataRef.current = null;
      volumeDataRef.current = null;
      setHoveredTime(null);
    }
    if (!normalizedBars.length) {
      candleDataRef.current = syncSeriesData<CandlestickData>(candleSeries, [], candleDataRef.current);
      volumeDataRef.current = syncSeriesData<HistogramData>(volumeSeries, [], volumeDataRef.current);
      dataIdentityRef.current = null;
      return;
    }
    const previous = dataIdentityRef.current;
    const visibleRange = chart.timeScale().getVisibleLogicalRange();
    const first = normalizedBars[0]!.time;
    const last = normalizedBars[normalizedBars.length - 1]!.time;
    const addedBefore = previous ? normalizedBars.findIndex(bar => bar.time === previous.first) : 0;
    const removedBefore = previous ? (candleDataRef.current?.findIndex(bar => bar.time === first) ?? -1) : 0;
    const logicalShift = addedBefore > 0 ? addedBefore : removedBefore > 0 ? -removedBefore : 0;
    const replacedDataset = Boolean(previous && addedBefore < 0 && removedBefore < 0);

    candleDataRef.current = syncSeriesData<CandlestickData>(candleSeries, normalizedBars.map(({ time, open, high, low, close }) => {
      const color = indicatorBarColors.get(time);
      return {
        time, open, high, low, close,
        ...(color ? { color, wickColor: color, borderColor: color } : {})
      } satisfies CandlestickData;
    }), candleDataRef.current);
    volumeDataRef.current = syncSeriesData<HistogramData>(volumeSeries, volumePoints(normalizedBars), volumeDataRef.current);

    if (!previous || replacedDataset) chart.timeScale().scrollToRealTime();
    else if (logicalShift !== 0 && visibleRange) {
      chart.timeScale().setVisibleLogicalRange({ from: visibleRange.from + logicalShift, to: visibleRange.to + logicalShift });
    } else if (latestRangeRef.current && previous.last !== last && latestRangeRef.current.to >= previous.length - 3) {
      chart.timeScale().scrollToRealTime();
    }
    dataIdentityRef.current = { first, last, length: normalizedBars.length };
  }, [indicatorBarColors, normalizedBars, dataKey]);

  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;
    const signature = JSON.stringify(overlays);
    if (overlaySignatureRef.current === signature) return;
    overlaySignatureRef.current = signature;
    for (const line of priceLinesRef.current.values()) series.removePriceLine(line);
    const drag = dragRef.current;
    priceLinesRef.current = new Map(overlays.filter((overlay) => Number.isFinite(overlay.price)).map((overlay) => [
      overlay.id, series.createPriceLine({
        price: drag && drag.overlay.id === overlay.id ? drag.price : overlay.price,
        color: overlay.color,
        lineWidth: 1,
        lineStyle: overlay.dashed ? LineStyle.Dashed : LineStyle.Solid,
        axisLabelVisible: !overlay.tooltip,
        title: overlay.tooltip ? '' : overlay.label
      })
    ]));
  }, [overlays]);

  useEffect(() => {
    const series = candleSeriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart || !hasProtectionLabels) {
      setProtectionLabels(current => current.length ? [] : current);
      return;
    }
    let frame = 0;
    let signature: string | undefined;
    const updateAllViews = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const height = chart.panes()[0]?.getHeight() ?? 0;
        const labels = overlaysRef.current.flatMap(overlay => {
          if (!overlay.tooltip) return [];
          const drag = dragRef.current?.overlay.id === overlay.id ? dragRef.current : null;
          const y = series.priceToCoordinate(drag?.price ?? overlay.price);
          return y != null && y >= 0 && y <= height ? [{
            id: overlay.id, y: Math.round(y),
            text: drag ? series.priceFormatter().format(drag.price) : overlay.label,
          }] : [];
        });
        const placed = placeProtectionLabels(labels, height);
        const key = JSON.stringify(placed);
        if (signature !== key) {
          signature = key;
          setProtectionLabels(placed);
        }
      });
    };
    const primitive = { updateAllViews };
    series.attachPrimitive(primitive);
    updateAllViews();
    return () => {
      cancelAnimationFrame(frame);
      if (candleSeriesRef.current === series) series.detachPrimitive(primitive);
    };
  }, [hasProtectionLabels]);

  useEffect(() => {
    const container = containerRef.current;
    const series = candleSeriesRef.current;
    const chart = chartRef.current;
    if (!container || !series || !chart) return;
    const chartY = (event: PointerEvent) => event.clientY - container.getBoundingClientRect().top;
    const inPane = (y: number) => y >= 0 && y <= (chart.panes()[0]?.getHeight() ?? 0);
    const draggedPrice = (overlay: PriceOverlay, offset: number) => {
      const origin = series.priceToCoordinate(overlay.price);
      return origin == null ? null : series.coordinateToPrice(origin + offset);
    };
    const pick = (y: number) => {
      if (!inPane(y)) return undefined;
      let closest: PriceOverlay | undefined;
      let distance = 8;
      for (const overlay of overlaysRef.current) {
        if (!overlay.draggable || !overlay.onDrag) continue;
        const coordinate = series.priceToCoordinate(overlay.price);
        if (coordinate == null) continue;
        const delta = Math.abs(coordinate - y);
        if (delta === distance) closest = undefined;
        if (delta >= distance) continue;
        distance = delta;
        closest = overlay;
      }
      return closest;
    };
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || dragRef.current) return;
      const y = chartY(event);
      const label = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-protection-level]') : null;
      const overlay = label ? overlaysRef.current.find(item => item.id === label.dataset.protectionLevel) : pick(y);
      if (!overlay?.draggable || !overlay.onDrag) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      dragRef.current = { overlay, pointerId: event.pointerId, startY: y, price: overlay.price };
      container.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      const drag = dragRef.current;
      const y = chartY(event);
      if (!drag) {
        container.style.cursor = pick(y) ? 'ns-resize' : '';
        return;
      }
      if (drag.pointerId !== event.pointerId) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const price = inPane(y) ? draggedPrice(drag.overlay, y - drag.startY) : null;
      if (price == null || !Number.isFinite(price) || price <= 0) return;
      drag.price = price;
      priceLinesRef.current.get(drag.overlay.id)?.applyOptions({ price });
    };
    const reset = () => {
      const drag = dragRef.current;
      dragRef.current = null;
      if (!drag) return;
      const current = overlaysRef.current.find(overlay => overlay.id === drag.overlay.id);
      if (current) priceLinesRef.current.get(current.id)?.applyOptions({ price: current.price });
      if (container.hasPointerCapture(drag.pointerId)) container.releasePointerCapture(drag.pointerId);
    };
    const finish = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const y = chartY(event);
      reset();
      if (event.type === 'pointerup' && inPane(y) && Math.abs(y - drag.startY) >= 3
          && overlaysRef.current.some(overlay => overlay.id === drag.overlay.id && overlay.draggable)) {
        const price = draggedPrice(drag.overlay, y - drag.startY);
        if (price != null && Number.isFinite(price) && price > 0) drag.overlay.onDrag?.(price);
      }
    };
    container.addEventListener('pointerdown', down, true);
    container.addEventListener('pointermove', move, true);
    container.addEventListener('pointerup', finish, true);
    container.addEventListener('pointercancel', finish, true);
    container.addEventListener('lostpointercapture', finish, true);
    return () => {
      reset();
      container.style.cursor = '';
      container.removeEventListener('pointerdown', down, true);
      container.removeEventListener('pointermove', move, true);
      container.removeEventListener('pointerup', finish, true);
      container.removeEventListener('pointercancel', finish, true);
      container.removeEventListener('lostpointercapture', finish, true);
    };
  }, [dataKey]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const previousLayout = captureIndicatorPaneLayout(chart.panes(), indicatorPaneKeysRef.current, indicatorPaneLayoutRef.current);
    const desired = new Map<string, { offset: number; spec: import('../../indicators/render-spec/types').IndicatorRenderSpec }>();
    const visibleLayers = indicatorLayers.filter((layer) => layer.visible);
    const builtinSpec = builtinIndicators
      ? builtinRenderSpec(builtinIndicators, builtinIndicatorVisibility, builtinIndicatorSettings)
      : null;
    const builtinPaneCount = builtinSpec
      ? Math.max(0, ...builtinSpec.panes.map((pane) => pane.index))
      : 0;
    const paneKeys = ['main'];
    builtinSpec?.panes.filter((pane) => pane.index > 0).forEach((pane) => { paneKeys[pane.index] = `builtin:${pane.id}`; });
    if (builtinSpec?.plots.length || builtinSpec?.horizontalLines.length) {
      desired.set('builtin', { offset: 0, spec: builtinSpec });
    }
    // Imported PineTs/Resin indicators retain their browser runtime and are
    // placed after the backend-owned panes.
    let customPaneOffset = builtinPaneCount;
    visibleLayers.forEach((layer) => {
      const spec = layer.renderSpec ?? (layer.viz && layer.data ? resinToIndicatorRenderSpec({
        indicatorId: layer.id,
        title: layer.title ?? layer.id,
        runtimeVersion: layer.runtimeVersion ?? '0.2.2',
        dataRevision: layer.dataRevision ?? '',
        viz: layer.viz,
        bars: layer.data
      }) : null);
      if (!spec) return;
      spec.panes.filter((pane) => pane.index > 0).forEach((pane) => {
        paneKeys[customPaneOffset + pane.index] = `custom:${layer.id}:${pane.id}`;
      });
      desired.set('custom:' + layer.id, { offset: customPaneOffset, spec });
      customPaneOffset += Math.max(0, ...spec.panes.map((pane) => pane.index));
    });
    // Removing an earlier pane reindexes later panes in the chart library.
    // Reconcile data in place; only structural changes rebuild this layer set.
    let topologyChanged = desired.size !== indicatorHandlesRef.current.size;
    for (const [key, { offset, spec }] of desired) {
      const existing = indicatorHandlesRef.current.get(key);
      if (!existing || existing.offset !== offset || !existing.handle.update(spec)) topologyChanged = true;
    }
    if (topologyChanged) {
      for (const entry of [...indicatorHandlesRef.current.values()].reverse()) entry.handle.remove();
      indicatorHandlesRef.current.clear();
      for (const [key, { offset, spec }] of desired) {
        const renderer = new LightweightChartsIndicatorRenderer(offset,
          candleSeriesRef.current as unknown as ISeriesApi<SeriesType> | null);
        indicatorHandlesRef.current.set(key, { offset, handle: renderer.apply(chart, spec) });
      }
      restoreIndicatorPaneLayout(chart.panes(), paneKeys, previousLayout);
    }
    indicatorPaneLayoutRef.current = previousLayout;
    indicatorPaneKeysRef.current = paneKeys;
  }, [builtinIndicatorSettings, builtinIndicatorVisibility, builtinIndicators, indicatorLayers]);

  useEffect(() => {
    const plugin = markerPluginRef.current;
    if (!plugin) return;
    const markers = tradeMarkers.map((marker): SeriesMarker<Time> | null => {
      const time = findMarkerTime(marker, normalizedBars, intervalSeconds);
      const side = marker.side?.toLowerCase();
      if (time == null || (side !== 'buy' && side !== 'sell')) return null;
      return {
        time,
        position: side === 'buy' ? 'belowBar' : 'aboveBar',
        shape: side === 'buy' ? 'arrowUp' : 'arrowDown',
        color: marker.warning ? '#f59e0b' : side === 'buy' ? '#23856e' : '#c65b66',
        text: markerLabel(marker)
      };
    }).filter((marker): marker is SeriesMarker<Time> => marker !== null).sort((left, right) => Number(left.time) - Number(right.time));
    plugin.setMarkers(markers);
  }, [intervalSeconds, normalizedBars, tradeMarkers]);

  return (
    <div className={styles.shell} style={{ height }}>
      {loadingMore ? (
        <div className={styles.historyLoading} role="status" aria-live="polite">
          {t('dashboard.kline.chart.loading_history', 'Loading earlier bars…')}
        </div>
      ) : null}
      <div ref={containerRef} className={styles.chart} aria-label={t('dashboard.kline.chart.aria_label')}>
        {protectionLabels.map(({ id, y, text }) => {
          const overlay = overlays.find(item => item.id === id);
          return overlay?.tooltip ? (
            <span key={id} className={styles.protectionLabel} tabIndex={0} data-protection-level={id}
              data-draggable={overlay.draggable || undefined}
              style={{ top: y, backgroundColor: overlay.color }} aria-label={`${text} · ${overlay.tooltip}`}>
              {text}
              <span className={styles.protectionTooltip} aria-hidden="true">{overlay.tooltip}</span>
            </span>
          ) : null;
        })}
      </div>
      {displayedBar ? (
        <div
          className={`${styles.ohlcvLegend} ${displayedBar.close >= displayedBar.open ? styles.ohlcvUp : styles.ohlcvDown}`}
          data-testid="ohlcv-legend"
          data-direction={displayedBar.close >= displayedBar.open ? 'up' : 'down'}
          aria-label="OHLCV"
        >
          <span>O <strong data-field="open" data-value={displayedBar.open}>{numberFormatter.format(displayedBar.open)}</strong></span>
          <span>H <strong data-field="high" data-value={displayedBar.high}>{numberFormatter.format(displayedBar.high)}</strong></span>
          <span>L <strong data-field="low" data-value={displayedBar.low}>{numberFormatter.format(displayedBar.low)}</strong></span>
          <span>C <strong data-field="close" data-value={displayedBar.close}>{numberFormatter.format(displayedBar.close)}</strong></span>
          <span>V <strong data-field="volume" data-value={displayedBar.volume ?? undefined}>{displayedBar.volume === null ? '—' : volumeFormatter.format(displayedBar.volume)}</strong></span>
          {displayedChange !== null ? (
            <span>Δ <strong data-field="change" data-value={displayedChange}>{formatSigned(displayedChange)}</strong></span>
          ) : null}
          {displayedChangePercent !== null ? (
            <span>Δ% <strong data-field="change-percent" data-value={displayedChangePercent}>
              {displayedChangePercent > 0 ? '+' : ''}{percentFormatter.format(displayedChangePercent)}%
            </strong></span>
          ) : null}
        </div>
      ) : null}
      {indicatorTables.length ? <div className={styles.indicatorTableLayer} aria-label={t('dashboard.kline.chart.indicator_tables')}>
        {indicatorTables.map((table) => <div key={table.id} className={styles.indicatorTableAnchor} data-position="top_left" data-source-position={table.position}>
          <table
            className={styles.indicatorTable}
            style={{
              backgroundColor: table.backgroundColor,
              borderColor: table.frameColor,
              borderWidth: table.frameWidth
            }}
          >
            <tbody>{table.cells.map((row, rowIndex) => <tr key={`${table.id}:row:${rowIndex}`}>
              {row.map((cell, columnIndex) => cell.hidden ? null : <td
                key={`${table.id}:cell:${rowIndex}:${columnIndex}`}
                colSpan={cell.colSpan}
                rowSpan={cell.rowSpan}
                title={cell.tooltip || undefined}
                style={{
                  color: cell.textColor,
                  backgroundColor: cell.backgroundColor,
                  borderColor: table.borderColor,
                  borderWidth: table.borderWidth,
                  textAlign: cell.horizontalAlign,
                  verticalAlign: cell.verticalAlign,
                  fontFamily: cell.fontFamily === 'monospace' ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : 'inherit',
                  fontSize: typeof cell.textSize === 'number'
                    ? `${cell.textSize}px`
                    : ({ tiny: '10px', small: '12px', normal: '14px', large: '18px', huge: '24px' }[cell.textSize] ?? '14px'),
                  ...(cell.width > 0 ? { minWidth: `${cell.width}px` } : {}),
                  ...(cell.height > 0 ? { height: `${cell.height}px` } : {})
                }}
              >{cell.text}</td>)}
            </tr>)}</tbody>
          </table>
        </div>)}
      </div> : null}
      {normalizedBars.length < 2 ? (
        <div className={styles.emptyState} role="status" aria-live="polite" aria-busy={initialLoading}>
          {initialLoading
            ? t('dashboard.kline.chart.loading_initial', 'Loading chart…')
            : normalizedBars.length
              ? t('dashboard.kline.chart.wait_first_tick')
              : t('dashboard.kline.chart.no_data')}
        </div>
      ) : null}
    </div>
  );
}




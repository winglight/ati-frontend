import { chartVolume, volumeBarHeight } from './chartVolume';
import { bindHistoryLoadGestures } from '../../market/history/historyLoadGestures';
import { useMemo, useRef, useState, useCallback, useEffect, useLayoutEffect, useId } from 'react';
import { useTranslation } from '@i18n';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import type { MarketBar, TradeMarker } from '../types';
import { formatWithTimezone } from '../../../utils/timezone.js';
import styles from './ChartArea.module.css';

export interface PriceOverlay {
  id: string;
  price: number;
  label: string;
  tooltip?: string;
  color: string;
  dashed?: boolean;
  draggable?: boolean;
  onDrag?: (price: number) => void;
}

interface CandlestickChartProps {
  bars: MarketBar[];
  height?: number;
  overlays?: PriceOverlay[];
  tradeMarkers?: TradeMarker[];
  intervalSeconds?: number | null;
  loadingMore?: boolean;
  initialLoading?: boolean;
  onLoadEarlier?: () => void;
  onLoadLater?: () => void;
  onViewportWidthChange?: (width: number) => void;
}

const mapRange = (value: number, minValue: number, maxValue: number, size: number): number => {
  if (minValue === maxValue) {
    return size / 2;
  }
  return ((maxValue - value) / (maxValue - minValue)) * size; // 恢复原始的Y轴映射逻辑
};

const clamp = (value: number, min: number, max: number): number => {
  return Math.max(min, Math.min(max, value));
};

const TIMESTAMP_TIMEZONE_SUFFIX = /(Z|z|[+-]\d{2}:?\d{2})$/;

const normalizeUtcTimestampInput = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed) {
    return trimmed;
  }
  if (TIMESTAMP_TIMEZONE_SUFFIX.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed.replace(' ', 'T')}Z`;
};

const parseTimestampDate = (value: string | number | Date | null | undefined): Date | null => {
  if (!value && value !== 0) {
    return null;
  }
  const normalizedValue = typeof value === 'string' ? normalizeUtcTimestampInput(value) : value;
  const date = new Date(normalizedValue);
  return Number.isNaN(date.getTime()) ? null : date;
};

const parseTimestampMs = (value: string | number | Date | null | undefined): number | null => {
  const date = parseTimestampDate(value);
  return date ? date.getTime() : null;
};

const normalizeTradeSide = (side?: string | null): 'buy' | 'sell' | null => {
  const normalized = typeof side === 'string' ? side.toLowerCase() : null;
  return normalized === 'buy' || normalized === 'sell' ? normalized : null;
};

// 格式化时间显示（根据当前语言的 locale）
const formatTime = (
  timestamp: string | number,
  locale: string,
  options: { dateOnly?: boolean } = {}
): string => {
  const date = parseTimestampDate(timestamp);
  if (!date) {
    return '--:--';
  }

  if (options.dateOnly) {
    return formatWithTimezone(
      date,
      {
        month: '2-digit',
        day: '2-digit'
      },
      locale,
      null
    ) ?? '--:--';
  }

  const now = new Date();
  const diffDays = Math.abs(now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24);

  const formatted = diffDays >= 1
    ? formatWithTimezone(
        date,
        {
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
        },
        locale,
        null
      )
    : formatWithTimezone(
        date,
        {
          hour: '2-digit',
          minute: '2-digit'
        },
        locale,
        null
      );

  return formatted ?? '--:--';
};

// 生成价格刻度
const generatePriceTicks = (minPrice: number, maxPrice: number, tickCount: number = 8): number[] => {
  const range = maxPrice - minPrice;
  const step = range / (tickCount - 1);
  const ticks: number[] = [];
  
  for (let i = 0; i < tickCount; i++) {
    ticks.push(minPrice + step * i);
  }
  
  return ticks;
};

const getBarPriceValues = (bar: MarketBar): number[] => {
  const open = bar.open ?? bar.close ?? null;
  const close = bar.close ?? bar.open ?? null;
  const high = bar.high ?? (open !== null && close !== null ? Math.max(open, close) : null);
  const low = bar.low ?? (open !== null && close !== null ? Math.min(open, close) : null);

  return [open, high, low, close].filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value)
  );
};

const PRICE_AREA_PADDING = 12;
const SKELETON_COLUMN_COUNT = 8;
const DEFAULT_CANDLE_WIDTH = 12;
const MIN_CANDLE_WIDTH = DEFAULT_CANDLE_WIDTH / 4;
const MAX_CANDLE_WIDTH = DEFAULT_CANDLE_WIDTH * 2;
const Y_AXIS_WIDTH = 80; // Y轴区域宽度
const X_AXIS_HEIGHT = 30; // X轴区域高度
const VOLUME_AREA_GAP = 10;
const MIN_TIME_LABEL_SPACING = 88;
const DAILY_TIME_LABEL_SPACING = 72;
const DAILY_INTERVAL_THRESHOLD_MS = 23 * 60 * 60 * 1000;
const CROSSHAIR_TIME_LABEL_MIN_WIDTH = 72;
const CROSSHAIR_TIME_LABEL_HEIGHT = 20;
const LEFT_SCROLL_PADDING = 180;
const RIGHT_SCROLL_PADDING = 180;
const OVERLAY_LABEL_HORIZONTAL_PADDING = 8;
const OVERLAY_LABEL_RIGHT_MARGIN = 8;
const PRICE_RANGE_PADDING_RATIO = 0.08;
const OVERLAY_PRICE_DOMAIN_MARGIN_RATIO = 0.35;
const INITIAL_VIEWPORT_MEASURE_FRAMES = 12;
const OVERLAY_LABEL_HEIGHT = 32;
const OVERLAY_LABEL_VERTICAL_GAP = 4;
const POSITIVE_CANDLE_COLOR = '#23856e';
const NEGATIVE_CANDLE_COLOR = '#c65b66';
const POSITIVE_CANDLE_WICK = '#23856e';
const NEGATIVE_CANDLE_WICK = '#c65b66';
const POSITIVE_CANDLE_FILL = 'rgba(74, 222, 128, 0.8)';
const NEGATIVE_CANDLE_FILL = 'rgba(248, 113, 113, 0.8)';

const formatPrice = (value: number, locale: string): string =>
  value.toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

const formatSignedPrice = (value: number, locale: string): string => {
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${formatPrice(Math.abs(value), locale)}`;
};

const formatVolumeCompact = (value: number | null | undefined, locale: string): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '0';
  }
  if (Math.abs(value) >= 1_000_000) {
    return `${(value / 1_000_000).toLocaleString(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}M`;
  }
  if (Math.abs(value) >= 1_000) {
    return `${(value / 1_000).toLocaleString(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}K`;
  }
  return value.toLocaleString(locale, { maximumFractionDigits: 2 });
};

const estimateOverlayLabelWidth = (label: string): number => {
  const latin = label.match(/[A-Za-z0-9.,:+\-/% ]/g)?.length ?? 0;
  const wide = Math.max(0, label.length - latin);
  return Math.ceil(latin * 6.4 + wide * 12 + OVERLAY_LABEL_HORIZONTAL_PADDING * 2 + 2);
};

const calculateLatestScrollLeft = (
  rawChartWidth: number,
  viewportWidth: number,
  rightScrollPadding: number,
  maxScrollLeft: number
): number => clamp(
  LEFT_SCROLL_PADDING + rawChartWidth - Math.max(viewportWidth - rightScrollPadding, 1),
  0,
  maxScrollLeft
);

interface HoverState {
  index: number;
  x: number;
  y: number;
  price: number;
}

type VisibleTradeMarker = {
  id: string;
  barIndex: number;
  timestampMs: number;
  price: number;
  side: 'buy' | 'sell';
  quantity: number | null;
  positionEffect: 'open' | 'close' | null;
  label: string | null;
  warning: 'execution_outside_bar_range' | null;
};

const calculateVisibleChartStats = (
  visibleEntries: Array<{ bar: MarketBar; index: number }>,
  overlays: PriceOverlay[]
): { maxPrice: number; minPrice: number; maxVolume: number } => {
  let maxPrice = Number.NEGATIVE_INFINITY;
  let minPrice = Number.POSITIVE_INFINITY;
  let maxVolume = 0;

  for (const { bar } of visibleEntries) {
    for (const value of getBarPriceValues(bar)) {
      if (value > maxPrice) {
        maxPrice = value;
      }
      if (value < minPrice) {
        minPrice = value;
      }
    }
    const volume = chartVolume(bar.volume);
    if (volume !== null && volume > maxVolume) {
      maxVolume = volume;
    }
  }

  if (maxPrice === Number.NEGATIVE_INFINITY || minPrice === Number.POSITIVE_INFINITY) {
    return {
      maxPrice: 1,
      minPrice: 0,
      maxVolume
    };
  }

  const visiblePriceRange = Math.max(maxPrice - minPrice, Math.abs(maxPrice) * 0.0001, 1);
  const overlayMargin = visiblePriceRange * OVERLAY_PRICE_DOMAIN_MARGIN_RATIO;
  const domainMin = minPrice - overlayMargin;
  const domainMax = maxPrice + overlayMargin;

  for (const overlay of overlays) {
    if (typeof overlay.price !== 'number' || !Number.isFinite(overlay.price)) {
      continue;
    }
    if (overlay.price < domainMin || overlay.price > domainMax) {
      continue;
    }
    if (overlay.price > maxPrice) {
      maxPrice = overlay.price;
    }
    if (overlay.price < minPrice) {
      minPrice = overlay.price;
    }
  }

  return {
    maxPrice,
    minPrice,
    maxVolume
  };
};

function CandlestickChart({
  bars,
  height = 400,
  overlays = [],
  tradeMarkers = [],
  intervalSeconds = null,
  loadingMore = false,
  initialLoading = false,
  onLoadEarlier,
  onLoadLater,
  onViewportWidthChange
}: CandlestickChartProps) { // 恢复合理的默认高度
  const svgRef = useRef<SVGSVGElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const autoFollowReadyRef = useRef(false);
  const viewportAnchorRef = useRef<{
    earliestTimestamp: string | null;
    latestTimestamp: string | null;
    dataLength: number;
    intervalSeconds: number | null;
    scrollLeft: number;
    scrollWidth: number;
  } | null>(null);
  const historyViewportReady = (bars?.length ?? 0) >= 2;
  const historyCallbacksRef = useRef({ loadingMore, initialLoading, onLoadEarlier, onLoadLater });
  historyCallbacksRef.current = { loadingMore, initialLoading, onLoadEarlier, onLoadLater };
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (!historyViewportReady) return;
    return bindHistoryLoadGestures(container, () => {
      const callbacks = historyCallbacksRef.current;
      if (callbacks.loadingMore || callbacks.initialLoading) return false;
      if (container.scrollLeft <= 80 && callbacks.onLoadEarlier) {
        callbacks.onLoadEarlier();
        return true;
      }
      if (container.scrollWidth - container.clientWidth - container.scrollLeft <= 80 && callbacks.onLoadLater) {
        callbacks.onLoadLater();
        return true;
      }
      return false;
    });
  }, [historyViewportReady]);
  const chartInstanceId = useId().replace(/:/g, '');
  const priceClipId = `candlestick-price-clip-${chartInstanceId}`;
  const volumeClipId = `candlestick-volume-clip-${chartInstanceId}`;
  const { t, i18n } = useTranslation();

  const resolveLocale = (lang: string): string => {
    // 规范化语言到常用的 BCP-47 locale
    if (!lang) return 'en-US';
    const lower = lang.toLowerCase();
    if (lower.startsWith('zh')) return 'zh-CN';
    if (lower.startsWith('en')) return 'en-US';
    return lang;
  };
  const currentLocale = resolveLocale(i18n.language);

  // 状态管理
  const [candleWidth, setCandleWidth] = useState(DEFAULT_CANDLE_WIDTH);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [lastPointerX, setLastPointerX] = useState(0);
  const [hoverState, setHoverState] = useState<HoverState | null>(null);
  const [viewportScrollLeft, setViewportScrollLeft] = useState(0);
  const [autoFollowLatest, setAutoFollowLatest] = useState(true);

  const data = useMemo(() => bars || [], [bars]);
  const latestTimestamp = data.length ? data[data.length - 1]?.timestamp ?? null : null;
  const earliestTimestamp = data.length ? data[0]?.timestamp ?? null : null;

  const resolvedIntervalMs = useMemo(() => {
    if (intervalSeconds != null && Number.isFinite(intervalSeconds)) {
      return intervalSeconds * 1000;
    }

    const timestamps = data
      .map((bar) => parseTimestampMs(bar.timestamp))
      .filter((value): value is number => value !== null)
      .sort((a, b) => a - b);

    const deltas: number[] = [];

    for (let i = 1; i < timestamps.length; i++) {
      const delta = timestamps[i] - timestamps[i - 1];
      if (delta > 0) {
        deltas.push(delta);
      }
    }

    if (!deltas.length) {
      return null;
    }

    deltas.sort((a, b) => a - b);
    const middle = Math.floor(deltas.length / 2);

    const medianDelta =
      deltas.length % 2 === 0
        ? (deltas[middle - 1] + deltas[middle]) / 2
        : deltas[middle];

    return medianDelta;
  }, [data, intervalSeconds]);

  const deriveMarkerPrice = useCallback((bar: MarketBar, side: 'buy' | 'sell', markerPrice?: number | null) => {
    const explicitPrice = typeof markerPrice === 'number' && Number.isFinite(markerPrice)
      ? markerPrice
      : null;

    if (explicitPrice !== null) {
      return explicitPrice;
    }

    const open = bar.open ?? bar.close ?? null;
    const close = bar.close ?? bar.open ?? null;
    const high = bar.high ?? (open !== null && close !== null ? Math.max(open, close) : null);
    const low = bar.low ?? (open !== null && close !== null ? Math.min(open, close) : null);

    const fallback = side === 'buy'
      ? low ?? open ?? close
      : high ?? open ?? close;

    return typeof fallback === 'number' && Number.isFinite(fallback) ? fallback : null;
  }, []);

  const visibleTradeMarkers = useMemo(() => {
    if (!tradeMarkers?.length || !data.length) {
      return [] as VisibleTradeMarker[];
    }

    const barsWithTimestamp = data.map((bar, index) => ({
      bar,
      index,
      timestampMs: parseTimestampMs(bar.timestamp)
    }));

    const findBarIndexForTimestamp = (targetTimestamp: number): number | null => {
      for (let i = 0; i < barsWithTimestamp.length; i++) {
        const entry = barsWithTimestamp[i];
        if (entry.timestampMs === null) {
          continue;
        }

        const previousTs = barsWithTimestamp[i - 1]?.timestampMs ?? null;
        const nextTs = barsWithTimestamp[i + 1]?.timestampMs ?? null;

        let start = entry.timestampMs;
        let end = entry.timestampMs;

        if (typeof resolvedIntervalMs === 'number' && Number.isFinite(resolvedIntervalMs)) {
          start = entry.timestampMs;
          end = entry.timestampMs + resolvedIntervalMs;
        } else {
          const inferredStart =
            previousTs !== null ? entry.timestampMs - (entry.timestampMs - previousTs) / 2 : entry.timestampMs;
          const inferredEnd = nextTs !== null ? entry.timestampMs + (nextTs - entry.timestampMs) / 2 : entry.timestampMs;
          start = inferredStart;
          end = inferredEnd;
        }

        if (targetTimestamp >= start && targetTimestamp < end) {
          return entry.index;
        }
      }

      return null;
    };

    return tradeMarkers
      .map((marker, markerIndex) => {
        const side = normalizeTradeSide(marker.side);
        if (!side) {
          return null;
        }

        const markerTimestamp = parseTimestampMs(marker.timestamp);
        if (markerTimestamp === null) {
          return null;
        }

        const barIndex = findBarIndexForTimestamp(markerTimestamp);
        if (barIndex == null || barIndex < 0) {
          return null;
        }

        const bar = data[barIndex];
        const price = deriveMarkerPrice(bar, side, marker.price);

        if (price === null) {
          return null;
        }
        const barHigh = typeof bar.high === 'number' && Number.isFinite(bar.high) ? bar.high : null;
        const barLow = typeof bar.low === 'number' && Number.isFinite(bar.low) ? bar.low : null;
        const outsideBarRange =
          barHigh !== null && barLow !== null && (price > barHigh || price < barLow);

        return {
          id: marker.id ?? `${markerTimestamp}-${markerIndex}`,
          barIndex,
          timestampMs: markerTimestamp,
          price,
          side,
          quantity:
            typeof marker.quantity === 'number' && Number.isFinite(marker.quantity)
              ? marker.quantity
              : null,
          positionEffect: marker.positionEffect ?? null,
          label: marker.label ?? null,
          warning: marker.warning ?? (outsideBarRange ? 'execution_outside_bar_range' : null)
        };
      })
      .filter(
        (
          entry
        ): entry is VisibleTradeMarker => Boolean(entry)
      )
      .sort((a, b) => a.barIndex - b.barIndex);
  }, [data, deriveMarkerPrice, resolvedIntervalMs, tradeMarkers]);

  const updateViewportWidth = useCallback(() => {
    const container = containerRef.current;
    if (!container) {
      return 0;
    }

    const rectWidth = container.getBoundingClientRect().width;
    const measuredWidth = Math.round(Math.max(container.clientWidth, container.offsetWidth, rectWidth));
    setViewportWidth((currentWidth) => (currentWidth === measuredWidth ? currentWidth : measuredWidth));
    if (measuredWidth > 0) {
      onViewportWidthChange?.(measuredWidth);
    }
    return measuredWidth;
  }, [onViewportWidthChange]);

  // 首次打开/切换数据时，容器布局可能要到下一帧才稳定；连续测几帧避免按 0px 视口裁剪 K 线。
  useLayoutEffect(() => {
    let frameId: number | null = null;
    let measuredFrames = 0;
    let stableFrames = 0;
    let previousWidth = -1;

    const measureNextFrame = () => {
      const measuredWidth = updateViewportWidth();
      measuredFrames += 1;

      if (measuredWidth > 0 && measuredWidth === previousWidth) {
        stableFrames += 1;
      } else {
        stableFrames = 0;
      }
      previousWidth = measuredWidth;

      if (measuredFrames < INITIAL_VIEWPORT_MEASURE_FRAMES && stableFrames < 2) {
        frameId = window.requestAnimationFrame(measureNextFrame);
      }
    };

    measureNextFrame();

    return () => {
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
      }
    };
  }, [data.length, earliestTimestamp, intervalSeconds, latestTimestamp, updateViewportWidth]);

  // 跟踪视口宽度，决定是否需要原生横向滚动条。
  useEffect(() => {
    if (typeof ResizeObserver === 'function' && containerRef.current) {
      const observer = new ResizeObserver(() => updateViewportWidth());
      const container = containerRef.current;
      const shell = shellRef.current;
      observer.observe(container);
      if (shell) {
        observer.observe(shell);
      }
      return () => observer.disconnect();
    }

    updateViewportWidth();
    window.addEventListener('resize', updateViewportWidth);
    return () => window.removeEventListener('resize', updateViewportWidth);
  }, [updateViewportWidth]);

  useEffect(() => {
    setHoverState(null);
  }, [earliestTimestamp, latestTimestamp, intervalSeconds, data.length]);

  const volumeHeight = clamp(height * 0.24, 48, 110);
  const priceAreaHeight = Math.max(72, height - volumeHeight - X_AXIS_HEIGHT - VOLUME_AREA_GAP);
  const priceHeight = Math.max(40, priceAreaHeight - PRICE_AREA_PADDING * 2);
  const volumeTop = priceAreaHeight + VOLUME_AREA_GAP;
  const xAxisTop = volumeTop + volumeHeight;
  const gap = 2;
  const barStep = candleWidth + gap;
  const liveViewportWidth = Math.round(Math.max(
    viewportWidth,
    containerRef.current?.clientWidth ?? 0,
    containerRef.current?.offsetWidth ?? 0,
    containerRef.current?.getBoundingClientRect().width ?? 0
  ));
  const widestOverlayLabelWidth = overlays.reduce(
    (widest, overlay) => Math.max(widest, estimateOverlayLabelWidth(overlay.label)),
    0
  );
  const rightScrollPadding = Math.max(RIGHT_SCROLL_PADDING, widestOverlayLabelWidth + OVERLAY_LABEL_RIGHT_MARGIN * 2);
  const rawChartWidth = data.length * (candleWidth + gap) + gap;
  const chartWidth = Math.max(
    rawChartWidth + LEFT_SCROLL_PADDING + rightScrollPadding,
    liveViewportWidth + LEFT_SCROLL_PADDING + rightScrollPadding
  );
  const seriesOffsetX = LEFT_SCROLL_PADDING;
  const maxScrollLeft = Math.max(0, chartWidth - Math.max(liveViewportWidth, 1));
  const liveScrollLeft = containerRef.current?.scrollLeft ?? viewportScrollLeft;
  const effectiveViewportWidth = Math.max(liveViewportWidth, 1);
  const latestScrollLeft = calculateLatestScrollLeft(
    rawChartWidth,
    effectiveViewportWidth,
    rightScrollPadding,
    maxScrollLeft
  );
  const effectiveViewportLeft = autoFollowLatest ? latestScrollLeft : clamp(liveScrollLeft, 0, maxScrollLeft);
  const effectiveViewportRight = effectiveViewportLeft + effectiveViewportWidth;
  const visibleSeriesLeft = Math.max(0, effectiveViewportLeft - seriesOffsetX);
  const visibleSeriesRight = Math.max(0, effectiveViewportRight - seriesOffsetX);
  const xForBar = (index: number) => seriesOffsetX + index * barStep + gap;
  const centerXForBar = (index: number) => xForBar(index) + candleWidth / 2;

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const previous = viewportAnchorRef.current;
    const prependedHistory = Boolean(
      previous &&
      previous.latestTimestamp === latestTimestamp &&
      previous.earliestTimestamp !== earliestTimestamp &&
      data.length > previous.dataLength
    );
    const changedDataset = Boolean(
      previous &&
      (previous.intervalSeconds !== intervalSeconds ||
        data.length < previous.dataLength ||
        (previous.earliestTimestamp !== earliestTimestamp && previous.latestTimestamp !== latestTimestamp))
    );

    if (prependedHistory && previous) {
      const anchoredScrollLeft = clamp(
        previous.scrollLeft + Math.max(0, container.scrollWidth - previous.scrollWidth),
        0,
        maxScrollLeft
      );
      container.scrollLeft = anchoredScrollLeft;
      setViewportScrollLeft(anchoredScrollLeft);
      setAutoFollowLatest(false);
      autoFollowReadyRef.current = true;
    } else if (!previous || changedDataset || autoFollowLatest) {
      container.scrollLeft = latestScrollLeft;
      setViewportScrollLeft(latestScrollLeft);
      if (changedDataset) setAutoFollowLatest(true);
      autoFollowReadyRef.current = true;
    }

    viewportAnchorRef.current = {
      earliestTimestamp,
      latestTimestamp,
      dataLength: data.length,
      intervalSeconds,
      scrollLeft: container.scrollLeft,
      scrollWidth: container.scrollWidth
    };
  }, [
    autoFollowLatest,
    candleWidth,
    data.length,
    earliestTimestamp,
    intervalSeconds,
    latestScrollLeft,
    latestTimestamp,
    maxScrollLeft,
    rawChartWidth,
    rightScrollPadding,
    viewportWidth
  ]);

  // 滚轮缩放和滚动处理
  const handleWheel = useCallback((event: WheelEvent) => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    if (Math.abs(event.deltaY) > 0 && Math.abs(event.deltaX) < Math.abs(event.deltaY) && !event.shiftKey) {
      if (event.cancelable) {
        event.preventDefault();
      }
      const rect = container.getBoundingClientRect();
      const viewportX = clamp(event.clientX - rect.left, 0, Math.max(container.clientWidth, 1));
      const previousSeriesX = Math.max(0, container.scrollLeft + viewportX - seriesOffsetX);
      const zoomFactor = event.deltaY > 0 ? 0.9 : 1.1;
      const nextWidth = clamp(candleWidth * zoomFactor, MIN_CANDLE_WIDTH, MAX_CANDLE_WIDTH);
      if (nextWidth === candleWidth) {
        return;
      }
      const nextStep = nextWidth + gap;
      const nextRawChartWidth = data.length * nextStep + gap;
      const nextChartWidth = Math.max(
        nextRawChartWidth + LEFT_SCROLL_PADDING + rightScrollPadding,
        Math.max(liveViewportWidth, 1) + LEFT_SCROLL_PADDING + rightScrollPadding
      );
      const nextSeriesOffsetX = LEFT_SCROLL_PADDING;
      const scaledSeriesX = barStep > 0 ? previousSeriesX * (nextStep / barStep) : previousSeriesX;
      const nextScrollLeft = clamp(
        nextSeriesOffsetX + scaledSeriesX - viewportX,
        0,
        Math.max(0, nextChartWidth - Math.max(container.clientWidth, 1))
      );
      setAutoFollowLatest(false);
      setCandleWidth(nextWidth);
      window.requestAnimationFrame(() => {
        const current = containerRef.current;
        if (!current) {
          return;
        }
        current.scrollLeft = nextScrollLeft;
        setViewportScrollLeft(nextScrollLeft);
      });
      return;
    }

    const horizontalDelta = Math.abs(event.deltaX) > 0 ? event.deltaX : (event.shiftKey ? event.deltaY : 0);
    if (horizontalDelta !== 0) {
      if (event.cancelable) {
        event.preventDefault();
      }
      setAutoFollowLatest(false);
      container.scrollLeft += horizontalDelta;
      setViewportScrollLeft(container.scrollLeft);
    }
  }, [barStep, candleWidth, data.length, gap, liveViewportWidth, rightScrollPadding, seriesOffsetX]);

  // 拖拽滚动处理
  const handlePointerDown = useCallback((event: ReactPointerEvent) => {
    if (event.button === 0) { // 左键
      setIsDragging(true);
      setLastPointerX(event.clientX);
      setHoverState(null);
      event.preventDefault();
    }
  }, []);

  const handlePointerMove = useCallback((event: PointerEvent) => {
    if (isDragging && containerRef.current) {
      const deltaX = event.clientX - lastPointerX;
      setAutoFollowLatest(false);
      containerRef.current.scrollLeft -= deltaX;
      setViewportScrollLeft(containerRef.current.scrollLeft);
      setLastPointerX(event.clientX);
    }
  }, [isDragging, lastPointerX]);

  const handlePointerUp = useCallback(() => {
    setIsDragging(false);
  }, []);

  const clearHoverState = useCallback(() => {
    setHoverState(null);
  }, []);

  useEffect(() => {
    if (isDragging) {
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerUp);
      return () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
      };
    }
  }, [isDragging, handlePointerMove, handlePointerUp]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', handleWheel);
    };
  }, [handleWheel]);

  if (data.length === 0) {
    return (
      <div ref={shellRef} className={styles.chartShell} style={{ height: `${height}px` }}>
      <div ref={containerRef} className={styles.loadingState} role="status" aria-live="polite" aria-busy={initialLoading}>
        <p>{initialLoading ? t('dashboard.kline.chart.loading_initial', 'Loading chart…') : t('dashboard.kline.chart.no_data')}</p>
        {initialLoading ? <div className={styles.loadingSkeleton} aria-hidden="true">
          {Array.from({ length: SKELETON_COLUMN_COUNT }).map((_, index) => <span key={index} />)}
        </div> : null}
      </div>
      </div>
    );
  }

  if (data.length < 2) {
    const placeholderCount = Math.max(4, Math.min(SKELETON_COLUMN_COUNT, data.length + 3));
    return (
      <div ref={shellRef} className={styles.chartShell} style={{ height: `${height}px` }}>
      <div ref={containerRef} className={styles.loadingState} role="status" aria-live="polite" aria-busy="true">
        <p>{t('dashboard.kline.chart.wait_first_tick')}</p>
        <div className={styles.loadingSkeleton} aria-hidden="true">
          {Array.from({ length: placeholderCount }).map((_, index) => (
            <span key={index} />
          ))}
        </div>
      </div>
      </div>
    );
  }

  const visibleStartIndex = clamp(
    Math.floor(Math.max(0, visibleSeriesLeft - gap - candleWidth) / barStep) - 3,
    0,
    data.length - 1
  );
  const visibleEndIndex = clamp(
    Math.ceil((visibleSeriesRight - gap) / barStep) + 3,
    visibleStartIndex,
    data.length - 1
  );
  const domainStartIndex = clamp(
    Math.floor(Math.max(0, visibleSeriesLeft - gap - candleWidth) / barStep),
    0,
    data.length - 1
  );
  const domainEndIndex = clamp(
    Math.ceil((visibleSeriesRight - gap) / barStep),
    domainStartIndex,
    data.length - 1
  );
  const visibleEntries: Array<{ bar: MarketBar; index: number }> = [];
  for (let index = visibleStartIndex; index <= visibleEndIndex; index++) {
    const bar = data[index];
    if (bar) {
      visibleEntries.push({ bar, index });
    }
  }
  const domainEntries: Array<{ bar: MarketBar; index: number }> = [];
  for (let index = domainStartIndex; index <= domainEndIndex; index++) {
    const bar = data[index];
    if (bar) {
      domainEntries.push({ bar, index });
    }
  }
  const { maxPrice, maxVolume, minPrice } = calculateVisibleChartStats(
    domainEntries.length ? domainEntries : visibleEntries,
    overlays
  );

  const effectiveMax = maxPrice === minPrice ? maxPrice + 1 : maxPrice;
  const effectiveMin = maxPrice === minPrice ? minPrice - 1 : minPrice;

  const range = effectiveMax - effectiveMin || effectiveMax || 1;
  const paddedMax = effectiveMax + range * PRICE_RANGE_PADDING_RATIO;
  const paddedMin = effectiveMin - range * PRICE_RANGE_PADDING_RATIO;

  // 生成价格刻度
  const priceTicks = generatePriceTicks(paddedMin, paddedMax, 8);

  const yForPrice = (value: number) => mapRange(value, paddedMin, paddedMax, priceHeight) + PRICE_AREA_PADDING;
  const priceForY = (value: number) => {
    const ratio = clamp(value - PRICE_AREA_PADDING, 0, priceHeight) / priceHeight;
    return paddedMax - (paddedMax - paddedMin) * ratio;
  };

  const handleHover = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (isDragging) {
      return;
    }
    const svg = svgRef.current;
    if (!svg) {
      return;
    }
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) {
      return;
    }
    const rect = svg.getBoundingClientRect();
    const x = clamp(((event.clientX - rect.left) / Math.max(rect.width, 1)) * chartWidth, 0, chartWidth);
    const y = clamp(((event.clientY - rect.top) / Math.max(rect.height, 1)) * height, 0, height);
    const seriesX = x - seriesOffsetX;
    if (seriesX < gap || seriesX > rawChartWidth - gap) {
      setHoverState(null);
      return;
    }
    const index = clamp(
      Math.round((seriesX - gap - candleWidth / 2) / barStep),
      0,
      data.length - 1
    );
    setHoverState({
      index,
      x,
      y,
      price: priceForY(y)
    });
  };

  const handleOverlayPointerDown = (overlay: PriceOverlay) => (event: ReactPointerEvent<SVGLineElement | SVGCircleElement>) => {
    if (!overlay.draggable || !overlay.onDrag) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const svg = svgRef.current;
    if (!svg) {
      return;
    }

    const updateFromClientY = (clientY: number) => {
      const rect = svg.getBoundingClientRect();
      const relativeY = clientY - rect.top;
      const nextPrice = priceForY(relativeY);
      overlay.onDrag?.(nextPrice);
    };

    updateFromClientY(event.clientY);

    const handleMove = (moveEvent: PointerEvent) => {
      moveEvent.preventDefault();
      updateFromClientY(moveEvent.clientY);
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const isDailyInterval =
    typeof resolvedIntervalMs === 'number' &&
    Number.isFinite(resolvedIntervalMs) &&
    resolvedIntervalMs >= DAILY_INTERVAL_THRESHOLD_MS;
  const minTimeLabelSpacing = isDailyInterval ? DAILY_TIME_LABEL_SPACING : MIN_TIME_LABEL_SPACING;
  const maxVisibleTimeLabels = Math.max(2, Math.floor(effectiveViewportWidth / minTimeLabelSpacing));
  const visibleBarCount = visibleEndIndex - visibleStartIndex + 1;
  const labelInterval = Math.max(
    1,
    Math.ceil(visibleBarCount / maxVisibleTimeLabels),
    Math.ceil(minTimeLabelSpacing / Math.max(barStep, 1))
  );
  const timeTickEntries: Array<{ bar: MarketBar; index: number }> = [];
  let lastTimeTickX = Number.NEGATIVE_INFINITY;
  for (const entry of visibleEntries) {
    const offset = entry.index - visibleStartIndex;
    const x = centerXForBar(entry.index);
    if (offset % labelInterval === 0 && x - lastTimeTickX >= minTimeLabelSpacing) {
      timeTickEntries.push(entry);
      lastTimeTickX = x;
    }
  }

  const hoveredBar = hoverState ? data[hoverState.index] : null;
  const hoveredOpen = hoveredBar?.open ?? hoveredBar?.close ?? 0;
  const hoveredClose = hoveredBar?.close ?? hoveredBar?.open ?? 0;
  const hoveredHigh = hoveredBar?.high ?? Math.max(hoveredOpen, hoveredClose);
  const hoveredLow = hoveredBar?.low ?? Math.min(hoveredOpen, hoveredClose);
  const hoveredDelta = hoveredClose - hoveredOpen;
  const hoveredDeltaPercent = hoveredOpen !== 0 ? (hoveredDelta / hoveredOpen) * 100 : 0;
  const hoveredPositive = hoveredDelta >= 0;
  const hoveredColor = hoveredPositive ? POSITIVE_CANDLE_COLOR : NEGATIVE_CANDLE_COLOR;
  const hoveredTimeLabel = hoveredBar
    ? formatTime(hoveredBar.timestamp, currentLocale, { dateOnly: isDailyInterval })
    : null;
  const crosshairY = hoverState ? clamp(hoverState.y, PRICE_AREA_PADDING, PRICE_AREA_PADDING + priceHeight) : null;
  const crosshairX = hoverState
    ? centerXForBar(hoverState.index)
    : null;
  const crosshairTimeLabelWidth = hoveredTimeLabel
    ? Math.max(CROSSHAIR_TIME_LABEL_MIN_WIDTH, hoveredTimeLabel.length * 6.4 + 16)
    : CROSSHAIR_TIME_LABEL_MIN_WIDTH;
  const crosshairTimeLabelX = crosshairX !== null
    ? clamp(
        crosshairX - crosshairTimeLabelWidth / 2,
        2,
        Math.max(2, chartWidth - crosshairTimeLabelWidth - 2)
      )
    : null;
  const crosshairTimeLabelY = xAxisTop + Math.max(2, (X_AXIS_HEIGHT - CROSSHAIR_TIME_LABEL_HEIGHT) / 2);
  const xForMarkerTimestamp = (marker: VisibleTradeMarker) => {
    const bar = data[marker.barIndex];
    const barStart = parseTimestampMs(bar?.timestamp);
    if (barStart === null) {
      return centerXForBar(marker.barIndex);
    }

    const nextBarStart = parseTimestampMs(data[marker.barIndex + 1]?.timestamp);
    const stepMs =
      nextBarStart !== null && nextBarStart > barStart
        ? nextBarStart - barStart
        : resolvedIntervalMs;
    if (typeof stepMs !== 'number' || !Number.isFinite(stepMs) || stepMs <= 0) {
      return centerXForBar(marker.barIndex);
    }

    const offsetRatio = clamp((marker.timestampMs - barStart) / stepMs, 0, 1);
    return centerXForBar(marker.barIndex) + offsetRatio * barStep;
  };
  const labelForTradeMarker = (marker: VisibleTradeMarker) => {
    if (marker.warning === 'execution_outside_bar_range') {
      return '?';
    }
    if (marker.label) {
      return marker.label;
    }
    return marker.positionEffect === 'open'
      ? 'O'
      : marker.positionEffect === 'close'
        ? 'C'
        : '?';
  };
  const overlayEntries = overlays
    .filter((overlay) => Number.isFinite(overlay.price))
    .map((overlay) => ({
      overlay,
      y: yForPrice(overlay.price)
    }));

  const overlayLabelLayouts = overlayEntries
    .slice()
    .sort((left, right) => right.overlay.price - left.overlay.price)
    .map(({ overlay, y }) => ({
      overlay,
      y,
      desiredTop: clamp(y - OVERLAY_LABEL_HEIGHT / 2, 0, Math.max(0, height - OVERLAY_LABEL_HEIGHT))
    }));

  for (let index = 0; index < overlayLabelLayouts.length; index++) {
    const previous = overlayLabelLayouts[index - 1];
    if (!previous) {
      continue;
    }
    const minTop = previous.desiredTop + OVERLAY_LABEL_HEIGHT + OVERLAY_LABEL_VERTICAL_GAP;
    overlayLabelLayouts[index]!.desiredTop = Math.max(overlayLabelLayouts[index]!.desiredTop, minTop);
  }

  const maxOverlayTop = Math.max(0, height - OVERLAY_LABEL_HEIGHT);
  const overflowTop = overlayLabelLayouts.length
    ? Math.max(0, overlayLabelLayouts[overlayLabelLayouts.length - 1]!.desiredTop - maxOverlayTop)
    : 0;

  const normalizedOverlayLabelLayouts = overlayLabelLayouts.map((entry) => ({
    overlay: entry.overlay,
    y: entry.y,
    top: clamp(entry.desiredTop - overflowTop, 0, maxOverlayTop),
    width: estimateOverlayLabelWidth(entry.overlay.label)
  }));

  return (
    <div
      ref={shellRef}
      className={styles.chartShell}
      style={{ height: `${height}px` }}
    >
      {loadingMore ? (
        <div className={styles.historyLoading} role="status" aria-live="polite">
          {t('dashboard.kline.chart.loading_history', 'Loading earlier bars…')}
        </div>
      ) : null}
      <svg
        width={Y_AXIS_WIDTH}
        height="100%"
        viewBox={`0 0 ${Y_AXIS_WIDTH} ${height}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        className={styles.chartAxis}
      >
        <rect x={0} y={0} width={Y_AXIS_WIDTH} height={height} fill="#ffffff" />
        <line
          x1={Y_AXIS_WIDTH - 0.5}
          x2={Y_AXIS_WIDTH - 0.5}
          y1={0}
          y2={height}
          stroke="rgba(148, 163, 184, 0.24)"
          strokeWidth={1}
        />
        {priceTicks.map((price, index) => {
          const y = yForPrice(price);
          return (
            <g key={`axis-price-${index}`}>
              <line
                x1={Y_AXIS_WIDTH - 5}
                x2={Y_AXIS_WIDTH}
                y1={y}
                y2={y}
                stroke="rgba(148, 163, 184, 0.6)"
                strokeWidth={1}
              />
              <text
                x={Y_AXIS_WIDTH - 8}
                y={y + 4}
                textAnchor="end"
                fontSize={10}
                fill="rgba(71, 85, 105, 0.8)"
                fontFamily="monospace"
              >
                {price.toFixed(2)}
              </text>
            </g>
          );
        })}
        {hoverState && crosshairY !== null ? (
          <g>
            <line
              x1={0}
              x2={Y_AXIS_WIDTH}
              y1={crosshairY}
              y2={crosshairY}
              stroke="rgba(15, 23, 42, 0.45)"
              strokeWidth={0.8}
              strokeDasharray="3 4"
            />
            <rect
              x={2}
              y={clamp(crosshairY - 10, 2, height - 22)}
              width={Y_AXIS_WIDTH - 8}
              height={20}
              rx={4}
              fill="#ffffff"
              stroke="rgba(15, 23, 42, 0.24)"
            />
            <text
              x={Y_AXIS_WIDTH - 10}
              y={clamp(crosshairY + 4, 16, height - 8)}
              textAnchor="end"
              fontSize={10}
              fill="rgba(15, 23, 42, 0.88)"
              fontFamily="monospace"
              fontWeight={700}
            >
              {formatPrice(hoverState.price, currentLocale)}
            </text>
          </g>
        ) : null}
        <line
          x1={0}
          x2={Y_AXIS_WIDTH}
          y1={volumeTop}
          y2={volumeTop}
          stroke="rgba(148, 163, 184, 0.4)"
          strokeWidth={1}
        />
        <text
          x={15}
          y={priceAreaHeight / 2}
          textAnchor="middle"
          fontSize={12}
          fill="rgba(71, 85, 105, 0.7)"
          fontWeight={600}
          transform={`rotate(-90, 15, ${priceAreaHeight / 2})`}
        >
          {t('dashboard.kline.chart.y_axis_price')}
        </text>
        <text
          x={15}
          y={volumeTop + volumeHeight / 2}
          textAnchor="middle"
          fontSize={12}
          fill="rgba(71, 85, 105, 0.7)"
          fontWeight={600}
          transform={`rotate(-90, 15, ${volumeTop + volumeHeight / 2})`}
        >
          {t('dashboard.kline.chart.y_axis_volume')}
        </text>
      </svg>
      <div
        ref={containerRef}
        className={styles.chartViewport}
        style={{ cursor: isDragging ? 'grabbing' : 'grab' }}
        onPointerDown={handlePointerDown}
        onPointerLeave={clearHoverState}
        onScroll={(event) => {
          const node = event.currentTarget;
          const nextScrollLeft = node.scrollLeft;
          if (autoFollowReadyRef.current && nextScrollLeft < maxScrollLeft - 1) {
            setAutoFollowLatest(false);
          }
          setViewportScrollLeft(nextScrollLeft);
          clearHoverState();
        }}
      >
      <svg
        ref={svgRef}
        width={chartWidth}
        height="100%"
        viewBox={`0 0 ${chartWidth} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={t('dashboard.kline.chart.aria_label')}
        style={{ display: 'block', width: `${chartWidth}px` }}
        onPointerMove={handleHover}
      >
        <defs>
          <clipPath id={priceClipId}>
            <rect x={0} y={0} width={chartWidth} height={priceAreaHeight} />
          </clipPath>
          <clipPath id={volumeClipId}>
            <rect
              x={0}
              y={volumeTop}
              width={chartWidth}
              height={volumeHeight}
            />
          </clipPath>
        </defs>
        {/* 价格区域背景 */}
        <rect
          x={0}
          y={0}
          width={chartWidth}
          height={priceAreaHeight}
          fill="rgba(248, 250, 252, 0.5)"
          stroke="rgba(148, 163, 184, 0.2)"
        />
        
        {/* 成交量区域背景 */}
        <rect
          x={0}
          y={volumeTop}
          width={chartWidth}
          height={volumeHeight}
          fill="rgba(241, 245, 249, 0.5)"
          stroke="rgba(148, 163, 184, 0.2)"
        />
        {/* X轴区域背景 */}
        <rect
          x={0}
          y={xAxisTop}
          width={chartWidth}
          height={X_AXIS_HEIGHT}
          fill="#ffffff"
        />
        <line
          x1={0}
          x2={chartWidth}
          y1={xAxisTop}
          y2={xAxisTop}
          stroke="rgba(148, 163, 184, 0.34)"
          strokeWidth={1}
        />
        {priceTicks.map((price, index) => {
          const y = yForPrice(price);
          return (
            <line
              key={`grid-price-${index}`}
              x1={0}
              x2={chartWidth}
              y1={y}
              y2={y}
              stroke="rgba(148, 163, 184, 0.1)"
              strokeWidth={1}
            />
          );
        })}

        {/* X轴时间刻度 */}
        {timeTickEntries.map(({ bar, index }) => {
          const x = centerXForBar(index);
          const timeY = xAxisTop + 20;
          return (
            <g key={`time-${index}`}>
              <line
                x1={x}
                x2={x}
                y1={xAxisTop}
                y2={xAxisTop + 6}
                stroke="rgba(148, 163, 184, 0.6)"
                strokeWidth={1}
              />
              <text
                x={x}
                y={timeY}
                textAnchor="middle"
                fontSize={10}
                fill="rgba(71, 85, 105, 0.8)"
                fontFamily="monospace"
              >
                {formatTime(bar.timestamp, currentLocale, { dateOnly: isDailyInterval })}
              </text>
            </g>
          );
        })}

        {/* K线数据 */}
        <g clipPath={`url(#${priceClipId})`}>
        {visibleEntries.map(({ bar, index }) => {
          const x = xForBar(index);
          const open = bar.open ?? bar.close ?? 0;
          const close = bar.close ?? bar.open ?? 0;
          const high = bar.high ?? Math.max(open, close);
          const low = bar.low ?? Math.min(open, close);
          const yHigh = mapRange(high, paddedMin, paddedMax, priceHeight);
          const yLow = mapRange(low, paddedMin, paddedMax, priceHeight);
          const yOpen = mapRange(open, paddedMin, paddedMax, priceHeight);
          const yClose = mapRange(close, paddedMin, paddedMax, priceHeight);
          const positive = close >= open;
          const bodyHeight = Math.max(Math.abs(yClose - yOpen), 2);
          const bodyTop = clamp(
            Math.min(yOpen, yClose) + PRICE_AREA_PADDING,
            PRICE_AREA_PADDING,
            PRICE_AREA_PADDING + priceHeight - bodyHeight
          );
          const wickTop = clamp(yHigh + PRICE_AREA_PADDING, PRICE_AREA_PADDING, PRICE_AREA_PADDING + priceHeight);
          const wickBottom = clamp(yLow + PRICE_AREA_PADDING, PRICE_AREA_PADDING, PRICE_AREA_PADDING + priceHeight);

          return (
            <g key={bar.timestamp ?? index}>
              {/* 价格线 */}
              <line
                x1={x + candleWidth / 2}
                x2={x + candleWidth / 2}
                y1={wickTop}
                y2={wickBottom}
                stroke={positive ? POSITIVE_CANDLE_WICK : NEGATIVE_CANDLE_WICK}
                strokeWidth={1.2}
              />
              {/* 价格矩形 */}
              <rect
                x={x}
                y={bodyTop}
                width={candleWidth}
                height={bodyHeight}
                fill={positive ? POSITIVE_CANDLE_FILL : NEGATIVE_CANDLE_FILL}
                stroke={positive ? POSITIVE_CANDLE_COLOR : NEGATIVE_CANDLE_COLOR}
                strokeWidth={0.8}
                rx={1.6}
              />
              {/* 成交量柱 */}
            </g>
          );
        })}
        </g>
        <g clipPath={`url(#${volumeClipId})`}>
        {visibleEntries.map(({ bar, index }) => {
          const x = xForBar(index);
          const open = bar.open ?? bar.close ?? 0;
          const close = bar.close ?? bar.open ?? 0;
          const positive = close >= open;
          const volumeHeightScaled = volumeBarHeight(bar.volume, maxVolume, volumeHeight - 12);
          if (volumeHeightScaled === null) return null;
          const volumeY = volumeTop + (volumeHeight - volumeHeightScaled - 8);

          return (
            <rect
              key={`volume-${bar.timestamp ?? index}`}
              x={x}
              y={volumeY}
              width={candleWidth}
              height={volumeHeightScaled}
              fill={positive ? 'rgba(59, 130, 246, 0.45)' : 'rgba(236, 72, 153, 0.4)'}
            />
          );
        })}
        </g>

        {/* 交易标记 */}
        {visibleTradeMarkers.map((marker) => {
          const x = xForMarkerTimestamp(marker);
          const size = clamp(candleWidth * 0.6, 5, 12);
          const isBuy = marker.side === 'buy';
          const hasBarRangeWarning = marker.warning === 'execution_outside_bar_range';
          const markerColor = hasBarRangeWarning ? '#f59e0b' : isBuy ? '#23856e' : '#c65b66';
          const markerStroke = hasBarRangeWarning ? '#92400e' : isBuy ? '#064e3b' : '#7f1d1d';
          const anchorY = yForPrice(marker.price);
          const points = isBuy
            ? `${x},${anchorY} ${x - size},${anchorY + size * 1.65} ${x + size},${anchorY + size * 1.65}`
            : `${x},${anchorY} ${x - size},${anchorY - size * 1.65} ${x + size},${anchorY - size * 1.65}`;
          const label = labelForTradeMarker(marker);
          const labelY = clamp(
            isBuy ? anchorY + size * 1.05 : anchorY - size * 0.58,
            10,
            priceAreaHeight - 2
          );

          return (
            <g key={marker.id}>
              {hasBarRangeWarning ? (
                <title>{t('dashboard.kline.chart.execution_outside_range')}</title>
              ) : null}
              <polygon
                points={points}
                fill={markerColor}
                stroke={markerStroke}
                strokeWidth={0.8}
                className={styles.tradeMarker}
              />
              <text
                x={x}
                y={labelY}
                textAnchor="middle"
                fontSize={9}
                fontWeight={800}
                fill="#ffffff"
                stroke="rgba(15, 23, 42, 0.32)"
                strokeWidth={0.8}
                paintOrder="stroke fill"
                fontFamily="monospace"
                className={styles.tradeMarker}
              >
                {label}
              </text>
            </g>
          );
        })}

        {/* 价格和成交量区域分隔线 */}
        <line
          x1={0}
          x2={chartWidth}
          y1={volumeTop}
          y2={volumeTop}
          stroke="rgba(148, 163, 184, 0.4)"
          strokeWidth={1}
        />

        {hoverState && crosshairX !== null && crosshairY !== null ? (
          <g pointerEvents="none">
            <line
              x1={0}
              x2={chartWidth}
              y1={crosshairY}
              y2={crosshairY}
              stroke="rgba(15, 23, 42, 0.45)"
              strokeWidth={0.8}
              strokeDasharray="3 4"
            />
            <line
              x1={crosshairX}
              x2={crosshairX}
              y1={0}
              y2={xAxisTop}
              stroke="rgba(15, 23, 42, 0.45)"
              strokeWidth={0.8}
              strokeDasharray="3 4"
            />
            {hoveredTimeLabel && crosshairTimeLabelX !== null ? (
              <g>
                <rect
                  x={crosshairTimeLabelX}
                  y={crosshairTimeLabelY}
                  width={crosshairTimeLabelWidth}
                  height={CROSSHAIR_TIME_LABEL_HEIGHT}
                  rx={4}
                  fill="#ffffff"
                  stroke="rgba(15, 23, 42, 0.24)"
                />
                <text
                  x={crosshairTimeLabelX + crosshairTimeLabelWidth / 2}
                  y={crosshairTimeLabelY + 14}
                  textAnchor="middle"
                  fontSize={10}
                  fill="rgba(15, 23, 42, 0.88)"
                  fontFamily="monospace"
                  fontWeight={700}
                >
                  {hoveredTimeLabel}
                </text>
              </g>
            ) : null}
          </g>
        ) : null}

        {/* 覆盖层（水平线等） */}
        {normalizedOverlayLabelLayouts.map(({ overlay, y }) => (
          <g key={overlay.id}>
            <line
              x1={0}
              x2={chartWidth}
              y1={y}
              y2={y}
              stroke={overlay.color}
              strokeWidth={1.6}
              strokeDasharray={overlay.dashed ? '6 6' : undefined}
              opacity={overlay.dashed ? 0.85 : 1}
              cursor={overlay.draggable ? 'ns-resize' : 'default'}
              onPointerDown={handleOverlayPointerDown(overlay)}
            />
            {overlay.draggable ? (
              <circle
                cx={chartWidth - 12}
                cy={y}
                r={5.5}
                fill={overlay.color}
                opacity={0.85}
                onPointerDown={handleOverlayPointerDown(overlay)}
              />
            ) : null}
          </g>
        ))}
      </svg>
      </div>
      {normalizedOverlayLabelLayouts.length ? (
        <div className={styles.overlayLabels}>
          {normalizedOverlayLabelLayouts.map(({ overlay, top, width }) => (
            <div
              key={`overlay-label-${overlay.id}`}
              className={styles.overlayLabel}
              title={overlay.tooltip}
              aria-hidden={overlay.tooltip ? undefined : true}
              style={
                {
                  top: `${top}px`,
                  width: `${width}px`,
                  color: overlay.color,
                  borderColor: overlay.color,
                  pointerEvents: overlay.tooltip ? 'auto' : undefined
                } as CSSProperties
              }
            >
              {overlay.label}
            </div>
          ))}
        </div>
      ) : null}
      {hoveredBar && hoverState ? (
        <div className={styles.chartHoverBar} style={{ left: Y_AXIS_WIDTH + 8, top: 8 }}>
          <span>O</span>
          <strong style={{ color: hoveredColor }}>{formatPrice(hoveredOpen, currentLocale)}</strong>
          <span>H</span>
          <strong style={{ color: hoveredColor }}>{formatPrice(hoveredHigh, currentLocale)}</strong>
          <span>L</span>
          <strong style={{ color: hoveredColor }}>{formatPrice(hoveredLow, currentLocale)}</strong>
          <span>C</span>
          <strong style={{ color: hoveredColor }}>{formatPrice(hoveredClose, currentLocale)}</strong>
          <strong style={{ color: hoveredColor }}>
            {formatSignedPrice(hoveredDelta, currentLocale)} ({formatSignedPrice(hoveredDeltaPercent, currentLocale)}%)
          </strong>
          <span>Vol</span>
          <strong style={{ color: hoveredColor }}>{chartVolume(hoveredBar.volume) === null ? '—' : formatVolumeCompact(hoveredBar.volume!, currentLocale)}</strong>
        </div>
      ) : null}
    </div>
  );
}

export default CandlestickChart;



import type { ResinBars, ResinViz } from '@nullarch/resin-lightweight-charts';
import type {
  IndicatorCandleSpec,
  IndicatorMarkerSpec,
  IndicatorRenderSpec
} from '../../render-spec/types';

const FALLBACK_COLOR = '#2563eb';

const plotStyle = (style: string): 'line' | 'area' | 'histogram' | 'circles' =>
  style === 'area' || style === 'areabr'
    ? 'area'
    : ['histogram', 'columns'].includes(style)
      ? 'histogram'
      : style === 'circles' ? 'circles' : 'line';

const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const paneFor = (overlay: boolean, forceOverlay: boolean): number =>
  overlay || forceOverlay ? 0 : 1;

const markerShape = (style: string): IndicatorMarkerSpec['shape'] => {
  if (['arrowup', 'triangleup', 'labelup'].includes(style)) return 'arrowUp';
  if (['arrowdown', 'triangledown', 'labeldown'].includes(style)) return 'arrowDown';
  if (style === 'circle') return 'circle';
  return 'square';
};

const markerPosition = (location: string): IndicatorMarkerSpec['position'] => {
  if (location === 'belowbar' || location === 'bottom') return 'belowBar';
  if (location === 'absolute') return 'atPriceMiddle';
  return 'aboveBar';
};

const markerSize = (size: string): number => ({
  tiny: 0.6,
  small: 0.8,
  auto: 1,
  normal: 1,
  large: 1.5,
  huge: 2
})[size] ?? 1;

const candleSpec = (
  id: string,
  pane: number,
  candle: ResinViz['candles'][number],
  times: number[]
): IndicatorCandleSpec => ({
  id,
  pane,
  points: times.map((time, index) => ({
    time,
    open: finite(candle.open[index]),
    high: finite(candle.high[index]),
    low: finite(candle.low[index]),
    close: finite(candle.close[index]),
    ...(candle.colors?.[index] ?? candle.color ? { color: candle.colors?.[index] ?? candle.color ?? undefined } : {}),
    ...(candle.wickcolor ? { wickColor: candle.wickcolor } : {}),
    ...(candle.bordercolor ? { borderColor: candle.bordercolor } : {})
  }))
});

export const resinToIndicatorRenderSpec = (args: {
  indicatorId: string;
  title: string;
  runtimeVersion: string;
  dataRevision: string;
  viz: ResinViz;
  bars: ResinBars;
}): IndicatorRenderSpec => {
  const times = Array.from({ length: args.bars.close.length }, (_, index) =>
    Math.floor(Number(args.bars.time?.[index] ?? Date.UTC(2020, 0, 1) + index * 86_400_000) / 1000)
  );
  const defaultPane = args.viz.overlay ? 0 : 1;
  const markers: IndicatorMarkerSpec[] = [];

  args.viz.shapes.forEach((shape, shapeIndex) => {
    shape.condition.forEach((enabled, sourceIndex) => {
      const targetIndex = sourceIndex + shape.offset;
      const time = times[targetIndex];
      const absolute = shape.location === 'absolute';
      const price = finite(enabled);
      if (time === undefined || (absolute ? price == null : !enabled)) return;
      markers.push({
        id: `${args.indicatorId}:shape:${shapeIndex}:${sourceIndex}`,
        pane: paneFor(args.viz.overlay, shape.forceOverlay),
        time,
        position: markerPosition(shape.location),
        ...(absolute ? { price: price! } : {}),
        shape: markerShape(shape.style),
        color: shape.colors?.[sourceIndex] ?? shape.color ?? FALLBACK_COLOR,
        ...(shape.text ? { text: shape.text } : {}),
        size: markerSize(shape.size)
      });
    });
  });

  args.viz.chars.forEach((char, charIndex) => {
    char.condition.forEach((enabled, sourceIndex) => {
      const targetIndex = sourceIndex + char.offset;
      const time = times[targetIndex];
      const absolute = char.location === 'absolute';
      const price = finite(enabled);
      if (time === undefined || (absolute ? price == null : !enabled)) return;
      markers.push({
        id: `${args.indicatorId}:char:${charIndex}:${sourceIndex}`,
        pane: paneFor(args.viz.overlay, char.forceOverlay),
        time,
        position: markerPosition(char.location),
        ...(absolute ? { price: price! } : {}),
        shape: 'circle',
        color: char.colors?.[sourceIndex] ?? char.color ?? FALLBACK_COLOR,
        text: char.text ? `${char.char} ${char.text}` : char.char,
        size: Math.min(markerSize(char.size), 0.6)
      });
    });
  });

  args.viz.arrows.forEach((arrow, arrowIndex) => {
    arrow.values.forEach((rawValue, sourceIndex) => {
      const value = finite(rawValue);
      const targetIndex = sourceIndex + arrow.offset;
      const time = times[targetIndex];
      if (value === null || value === 0 || time === undefined) return;
      const up = value > 0;
      markers.push({
        id: `${args.indicatorId}:arrow:${arrowIndex}:${sourceIndex}`,
        pane: paneFor(args.viz.overlay, arrow.forceOverlay),
        time,
        position: up ? 'belowBar' : 'aboveBar',
        shape: up ? 'arrowUp' : 'arrowDown',
        color: (up ? arrow.colorup : arrow.colordown) ?? (up ? '#16a34a' : '#dc2626')
      });
    });
  });

  const candles: IndicatorCandleSpec[] = [
    ...args.viz.candles.map((candle, index) => candleSpec(
      `${args.indicatorId}:candle:${index}`,
      paneFor(args.viz.overlay, candle.forceOverlay),
      candle,
      times
    )),
    ...args.viz.plotbars.map((candle, index) => candleSpec(
      `${args.indicatorId}:bar:${index}`,
      paneFor(args.viz.overlay, candle.forceOverlay),
      candle,
      times
    ))
  ];

  const plots = args.viz.plots.map((plot, plotIndex) => {
    const points = times.map((time) => ({ time, value: null as number | null }));
    plot.values.forEach((rawValue, sourceIndex) => {
      const targetIndex = sourceIndex + plot.offset;
      if (!points[targetIndex]) return;
      const color = plot.colors?.[sourceIndex];
      points[targetIndex] = {
        time: times[targetIndex]!,
        value: finite(rawValue),
        ...(color ? { color } : {})
      };
    });
    return {
      id: `${args.indicatorId}:plot:${plotIndex}`,
      title: plot.title,
      pane: paneFor(args.viz.overlay, plot.forceOverlay),
      style: plotStyle(plot.style),
      color: plot.color ?? plot.colors?.find((color): color is string => color != null) ?? FALLBACK_COLOR,
      lineWidth: Math.max(1, Math.min(4, plot.linewidth)),
      points
    };
  });

  const barColors = times.map((): string | null => null);
  for (const entry of args.viz.barcolors) {
    times.forEach((_, sourceIndex) => {
      const targetIndex = sourceIndex + entry.offset;
      if (targetIndex < 0 || targetIndex >= barColors.length) return;
      barColors[targetIndex] = entry.colors?.[sourceIndex] ?? entry.color ?? barColors[targetIndex];
    });
  }

  const usesSecondaryPane = plots.some((plot) => plot.pane > 0) ||
    candles.some((candle) => candle.pane > 0) || markers.some((marker) => marker.pane > 0) ||
    (args.viz.hlines.length > 0 && defaultPane > 0);
  const unsupported = [
    ...([...args.viz.shapes, ...args.viz.chars].some((item) => item.location === 'absolute' && item.condition.some((value) => typeof value === 'boolean')) ? ['Resin absolute shape coordinates (runtime only exposes boolean conditions)'] : []),
    ...(args.viz.bgcolors.length ? ['bgcolor'] : []),
    ...(args.viz.fills.length ? ['fill'] : [])
  ];

  return {
    schemaVersion: 1,
    indicatorId: args.indicatorId,
    runtime: { id: 'resin', version: args.runtimeVersion },
    title: args.title,
    overlay: args.viz.overlay,
    dataRevision: args.dataRevision,
    panes: [
      { id: 'main', index: 0, title: 'Price' },
      ...(usesSecondaryPane ? [{ id: `${args.indicatorId}:pane:1`, index: 1, title: args.title }] : [])
    ],
    plots,
    candles,
    horizontalLines: args.viz.hlines.flatMap((line, index) => line.price == null ? [] : [{
      id: `${args.indicatorId}:hline:${index}`,
      pane: defaultPane,
      price: line.price,
      color: line.color ?? '#787b86',
      title: line.title ?? '',
      lineWidth: Math.max(1, Math.min(4, line.linewidth))
    }]),
    markers,
    drawingLines: [],
    drawingBoxes: [],
    drawingLabels: [],
    tables: [],
    barColors,
    diagnostics: {
      warnings: unsupported.map((feature) => `${feature} is not rendered by the current chart adapter`),
      unsupported
    }
  };
};

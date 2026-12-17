import {
  AreaSeries,
  CandlestickSeries,
  createSeriesMarkers,
  createTextWatermark,
  HistogramSeries,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type IPriceLine,
  type SeriesDataItemTypeMap,
  type ISeriesMarkersPluginApi,
  type ITextWatermarkPluginApi,
  type SeriesMarker,
  type SeriesType,
  type Time,
  type UTCTimestamp
} from 'lightweight-charts';
import type { IndicatorRenderSpec } from '../../render-spec/types';
import { PineDrawingPrimitive } from './PineDrawingPrimitive';
import { syncSeriesData } from './updateSeriesData';

export interface IndicatorRenderHandle {
  /** Returns false without mutation if this layer needs a structural rebuild. */
  update(spec: IndicatorRenderSpec): boolean;
  remove(): void;
}

const groupMarkers = (spec: IndicatorRenderSpec) => {
  const groups = new Map<string, typeof spec.markers>();
  for (const marker of spec.markers) {
    if (marker.position === 'atPriceMiddle' && !Number.isFinite(marker.price)) continue;
    const key = `${marker.pane}:${marker.position === 'atPriceMiddle' ? 'absolute' : 'relative'}`;
    const entries = groups.get(key) ?? [];
    entries.push(marker);
    groups.set(key, entries);
  }
  return groups;
};
const drawingPanes = (spec: IndicatorRenderSpec) => [...new Set([
  ...spec.drawingLines.map(item => item.pane), ...spec.drawingBoxes.map(item => item.pane),
  ...spec.drawingLabels.map(item => item.pane)
])].sort((a, b) => a - b);
const structure = (spec: IndicatorRenderSpec) => JSON.stringify([
  spec.panes.map(pane => pane.index),
  spec.plots.map(plot => [plot.id, plot.pane, plot.style]),
  spec.candles.map(candle => [candle.id, candle.pane]),
  spec.horizontalLines.map(line => [line.id, line.pane]),
  [...groupMarkers(spec).keys()].sort(), drawingPanes(spec)
]);
const hostTimes = (spec: IndicatorRenderSpec, pane: number) => [...new Set([
  ...spec.markers.filter(item => item.pane === pane).map(item => item.time),
  ...spec.drawingLines.filter(item => item.pane === pane).flatMap(item => [item.time1, item.time2]),
  ...spec.drawingBoxes.filter(item => item.pane === pane).flatMap(item => [item.left, item.right]),
  ...spec.drawingLabels.filter(item => item.pane === pane).map(item => item.time)
])].sort((a, b) => a - b).map(time => ({ time: time as UTCTimestamp }));

export class LightweightChartsIndicatorRenderer {
  constructor(
    private readonly secondaryPaneOffset = 0,
    private readonly mainSeries: ISeriesApi<SeriesType> | null = null
  ) {}

  private chartPane(specPane: number): number {
    return specPane === 0 ? 0 : specPane + this.secondaryPaneOffset;
  }

  apply(chart: IChartApi, spec: IndicatorRenderSpec): IndicatorRenderHandle {
    const signature = structure(spec);
    let removed = false;
    const updaters: Array<(next: IndicatorRenderSpec) => void> = [];
    const priceLines: Array<{ host: ISeriesApi<SeriesType>; line: IPriceLine }> = [];
    const bindData = (item: ISeriesApi<SeriesType>, select: (next: IndicatorRenderSpec) => SeriesDataItemTypeMap<Time>[SeriesType][]) => {
      let previous: SeriesDataItemTypeMap<Time>[SeriesType][] | undefined;
      const update = (next: IndicatorRenderSpec) => { previous = syncSeriesData(item, select(next), previous); };
      update(spec);
      updaters.push(update);
    };
    const bindOptions = (select: (next: IndicatorRenderSpec) => object, apply: (options: object) => void) => {
      let previous = JSON.stringify(select(spec));
      updaters.push(next => {
        const options = select(next);
        const serialized = JSON.stringify(options);
        if (serialized !== previous) { apply(options); previous = serialized; }
      });
    };
    const series: ISeriesApi<SeriesType>[] = [];
    const markerPlugins: ISeriesMarkersPluginApi<Time>[] = [];
    const paneTitles: ITextWatermarkPluginApi<Time>[] = [];
    const drawingPrimitives: Array<{ host: ISeriesApi<SeriesType>; primitive: PineDrawingPrimitive }> = [];
    const paneHosts = new Map<number, ISeriesApi<SeriesType>>();
    if (this.mainSeries) paneHosts.set(0, this.mainSeries);

    for (const [index, plot] of spec.plots.entries()) {
      const chartPane = this.chartPane(plot.pane);
      const definition = plot.style === 'area' ? AreaSeries : plot.style === 'histogram' ? HistogramSeries : LineSeries;
      const options = (next: IndicatorRenderSpec) => {
        const plot = next.plots[index];
        return plot.style === 'area' ? { lineColor: plot.color }
          : { color: plot.color, lineWidth: plot.lineWidth as 1 | 2 | 3 | 4,
            ...(plot.style === 'circles' ? { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: plot.lineWidth + 1 } : {}) };
      };
      const item = chart.addSeries(definition, options(spec), chartPane);
      bindOptions(options, value => item.applyOptions(value));
      bindData(item, next => next.plots[index].points.map((point) => point.value == null
        ? { time: point.time as UTCTimestamp }
        : { time: point.time as UTCTimestamp, value: point.value, ...(point.color ? { color: point.color } : {}) }));
      series.push(item);
      if (!paneHosts.has(chartPane)) paneHosts.set(chartPane, item);
    }

    for (const [index, candle] of spec.candles.entries()) {
      const chartPane = this.chartPane(candle.pane);
      const item = chart.addSeries(CandlestickSeries, {}, chartPane);
      bindData(item, next => next.candles[index].points.map((point) => {
        if ([point.open, point.high, point.low, point.close].some((value) => value == null)) {
          return { time: point.time as UTCTimestamp };
        }
        return {
          time: point.time as UTCTimestamp,
          open: point.open!, high: point.high!, low: point.low!, close: point.close!,
          ...(point.color ? { color: point.color } : {}),
          ...(point.wickColor ? { wickColor: point.wickColor } : {}),
          ...(point.borderColor ? { borderColor: point.borderColor } : {})
        };
      }));
      series.push(item);
      if (!paneHosts.has(chartPane)) paneHosts.set(chartPane, item);
    }

    const ensureHost = (pane: number): ISeriesApi<SeriesType> => {
      const existing = paneHosts.get(pane) ?? (pane === 0 ? this.mainSeries : null);
      if (existing) return existing;
      const host = chart.addSeries(LineSeries, {
        color: 'rgba(0,0,0,0)',
        lineVisible: false,
        priceLineVisible: false,
        lastValueVisible: false
      }, pane);
      const specPane = pane === 0 ? 0 : pane - this.secondaryPaneOffset;
      bindData(host, next => hostTimes(next, specPane));
      series.push(host);
      paneHosts.set(pane, host);
      return host;
    };

    // Lightweight Charts only creates a pane when it owns a series there. Keep
    // an explicit (invisible) host for declared panes even when a backend
    // series is temporarily empty (for example CVD before the first DOM tick),
    // so the user still sees the separate panel and its status can be shown.
    for (const [index, pane] of spec.panes.entries()) {
      const chartPane = this.chartPane(pane.index);
      if (chartPane === 0) continue;
      ensureHost(chartPane);
      const options = (next: IndicatorRenderSpec) => ({
        lines: [{ text: next.panes[index].title, color: '#475569', fontSize: 12, fontStyle: '600', lineHeight: 20 }]
      });
      const title = createTextWatermark(chart.panes()[chartPane], {
        horzAlign: 'left', vertAlign: 'top', ...options(spec)
      });
      paneTitles.push(title);
      bindOptions(options, value => title.applyOptions(value));
    }

    for (const [index, line] of spec.horizontalLines.entries()) {
      const host = ensureHost(this.chartPane(line.pane));
      const options = (next: IndicatorRenderSpec) => {
        const line = next.horizontalLines[index];
        return { price: line.price, color: line.color, title: line.title, lineWidth: line.lineWidth as 1 | 2 | 3 | 4 };
      };
      const priceLine = host.createPriceLine(options(spec));
      priceLines.push({ host, line: priceLine });
      bindOptions(options, value => priceLine.applyOptions(value));
    }

    const markersByPane = groupMarkers(spec);
    for (const [key, markers] of markersByPane) {
      const pane = this.chartPane(markers[0].pane);
      const absolute = markers[0].position === 'atPriceMiddle';
      // Absolute shapes must not depend on another plot having a non-gap bar
      // at this time. A real (invisible) value host also preserves zero/negative y.
      const host = absolute ? chart.addSeries(CandlestickSeries, {
        upColor: 'transparent', downColor: 'transparent', borderVisible: false, wickVisible: false,
        priceLineVisible: false, lastValueVisible: false
      }, pane) : ensureHost(pane);
      if (absolute) {
        bindData(host, next => {
          const points = new Map<number, number[]>();
          groupMarkers(next).get(key)!.forEach((marker) => points.set(marker.time, [...(points.get(marker.time) ?? []), marker.price!]));
          return [...points].sort(([a], [b]) => a - b).map(([time, values]) => ({
            time: time as UTCTimestamp, open: values[0], close: values[0], high: Math.max(...values), low: Math.min(...values)
          }));
        });
        series.push(host);
      }
      const markerData = (next: IndicatorRenderSpec) => [...groupMarkers(next).get(key)!].sort((a, b) => a.time - b.time).map((marker): SeriesMarker<Time> => ({
        time: marker.time as UTCTimestamp,
        ...(marker.position === 'atPriceMiddle' ? { position: marker.position, price: marker.price! } : { position: marker.position }),
        shape: marker.shape,
        color: marker.color,
        ...(marker.text ? { text: marker.text } : {}),
        ...(marker.size ? { size: marker.size } : {})
      }));
      const plugin = createSeriesMarkers(host, markerData(spec));
      let previousMarkers = JSON.stringify(markerData(spec));
      updaters.push(next => {
        const data = markerData(next);
        const serialized = JSON.stringify(data);
        if (serialized !== previousMarkers) { plugin.setMarkers(data); previousMarkers = serialized; }
      });
      markerPlugins.push(plugin);
    }

    for (const specPane of drawingPanes(spec)) {
      const pane = this.chartPane(specPane);
      const host = ensureHost(pane);
      const primitive = new PineDrawingPrimitive(
        chart,
        host,
        spec.drawingLines.filter((item) => item.pane === specPane),
        spec.drawingBoxes.filter((item) => item.pane === specPane),
        spec.drawingLabels.filter((item) => item.pane === specPane)
      );
      host.attachPrimitive(primitive);
      updaters.push(next => primitive.update(
        next.drawingLines.filter(item => item.pane === specPane),
        next.drawingBoxes.filter(item => item.pane === specPane),
        next.drawingLabels.filter(item => item.pane === specPane)
      ));
      drawingPrimitives.push({ host, primitive });
    }

    return {
      update: next => {
        if (removed || structure(next) !== signature) return false;
        for (const update of updaters) update(next);
        return true;
      },
      remove: () => {
        if (removed) return;
        removed = true;
        for (const { host, line } of priceLines) host.removePriceLine(line);
        for (const plugin of markerPlugins) plugin.detach();
        for (const { host, primitive } of drawingPrimitives) host.detachPrimitive(primitive);
        for (const title of paneTitles) title.detach();
        for (const item of series) chart.removeSeries(item);
      }
    };
  }
}


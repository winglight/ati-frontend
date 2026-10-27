import {
  AreaSeries,
  CandlestickSeries,
  createSeriesMarkers,
  HistogramSeries,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type SeriesType,
  type Time,
  type UTCTimestamp
} from 'lightweight-charts';
import type { IndicatorRenderSpec } from '../../render-spec/types';
import { PineDrawingPrimitive } from './PineDrawingPrimitive';

export interface IndicatorRenderHandle { remove(): void }

export class LightweightChartsIndicatorRenderer {
  constructor(
    private readonly secondaryPaneOffset = 0,
    private readonly mainSeries: ISeriesApi<SeriesType> | null = null
  ) {}

  private chartPane(specPane: number): number {
    return specPane === 0 ? 0 : specPane + this.secondaryPaneOffset;
  }

  apply(chart: IChartApi, spec: IndicatorRenderSpec): IndicatorRenderHandle {
    const series: ISeriesApi<SeriesType>[] = [];
    const markerPlugins: ISeriesMarkersPluginApi<Time>[] = [];
    const drawingPrimitives: Array<{ host: ISeriesApi<SeriesType>; primitive: PineDrawingPrimitive }> = [];
    const paneHosts = new Map<number, ISeriesApi<SeriesType>>();
    if (this.mainSeries) paneHosts.set(0, this.mainSeries);

    for (const plot of spec.plots) {
      const chartPane = this.chartPane(plot.pane);
      const definition = plot.style === 'area' ? AreaSeries : plot.style === 'histogram' ? HistogramSeries : LineSeries;
      const item = chart.addSeries(definition, plot.style === 'area'
        ? { lineColor: plot.color }
        : { color: plot.color, lineWidth: plot.lineWidth as 1 | 2 | 3 | 4,
          ...(plot.style === 'circles' ? { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: plot.lineWidth + 1 } : {}) }, chartPane);
      item.setData(plot.points.map((point) => point.value == null
        ? { time: point.time as UTCTimestamp }
        : { time: point.time as UTCTimestamp, value: point.value, ...(point.color ? { color: point.color } : {}) }));
      series.push(item);
      if (!paneHosts.has(chartPane)) paneHosts.set(chartPane, item);
    }

    for (const candle of spec.candles) {
      const chartPane = this.chartPane(candle.pane);
      const item = chart.addSeries(CandlestickSeries, {}, chartPane);
      item.setData(candle.points.map((point) => {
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

    const ensureHost = (pane: number, times: number[]): ISeriesApi<SeriesType> => {
      const existing = paneHosts.get(pane) ?? (pane === 0 ? this.mainSeries : null);
      if (existing) return existing;
      const host = chart.addSeries(LineSeries, {
        color: 'rgba(0,0,0,0)',
        lineVisible: false,
        priceLineVisible: false,
        lastValueVisible: false
      }, pane);
      host.setData(times.map((time) => ({ time: time as UTCTimestamp })));
      series.push(host);
      paneHosts.set(pane, host);
      return host;
    };

    // Lightweight Charts only creates a pane when it owns a series there. Keep
    // an explicit (invisible) host for declared panes even when a backend
    // series is temporarily empty (for example CVD before the first DOM tick),
    // so the user still sees the separate panel and its status can be shown.
    for (const pane of spec.panes) {
      const chartPane = this.chartPane(pane.index);
      if (chartPane > 0) ensureHost(chartPane, []);
    }

    for (const line of spec.horizontalLines) {
      const pane = this.chartPane(line.pane);
      ensureHost(pane, []).createPriceLine({
        price: line.price,
        color: line.color,
        title: line.title,
        lineWidth: line.lineWidth as 1 | 2 | 3 | 4
      });
    }

    const markersByPane = new Map<string, typeof spec.markers>();
    for (const marker of spec.markers) {
      const pane = this.chartPane(marker.pane);
      if (marker.position === 'atPriceMiddle' && !Number.isFinite(marker.price)) continue;
      const key = `${pane}:${marker.position === 'atPriceMiddle' ? 'absolute' : 'relative'}`;
      const entries = markersByPane.get(key) ?? [];
      entries.push(marker);
      markersByPane.set(key, entries);
    }
    for (const markers of markersByPane.values()) {
      const pane = this.chartPane(markers[0].pane);
      const absolute = markers[0].position === 'atPriceMiddle';
      // Absolute shapes must not depend on another plot having a non-gap bar
      // at this time. A real (invisible) value host also preserves zero/negative y.
      const host = absolute ? chart.addSeries(CandlestickSeries, {
        upColor: 'transparent', downColor: 'transparent', borderVisible: false, wickVisible: false,
        priceLineVisible: false, lastValueVisible: false
      }, pane) : ensureHost(pane, markers.map((marker) => marker.time));
      if (absolute) {
        const points = new Map<number, number[]>();
        markers.forEach((marker) => points.set(marker.time, [...(points.get(marker.time) ?? []), marker.price!]));
        host.setData([...points].sort(([a], [b]) => a - b).map(([time, values]) => ({
          time: time as UTCTimestamp, open: values[0], close: values[0], high: Math.max(...values), low: Math.min(...values)
        })));
        series.push(host);
      }
      const plugin = createSeriesMarkers(host, [...markers].sort((a, b) => a.time - b.time).map((marker): SeriesMarker<Time> => ({
        time: marker.time as UTCTimestamp,
        ...(marker.position === 'atPriceMiddle' ? { position: marker.position, price: marker.price! } : { position: marker.position }),
        shape: marker.shape,
        color: marker.color,
        ...(marker.text ? { text: marker.text } : {}),
        ...(marker.size ? { size: marker.size } : {})
      })));
      markerPlugins.push(plugin);
    }

    const drawingPanes = new Set([
      ...spec.drawingLines.map((item) => item.pane),
      ...spec.drawingBoxes.map((item) => item.pane),
      ...spec.drawingLabels.map((item) => item.pane)
    ]);
    for (const specPane of drawingPanes) {
      const pane = this.chartPane(specPane);
      const times = [
        ...spec.drawingLines.filter((item) => item.pane === specPane).flatMap((item) => [item.time1, item.time2]),
        ...spec.drawingBoxes.filter((item) => item.pane === specPane).flatMap((item) => [item.left, item.right]),
        ...spec.drawingLabels.filter((item) => item.pane === specPane).map((item) => item.time)
      ];
      const host = ensureHost(pane, times);
      const primitive = new PineDrawingPrimitive(
        chart,
        host,
        spec.drawingLines.filter((item) => item.pane === specPane),
        spec.drawingBoxes.filter((item) => item.pane === specPane),
        spec.drawingLabels.filter((item) => item.pane === specPane)
      );
      host.attachPrimitive(primitive);
      drawingPrimitives.push({ host, primitive });
    }

    return {
      remove: () => {
        for (const plugin of markerPlugins) plugin.detach();
        for (const { host, primitive } of drawingPrimitives) host.detachPrimitive(primitive);
        for (const item of series) chart.removeSeries(item);
      }
    };
  }
}

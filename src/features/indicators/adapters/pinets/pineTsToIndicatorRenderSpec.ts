import type {
  IndicatorCandleSpec,
  IndicatorDrawingBoxSpec,
  IndicatorDrawingLabelSpec,
  IndicatorDrawingLineSpec,
  IndicatorMarkerSpec,
  IndicatorPlotSpec,
  IndicatorRenderSpec,
  IndicatorTableSpec
} from '../../render-spec/types';
import type { PineTsPlotOutput, PineTsRunOutput } from '../../pinets/types';

const FALLBACK_COLOR = '#2563eb';
const asString = (value: unknown): string | null => typeof value === 'string' && value ? value : null;
const asNumber = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
const seconds = (value: number): number => Math.floor(value > 10_000_000_000 ? value / 1000 : value);
const optionsFor = (plot: PineTsPlotOutput, point?: { options?: Record<string, unknown> }): Record<string, unknown> => ({
  ...(plot.options ?? {}),
  ...(point?.options ?? {})
});
const paneFor = (overlay: boolean, options: Record<string, unknown>): number =>
  overlay || options.overlay === true || options.force_overlay === true ? 0 : 1;
const plotStyle = (style: string): IndicatorPlotSpec['style'] =>
  style.includes('histogram') || style.includes('columns') ? 'histogram' : style.includes('area') ? 'area' : style.includes('circles') ? 'circles' : 'line';
const markerShape = (shape: string): IndicatorMarkerSpec['shape'] => {
  if (shape.includes('arrow_up') || shape.includes('triangle_up') || shape.includes('label_up')) return 'arrowUp';
  if (shape.includes('arrow_down') || shape.includes('triangle_down') || shape.includes('label_down')) return 'arrowDown';
  if (shape.includes('circle')) return 'circle';
  return 'square';
};
const markerPosition = (location: string): IndicatorMarkerSpec['position'] => {
  if (location.toLowerCase().includes('below') || location.toLowerCase() === 'bottom') return 'belowBar';
  if (location.toLowerCase().includes('absolute')) return 'atPriceMiddle';
  return 'aboveBar';
};
const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const drawingObjects = (plot: PineTsPlotOutput): Record<string, unknown>[] => {
  const byId = new Map<string, Record<string, unknown>>();
  plot.data.forEach((point) => {
    if (!Array.isArray(point.value)) return;
    point.value.forEach((value, index) => {
      const object = asRecord(value);
      if (!object) return;
      const id = String(object.id ?? index);
      if (object._deleted === true) byId.delete(id);
      else byId.set(id, object);
    });
  });
  return [...byId.values()];
};
const drawingTime = (raw: unknown, xloc: unknown, times: number[]): number | null => {
  const value = asNumber(raw);
  if (value == null) return null;
  if (String(xloc).toLowerCase().includes('time') || String(xloc).toLowerCase() === 'bt') return seconds(value);
  const index = Math.round(value);
  const direct = times[index];
  if (direct !== undefined) return direct;
  if (!times.length) return null;
  const interval = times.length > 1 ? Math.max(1, times[times.length - 1]! - times[times.length - 2]!) : 60;
  return index < 0 ? times[0]! + index * interval : times[times.length - 1]! + (index - times.length + 1) * interval;
};
const lineStyle = (value: unknown): IndicatorDrawingLineSpec['style'] => {
  const style = String(value).toLowerCase();
  return style.includes('dash') ? 'dashed' : style.includes('dot') ? 'dotted' : 'solid';
};
const extendStyle = (value: unknown): IndicatorDrawingLineSpec['extend'] => {
  const extend = String(value).toLowerCase();
  if (extend.includes('both')) return 'both';
  if (extend.includes('left')) return 'left';
  if (extend.includes('right')) return 'right';
  return 'none';
};
const tablePosition = (value: unknown): IndicatorTableSpec['position'] => {
  const position = String(value).toLowerCase();
  const allowed: IndicatorTableSpec['position'][] = [
    'top_left', 'top_center', 'top_right', 'middle_left', 'middle_center', 'middle_right', 'bottom_left', 'bottom_center', 'bottom_right'
  ];
  return allowed.includes(position as IndicatorTableSpec['position']) ? position as IndicatorTableSpec['position'] : 'top_right';
};
const tableSpec = (indicatorId: string, object: Record<string, unknown>, index: number): IndicatorTableSpec => {
  const columns = Math.max(1, Math.trunc(asNumber(object.columns) ?? 1));
  const rows = Math.max(1, Math.trunc(asNumber(object.rows) ?? 1));
  const sourceRows = Array.isArray(object.cells) ? object.cells : [];
  const mergeRegions = (Array.isArray(object.merges) ? object.merges : []).flatMap((value) => {
    const region = asRecord(value);
    if (!region) return [];
    const startCol = Math.trunc(asNumber(region.startCol) ?? -1);
    const startRow = Math.trunc(asNumber(region.startRow) ?? -1);
    const endCol = Math.trunc(asNumber(region.endCol) ?? -1);
    const endRow = Math.trunc(asNumber(region.endRow) ?? -1);
    return startCol >= 0 && startRow >= 0 && endCol >= startCol && endRow >= startRow
      ? [{ startCol, startRow, endCol, endRow }]
      : [];
  });
  return {
    id: `${indicatorId}:table:${String(object.id ?? index)}`,
    position: tablePosition(object.position),
    columns,
    rows,
    backgroundColor: asString(object.bgcolor) ?? 'transparent',
    frameColor: asString(object.frame_color) ?? 'transparent',
    frameWidth: Math.max(0, Math.min(8, asNumber(object.frame_width) ?? 0)),
    borderColor: asString(object.border_color) ?? 'transparent',
    borderWidth: Math.max(0, Math.min(8, asNumber(object.border_width) ?? 0)),
    cells: Array.from({ length: rows }, (_, rowIndex) => {
      const sourceRow = Array.isArray(sourceRows[rowIndex]) ? sourceRows[rowIndex] as unknown[] : [];
      return Array.from({ length: columns }, (_, columnIndex) => {
        const cell = asRecord(sourceRow[columnIndex]) ?? {};
        const merge = mergeRegions.find((region) => columnIndex >= region.startCol && columnIndex <= region.endCol && rowIndex >= region.startRow && rowIndex <= region.endRow);
        const isMergeParent = !merge || (columnIndex === merge.startCol && rowIndex === merge.startRow);
        const horizontal = String(cell.text_halign).toLowerCase();
        const vertical = String(cell.text_valign).toLowerCase();
        return {
          text: String(cell.text ?? ''),
          textColor: asString(cell.text_color) ?? '#0f172a',
          backgroundColor: asString(cell.bgcolor) ?? 'transparent',
          horizontalAlign: horizontal === 'left' || horizontal === 'right' ? horizontal : 'center',
          verticalAlign: vertical === 'top' || vertical === 'bottom' ? vertical : 'middle',
          textSize: typeof cell.text_size === 'number' || typeof cell.text_size === 'string' ? cell.text_size : 'normal',
          fontFamily: String(cell.text_font_family ?? 'default'),
          tooltip: String(cell.tooltip ?? ''),
          width: Math.max(0, asNumber(cell.width) ?? 0),
          height: Math.max(0, asNumber(cell.height) ?? 0),
          colSpan: isMergeParent && merge ? merge.endCol - merge.startCol + 1 : 1,
          rowSpan: isMergeParent && merge ? merge.endRow - merge.startRow + 1 : 1,
          hidden: !isMergeParent
        };
      });
    })
  };
};

export const pineTsToIndicatorRenderSpec = (args: {
  indicatorId: string;
  runtimeVersion: string;
  dataRevision: string;
  output: PineTsRunOutput;
}): IndicatorRenderSpec => {
  const plots: IndicatorPlotSpec[] = [];
  const candles: IndicatorCandleSpec[] = [];
  const markers: IndicatorMarkerSpec[] = [];
  const horizontalLines: IndicatorRenderSpec['horizontalLines'] = [];
  const drawingLines: IndicatorDrawingLineSpec[] = [];
  const drawingBoxes: IndicatorDrawingBoxSpec[] = [];
  const drawingLabels: IndicatorDrawingLabelSpec[] = [];
  const tables: IndicatorTableSpec[] = [];
  const barColorByTime = new Map<number, string>();
  const unsupported = new Set<string>();
  const drawingTimes = args.output.times ?? [];

  Object.entries(args.output.plots).forEach(([key, plot], plotIndex) => {
    const baseOptions = plot.options ?? {};
    const style = String(baseOptions.style ?? 'line').toLowerCase();
    if (key.startsWith('__')) {
      const objects = drawingObjects(plot);
      if (!objects.length) return;
      if (style === 'drawing_line') {
        objects.forEach((object, index) => {
          const time1 = drawingTime(object.x1, object.xloc, drawingTimes);
          const time2 = drawingTime(object.x2, object.xloc, drawingTimes);
          const price1 = asNumber(object.y1);
          const price2 = asNumber(object.y2);
          if (time1 == null || time2 == null || price1 == null || price2 == null) return;
          drawingLines.push({
            id: `${args.indicatorId}:line:${String(object.id ?? index)}`,
            pane: paneFor(args.output.overlay, object), time1, price1, time2, price2,
            color: asString(object.color) ?? FALLBACK_COLOR,
            width: Math.max(1, Math.min(4, asNumber(object.width) ?? 1)),
            style: lineStyle(object.style), extend: extendStyle(object.extend)
          });
        });
        return;
      }
      if (style === 'drawing_box') {
        objects.forEach((object, index) => {
          const left = drawingTime(object.left, object.xloc, drawingTimes);
          const right = drawingTime(object.right, object.xloc, drawingTimes);
          const top = asNumber(object.top);
          const bottom = asNumber(object.bottom);
          if (left == null || right == null || top == null || bottom == null) return;
          const text = asString(object.text);
          drawingBoxes.push({
            id: `${args.indicatorId}:box:${String(object.id ?? index)}`,
            pane: paneFor(args.output.overlay, object), left, right, top, bottom,
            borderColor: asString(object.border_color) ?? FALLBACK_COLOR,
            backgroundColor: asString(object.bgcolor) ?? 'transparent',
            borderWidth: Math.max(0, Math.min(4, asNumber(object.border_width) ?? 1)),
            borderStyle: lineStyle(object.border_style), extend: extendStyle(object.extend),
            ...(text ? { text } : {}),
            ...(asString(object.text_color) ? { textColor: asString(object.text_color)! } : {})
          });
        });
        return;
      }
      if (style === 'label') {
        objects.forEach((object, index) => {
          const time = drawingTime(object.x, object.xloc, drawingTimes);
          const price = asNumber(object.y);
          if (time == null || price == null) return;
          drawingLabels.push({
            id: `${args.indicatorId}:label:${String(object.id ?? index)}`,
            pane: paneFor(args.output.overlay, object), time, price,
            text: asString(object.text) ?? '', color: asString(object.color) ?? FALLBACK_COLOR,
            textColor: asString(object.textcolor) ?? '#ffffff',
            style: String(object.style ?? 'style_label_down'), size: String(object.size ?? 'normal')
          });
        });
        return;
      }
      if (style === 'table') {
        objects.filter((object) => object._deleted !== true).forEach((object, index) => tables.push(tableSpec(args.indicatorId, object, index)));
        return;
      }
      unsupported.add(style);
      return;
    }
    const pane = paneFor(args.output.overlay, baseOptions);
    if (style === 'barcolor') {
      for (const point of plot.data) {
        const color = asString(optionsFor(plot, point).color);
        if (color) barColorByTime.set(seconds(point.time), color);
      }
      return;
    }
    if (style === 'hline') {
      const price = plot.data.map((point) => asNumber(point.value)).find((value): value is number => value != null);
      if (price != null) horizontalLines.push({
        id: `${args.indicatorId}:hline:${plotIndex}`,
        pane,
        price,
        color: asString(baseOptions.color) ?? FALLBACK_COLOR,
        title: plot.title ?? key,
        lineWidth: Math.max(1, Math.min(4, asNumber(baseOptions.linewidth) ?? 1))
      });
      return;
    }
    if (style === 'candle' || style === 'bar') {
      candles.push({
        id: `${args.indicatorId}:candle:${plotIndex}`,
        pane,
        points: plot.data.map((point) => {
          const values = Array.isArray(point.value) ? point.value : [];
          const options = optionsFor(plot, point);
          return {
            time: seconds(point.time),
            open: asNumber(values[0]), high: asNumber(values[1]), low: asNumber(values[2]), close: asNumber(values[3]),
            ...(asString(options.color) ? { color: asString(options.color)! } : {}),
            ...(asString(options.wickcolor) ? { wickColor: asString(options.wickcolor)! } : {}),
            ...(asString(options.bordercolor) ? { borderColor: asString(options.bordercolor)! } : {})
          };
        })
      });
      return;
    }
    if (style === 'shape' || style === 'char') {
      plot.data.forEach((point, pointIndex) => {
        const numeric = asNumber(point.value);
        const options = optionsFor(plot, point);
        const shape = String(options.shape ?? (numeric != null && numeric < 0 ? 'shape_arrow_down' : 'shape_arrow_up'));
        const position = markerPosition(String(options.location ?? (shape.includes('down') ? 'AboveBar' : 'BelowBar')));
        if (position === 'atPriceMiddle' ? numeric == null : point.value !== true && (numeric == null || numeric === 0)) return;
        const text = asString(options.text) ?? (style === 'char' ? asString(options.char) : null);
        markers.push({
          id: `${args.indicatorId}:marker:${plotIndex}:${pointIndex}`,
          pane: paneFor(args.output.overlay, options),
          time: seconds(point.time),
          position,
          ...(position === 'atPriceMiddle' ? { price: numeric! } : {}),
          shape: markerShape(shape),
          color: asString(options.color) ?? FALLBACK_COLOR,
          ...(text ? { text } : {})
        });
      });
      return;
    }
    plots.push({
      id: `${args.indicatorId}:plot:${plotIndex}`,
      title: plot.title ?? key,
      pane,
      style: plotStyle(style),
      color: asString(baseOptions.color) ?? plot.data.map((point) => asString(point.options?.color)).find((value): value is string => value != null) ?? FALLBACK_COLOR,
      lineWidth: Math.max(1, Math.min(4, asNumber(baseOptions.linewidth) ?? 1)),
      points: plot.data.map((point) => {
        const color = asString(point.options?.color);
        return { time: seconds(point.time), value: asNumber(point.value), ...(color ? { color } : {}) };
      })
    });
  });

  const allTimes = [...new Set(Object.values(args.output.plots).flatMap((plot) => plot.data.map((point) => seconds(point.time))))].sort((a, b) => a - b);
  const usesSecondaryPane = plots.some((plot) => plot.pane > 0) || candles.some((candle) => candle.pane > 0) || markers.some((marker) => marker.pane > 0) || horizontalLines.some((line) => line.pane > 0);
  const title = args.output.title ?? args.indicatorId;
  return {
    schemaVersion: 1,
    indicatorId: args.indicatorId,
    runtime: { id: 'pinets', version: args.runtimeVersion },
    title,
    overlay: args.output.overlay,
    dataRevision: args.dataRevision,
    panes: [
      { id: 'main', index: 0, title: 'Price' },
      ...(usesSecondaryPane ? [{ id: `${args.indicatorId}:pane:1`, index: 1, title: [title, ...(args.output.numericInputs ?? [])].join(' ') }] : [])
    ],
    plots,
    candles,
    horizontalLines,
    markers,
    drawingLines,
    drawingBoxes,
    drawingLabels,
    tables,
    barColors: allTimes.map((time) => barColorByTime.get(time) ?? null),
    diagnostics: { warnings: [...args.output.warnings, ...[...unsupported].map((feature) => `${feature} is not rendered by the current chart adapter`)], unsupported: [...unsupported] }
  };
};

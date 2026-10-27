export interface IndicatorRenderSpec {
  schemaVersion: 1;
  indicatorId: string;
  runtime: { id: string; version: string };
  title: string;
  overlay: boolean;
  dataRevision: string;
  panes: IndicatorPaneSpec[];
  plots: IndicatorPlotSpec[];
  candles: IndicatorCandleSpec[];
  horizontalLines: HorizontalLineSpec[];
  markers: IndicatorMarkerSpec[];
  drawingLines: IndicatorDrawingLineSpec[];
  drawingBoxes: IndicatorDrawingBoxSpec[];
  drawingLabels: IndicatorDrawingLabelSpec[];
  tables: IndicatorTableSpec[];
  barColors: Array<string | null>;
  diagnostics: { warnings: string[]; unsupported: string[] };
}

export interface IndicatorTableSpec {
  id: string;
  position: 'top_left' | 'top_center' | 'top_right' | 'middle_left' | 'middle_center' | 'middle_right' | 'bottom_left' | 'bottom_center' | 'bottom_right';
  columns: number;
  rows: number;
  backgroundColor: string;
  frameColor: string;
  frameWidth: number;
  borderColor: string;
  borderWidth: number;
  cells: IndicatorTableCellSpec[][];
}

export interface IndicatorTableCellSpec {
  text: string;
  textColor: string;
  backgroundColor: string;
  horizontalAlign: 'left' | 'center' | 'right';
  verticalAlign: 'top' | 'middle' | 'bottom';
  textSize: string | number;
  fontFamily: string;
  tooltip: string;
  width: number;
  height: number;
  colSpan: number;
  rowSpan: number;
  hidden: boolean;
}

export interface IndicatorDrawingLineSpec {
  id: string;
  pane: number;
  time1: number;
  price1: number;
  time2: number;
  price2: number;
  color: string;
  width: number;
  style: 'solid' | 'dashed' | 'dotted';
  extend: 'none' | 'left' | 'right' | 'both';
}

export interface IndicatorDrawingBoxSpec {
  id: string;
  pane: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  borderColor: string;
  backgroundColor: string;
  borderWidth: number;
  borderStyle: 'solid' | 'dashed' | 'dotted';
  extend: 'none' | 'left' | 'right' | 'both';
  text?: string;
  textColor?: string;
}

export interface IndicatorDrawingLabelSpec {
  id: string;
  pane: number;
  time: number;
  price: number;
  text: string;
  color: string;
  textColor: string;
  style: string;
  size: string;
}

export interface IndicatorPaneSpec {
  id: string;
  index: number;
  title: string;
}

export interface IndicatorPlotSpec {
  id: string;
  title: string;
  pane: number;
  style: 'line' | 'area' | 'histogram' | 'circles';
  color: string;
  lineWidth: number;
  points: Array<{ time: number; value: number | null; color?: string }>;
}

export interface HorizontalLineSpec {
  id: string;
  pane: number;
  price: number;
  color: string;
  title: string;
  lineWidth: number;
}

export interface IndicatorCandleSpec {
  id: string;
  pane: number;
  points: Array<{
    time: number;
    open: number | null;
    high: number | null;
    low: number | null;
    close: number | null;
    color?: string;
    wickColor?: string;
    borderColor?: string;
  }>;
}

export interface IndicatorMarkerSpec {
  id: string;
  pane: number;
  time: number;
  position: 'aboveBar' | 'belowBar' | 'inBar' | 'atPriceMiddle';
  price?: number;
  shape: 'circle' | 'square' | 'arrowUp' | 'arrowDown';
  color: string;
  text?: string;
  size?: number;
}

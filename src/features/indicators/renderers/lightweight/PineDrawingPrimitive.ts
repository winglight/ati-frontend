import type {
  Coordinate,
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  SeriesType,
  SeriesAttachedParameter,
  Time,
  UTCTimestamp
} from 'lightweight-charts';
import type {
  IndicatorDrawingBoxSpec,
  IndicatorDrawingLabelSpec,
  IndicatorDrawingLineSpec
} from '../../render-spec/types';

type DrawingTarget = Parameters<IPrimitivePaneRenderer['draw']>[0];

const dashPattern = (style: 'solid' | 'dashed' | 'dotted'): number[] =>
  style === 'dashed' ? [7, 5] : style === 'dotted' ? [2, 3] : [];

class PineDrawingRenderer implements IPrimitivePaneRenderer {
  constructor(
    private readonly chart: IChartApi,
    private readonly series: ISeriesApi<SeriesType>,
    private lines: IndicatorDrawingLineSpec[],
    private boxes: IndicatorDrawingBoxSpec[],
    private labels: IndicatorDrawingLabelSpec[]
  ) {}

  update(lines: IndicatorDrawingLineSpec[], boxes: IndicatorDrawingBoxSpec[], labels: IndicatorDrawingLabelSpec[]): void {
    this.lines = lines;
    this.boxes = boxes;
    this.labels = labels;
  }

  draw(target: DrawingTarget): void {
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const x = (time: number): number | null => this.chart.timeScale().timeToCoordinate(time as UTCTimestamp);
      const y = (price: number): number | null => this.series.priceToCoordinate(price);

      for (const box of this.boxes) {
        let left = x(box.left);
        let right = x(box.right);
        const top = y(box.top);
        const bottom = y(box.bottom);
        if (left == null || right == null || top == null || bottom == null) continue;
        if (box.extend === 'left' || box.extend === 'both') left = 0 as Coordinate;
        if (box.extend === 'right' || box.extend === 'both') right = mediaSize.width as Coordinate;
        const boxLeft = Math.min(left, right);
        const boxTop = Math.min(top, bottom);
        const width = Math.abs(right - left);
        const height = Math.abs(bottom - top);
        context.fillStyle = box.backgroundColor;
        context.fillRect(boxLeft, boxTop, width, height);
        if (box.borderWidth > 0) {
          context.strokeStyle = box.borderColor;
          context.lineWidth = box.borderWidth;
          context.setLineDash(dashPattern(box.borderStyle));
          context.strokeRect(boxLeft, boxTop, width, height);
        }
        if (box.text) {
          context.fillStyle = box.textColor ?? '#334155';
          context.font = '11px sans-serif';
          context.textAlign = 'center';
          context.textBaseline = 'middle';
          context.fillText(box.text, boxLeft + width / 2, boxTop + height / 2, Math.max(0, width - 6));
        }
      }

      for (const line of this.lines) {
        let x1 = x(line.time1);
        let x2 = x(line.time2);
        let y1 = y(line.price1);
        let y2 = y(line.price2);
        if (x1 == null || x2 == null || y1 == null || y2 == null) continue;
        if (x2 !== x1) {
          const slope = (y2 - y1) / (x2 - x1);
          if (line.extend === 'left' || line.extend === 'both') {
            y1 += (0 - x1) * slope;
            x1 = 0 as Coordinate;
          }
          if (line.extend === 'right' || line.extend === 'both') {
            y2 += (mediaSize.width - x2) * slope;
            x2 = mediaSize.width as Coordinate;
          }
        }
        context.beginPath();
        context.moveTo(x1, y1);
        context.lineTo(x2, y2);
        context.strokeStyle = line.color;
        context.lineWidth = line.width;
        context.setLineDash(dashPattern(line.style));
        context.stroke();
      }

      for (const label of this.labels) {
        const centerX = x(label.time);
        const centerY = y(label.price);
        if (centerX == null || centerY == null) continue;
        const fontSize = label.size === 'huge' ? 16 : label.size === 'large' ? 14 : label.size === 'small' ? 10 : label.size === 'tiny' ? 9 : 12;
        context.font = `${fontSize}px sans-serif`;
        const textWidth = Math.max(10, context.measureText(label.text).width);
        const paddingX = 5;
        const height = fontSize + 7;
        const pointsUp = label.style.toLowerCase().includes('up');
        const top = pointsUp ? centerY + 5 : centerY - height - 5;
        context.fillStyle = label.color;
        context.fillRect(centerX - textWidth / 2 - paddingX, top, textWidth + paddingX * 2, height);
        context.beginPath();
        context.moveTo(centerX, centerY);
        context.lineTo(centerX - 4, pointsUp ? centerY + 5 : centerY - 5);
        context.lineTo(centerX + 4, pointsUp ? centerY + 5 : centerY - 5);
        context.closePath();
        context.fill();
        context.fillStyle = label.textColor;
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillText(label.text, centerX, top + height / 2);
      }
      context.setLineDash([]);
    });
  }
}

export class PineDrawingPrimitive implements ISeriesPrimitive<Time> {
  private readonly view: IPrimitivePaneView;
  private readonly renderer: PineDrawingRenderer;
  private requestUpdate: (() => void) | undefined;
  private snapshot: string;

  constructor(
    chart: IChartApi,
    series: ISeriesApi<SeriesType>,
    lines: IndicatorDrawingLineSpec[],
    boxes: IndicatorDrawingBoxSpec[],
    labels: IndicatorDrawingLabelSpec[]
  ) {
    this.renderer = new PineDrawingRenderer(chart, series, lines, boxes, labels);
    this.snapshot = JSON.stringify([lines, boxes, labels]);
    this.view = { zOrder: () => 'top', renderer: () => this.renderer };
  }

  attached({ requestUpdate }: SeriesAttachedParameter<Time>): void {
    this.requestUpdate = requestUpdate;
  }

  detached(): void {
    this.requestUpdate = undefined;
  }

  update(lines: IndicatorDrawingLineSpec[], boxes: IndicatorDrawingBoxSpec[], labels: IndicatorDrawingLabelSpec[]): void {
    const snapshot = JSON.stringify([lines, boxes, labels]);
    if (snapshot === this.snapshot) return;
    this.snapshot = snapshot;
    this.renderer.update(lines, boxes, labels);
    this.requestUpdate?.();
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view];
  }
}


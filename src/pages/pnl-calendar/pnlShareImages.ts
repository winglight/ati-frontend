import type { PnlShareSource, ShareOverview } from '@services/pnlShareApi';

export interface GeneratedPnlShareImage {
  role: string;
  month?: string;
  blob: Blob;
  previewUrl: string;
  width: number;
  height: number;
}

const BG = '#f7f9fc';
const PANEL = '#ffffff';
const CELL = '#f1f5f9';
const LINE = '#d7dee9';
const TEXT = '#111827';
const MUTED = '#6b7280';
const GOLD = '#a87523';
const GREEN = '#079455';
const RED = '#dc2626';

const number = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;
const optional = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const money = (value: unknown, currency = 'USD'): string => {
  const resolved = number(value);
  const sign = resolved > 0 ? '+' : resolved < 0 ? '-' : '';
  return `${sign}${currency} ${Math.abs(resolved).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
};
const compactMoney = (value: number, currency = 'USD'): string => {
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${currency} ${Math.abs(value).toLocaleString('en-US', {
    maximumFractionDigits: 0
  })}`;
};
const percent = (value: unknown): string =>
  optional(value) === null ? '—' : `${(number(value) * 100).toFixed(1)}%`;
const ratio = (value: unknown): string =>
  optional(value) === null ? '—' : number(value).toFixed(2);

const canvas = (width: number, height: number) => {
  const node = document.createElement('canvas');
  node.width = width;
  node.height = height;
  const context = node.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable');
  context.fillStyle = BG;
  context.fillRect(0, 0, width, height);
  return { node, context };
};

const rounded = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius = 22,
  fill = PANEL
) => {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 2;
  ctx.stroke();
};

const loadLogo = () => new Promise<HTMLImageElement>((resolve) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => resolve(image);
  image.src = '/brand/ATI_favicon.svg';
});

const header = (
  ctx: CanvasRenderingContext2D,
  logo: HTMLImageElement,
  width: number,
  eyebrow: string
) => {
  if (logo.complete && logo.naturalWidth) ctx.drawImage(logo, 64, 42, 42, 47);
  ctx.fillStyle = TEXT;
  ctx.font = '700 24px system-ui, sans-serif';
  ctx.fillText('ALGO TRADER INTELLIGENCE', 122, 70);
  ctx.fillStyle = MUTED;
  ctx.font = '500 13px system-ui, sans-serif';
  ctx.fillText('ACCOUNT PERFORMANCE', 123, 91);
  ctx.textAlign = 'right';
  ctx.fillStyle = GOLD;
  ctx.font = '600 17px ui-monospace, monospace';
  ctx.fillText(eyebrow.toUpperCase(), width - 64, 73);
  ctx.textAlign = 'left';
};

const footer = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
  ctx.strokeStyle = LINE;
  ctx.beginPath();
  ctx.moveTo(64, height - 66);
  ctx.lineTo(width - 64, height - 66);
  ctx.stroke();
  ctx.fillStyle = MUTED;
  ctx.font = '500 15px system-ui, sans-serif';
  ctx.fillText('Algo Trader Intelligence', 64, height - 30);
  ctx.textAlign = 'right';
  ctx.fillStyle = GOLD;
  ctx.fillText('ati.broyustudio.com', width - 64, height - 30);
  ctx.textAlign = 'left';
};

const metricCard = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  label: string,
  value: string,
  footnote: string,
  tone?: 'positive' | 'negative'
) => {
  rounded(ctx, x, y, width, 132, 18);
  ctx.fillStyle = MUTED;
  ctx.font = '500 17px system-ui, sans-serif';
  ctx.fillText(label, x + 24, y + 34);
  ctx.fillStyle = tone === 'positive' ? GREEN : tone === 'negative' ? RED : TEXT;
  ctx.font = '700 34px system-ui, sans-serif';
  ctx.fillText(value, x + 24, y + 78);
  ctx.fillStyle = MUTED;
  ctx.font = '400 14px system-ui, sans-serif';
  ctx.fillText(footnote, x + 24, y + 108);
};

const toBlob = (node: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    node.toBlob(
      (value) => value ? resolve(value) : reject(new Error('Unable to render share image')),
      'image/png'
    )
  );

const stats = (overview: ShareOverview): Record<string, number | null> =>
  overview.stats ?? {};

const drawEquityCurve = (
  ctx: CanvasRenderingContext2D,
  source: PnlShareSource,
  x: number,
  y: number,
  width: number,
  height: number
) => {
  const points = source.equity.items
    .filter((item) => item.trading_date_ny >= source.period.start && item.trading_date_ny <= source.period.end)
    .map((item) => ({ label: item.trading_date_ny, value: number(item.latest_equity) }));
  if (!points.length) {
    ctx.fillStyle = MUTED;
    ctx.font = '400 20px system-ui, sans-serif';
    ctx.fillText('No equity observations in this period', x + 28, y + height / 2);
    return;
  }
  const values = points.map((point) => point.value);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const padding = Math.max(1, (rawMax - rawMin) * 0.12);
  const min = rawMin - padding;
  const max = rawMax + padding;
  const span = Math.max(1, max - min);
  const plotX = x + 42;
  const plotY = y + 28;
  const plotWidth = width - 154;
  const plotHeight = height - 70;
  const px = (index: number) => plotX + index / Math.max(1, points.length - 1) * plotWidth;
  const py = (value: number) => plotY + plotHeight - (value - min) / span * plotHeight;

  ctx.lineWidth = 1;
  ctx.font = '400 13px system-ui, sans-serif';
  for (let index = 0; index <= 4; index += 1) {
    const yy = plotY + plotHeight * index / 4;
    const gridValue = max - span * index / 4;
    ctx.strokeStyle = '#e6ebf2';
    ctx.beginPath();
    ctx.moveTo(plotX, yy);
    ctx.lineTo(plotX + plotWidth, yy);
    ctx.stroke();
    ctx.fillStyle = MUTED;
    ctx.textAlign = 'right';
    ctx.fillText(
      compactMoney(gridValue, source.accountScope.currency ?? 'USD'),
      x + width - 18,
      yy + 5
    );
  }

  const gradient = ctx.createLinearGradient(0, plotY, 0, plotY + plotHeight);
  gradient.addColorStop(0, 'rgba(168,117,35,0.20)');
  gradient.addColorStop(1, 'rgba(168,117,35,0.01)');
  ctx.beginPath();
  points.forEach((point, index) => {
    const xx = px(index);
    const yy = py(point.value);
    if (index === 0) ctx.moveTo(xx, yy);
    else ctx.lineTo(xx, yy);
  });
  ctx.lineTo(px(points.length - 1), plotY + plotHeight);
  ctx.lineTo(px(0), plotY + plotHeight);
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.fill();

  ctx.beginPath();
  points.forEach((point, index) => {
    const xx = px(index);
    const yy = py(point.value);
    if (index === 0) ctx.moveTo(xx, yy);
    else ctx.lineTo(xx, yy);
  });
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'left';
  ctx.fillText(points[0].label, plotX, plotY + plotHeight + 28);
  ctx.textAlign = 'right';
  ctx.fillText(points[points.length - 1].label, plotX + plotWidth, plotY + plotHeight + 28);
  ctx.textAlign = 'left';
};

const performanceImage = async (
  source: PnlShareSource,
  logo: HTMLImageElement
): Promise<GeneratedPnlShareImage> => {
  const width = 1600;
  const height = 1200;
  const { node, context: ctx } = canvas(width, height);
  const periodStats = stats(source.periodOverview);
  const currency = source.accountScope.currency ?? 'USD';
  const netPnl = number(periodStats.netPnl);
  const avgDailyPnl = optional(periodStats.avgDailyPnl);
  const maxDrawdown = optional(periodStats.maxDrawdown);
  header(ctx, logo, width, '3-month performance overview');
  ctx.fillStyle = TEXT;
  ctx.font = '700 38px system-ui, sans-serif';
  ctx.fillText('Performance Overview', 64, 160);
  ctx.fillStyle = MUTED;
  ctx.font = '400 18px system-ui, sans-serif';
  ctx.fillText(`${source.period.start} — ${source.period.end} · America/New_York`, 64, 194);

  const gap = 18;
  const cardWidth = (width - 128 - gap * 2) / 3;
  metricCard(ctx, 64, 226, cardWidth, 'Net PnL', money(netPnl, currency), 'Latest three calendar months', netPnl > 0 ? 'positive' : netPnl < 0 ? 'negative' : undefined);
  metricCard(ctx, 64 + cardWidth + gap, 226, cardWidth, 'Trades', Math.round(number(periodStats.totalTrades)).toLocaleString('en-US'), 'Total closed trade count');
  metricCard(ctx, 64 + (cardWidth + gap) * 2, 226, cardWidth, 'Win rate', percent(periodStats.winRate), 'Winning closed trades');
  metricCard(ctx, 64, 376, cardWidth, 'Profit factor', ratio(periodStats.profitFactor), 'Gross profit / gross loss');
  metricCard(ctx, 64 + cardWidth + gap, 376, cardWidth, 'Max drawdown', maxDrawdown === null ? '—' : money(maxDrawdown, currency), 'Peak-to-trough PnL drawdown', maxDrawdown !== null && maxDrawdown < 0 ? 'negative' : undefined);
  metricCard(ctx, 64 + (cardWidth + gap) * 2, 376, cardWidth, 'Avg daily PnL', avgDailyPnl === null ? '—' : money(avgDailyPnl, currency), 'Average by trading day', avgDailyPnl !== null && avgDailyPnl > 0 ? 'positive' : avgDailyPnl !== null && avgDailyPnl < 0 ? 'negative' : undefined);

  rounded(ctx, 64, 544, width - 128, 554, 22);
  ctx.fillStyle = TEXT;
  ctx.font = '600 24px system-ui, sans-serif';
  ctx.fillText('Equity Curve', 92, 588);
  ctx.fillStyle = MUTED;
  ctx.font = '400 15px system-ui, sans-serif';
  ctx.fillText('Broker account daily closing equity', 92, 616);
  drawEquityCurve(ctx, source, 86, 634, width - 172, 414);
  footer(ctx, width, height);
  const output = await toBlob(node);
  return {
    role: 'trend-calendar',
    blob: output,
    previewUrl: URL.createObjectURL(output),
    width,
    height
  };
};

const monthLabel = (month: string): string => {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(new Date(Date.UTC(year, monthNumber - 1, 1)));
};

const calendarImage = async (
  source: PnlShareSource,
  item: PnlShareSource['months'][number],
  index: number,
  logo: HTMLImageElement
): Promise<GeneratedPnlShareImage> => {
  const width = 1080;
  const height = 1080;
  const { node, context: ctx } = canvas(width, height);
  const currency = source.accountScope.currency ?? 'USD';
  const [year, monthNumber] = item.month.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const firstOffset = (new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay() + 6) % 7;
  const lookup = new Map((item.overview.days ?? []).map((day) => [day.date, day]));
  header(ctx, logo, width, 'monthly PnL calendar');
  ctx.fillStyle = TEXT;
  ctx.font = '700 38px system-ui, sans-serif';
  ctx.fillText(monthLabel(item.month), 64, 164);
  ctx.textAlign = 'right';
  ctx.fillStyle = MUTED;
  ctx.font = '500 18px system-ui, sans-serif';
  ctx.fillText('Daily PnL', width - 64, 164);
  ctx.textAlign = 'left';

  const calendarX = 64;
  const calendarWidth = width - 128;
  const gap = 12;
  const cellWidth = (calendarWidth - gap * 4) / 5;
  const weekdays = ['MON', 'TUE', 'WED', 'THU', 'FRI'];
  weekdays.forEach((weekday, column) => {
    const x = calendarX + column * (cellWidth + gap);
    ctx.fillStyle = TEXT;
    ctx.font = '600 17px system-ui, sans-serif';
    ctx.fillText(weekday, x + 12, 224);
  });

  const startY = 252;
  const cellHeight = 118;
  for (let day = 1; day <= daysInMonth; day += 1) {
    const position = firstOffset + day - 1;
    const weekday = position % 7;
    if (weekday >= 5) continue;
    const row = Math.floor(position / 7);
    const x = calendarX + weekday * (cellWidth + gap);
    const y = startY + row * (cellHeight + gap);
    const dateKey = `${item.month}-${String(day).padStart(2, '0')}`;
    const data = lookup.get(dateKey);
    const pnl = data ? number(data.netPnl) : null;
    const fill = pnl === null
      ? CELL
      : pnl > 0
        ? '#eaf8f1'
        : pnl < 0
          ? '#fff0f0'
          : '#f2f4f7';
    rounded(ctx, x, y, cellWidth, cellHeight, 14, fill);
    ctx.fillStyle = data ? TEXT : '#7d8591';
    ctx.font = data ? '700 20px system-ui, sans-serif' : '500 19px system-ui, sans-serif';
    ctx.fillText(String(day), x + 16, y + 31);
    if (pnl !== null) {
      ctx.fillStyle = pnl > 0 ? GREEN : pnl < 0 ? RED : MUTED;
      ctx.font = '700 21px system-ui, sans-serif';
      const sign = pnl > 0 ? '+' : '';
      ctx.fillText(`${sign}${pnl.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      })}`, x + 16, y + 72);
      ctx.fillStyle = MUTED;
      ctx.font = '500 13px system-ui, sans-serif';
      ctx.fillText(currency, x + 16, y + 96);
    }
  }

  footer(ctx, width, height);
  const output = await toBlob(node);
  return {
    role: `month-${index}`,
    month: item.month,
    blob: output,
    previewUrl: URL.createObjectURL(output),
    width,
    height
  };
};

export async function generatePnlShareImages(
  source: PnlShareSource
): Promise<GeneratedPnlShareImage[]> {
  const logo = await loadLogo();
  const overview = await performanceImage(source, logo);
  const calendars = await Promise.all(
    source.months.map((item, index) => calendarImage(source, item, index, logo))
  );
  return [overview, ...calendars];
}

export const revokeGeneratedImages = (images: GeneratedPnlShareImage[]) =>
  images.forEach((image) => URL.revokeObjectURL(image.previewUrl));

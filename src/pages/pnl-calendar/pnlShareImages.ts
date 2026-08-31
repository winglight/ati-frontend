import type { PnlShareSource } from '@services/pnlShareApi';

export interface GeneratedPnlShareImage {
  role: string;
  month?: string;
  blob: Blob;
  previewUrl: string;
  width: number;
  height: number;
}

const BG = '#080a0d';
const PANEL = '#11151b';
const LINE = '#29303a';
const TEXT = '#f4f6f8';
const MUTED = '#8993a2';
const GOLD = '#d0ad6d';
const GREEN = '#2dd784';
const RED = '#ff5b63';

const number = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? value : 0;
const optional = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
const money = (value: unknown, currency = 'USD', signed = true) => `${signed ? (number(value) >= 0 ? '+' : '-') : ''}${currency} ${Math.abs(number(value)).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const percent = (value: unknown) => optional(value) === null ? '—' : `${(number(value) * 100).toFixed(1)}%`;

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

const rounded = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radius = 24) => {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = PANEL;
  ctx.fill();
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 2;
  ctx.stroke();
};

const loadLogo = () => new Promise<HTMLImageElement>((resolve) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => resolve(image);
  image.src = '/brand/ATI_primary_horizontal_mono_white.svg';
});

const header = (ctx: CanvasRenderingContext2D, logo: HTMLImageElement, width: number, subtitle: string) => {
  if (logo.complete && logo.naturalWidth) ctx.drawImage(logo, 64, 52, 330, 58);
  else {
    ctx.fillStyle = TEXT; ctx.font = '700 28px system-ui'; ctx.fillText('ALGO TRADER INTELLIGENCE', 64, 90);
  }
  ctx.textAlign = 'right'; ctx.fillStyle = GOLD; ctx.font = '500 22px ui-monospace, monospace'; ctx.fillText(subtitle.toUpperCase(), width - 64, 88); ctx.textAlign = 'left';
};

const footer = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
  ctx.strokeStyle = LINE; ctx.beginPath(); ctx.moveTo(64, height - 74); ctx.lineTo(width - 64, height - 74); ctx.stroke();
  ctx.fillStyle = MUTED; ctx.font = '500 18px system-ui'; ctx.fillText('Algo Trader Intelligence', 64, height - 36);
  ctx.textAlign = 'right'; ctx.fillStyle = GOLD; ctx.fillText('ati.broyustudio.com', width - 64, height - 36); ctx.textAlign = 'left';
};

const card = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, label: string, value: string, positive?: boolean) => {
  rounded(ctx, x, y, w, 154, 18);
  ctx.fillStyle = MUTED; ctx.font = '500 19px ui-monospace, monospace'; ctx.fillText(label.toUpperCase(), x + 26, y + 42);
  ctx.fillStyle = positive === undefined ? TEXT : positive ? GREEN : RED; ctx.font = '500 42px Georgia, serif'; ctx.fillText(value, x + 26, y + 108);
};

const blob = (node: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => node.toBlob((value) => value ? resolve(value) : reject(new Error('Unable to render share image')), 'image/png'));

const monthlyImage = async (source: PnlShareSource, item: PnlShareSource['months'][number], index: number, logo: HTMLImageElement): Promise<GeneratedPnlShareImage> => {
  const width = 1080, height = 1350;
  const { node, context: ctx } = canvas(width, height);
  header(ctx, logo, width, item.month);
  const summary = item.overview.month_summary ?? { netPnl: 0, tradeCount: 0, symbolCount: 0, winRate: null, roi: null };
  const currency = source.accountScope.currency ?? 'USD';
  const rows = source.equity.items.filter((row) => row.trading_date_ny.startsWith(item.month));
  const opening = rows[0]?.opening_equity ?? 0;
  const closing = rows[rows.length - 1]?.latest_equity ?? 0;
  const high = Math.max(...rows.map((row) => row.peak_equity), 0);
  const low = Math.min(...rows.map((row) => row.low_equity), opening || 0);
  ctx.fillStyle = MUTED; ctx.font = '500 21px ui-monospace, monospace'; ctx.fillText('EQUITY CHANGE', 64, 180);
  ctx.fillStyle = summary.netPnl >= 0 ? GREEN : RED; ctx.font = '500 94px Georgia, serif'; ctx.fillText(money(summary.netPnl, currency), 64, 286);
  ctx.fillStyle = MUTED; ctx.font = '400 22px system-ui'; ctx.fillText(`${source.accountScope.maskedAccount ?? 'Masked account'} · ${rows.length} equity days`, 68, 332);
  card(ctx, 64, 395, 458, 'Opening equity', money(opening, currency, false));
  card(ctx, 558, 395, 458, 'Latest equity', money(closing, currency, false));
  card(ctx, 64, 581, 458, 'Period high', money(high, currency, false));
  card(ctx, 558, 581, 458, 'Period low', money(low, currency, false));
  card(ctx, 64, 767, 458, 'Equity return', percent(summary.roi));
  card(ctx, 558, 767, 458, 'Data quality', rows.some((row) => row.metric_quality === 'degraded') ? 'DEGRADED' : 'VERIFIED');
  rounded(ctx, 64, 973, 952, 226, 18);
  ctx.fillStyle = MUTED; ctx.font = '500 19px ui-monospace, monospace'; ctx.fillText('MONTH SUMMARY', 90, 1018);
  ctx.fillStyle = TEXT; ctx.font = '400 28px system-ui'; ctx.fillText(`${item.month} · Broker account equity`, 90, 1072);
  ctx.fillStyle = MUTED; ctx.font = '400 21px system-ui'; ctx.fillText(`Frozen at ${source.dataCutoff} · America/New_York`, 90, 1124);
  footer(ctx, width, height);
  const output = await blob(node);
  return { role: `month-${index}`, month: item.month, blob: output, previewUrl: URL.createObjectURL(output), width, height };
};

const drawTrend = (ctx: CanvasRenderingContext2D, months: PnlShareSource['months'], x: number, y: number, w: number, h: number) => {
  const points = months.slice().reverse().flatMap((month) => {
    const labels = month.overview.charts?.dailyCumulative?.labels ?? [];
    const values = month.overview.charts?.dailyCumulative?.data ?? [];
    return labels.map((label, index) => ({ label, value: number(values[index]) }));
  });
  if (!points.length) return;
  const cumulative = points.map((point) => point.value);
  const min = Math.min(...cumulative), max = Math.max(...cumulative); const span = Math.max(1, max - min);
  const py = (value: number) => y + h - ((value - min) / span) * h;
  ctx.strokeStyle = LINE; ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i += 1) { const yy = y + (h * i / 4); ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + w, yy); ctx.stroke(); }
  ctx.beginPath(); cumulative.forEach((value, index) => { const xx = x + (index / Math.max(1, cumulative.length - 1)) * w; const yy = py(value); if (index) ctx.lineTo(xx, yy); else ctx.moveTo(xx, yy); }); ctx.strokeStyle = GOLD; ctx.lineWidth = 4; ctx.stroke();
};

const drawMiniCalendar = (ctx: CanvasRenderingContext2D, item: PnlShareSource['months'][number], x: number, y: number, w: number) => {
  const [year, month] = item.month.split('-').map(Number); const first = new Date(Date.UTC(year, month - 1, 1)); const days = new Date(Date.UTC(year, month, 0)).getUTCDate(); const offset = (first.getUTCDay() + 6) % 7;
  rounded(ctx, x, y, w, 360, 18); ctx.fillStyle = TEXT; ctx.font = '600 24px system-ui'; ctx.fillText(item.month, x + 24, y + 42);
  const lookup = new Map((item.overview.days ?? []).map((day) => [day.date.slice(-2), day])); const cellW = (w - 48) / 7;
  for (let day = 1; day <= days; day += 1) { const position = offset + day - 1; const cx = x + 24 + (position % 7) * cellW; const cy = y + 78 + Math.floor(position / 7) * 48; const data = lookup.get(String(day).padStart(2, '0')); ctx.fillStyle = data ? (number(data.netPnl) >= 0 ? 'rgba(45,215,132,.25)' : 'rgba(255,91,99,.25)') : '#171b22'; ctx.fillRect(cx + 2, cy, cellW - 4, 39); ctx.fillStyle = data ? TEXT : MUTED; ctx.font = '400 14px system-ui'; ctx.fillText(String(day), cx + 8, cy + 24); }
};

const combinedImage = async (source: PnlShareSource, logo: HTMLImageElement): Promise<GeneratedPnlShareImage> => {
  const width = 1600, height = 1200; const { node, context: ctx } = canvas(width, height);
  header(ctx, logo, width, 'EQUITY CURVE + CALENDAR');
  rounded(ctx, 64, 132, 1472, 440, 24); ctx.fillStyle = MUTED; ctx.font = '500 20px ui-monospace, monospace'; ctx.fillText('BROKER ACCOUNT EQUITY · NO ORDER-PNL FALLBACK', 96, 180); drawTrend(ctx, source.months, 100, 220, 1400, 300);
  const gap = 24; const cardWidth = (1472 - gap * (source.months.length - 1)) / source.months.length;
  source.months.forEach((item, index) => drawMiniCalendar(ctx, item, 64 + index * (cardWidth + gap), 608, cardWidth));
  footer(ctx, width, height); const output = await blob(node);
  return { role: 'trend-calendar', blob: output, previewUrl: URL.createObjectURL(output), width, height };
};

export async function generatePnlShareImages(source: PnlShareSource): Promise<GeneratedPnlShareImage[]> {
  const logo = await loadLogo();
  const monthly = await Promise.all(source.months.map((item, index) => monthlyImage(source, item, index, logo)));
  return [...monthly, await combinedImage(source, logo)];
}

export const revokeGeneratedImages = (images: GeneratedPnlShareImage[]) => images.forEach((image) => URL.revokeObjectURL(image.previewUrl));

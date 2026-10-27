import { resolveRequestUrl } from './config';

export interface LocalBarsEntry {
  symbol: string;
  timeframe: string;
  start: string | null;
  end: string | null;
  row_count: number | null;
  file_count: number;
  status: 'available' | 'unreadable';
  coverage: 'observed_bounds';
  warnings: string[];
}
export interface LocalBarsPage {
  items: LocalBarsEntry[];
  next_cursor: string | null;
  scanned_at: string | null;
}
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
export function parseLocalBarsPage(value: unknown): LocalBarsPage {
  if (!record(value) || !Array.isArray(value.items) ||
    !(value.next_cursor == null || typeof value.next_cursor === 'string')) throw new Error('Invalid local bar coverage response');
  const items = value.items.map((entry): LocalBarsEntry => {
    if (!record(entry) || typeof entry.symbol !== 'string' || !entry.symbol ||
      typeof entry.timeframe !== 'string' || !entry.timeframe ||
      !['available', 'unreadable'].includes(String(entry.status)) || entry.coverage !== 'observed_bounds' ||
      !(entry.start == null || typeof entry.start === 'string') || !(entry.end == null || typeof entry.end === 'string') ||
      !(entry.row_count == null || (typeof entry.row_count === 'number' && Number.isFinite(entry.row_count) && entry.row_count >= 0)) ||
      typeof entry.file_count !== 'number' || !Number.isInteger(entry.file_count) || entry.file_count < 0 ||
      !Array.isArray(entry.warnings) || entry.warnings.some(warning => typeof warning !== 'string')) {
      throw new Error('Invalid local bar coverage entry');
    }
    return entry as unknown as LocalBarsEntry;
  });
  return { items, next_cursor: value.next_cursor as string | null ?? null,
    scanned_at: typeof value.scanned_at === 'string' ? value.scanned_at : null };
}
export async function fetchLocalBars(token: string, cursor: string | null, signal: AbortSignal): Promise<LocalBarsPage> {
  const query = new URLSearchParams({ limit: '100' });
  if (cursor) query.set('cursor', cursor);
  const response = await fetch(resolveRequestUrl(`/data/market/local-bars?${query}`), {
    method: 'GET', headers: { Authorization: `Bearer ${token}` }, signal
  });
  if (!response.ok) throw new Error(`Local bar coverage request failed (${response.status})`);
  return parseLocalBarsPage(await response.json());
}

export const LOCAL_BAR_DOWNLOAD_FILES = ['download_ib.py', 'download_alpaca.py', 'download_databento.py', 'README.zh.md', 'README.en.md'] as const;
export type LocalBarDownloadFile = typeof LOCAL_BAR_DOWNLOAD_FILES[number];
export async function fetchLocalBarDownload(token: string, filename: LocalBarDownloadFile, signal: AbortSignal): Promise<Blob> {
  if (!(LOCAL_BAR_DOWNLOAD_FILES as readonly string[]).includes(filename)) throw new Error('Unknown download file');
  const response = await fetch(resolveRequestUrl(`/data/market/local-bars/downloads/${filename}`), {
    method: 'GET', headers: { Authorization: `Bearer ${token}` }, signal
  });
  if (!response.ok) throw new Error(`Download request failed (${response.status})`);
  return response.blob();
}

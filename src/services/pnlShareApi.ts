import { resolveRequestUrl } from './config.js';

export interface ShareOverview {
  month_anchor?: string | null;
  days?: Array<{ date: string; netPnl: number; tradeCount: number; symbolCount: number; winRate: number | null; roi: number | null }>;
  month_summary?: { netPnl: number; tradeCount: number; symbolCount: number; winRate: number | null; roi: number | null };
  stats?: Record<string, number | null>;
  charts?: { dailyNet?: { labels: string[]; data: number[] }; dailyCumulative?: { labels: string[]; data: number[] } };
}

export interface PnlShareSource {
  months: Array<{ month: string; overview: ShareOverview }>;
  existingShare: PnlPublishedShare | null;
  generatedAt: string;
  timezone: string;
  branding: { name: string; website: string };
}

export interface PnlPublishedShare {
  slug: string;
  status: 'draft' | 'published' | 'revoked';
  currentRevision: number;
  publicUrl: string;
  publishedAt?: string | null;
}

export interface ShareImagePayload {
  role: string;
  month?: string;
  contentType: 'image/png';
  dataBase64: string;
  width: number;
  height: number;
}

const jsonRequest = async <T>(path: string, token: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(resolveRequestUrl(path), {
    ...init,
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers }
  });
  if (!response.ok) {
    let detail = 'PnL share request failed';
    try {
      const body = await response.json();
      detail = typeof body?.detail === 'string' ? body.detail : detail;
    } catch { /* response is not JSON */ }
    throw new Error(detail);
  }
  return response.json() as Promise<T>;
};

export const fetchPnlShareSource = (token: string) =>
  jsonRequest<PnlShareSource>('/orders/pnl-calendar/share/source', token);

export const publishPnlShare = (token: string, payload: { includedMonths: string[]; images: ShareImagePayload[] }) =>
  jsonRequest<{ share: PnlPublishedShare }>('/orders/pnl-calendar/share', token, { method: 'POST', body: JSON.stringify({ ...payload, templateVersion: 'pnl-share-v1' }) });

export const revokePnlShare = (token: string) =>
  jsonRequest<{ share: PnlPublishedShare }>('/orders/pnl-calendar/share', token, { method: 'DELETE' });

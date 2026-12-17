import {resolveRequestUrl} from '@services/config';
import type {TradePlan} from './TradePlans';

export type TaskConfig = {
  name: string; symbol: string; timeframe: string; session: string; timezone: string;
  start: string | null; end: string | null; interval: number; mode: string;
  prompt: string; autoExecute: boolean; quantity: number; cooldownMinutes?: number; trailStop?: boolean;
  maxInitialStopPoints?: number;
};

export type TradingAccount = {accountId: string; environment: string; profileId?: string};
export type TradingTask = TradingAccount & {
  id: string; revision: number; enabled: boolean; config: TaskConfig;
  status?: string | null; nextAt?: number | null; decision?: string | null;
  reason?: string | null; planState?: string | null; watches?: PriceWatch[] | null;
  planExpiresAt?: number | null;
  cooldownUntil?: number | null;
};

export type PriceWatch = {
  source: string; direction: string; price: string; invalidation?: string | null; until: number;
};

export type TradingRun = {
  id: string; taskId: string; revision: number; name: string; symbol: string; timeframe: string;
  environment: string; cause: string; state: string; createdAt: number; updatedAt: number;
  errorCode?: string | null; answer?: string; recommendation?: string; tradePlans?: TradePlan[];
  watches?: PriceWatch[];
  suggestedPlan?: Pick<TradePlan, 'side' | 'entryPrice' | 'stopLossPrice' | 'takeProfitPrices'>;
  analysisNotes?: string[];
  planMonitor?: {
    status: string; reason?: string | null; expiresAt?: number; lastBarEnd?: string; revision?: number;
    touchAt?: string; reviewAt?: number;
  };
};
export type TradingRunPage = {items: TradingRun[]; nextCursor: string | null};

export async function automationRequest<T>(getToken: () => string | null, path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const token = getToken();
  if (!token) throw new Error('COPILOT_AUTH_REQUIRED');
  const response = await fetch(resolveRequestUrl('/spec/copilot/automation' + path), {
    method, signal, credentials: 'include',
    headers: {Authorization: 'Bearer ' + token, Accept: 'application/json', 'X-ATI-CSRF': '1', 'Content-Type': 'application/json'},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 204) return undefined as T;
  const value = await response.json().catch(() => null);
  if (!response.ok) throw new Error((typeof value?.detail === 'string' ? value.detail : value?.detail?.code) ?? 'COPILOT_AUTOMATION_UNAVAILABLE');
  return value as T;
}

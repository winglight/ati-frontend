import { cleanup, render, waitFor } from '@testing-library/react';
import CombinationReports from './CombinationReports';
import type { Combination } from './reportsApi';

const assert = (value: unknown, message: string): void => { if (!value) throw new Error(message); };
const originalFetch = globalThis.fetch;
const originalSetInterval = globalThis.setInterval;
const originalClearInterval = globalThis.clearInterval;
const pollingTimers = new Map<ReturnType<typeof setInterval>, number>();
globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => {
  const timer = originalSetInterval(...args);
  if (args[1] === 5000 || args[1] === 30000) pollingTimers.set(timer, args[1]);
  return timer;
}) as typeof setInterval;
globalThis.clearInterval = ((timer: ReturnType<typeof setInterval>) => {
  pollingTimers.delete(timer);
  originalClearInterval(timer);
}) as typeof clearInterval;
let combination: Combination = {
  comboId: 'pending-combo', screenerId: 's', screenerName: 'Pending history', packageId: 1,
  strategyName: 'Frozen strategy', versionLabel: 'v6', autoUpdate: false, autoUpdateAvailable: true,
  revision: 1, dataState: 'WAITING_DATA', lifetimeBacktestDays: 0, completeDays: 0, targetDays: 1,
  historyStart: '2026-10-16', targetDate: '2026-10-16', updatedAt: '2026-10-17T00:00:00Z',
  netRealizedPnl: null, grossRealizedPnl: null, fees: null, tradeCount: 0, winRate: null,
  currency: 'USD', profitFactor: null,
  days: [{ date: '2026-10-16', state: 'WAITING_DATA', reason: 'HISTORICAL_ARCHIVE_PENDING', jobId: 'durable-job' }],
};
globalThis.fetch = async () => new Response(JSON.stringify({ items: [combination] }));
try {
  const view = render(<CombinationReports token="test-report-token" />);
  await waitFor(() => assert([...pollingTimers.values()].includes(30000), 'Waiting historical data keeps a slower durable-job poll'));
  combination = { ...combination, dataState: 'RUNNING', days: [{ date: '2026-10-16', state: 'RUNNING', reason: null, jobId: 'durable-job' }] };
  view.rerender(<CombinationReports token="test-report-token" refreshVersion={1} />);
  await waitFor(() => assert(pollingTimers.size === 1 && [...pollingTimers.values()][0] === 5000, 'Active job replaces slow timer with one five-second poll'));
  combination = { ...combination, dataState: 'COMPLETE', days: [{ date: '2026-10-16', state: 'COMPLETE', reason: null, jobId: 'durable-job' }] };
  view.rerender(<CombinationReports token="test-report-token" refreshVersion={2} />);
  await waitFor(() => assert(pollingTimers.size === 0, 'Terminal job stops polling'));
  combination = { ...combination, dataState: 'WAITING_DATA', days: [{ date: '2026-10-16', state: 'WAITING_DATA', reason: 'WAITING', jobId: 'durable-job' }] };
  view.rerender(<CombinationReports token="test-report-token" refreshVersion={3} />);
  await waitFor(() => assert(pollingTimers.size === 1, 'Resumed waiting state resumes one timer'));
  cleanup();
  assert(pollingTimers.size === 0, 'Leaving reports clears polling');
} finally {
  cleanup(); globalThis.fetch = originalFetch;
  globalThis.setInterval = originalSetInterval; globalThis.clearInterval = originalClearInterval;
}
console.log('Combination durable waiting-data polling regression passed');

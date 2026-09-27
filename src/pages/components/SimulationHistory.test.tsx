import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import SimulationHistory from './SimulationHistory';

const originalFetch = globalThis.fetch;
const calls: { path: string; signal: AbortSignal; method: string }[] = [];
let finishDetail: ((value: Response) => void) | undefined;
globalThis.fetch = async (url, init) => {
  const path = String(url);
  calls.push({ path, signal: init?.signal as AbortSignal, method: init?.method ?? 'GET' });
  if (path.includes('?limit=')) return new Response(JSON.stringify({
    items: [{ archiveId: 'archive-1', sim_run_id: 'archive-1', status: 'completed', created_at: '2026-09-01', trade_candidate_json: { symbol: 'SPY' } }],
    nextOffset: null
  }));
  return new Promise<Response>((resolve) => { finishDetail = resolve; });
};

try {
  const view = render(<SimulationHistory token="test-token" />);
  await waitFor(() => assert(view.getByText('SPY')));
  fireEvent.click(view.getByRole('button', { name: 'archive-1' }));
  await waitFor(() => assert.equal(calls.length, 2));
  await act(async () => {
    finishDetail?.(new Response(JSON.stringify({ run: { sim_run_id: 'archive-1' }, result: { summary_json: { expected_pnl: 5 } }, executionPlans: [] })));
  });
  assert(view.getByText(/expected_pnl/));
  assert(calls.every((call) => call.method === 'GET' && call.path.includes('/api/reports/simulation-history')));
  assert.equal(view.queryByRole('button', { name: /创建|启动|保存|取消任务/ }), null);
  assert.equal(view.queryByRole('textbox'), null);
  view.unmount();
  assert(calls.every((call) => call.signal.aborted));
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
}

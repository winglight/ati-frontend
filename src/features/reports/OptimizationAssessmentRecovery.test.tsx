import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import OptimizationReports from './OptimizationReports';
const originalFetch = globalThis.fetch;
let finish: ((response: Response) => void) | undefined;
let previews = 0;
globalThis.fetch = async (input) => {
  const url = String(input);
  if (url.endsWith('/preview')) { previews++; return new Promise(resolve => { finish = resolve; }); }
  return new Response(JSON.stringify({ items: url.endsWith('/strategies') ? [{ packageId: 1, name: 'Synthetic recovery fixture' }] : [] }));
};
try {
  const view = render(<OptimizationReports token="fixture" period={{ grain: 'month', anchorDate: '2026-11-04' }} />);
  fireEvent.click(view.getByRole('button', { name: /Cloud Studio 研究/ }));
  const trigger = view.getByRole('button', { name: '评估策略' });
  trigger.focus(); fireEvent.click(trigger);
  await waitFor(() => assert(view.getByLabelText('Synthetic recovery fixture')));
  fireEvent.click(view.getByLabelText('Synthetic recovery fixture'));
  fireEvent.click(view.getByRole('button', { name: '预览评估' }));
  fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(view.queryByRole('dialog'), null);
  assert.equal(document.activeElement, trigger);
  fireEvent.click(trigger);
  assert.equal(previews, 1);
  assert.equal((view.getByRole('button', { name: '读取证据…' }) as HTMLButtonElement).disabled, true);
  await act(async () => { finish!(new Response(JSON.stringify({ id: 'synthetic-preview', name: 'Synthetic recovery fixture', evidence: { ledger: { metrics: { netRealizedPnl: '1', currency: 'USD', realizedTradeCount: 1, tradeCount: 0 }, quality: { status: 'PARTIAL' } } } }))); });
  const dialog = view.getByRole('dialog', { name: '评估策略' });
  assert(within(dialog).getByRole('button', { name: '创建评估任务' }));
  fireEvent.click(within(dialog).getByRole('button', { name: '重新选择策略' }));
  assert.equal((view.getByLabelText('Synthetic recovery fixture') as HTMLInputElement).checked, true);
  assert.equal(previews, 1, 'Closing, reopening and selecting again do not repeat a pending preview');
} finally { cleanup(); globalThis.fetch = originalFetch; }

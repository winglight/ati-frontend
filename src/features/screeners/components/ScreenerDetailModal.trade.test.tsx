import assert from 'node:assert/strict';
import { it } from 'node:test';
import { useState } from 'react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import ScreenerDetailModal from './ScreenerDetailModal';

it('closes a dashboard Trade flow after successful deployment without opening details', async () => {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    calls.push(`${init?.method ?? 'GET'} ${path}`);
    const payload = path === '/specs/packages' ? { items: [{ id: 1, name: 'Test strategy', lifecycleStatus: 'published', latestVersionId: 2 }] }
      : path.endsWith('/risk-ee/editable') ? { risk: {}, ee: {}, thresholds: [] }
      : path.endsWith('/risk-ee/editable/resolve') ? { riskManagementSpec: {}, executionEngineSpec: {} }
      : path.startsWith('/specs/deployments') ? { deploymentId: 123, status: 'RUNNING' }
      : path.endsWith('/runtime/candidates') || path.includes('/catalog/') ? { items: [] }
      : { id: 's1', name: 'Test screener', runtime: { timezone: 'America/New_York' }, discoverySources: [], filters: [], customFields: [], fields: [], actions: {}, adapterBinding: {} };
    return new Response(JSON.stringify(payload), { status: 200 });
  };
  const store = configureStore({ reducer: () => ({ auth: { token: 'test-token' }, screeners: { recentEventsById: {} } }) });
  function Harness() {
    const [open, setOpen] = useState(true);
    return <Provider store={store}>{open ? <ScreenerDetailModal
      item={{ definition: { id: 's1', name: 'Test screener' }, runtime: { state: 'RUNNING' } }}
      initialTab="results" initialCandidateAction="trade" initialSymbol="BIYA"
      onClose={() => setOpen(false)} onChanged={() => undefined}
    /> : <div>Dashboard</div>}</Provider>;
  }
  try {
    const view = render(<Harness />);
    const review = await view.findByRole('button', { name: '检查部署设置' });
    await waitFor(() => assert.equal((review as HTMLButtonElement).disabled, false));
    fireEvent.click(review);
    fireEvent.click(await view.findByRole('button', { name: '确认创建并启动' }));
    await view.findByText('Dashboard');
    assert.equal(view.queryByRole('dialog'), null);
    assert.equal(calls.filter((call) => call === 'POST /specs/deployments').length, 1);
    assert.equal(calls.filter((call) => call === 'POST /specs/deployments/123/start').length, 1);
  } finally {
    cleanup();
    globalThis.fetch = originalFetch;
  }
});

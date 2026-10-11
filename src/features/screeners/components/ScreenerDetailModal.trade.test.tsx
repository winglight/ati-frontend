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
    const create = await view.findByRole('button', { name: '创建并启动' });
    await waitFor(() => assert.equal((create as HTMLButtonElement).disabled, false));
    assert.equal(view.queryByRole('button', { name: '确认创建并启动' }), null);
    fireEvent.click(create);
    await view.findByText('Dashboard');
    assert.equal(view.queryByRole('dialog'), null);
    assert.equal(calls.filter((call) => call === 'POST /specs/deployments').length, 1);
    assert.equal(calls.filter((call) => call === 'POST /specs/deployments/123/start').length, 1);
  } finally {
    cleanup();
    globalThis.fetch = originalFetch;
  }
});

it('remembers the selected strategy after closing and falls back when it is unavailable', async () => {
  const originalFetch = globalThis.fetch;
  const storageKey = 'ati.deployment.lastStrategyPackageId';
  let packages = [
    { id: 1, name: 'First', lifecycleStatus: 'published', latestVersionId: 2 },
    { id: 4, name: 'Previous', lifecycleStatus: 'published', latestVersionId: 5 },
  ];
  window.localStorage.setItem(storageKey, '4');
  globalThis.fetch = async (input) => {
    const path = new URL(String(input)).pathname;
    return new Response(JSON.stringify(path === '/specs/packages' ? { items: packages }
      : path.endsWith('/risk-ee/editable') ? { risk: {}, ee: {}, thresholds: [] } : { items: [] }));
  };
  const store = configureStore({ reducer: () => ({ auth: { token: 'test-token' }, screeners: { recentEventsById: {} } }) });
  const modal = () => render(<Provider store={store}><ScreenerDetailModal item={null}
    initialCandidateAction="trade" initialSymbol="AAPL" onClose={() => undefined} onChanged={() => undefined} /></Provider>);
  try {
    let view = modal();
    await waitFor(() => assert.equal((view.getByRole('combobox') as HTMLSelectElement).value, '4'));
    fireEvent.change(view.getByRole('combobox'), { target: { value: '1' } });
    await waitFor(() => assert.equal(window.localStorage.getItem(storageKey), '1'));
    view.unmount();
    view = modal();
    await waitFor(() => assert.equal((view.getByRole('combobox') as HTMLSelectElement).value, '1'));
    view.unmount();
    packages = [packages[1]];
    view = modal();
    await waitFor(() => assert.equal((view.getByRole('combobox') as HTMLSelectElement).value, '4'));
    await waitFor(() => assert.equal((view.getByRole('button', { name: '创建并启动' }) as HTMLButtonElement).disabled, false));
  } finally {
    cleanup();
    window.localStorage.removeItem(storageKey);
    globalThis.fetch = originalFetch;
  }
});

it('retries starting the created deployment without creating a second one', async () => {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  let starts = 0;
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    calls.push(`${init?.method ?? 'GET'} ${path}`);
    if (path.endsWith('/start') && ++starts === 1) return new Response(JSON.stringify({ detail: 'Start failed' }), { status: 500 });
    const payload = path === '/specs/packages' ? { items: [{ id: 1, name: 'Test strategy', lifecycleStatus: 'published', latestVersionId: 2 }] }
      : path.endsWith('/risk-ee/editable') ? { risk: {}, ee: {}, thresholds: [] }
      : path.endsWith('/risk-ee/editable/resolve') ? { riskManagementSpec: {}, executionEngineSpec: {} }
      : path.startsWith('/specs/deployments') ? { deploymentId: 123, status: 'RUNNING' } : { items: [] };
    return new Response(JSON.stringify(payload));
  };
  const store = configureStore({ reducer: () => ({ auth: { token: 'test-token' }, screeners: { recentEventsById: {} } }) });
  let closed = false;
  try {
    const view = render(<Provider store={store}><ScreenerDetailModal item={null}
      initialCandidateAction="trade" initialSymbol="AAPL" onClose={() => { closed = true; }} onChanged={() => undefined} /></Provider>);
    const create = view.getByRole('button', { name: '创建并启动' });
    await waitFor(() => assert.equal((create as HTMLButtonElement).disabled, false));
    fireEvent.click(create);
    const retry = await view.findByRole('button', { name: '重试启动此部署' });
    await waitFor(() => assert.equal((retry as HTMLButtonElement).disabled, false));
    assert.equal(view.getByRole('combobox').closest('fieldset')?.disabled, true);
    assert.equal(closed, false);
    fireEvent.click(retry);
    await waitFor(() => assert.equal(closed, true));
    assert.equal(calls.filter((call) => call === 'POST /specs/deployments').length, 1);
    assert.equal(calls.filter((call) => call === 'POST /specs/deployments/123/start').length, 2);
  } finally {
    cleanup();
    globalThis.fetch = originalFetch;
    window.localStorage.removeItem('ati.deployment.lastStrategyPackageId');
  }
});

it('uses the edited inputs when retrying a failed creation', async () => {
  const originalFetch = globalThis.fetch;
  let resolves = 0;
  let submittedQuantity = 0;
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/risk-ee/editable/resolve') && ++resolves === 1) {
      return new Response(JSON.stringify({ detail: 'Invalid overlay' }), { status: 400 });
    }
    if (path === '/specs/deployments') submittedQuantity = JSON.parse(String(init?.body)).runtimeOverride.quantity;
    const payload = path === '/specs/packages' ? { items: [{ id: 1, name: 'Test strategy', lifecycleStatus: 'published', latestVersionId: 2 }] }
      : path.endsWith('/risk-ee/editable') ? { risk: {}, ee: {}, thresholds: [] }
      : path.endsWith('/risk-ee/editable/resolve') ? { riskManagementSpec: {}, executionEngineSpec: {} }
      : path.startsWith('/specs/deployments') ? { deploymentId: 123, status: 'RUNNING' } : { items: [] };
    return new Response(JSON.stringify(payload));
  };
  const store = configureStore({ reducer: () => ({ auth: { token: 'test-token' }, screeners: { recentEventsById: {} } }) });
  let closed = false;
  try {
    const view = render(<Provider store={store}><ScreenerDetailModal item={null}
      initialCandidateAction="trade" initialSymbol="AAPL" onClose={() => { closed = true; }} onChanged={() => undefined} /></Provider>);
    const create = view.getByRole('button', { name: '创建并启动' });
    await waitFor(() => assert.equal((create as HTMLButtonElement).disabled, false));
    fireEvent.click(create);
    await view.findByRole('alert');
    await waitFor(() => assert.equal((create as HTMLButtonElement).disabled, false));
    fireEvent.change(view.getByLabelText('交易数量'), { target: { value: '20' } });
    fireEvent.click(create);
    await waitFor(() => assert.equal(closed, true));
    assert.equal(resolves, 2);
    assert.equal(submittedQuantity, 20);
  } finally {
    cleanup();
    globalThis.fetch = originalFetch;
    window.localStorage.removeItem('ati.deployment.lastStrategyPackageId');
  }
});

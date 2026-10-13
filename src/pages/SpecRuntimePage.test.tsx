import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { setLanguage } from '../i18n/index.js';
import SpecRuntimePage from './SpecRuntimePage.js';
import toastReducer from '../store/slices/toastSlice.js';

const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};
const packages = [1, 2].map((id) => ({
  id, packageKey: `spec-${id}`, name: `SPEC ${id}`, schemaVersion: 'v1',
  packageType: 'STRATEGY_PACKAGE', lifecycleStatus: 'published', sourceType: 'local',
  latestVersionId: id, latestVersionNo: 1
}));
const initialDeployments = [1, 2, 3].map((id) => ({
  deploymentId: id, packageId: id === 3 ? 2 : 1, versionId: 1,
  packageKey: `spec-${id === 3 ? 2 : 1}`, packageName: 'Example SPEC',
  versionNo: 1, versionLabel: 'v1', runtimeProfileKey: 'strategy-spec-service-default',
  status: 'stopped', runtimeState: {}, runtimeOverride: {}, subscriptionBindings: [],
  compatibilitySnapshot: {}, deploymentValidation: {}, deploymentVersion: 1
}));
let deployments = [...initialDeployments];
let failId: number | null = null;
const deletes: number[] = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const path = new URL(String(input), 'http://localhost').pathname;
  const match = path.match(/\/specs\/deployments\/(\d+)$/);
  if (init?.method === 'DELETE' && match) {
    const id = Number(match[1]);
    deletes.push(id);
    if (id === failId) return new Response(JSON.stringify({ detail: 'delete_failed' }), { status: 500 });
    deployments = deployments.filter((item) => item.deploymentId !== id);
    return new Response(null, { status: 204 });
  }
  let payload: unknown = {};
  if (path.endsWith('/specs/packages')) payload = { items: packages };
  else if (path.endsWith('/specs/deployments')) payload = { items: deployments };
  else if (/\/specs\/packages\/\d+$/.test(path)) payload = { package: packages[Number(path.split('/').pop()) - 1], versions: [], agentStrategy: false };
  else if (match) payload = deployments.find((item) => item.deploymentId === Number(match[1]));
  else if (path.endsWith('/risk-ee/summary')) payload = { validation: { ok: true, issues: [] }, editable: {}, display: {} };
  else if (path.endsWith('/baseline')) payload = null;
  else if (path.endsWith('/runtime/summary')) payload = { packageCount: packages.length, deploymentCount: deployments.length, activeDeploymentCount: 0 };
  return new Response(JSON.stringify(payload), { status: 200 });
}) as typeof fetch;

const makeStore = (admin = true, demo = false) => configureStore({
  reducer: {
    auth: () => ({ token: `test-${admin}-${demo}`, user: { roles: admin ? ['admin'] : [] } }),
    system: () => ({ info: { demoMode: demo } }),
    toast: toastReducer
  }
});
const mount = (admin = true, demo = false) => {
  const store = makeStore(admin, demo);
  const view = render(<Provider store={store}><MemoryRouter><SpecRuntimePage /></MemoryRouter></Provider>);
  return { view, store };
};

try {
  await act(async () => { setLanguage('en'); });
  const { view, store } = mount();
  await waitFor(() => assert(!view.getByRole('button', { name: 'Delete all deployments' }).hasAttribute('disabled'), 'bulk deletion should be available after loading'));
  await waitFor(() => assert(view.getAllByRole('button', { name: 'Delete' }).length === 2, 'selected package and deployment should load'));
  const deleteButtons = view.getAllByRole('button', { name: 'Delete' });
  for (const button of deleteButtons) {
    fireEvent.click(button);
    const dialog = view.getByRole('dialog');
    assert(document.activeElement === within(dialog).getByRole('button', { name: 'Delete' }), 'individual delete confirmation should focus Delete');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  }
  fireEvent.click(view.getByRole('button', { name: 'Delete all deployments' }));
  let dialog = view.getByRole('dialog');
  assert(dialog.textContent?.includes('all 3 deployments across every SPEC'), 'confirmation must include deployments in other packages');
  assert(document.activeElement === within(dialog).getByRole('button', { name: 'Delete' }), 'bulk confirmation should focus Delete');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  assert(deletes.length === 0, 'Cancel must not delete anything');

  failId = 2;
  fireEvent.click(view.getByRole('button', { name: 'Delete all deployments' }));
  dialog = view.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
  await waitFor(() => assert(deletes.length === 3 && !view.getByRole('button', { name: 'Delete all deployments' }).hasAttribute('disabled'), 'batch should complete despite one failure'));
  assert(deletes.join(',') === '1,2,3', 'batch should delete every confirmed deployment exactly once');
  assert(deployments.length === 1 && deployments[0].deploymentId === 2, 'failed deployments must remain available for retry');
  await waitFor(() => assert(JSON.stringify(store.getState().toast).includes('#2:'), 'failure feedback must identify the failed deployment'));
  failId = null;
  fireEvent.click(view.getByRole('button', { name: 'Delete all deployments' }));
  dialog = view.getByRole('dialog');
  assert(dialog.textContent?.includes('all 1 deployments'), 'retry should confirm only the remaining deployment');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
  await waitFor(() => assert(deployments.length === 0 && view.getByRole('button', { name: 'Delete all deployments' }).hasAttribute('disabled'), 'successful deletion should clear the list'));
  cleanup();

  deployments = [...initialDeployments];
  const nonAdmin = mount(false);
  await waitFor(() => assert(nonAdmin.view.getByText('SPEC 1'), 'non-admin view should load'));
  assert(nonAdmin.view.getByRole('button', { name: 'Delete all deployments' }).hasAttribute('disabled'), 'bulk delete must enforce admin access');
  cleanup();
  const demo = mount(true, true);
  await waitFor(() => assert(!demo.view.getByRole('button', { name: 'Delete all deployments' }).hasAttribute('disabled'), 'demo view should load'));
  fireEvent.click(demo.view.getByRole('button', { name: 'Delete all deployments' }));
  assert(demo.view.queryByRole('dialog') === null && deletes.length === 4, 'demo mode must block bulk deletion');
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
}

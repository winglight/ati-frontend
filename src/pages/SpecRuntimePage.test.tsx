import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { setLanguage } from '../i18n/index.js';
import StrategyManagementPage from '../features/workbench/StrategiesPage.js';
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
const cloudImports: unknown[] = [];
let cloudReads = 0;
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
  if (path.endsWith('/specs/cloud/workflows')) {
    cloudReads++;
    payload = { items: [
      { workflowId: 'cloud-a', name: 'Cloud strategy', status: 'draft', symbol: 'MNQ', timeframe: '5m', versionNumber: 4,
        sourceAuditId: 'audit-a', sourceAuditTitle: 'Audit A', sourceBranchTitle: 'Branch A',
        latestBacktest: { totalPnl: -123.45, annualizedReturn: 1.75, sharpeRatio: 0 }, updatedAt: '2026-11-18T12:00:00Z' },
      { workflowId: 'older', name: 'Legacy cloud strategy', status: 'draft' },
    ] };
  } else if (path.endsWith('/specs/cloud/workflows/import')) {
    cloudImports.push(JSON.parse(String(init?.body)));
    payload = {
      importResult: { ok: true, accepted: true, issues: [], summary: { packageKey: 'spec-1', versionLabel: 'v1' } },
      package: packages[0], version: { id: 1, versionLabel: 'v1' },
    };
  } else if (path.endsWith('/specs/packages')) payload = { items: packages };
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
  const view = render(<Provider store={store}><MemoryRouter><StrategyManagementPage /></MemoryRouter></Provider>);
  return { view, store };
};

try {
  await act(async () => { setLanguage('en'); });
  const { view, store } = mount();
  await waitFor(() => assert(view.getByRole('heading', {name: 'Strategy Management'}), 'canonical strategy management page should load'));
  assert(view.queryByRole('dialog') === null, 'overview must not put forms on the page or open a dialog on entry');
  assert(view.getByRole('link', {name: 'EE'}).getAttribute('href') === '/exit-engine', 'EE keeps its original entry on the merged page');
  assert(view.getByRole('link', {name: 'Reports'}).getAttribute('href') === '/reports', 'Reports keeps its original entry on the merged page');
  assert(view.getByRole('button', {name: 'Performance'}), 'native performance entry remains available from either layer');
  assert(!view.container.querySelector('a[href="/spec-runtime"]'), 'only the retired Specs page entry is removed');
  const importEntry = view.getByRole('button', { name: 'Import from Studio' });
  assert(importEntry.className === view.getByRole('button', { name: 'Performance' }).className, 'header import uses the toolbar button style');
  assert(cloudReads === 0, 'closed import modal must not load Studio strategies');
  fireEvent.click(importEntry);
  const importDialog = within(view.getByRole('dialog', { name: 'Import strategies' }));
  const importTable = within(await importDialog.findByRole('table', { name: 'Studio strategies' }));
  assert(importTable.getAllByRole('columnheader').map(header => header.textContent).join('|') === 'Strategy name|Research provenance|Version|PnL|ANN|Sharpe|Updated|Actions', 'table must match the Studio strategy columns');
  const [, currentStrategy, legacyStrategy] = importTable.getAllByRole('row');
  assert(within(currentStrategy).getAllByRole('cell').slice(2, 6).map(cell => cell.textContent).join('|') === 'v4|-123.45|175%|0', 'metrics must preserve values and units');
  assert(within(legacyStrategy).getAllByRole('cell').slice(2, 6).every(cell => cell.textContent === '—'), 'older catalog rows show missing values');
  assert(!importDialog.queryByText('draft') && !importDialog.queryByText('Import from Studio'), 'obsolete badge and copy must be absent');
  const refresh = importDialog.getByRole('button', { name: 'Refresh Studio strategies' });
  assert(refresh.querySelector('svg') && !refresh.textContent?.trim(), 'refresh is icon-only');
  fireEvent.click(refresh);
  await waitFor(() => assert(cloudReads === 2 && !refresh.hasAttribute('disabled'), 'explicit refresh reads the catalogue once'));
  assert(!cloudImports.length, 'listing and refresh do not import');
  const importIcon = within(currentStrategy).getByRole('button', { name: 'Import Cloud strategy' });
  assert(importIcon.querySelector('svg') && !importIcon.textContent?.trim() && importIcon.closest('td') === currentStrategy.lastElementChild, 'import is an icon in the rightmost cell');
  fireEvent.click(importIcon);
  await waitFor(() => assert(JSON.stringify(cloudImports) === '[{"workflowId":"cloud-a","overwriteExisting":false}]', 'only the explicitly selected strategy is imported'));
  fireEvent.click(importDialog.getByRole('button', { name: 'Close' }));

  const openDetails = async (name: string) => {
    const dialogs = view.queryAllByRole('dialog');
    if (dialogs.length) fireEvent.click(within(dialogs[0]).getByRole('button', {name: 'Close'}));
    const row = view.getByText(name, {selector: 'strong'}).closest('tr');
    if (!row) throw new Error('Missing strategy row');
    fireEvent.click(within(row).getByRole('button', {name: 'View rules'}));
    await waitFor(() => assert(view.getByRole('dialog', {name}), 'strategy details should open in a modal'));
    await waitFor(() => assert(view.getByRole('button', {name: 'Delete all deployments'}), 'strategy detail should finish loading'));
  };
  await openDetails('SPEC 1');
  await waitFor(() => assert(!view.getByRole('button', { name: 'Delete all deployments' }).hasAttribute('disabled'), 'bulk deletion should be available after loading'));
  await waitFor(() => assert(view.getAllByRole('button', { name: 'Delete' }).length === 2, 'selected package and deployment should load'));
  const bulkDeleteButton = view.getByRole('button', { name: 'Delete all deployments' });
  assert(bulkDeleteButton.nextElementSibling === view.getAllByRole('button', { name: 'Delete' })[0], 'bulk delete must be immediately before the SPEC Delete button');
  assert(bulkDeleteButton.closest('section')?.contains(view.getByRole('heading', { name: 'Strategy details' })), 'bulk delete must be in SPEC Detail, outside the overview');
  const deleteButtons = view.getAllByRole('button', { name: 'Delete' });
  for (const button of deleteButtons) {
    fireEvent.click(button);
    const dialog = view.getAllByRole('dialog').slice(-1)[0];
    assert(document.activeElement === within(dialog).getByRole('button', { name: 'Delete' }), 'individual delete confirmation should focus Delete');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  }
  fireEvent.click(view.getByRole('button', { name: 'Delete all deployments' }));
  let dialog = view.getAllByRole('dialog').slice(-1)[0];
  assert(dialog.textContent?.includes('all 2 deployments for SPEC “SPEC 1”'), 'confirmation must name the selected SPEC and count only its deployments');
  assert(document.activeElement === within(dialog).getByRole('button', { name: 'Delete' }), 'bulk confirmation should focus Delete');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  assert(deletes.length === 0, 'Cancel must not delete anything');

  await openDetails('SPEC 2');
  fireEvent.click(view.getByRole('button', { name: 'Delete all deployments' }));
  dialog = view.getAllByRole('dialog').slice(-1)[0];
  assert(dialog.textContent?.includes('all 1 deployments for SPEC “SPEC 2”'), 'switching SPEC must update the deletion scope');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await openDetails('SPEC 1');

  failId = 2;
  fireEvent.click(view.getByRole('button', { name: 'Delete all deployments' }));
  dialog = view.getAllByRole('dialog').slice(-1)[0];
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
  await waitFor(() => assert(deletes.length === 2 && !view.getByRole('button', { name: 'Delete all deployments' }).hasAttribute('disabled'), 'batch should complete despite one failure'));
  assert(deletes.join(',') === '1,2', 'batch must only delete deployments belonging to the confirmed SPEC');
  assert(deployments.map((item) => item.deploymentId).join(',') === '2,3', 'failed deployments and other SPEC deployments must remain');
  await waitFor(() => assert(JSON.stringify(store.getState().toast).includes('#2:'), 'failure feedback must identify the failed deployment'));
  failId = null;
  fireEvent.click(view.getByRole('button', { name: 'Delete all deployments' }));
  dialog = view.getAllByRole('dialog').slice(-1)[0];
  assert(dialog.textContent?.includes('all 1 deployments for SPEC “SPEC 1”'), 'retry should confirm only the remaining deployment in the selected SPEC');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
  await waitFor(() => assert(deployments.length === 1 && view.getByRole('button', { name: 'Delete all deployments' }).hasAttribute('disabled'), 'bulk delete must be disabled when the selected SPEC has no deployments, even if other SPECs have deployments'));
  assert(deployments[0].deploymentId === 3 && deletes.join(',') === '1,2,2', 'retry must preserve other SPEC deployments');
  assert(view.getAllByRole('button', {name: 'View rules'}).length === 2, 'bulk deployment deletion must preserve strategy definitions');
  await openDetails('SPEC 2');
  await waitFor(() => assert(!view.getByRole('button', { name: 'Delete all deployments' }).hasAttribute('disabled'), 'another SPEC should retain its deployments'));
  fireEvent.click(view.getByRole('button', { name: 'Delete all deployments' }));
  dialog = view.getAllByRole('dialog').slice(-1)[0];
  assert(dialog.textContent?.includes('all 1 deployments for SPEC “SPEC 2”'), 'the next batch must target the newly selected SPEC');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
  await waitFor(() => assert(deployments.length === 0 && view.getByRole('button', { name: 'Delete all deployments' }).hasAttribute('disabled'), 'deleting the second SPEC deployments should clear its list'));
  cleanup();

  deployments = [...initialDeployments];
  const nonAdmin = mount(false);
  await waitFor(() => assert(nonAdmin.view.getByText('SPEC 1'), 'non-admin view should load'));
  fireEvent.click(nonAdmin.view.getAllByRole('button', {name: 'View rules'})[0]);
  await waitFor(() => assert(nonAdmin.view.getByRole('button', {name: 'Delete all deployments'}), 'non-admin detail should load'));
  assert(nonAdmin.view.getByRole('button', { name: 'Delete all deployments' }).hasAttribute('disabled'), 'bulk delete must enforce admin access');
  cleanup();
  const demo = mount(true, true);
  await waitFor(() => assert(demo.view.getAllByRole('button', {name: 'View rules'}).length === 2, 'demo definitions should load'));
  fireEvent.click(demo.view.getAllByRole('button', {name: 'View rules'})[0]);
  await waitFor(() => assert(!demo.view.getByRole('button', { name: 'Delete all deployments' }).hasAttribute('disabled'), 'demo view should load'));
  fireEvent.click(demo.view.getByRole('button', { name: 'Delete all deployments' }));
  assert(demo.view.queryAllByRole('dialog').length === 1 && deletes.length === 4, 'demo mode must block bulk deletion');
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
}

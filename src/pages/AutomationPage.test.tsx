import assert from 'node:assert/strict';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import i18n from '@i18n';
import { store } from '@store/index';
import AutomationPage from './AutomationPage';

await i18n.changeLanguage('en');
const initial = store.getState();
const fixture = configureStore({ reducer: () => ({ ...initial, auth: { ...initial.auth,
  token: 'local-fixture', user: { username: 'owner', roles: ['admin'], expiresAt: '2099-01-01T00:00:00Z' }
} }) });
const originalFetch = globalThis.fetch;
const requests: string[] = [];
let finishRevoke: (() => void) | undefined;
globalThis.fetch = async (input, init) => {
  const url = String(input); requests.push(url);
  assert(!url.includes('broyustudio') && !url.includes('/license/cloud/'), 'Hub must not contact Studio');
  if (url.includes('/api/automation/catalog')) return new Response(JSON.stringify({endpoint: 'https://trading.example.test/automation/mcp', defaultScopes: ['local-runtime:connect','local-runtime:read','local-runtime:research'], scopes: [], tools: [{name:'local_runtime_replay',description:'Native local replay',requiredScopes:['local-runtime:research']}]}));
  if (url.includes('/api/auth/mcp/grants') && init?.method === 'POST') {
    assert((init.headers as Record<string,string>)['X-ATI-CSRF'] === '1');
    await new Promise<void>(resolve => { finishRevoke = resolve; });
    return new Response(null, {status:204});
  }
  if (url.includes('/api/auth/mcp/grants')) return new Response(JSON.stringify({items:[{id:'fixture-grant',client_id:'fixture-client',scopes:['local-runtime:read'],resource:'https://trading.example.test/automation/mcp',active:true}],nextOffset:null}));
  if (url.includes('/api/automation/audit')) return new Response(JSON.stringify({items:[],nextCursor:null}));
  throw new Error(`Unexpected fetch: ${url}`);
};
try {
  const view = render(<Provider store={fixture}><MemoryRouter><AutomationPage /></MemoryRouter></Provider>);
  await waitFor(() => assert(view.getByText('local_runtime_replay')));
  assert(requests.every(url => url.includes('/api/automation/catalog')));
  assert(view.getByText(/14-day free membership trial/));
  const connect = view.getByRole('button', {name:'Connect Agent'});
  connect.focus(); fireEvent.click(connect);
  const dialog = view.getByRole('dialog', {name:'Connect a local Agent'});
  await waitFor(() => assert(dialog.contains(document.activeElement)));
  fireEvent.click(dialog); assert(view.queryByRole('dialog'));
  fireEvent.keyDown(document, {key:'Escape'});
  assert.equal(view.queryByRole('dialog'), null); assert.equal(document.activeElement, connect);
  fireEvent.click(view.getByRole('tab', {name:'Authorized clients'}));
  await waitFor(() => assert(view.getByText('fixture-client')));
  assert(!requests.some(url => url.includes('/api/automation/audit')));
  const revoke = view.getByRole('button', {name:'Revoke grant'});
  revoke.focus(); fireEvent.click(revoke);
  fireEvent.click(view.getByRole('button', {name:'Confirm revocation'}));
  await waitFor(() => assert(finishRevoke));
  fireEvent.keyDown(document, {key:'Escape'});
  assert.equal(view.queryByRole('dialog'), null); assert.equal(document.activeElement, revoke);
  finishRevoke!();
  await waitFor(() => assert(view.getByText('Grant revoked, including its refresh credentials.')));
  assert.equal(requests.filter(url => url.includes('/revoke')).length, 1, 'Closing a dialog cannot duplicate revocation');
  fireEvent.click(view.getByRole('tab', {name:'Activity'}));
  await waitFor(() => assert(view.getByText('No activity yet.')));
  assert(requests.some(url => url.includes('/api/automation/audit')));
  assert(!requests.some(url => url.includes('/spec/llm/provider')), 'Hidden provider dialog does not load configuration');
} finally { cleanup(); globalThis.fetch = originalFetch; }
console.log('AI/MCP tabs load on demand, retain optional trial, scoped connection and dismissible grant management');

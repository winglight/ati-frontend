import assert from 'node:assert/strict';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import i18n from '@i18n';
import { store } from '@store/index';
import TopBar from './TopBar';

await i18n.changeLanguage('en');
const initial = store.getState();
const fixture = configureStore({ reducer: () => ({ ...initial,
  auth: { ...initial.auth, token: 'local-fixture', user: { username: 'local-owner', roles: ['admin'], expiresAt: '2099-01-01T00:00:00Z' } },
  license: { ...initial.license, status: 'succeeded' as const, snapshot: {
    license_state: 'expired_hard', activation_required: true, environment_id: null,
    runtime_lease: null, allowed_services: [], service_policies: {}, available_plans: [],
    onboarding_reason: null, activation_session_id: null, install_id: 'synthetic-local', machine_fingerprint_hash: 'fixture',
    subscription: { status: 'inactive', plan_code: null, billing_interval: 'monthly', trial_days: 0,
      trial_ends_at: null, current_period_end: null, auto_convert_to_billing_interval: 'monthly' }
  } }
}) });
const originalFetch = globalThis.fetch;
const requests: string[] = [];
globalThis.fetch = async (input) => {
  const url = String(input); requests.push(url);
  assert(!url.includes('/license/cloud/') && !url.includes('broyustudio'), 'Opening local UI must not contact Studio');
  if (url.includes('/.well-known/')) {
    return new Response(JSON.stringify({ resource: 'http://localhost/automation/mcp' }));
  }
  if (url.includes('/spec/llm/provider')) {
    return new Response(JSON.stringify({
      providerType: 'local_agent', name: 'Local Agent', model: 'codex', baseUrl: 'local-agent://installed',
      enabled: true, timeoutSeconds: 120, apiKeyConfigured: false, configured: true
    }));
  }
  return new Response(JSON.stringify({ items: [], nextOffset: null }), { status: 200 });
};
let logs = 0;
try {
  const view = render(<Provider store={fixture}><MemoryRouter><TopBar onOpenData={() => {}} onOpenNotifications={() => {}}
    onOpenLogs={() => { logs++; }} onOpenConfiguration={() => {}} onOpenBrokerAccounts={() => {}} /></MemoryRouter></Provider>);
  const ai = view.getByRole('button', { name: /^AI$/ });
  const pnl = view.getByRole('button', { name: 'Calendar' });
  assert.equal(ai.nextElementSibling?.firstElementChild, pnl);
  assert.equal(view.queryByRole('button', { name: 'AI / MCP' }), null);
  fireEvent.click(ai);
  assert(view.getByRole('dialog', { name: 'Local AI Provider' }));
  await waitFor(() => assert(view.getByText('http://localhost/automation/mcp')));
  fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(document.activeElement, ai);
  fireEvent.click(view.getByRole('button', { name: 'Logs' }));
  assert.equal(logs, 1, 'Local features remain usable without binding or an active membership');
  fireEvent.click(view.getByRole('button', {name: /local-owner/}));
  const trigger = view.getByRole('button', { name: 'Bind cloud user' });
  trigger.focus(); fireEvent.click(trigger);
  const dialog = view.getByRole('dialog', { name: 'Optional: link Studio' });
  assert(dialog.textContent?.includes('once per account'));
  assert(dialog.textContent?.includes('Credits are not included'));
  await waitFor(() => assert(dialog.contains(document.activeElement)));
  fireEvent.click(dialog);
  assert(view.queryByRole('dialog'));
  fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(view.queryByRole('dialog'), null);
  assert.equal(document.activeElement, trigger);
  fireEvent.click(trigger);
  fireEvent.click(view.getByRole('button', { name: 'Continue locally' }));
  assert.equal(view.queryByRole('dialog'), null);
  assert.equal(requests.filter(url => url.includes('/license/cloud/')).length, 0);
} finally { cleanup(); globalThis.fetch = originalFetch; }
console.log('Standalone local features and optional fourteen-day trial invitation retain dismissal and focus behavior');

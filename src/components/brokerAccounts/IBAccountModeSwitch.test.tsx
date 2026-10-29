import assert from 'node:assert/strict';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import i18n from '@i18n';
import IBAccountModeSwitch from './IBAccountModeSwitch';
import type { IBModeSnapshot } from '@services/ibAccountModeApi';

await i18n.changeLanguage('en');
const original = globalThis.fetch;
let state: IBModeSnapshot = { profile_id: 'ibkr_paper', mode: 'paper', connected: true,
  identity_hash: 'native-paper', gate_active: false, recovery_required: false, operation: null };
const writes: Array<{ body: Record<string, unknown>; key: string | null }> = [];
let loseResponse = false;
globalThis.fetch = async (_input, init) => {
  if (init?.method === 'POST') {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    writes.push({ body, key: new Headers(init.headers).get('Idempotency-Key') });
    if (loseResponse) throw new Error('acknowledgement lost');
    const mode = body.mode as 'paper' | 'live';
    state = { ...state, mode, identity_hash: `native-${mode}`, operation: { operation_id: 'test-op',
      status: 'completed', previous_adapter_id: 'paper', target_adapter_id: mode } };
    return new Response(JSON.stringify(state.operation));
  }
  return new Response(JSON.stringify(state));
};
try {
  const ui = render(<IBAccountModeSwitch token="fixture" profileId="ibkr_paper" readOnly={false} />);
  await waitFor(() => assert.equal((ui.getByRole('button', { name: 'Switch to LIVE' }) as HTMLButtonElement).disabled, false));
  assert((ui.getByRole('button', { name: 'Switch to PAPER' }) as HTMLButtonElement).disabled);
  fireEvent.click(ui.getByRole('button', { name: 'Switch to LIVE' }));
  fireEvent.click(ui.getByRole('button', { name: 'Cancel' }));
  assert.equal(writes.length, 0);
  fireEvent.click(ui.getByRole('button', { name: 'Switch to LIVE' }));
  const confirm = ui.getByRole('button', { name: 'Confirm connection switch' }) as HTMLButtonElement;
  assert(confirm.disabled);
  fireEvent.click(ui.getByRole('checkbox', { name: /real-money LIVE/ }));
  fireEvent.click(confirm); fireEvent.click(confirm);
  await waitFor(() => assert.equal(writes.length, 1));
  assert.deepEqual(writes[0].body, { mode: 'live', expected_mode: 'paper', expected_identity_hash: 'native-paper', confirm_live: true });
  assert(writes[0].key);
  await waitFor(() => assert((ui.getByRole('button', { name: 'Switch to LIVE' }) as HTMLButtonElement).disabled));
  cleanup();

  state = { ...state, mode: 'paper', identity_hash: 'native-paper', operation: null };
  loseResponse = true;
  const lost = render(<IBAccountModeSwitch token="fixture" profileId="ibkr_paper" readOnly={false} />);
  await waitFor(() => assert.equal((lost.getByRole('button', { name: 'Switch to LIVE' }) as HTMLButtonElement).disabled, false));
  fireEvent.click(lost.getByRole('button', { name: 'Switch to LIVE' }));
  fireEvent.click(lost.getByRole('checkbox', { name: /real-money LIVE/ }));
  fireEvent.click(lost.getByRole('button', { name: 'Confirm connection switch' }));
  await lost.findByRole('alert');
  assert((lost.getByRole('button', { name: 'Switch to LIVE' }) as HTMLButtonElement).disabled);
  assert.equal(writes.length, 2);
  fireEvent.click(lost.getByRole('button', { name: 'Refresh switch status' }));
  await waitFor(() => assert.equal((lost.getByRole('button', { name: 'Switch to LIVE' }) as HTMLButtonElement).disabled, false));
  assert.equal(writes.length, 2);
  cleanup();
  // Terminal status can be saved a moment before the admission gate clears.
  // Keep reading until that gate clears instead of stranding disabled controls.
  let gateReads = 0;
  state = { ...state, operation: { operation_id: 'gate-race', status: 'completed', previous_adapter_id: 'paper', target_adapter_id: 'paper' } };
  globalThis.fetch = async () => new Response(JSON.stringify({ ...state, gate_active: ++gateReads === 1 }));
  const race = render(<IBAccountModeSwitch token="fixture" profileId="ibkr_paper" readOnly={false} />);
  await waitFor(() => assert.equal((race.getByRole('button', { name: 'Switch to LIVE' }) as HTMLButtonElement).disabled, false), { timeout: 3500 });
  assert.equal(gateReads, 2);
  assert.equal(writes.length, 2);
  cleanup();
  const readonly = render(<IBAccountModeSwitch token="fixture" profileId="ibkr_paper" readOnly />);
  assert.equal(readonly.queryByRole('button'), null);
} finally { cleanup(); globalThis.fetch = original; }

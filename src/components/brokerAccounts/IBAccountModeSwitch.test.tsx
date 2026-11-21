import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import i18n from '@i18n';
import IBAccountModeSwitch from './IBAccountModeSwitch';
import type { IBModeSnapshot } from '@services/ibAccountModeApi';

await i18n.changeLanguage('en');
const original = globalThis.fetch;
const originalSocket = globalThis.WebSocket, originalWindowSocket = window.WebSocket;
class FakeSocket extends window.EventTarget {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  static latest: FakeSocket | undefined;
  readyState = FakeSocket.CONNECTING;
  constructor() { super(); FakeSocket.latest = this; }
  send() {}
  close() { this.readyState = FakeSocket.CLOSED; }
  open() { this.readyState = FakeSocket.OPEN; this.dispatchEvent(new window.Event('open')); }
  pushed(profileId: string) {
    this.dispatchEvent(new window.MessageEvent('message', {data: JSON.stringify({
      type:'event', event:'broker.profile.operation', payload:{profile_id:profileId, operation_type:'ib_account_mode'}
    })}));
  }
}
globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
window.WebSocket = globalThis.WebSocket;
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
  assert(ui.getByText('Stop strategies and cancel open orders before switching. Strategies stay stopped after switching.'));
  assert((ui.getByRole('button', { name: 'Switch to PAPER' }) as HTMLButtonElement).disabled);
  assert.equal(ui.getByRole('button', { name: 'Refresh switch status' }).className, ui.getByRole('button', { name: 'Switch to PAPER' }).className, 'refresh uses the shared secondary button style');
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
  // The terminal status can be persisted before its gate clears. The
  // post-clear push, rather than elapsed time, must enable the switch.
  let gateReads = 0, gateActive = true;
  FakeSocket.latest = undefined;
  state = { ...state, operation: { operation_id: 'gate-race', status: 'completed', previous_adapter_id: 'paper', target_adapter_id: 'paper' } };
  globalThis.fetch = async () => {
    gateReads++;
    return new Response(JSON.stringify({ ...state, gate_active: gateActive }));
  };
  const race = render(<IBAccountModeSwitch token="fixture" profileId="ibkr_paper" readOnly={false} />);
  await waitFor(() => { assert.equal(gateReads, 1); assert(FakeSocket.latest); });
  const socket = FakeSocket.latest!;
  act(() => socket.open());
  await waitFor(() => assert.equal(gateReads, 2));
  assert((race.getByRole('button', { name: 'Switch to LIVE' }) as HTMLButtonElement).disabled);
  gateActive = false;
  act(() => socket.pushed('another_profile'));
  assert.equal(gateReads, 2);
  act(() => socket.pushed('ibkr_paper'));
  await waitFor(() => assert.equal((race.getByRole('button', { name: 'Switch to LIVE' }) as HTMLButtonElement).disabled, false));
  assert.equal(gateReads, 3);
  assert.equal(writes.length, 2);
  cleanup();
  const readonly = render(<IBAccountModeSwitch token="fixture" profileId="ibkr_paper" readOnly />);
  assert.equal(readonly.queryByRole('button'), null);
} finally { cleanup(); globalThis.fetch = original; globalThis.WebSocket = originalSocket; window.WebSocket = originalWindowSocket; }

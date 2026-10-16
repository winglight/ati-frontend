import { render, cleanup, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { store } from '@store/index';
import { browserSession } from '@services/browserSession';
import { checkCurrentEula } from '@store/thunks/auth';
import AppShell from '@components/layout/AppShell';

class FakeWebSocket extends EventTarget {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  constructor(_url: string) { super(); FakeWebSocket.instances.push(this); }
  send(_data: string) { /* Synthetic socket sends no network traffic. */ }
  close() { this.readyState = 3; }
}
Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: FakeWebSocket });
let accepted = false;
const token = `e30.${btoa(JSON.stringify({ sub: 'fixture-user', exp: 4102444800 }))}.signature`;
globalThis.fetch = async (input) => new Response(JSON.stringify(String(input).includes('/api/login')
  ? { access_token: token }
  : { version: 'v1', content: 'Fixture terms', accepted, accepted_version: accepted ? 'v1' : null }), { status: 200 });
await browserSession.authenticate('fixture-user', 'synthetic-only');
await store.dispatch(checkCurrentEula());
render(<Provider store={store}><MemoryRouter><AppShell><p>Protected route fixture</p></AppShell></MemoryRouter></Provider>);
if (FakeWebSocket.instances.length) throw new Error('Notification bootstrap must not connect before consent');
accepted = true;
await act(async () => { await store.dispatch(checkCurrentEula()); });
if (Number(FakeWebSocket.instances.length) !== 1) throw new Error('Accepted identity should start one notification connection');
accepted = false;
await act(async () => { await store.dispatch(checkCurrentEula()); });
if (FakeWebSocket.instances[0].readyState !== FakeWebSocket.CLOSED) throw new Error('Revoked consent must stop notification business traffic');
cleanup();
console.log('Actual AppShell notification bootstrap waits for consent and disconnects on revocation');

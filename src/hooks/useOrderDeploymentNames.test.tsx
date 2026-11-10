import assert from 'node:assert/strict';
import {it} from 'node:test';
import {configureStore} from '@reduxjs/toolkit';
import {Provider} from 'react-redux';
import {act, cleanup, render, waitFor} from '@testing-library/react';
import type {OrderItem} from '@features/dashboard/types';
import {store, type RootState} from '@store/index';
import {useOrderDeploymentNames} from './useOrderDeploymentNames';

const order: OrderItem = {id: 'fixture', adapterId: 'fixture', symbol: 'QQQ', side: 'sell', type: 'market', quantity: 1, filled: 1, status: 'filled', source: 'strategy', strategy: 'spec-deployment:43', updatedAt: '2026-11-09T12:00:00Z'};
function Names({orders}: {orders: OrderItem[]}) {
  const names = useOrderDeploymentNames(orders);
  return <output>{names[43] ?? 'unknown'}</output>;
}
function makeStore(token: string) {
  const initial = store.getState();
  const base = {...initial, auth: {...initial.auth, token}};
  return configureStore({reducer: (state: RootState = base, action) => action.type === 'fixture/logout'
    ? {...state, auth: {...state.auth, token: null}} : state});
}

it('resolves missing names from the deployment catalog without repeated reads on price updates', async () => {
  const original = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requests.push(String(input));
    return new Response(JSON.stringify({items: [{deploymentId: 43, packageId: 7, versionId: 9, packageName: 'Actual strategy'}]}), {status: 200});
  }) as typeof fetch;
  const testStore = makeStore('fixture-name-resolution');
  const view = render(<Provider store={testStore}><Names orders={[order]}/></Provider>);
  try {
    await waitFor(() => assert.equal(view.getByRole('status').textContent, 'Actual strategy'));
    view.rerender(<Provider store={testStore}><Names orders={[{...order, fillPrice: 677.52}]}/></Provider>);
    await act(async () => {await Promise.resolve();});
    assert.equal(requests.length, 1);
    assert(new URL(requests[0], 'http://localhost').pathname.endsWith('/specs/deployments'));
    await act(async () => {testStore.dispatch({type: 'fixture/logout'});});
    assert.equal(view.getByRole('status').textContent, 'unknown');
  } finally {cleanup(); globalThis.fetch = original;}
});

it('does not fetch metadata when names are already supplied by orders', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {calls++; throw new Error('Unexpected network call');}) as typeof fetch;
  const testStore = makeStore('fixture-known-name');
  render(<Provider store={testStore}><Names orders={[{...order, strategyName: 'Verified strategy'}]}/></Provider>);
  try {await act(async () => {await Promise.resolve();}); assert.equal(calls, 0);}
  finally {cleanup(); globalThis.fetch = original;}
});

it('ignores an in-flight name response after logout', async () => {
  const original = globalThis.fetch;
  let finish!: (response: Response) => void;
  globalThis.fetch = (() => new Promise<Response>(resolve => {finish = resolve;})) as typeof fetch;
  const testStore = makeStore('fixture-pending-name');
  const view = render(<Provider store={testStore}><Names orders={[order]}/></Provider>);
  try {
    await waitFor(() => assert.equal(typeof finish, 'function'));
    await act(async () => {
      testStore.dispatch({type: 'fixture/logout'});
      finish(new Response(JSON.stringify({items: [{deploymentId: 43, packageId: 7, versionId: 9, packageName: 'Private old name'}]}), {status: 200}));
    });
    assert.equal(view.getByRole('status').textContent, 'unknown');
  } finally {cleanup(); globalThis.fetch = original;}
});

it('keeps the fallback usable when optional metadata lookup fails', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({detail: 'unavailable'}), {status: 503})) as typeof fetch;
  const testStore = makeStore('fixture-failed-name');
  const view = render(<Provider store={testStore}><Names orders={[order]}/></Provider>);
  try {await act(async () => {for(let i=0;i<10;i++)await Promise.resolve();}); assert.equal(view.getByRole('status').textContent, 'unknown');}
  finally {cleanup(); globalThis.fetch = original;}
});

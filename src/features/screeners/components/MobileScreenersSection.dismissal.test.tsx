import assert from 'node:assert/strict';
import { it } from 'node:test';
import { useState } from 'react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import Modal from '@components/modals/Modal';
import {store as applicationStore} from '@store/index';
import { initialScreenersState } from '@store/slices/screenersSlice';
import MobileScreenersSection from './MobileScreenersSection';

const store = configureStore({ reducer: () => ({
  auth: { token: null },
  screeners: {
    ...initialScreenersState,
    order: ['one'],
    itemsById: { one: { definition: { id: 'one', name: 'Mobile screener' }, runtime: { state: 'RUNNING', summary: { candidateCount: 3 } } } }
  }
}) });

it('closes the mobile screener summary with Escape and backdrop, preserving content clicks and focus', async () => {
  const view = render(<Provider store={store}><MobileScreenersSection /></Provider>);
  try {
    const trigger = view.getByRole('button', { name: /Mobile screener/ });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = view.getByRole('dialog', { name: 'Mobile screener' });
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    await waitFor(() => assert.equal(document.activeElement, dialog));
    fireEvent.click(dialog);
    assert(view.queryByRole('dialog', { name: 'Mobile screener' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(view.queryByRole('dialog', { name: 'Mobile screener' }), null);
    await waitFor(() => assert.equal(document.activeElement, trigger));
    fireEvent.click(trigger);
    fireEvent.click(view.getByRole('button', { name: /Close Screener summary|关闭 Screener 摘要/ }));
    assert.equal(view.queryByRole('dialog', { name: 'Mobile screener' }), null);
  } finally { cleanup(); }
});

it('keeps an underlying modal open when dismissing its mobile screener summary', () => {
  function Harness() {
    const [open, setOpen] = useState(true);
    return <Provider store={store}><Modal open={open} title="Screeners parent" onClose={() => setOpen(false)}><MobileScreenersSection /></Modal></Provider>;
  }
  const view = render(<Harness />);
  try {
    fireEvent.click(view.getByRole('button', { name: /Mobile screener/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(view.queryByRole('dialog', { name: 'Mobile screener' }), null);
    assert(view.queryByRole('dialog', { name: 'Screeners parent' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(view.queryByRole('dialog', { name: 'Screeners parent' }), null);
  } finally { cleanup(); }
});


it('uses an explicit refresh result until a newer candidate push replaces it, without reading hidden dashboards', async () => {
  const originalFetch = globalThis.fetch, originalSocket = globalThis.WebSocket;
  const urls:string[] = [];
  globalThis.WebSocket = class {
    static OPEN=1;static CONNECTING=0;static CLOSED=3;
    readyState=0;addEventListener() {} removeEventListener() {} close() {} send() {}
  } as unknown as typeof WebSocket;
  const candidate = (price:number) => ({items:[{symbol:'VISIBLE',fields:{price}}],total:1});
  const base = applicationStore.getState();
  const initial = {...base,auth:{...base.auth,token:'mobile-fixture'},screeners:{...initialScreenersState,
    order:['visible','hidden'],itemsById:{visible:{definition:{id:'visible',name:'Visible'},runtime:null,recentCandidates:candidate(10)},
      hidden:{definition:{id:'hidden',name:'Hidden'},runtime:null}}}};
  const local = configureStore({reducer:(state=initial,action) => action.type === 'fixture/push'
    ? {...state,screeners:{...state.screeners,itemsById:{...state.screeners.itemsById,visible:{...state.screeners.itemsById.visible,recentCandidates:candidate(30)}}}}
    : state});
  globalThis.fetch = async input => {
    const url = String(input);urls.push(url);
    return new Response(JSON.stringify(url.includes('/runtime/candidates') ? candidate(20) : {items:[]}),{status:200});
  };
  const view = render(<Provider store={local}><MobileScreenersSection reloadRequest={0}/></Provider>);
  try {
    await waitFor(() => assert(view.getByText('10')));
    view.rerender(<Provider store={local}><MobileScreenersSection reloadRequest={1}/></Provider>);
    await waitFor(() => assert(view.getByText('20')));
    await act(async () => {local.dispatch({type:'fixture/push'});});
    await waitFor(() => assert(view.getByText('30')));
    assert.equal(urls.filter(url=>url.includes('/runtime/candidates')).length,1);
    assert(urls.every(url=>!url.includes('/hidden/') && !url.includes('/runtime/dashboard')));
  } finally {cleanup();globalThis.fetch=originalFetch;globalThis.WebSocket=originalSocket;}
});


it('renders an empty or loading scanner list before a selected candidate projection exists', () => {
  const empty = configureStore({reducer:() => ({auth:{token:null},screeners:initialScreenersState})});
  const view = render(<Provider store={empty}><MobileScreenersSection/></Provider>);
  try {assert(view.getByText(/No screeners|暂无 Screener/));} finally {cleanup();}
});

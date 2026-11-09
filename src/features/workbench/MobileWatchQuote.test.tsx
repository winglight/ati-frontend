import assert from 'node:assert/strict';
import {it} from 'node:test';
import {configureStore} from '@reduxjs/toolkit';
import {Provider} from 'react-redux';
import {act, cleanup, render} from '@testing-library/react';
import {store, type RootState} from '@store/index';
import authReducer, {setToken} from '@store/slices/authSlice';
import MobileWatchQuote, {mobileWatchQuoteTransport} from './MobileWatchQuote';

it('subscribes only visible quotes, accepts matching pushes and releases hidden/authenticated scope work', async () => {
  const originalObserver = globalThis.IntersectionObserver;
  const originalSubscribe = mobileWatchQuoteTransport.subscribe;
  const originalFetch = globalThis.fetch;
  let visibility: IntersectionObserverCallback = () => undefined;
  let reads = 0, disposed = 0;
  const calls: Array<Parameters<typeof originalSubscribe>[0]> = [];
  const sent: unknown[] = [];
  globalThis.IntersectionObserver = class {
    constructor(callback: IntersectionObserverCallback) {visibility = callback;}
    observe() {} disconnect() {} unobserve() {} takeRecords() {return [];}
  } as unknown as typeof IntersectionObserver;
  globalThis.fetch = async () => {reads++; throw Error('Quote tiles must use pushes, not REST');};
  mobileWatchQuoteTransport.subscribe = options => {
    calls.push(options);
    queueMicrotask(() => options.onOpen?.(new Event('open')));
    return {send:value => {sent.push(value);return true;}, isOpen:()=>true, dispose:()=>{disposed++;}};
  };
  const initial = store.getState();
  const base = {...initial,auth:{...initial.auth,token:'visible-quote-fixture'}};
  const local = configureStore({reducer:(state:RootState = base, action) => ({...state,auth:authReducer(state.auth,action)})});
  const view = render(<Provider store={local}><div data-mobile-watchlist><MobileWatchQuote symbol="AAPL" onOpen={()=>undefined}/></div></Provider>);
  const visible = async (isIntersecting:boolean) => {await act(async () => visibility([{isIntersecting} as IntersectionObserverEntry],{} as IntersectionObserver));};
  try {
    assert.equal(calls.length,0,'hidden cards must not subscribe');
    await visible(true);
    assert.deepEqual(sent,[{action:'subscribe',topics:['market.price.latest'],symbol:'AAPL'}]);
    await act(async () => calls[0].onMessage?.(JSON.stringify({type:'ack',snapshot:{'market.price.latest-AAPL':{symbol:'AAPL',last:12.5}}})));
    assert(view.getByText('12.50'));
    await act(async () => calls[0].onMessage?.(JSON.stringify({type:'event',event:'market.price.latest-AAPL',payload:{symbol:'NVDA',last:999}})));
    assert(view.getByText('12.50'),'a neighboring symbol cannot replace the requested quote');
    await act(async () => local.dispatch(setToken('renewed-in-same-session')));
    assert.equal(calls.length,1,'token renewal does not resubscribe a stable scope');
    await visible(false);
    assert.equal(disposed,1);
    await act(async () => calls[0].onMessage?.(JSON.stringify({type:'event',event:'market.price.latest-AAPL',payload:{symbol:'AAPL',last:99}})));
    assert.equal(view.queryByText('99.00'),null,'late pushes from disposed cards must be ignored');
    await visible(true);
    assert.equal(calls.length,2);
    assert.equal(reads,0);
    view.unmount();
    assert.equal(disposed,2);
  } finally {
    cleanup();globalThis.IntersectionObserver=originalObserver;mobileWatchQuoteTransport.subscribe=originalSubscribe;globalThis.fetch=originalFetch;
  }
});

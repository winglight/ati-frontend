import assert from 'node:assert/strict';
import {it} from 'node:test';
import {configureStore} from '@reduxjs/toolkit';
import {store,type RootState} from '@store/index';
import reducer from '@store/slices/brokerRuntimeSlice';
import {loadBrokerRuntime} from './brokerRuntime';

it('shares one initial adapter request across consumers, route mounts and reconnects, with explicit refresh after changes',async()=>{
  const fetch=globalThis.fetch;let reads=0,release:()=>void=()=>{};
  globalThis.fetch=async(input)=>{assert.match(String(input),/\/runtime\/broker-adapters\/selector$/);reads++;await new Promise<void>(resolve=>{release=resolve;});return new Response(JSON.stringify({profiles:[],active_profile_id:null}),{status:200});};
  const base=store.getState();const local=configureStore({reducer:(state:RootState=base,action)=>({...state,brokerRuntime:reducer(action.type==='test/logout'?undefined:state.brokerRuntime,action)})});
  try {
    const first=local.dispatch(loadBrokerRuntime());
    await local.dispatch(loadBrokerRuntime());await local.dispatch(loadBrokerRuntime({refresh:true}));
    assert.equal(reads,1,'concurrent consumers share the in-flight request');release();await first;
    for(let i=0;i<8;i++)await local.dispatch(loadBrokerRuntime());
    assert.equal(reads,1,'navigation and websocket open callbacks reuse the session snapshot');
    const refreshed=local.dispatch(loadBrokerRuntime({refresh:true}));assert.equal(reads,2);release();await refreshed;
    local.dispatch({type:'test/logout'});
    const old=local.dispatch(loadBrokerRuntime());local.dispatch({type:'test/logout'});release();await old;
    assert.equal(local.getState().brokerRuntime.loadStatus,'idle','a late response cannot hydrate another login');
    const next=local.dispatch(loadBrokerRuntime());assert.equal(reads,4);release();await next;
  }finally{globalThis.fetch=fetch;}
});

it('does not repeatedly retry a failed initial adapter request on each page',async()=>{
  const fetch=globalThis.fetch;let reads=0;
  globalThis.fetch=async()=>{reads++;return new Response(JSON.stringify({detail:'Unavailable'}),{status:503});};
  const base=store.getState();const local=configureStore({reducer:(state:RootState=base,action)=>({...state,brokerRuntime:reducer(state.brokerRuntime,action)})});
  try{await local.dispatch(loadBrokerRuntime());await local.dispatch(loadBrokerRuntime());assert.equal(reads,1);assert.equal(local.getState().brokerRuntime.loadStatus,'failed');await local.dispatch(loadBrokerRuntime({refresh:true}));assert.equal(reads,2);}finally{globalThis.fetch=fetch;}
});

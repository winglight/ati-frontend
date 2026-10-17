import assert from 'node:assert/strict';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { setLanguage } from '@i18n';
import SpecPerformanceModal from './SpecPerformanceModal';

const state = { auth: {token:'test'}, brokerRuntime: { activeProfileId:'paper', profiles:[{profileId:'paper',brokerAccountId:'account-a'}] } };
const store = configureStore({reducer: (current=state, action) => action.type==='test/account'
  ? {...current,brokerRuntime:{...current.brokerRuntime,profiles:[{profileId:'paper',brokerAccountId:String(action.payload)}]}} : current});
const originalFetch = globalThis.fetch;
const pending: Array<(value: unknown)=>void> = [];
globalThis.fetch = async input => {
  assert.match(String(input), /specs\/performance\/deployments/);
  return new Promise<Response>(resolve => pending.push(value=>resolve(new Response(JSON.stringify(value)))));
};
const payload = (name:string, status='PARTIAL') => ({items:[{
  deploymentId:-1, packageName:name, status:'1/1 running', netPnl:status==='INCOMPLETE'?null:197,
  realizedPnl:200,commission:3,tradeCount:1,filledOrderCount:2,
  quality:{status,issues:[]},reportingScope:{policy:'paper_matched_only',hasMatchedTrades:true}
}],summary:{totalRealizedPnl:200,totalCommission:3,totalTradeCount:1,activeDeploymentCount:1,
  quality:{status,issues:[]},reportingScope:{policy:'paper_matched_only',hasMatchedTrades:true}}});
try {
  await setLanguage('en');
  const view=render(<Provider store={store}><SpecPerformanceModal open onClose={()=>undefined}/></Provider>);
  await waitFor(()=>assert.equal(pending.length,1));
  await act(async()=>pending[0](payload('Old account')));
  await waitFor(()=>assert(view.queryByText('Old account')));
  assert(view.getByText('Old account').closest('tr')?.title.includes('PAPER realized'));
  await act(async()=>{store.dispatch({type:'test/account',payload:'account-b'});});
  await waitFor(()=>assert.equal(pending.length,2));
  assert.equal(view.queryByText('Old account'),null);
  await act(async()=>{store.dispatch({type:'test/account',payload:'account-c'});});
  await waitFor(()=>assert.equal(pending.length,3));
  await act(async()=>pending[2](payload('Current account','INCOMPLETE')));
  await waitFor(()=>assert(view.queryByText('Current account')));
  assert(view.getByText('Current account').closest('tr')?.title.includes('incomplete execution'));
  await act(async()=>pending[1](payload('Late old account')));
  assert.equal(view.queryByText('Late old account'),null);
  assert(view.queryByText('Current account'));
  cleanup();
} finally { globalThis.fetch=originalFetch; cleanup(); }

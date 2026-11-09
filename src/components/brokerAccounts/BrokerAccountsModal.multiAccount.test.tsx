import assert from 'node:assert/strict';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import BrokerAccountsModal from './BrokerAccountsModal';
import i18n from '@i18n';

await i18n.changeLanguage('en');
const originalFetch=globalThis.fetch;
const reads:string[]=[];
const profile={profile_id:'ib',adapter_type:'ibkr_paper',display_name:'IB connection',revision:3,configured:true,enabled:true,installed:true,active:true,management_mode:'deployment_singleton',credentials:{configured:false},broker_account:{id:'paper',masked:'*P'},fund_state:{equity:'12345',currency:'USD'}};
const group={profile_id:'ib',revision:3,execution_account_id:'paper',observed:{status:'REGISTERED',account_id:'live',environment:'LIVE',environment_source:'USER_CONFIRMED',masked:'*L'},accounts:[{id:'paper',masked:'*P',environment:'PAPER',environment_source:'USER_CONFIRMED',status:'active'},{id:'live',masked:'*L',environment:'LIVE',environment_source:'USER_CONFIRMED',status:'disabled'}]};
const store=configureStore({reducer:()=>({auth:{token:'fixture',user:{roles:['admin']}},system:{info:{demoMode:false}}})});
try {
  globalThis.fetch=async(input)=>{
    const url=String(input);reads.push(url);
    const result=url.includes('broker-adapter-types')?[]:url.endsWith('/accounts')?group:url.includes('equity')?{items:[]}:url.includes('/flex')?{}:{profiles:[{...profile,profile_id:'other',display_name:'Other saved account',active:false},profile]};
    return new Response(JSON.stringify(result));
  };
  const ui=render(<Provider store={store}><BrokerAccountsModal open onClose={()=>{}}/></Provider>);
  await ui.findByRole('button',{name:/View LIVE/});
  assert(ui.getByRole('heading',{name:'IB connection'}),'The active profile is selected even when an inactive profile sorts first');
  assert(!reads.some(url=>url.includes('/other/accounts')),'Opening the dialog does not load a hidden inactive account detail');
  fireEvent.click(ui.getByRole('button',{name:/View LIVE/}));
  await waitFor(()=>assert(reads.some(url=>url.includes('live')&&url.includes('equity'))));
  assert(!ui.queryByText('12345'),'another account must not inherit the execution account equity');
  fireEvent.click(ui.getByRole('button',{name:'Order settings'}));
  assert(ui.getByText(/This is not the execution target/));
  assert(!reads.some(url=>url.includes('order-settings')),'viewing retained account must not edit profile-current settings');
  assert.equal(ui.getByRole('button',{name:/View LIVE/}).getAttribute('aria-pressed'),'true');
} finally { cleanup();globalThis.fetch=originalFetch; }
console.log('Broker Accounts multi-account selection uses selected equity and prevents cross-account settings');

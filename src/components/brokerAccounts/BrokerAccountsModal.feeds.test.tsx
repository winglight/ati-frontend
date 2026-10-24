import assert from 'node:assert/strict';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import BrokerAccountsModal from './BrokerAccountsModal';
import i18n from '@i18n';

await i18n.changeLanguage('en');
const originalFetch = globalThis.fetch;
const writes: Array<Record<string, unknown>> = [];
const profile = {profile_id:'alpaca_paper',adapter_type:'alpaca_paper',display_name:'Alpaca test',config:{alpaca_data_feed:'sip',alpaca_options_feed:null},revision:7,configured:true,enabled:true,installed:true,management_mode:'api_multi_account',credentials:{configured:true}};
const adapter = {adapter_type:'alpaca_paper',display_name:'Alpaca',available:true,management_mode:'api_multi_account',config_schema_json:{properties:{alpaca_data_feed:{type:'string',title:'Stock data feed',enum:['iex','sip'],default:'iex'},alpaca_options_feed:{type:'string',title:'Options data feed',enum:['INDICATIVE','OPRA'],default:'INDICATIVE'}},required:['alpaca_data_feed']}};
const store = configureStore({reducer:()=>({auth:{token:'fixture',user:{roles:['admin']}},system:{info:{demoMode:false}}})});
try {
  globalThis.fetch = async (input, options) => {
    const url=String(input);
    if(options?.method==='PATCH') writes.push(JSON.parse(String(options.body)));
    const result=url.includes('broker-adapter-types')?[adapter]:url.includes('broker-accounts/alpaca_paper')?profile:{profiles:[profile],active_profile_id:null};
    return new Response(JSON.stringify(result),{status:200});
  };
  const ui=render(<Provider store={store}><BrokerAccountsModal open onClose={()=>{}} /></Provider>);
  fireEvent.click(await ui.findByText('Edit'));
  const stocks=ui.getByRole('combobox',{name:'Stock data feed'}) as HTMLSelectElement;
  const options=ui.getByRole('combobox',{name:'Options data feed'}) as HTMLSelectElement;
  assert.equal(stocks.value,'sip','editing retains the saved stock feed');
  assert.equal(options.value,'INDICATIVE','legacy profiles show their adapter default');
  assert.deepEqual(Array.from(stocks.options).map(item=>item.value),['iex','sip']);
  assert.deepEqual(Array.from(options.options).map(item=>item.value),['INDICATIVE','OPRA']);
  fireEvent.change(options,{target:{value:'OPRA'}});
  fireEvent.click(ui.getByText('Save changes'));
  await waitFor(()=>assert.equal(writes.length,1));
  assert.deepEqual(writes[0].config,{alpaca_data_feed:'sip',alpaca_options_feed:'OPRA'});
  assert.equal(writes[0].secret_action,'keep');
  await waitFor(()=>assert(ui.queryByText('Edit')));
  fireEvent.click(ui.getByText('Edit'));
  fireEvent.change(ui.getByRole('combobox',{name:'Stock data feed'}),{target:{value:'iex'}});
  fireEvent.click(ui.getByText('Save changes'));
  await waitFor(()=>assert.equal(writes.length,2));
  assert.deepEqual(writes[1].config,{alpaca_data_feed:'iex',alpaca_options_feed:'INDICATIVE'},'untouched visible default must be submitted');
} finally {cleanup();globalThis.fetch=originalFetch;}

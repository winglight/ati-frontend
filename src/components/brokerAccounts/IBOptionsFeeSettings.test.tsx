import assert from 'node:assert/strict';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import IBOptionsFeeSettings from './IBOptionsFeeSettings';
import type { BrokerAccountProfile, IBOptionFeeConfig } from '@services/brokerProfilesApi';
import i18n from '@i18n';

await i18n.changeLanguage('en');
const config: IBOptionFeeConfig = {
  schema_version: 'ibkr-us-options-profile.v1', source_version: 'official-fixture', plan: 'UNKNOWN',
  monthly_contracts: null, routing: 'SMART', direct_venue: null, customer_class: 'UNKNOWN', tax_rate: null,
  introducer_per_contract: null, introducer_per_order: null, basis: 'ESTIMATE'
};
const profile: BrokerAccountProfile = {
  profile_id:'ibkr_paper',adapter_type:'ibkr_paper',display_name:'IB',environment:'PAPER',
  management_mode:'deployment_singleton',enabled:true,installed:true,configured:true,active:true,
  lifecycle_status:'ready',configuration_status:'valid',config:{stock_fee:'preserved'},revision:7,credentials:{configured:true}
};
const settings = { configured:false,profile_id:'ibkr_paper',profile_revision:7,connection_revision:3,
  config:null,config_hash:null,default_draft:config,catalog:{source_version:'official-fixture',observed_date:'2026-11-14',orf_effective_from:'2026-11-01',occ_per_contract:'0.025',cat_per_contract:'0.0003',orf_per_contract:{BOX:'0.022'},
  options:{plan:['UNKNOWN','PRO','LITE'],routing:['SMART','DIRECT'],customer_class:['UNKNOWN','PUBLIC_CUSTOMER'],venues:[{value:'BOX',label:'BOX'}]}} };
const originalFetch = globalThis.fetch;
const requests: Array<{ method:string; headers:Headers; body:string }> = [];
let fail = true;
let saves = 0;
let release: ((value: Response) => void) | null = null;
let held = false;
try {
  globalThis.fetch = async (_input, options) => {
    const method=options?.method??'GET';
    requests.push({method,headers:new Headers(options?.headers),body:String(options?.body??'')});
    if(method==='GET')return new Response(JSON.stringify(settings));
    if(fail)throw new TypeError('fixture network loss after request');
    if(held)return new Promise<Response>(resolve=>{release=resolve;});
    return new Response(JSON.stringify({...profile,revision:8,config:{...profile.config,ib_options_fees:config}}));
  };
  const props={profile,actorKey:'fixture-actor-a',token:'fee-profile-fixture',readOnly:false,onSaved:async()=>{saves++;}};
  let view=render(<IBOptionsFeeSettings {...props}/>);
  assert.equal(requests.length,0,'summary does not read provider or poll');
  let trigger=view.getByText('Edit backtest fee rules');
  trigger.focus(); fireEvent.click(trigger);
  await waitFor(()=>assert(view.getByLabelText(/^Pricing plan/)));
  assert.equal(requests.length,1);
  assert.equal((view.getByLabelText(/^Pricing plan/) as HTMLSelectElement).value,'UNKNOWN','SDK unknown draft stays unknown');
  assert(view.getByRole('option',{name:'Unknown (account plan unverified)'}));
  assert(view.getByText('Official fee components and effective dates'));
  assert(view.getByText('OCC'));
  assert(view.getByText('0.025 USD/contract'));
  assert.equal((view.getByLabelText(/^Tax rate \(fraction\)/) as HTMLInputElement).value,'');
  assert.equal((view.getByLabelText(/^Monthly contracts/) as HTMLInputElement).value,'');
  fireEvent.change(view.getByLabelText(/^Pricing plan/),{target:{value:'LITE'}});
  fireEvent.keyDown(document,{key:'Escape'});
  await waitFor(()=>assert.equal(document.querySelector('[role="dialog"]'),null));
  assert.equal(document.activeElement,trigger,'ESC restores trigger focus');
  fireEvent.click(trigger);
  assert.equal((view.getByLabelText(/^Pricing plan/) as HTMLSelectElement).value,'LITE','unsaved draft survives close');
  fireEvent.click(view.getByLabelText(/^Pricing plan/));
  assert(document.querySelector('[role="dialog"]'),'content click keeps modal open');
  fireEvent.click(document.querySelector('[role="presentation"]')!);
  await waitFor(()=>assert.equal(document.querySelector('[role="dialog"]'),null));
  assert.equal(document.activeElement,trigger,'outside click restores focus');
  fireEvent.click(trigger);
  fireEvent.submit(document.querySelector('form')!);
  await waitFor(()=>assert(view.getByRole('alert').textContent?.includes('network loss')));
  const first=requests.find(r=>r.method==='PATCH')!;
  assert.equal(first.headers.get('If-Match'),'"7"');
  assert(first.headers.get('Idempotency-Key'));
  const body=JSON.parse(first.body);
  assert.equal(body.config.tax_rate,null); assert.equal(body.config.monthly_contracts,null);
  assert.equal(body.options_fee_source,'BROKER');
  assert.equal(body.config.plan,'LITE'); assert.equal(body.config.basis,'ESTIMATE');
  fireEvent.click(view.getByText('Close'));
  view.unmount();
  view=render(<IBOptionsFeeSettings {...props} token="fee-refreshed"/>);
  trigger=view.getByText('Edit backtest fee rules');
  fireEvent.click(trigger);
  fail=false;
  fireEvent.click(view.getByText('Retry original request'));
  await waitFor(()=>assert.equal(saves,1));
  const second=requests.filter(r=>r.method==='PATCH')[1];
  assert.equal(second.body,first.body);
  assert.equal(second.headers.get('Idempotency-Key'),first.headers.get('Idempotency-Key'));
  assert.equal(second.headers.get('If-Match'),first.headers.get('If-Match'));
  assert.equal(second.headers.get('Authorization'),'Bearer fee-refreshed','token refresh uses current credentials and original request identity');
  assert.equal(document.querySelector('[role="dialog"]'),null);

  // A parent close can unmount the entire settings subtree while its request is in flight.
  held=true;
  fireEvent.click(trigger);
  await waitFor(()=>assert(view.getByLabelText(/^Pricing plan/)));
  fireEvent.submit(document.querySelector('form')!);
  await waitFor(()=>assert(release));
  view.unmount();
  const other=render(<IBOptionsFeeSettings {...props} actorKey="different-actor" token="other-user-token"/>);
  fireEvent.click(other.getByText('Edit backtest fee rules'));
  await waitFor(()=>assert(other.getByLabelText(/^Pricing plan/)));
  assert.equal(other.queryByText('Retry original request'),null,'another user cannot inherit a pending request');
  assert.equal(requests.filter(r=>r.method==='PATCH').length,3);
  other.unmount();
  const resumed=render(<IBOptionsFeeSettings {...props} token="fee-refreshed-again"/>);
  fireEvent.click(resumed.getByText('Edit backtest fee rules'));
  assert(resumed.getByText(/The exact request is retained/));
  release!(new Response(JSON.stringify({...profile,revision:8})));
  await waitFor(()=>assert.equal(saves,2));
  await waitFor(()=>assert.equal(document.querySelector('[role="dialog"]'),null));
  assert.equal(requests.filter(r=>r.method==='PATCH').length,3,'remount does not duplicate the pending write');
} finally { globalThis.fetch=originalFetch; cleanup(); }

// Saved unknown assumptions remain explicit in Chinese and round-trip without inferred zeros/Pro.
await i18n.changeLanguage('zh');
let unknownSaves=0;
const unknownRequests: Array<Record<string, unknown>>=[];
let persistedUnknown=config;
const unknownProfile={...profile,revision:8,config:{...profile.config,ib_options_fees:config}};
try {
  globalThis.fetch=async (_input,options)=>{
    if(options?.method==='PATCH'){
      const payload=JSON.parse(String(options.body));unknownRequests.push(payload);persistedUnknown=payload.config;
      return new Response(JSON.stringify({...unknownProfile,revision:9}));
    }
    return new Response(JSON.stringify({...settings,configured:true,profile_revision:8,connection_revision:3,config:persistedUnknown}));
  };
  const view=render(<IBOptionsFeeSettings profile={unknownProfile} actorKey="unknown-roundtrip" token="fixture-current" readOnly={false} onSaved={async()=>{unknownSaves++;}}/>);
  assert(view.getByText(/已保存回测规则.*未知（账户计划未确认）/));
  fireEvent.click(view.getByText('编辑回测费用规则'));
  await waitFor(()=>assert(view.getByLabelText(/^费率计划/)));
  assert.equal((view.getByLabelText(/^费率计划/) as HTMLSelectElement).value,'UNKNOWN');
  assert(view.getByRole('option',{name:'未知（账户计划未确认）'}));
  fireEvent.change(view.getByLabelText(/^路由/),{target:{value:'DIRECT'}});
  const venue=view.getByLabelText(/^直连交易所/) as HTMLSelectElement;
  assert.equal(venue.value,'');assert.equal(venue.required,false,'unknown DIRECT venue is valid configuration');
  assert.equal(document.querySelector('form')!.checkValidity(),true,'unknown settings do not force invented venue facts');
  fireEvent.submit(document.querySelector('form')!);
  await waitFor(()=>assert.equal(unknownSaves,1));
  assert.deepEqual(unknownRequests[0],{config:{...config,routing:'DIRECT',direct_venue:null},options_fee_source:'BROKER'});
  assert.equal((unknownRequests[0].config as IBOptionFeeConfig).plan,'UNKNOWN');
  assert.equal((unknownRequests[0].config as IBOptionFeeConfig).tax_rate,null);
  fireEvent.click(view.getByText('编辑回测费用规则'));
  await waitFor(()=>assert.equal((view.getByLabelText(/^费率计划/) as HTMLSelectElement).value,'UNKNOWN'));
  assert.equal((view.getByLabelText(/^路由/) as HTMLSelectElement).value,'DIRECT');
  assert.equal((view.getByLabelText(/^直连交易所/) as HTMLSelectElement).value,'');
} finally {globalThis.fetch=originalFetch;cleanup();await i18n.changeLanguage('en');}

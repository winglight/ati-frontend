import assert from 'node:assert/strict';
import {act,cleanup,fireEvent,render,waitFor,within} from '@testing-library/react';
import {setLanguage} from '@i18n';
import AccountRiskExecutionSettings from './AccountRiskExecutionSettings';
import BrokerAccountRiskSettings from './BrokerAccountRiskSettings';
import type {AccountRiskExecutionSettings as Policy} from '@services/riskApi';

const originalFetch=globalThis.fetch;
const base={trailing_cooldown_seconds:3.5,exit_cooldown_seconds:5,default_reduce_fraction:.29};
const status=(payload:unknown,code=200)=>new Response(JSON.stringify(payload),{status:code});
const baseline='a'.repeat(64),changedBaseline='b'.repeat(64);
const dto=(account:string,version=0,settings:Policy=base,digest=baseline,binding:'VERIFIED'|'UNAVAILABLE'='VERIFIED')=>status({
  broker_account_id:account,schema_version:'account-risk-execution.v1',resource_version:version,
  source:version?'ACCOUNT':'LEGACY_ENV',settings,baseline_revision:digest,binding_status:binding,
});
type Call={account:string;method:string;body?:{expected_version:number;expected_baseline_revision?:string;settings:Policy}};
const calls:Call[]=[];
let handler:(call:Call)=>Response|Promise<Response>;
function scopeFetch(){
  globalThis.fetch=async(input,init)=>{
    const url=new URL(String(input),'https://fixture.invalid');
    assert(url.pathname.endsWith('/risk/account-execution-settings'),'execution section uses only the scoped policy route');
    const call={account:url.searchParams.get('broker_account_id')??'',method:init?.method??'GET',
      ...(init?.body?{body:JSON.parse(String(init.body))}:{})};
    calls.push(call);
    return handler(call);
  };
}
try{
  setLanguage('en');
  scopeFetch();
  let dirty:boolean|undefined;
  handler=call=>call.method==='GET'?dto(call.account):dto(call.account,1,call.body?.settings);
  const view=render(<AccountRiskExecutionSettings accountId="account/B" token="fake" readOnly={false} onDirtyChange={value=>{dirty=value;}}/>);
  const trailing=()=>view.getByLabelText('Trailing cooldown (seconds)') as HTMLInputElement;
  const reduction=()=>view.getByLabelText('Default position reduction (%)') as HTMLInputElement;
  const save=()=>view.getByRole('button',{name:'Save risk execution settings'}) as HTMLButtonElement;
  await waitFor(()=>assert(view.getByText(/These are the service’s current environment values/)));
  assert.equal(trailing().value,'3.5');
  assert.equal(reduction().value,'29');
  assert.deepEqual(calls,[{account:'account/B',method:'GET'}]);
  fireEvent.change(trailing(),{target:{value:'86401'}});
  assert(save().disabled);
  fireEvent.change(trailing(),{target:{value:'0'}});
  fireEvent.change(reduction(),{target:{value:'0'}});
  assert(save().disabled);
  fireEvent.change(reduction(),{target:{value:'37.5'}});
  assert(!save().disabled);
  assert.equal(dirty,true);
  fireEvent.click(save());
  await waitFor(()=>assert(view.getByText('Risk execution settings saved for this account.')));
  assert.equal(dirty,false);
  assert.deepEqual(calls[1],{account:'account/B',method:'PUT',
    body:{expected_version:0,expected_baseline_revision:baseline,settings:{trailing_cooldown_seconds:0,exit_cooldown_seconds:5,default_reduce_fraction:.375}}});

  cleanup();calls.length=0;
  handler=call=>dto(call.account,0,{...base,exit_cooldown_seconds:90001,default_reduce_fraction:1.2});
  const outOfRange=render(<AccountRiskExecutionSettings accountId="legacy-range" token="fake" readOnly={false} onDirtyChange={()=>{}}/>);
  await waitFor(()=>assert.equal((outOfRange.getByLabelText('Exit cooldown (seconds)') as HTMLInputElement).value,'90001'));
  assert.equal((outOfRange.getByLabelText('Default position reduction (%)') as HTMLInputElement).value,'120');
  assert((outOfRange.getByRole('button',{name:'Save risk execution settings'}) as HTMLButtonElement).disabled);
  assert.deepEqual(calls.map(c=>c.method),['GET'],'Out-of-range legacy values are shown without rewriting or clamping');

  cleanup(); calls.length=0;
  let version=3;
  handler=call=>call.method==='GET'?dto(call.account,version)
    :status({detail:'VERSION_CONFLICT'},409);
  const conflict=render(<AccountRiskExecutionSettings accountId="account-C" token="fake" readOnly={false} onDirtyChange={()=>{}}/>);
  await waitFor(()=>assert(conflict.getByText(/Showing settings stored for this account/)));
  fireEvent.click(conflict.getByRole('button',{name:'Save risk execution settings'}));
  await waitFor(()=>assert(conflict.getByRole('alert').textContent?.includes('service baseline changed')));
  assert.equal(calls[1]?.body?.expected_version,3);
  assert.equal(conflict.queryByRole('button',{name:'Save risk execution settings'}),null);
  version=4;
  handler=call=>call.method==='GET'?dto(call.account,version):dto(call.account,version+1,call.body?.settings);
  fireEvent.click(conflict.getByRole('button',{name:'Reload settings and discard draft'}));
  await waitFor(()=>assert(conflict.getByRole('button',{name:'Save risk execution settings'})));
  assert.deepEqual(calls.map(c=>c.method),['GET','PUT','GET'],'Conflict never retries the write');
  fireEvent.click(conflict.getByRole('button',{name:'Save risk execution settings'}));
  await waitFor(()=>assert(conflict.getByText('Risk execution settings saved for this account.')));
  assert.equal(calls[3]?.body?.expected_version,4);
  assert.equal(calls[3]?.body?.expected_baseline_revision,undefined);
  assert.equal(calls[3]?.body?.settings.default_reduce_fraction,.29);

  cleanup();calls.length=0;
  let digest=baseline;
  handler=call=>call.method==='GET'?dto(call.account,0,base,digest,'UNAVAILABLE')
    :call.body?.expected_baseline_revision===digest?dto(call.account,1,call.body.settings,digest,'UNAVAILABLE'):status({detail:'VERSION_CONFLICT'},409);
  const migrating=render(<AccountRiskExecutionSettings accountId="baseline-change" token="fake" readOnly={false} onDirtyChange={()=>{}}/>);
  await waitFor(()=>assert(migrating.getByText(/not confirmed effective/)));
  digest=changedBaseline;
  fireEvent.click(migrating.getByRole('button',{name:'Save risk execution settings'}));
  await waitFor(()=>assert(migrating.getByRole('alert').textContent?.includes('service baseline changed')));
  assert.equal(calls[1]?.body?.expected_baseline_revision,baseline);
  fireEvent.click(migrating.getByRole('button',{name:'Reload settings and discard draft'}));
  await waitFor(()=>assert(migrating.getByRole('button',{name:'Save risk execution settings'})));
  assert.deepEqual(calls.map(c=>c.method),['GET','PUT','GET']);
  fireEvent.click(migrating.getByRole('button',{name:'Save risk execution settings'}));
  await waitFor(()=>assert(migrating.getByText('Risk execution settings saved for this account.')));
  assert(migrating.getByText(/not confirmed effective/),'Durable save must not claim effective policy');
  assert.equal(calls[3]?.body?.expected_baseline_revision,changedBaseline);

  cleanup(); calls.length=0;
  handler=call=>call.method==='GET'?dto(call.account,1):dto('different-account',2,call.body?.settings);
  const mismatched=render(<AccountRiskExecutionSettings accountId="expected" token="fake" readOnly={false} onDirtyChange={()=>{}}/>);
  await waitFor(()=>assert(mismatched.getByRole('button',{name:'Save risk execution settings'})));
  fireEvent.click(mismatched.getByRole('button',{name:'Save risk execution settings'}));
  await waitFor(()=>assert(mismatched.getByRole('alert').textContent?.includes('could not be verified')));
  assert.equal(mismatched.queryByText('Risk execution settings saved for this account.'),null);

  cleanup(); calls.length=0;
  let resolveOld:((r:Response)=>void)|undefined;
  handler=call=>call.account==='old'?new Promise<Response>(resolve=>{resolveOld=resolve;}):dto(call.account,1,{...base,exit_cooldown_seconds:8});
  const account=render(<AccountRiskExecutionSettings accountId="old" token="fake" readOnly={false} onDirtyChange={()=>{}}/>);
  await waitFor(()=>assert(resolveOld));
  account.rerender(<AccountRiskExecutionSettings accountId="new" token="fake" readOnly onDirtyChange={()=>{}}/>);
  await waitFor(()=>assert.equal((account.getByLabelText('Exit cooldown (seconds)') as HTMLInputElement).value,'8'));
  await act(async()=>{resolveOld?.(dto('old'));});
  assert.equal((account.getByLabelText('Exit cooldown (seconds)') as HTMLInputElement).value,'8');
  assert((account.getByLabelText('Exit cooldown (seconds)') as HTMLInputElement).disabled);
  assert.equal(account.queryByRole('button',{name:'Save risk execution settings'}),null);
  assert(calls.every(c=>c.method==='GET'),'Opening and account changes never save');

  cleanup();
  const legacy={max_drawdown_ratio:.05,max_loss_streak_trades:3,consecutive_loss_days_threshold:2,halt_duration_days:1,
    single_trade_max_loss:null,daily_max_loss:null,weekend_force_close:false};
  globalThis.fetch=async(input,init)=>{
    const url=new URL(String(input),'https://fixture.invalid');
    assert.equal(url.searchParams.get('broker_account_id'),'combined');
    if(url.pathname.includes('account-execution-settings')){
      return init?.method==='PUT'?dto('combined',1,JSON.parse(String(init.body)).settings):dto('combined');
    }
    return status({settings:legacy,defaults:legacy,defaultsVersion:'account-risk.v1'});
  };
  dirty=undefined;
  const combined=render(<BrokerAccountRiskSettings accountId="combined" token="fake" readOnly={false} onDirtyChange={value=>{dirty=value;}}/>);
  await waitFor(()=>assert(combined.getByLabelText('Maximum intraday equity drawdown (%)')));
  const disclosure=combined.container.querySelector('details')!;
  disclosure.open=true;
  fireEvent(disclosure,new Event('toggle'));
  await waitFor(()=>assert(within(disclosure).getByLabelText('Exit cooldown (seconds)')));
  fireEvent.change(combined.getByLabelText('Maximum intraday equity drawdown (%)'),{target:{value:'9'}});
  fireEvent.change(within(disclosure).getByLabelText('Exit cooldown (seconds)'),{target:{value:'10'}});
  assert.equal(dirty,true);
  fireEvent.click(within(disclosure).getByRole('button',{name:'Save risk execution settings'}));
  await waitFor(()=>assert(within(disclosure).getByText('Risk execution settings saved for this account.')));
  assert.equal(dirty,true,'Saving execution settings preserves the unsaved general policy tab guard');
}finally{
  globalThis.fetch=originalFetch;
  cleanup();
}

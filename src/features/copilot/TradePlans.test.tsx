import assert from 'node:assert/strict';
import {act,cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import {setLanguage} from '@i18n';
import {clearSessionCaches} from '@services/sessionCache';
import TradePlans,{planRequest,type TradePlan} from './TradePlans';

const originalFetch=globalThis.fetch;
const reads:string[]=[],writes:Array<Record<string,unknown>>=[];
let finish:((response:Response)=>void)|undefined;
let receipt:Record<string,unknown>={status:'not_started'};
globalThis.fetch=async(input,init)=>{
  if(init?.method==='POST'){
    writes.push(JSON.parse(String(init.body)));
    return new Promise(resolve=>{finish=resolve;});
  }
  reads.push(String(input));return new Response(JSON.stringify(receipt));
};
const plan:TradePlan={id:'long',side:'buy',trigger:'close_break_retest',symbol:'QQQ',timeframe:'5m',entryPrice:'100.125',stopLossPrice:'98.25',takeProfitPrices:['104.875','108.25']};
try{
  setLanguage('en');
  const view=render(<TradePlans plans={[plan]} turnId={'1'.repeat(32)} ownerKey="fixture-owner" token="fixture-token" authorized/>);
  assert(view.getByRole('columnheader',{name:'SL'}));
  assert(view.getByRole('cell',{name:'98.25'}),'The exact saved stop loss must be visible beside the entry and targets');
  assert.equal(view.getByRole('button',{name:'Execute this plan'}).closest('td')?.textContent,'BUY','Direction is the plan confirmation link inside the table');
  assert.equal(reads.length,0,'An unopened execution dialog must not read native plan state');
  const trigger=view.getByRole('button',{name:'Execute this plan'});trigger.focus();fireEvent.click(trigger);
  await waitFor(()=>assert.equal(reads.length,1));
  await waitFor(()=>assert(!(view.getByRole('button',{name:'Start execution plan'}) as HTMLButtonElement).disabled));
  fireEvent.change(view.getByLabelText('Quantity (units / contracts)'),{target:{value:'2'}});
  const split=view.getByRole('checkbox',{name:'Split take profit'}) as HTMLInputElement;
  assert.equal(split.checked,false,'Multiple units never enable partial profit automatically');
  assert.equal(view.queryByRole('combobox',{name:'Second take-profit price (TP2)'}),null);
  fireEvent.change(view.getByRole('combobox',{name:'Stop-loss price (SL)'}),{target:{value:'97.75'}});
  fireEvent.change(view.getByRole('combobox',{name:'Take-profit price (TP1)'}),{target:{value:'105'}});
  fireEvent.click(split);
  assert.equal((view.getByRole('combobox',{name:'Second take-profit price (TP2)'}) as HTMLInputElement).value,'108.25');
  fireEvent.click(view.getByRole('button',{name:'Start execution plan'}));
  assert.equal(writes.length,1);
  assert.equal(writes[0].quantity,2);assert.equal(writes[0].targetIndex,0);assert.equal(writes[0].stopLossPrice,97.75);assert.deepEqual(writes[0].takeProfitPrices,[105,108.25]);assert.equal(writes[0].firstTakeProfitQuantity,1);
  assert.deepEqual(Object.keys(writes[0]).sort(),['executionMode','expiresAt','firstTakeProfitQuantity','planId','quantity','stopLossPrice','takeProfitPrices','targetIndex','turnId']);
  fireEvent.keyDown(document,{key:'Escape'});
  assert.equal(view.queryByRole('dialog'),null);assert.equal(document.activeElement,trigger);
  await act(async()=>{finish!(new Response(JSON.stringify({detail:{code:'COPILOT_PLAN_OUTCOME_UNKNOWN'}}),{status:503}));});
  fireEvent.click(view.getByRole('button',{name:'Recover execution'}));
  await waitFor(()=>assert(!(view.getByRole('button',{name:'Retry the same execution'}) as HTMLButtonElement).disabled));
  fireEvent.click(view.getByRole('button',{name:'Retry the same execution'}));
  assert.equal(writes.length,2);assert.deepEqual(writes[1],writes[0],'Recovery must preserve expiry, size and plan identity');
  receipt={status:'submitted',executionMode:'direct',deploymentId:7,deploymentStatus:'running',orderType:'market',marketPrice:101,orders:[{id:1565,status:'Filled',quantity:2,filled_quantity:2,fill_price:101}]};
  await act(async()=>{finish!(new Response(JSON.stringify(receipt)));});
  assert.equal(view.queryByRole('button',{name:'Start execution plan'}),null);
  assert(view.getByText(/Order #1565.*Filled.*filled 2 \/ 2/));
  assert(view.getByText(/Order type: market/));
  fireEvent.keyDown(document,{key:'Escape'});
  assert.equal(view.queryByRole('dialog'),null);
  fireEvent.click(view.getByRole('button',{name:'Execution details'}));
  await waitFor(()=>assert(reads.length>=3));
  assert.equal(writes.length,2,'Opening or reading accepted details cannot execute again');
  fireEvent.click(view.getByRole('dialog'));
  assert(view.getByRole('dialog'),'Clicking modal content must not dismiss it');
  fireEvent.click(view.getByRole('presentation'));
  assert.equal(view.queryByRole('dialog'),null,'Clicking the backdrop dismisses details');
}finally{cleanup();clearSessionCaches();globalThis.fetch=originalFetch;}

try{
  for(const [status,code] of [[401,'COPILOT_PLAN_AUTH_REQUIRED'],[403,'COPILOT_PLAN_ACCESS_DENIED']] as const){
    globalThis.fetch=async()=>new Response(JSON.stringify({detail:'Not authenticated'}),{status});
    await assert.rejects(()=>planRequest('execute','fixture-token'),error=>error instanceof Error&&error.message===code);
  }
  globalThis.fetch=async()=>new Response(JSON.stringify({unexpected:'payload'}));
  await assert.rejects(()=>planRequest('execute','fixture-token'),/COPILOT_PLAN_OUTCOME_UNKNOWN/);
}finally{globalThis.fetch=originalFetch;}

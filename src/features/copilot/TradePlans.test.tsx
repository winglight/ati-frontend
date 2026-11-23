import assert from 'node:assert/strict';
import {act,cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import {setLanguage} from '@i18n';
import {clearSessionCaches} from '@services/sessionCache';
import TradePlans,{planRequest,planTransport,type TradePlan} from './TradePlans';
import {decodeConditionalReceipt, type ConditionalPlan} from './conditionalPlanApi';
import {conditionalTransport} from './ConditionalPlanRow';

const originalFetch=globalThis.fetch;
const originalHistorySocket=planTransport.subscribe,originalConditionalSocket=conditionalTransport.subscribe;
const calls:Array<{path:string;method:string;body?:Record<string,unknown>}>=[];
const shadow={executionMode:'conditional',dispatchMode:'shadow',brokerSubmitted:false};
const plan:TradePlan={id:'long',side:'buy',trigger:'close_break_retest',symbol:'MNQ',timeframe:'5m',
  entryPrice:'25886.75',stopLossPrice:'25859.75',takeProfitPrices:['25953.25']};
const planContract:ConditionalPlan={schemaVersion:'ati.copilot.conditional-plan.v1',symbol:'MNQ',timeframe:'5m',
  side:'buy',trigger:'close_break_retest',breakoutPrice:'25886.75',stopLossPrice:'25859.75',
  takeProfitPrice:'25953.25',minimumNetRewardRisk:'2',maxRetestBars:3,
  session:{timezone:'America/New_York',start:'09:30',end:'11:30'},
  contract:{id:333,localSymbol:'MNQZ6'},account:{mode:'shadow'},priceEvidence:'unavailable',
  entryPriceBoundary:null,illustrativeGrossBoundary:'25890.75'};
const firstBinding='a'.repeat(64), secondBinding='b'.repeat(64);
const base={...shadow,previewBinding:firstBinding,status:'not_started',revision:0,operationId:'shadow-operation',conditionalPlan:planContract,canArm:true};
const armed={...shadow,previewBinding:firstBinding,status:'waiting_breakout',revision:1,operationId:'shadow-operation',barsWaited:0,conditionalPlan:planContract};
const path='/spec/copilot/plans/'+'1'.repeat(32)+'/long/conditional';
const fixture=(pendingConfirmation=false, list=[plan])=>
  render(<TradePlans plans={list} turnId={'1'.repeat(32)} ownerKey="fixture-owner" token="fixture-token" authorized pendingConfirmation={pendingConfirmation}/>);
const send=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status});
const disabled=(node:HTMLElement)=>Boolean((node as HTMLButtonElement).disabled);
let get:()=>Response, post:()=>Response|Promise<Response>, remove:()=>Response;

try{
  setLanguage('en');
  const socket={send:()=>true,dispose:()=>{},isOpen:()=>true};
  planTransport.subscribe=()=>socket as ReturnType<typeof planTransport.subscribe>;
  conditionalTransport.subscribe=()=>socket as ReturnType<typeof conditionalTransport.subscribe>;
  globalThis.fetch=async(input,init)=>{
    const full=String(input), method=init?.method||'GET', path=new URL(full,'https://fixture.invalid').pathname;
    calls.push({path,method,...(init?.body?{body:JSON.parse(String(init.body))}:{})});
    assert(!path.endsWith('/execute'),'Never use the legacy immediate endpoint');
    if(path.endsWith('/conditional'))return method==='POST'?post():method==='DELETE'?remove():get();
    return send({status:'not_started'});
  };

  get=()=>send(base);post=()=>send(armed);remove=()=>send({...armed,status:'cancelled',revision:3});
  const view=fixture(true);
  assert(view.getByRole('table',{name:'Trading plans awaiting confirmation'}));
  assert(view.getByRole('cell',{name:'25859.75'}));
  const trigger=view.getByRole('button',{name:'Enable long conditional order'});
  assert.equal(calls.length,0);
  trigger.focus();fireEvent.click(trigger);
  await waitFor(()=>assert(view.getByText(/A completed 5-minute candle must close above/)));
  assert.match(view.getByRole('dialog').textContent||'',/a different candle/);
  assert(view.getByText(/never submits a broker order, in Paper or Live/));
  assert(view.getByText(/Unavailable until fresh quote/));
  assert(view.getByText(/Illustrative gross boundary/));
  assert.equal(calls.filter(c=>c.method==='POST').length,0);
  assert(disabled(view.getByRole('button',{name:'Confirm shadow activation'})));
  fireEvent.click(view.getByRole('checkbox',{name:/I confirm the displayed scope/}));
  fireEvent.click(view.getByRole('button',{name:'Confirm shadow activation'}));
  await waitFor(()=>assert(view.getAllByText(/Waiting for a breakout close/).length));
  assert.deepEqual(calls.filter(c=>c.method==='POST').map(c=>[c.path,c.body?.quantity,c.body?.targetIndex,c.body?.previewBinding,Object.keys(c.body||{}).sort()]),
    [[path,1,0,firstBinding,['expiresAt','previewBinding','quantity','targetIndex']]]);
  get=()=>send({...armed,status:'waiting_retest',revision:2,barsWaited:1});
  fireEvent.click(view.getByRole('button',{name:'Refresh verified status'}));
  await waitFor(()=>assert(view.getAllByText(/Waiting for a later retest close/).length));
  assert(view.getByText(/Completed retest candles: 1/));
  get=()=>send(armed);
  fireEvent.click(view.getByRole('button',{name:'Refresh verified status'}));
  await waitFor(()=>assert(view.getByRole('alert').textContent?.includes('COPILOT_CONDITIONAL_OUTCOME_UNKNOWN')));
  assert(view.getAllByText(/Waiting for a later retest close/).length,'Out-of-order read cannot regress display');
  assert(disabled(view.getByRole('button',{name:'Cancel conditional plan'})));
  get=()=>send({...armed,status:'waiting_retest',revision:2,barsWaited:1});
  fireEvent.click(view.getByRole('button',{name:'Refresh verified status'}));
  await waitFor(()=>assert(!disabled(view.getByRole('button',{name:'Cancel conditional plan'}))));
  fireEvent.click(view.getByRole('button',{name:'Cancel conditional plan'}));
  assert.equal(calls.filter(c=>c.method==='DELETE').length,0);
  fireEvent.click(view.getByRole('button',{name:'Confirm cancellation'}));
  await waitFor(()=>assert(view.getAllByText(/Monitoring cancelled/).length));
  assert.deepEqual(calls.filter(c=>c.method==='DELETE').map(c=>c.path),[path]);
  assert.equal(view.queryByRole('button',{name:'Confirm shadow activation'}),null);
  fireEvent.keyDown(document,{key:'Escape'});
  assert.equal(view.queryByRole('dialog'),null);
  assert.equal(document.activeElement,trigger,'Closing the dialog restores focus');

  cleanup();clearSessionCaches();calls.length=0;
  get=()=>send({detail:{code:'COPILOT_CONDITIONAL_UNAVAILABLE'}},404);
  const unavailable=fixture(true,[plan,{...plan,id:'legacy-close',trigger:'close_break'}]);
  assert(disabled(unavailable.getAllByRole('button',{name:'Enable long conditional order'})[1]!));
  fireEvent.click(unavailable.getAllByRole('button',{name:'Enable long conditional order'})[0]!);
  await waitFor(()=>assert(unavailable.getByRole('alert').textContent?.includes('COPILOT_CONDITIONAL_UNAVAILABLE')));
  assert(unavailable.getByText(/Verified preview is unavailable/));
  assert.equal(unavailable.queryByRole('button',{name:'Confirm shadow activation'}),null);
  assert.deepEqual(calls.map(c=>c.method),['GET']);

  cleanup();clearSessionCaches();calls.length=0;
  get=()=>send({...base,canArm:false,reason:'COPILOT_CONDITIONAL_FINAL_BAR_SOURCE_UNAVAILABLE'});
  const notReady=fixture();
  fireEvent.click(notReady.getByRole('button',{name:'Enable long conditional order'}));
  await waitFor(()=>assert(notReady.getByText(/monitoring service is not ready/)));
  assert(disabled(notReady.getByRole('checkbox',{name:/I confirm the displayed scope/})));
  assert(disabled(notReady.getByRole('button',{name:'Confirm shadow activation'})));
  assert.equal(calls.filter(c=>c.method==='POST').length,0);

  cleanup();clearSessionCaches();calls.length=0;
  get=()=>send(base);post=()=>send({detail:{code:'COPILOT_CONDITIONAL_OUTCOME_UNKNOWN'}},503);
  const uncertain=fixture();
  fireEvent.click(uncertain.getByRole('button',{name:'Enable long conditional order'}));
  await waitFor(()=>assert(uncertain.getByRole('checkbox',{name:/I confirm the displayed scope/})));
  fireEvent.click(uncertain.getByRole('checkbox',{name:/I confirm the displayed scope/}));
  await act(async()=>{fireEvent.click(uncertain.getByRole('button',{name:'Confirm shadow activation'}));});
  await waitFor(()=>assert(uncertain.getByRole('dialog').textContent?.includes('outcome is unknown')));
  fireEvent.click(uncertain.getByRole('button',{name:'Refresh verified status'}));
  await waitFor(()=>assert(calls.filter(c=>c.method==='GET').length>=2));
  assert(disabled(uncertain.getByRole('button',{name:'Confirm shadow activation'})));
  assert.equal(calls.filter(c=>c.method==='POST').length,1,'Unknown outcome cannot cause resend');
  cleanup();
  const reconnect=fixture();
  fireEvent.click(reconnect.getByRole('button',{name:'Enable long conditional order'}));
  await waitFor(()=>assert(reconnect.getByRole('dialog').textContent?.includes('outcome is unknown')));
  assert(disabled(reconnect.getByRole('button',{name:'Confirm shadow activation'})));
  assert.equal(calls.filter(c=>c.method==='POST').length,1,'Remount preserves uncertainty');

  cleanup();clearSessionCaches();calls.length=0;
  get=()=>send(base);post=()=>send({detail:{code:'COPILOT_CONDITIONAL_EXPIRY_TOO_SOON'}},409);
  const rejected=fixture();
  fireEvent.click(rejected.getByRole('button',{name:'Enable long conditional order'}));
  await waitFor(()=>assert(rejected.getByRole('checkbox',{name:/I confirm the displayed scope/})));
  fireEvent.click(rejected.getByRole('checkbox',{name:/I confirm the displayed scope/}));
  fireEvent.click(rejected.getByRole('button',{name:'Confirm shadow activation'}));
  await waitFor(()=>assert(rejected.getByRole('alert').textContent?.includes('Too little session time')));
  fireEvent.click(rejected.getByRole('button',{name:'Refresh verified status'}));
  await waitFor(()=>assert(!disabled(rejected.getByRole('checkbox',{name:/I confirm the displayed scope/}))));
  assert(disabled(rejected.getByRole('button',{name:'Confirm shadow activation'})),'Pre-admission rejection still requires fresh user confirmation');
  assert.equal(calls.filter(c=>c.method==='POST').length,1);

  cleanup();clearSessionCaches();calls.length=0;
  get=()=>send(base);
  const rolledPlan={...planContract,contract:{id:444,localSymbol:'MNQH7'}};
  post=()=>{
    get=()=>send({...base,conditionalPlan:rolledPlan,previewBinding:secondBinding});
    post=()=>send({...armed,conditionalPlan:rolledPlan,previewBinding:secondBinding});
    return send({detail:{code:'COPILOT_CONDITIONAL_PREVIEW_CHANGED'}},409);
  };
  const rolled=fixture();
  fireEvent.click(rolled.getByRole('button',{name:'Enable long conditional order'}));
  const armButton=()=>rolled.getByRole('button',{name:'Confirm shadow activation'});
  const confirmationBox=()=>rolled.getByRole('checkbox',{name:/I confirm the displayed scope/});
  await waitFor(()=>assert(!disabled(confirmationBox())));
  fireEvent.click(confirmationBox());
  fireEvent.click(armButton());
  await waitFor(()=>assert(rolled.getByText(/MNQH7 · 444/)));
  assert(rolled.getByText(/Nothing was armed. Review the refreshed preview and confirm again/));
  assert(disabled(armButton()));
  assert.deepEqual(calls.map(c=>c.method),['GET','POST','GET'],'A change refreshes preview but must not resubmit');
  assert.equal(calls[1]?.body?.previewBinding,firstBinding);
  fireEvent.click(confirmationBox());
  fireEvent.click(armButton());
  await waitFor(()=>assert(rolled.getAllByText(/Waiting for a breakout close/).length));
  assert.deepEqual(calls.filter(c=>c.method==='POST').map(c=>c.body?.previewBinding),[firstBinding,secondBinding]);
}finally{
  cleanup();clearSessionCaches();globalThis.fetch=originalFetch;
  planTransport.subscribe=originalHistorySocket;conditionalTransport.subscribe=originalConditionalSocket;
}

assert.equal(decodeConditionalReceipt(armed,plan).dispatchMode,'shadow');
for(const raw of [
  {...armed,brokerSubmitted:true},{...armed,dispatchMode:'paper'},{...armed,orderId:123},
  {...base,previewBinding:undefined},{...base,previewBinding:'a'.repeat(63)},{...base,previewBinding:'A'.repeat(64)},
  {...base,conditionalPlan:undefined},{...armed,revision:0},{...armed,conditionalPlan:{...planContract,symbol:'MES'}},
  {...armed,conditionalPlan:{...planContract,side:'sell'}},{...armed,conditionalPlan:{...planContract,breakoutPrice:'N/A'}},
]){
  assert.throws(()=>decodeConditionalReceipt(raw,plan),/COPILOT_CONDITIONAL/);
}
try{
  globalThis.fetch=async()=>{throw new Error('invalid request must never reach fetch');};
  await assert.rejects(()=>planRequest('execute','fixture-token'),/COPILOT_CONDITIONAL_UNAVAILABLE/);
}finally{globalThis.fetch=originalFetch;}

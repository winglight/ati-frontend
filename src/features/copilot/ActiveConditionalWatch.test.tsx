import assert from 'node:assert/strict';
import {act,cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import {setLanguage} from '@i18n';
import ActiveConditionalWatch from './ActiveConditionalWatch';
import {historicalConditionalWatches,tradePlanPresentation,type ConditionalTradePlan} from './TradePlans';

const plan:ConditionalTradePlan={id:'short-history',side:'sell',trigger:'close_break_retest',symbol:'MNQ',timeframe:'5m',
  entryPrice:'25805.5',stopLossPrice:'25818.75',takeProfitPrices:['25778.5']};
const hold={recommendation:'HOLD',tradePlans:[],contingencyPlans:[plan,plan]};
assert.deepEqual(tradePlanPresentation('chat',hold).plans,[]);
assert.deepEqual(historicalConditionalWatches('chat',hold,[]),[plan]);
assert.deepEqual(historicalConditionalWatches('chat',{recommendation:'HOLD',tradePlans:[],contingencyPlans:[]},[]),[]);
assert.deepEqual(historicalConditionalWatches('chat',{recommendation:'CONDITIONAL',tradePlans:[plan]},[plan]),[]);
assert.deepEqual(tradePlanPresentation('plan.prepare',{...hold,tradePlans:[plan],recommendation:'CONDITIONAL'}).plans,[]);
assert.deepEqual(historicalConditionalWatches('plan.prepare',{...hold,tradePlans:[plan]},[]),[plan]);
assert.deepEqual(historicalConditionalWatches('strategy.generate',hold,[]),[]);

let notifyVisibility:(visible:boolean)=>void=()=>{};
const originalIntersection=globalThis.IntersectionObserver,originalFetch=globalThis.fetch;
const calls:{method:string;path:string}[]=[];
const waiting={status:'waiting_breakout',operationId:'a'.repeat(64),revision:1,executionMode:'conditional',dispatchMode:'standard',
  brokerSubmitted:false,expiresAt:1_800_000_000,conditionalPlan:{schemaVersion:'ati.copilot.conditional-plan.v1',
  symbol:'MNQ',timeframe:'5m',side:'sell',trigger:'close_break_retest',breakoutPrice:'25805.5',entryPriceBoundary:'25805.25',
  stopLossPrice:'25818.75',takeProfitPrice:'25778.5',takeProfitChoices:['25778.5'],maxRetestBars:3,targetIndex:0,
  session:{timezone:'America/New_York',start:'09:30',end:'11:30'},contract:{id:815824267,localSymbol:'MNQZ6'},
  priceEvidence:'finalized_trade_bar_close'}};
const endpoint='/spec/copilot/plans/legacy-turn/short-history/conditional';
const manage='Manage waiting conditional order',cancel='Confirm cancellation';
function fixture() {
  return render(<article><p>Hold narrative</p><ActiveConditionalWatch turnId="legacy-turn" token="stub-owner" plan={plan}/></article>);
}
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status});
const none=()=>json({detail:{code:'COPILOT_CONDITIONAL_NO_ACTIVE_WATCH'}},404);
let reply=(method:string)=>method==='GET'?json(waiting):json({...waiting,revision:2,status:'cancelled'});
try{
  setLanguage('en');
  globalThis.IntersectionObserver=class {
    constructor(cb:IntersectionObserverCallback) {
      notifyVisibility=(visible:boolean)=>cb([{isIntersecting:visible} as IntersectionObserverEntry],this as unknown as IntersectionObserver);
    }
    observe(){}
    disconnect(){}
  } as unknown as typeof IntersectionObserver;
  globalThis.fetch=async(input,init)=>{
    const url=new URL(String(input),'http://localhost');
    const method=String(init?.method);
    const path=url.pathname+url.search;
    assert.equal(path,endpoint+(method==='GET'?'?activeOnly=true':''));
    assert(['GET','DELETE'].includes(method),'Management never uses POST, preview, or ordinary orders.');
    assert.equal((init?.headers as Record<string,string>).Authorization,'Bearer stub-owner');
    calls.push({method,path});
    return reply(method);
  };
  let view=fixture();
  await act(async()=>notifyVisibility(false));
  assert.equal(calls.length,0,'Offscreen history does not produce reads');
  assert.equal(view.queryByRole('button',{name:manage}),null);
  await act(async()=>notifyVisibility(true));
  await act(async()=>notifyVisibility(true));
  const manageButton=view.getByRole('button',{name:manage});
  assert(!view.queryByRole('table'));
  assert(!view.queryByRole('button',{name:/enable|arm/i}));
  assert.equal(calls.length,1,'Visible watcher lookup runs once');
  fireEvent.click(manageButton);
  await waitFor(()=>assert(!(view.getByRole('button',{name:cancel}) as HTMLButtonElement).disabled));
  assert.deepEqual(calls.map(call=>call.method),['GET','GET']);
  fireEvent.click(view.getByRole('button',{name:cancel}));
  await waitFor(()=>assert(view.getByText('Monitoring cancelled')));
  assert.deepEqual(calls.map(call=>call.method),['GET','GET','DELETE']);
  assert.equal(view.queryByRole('button',{name:manage}),null);
  cleanup();calls.length=0;

  reply=()=>none();
  view=fixture();
  await act(async()=>notifyVisibility(true));
  assert.equal(view.queryByRole('button',{name:manage}),null,'Typed missing watch does not revive HOLD UI');
  assert.deepEqual(calls.map(call=>call.method),['GET']);
  cleanup();calls.length=0;

  reply=()=>json(calls.length===1?waiting:{...waiting,operationId:'b'.repeat(64)});
  view=fixture();
  await act(async()=>notifyVisibility(true));
  fireEvent.click(view.getByRole('button',{name:manage}));
  await waitFor(()=>assert(view.getByText(/no longer waiting/i)));
  assert(!view.queryByRole('button',{name:cancel}));
  assert.deepEqual(calls.map(call=>call.method),['GET','GET']);
  cleanup();calls.length=0;

  reply=method=>method==='GET'?json(waiting):json({},503);
  view=fixture();
  await act(async()=>notifyVisibility(true));
  fireEvent.click(view.getByRole('button',{name:manage}));
  await waitFor(()=>assert(!(view.getByRole('button',{name:cancel}) as HTMLButtonElement).disabled));
  fireEvent.click(view.getByRole('button',{name:cancel}));
  await waitFor(()=>assert(view.getByRole('alert').textContent?.includes('could not be confirmed')));
  assert(!view.queryByRole('button',{name:cancel}));
  assert(!view.queryByRole('button',{name:manage}));
  assert.deepEqual(calls.map(call=>call.method),['GET','GET','DELETE'],'Uncertain cancellation must never retry.');
}finally{
  cleanup();
  globalThis.IntersectionObserver=originalIntersection;
  globalThis.fetch=originalFetch;
}
console.log('Active conditional watch tests passed.');

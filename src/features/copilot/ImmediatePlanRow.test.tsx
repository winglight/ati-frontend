import assert from 'node:assert/strict';
import {act,cleanup,fireEvent,render,waitFor,within} from '@testing-library/react';
import {setLanguage} from '@i18n';
import {clearSessionCaches} from '@services/sessionCache';
import TradePlans,{planTransport,renderedTradePlans,type ImmediateTradePlan} from './TradePlans';

const plan:ImmediateTradePlan={id:'direct_plan',trigger:'immediate',side:'buy',symbol:'MNQ',timeframe:'5m',
  entryPrice:'25886.75',stopLossPrice:'25859.75',takeProfitPrices:['25953.25','26025']};
const fixture=(pendingConfirmation=false,token='fixture-token')=><TradePlans plans={[plan]} turnId={'1'.repeat(32)}
  token={token} authorized ownerKey="owner-note" brokerAccountId="account-fixture" pendingConfirmation={pendingConfirmation} allowImmediate/>;
const allow={status:'not_started',executionDisposition:'immediate'};
const sent={status:'submitted',executionMode:'direct',operationId:'a'.repeat(64),turnId:'1'.repeat(32),planId:plan.id,order:{id:321,status:'Submitted'}};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status});
const calls:Array<{path:string;method:string;body?:Record<string,unknown>}>=[];
let read:()=>Response|Promise<Response>;
let post:()=>Response|Promise<Response>;
const original=globalThis.fetch;
const socket=planTransport.subscribe;
try{
 setLanguage('en');
 planTransport.subscribe=()=>({send:()=>true,dispose:()=>{},isOpen:()=>true} as ReturnType<typeof planTransport.subscribe>);
 globalThis.fetch=async(input,init)=>{
  const path=new URL(String(input),'https://mock.fixture').pathname,method=init?.method??'GET';
  calls.push({path,method,...init?.body&&{body:JSON.parse(String(init.body))}});
  assert(!path.endsWith('/conditional'),'An authored immediate plan must not make conditional calls');
  return path.endsWith('/execute')?post():read();
 };
 const fromHold=render(fixture(true));
 assert.equal(fromHold.queryByRole('button',{name:'Long'}),null);
 assert.deepEqual(renderedTradePlans([plan]),[]);
 assert.deepEqual(renderedTradePlans([plan],false),[]);
 assert.deepEqual(renderedTradePlans([plan],true),[plan]);
 assert.deepEqual(renderedTradePlans([{...plan,trigger:'unknown'}]),[]);
 assert.equal(calls.length,0);
 cleanup();

 for(const bad of [reply({status:'not_started'}),reply({status:'not_started',executionDisposition:'conditional'}),
   reply({status:'not_started',executionDisposition:'unavailable'}),
   reply({...allow,executionMode:'conditional'}),reply({...allow,executionMode:'unknown'}),
   reply({detail:{code:'COPILOT_CONTEXT_NOT_FOUND'}},404)]){
   calls.length=0;read=()=>bad;
   const view=render(fixture());
   fireEvent.click(view.getByRole('button',{name:'Long'}));
   await waitFor(()=>assert(view.getByRole('alert').textContent?.includes('Immediate execution is not verified')));
   const submit=view.getByRole('button',{name:'Place order'}) as HTMLButtonElement;
   assert(submit.disabled);
   await act(async()=>{fireEvent.click(submit);});
   assert.deepEqual(calls.map(c=>c.method),['GET']);
   cleanup();clearSessionCaches();
 }

 calls.length=0;read=()=>reply(allow);post=()=>{read=()=>reply(sent);return reply(sent);};
 const direct=render(fixture());
 const directTable=direct.getByRole('table');
 assert.deepEqual(within(directTable).getAllByRole('button').map(button=>button.textContent),['Long']);
 assert.equal(within(directTable).queryByText('Previous broker execution'),null);
 assert.equal(direct.queryByRole('button',{name:'Execution details'}),null);
 fireEvent.click(direct.getByRole('button',{name:'Long'}));
 const place=()=>direct.getByRole('button',{name:'Place order'}) as HTMLButtonElement;
 await waitFor(()=>assert(!place().disabled));
 assert.deepEqual(calls.map(c=>c.method),['GET'],'Trusted immediate offers a form, never sends automatically');
 fireEvent.change(direct.getByLabelText('Entry price'),{target:{value:'25890'}});
 fireEvent.change(direct.getByLabelText('Stop-loss price (SL)'),{target:{value:'25859.5'}});
 fireEvent.change(direct.getByLabelText('Take-profit price (TP1)'),{target:{value:'25960'}});
 fireEvent.change(direct.getByLabelText('Quantity'),{target:{value:'2'}});
 fireEvent.click(direct.getByRole('checkbox',{name:'Split take profit'}));
 fireEvent.change(direct.getByLabelText('Second take-profit price (TP2)'),{target:{value:'26000'}});
 fireEvent.change(direct.getByLabelText('Quantity at TP1'),{target:{value:'1'}});
 fireEvent.click(direct.getByRole('checkbox',{name:'Trail stop (fixed points)'}));
 await act(async()=>{fireEvent.click(place());});
 const detailButton=await direct.findByRole('button',{name:'Execution details'});
 fireEvent.click(detailButton);
 const detail=await direct.findByRole('dialog',{name:'Execution details'});
 await waitFor(()=>assert(within(detail).getByText(/Order #321/)));
 const posts=calls.filter(c=>c.method==='POST');
 assert.equal(posts.length,1);
 assert.equal(posts[0]?.path,'/spec/copilot/plans/execute');
 const {expiresAt,...body}=posts[0]?.body??{};
 assert.equal(typeof expiresAt,'number');
 assert.deepEqual(body,{turnId:'1'.repeat(32),planId:'direct_plan',executionMode:'direct',quantity:2,targetIndex:0,
   entryPrice:25890,stopLossPrice:25859.5,takeProfitPrices:[25960,26000],firstTakeProfitQuantity:1,eeMode:'trail_stop'});

 cleanup();clearSessionCaches();calls.length=0;
 read=()=>reply(allow);post=()=>reply({...sent,status:'rejected',order:{status:'Rejected'}});
 const rejected=render(fixture());
 fireEvent.click(rejected.getByRole('button',{name:'Long'}));
 await waitFor(()=>assert(!(rejected.getByRole('button',{name:'Place order'}) as HTMLButtonElement).disabled));
 fireEvent.click(rejected.getByRole('button',{name:'Place order'}));
 await waitFor(()=>assert(rejected.getByRole('status').textContent?.includes('Rejected')));
 assert.equal(rejected.queryByRole('button',{name:'Execution details'}),null,'A rejection without an order ID has no detail action');

 cleanup();clearSessionCaches();calls.length=0;
 read=()=>reply(allow);post=()=>reply({...sent,planId:'wrong_plan'});
 const failed=render(fixture());
 fireEvent.click(failed.getByRole('button',{name:'Long'}));
 await waitFor(()=>assert(!(failed.getByRole('button',{name:'Place order'}) as HTMLButtonElement).disabled));
 await act(async()=>{fireEvent.click(failed.getByRole('button',{name:'Place order'}));});
 await waitFor(()=>assert(failed.getByRole('alert').textContent?.includes('Order outcome is unknown')));
 cleanup();
 const reopened=render(fixture());
 fireEvent.click(reopened.getByRole('button',{name:'Long'}));
 await waitFor(()=>assert(reopened.getByRole('alert').textContent?.includes('Order outcome is unknown')));
 assert((reopened.getByRole('button',{name:'Place order'}) as HTMLButtonElement).disabled);
 assert.equal(calls.filter(c=>c.method==='POST').length,1);
}finally{
 cleanup();clearSessionCaches();globalThis.fetch=original;planTransport.subscribe=socket;
}

import assert from 'node:assert/strict';
import {act,cleanup,fireEvent,render,waitFor,within} from '@testing-library/react';
import {setLanguage} from '@i18n';
import {clearSessionCaches} from '@services/sessionCache';
import TradePlans,{planRequest,planTransport,tradePlanPresentation,type TradePlan} from './TradePlans';
import {decodeConditionalReceipt, type ConditionalPlan} from './conditionalPlanApi';
import {conditionalTransport} from './ConditionalPlanRow';
import CopilotMarkdown from './CopilotMarkdown';

const originalFetch=globalThis.fetch;
const originalHistorySocket=planTransport.subscribe,originalConditionalSocket=conditionalTransport.subscribe;
const calls:Array<{path:string;method:string;query:string;body?:Record<string,unknown>}>=[];
const standard={executionMode:'conditional',dispatchMode:'standard',brokerSubmitted:false};
const plan:TradePlan={id:'long',side:'buy',trigger:'close_break_retest',symbol:'MNQ',timeframe:'5m',
  entryPrice:'25886.75',stopLossPrice:'25859.75',takeProfitPrices:['25953.25']};
const planContract:ConditionalPlan={schemaVersion:'ati.copilot.conditional-plan.v1',symbol:'MNQ',timeframe:'5m',
  side:'buy',trigger:'close_break_retest',breakoutPrice:'25886.75',stopLossPrice:'25859.75',
  takeProfitPrice:'25953.25',takeProfitChoices:['25953.25'],targetIndex:0,maxRetestBars:3,
  contract:{id:333,localSymbol:'MNQZ6'},priceEvidence:'finalized_trade_bar_close',
  entryPriceBoundary:'25891.0'};
const firstBinding='a'.repeat(64), secondBinding='b'.repeat(64);
const base={...standard,previewBinding:firstBinding,status:'not_started',revision:0,operationId:'shadow-operation',conditionalPlan:planContract,canArm:true};
const armed={...standard,previewBinding:firstBinding,status:'waiting_breakout',revision:1,operationId:'shadow-operation',barsWaited:0,conditionalPlan:planContract};
const path='/spec/copilot/plans/'+'1'.repeat(32)+'/long/conditional';
const fixture=(pendingConfirmation=false, list=[plan])=>
  render(<TradePlans plans={list} turnId={'1'.repeat(32)} ownerKey="fixture-owner" token="fixture-token" authorized pendingConfirmation={pendingConfirmation}/>);
const send=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status});
const disabled=(node:HTMLElement)=>Boolean((node as HTMLButtonElement).disabled);
let previewPost:(body:Record<string,unknown>)=>Response;
let history=()=>send({status:'not_started'});
let get:(query:string)=>Response, post:()=>Response|Promise<Response>, remove:()=>Response;

const immediate={...plan,trigger:'immediate',id:'immediate'} as const;
const oldBoth={tradePlans:[plan,immediate],contingencyPlans:[plan]};
assert.deepEqual(tradePlanPresentation('chat',{...oldBoth,recommendation:'HOLD'}).plans,[]);
assert.deepEqual(tradePlanPresentation('chat',oldBoth).plans,[]);
assert.deepEqual(tradePlanPresentation('chat',{...oldBoth,tradePlans:[],recommendation:'CONDITIONAL'}).plans,[]);
assert.deepEqual(tradePlanPresentation('chat',{...oldBoth,recommendation:'CONDITIONAL'}).plans,[plan]);
assert.deepEqual(tradePlanPresentation('chat',{...oldBoth,recommendation:'IMMEDIATE'}).plans,[immediate]);
assert.deepEqual(tradePlanPresentation('plan.prepare',{...oldBoth,recommendation:'IMMEDIATE'}).plans,[]);
assert.equal(tradePlanPresentation('chat',{...oldBoth,recommendation:'HOLD'}).allowImmediate,false);
assert.equal(decodeConditionalReceipt({...armed,conditionalPlan:{...planContract,
  session:{timezone:'America/New_York',start:'09:30',end:'11:30'}}},plan).status,'waiting_breakout');
const lastBarEnd='2026-12-03T10:20:00+00:00';
assert.equal(decodeConditionalReceipt({...armed,lastBarEnd},plan).lastBarEnd,lastBarEnd);
assert.equal(decodeConditionalReceipt({...armed,lastBarEnd:'invalid',lastBarClosePrice:'25886.50'},plan).lastBarClosePrice,undefined);

try{
  setLanguage('en');
  const commentary='Hold this session.\n\n| Side | Price |\n|---|---|\n| Short | 25805.5 |';
  const prose=render(<CopilotMarkdown suppressTables>{commentary}</CopilotMarkdown>);
  assert(prose.getByText('Hold this session.'));
  assert.equal(prose.queryByRole('table'),null);
  prose.rerender(<CopilotMarkdown>{commentary}</CopilotMarkdown>);
  assert(prose.getByRole('table'),'Unrelated active/non-HOLD prose tables retain their ordinary presentation');
  cleanup();
  const socket={send:()=>true,dispose:()=>{},isOpen:()=>true};
  planTransport.subscribe=()=>socket as ReturnType<typeof planTransport.subscribe>;
  conditionalTransport.subscribe=()=>socket as ReturnType<typeof conditionalTransport.subscribe>;
  globalThis.fetch=async(input,init)=>{
    const full=String(input), method=init?.method||'GET', url=new URL(full,'https://fixture.invalid'), path=url.pathname;
    calls.push({path,method,query:url.search,...(init?.body?{body:JSON.parse(String(init.body))}:{})});
    assert(!path.endsWith('/execute'),'Never use the legacy immediate endpoint');
    if(path.endsWith('/conditional/preview')){
      assert.equal(method,'POST');
      return previewPost(JSON.parse(String(init?.body)));
    }
    if(path.endsWith('/conditional'))return method==='POST'?post():method==='DELETE'?remove():get(url.search);
    return history();
  };

  get=()=>send(base);post=()=>send(armed);remove=()=>send({...armed,status:'cancelled',revision:3});
  const view=fixture(true);
  const table=view.getByRole('table',{name:'Trading plans awaiting confirmation'});
  assert.deepEqual(within(table).getAllByRole('button').map(b=>b.textContent),['Long']);
  assert.equal(within(table).queryByText('Previous broker execution'),null);
  assert.equal(within(table).queryByText('Not enabled'),null);
  assert.equal(view.queryByRole('button',{name:'Execution details'}),null);
  assert(view.getByRole('cell',{name:'25859.75'}));
  const trigger=view.getByRole('button',{name:'Long'});
  assert.equal(calls.length,0);
  trigger.focus();fireEvent.click(trigger);
  await waitFor(()=>assert(view.getByText(/A completed 5-minute candle must close above/)));
  assert.match(view.getByRole('dialog').textContent||'',/a different candle/);
  assert(view.getByText(/Enabling sends no order now/));
  assert.equal(view.queryByText('Account scope'),null,'Plan + market preview never requests an account binding.');
  assert(view.getByText('Authored breakout threshold'));
  assert(view.getByText('Reviewed maximum buy price'));
  assert(view.getByText('25891.0'));
  assert.equal(calls.filter(c=>c.method==='POST').length,0);
  assert(disabled(view.getByRole('button',{name:'Confirm conditional entry'})));
  fireEvent.click(view.getByRole('checkbox',{name:/I confirm this entry may be submitted/}));
  fireEvent.click(view.getByRole('button',{name:'Confirm conditional entry'}));
  await waitFor(()=>assert(view.getAllByText(/Waiting for a breakout close/).length));
  assert.equal(view.queryByRole('dialog'),null,'An admitted order automatically closes the activation dialog');
  assert.deepEqual(calls.filter(c=>c.method==='POST').map(c=>[c.path,c.body?.quantity,c.body?.targetIndex,c.body?.previewBinding,Object.keys(c.body||{}).sort()]),
    [[path,1,0,firstBinding,['expiresAt','previewBinding','quantity','targetIndex']]]);
  get=()=>send({...armed,firstEligibleBarStart:'2026-12-03T10:15:00Z'});
  fireEvent.click(trigger);
  await waitFor(()=>assert(view.getByText('ATI has yet to check an eligible 5-minute close.')));
  const retestReceipt={...armed,status:'waiting_retest',revision:2,barsWaited:1,lastBarEnd,lastBarClosePrice:'25887.50'};
  get=()=>send(retestReceipt);
  fireEvent.click(view.getByRole('button',{name:'Refresh verified status'}));
  await waitFor(()=>assert(view.getAllByText(/Waiting for a later retest close/).length));
  assert(view.getByRole('dialog',{name:'Conditional order status'}));
  assert(view.getByText(/Completed retest candles: 1/));
  assert(view.getByText('Last 5-minute close checked by ATI · 2026-12-03 10:20 UTC · 25887.50'));
  get=()=>send(armed);
  fireEvent.click(view.getByRole('button',{name:'Refresh verified status'}));
  await waitFor(()=>assert(view.getByRole('alert').textContent?.includes('COPILOT_CONDITIONAL_OUTCOME_UNKNOWN')));
  assert(view.getAllByText(/Waiting for a later retest close/).length,'Out-of-order read cannot regress display');
  assert(disabled(view.getByRole('button',{name:'Cancel conditional plan'})));
  get=()=>send(retestReceipt);
  fireEvent.click(view.getByRole('button',{name:'Refresh verified status'}));
  await waitFor(()=>assert(!disabled(view.getByRole('button',{name:'Cancel conditional plan'}))));
  fireEvent.click(view.getByRole('button',{name:'Cancel conditional plan'}));
  assert.equal(calls.filter(c=>c.method==='DELETE').length,0);
  fireEvent.click(view.getByRole('button',{name:'Confirm cancellation'}));
  await waitFor(()=>assert(view.getAllByText(/Monitoring cancelled/).length));
  assert.deepEqual(calls.filter(c=>c.method==='DELETE').map(c=>c.path),[path]);
  assert.equal(view.queryByRole('button',{name:'Confirm conditional entry'}),null);
  fireEvent.keyDown(document,{key:'Escape'});
  assert.equal(view.queryByRole('dialog'),null);
  assert.equal(document.activeElement,trigger,'Closing the dialog restores focus');

  cleanup();clearSessionCaches();calls.length=0;
  let observed={...armed, revision:2, status:'outcome_unknown'};
  get=()=>send(observed);
  const actual=fixture();
  fireEvent.click(actual.getByRole('button',{name:'Long'}));
  await waitFor(()=>assert(actual.getByRole('alert').textContent?.includes('do not submit another entry')));
  assert.equal(actual.queryByRole('button',{name:'Confirm conditional entry'}),null);
  assert.equal(actual.queryByRole('button',{name:'Cancel conditional plan'}),null,'Unknown release must not cancel a possible order');
  assert.equal(actual.queryByRole('button',{name:'Execution details'}),null,'Unknown release has no verified current order');
  observed={...armed,revision:3,status:'submitted',order:{id:321,status:'Submitted'},observedClosePrice:'25889.75',releasePriceSource:'finalized_trade_bar_close'} as typeof observed;
  fireEvent.click(actual.getByRole('button',{name:'Refresh verified status'}));
  await waitFor(()=>assert(actual.getByText(/order service accepted the request/)));
  assert.equal(actual.queryByText(/order acknowledgement was received/),null);
  assert(actual.getByText(/Observed closed-bar price: 25889.75. This is not a fill price/));
  observed={...armed,revision:4,status:'submitted',brokerSubmitted:true,order:{id:321,status:'Submitted'}} as typeof observed;
  fireEvent.click(actual.getByRole('button',{name:'Refresh verified status'}));
  await waitFor(()=>assert(actual.getByText(/order acknowledgement was received/)));
  assert.equal(within(actual.getByRole('table')).queryByText('Previous broker execution'),null);
  history=()=>send({status:'submitted',order:{id:999,status:'Submitted'}});
  fireEvent.click(actual.getByRole('button',{name:'Execution details'}));
  const detail=await actual.findByRole('dialog',{name:'Execution details'});
  await waitFor(()=>assert(within(detail).getByRole('alert')));
  assert.equal(within(detail).queryByText(/Order #999/),null,'A different order must not appear in the current-plan details');
  history=()=>send({status:'submitted',order:{id:321,status:'Submitted',order_type:'LMT'}});
  fireEvent.click(within(detail).getByRole('button',{name:'Refresh status'}));
  await waitFor(()=>assert(within(detail).getByText(/Order #321/)));
  assert(calls.every(c=>c.method==='GET'));
  history=()=>send({status:'not_started'});
  assert.throws(()=>decodeConditionalReceipt({...armed,status:'submitted',brokerSubmitted:true},plan),/COPILOT_CONDITIONAL/);
  assert.throws(()=>decodeConditionalReceipt({...armed,status:'rejected',brokerSubmitted:true,order:{id:321}},plan),/COPILOT_CONDITIONAL/);

  cleanup();clearSessionCaches();calls.length=0;
  get=()=>send({...base,dispatchMode:'shadow',conditionalPlan:{...planContract,priceEvidence:'unavailable',entryPriceBoundary:null}});
  const oldShadow=fixture();
  fireEvent.click(oldShadow.getByRole('button',{name:'Long'}));
  await waitFor(()=>assert(oldShadow.getByText(/earlier plan only monitors/)));
  assert.equal(oldShadow.queryByRole('button',{name:'Confirm conditional entry'}),null,'Historical shadow never activates a new watcher');
  assert(calls.every(c=>c.method==='GET'));

  cleanup();clearSessionCaches();calls.length=0;
  get=()=>send({detail:{code:'COPILOT_CONDITIONAL_UNAVAILABLE'}},404);
  const unavailable=fixture(true,[plan,{...plan,id:'wrong-timeframe',trigger:'close_break',timeframe:'1m'}]);
  assert(disabled(unavailable.getAllByRole('button',{name:'Long'})[1]!));
  fireEvent.click(unavailable.getAllByRole('button',{name:'Long'})[0]!);
  await waitFor(()=>assert(unavailable.getByRole('alert').textContent?.includes('COPILOT_CONDITIONAL_UNAVAILABLE')));
  assert(unavailable.getByText(/Verified preview is unavailable/));
  assert.equal(unavailable.queryByRole('button',{name:'Confirm conditional entry'}),null);
  assert.deepEqual(calls.map(c=>c.method),['GET']);

  cleanup();clearSessionCaches();calls.length=0;
  const choices=['25953.25','26013.25'];
  const firstChoice={...planContract,takeProfitChoices:choices};
  const secondChoice={...firstChoice,takeProfitPrice:'26013.25',targetIndex:1};
  let refreshWrongTarget=false;
  get=query=>send({...base,conditionalPlan:query==='?targetIndex=1'&&!refreshWrongTarget?secondChoice:firstChoice,
    previewBinding:query==='?targetIndex=1'&&!refreshWrongTarget?secondBinding:firstBinding});
  post=()=>send({...armed,conditionalPlan:secondChoice,previewBinding:secondBinding});
  const multi=fixture(false,[{...plan,takeProfitPrices:choices}]);
  fireEvent.click(multi.getByRole('button',{name:'Long'}));
  await waitFor(()=>assert(multi.getByRole('combobox',{name:'Take-profit target'})));
  const multiConfirm=()=>multi.getByRole('button',{name:'Confirm conditional entry'});
  const multiCheck=()=>multi.getByRole('checkbox',{name:/I confirm this entry may be submitted/});
  fireEvent.click(multiCheck());
  assert(!disabled(multiConfirm()));
  refreshWrongTarget=true;
  fireEvent.change(multi.getByRole('combobox',{name:'Take-profit target'}),{target:{value:'1'}});
  await waitFor(()=>assert(multi.getByRole('alert').textContent?.includes('COPILOT_CONDITIONAL_PREVIEW_UNVERIFIED')));
  assert(disabled(multiConfirm()));
  assert.equal(multi.queryByText('SL 25859.75 · TP 25953.25'),null);
  refreshWrongTarget=false;
  fireEvent.click(multi.getByRole('button',{name:'Refresh verified status'}));
  await waitFor(()=>assert(multi.getByText('SL 25859.75 · TP 26013.25')));
  assert(multi.getByText('25891.0'));
  assert.deepEqual(calls.map(c=>c.query),['','?targetIndex=1','?targetIndex=1']);
  assert(disabled(multiConfirm()));
  fireEvent.click(multiCheck());
  fireEvent.click(multiConfirm());
  await waitFor(()=>assert(multi.getAllByText(/Waiting for a breakout close/).length));
  assert.deepEqual(calls.filter(c=>c.method==='POST').map(c=>[c.body?.targetIndex,c.body?.previewBinding]),[[1,secondBinding]]);

  cleanup();clearSessionCaches();calls.length=0;
  const protectedBinding='d'.repeat(64);
  const splitDraft={quantity:2,targetIndex:0,entryPrice:25890,stopLossPrice:25859.5,takeProfitPrices:[25953.25,26000],firstTakeProfitQuantity:1};
  const originalTwoTargets={...firstChoice};
  const ownerProtection={entryPrice:'25890.0',stopLossPrice:'25859.5',takeProfitPrices:['25953.25','26000.0'],
    firstTakeProfitQuantity:1,eeMode:'fixed',entryLimitEdited:true,quantity:2};
  const protectedPlan={...originalTwoTargets,stopLossPrice:'25859.5',takeProfitPrice:'26000.0',
    takeProfitChoices:ownerProtection.takeProfitPrices,protection:ownerProtection,entryPriceBoundary:'25890.0'};
  const splitWire={...base,conditionalPlan:protectedPlan,previewBinding:protectedBinding};
  get=()=>send({...base,conditionalPlan:originalTwoTargets});
  let brokenEcho=true;
  previewPost=body=>{
    assert.deepEqual(body,splitDraft);
    return send(brokenEcho?{...splitWire,conditionalPlan:{...protectedPlan,protection:{...ownerProtection,firstTakeProfitQuantity:0.5}}}:splitWire);
  };
  post=()=>send({...armed,conditionalPlan:protectedPlan,previewBinding:protectedBinding});
  const custom=fixture(false,[{...plan,takeProfitPrices:choices}]);
  fireEvent.click(custom.getByRole('button',{name:'Long'}));
  const customSubmit=()=>custom.getByRole('button',{name:'Confirm conditional entry'});
  const customReview=()=>custom.getByRole('button',{name:'Review protection settings'});
  await waitFor(()=>assert(custom.getByRole('checkbox',{name:/Customize SL\/TP/})));
  fireEvent.click(custom.getByRole('checkbox',{name:/Customize SL\/TP/}));
  fireEvent.change(custom.getByRole('spinbutton',{name:'Quantity (contracts)'}),{target:{value:'2'}});
  fireEvent.change(custom.getByLabelText('Entry price limit'),{target:{value:'25890'}});
  fireEvent.change(custom.getByLabelText('Stop-loss price (SL)'),{target:{value:'25859.5'}});
  fireEvent.click(custom.getByRole('checkbox',{name:'Split take profit'}));
  fireEvent.change(custom.getByLabelText('Second take-profit price (TP2)'),{target:{value:'26000'}});
  assert(disabled(customSubmit()));
  fireEvent.click(customReview());
  await waitFor(()=>assert(custom.getByRole('alert').textContent?.includes('COPILOT_CONDITIONAL_PREVIEW_UNVERIFIED')));
  assert(disabled(customSubmit()),'Never use a preview that changed TP1 quantity');
  brokenEcho=false;
  fireEvent.click(customReview());
  await waitFor(()=>assert(custom.getByText(/TP1 closes 1; TP2 closes the remainder/)));
  assert(custom.getByText(/^A completed 5-minute candle must close above 25886.75/),'Authored breakout stays separate from edited 25890 limit');
  assert(custom.getByText(/SL 25859.5 · TP 26000.0/));
  assert(disabled(customSubmit()));
  const customCheck=()=>custom.getByRole('checkbox',{name:/I confirm this entry may be submitted/});
  fireEvent.click(customCheck());
  fireEvent.change(custom.getByLabelText('Stop-loss price (SL)'),{target:{value:'25859.75'}});
  assert(disabled(customSubmit()),'Editing SL invalidates the confirmed token instantly');
  fireEvent.change(custom.getByLabelText('Stop-loss price (SL)'),{target:{value:'25859.5'}});
  assert(disabled(customSubmit()),'Undoing edits is not an implicit new confirmation');
  fireEvent.click(customReview());
  await waitFor(()=>assert(!disabled(customCheck())));
  fireEvent.click(customCheck());fireEvent.click(customSubmit());
  await waitFor(()=>assert(custom.getAllByText(/Waiting for a breakout close/).length));
  const customArms=calls.filter(c=>c.method==='POST'&&c.path===path);
  assert.equal(customArms.length,1);
  const splitSent=customArms[0]?.body??{};
  const {expiresAt:splitExpiry,...splitBound}=splitSent;
  assert.equal(typeof splitExpiry,'number');
  assert.deepEqual(splitBound,{...splitDraft,previewBinding:protectedBinding});

  cleanup();clearSessionCaches();calls.length=0;
  const trailDraft={quantity:1,targetIndex:0,entryPrice:25890,stopLossPrice:25859.75,takeProfitPrices:[25953.25],eeMode:'trail_stop'};
  const trailPlan={...planContract,entryPriceBoundary:'25890.0',protection:{entryPrice:'25890.0',stopLossPrice:planContract.stopLossPrice,
    takeProfitPrices:planContract.takeProfitChoices,entryLimitEdited:true,quantity:1,firstTakeProfitQuantity:null,eeMode:'trail_stop'}};
  get=()=>send(base);
  previewPost=body=>{assert.deepEqual(body,trailDraft);return send({...base,conditionalPlan:trailPlan,previewBinding:protectedBinding});};
  post=()=>send({...armed,conditionalPlan:trailPlan,previewBinding:protectedBinding});
  const trailer=fixture();
  fireEvent.click(trailer.getByRole('button',{name:'Long'}));
  await waitFor(()=>assert(trailer.getByRole('checkbox',{name:/Customize SL\/TP/})));
  fireEvent.click(trailer.getByRole('checkbox',{name:/Customize SL\/TP/}));
  assert(disabled(trailer.getByRole('checkbox',{name:'Split take profit'})));
  fireEvent.click(trailer.getByRole('checkbox',{name:'Trail stop (fixed points)'}));
  fireEvent.change(trailer.getByLabelText('Entry price limit'),{target:{value:'25890'}});
  fireEvent.click(trailer.getByRole('button',{name:'Review protection settings'}));
  await waitFor(()=>assert(trailer.getByText('Reviewed protection mode')));
  fireEvent.click(trailer.getByRole('checkbox',{name:/I confirm this entry may be submitted/}));
  fireEvent.click(trailer.getByRole('button',{name:'Confirm conditional entry'}));
  await waitFor(()=>assert(trailer.getAllByText(/Waiting for a breakout close/).length));
  assert.equal(calls.filter(c=>c.method==='POST'&&c.path===path)[0]?.body?.eeMode,'trail_stop');

  cleanup();clearSessionCaches();calls.length=0;
  get=()=>send({...base,canArm:false,conditionalPlan:{...planContract,entryPriceBoundary:planContract.breakoutPrice},
    reason:'COPILOT_CONDITIONAL_ENTRY_CAP_REQUIRES_REVIEW'});
  const capOwnerDraft={quantity:1,targetIndex:0,entryPrice:25890};
  const capPlan={...trailPlan,protection:{...trailPlan.protection,eeMode:'fixed'}};
  previewPost=body=>{assert.deepEqual(body,capOwnerDraft);return send({...base,conditionalPlan:capPlan,previewBinding:protectedBinding});};
  post=()=>send({...armed,conditionalPlan:capPlan,previewBinding:protectedBinding});
  const cap=fixture();
  fireEvent.click(cap.getByRole('button',{name:'Long'}));
  await waitFor(()=>assert(cap.getByText(/maximum buy price above the breakout threshold/)));
  const capButton=()=>cap.getByRole('button',{name:'Confirm conditional entry'});
  const capConsent=()=>cap.getByRole('checkbox',{name:/I confirm this entry may be submitted/});
  const capField=cap.getByRole('textbox',{name:'Maximum buy price'}) as HTMLInputElement;
  assert.equal(capField.value,'25886.75','Never invent a cap');
  assert(disabled(capButton()));
  assert(disabled(capConsent()));
  assert.equal(cap.queryByText(/monitoring service is not ready/),null,'A reviewable cap is not a service failure');
  assert.equal((cap.getByRole('checkbox',{name:/Customize SL/}) as HTMLInputElement).checked,false);
  assert.equal(cap.queryByLabelText('Stop-loss price (SL)'),null);
  fireEvent.change(capField,{target:{value:'25890'}});
  assert.equal(calls.filter(c=>c.method==='POST').length,0);
  fireEvent.click(cap.getByRole('button',{name:'Review entry limit'}));
  await waitFor(()=>assert(cap.getByText('25890.0')));
  assert(cap.getByText(/^A completed 5-minute candle must close above 25886.75/));
  assert(!disabled(capConsent()));
  assert(disabled(capButton()),'Reviewed entry never auto-arms');
  fireEvent.click(capConsent());
  fireEvent.click(capButton());
  await waitFor(()=>assert(cap.getAllByText(/Waiting for a breakout close/).length));
  assert.deepEqual(calls.filter(c=>c.path===path&&c.method==='POST').map(c=>c.body?.entryPrice),[25890]);
  assert(!calls.some(c=>c.body&&('dispatchMode' in c.body||'account' in c.body||'stopLossPrice' in c.body||
    'takeProfitPrices' in c.body||'eeMode' in c.body)),'Cap-only review does not change protection or account scope');

  cleanup();clearSessionCaches();calls.length=0;
  // User screenshot: MNQZ6, both breakout and minimum sell price 25805.5.
  const short:TradePlan={...plan,id:'short',side:'sell',entryPrice:'25805.5',stopLossPrice:'25818.75',takeProfitPrices:['25778.5']};
  const shortPath=path.replace('/long/','/short/');
  const shortContract={...planContract,side:'sell',breakoutPrice:short.entryPrice,stopLossPrice:short.stopLossPrice,
    takeProfitPrice:short.takeProfitPrices[0],takeProfitChoices:short.takeProfitPrices,entryPriceBoundary:short.entryPrice,
    contract:{id:815824267,localSymbol:'MNQZ6'}};
  const floorProtected={...shortContract,entryPriceBoundary:'25805.25',
    protection:{entryPrice:'25805.25',stopLossPrice:'25818.75',takeProfitPrices:['25778.5'],firstTakeProfitQuantity:null,
      quantity:1,eeMode:'fixed',entryLimitEdited:true}};
  const floorDraft={quantity:1,targetIndex:0,entryPrice:25805.25};
  const floorFixture={...base,canArm:false,conditionalPlan:shortContract,reason:'COPILOT_CONDITIONAL_ENTRY_CAP_REQUIRES_REVIEW'};
  get=()=>send(floorFixture);
  previewPost=body=>{assert.deepEqual(body,floorDraft);return send({...base,conditionalPlan:floorProtected,previewBinding:protectedBinding});};
  post=()=>send({...armed,conditionalPlan:floorProtected,previewBinding:protectedBinding});
  const floor=fixture(false,[short]);
  fireEvent.click(floor.getByRole('button',{name:'Short'}));
  await waitFor(()=>assert(floor.getByText(/minimum sell price below the breakout threshold/)));
  const directionTable=floor.getByRole('table');
  assert.deepEqual(within(directionTable).getAllByRole('button').map(b=>b.textContent),['Short']);
  assert.equal(within(directionTable).queryByText('Previous broker execution'),null);
  assert.equal(within(directionTable).queryByText('Not enabled'),null);
  const floorInput=floor.getByRole('textbox',{name:'Minimum sell price'}) as HTMLInputElement;
  const floorConsent=()=>floor.getByRole('checkbox',{name:/I confirm this entry may be submitted/});
  const floorConfirm=()=>floor.getByRole('button',{name:'Confirm conditional entry'});
  const floorReview=()=>floor.getByRole('button',{name:'Review entry limit'});
  assert.equal(floorInput.value,'25805.5');
  assert(floor.getByText('Reviewed minimum sell price'));
  assert(disabled(floorConfirm()));assert(disabled(floorConsent()));
  assert.equal((floor.getByRole('checkbox',{name:/Customize SL/}) as HTMLInputElement).checked,false);
  assert.deepEqual(calls.map(c=>c.method),['GET']);
  fireEvent.change(floorInput,{target:{value:'25805.25'}});
  fireEvent.click(floor.getByRole('button',{name:'Refresh verified status'}));
  await waitFor(()=>assert(!disabled(floorReview())));
  assert.deepEqual(calls.map(c=>c.method),['GET','GET'],'Refresh never substitutes for the explicit price review');
  assert(disabled(floorConsent()));
  fireEvent.click(floorReview());
  await waitFor(()=>assert(!disabled(floorConsent())));
  assert(floor.getByText(/^A completed 5-minute candle must close below 25805.5/));
  assert(floor.getByText('SL 25818.75 · TP 25778.5'));
  assert(disabled(floorConfirm()));
  fireEvent.click(floorConsent());
  assert(!disabled(floorConfirm()));
  fireEvent.change(floorInput,{target:{value:'25805.00'}});
  assert(disabled(floorConsent()));assert(disabled(floorConfirm()),'An edited limit invalidates confirmation');
  fireEvent.change(floorInput,{target:{value:'25805.25'}});
  assert(disabled(floorConsent()),'Returning to the previous value still requires fresh review');
  fireEvent.click(floorReview());
  await waitFor(()=>assert(!disabled(floorConsent())));
  fireEvent.click(floorConsent());fireEvent.click(floorConfirm());
  await waitFor(()=>assert(floor.getAllByText(/Waiting for a breakout close/).length));
  const floorArms=calls.filter(c=>c.path===shortPath&&c.method==='POST');
  assert.equal(floorArms.length,1);
  const {expiresAt:floorExpiry,previewBinding:floorBinding,...exactFloor}=floorArms[0]?.body??{};
  assert.equal(typeof floorExpiry,'number');assert.equal(floorBinding,protectedBinding);
  assert.deepEqual(exactFloor,floorDraft);

  cleanup();clearSessionCaches();calls.length=0;
  const preparedShort={...shortContract,entryPriceBoundary:'25802.75',minimumGrossRewardRisk:'1.5',entryRoomPoints:'2.75',
    priceEvidence:'market_data_latest_price_after_close' as const};
  const lastEligibleCloseAt=Date.parse('2026-11-26T06:05:00Z')/1000;
  const activeShort={...armed,conditionalPlan:preparedShort,previewBinding:protectedBinding,
    firstEligibleBarStart:'2026-11-26T05:35:00Z',lastEligibleCloseAt,expiresAt:lastEligibleCloseAt+60};
  get=()=>send({...base,conditionalPlan:preparedShort,previewBinding:protectedBinding,
    monitoringPolicy:{minMinutes:15,maxMinutes:60,stepMinutes:5,defaultMinutes:30}});
  post=()=>send({detail:{code:'COPILOT_CONDITIONAL_PRE_ARM_STOP_TOUCHED'}},409);
  const stopReached=fixture(false,[short]);
  fireEvent.click(stopReached.getByRole('button',{name:'Short'}));
  const confirmStopReached=await stopReached.findByRole('button',{name:'Confirm conditional entry'});
  await waitFor(()=>assert(!disabled(confirmStopReached)));
  fireEvent.click(confirmStopReached);
  await waitFor(()=>assert(stopReached.getByText('Price has already reached the proposed stop loss. Monitoring did not start.')));
  assert.equal(stopReached.getAllByRole('alert').length,1,'A known pre-admission rejection has no unresolved write');
  assert(disabled(confirmStopReached));
  fireEvent.click(stopReached.getByRole('button',{name:'Refresh verified status'}));
  await waitFor(()=>assert(!disabled(confirmStopReached)));
  assert.deepEqual(calls.map(c=>c.method),['GET','POST','GET']);

  cleanup();clearSessionCaches();calls.length=0;
  post=()=>send(activeShort);
  let pushed:Parameters<typeof conditionalTransport.subscribe>[0]['onMessage'];
  conditionalTransport.subscribe=options=>{pushed=options.onMessage;return socket as ReturnType<typeof conditionalTransport.subscribe>;};
  const readyShort=fixture(false,[short]);
  fireEvent.click(readyShort.getByRole('button',{name:'Short'}));
  await waitFor(()=>assert(!disabled(readyShort.getByRole('button',{name:'Confirm conditional entry'}))));
  assert(readyShort.getByText('25802.75'));
  assert(readyShort.getByText('1.5:1'));
  assert(readyShort.getByText('From trigger to entry limit'));
  assert(readyShort.getByText('2.75 points'));
  assert(readyShort.getByText('After confirmation, wait for the latest price to be below 25805.5 and at or above 25802.75.'));
  const windowInput=readyShort.getByRole('spinbutton',{name:'Monitoring validity (minutes)'}) as HTMLInputElement;
  assert.deepEqual([windowInput.value,windowInput.min,windowInput.max,windowInput.step],['30','15','60','5']);
  assert.equal(readyShort.queryByRole('button',{name:'Review entry limit'}),null);
  assert.equal(readyShort.queryByRole('checkbox',{name:/I confirm this entry may be submitted/}),null);
  fireEvent.click(readyShort.getByRole('button',{name:'Confirm conditional entry'}));
  await waitFor(()=>assert(readyShort.getByText('Waiting for a breakout close')));
  assert.equal(readyShort.queryByRole('dialog'),null);
  assert.deepEqual(calls.map(c=>c.method),['GET','POST']);
  assert.deepEqual(calls[1].body,{quantity:1,targetIndex:0,monitoringMinutes:30,previewBinding:protectedBinding});
  const waitingEntry={...activeShort,status:'waiting_entry',setupConfirmed:true,revision:2};
  get=()=>send(waitingEntry);
  await act(async()=>pushed?.(JSON.stringify({type:'event',event:'copilot.conditional.changed',
    payload:{operationId:activeShort.operationId,revision:2}})));
  await waitFor(()=>assert(readyShort.getByText('Waiting for a real-time entry price')));
  assert.equal(readyShort.queryByRole('dialog'),null);
  get=()=>send({...waitingEntry,status:'expired',revision:3});
  await act(async()=>pushed?.(JSON.stringify({type:'event',event:'copilot.conditional.changed',
    payload:{operationId:activeShort.operationId,revision:3}})));
  await waitFor(()=>assert(readyShort.getByText('Monitoring expired')));
  assert.equal(readyShort.queryByRole('dialog'),null,'Status pushes update the card without reopening the dialog');
  fireEvent.click(readyShort.getByRole('button',{name:'Short'}));
  await waitFor(()=>assert(readyShort.getByText('Last eligible bar closes 2026-11-26 06:05 UTC')));
  conditionalTransport.subscribe=()=>socket as ReturnType<typeof conditionalTransport.subscribe>;

  cleanup();clearSessionCaches();calls.length=0;
  const closeOnly={...plan,id:'close-only',trigger:'close_break' as const};
  const closeContract={...planContract,trigger:'close_break',maxRetestBars:0};
  get=()=>send({...base,conditionalPlan:closeContract});
  post=()=>send({...armed,conditionalPlan:closeContract});
  const single=fixture(false,[closeOnly]);
  fireEvent.click(single.getByRole('button',{name:'Long'}));
  await waitFor(()=>assert(single.getByText(/A completed 5-minute candle must close above/)));
  assert(single.getByText(/Allow time for one complete candle/));
  assert.equal(single.queryByText(/a different candle/),null);
  fireEvent.click(single.getByRole('checkbox',{name:/I confirm this entry may be submitted/}));
  fireEvent.click(single.getByRole('button',{name:'Confirm conditional entry'}));
  await waitFor(()=>assert(single.getAllByText(/Waiting for a breakout close/).length));
  assert(calls.some(c=>c.method==='POST'&&c.path.endsWith('/close-only/conditional')));
  assert.throws(()=>decodeConditionalReceipt({...armed,conditionalPlan:closeContract},plan),/COPILOT_CONDITIONAL/);
  assert.throws(()=>decodeConditionalReceipt({...armed,status:'waiting_retest',conditionalPlan:closeContract},closeOnly),/COPILOT_CONDITIONAL/);

  cleanup();clearSessionCaches();calls.length=0;
  get=()=>send({...base,canArm:false,reason:'COPILOT_CONDITIONAL_FINAL_BAR_SOURCE_UNAVAILABLE'});
  const notReady=fixture();
  fireEvent.click(notReady.getByRole('button',{name:'Long'}));
  await waitFor(()=>assert(notReady.getByText(/final-candle feed is unavailable/)));
  assert(disabled(notReady.getByRole('checkbox',{name:/I confirm this entry may be submitted/})));
  assert(disabled(notReady.getByRole('button',{name:'Confirm conditional entry'})));
  assert.equal(calls.filter(c=>c.method==='POST').length,0);

  cleanup();clearSessionCaches();calls.length=0;
  get=()=>send({...base,canArm:false,conditionalRolloutEnabled:false,paperAvailable:false,
    reason:'COPILOT_CONDITIONAL_ROLLOUT_DISABLED',conditionalPlan:undefined,previewBinding:undefined});
  const rollout=fixture();
  fireEvent.click(rollout.getByRole('button',{name:'Long'}));
  await waitFor(()=>assert(rollout.getByText(/Conditional monitoring is disabled on this deployment/)));
  assert(disabled(rollout.getByRole('button',{name:'Confirm conditional entry'})));
  assert.deepEqual(calls.map(c=>c.method),['GET'],'Disabled rollout never falls back to immediate order');
  assert.throws(()=>decodeConditionalReceipt({...base,conditionalRolloutEnabled:false},plan),/COPILOT_CONDITIONAL/);

  cleanup();clearSessionCaches();calls.length=0;
  get=()=>send(base);post=()=>send({detail:{code:'COPILOT_CONDITIONAL_OUTCOME_UNKNOWN'}},503);
  const uncertain=fixture();
  fireEvent.click(uncertain.getByRole('button',{name:'Long'}));
  await waitFor(()=>assert(uncertain.getByRole('checkbox',{name:/I confirm this entry may be submitted/})));
  fireEvent.click(uncertain.getByRole('checkbox',{name:/I confirm this entry may be submitted/}));
  await act(async()=>{fireEvent.click(uncertain.getByRole('button',{name:'Confirm conditional entry'}));});
  await waitFor(()=>assert(uncertain.getByRole('dialog').textContent?.includes('outcome is unknown')));
  fireEvent.click(uncertain.getByRole('button',{name:'Refresh verified status'}));
  await waitFor(()=>assert(calls.filter(c=>c.method==='GET').length>=2));
  assert(disabled(uncertain.getByRole('button',{name:'Confirm conditional entry'})));
  assert.equal(calls.filter(c=>c.method==='POST').length,1,'Unknown outcome cannot cause resend');
  cleanup();
  const reconnect=fixture();
  fireEvent.click(reconnect.getByRole('button',{name:'Long'}));
  await waitFor(()=>assert(reconnect.getByRole('dialog').textContent?.includes('outcome is unknown')));
  assert(disabled(reconnect.getByRole('button',{name:'Confirm conditional entry'})));
  assert.equal(calls.filter(c=>c.method==='POST').length,1,'Remount preserves uncertainty');

  cleanup();clearSessionCaches();calls.length=0;
  get=()=>send(base);post=()=>send({detail:{code:'COPILOT_CONDITIONAL_EXPIRY_TOO_SOON'}},409);
  const rejected=fixture();
  fireEvent.click(rejected.getByRole('button',{name:'Long'}));
  await waitFor(()=>assert(rejected.getByRole('checkbox',{name:/I confirm this entry may be submitted/})));
  fireEvent.click(rejected.getByRole('checkbox',{name:/I confirm this entry may be submitted/}));
  fireEvent.click(rejected.getByRole('button',{name:'Confirm conditional entry'}));
  await waitFor(()=>assert(rejected.getByRole('alert').textContent?.includes('The plan expires too soon')));
  fireEvent.click(rejected.getByRole('button',{name:'Refresh verified status'}));
  await waitFor(()=>assert(!disabled(rejected.getByRole('checkbox',{name:/I confirm this entry may be submitted/}))));
  assert(disabled(rejected.getByRole('button',{name:'Confirm conditional entry'})),'Pre-admission rejection still requires fresh user confirmation');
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
  fireEvent.click(rolled.getByRole('button',{name:'Long'}));
  const armButton=()=>rolled.getByRole('button',{name:'Confirm conditional entry'});
  const confirmationBox=()=>rolled.getByRole('checkbox',{name:/I confirm this entry may be submitted/});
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

assert.equal(decodeConditionalReceipt(armed,plan).dispatchMode,'standard');
for(const raw of [
  {...armed,brokerSubmitted:true},{...armed,dispatchMode:'paper'},{...armed,orderId:123},
  {...base,previewBinding:undefined},{...base,previewBinding:'a'.repeat(63)},{...base,previewBinding:'A'.repeat(64)},
  {...base,conditionalPlan:undefined},{...base,conditionalPlan:{...planContract,targetIndex:1}},
  {...base,conditionalPlan:{...planContract,takeProfitChoices:['25999']}},{...armed,revision:0},{...armed,conditionalPlan:{...planContract,symbol:'MES'}},
  {...armed,conditionalPlan:{...planContract,side:'sell'}},{...armed,conditionalPlan:{...planContract,breakoutPrice:'N/A'}},
]){
  assert.throws(()=>decodeConditionalReceipt(raw,plan),/COPILOT_CONDITIONAL/);
}
try{
  globalThis.fetch=async()=>{throw new Error('invalid request must never reach fetch');};
  await assert.rejects(()=>planRequest('execute','fixture-token'),/COPILOT_CONDITIONAL_UNAVAILABLE/);
}finally{globalThis.fetch=originalFetch;}

const {chromium}=require('@playwright/test');
const esbuild=require('esbuild'),path=require('node:path'),assert=require('node:assert/strict');
const locale=require('../src/i18n/locales/en.json');
(async()=>{
 const root=path.resolve(__dirname,'..');
 const bundle=await esbuild.build({stdin:{resolveDir:root,loader:'tsx',contents:`
  import React from 'react';import {createRoot} from 'react-dom/client';import Plans,{planTransport} from './src/features/copilot/TradePlans';import Markdown from './src/features/copilot/CopilotMarkdown';
  planTransport.subscribe=options=>{globalThis.planSocket=options;const socket={send:()=>true,dispose:()=>{},isOpen:()=>true};queueMicrotask(()=>options.onOpen?.(new Event('open')));return socket;};
  const plan={id:'buy',side:'buy',trigger:'close_break_retest',symbol:'QQQ',timeframe:'5m',entryPrice:'100.25',stopLossPrice:'98.25',takeProfitPrices:['104.75','108.25']};
  const plans=[plan,{...plan,id:'sell',side:'sell',entryPrice:'98.25',stopLossPrice:'100.25',takeProfitPrices:['95.25','92.25']}];
  function Fixture(){
    const [token,setToken]=React.useState('synthetic-token');
    globalThis.renewToken=()=>setToken('renewed-token');
    return <div style={{maxWidth:700,margin:'30px auto'}}><h2>Copilot · Synthetic execution UI test</h2><Markdown plans={plans}>{'| Direction | SL | TP |\\n| --- | --- | --- |\\n| BUY 100.25 | 98.25 | 104.75 / 108.25 |\\n| SELL 98.25 | 100.25 | 95.25 / 92.25 |'}</Markdown><Plans plans={plans} turnId={'1'.repeat(32)} ownerKey="synthetic-owner" token={token} brokerAccountId="synthetic-account" authorized/><Plans plans={plans} turnId={'2'.repeat(32)} ownerKey="synthetic-owner" token={token} authorized pendingConfirmation/></div>;
  }
  createRoot(document.getElementById('app')).render(<Fixture/>);`},
  bundle:true,platform:'browser',format:'iife',jsx:'automatic',write:false,outdir:'/private/tmp/ati-plan-browser',
  define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},plugins:[{name:'translations',setup(build){
   build.onResolve({filter:/^@i18n$/},()=>({path:'translations',namespace:'fixture'}));
   build.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'js',contents:`const strings=${JSON.stringify(locale)};const i18n={t:(key,params)=>{let value=key.split('.').reduce((v,k)=>v?.[k],strings)||params?.defaultValue||key;for(const [k,v] of Object.entries(params||{}))value=value.replace('{{'+k+'}}',v);return value;}};export default i18n;export const useTranslation=()=>i18n;`}));
  }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const browser=await chromium.launch({headless:true,...(process.env.ATI_TEST_CHROMIUM_EXECUTABLE?{executablePath:process.env.ATI_TEST_CHROMIUM_EXECUTABLE}:{channel:'chrome'})});
 try{
  const page=await browser.newPage({viewport:{width:1400,height:900}});
  const writes=[],reads=[],errors=[],actions=[],conditionalReads=[];
  const operationId='c'.repeat(64), positionId='a'.repeat(64);
  const entry={id:1565,status:'Submitted',order_type:'LMT',adapter_id:'ibkr_paper',limit_price:100,quantity:2,filled_quantity:0};
  let receipt={status:'submitted',operationId,executionMode:'direct',order:entry,orders:[entry],orderType:'limit',
    entryPrice:100,eeMode:'trail_stop',confirmedStopLossPrice:'98.5',
    trailingPoints:{copilotStop:1.5,copilotPartialTarget:5,copilotTarget:9}};
  const attempts=new Map();
  const shadow=(side,status='not_started',revision=0,targetIndex=0)=>({
    executionMode:'conditional',dispatchMode:'standard',status,revision,brokerSubmitted:false,
    operationId:'operation-'+side,previewBinding:(side==='buy'?(targetIndex===0?'a':'c'):(targetIndex===0?'b':'d')).repeat(64),barsWaited:Math.max(0,revision-1),canArm:revision===0,
    conditionalPlan:{schemaVersion:'ati.copilot.conditional-plan.v1',symbol:'QQQ',timeframe:'5m',side,
      trigger:'close_break_retest',breakoutPrice:side==='buy'?'100.25':'98.25',stopLossPrice:side==='buy'?'98.25':'100.25',
      takeProfitPrice:(side==='buy'?['104.75','108.25']:['95.25','92.25'])[targetIndex],targetIndex,
      takeProfitChoices:side==='buy'?['104.75','108.25']:['95.25','92.25'],maxRetestBars:3,
      contract:{id:42,localSymbol:'QQQ'},
      priceEvidence:'finalized_trade_bar_close',entryPriceBoundary:side==='buy'?'102.25':'96.25'},
  });
  let mode={enabled:true,revision:0}, startTrailWrite, finishTrailWrite;
  const trailWriteStarted=new Promise(resolve=>{startTrailWrite=resolve;});
  const trailWrites=[];
  await page.routeWebSocket('**/ws/events',()=>{});
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const request=route.request();
   if(request.resourceType()==='document')return route.fulfill({contentType:'text/html',body:`<style>:root{--color-primary:#5265c7;--color-text-primary:#24324a;--color-text-secondary:#607089;--color-border-subtle:#dce3ec;--color-surface:#fff}body{font:14px system-ui;margin:0;background:#f5f7fb}*{box-sizing:border-box}${css}</style><div id="app"></div>`});
   const url=new URL(request.url());
   if(url.pathname.endsWith('/risk/exit/summary'))return route.fulfill({json:{items:[{symbol:'QQQ',runtime:{
    ownership_status:'verified',strategy_positions:[{owner_id:'copilot-plan:'+operationId,position_id:positionId,
      price_editable:true,position_qty:1,contract_id:42,copilot_trail:mode}]
   }}]}});
   if(url.pathname.endsWith('/risk/exit/copilot-trail')){
    assert.equal(url.searchParams.get('broker_account_id'),'synthetic-account');
    const body=request.postDataJSON();
    trailWrites.push(body);
    await new Promise(resolve=>{finishTrailWrite=resolve;startTrailWrite();});
    mode={enabled:body.enabled,revision:body.expected_revision+1};
    return route.fulfill({json:{position_id:positionId,...mode,stop_loss_price:98.5,take_profit_price:109}});
   }
   if(url.pathname.endsWith('/conditional')){
    const side=url.pathname.endsWith('/sell/conditional')?'sell':'buy',method=request.method();
    const body=request.postDataJSON();
    const targetIndex=method==='GET'?Number(url.searchParams.get('targetIndex')??0):Number(body?.targetIndex??0);
    const current=attempts.get(url.pathname)||shadow(side,'not_started',0,targetIndex);
    if(method==='GET'){conditionalReads.push(url.pathname);return route.fulfill({json:current});}
    assert(['POST','DELETE'].includes(method));
    if(method==='POST'){
      assert.deepEqual(Object.keys(body).sort(),['expiresAt','previewBinding','quantity','targetIndex']);
      assert.equal(body.previewBinding,current.previewBinding);
    }
    writes.push({method,path:url.pathname,body});
    const next=shadow(side,method==='POST'?'waiting_breakout':'cancelled',current.revision+1,current.conditionalPlan.targetIndex);
    attempts.set(url.pathname,next);
    return route.fulfill({json:next});
   }
   assert(!url.pathname.endsWith('/execute'),'The Copilot view must never POST an ordinary order');
   if(['PATCH','DELETE'].includes(request.method())){
    const method=request.method(),body=request.postDataJSON();
    assert(request.url().endsWith('/buy/order'));
    actions.push({method,body});
    const order=method==='PATCH'?{...receipt.order,limit_price:body.limitPrice}:{...receipt.order,status:'Cancelled'};
    receipt={...receipt,order,orders:[order]};
    return route.fulfill({json:receipt});
   }
   if(request.url().includes('/'+ '2'.repeat(32)+'/'))return route.fulfill({json:{status:'not_started'}});
   reads.push(request.url());
   return route.fulfill({json:receipt});
  });
  await page.goto('https://fixture.invalid');await page.addScriptTag({content:js});
  const trigger=page.getByRole('button',{name:'Long',exact:true}).first();await trigger.waitFor();
  const contingency=page.getByRole('table',{name:'Trading plans awaiting confirmation'});
  const contingencyShort=contingency.getByRole('button',{name:'Short',exact:true});
  assert.equal(await page.getByRole('table').count(),2,'The plan and contingency tables render without a duplicate Markdown table');
  assert.equal(conditionalReads.length,0);assert.equal(reads.length,0);
  await trigger.click();
  const dialog=page.getByRole('dialog',{name:'Enable long conditional order'});
  const confirmation=dialog.getByRole('checkbox',{name:/I confirm this entry may be submitted/});
  const quantity=dialog.getByRole('spinbutton',{name:'Quantity (contracts)'});
  const submit=dialog.getByRole('button',{name:'Confirm conditional entry'});
  await confirmation.waitFor();
  assert.equal(await submit.isEnabled(),false);
  await dialog.getByText(/different candle/).waitFor();
  await dialog.getByText(/Enabling sends no order now/).waitFor();
  assert.equal(writes.length,0);
  await quantity.fill('2');
  await confirmation.check();
  const target=dialog.getByRole('combobox',{name:'Take-profit target'});
  await target.selectOption('1');
  await dialog.getByText('SL 98.25 · TP 108.25').waitFor();
  assert.equal(await submit.isEnabled(),false);
  await confirmation.check();
  if(process.env.ATI_COPILOT_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.ATI_COPILOT_SCREENSHOT_DIR,'copilot-conditional-preview-desktop.png')});
  assert((await dialog.boundingBox()).width<=520,'Desktop ticket stays compact');
  await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
  assert(await trigger.evaluate(node=>document.activeElement===node));assert.equal(writes.length,0);
  await page.setViewportSize({width:390,height:844});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Plans scroll inside their panel on mobile');
  await trigger.click();
  assert.equal(await quantity.inputValue(),'2');assert.equal(await confirmation.isChecked(),false);
  await confirmation.check();await submit.click();
  await dialog.waitFor({state:'hidden'});
  await page.getByText('Waiting for a breakout close',{exact:true}).waitFor();
  assert.equal(writes.length,1);
  assert.equal(writes[0].body.quantity,2);assert.equal(writes[0].body.targetIndex,1);assert.equal(writes[0].body.previewBinding,'c'.repeat(64));
  assert(writes[0].path.endsWith('/buy/conditional'));
  if(process.env.ATI_COPILOT_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.ATI_COPILOT_SCREENSHOT_DIR,'copilot-conditional-armed-mobile.png')});
  assert.equal(await page.getByText('Previous broker execution',{exact:true}).count(),0);
  const statusDialog=page.getByRole('dialog',{name:'Conditional order status'});
  assert.equal(await statusDialog.count(),0);
  const current=attempts.get(writes[0].path);
  attempts.set(writes[0].path,{...current,status:'submitted',revision:current.revision+1,brokerSubmitted:true,order:entry});
  await trigger.click();
  await statusDialog.getByRole('button',{name:'Execution details'}).click();
  const details=page.getByRole('region',{name:'Execution details'});
  await details.getByText(/Order #1565.*Working.*filled 0 \/ 2/).waitFor();
  const openingReads=reads.length;
  await page.evaluate(()=>{for(let i=0;i<50;i++)for(const event of ['orders.status','orders.fill','orders.sync'])globalThis.planSocket.onMessage(JSON.stringify({type:'event',event,payload:{id:999,status:'Filled',timestamp:String(i)}}));});
  assert.equal(reads.length,openingReads,'Unrelated order events cannot trigger refreshes');
  await details.getByText(/Initial SL distance 1.5 pts.*Initial TP distance 5 \/ 9 pts/).waitFor();
  const workingOrder=receipt.order;
  const inactive={...workingOrder,status:'Inactive',notes:'Copilot original analysis'};
  receipt={...receipt,order:inactive,orders:[inactive]};
  await details.getByRole('button',{name:'Refresh status'}).click();
  await details.getByText(/Order #1565.*Inactive/).waitFor();
  assert.equal(await details.getByText('Copilot original analysis',{exact:true}).count(),0);
  const rejected={...inactive,rejection_reason:'Broker rejected the order'};
  receipt={...receipt,order:rejected,orders:[rejected]};
  await details.getByRole('button',{name:'Refresh status'}).click();
  await details.getByText('Broker rejected the order',{exact:true}).waitFor();
  receipt={...receipt,order:workingOrder,orders:[workingOrder]};
  await details.getByRole('button',{name:'Refresh status'}).click();
  await details.getByText(/Order #1565.*Working/).waitFor();
  const price=details.getByRole('textbox',{name:'Limit price'});
  assert.equal(await price.inputValue(),'100');
  await price.fill('99.75');await details.getByRole('button',{name:'Save price'}).click();
  await details.getByText('Limit 99.75',{exact:true}).waitFor();
  assert.deepEqual(actions,[{method:'PATCH',body:{limitPrice:99.75}}]);
  const before=reads.length;
  receipt.orders[0]={...receipt.orders[0],filled_quantity:1,fill_price:99.75};
  await page.evaluate(()=>{const event=JSON.stringify({type:'event',event:'orders.fill',payload:{id:1565,status:'Submitted',filled_quantity:1,timestamp:'one'}});for(let i=0;i<50;i++)globalThis.planSocket.onMessage(event);});
  await details.getByText(/Order #1565.*filled 1 \/ 2/).waitFor();
  assert.equal(reads.length,before+1,'An order push triggers one merged native receipt read');
  const liveTrail=details.getByRole('switch',{name:'Trail SL/TP for this open position'});
  await liveTrail.waitFor();assert.equal(await liveTrail.isChecked(),true);
  await Promise.all([
   page.waitForRequest(request=>request.method()==='PUT'&&new URL(request.url()).pathname.endsWith('/risk/exit/copilot-trail')),
   liveTrail.click(), trailWriteStarted,
  ]);
  assert.deepEqual(trailWrites,[{symbol:'QQQ',contract_id:42,position_id:positionId,operation_id:operationId,
    enabled:false,expected_revision:0}]);
  const refreshed=page.waitForRequest(request=>request.url().includes('include_details=true'));
  await page.evaluate(()=>globalThis.renewToken());
  await refreshed;
  finishTrailWrite();
  await liveTrail.waitFor();
  assert.equal(await liveTrail.isChecked(),false,'The switch adopts the completed write after a token refresh');
  assert.equal(await liveTrail.isEnabled(),true);
  if(process.env.ATI_COPILOT_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.ATI_COPILOT_SCREENSHOT_DIR,'copilot-working-limit.png')});
  await details.getByRole('button',{name:'Cancel order',exact:true}).click();
  await details.getByText(/Order #1565.*Cancelled/).waitFor();
  assert.deepEqual(actions,[{method:'PATCH',body:{limitPrice:99.75}},{method:'DELETE',body:null}]);
  assert.equal(await details.getByRole('button',{name:'Cancel order'}).count(),0);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog',{name:'Execution details'}).waitFor({state:'hidden'});
  await contingencyShort.click();
  const sellDialog=page.getByRole('dialog',{name:'Enable short conditional order'});
  await sellDialog.getByText(/close below 98.25/).waitFor();
  assert.equal(writes.length,1,'Opening a conditional plan does not write');
  await sellDialog.getByRole('checkbox',{name:/I confirm this entry may be submitted/}).check();
  await sellDialog.getByRole('button',{name:'Confirm conditional entry'}).click();
  await sellDialog.waitFor({state:'hidden'});
  await contingency.getByText('Waiting for a breakout close',{exact:true}).waitFor();
  assert.equal(writes.length,2);assert(writes[1].path.endsWith('/'+'2'.repeat(32)+'/sell/conditional'));
  await contingencyShort.click();
  await statusDialog.getByRole('button',{name:'Cancel conditional plan'}).click();
  assert.equal(writes.length,2);
  await statusDialog.getByRole('button',{name:'Confirm cancellation'}).click();
  await statusDialog.getByText(/Monitoring cancelled/).waitFor();
  assert.equal(writes.length,3);assert.equal(writes[2].method,'DELETE');
  assert.equal(writes[2].path,writes[1].path);
  assert.deepEqual(errors,[]);console.log('PASS Copilot conditional shadow preview and confirmation; historical push, amendment, cancellation and position trail (mock transport)');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

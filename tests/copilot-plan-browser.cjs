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
  createRoot(document.getElementById('app')).render(<div style={{maxWidth:700,margin:'30px auto'}}><h2>Copilot · Synthetic execution UI test</h2><Markdown plans={plans}>{'| Direction | SL | TP |\\n| --- | --- | --- |\\n| BUY 100.25 | 98.25 | 104.75 / 108.25 |\\n| SELL 98.25 | 100.25 | 95.25 / 92.25 |'}</Markdown><Plans plans={plans} turnId={'1'.repeat(32)} ownerKey="synthetic-owner" token="synthetic-token" authorized/><Plans plans={plans} turnId={'2'.repeat(32)} ownerKey="synthetic-owner" token="synthetic-token" authorized pendingConfirmation/></div>);`},
  bundle:true,platform:'browser',format:'iife',jsx:'automatic',write:false,outdir:'/private/tmp/ati-plan-browser',
  define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},plugins:[{name:'translations',setup(build){
   build.onResolve({filter:/^@i18n$/},()=>({path:'translations',namespace:'fixture'}));
   build.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'js',contents:`const strings=${JSON.stringify(locale)};const i18n={t:(key,params)=>{let value=key.split('.').reduce((v,k)=>v?.[k],strings)||key;for(const [k,v] of Object.entries(params||{}))value=value.replace('{{'+k+'}}',v);return value;}};export default i18n;export const useTranslation=()=>i18n;`}));
  }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await browser.newPage({viewport:{width:1400,height:900}}),writes=[],reads=[],errors=[];let receipt={status:'not_started'},pendingReceipt={status:'not_started'},holdRead=false,releaseRead,failRead=false;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const request=route.request();
   if(request.resourceType()==='document')return route.fulfill({contentType:'text/html',body:`<style>:root{--color-primary:#5265c7;--color-text-primary:#24324a;--color-text-secondary:#607089;--color-border-subtle:#dce3ec;--color-surface:#fff}body{font:14px system-ui;margin:0;background:#f5f7fb}*{box-sizing:border-box}${css}</style><div id="app"></div>`});
   if(request.method()==='POST'){
    const body=request.postDataJSON();writes.push(body);
    const submitted={status:'submitted',operationId:'c'.repeat(64),executionMode:'direct',order:{id:1565,status:'Submitted'},orderType:'market',marketPrice:101,orders:[{id:1565,status:'Submitted',quantity:2,filled_quantity:0}]};
    if(body.turnId==='2'.repeat(32))pendingReceipt=submitted;else receipt=submitted;
    return route.fulfill({json:submitted});
   }
   if(request.url().includes('/'+ '2'.repeat(32)+'/'))return route.fulfill({json:pendingReceipt});
   reads.push(request.url());if(holdRead)await new Promise(resolve=>releaseRead=resolve);return failRead?route.fulfill({status:409,json:{detail:{code:'COPILOT_PLAN_REVALIDATION_FAILED'}}}):route.fulfill({json:receipt});
  });
  await page.goto('https://fixture.invalid');await page.addScriptTag({content:js});
  const trigger=page.getByRole('button',{name:'Execute this plan'}).first();await trigger.waitFor();
  assert.equal(await page.getByRole('table').count(),2,'The execution and contingency tables appear without a duplicate Markdown table');
  const contingency=page.getByRole('table',{name:'Trading plans awaiting confirmation'});
  const contingencyLong=contingency.getByRole('row',{name:/100\.25.*98\.25.*104\.75/}).getByRole('button',{name:'Execute this plan'});
  const contingencyShort=contingency.getByRole('row',{name:/98\.25.*100\.25.*95\.25/}).getByRole('button',{name:'Execute this plan'});
  assert.equal(await contingencyLong.textContent(),'Long');
  assert.equal(await contingencyShort.textContent(),'Short');
  assert.equal(await trigger.textContent(),'BUY');
  assert.equal(await trigger.evaluate(node=>node.closest('td')?.nextElementSibling?.nextElementSibling?.nextElementSibling?.textContent),'98.25');
  await page.screenshot({path:'../../output/bug858-20261117/plans-desktop.png'});
  await page.setViewportSize({width:390,height:844});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Plan table must scroll inside the panel on mobile');
  await page.screenshot({path:'../../output/bug858-20261117/plans-mobile.png'});
  await page.setViewportSize({width:1400,height:900});
  assert.equal(reads.length,0);await trigger.click();await page.getByRole('dialog').waitFor();
  await page.getByRole('button',{name:'Start execution plan'}).waitFor({state:'visible'});
  await page.waitForFunction(()=>!document.querySelector('[aria-busy=true]'));
  const openingReads=reads.length;
  await page.evaluate(()=>{for(let i=0;i<50;i++)for(const event of ['orders.status','orders.fill','orders.sync','strategy_spec.runtime'])globalThis.planSocket.onMessage(JSON.stringify({type:'event',event,payload:{id:999,status:'Filled',timestamp:String(i)}}));});
  await page.waitForTimeout(100);assert.equal(reads.length,openingReads,'unrelated global events cannot turn the dialog into a read loop');
  const startButton=page.getByRole('button',{name:'Start execution plan'}),beforeRefresh=await startButton.boundingBox();
  holdRead=true;await page.getByRole('button',{name:'Read execution status'}).click();
  await page.locator('[aria-busy=true]').waitFor();
  assert.deepEqual(await startButton.boundingBox(),beforeRefresh,'loading occupies a permanent line; buttons do not jump');
  assert.equal(await startButton.isDisabled(),false,'a background read does not disable the confirmed not-started action');
  holdRead=false;releaseRead();await page.waitForFunction(()=>!document.querySelector('[aria-busy=true]'));
  for(const width of [1400,390]){
   await page.setViewportSize({width,height:900});
   await startButton.scrollIntoViewIfNeeded();
   const stableButton=await startButton.boundingBox();
   failRead=true;await page.getByRole('button',{name:'Read execution status'}).click();
   await page.getByRole('alert').filter({hasText:'COPILOT_PLAN_REVALIDATION_FAILED'}).waitFor();
   assert.deepEqual(await startButton.boundingBox(),stableButton,'a failed status read must not move the execution button at width '+width);
   holdRead=true;failRead=false;await page.getByRole('button',{name:'Read execution status'}).click();
   await page.locator('[aria-busy=true]').waitFor();
   assert.deepEqual(await startButton.boundingBox(),stableButton,'retrying a failed read must not move the execution button at width '+width);
   holdRead=false;releaseRead();await page.waitForFunction(()=>!document.querySelector('[aria-busy=true]'));
   await page.getByRole('alert').waitFor({state:'hidden'});
   assert.deepEqual(await startButton.boundingBox(),stableButton,'successful read recovery must preserve button position at width '+width);
  }
  await page.setViewportSize({width:1400,height:900});
  const quantity=page.getByRole('spinbutton',{name:'Quantity (units / contracts)'});await quantity.fill('2');
  const split=page.getByRole('checkbox',{name:'Split take profit'});assert.equal(await split.isChecked(),false);
  assert.equal(await page.getByRole('combobox',{name:'Second take-profit price (TP2)'}).count(),0);
  await page.getByRole('combobox',{name:'Stop-loss price (SL)'}).fill('98.5');
  await page.getByRole('combobox',{name:'Take-profit price (TP1)'}).fill('105');
  await split.check();
  assert.equal(await page.getByRole('combobox',{name:'Second take-profit price (TP2)'}).inputValue(),'108.25');
  await page.getByRole('combobox',{name:'Second take-profit price (TP2)'}).fill('109');
  await page.screenshot({path:'../../output/bug858-20261117/plan-confirmation.png'});
  const fields=page.locator('form label').filter({has:page.locator('input:not([type=checkbox])')});const widths=await fields.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().width));
  const formWidth=await page.locator('form').evaluate(node=>node.getBoundingClientRect().width);
  assert(widths.every(width=>width<=formWidth/4+2),'desktop inputs must fit four columns');
  await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});
  assert(await trigger.evaluate(node=>document.activeElement===node));assert.equal(writes.length,0);
  await trigger.click();await quantity.waitFor();assert.equal(await quantity.inputValue(),'2');
  await page.getByRole('button',{name:'Start execution plan'}).click();
  await page.getByRole('button',{name:'Execution details'}).waitFor();assert.equal(writes.length,1);
  assert.equal(writes[0].quantity,2);assert.equal(writes[0].targetIndex,0);assert.equal(writes[0].stopLossPrice,98.5);assert.deepEqual(writes[0].takeProfitPrices,[105,109]);assert.equal(writes[0].firstTakeProfitQuantity,1);
  assert.equal(writes[0].executionMode,'direct');
  await page.getByText(/Order #1565.*Submitted.*filled 0 \/ 2/).waitFor();
  await page.getByText('Order submitted. Its native status and fills appear below.').waitFor();
  assert(!await page.getByRole('dialog').textContent().then(text=>/undefined|deployment/i.test(text)),'new order receipts do not display a deployment');
  const before=reads.length;
  receipt.orders[0]={...receipt.orders[0],status:'Filled',filled_quantity:2,fill_price:101};
  await page.evaluate(()=>{const event=JSON.stringify({type:'event',event:'orders.fill',payload:{id:1565,status:'Filled',filled_quantity:2,timestamp:'one'}});for(let i=0;i<50;i++)globalThis.planSocket.onMessage(event);});
  await page.getByText(/Order #1565.*Filled.*filled 2 \/ 2/).waitFor();
  assert.equal(reads.length,before+1,'An order push triggers one merged native receipt read');
  holdRead=true;
  await page.evaluate(()=>globalThis.planSocket.onMessage(JSON.stringify({type:'event',event:'orders.status',payload:{id:1565,status:'Filled',timestamp:'two'}})));
  await page.locator('[aria-busy=true]').waitFor();
  await page.evaluate(()=>globalThis.planSocket.onMessage(JSON.stringify({type:'event',event:'orders.status',payload:{id:1565,status:'Filled',timestamp:'three'}})));
  await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});
  const closedReads=reads.length;holdRead=false;releaseRead();await page.waitForTimeout(100);
  assert.equal(reads.length,closedReads,'closing discards queued push reads and late responses');
  await page.getByRole('button',{name:'Execution details'}).first().click();await page.getByRole('dialog').waitFor();
  await page.screenshot({path:'../../output/bug858-20261117/plan-order-filled.png'});
  await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});
  await page.setViewportSize({width:390,height:844});
  await contingencyShort.click();
  const pendingDialog=page.getByRole('dialog',{name:'Execute trading plan'});
  await pendingDialog.getByText(/QQQ · 5m · SELL.*98\.25/).waitFor();
  assert.equal(await pendingDialog.getByRole('combobox',{name:'Stop-loss price (SL)'}).inputValue(),'100.25');
  assert.equal(await pendingDialog.getByRole('combobox',{name:'Take-profit price (TP1)'}).inputValue(),'95.25');
  assert.equal(writes.length,1,'Opening the pending plan must not submit an order');
  await pendingDialog.getByRole('button',{name:'Start execution plan'}).click();
  await contingency.getByRole('button',{name:'Execution details'}).waitFor();
  assert.equal(writes.length,2);
  assert.equal(writes[1].turnId,'2'.repeat(32));assert.equal(writes[1].planId,'sell');assert.equal(writes[1].executionMode,'direct');
  assert.deepEqual(errors,[]);console.log('PASS both plan tables, four-column modal, explicit activation, target/quantity, Escape/focus and retained draft (mock transport only)');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

const {chromium}=require('@playwright/test');
const esbuild=require('esbuild'),path=require('node:path'),assert=require('node:assert/strict');
const locale=require('../src/i18n/locales/en.json');
(async()=>{
 const root=path.resolve(__dirname,'..');
 const bundle=await esbuild.build({stdin:{resolveDir:root,loader:'tsx',contents:`
  import React from 'react';import {createRoot} from 'react-dom/client';import Plans,{planTransport} from './src/features/copilot/TradePlans';import Markdown from './src/features/copilot/CopilotMarkdown';
  planTransport.subscribe=options=>{globalThis.planSocket=options;const socket={send:()=>true,dispose:()=>{},isOpen:()=>true};queueMicrotask(()=>options.onOpen?.(new Event('open')));return socket;};
  const plan={id:'buy',side:'buy',trigger:'close_break_retest',symbol:'QQQ',timeframe:'5m',entryPrice:'100.25',stopLossPrice:'98.25',takeProfitPrices:['104.75','108.25']};
  createRoot(document.getElementById('app')).render(<div style={{maxWidth:700,margin:'30px auto'}}><h2>Copilot · Synthetic execution UI test</h2><Markdown plans={[plan,{...plan,id:'sell',side:'sell',entryPrice:'98.25',stopLossPrice:'100.25',takeProfitPrices:['95.25','92.25']}]}>{'| Direction | SL | TP |\\n| --- | --- | --- |\\n| BUY 100.25 | 98.25 | 104.75 / 108.25 |\\n| SELL 98.25 | 100.25 | 95.25 / 92.25 |'}</Markdown><Plans plans={[plan,{...plan,id:'sell',side:'sell',entryPrice:'98.25',stopLossPrice:'100.25',takeProfitPrices:['95.25','92.25']}]} turnId={'1'.repeat(32)} ownerKey="synthetic-owner" token="synthetic-token" authorized/></div>);`},
  bundle:true,platform:'browser',format:'iife',jsx:'automatic',write:false,outdir:'/private/tmp/ati-plan-browser',
  define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},plugins:[{name:'translations',setup(build){
   build.onResolve({filter:/^@i18n$/},()=>({path:'translations',namespace:'fixture'}));
   build.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'js',contents:`const strings=${JSON.stringify(locale)};const i18n={t:(key,params)=>{let value=key.split('.').reduce((v,k)=>v?.[k],strings)||key;for(const [k,v] of Object.entries(params||{}))value=value.replace('{{'+k+'}}',v);return value;}};export default i18n;export const useTranslation=()=>i18n;`}));
  }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await browser.newPage({viewport:{width:1400,height:900}}),writes=[],reads=[],errors=[];let receipt={status:'not_started'};
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const request=route.request();
   if(request.resourceType()==='document')return route.fulfill({contentType:'text/html',body:`<style>:root{--color-primary:#5265c7;--color-text-primary:#24324a;--color-text-secondary:#607089;--color-border-subtle:#dce3ec;--color-surface:#fff}body{font:14px system-ui;margin:0;background:#f5f7fb}*{box-sizing:border-box}${css}</style><div id="app"></div>`});
   if(request.method()==='POST'){writes.push(request.postDataJSON());receipt={status:'submitted',executionMode:'direct',deploymentId:7,orderType:'market',marketPrice:101,orders:[{id:1565,status:'Submitted',quantity:2,filled_quantity:0}]};return route.fulfill({json:receipt});}
   reads.push(request.url());return route.fulfill({json:receipt});
  });
  await page.goto('https://fixture.invalid');await page.addScriptTag({content:js});
  const trigger=page.getByRole('button',{name:'Execute this plan'}).first();await trigger.waitFor();
  assert.equal(await page.getByRole('table').count(),1,'Structured plans share one confirmation table');
  assert.equal(await trigger.textContent(),'BUY');
  assert.equal(await trigger.evaluate(node=>node.closest('td')?.nextElementSibling?.nextElementSibling?.nextElementSibling?.textContent),'98.25');
  await page.screenshot({path:'../../output/bug858-20261117/plans-desktop.png'});
  await page.setViewportSize({width:390,height:844});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Plan table must scroll inside the panel on mobile');
  await page.screenshot({path:'../../output/bug858-20261117/plans-mobile.png'});
  await page.setViewportSize({width:1400,height:900});
  assert.equal(reads.length,0);await trigger.click();await page.getByRole('dialog').waitFor();
  await page.getByRole('button',{name:'Start execution plan'}).waitFor({state:'visible'});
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
  const before=reads.length;
  receipt.orders[0]={...receipt.orders[0],status:'Filled',filled_quantity:2,fill_price:101};
  await page.evaluate(()=>globalThis.planSocket.onMessage(JSON.stringify({type:'event',event:'orders.fill'})));
  await page.getByText(/Order #1565.*Filled.*filled 2 \/ 2/).waitFor();
  assert.equal(reads.length,before+1,'An order push triggers one merged native receipt read');
  await page.screenshot({path:'../../output/bug858-20261117/plan-order-filled.png'});
  assert.deepEqual(errors,[]);console.log('PASS plan cards, four-column modal, explicit activation, target/quantity, Escape/focus and retained draft (mock transport only)');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

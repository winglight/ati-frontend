const {chromium}=require('@playwright/test');
const esbuild=require('esbuild'),path=require('node:path'),assert=require('node:assert/strict');
const locale=require('../src/i18n/locales/en.json');
(async()=>{
 const root=path.resolve(__dirname,'..');
 const bundle=await esbuild.build({stdin:{resolveDir:root,loader:'tsx',contents:`
  import React from 'react';import {createRoot} from 'react-dom/client';import Plans from './src/features/copilot/TradePlans';
  const plan={id:'buy',side:'buy',trigger:'close_break_retest',symbol:'QQQ',timeframe:'5m',entryPrice:'100.25',stopLossPrice:'98.25',takeProfitPrices:['104.75','108.25']};
  createRoot(document.getElementById('app')).render(<div style={{maxWidth:700,margin:'30px auto'}}><h2>Copilot · Synthetic execution UI test</h2><Plans plans={[plan,{...plan,id:'sell',side:'sell',entryPrice:'98.25',stopLossPrice:'100.25',takeProfitPrices:['95.25','92.25']}]} turnId={'1'.repeat(32)} ownerKey="synthetic-owner" token="synthetic-token" authorized/></div>);`},
  bundle:true,platform:'browser',format:'iife',jsx:'automatic',write:false,outdir:'/private/tmp/ati-plan-browser',
  define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},plugins:[{name:'translations',setup(build){
   build.onResolve({filter:/^@i18n$/},()=>({path:'translations',namespace:'fixture'}));
   build.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'js',contents:`const strings=${JSON.stringify(locale)};const i18n={t:(key,params)=>{let value=key.split('.').reduce((v,k)=>v?.[k],strings)||key;for(const [k,v] of Object.entries(params||{}))value=value.replace('{{'+k+'}}',v);return value;}};export default i18n;export const useTranslation=()=>i18n;`}));
  }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await browser.newPage({viewport:{width:1400,height:900}}),writes=[],reads=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const request=route.request();
   if(request.resourceType()==='document')return route.fulfill({contentType:'text/html',body:`<style>:root{--color-primary:#5265c7;--color-text-primary:#24324a;--color-text-secondary:#607089;--color-border-subtle:#dce3ec;--color-surface:#fff}body{font:14px system-ui;margin:0;background:#f5f7fb}*{box-sizing:border-box}${css}</style><div id="app"></div>`});
   if(request.method()==='POST'){writes.push(request.postDataJSON());return route.fulfill({json:{status:'armed',deploymentId:7,orderOutcome:'not_observed'}});}
   reads.push(request.url());return route.fulfill({json:{status:'not_started'}});
  });
  await page.goto('https://fixture.invalid');await page.addScriptTag({content:js});
  const trigger=page.getByRole('button',{name:'Execute this plan'}).first();await trigger.waitFor();
  assert.equal(await page.getByRole('table').count(),1,'Structured plans share one confirmation table');
  assert.equal(await trigger.textContent(),'BUY');
  assert.equal(await trigger.evaluate(node=>node.closest('td')?.nextElementSibling?.nextElementSibling?.nextElementSibling?.textContent),'98.25');
  await page.screenshot({path:'../../bug-board-results/20261117/BUG-847-plans-desktop.png'});
  await page.setViewportSize({width:390,height:844});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Plan table must scroll inside the panel on mobile');
  await page.screenshot({path:'../../bug-board-results/20261117/BUG-847-plans-mobile.png'});
  await page.setViewportSize({width:1400,height:900});
  assert.equal(reads.length,0);await trigger.click();await page.getByRole('dialog').waitFor();
  await page.getByRole('button',{name:'Start execution plan'}).waitFor({state:'visible'});
  const quantity=page.getByRole('spinbutton',{name:'Quantity (units / contracts)'});await quantity.fill('2');
  await page.getByRole('combobox',{name:'Take-profit price'}).selectOption('1');
  await page.screenshot({path:'../../bug-board-results/20261117/BUG-847-plan-confirmation.png'});
  const fields=page.locator('form label');const widths=await fields.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().width));
  const formWidth=await page.locator('form').evaluate(node=>node.getBoundingClientRect().width);
  assert(widths.every(width=>width<=formWidth/4+2),'desktop inputs must fit four columns');
  await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});
  assert(await trigger.evaluate(node=>document.activeElement===node));assert.equal(writes.length,0);
  await trigger.click();await quantity.waitFor();assert.equal(await quantity.inputValue(),'2');
  await page.getByRole('button',{name:'Start execution plan'}).click();
  await page.getByRole('button',{name:'Execution details'}).waitFor();assert.equal(writes.length,1);
  assert.equal(writes[0].quantity,2);assert.equal(writes[0].targetIndex,1);
  assert.deepEqual(errors,[]);console.log('PASS plan cards, four-column modal, explicit activation, target/quantity, Escape/focus and retained draft (mock transport only)');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

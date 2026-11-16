const {chromium}=require('@playwright/test');
const {response,deployments,groups}=require('./browser-fixtures.cjs');
const fs=require('node:fs');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 let page;
 try {
 const context=await browser.newContext({viewport:{width:1440,height:1000},timezoneId:'Asia/Shanghai'});
 page=await context.newPage();
 let haltFails=false;
 const requests=[],errors=[];
 page.on('console',m=>{if(m.type()==='error')console.error('BROWSER_CONSOLE',m.text());});
 page.on('pageerror',e=>{errors.push(e.stack ?? e.message);console.log('PAGEERROR',e.stack);});
 await page.addInitScript(()=>{
   if(!localStorage.getItem('algotrader.language'))localStorage.setItem('algotrader.language','zh');
   if(!localStorage.getItem('algotrader.language.user:workbench-test'))localStorage.setItem('algotrader.language.user:workbench-test','zh');
   window.__workbenchSocketUrls=[];window.__workbenchChartSubscriptions=[];
   class Socket extends EventTarget {
     static OPEN=1;static CONNECTING=0;static CLOSED=3;readyState=0;
     constructor(url){super();this.url=url;window.__workbenchSocketUrls.push(url);queueMicrotask(()=>{this.readyState=1;this.dispatchEvent(new Event('open'));});}
     send(raw){const msg=JSON.parse(raw);if(msg.action==='subscribe'&&new URL(this.url).searchParams.has('chart'))window.__workbenchChartSubscriptions.push({chart:new URL(this.url).searchParams.get('chart'),symbol:msg.symbol,timeframe:msg.timeframe});if(msg.action==='ping')queueMicrotask(()=>this.emit({type:'pong'}));if(msg.action==='subscribe')for(const topic of msg.topics??[]){
       if(topic==='system.info')queueMicrotask(()=>this.emit({type:'event',event:topic,payload:{version:'QA',demoMode:true}}));
       if(topic==='license.snapshot')queueMicrotask(()=>this.emit({type:'event',event:topic,payload:{status:'active',features:{screeners:{visible:true}}}}));
       if(topic==='market.price.latest')queueMicrotask(()=>this.emit({type:'event',event:`market.price.latest-${msg.symbol}`,payload:{symbol:msg.symbol,last:28443.25,close:28352.52}}));
       if(topic==='services.status')queueMicrotask(()=>this.emit({type:'event',event:topic,payload:{items:[]}}));
     }}
     emit(data){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)}));}
     close(){this.readyState=3;}
   }
   window.WebSocket=Socket;
 });
 await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.pathname.startsWith('/.well-known/'))return route.fulfill({status:200,json:{resource:'http://localhost:5173/automation/mcp',authorization_servers:[]}});
   if(req.resourceType()==='document'||!/^\/(api|auth|license|ai|agent|copilot|account|orders|risk|spec|specs|logs|market|data|system|services|notifications|runtime|config|screeners|trade_logs|audit)(\/|$)/.test(url.pathname))return route.continue();
   requests.push({method:req.method(),path:url.pathname,query:url.search});
   if(url.pathname.includes('/risk/exit/page-overview')||url.pathname.startsWith('/spec/reports/v2'))return route.fulfill({status:503,json:{detail:'Synthetic unavailable module'}});
   if(!['GET','HEAD'].includes(req.method())&&!url.pathname.includes('auth/refresh')&&!url.pathname.includes('/copilot/sessions/resolve')&&!url.pathname.includes('/agent/sessions/resolve'))return route.fulfill({status:409,json:{detail:'Synthetic UI test: mutations disabled'}});
   if(url.pathname.includes('global-halt'))return route.fulfill({status:haltFails?503:200,json:{halt_active:false}});
   if(url.pathname==='/copilot/status')return route.fulfill({status:200,json:{enabled:true}});
   if(url.pathname.includes('/copilot/capabilities'))return route.fulfill({status:200,json:{authorized:true,reasonCode:null,modes:['inference'],agentMode:false,features:[]}});
   if(url.pathname.includes('/copilot/sessions/resolve'))return route.fulfill({status:200,json:{id:'synthetic-chat',cursor:0}});
   if(url.pathname.includes('/copilot/sessions/')&&url.pathname.includes('/messages'))return route.fulfill({status:200,json:{items:[
     {id:'turn-1',feature:'chat',state:'completed',createdAt:Date.parse('2026-11-15T21:28:00+08:00')/1000,respondedAt:Date.parse('2026-11-15T21:28:16+08:00')/1000,input:{text:'First stored question'},result:{answer:'First stored answer'}},
     {id:'turn-2',feature:'chat',state:'completed',createdAt:Date.parse('2026-11-16T00:02:00+08:00')/1000,respondedAt:Date.parse('2026-11-16T00:02:10+08:00')/1000,input:{text:'Next day stored question'},result:{answer:'Next day stored answer'}}
   ],nextCursor:null}});
   if(url.pathname==='/agent/capabilities')return route.fulfill({status:200,json:{available:false,provider:'codex'}});
   if(url.pathname==='/agent/sessions/resolve')return route.fulfill({status:200,json:{id:'a'.repeat(32),nativeSessionId:null,provider:'codex',deviceKey:'synthetic-device',writerEpoch:1,writerOwned:true}});
   if(url.pathname.startsWith('/agent/')&&url.pathname.endsWith('/history'))return route.fulfill({status:200,json:{items:[
     {sequence:1,createdAt:Date.parse('2026-11-15T23:59:00+08:00')/1000,payload:{method:'item/completed',params:{item:{id:'native-user',type:'userMessage',content:[{type:'text',text:'Stored native question'}]}}}},
     {sequence:2,createdAt:Date.parse('2026-11-16T00:01:00+08:00')/1000,payload:{method:'item/completed',params:{item:{id:'native-answer',type:'agentMessage',text:'Stored native answer'}}}}
   ],nextCursor:null}});
   if(url.pathname.startsWith('/agent/'))return route.fulfill({status:200,json:{items:[],nextCursor:null}});
   if(url.pathname.startsWith('/copilot/'))return route.fulfill({status:200,json:{items:[],cursor:0,nextCursor:null}});
   const payload=response(url.pathname,url.searchParams);
   if(payload&&typeof payload==='object'&&!Array.isArray(payload)&&Object.keys(payload).length===0)return route.fulfill({status:503,json:{detail:'Synthetic unavailable module'}});
   return route.fulfill({status:200,json:payload});
 });


 await page.goto('http://127.0.0.1:4188/');
 const open=page.getByRole('button',{name:'Copilot',exact:true});await open.waitFor();await open.focus();await open.press('Enter');
 const log=page.getByRole('log');await log.getByText('Next day stored answer').waitFor();
 const expected=['--2026-11-15 21:28--','--21:28--','--2026-11-16 00:02--','--00:02--'];
 assert.deepEqual(await log.locator('time').allTextContents(),expected);
 const check=async()=>{for(const time of await log.locator('time').all()){
   assert(await time.isVisible());
   const metrics=await time.evaluate(n=>{const t=n.getBoundingClientRect(),p=n.parentElement.getBoundingClientRect();return {center:Math.abs(t.x+t.width/2-p.x-p.width/2),align:getComputedStyle(n).textAlign,below:t.y>=n.previousElementSibling.getBoundingClientRect().bottom-1};});
   assert.equal(metrics.align,'center');assert(metrics.center<2);assert(metrics.below);
 }};
 await check();await page.screenshot({path:'../../bug-board-results/20261116/BUG-841-time-desktop.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});await page.keyboard.press('Escape');await log.waitFor({state:'hidden'});await open.focus();await open.press('Enter');await log.getByText('Next day stored answer').waitFor();await check();
 for(const time of await log.locator('time').all()){const box=await time.boundingBox();assert(box&&box.x>=0&&box.x+box.width<=390,'mobile timestamp must fit visible width');}
 await page.screenshot({path:'../../bug-board-results/20261116/BUG-841-time-mobile.png',fullPage:false});
 await page.setViewportSize({width:1440,height:1000});
 await page.keyboard.press('Escape');await log.waitFor({state:'hidden'});await open.focus();await open.press('Enter');
 await log.getByText('Next day stored answer').waitFor();assert.deepEqual(await log.locator('time').allTextContents(),expected);
 const modes=page.getByRole('combobox',{name:/对话模式|Conversation mode/});
 await modes.selectOption('agent');await log.getByText('Stored native answer').waitFor();
 assert.deepEqual(await log.locator('time').allTextContents(),['--2026-11-15 23:59--','--2026-11-16 00:01--']);await check();
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('PASS both modes: visible centered timestamps below each message, cross-day labels, reopen stability, desktop and mobile');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

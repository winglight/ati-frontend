const {chromium}=require('@playwright/test');
const {response,deployments,groups}=require('./browser-fixtures.cjs');
const fs=require('node:fs');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 let page;
 try {
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 page=await context.newPage();
 let haltFails=true;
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
   if(!['GET','HEAD'].includes(req.method())&&!url.pathname.includes('auth/refresh')&&!url.pathname.includes('/copilot/sessions/resolve'))return route.fulfill({status:409,json:{detail:'Synthetic UI test: mutations disabled'}});
   if(url.pathname.includes('global-halt'))return route.fulfill({status:haltFails?503:200,json:{halt_active:false}});
   if(url.pathname==='/copilot/status')return route.fulfill({status:200,json:{enabled:true}});
   if(url.pathname.includes('/copilot/capabilities'))return route.fulfill({status:200,json:{authorized:true,reasonCode:null,modes:['inference'],agentMode:false,features:[]}});
   if(url.pathname.includes('/copilot/sessions/resolve'))return route.fulfill({status:200,json:{id:'synthetic-chat',cursor:0}});
   if(url.pathname.startsWith('/copilot/'))return route.fulfill({status:200,json:{items:[],cursor:0,nextCursor:null}});
   const payload=response(url.pathname,url.searchParams);
   if(payload&&typeof payload==='object'&&!Array.isArray(payload)&&Object.keys(payload).length===0)return route.fulfill({status:503,json:{detail:'Synthetic unavailable module'}});
   return route.fulfill({status:200,json:payload});
 });

 await page.goto('http://127.0.0.1:4188/');
 await page.getByRole('region',{name:'全账户持仓与订单'}).waitFor({timeout:20000});
 const notice=page.getByRole('region',{name:'会话状态'});
 await notice.waitFor();
 assert.equal(await page.getByRole('region',{name:'会话状态'}).count(),1);
 const retry=notice.getByRole('button',{name:'重试恢复会话'});
 assert.equal(await retry.evaluate(n=>getComputedStyle(n).fontSize),await notice.locator('p').evaluate(n=>getComputedStyle(n).fontSize));
 assert.equal(await retry.evaluate(n=>getComputedStyle(n).textDecorationLine),'underline');
 const before=requests.filter(x=>x.path.includes('global-halt')).length;
 await retry.focus();await retry.press('Enter');
 await page.waitForFunction(()=>!document.querySelector('[aria-busy="true"]'));
 await page.waitForTimeout(300);
 assert.equal(requests.filter(x=>x.path.includes('global-halt')).length,before+1,'successful session retry performs one explicit risk-status reread');
 assert.equal(await page.getByRole('region',{name:'会话状态'}).count(),1,'failed reread preserves one recoverable hint');
 await page.locator('[class*=toastContainer] button').last().click();
 haltFails=false;await retry.focus();await retry.press('Enter');await notice.waitFor({state:'hidden'});
 const rail=page.getByRole('complementary',{name:'策略与扫描器'});
 assert.equal(await rail.locator('nav').count(),0,'removed duplicate management row');
 assert.equal(await rail.getByRole('button',{name:'全部',exact:true}).count(),1,'status filters remain');
 assert.equal(await rail.getByRole('heading',{name:/策略/}).count(),0,'removed repeated count heading');
 const dismissToasts=async()=>{const close=page.locator('[class*=toastContainer] button').filter({hasText:'×'});for(let attempt=0;attempt<8&&await close.count();attempt++)await close.last().click();};
 const paths=['/','/strategies','/orders','/screeners','/pnl-calendar','/reports','/audit','/settings','/logs','/docs','/risk-rules','/exit-engine'];
 for(const path of paths){
   await page.evaluate(path=>{history.pushState({},'',path);window.dispatchEvent(new PopStateEvent('popstate'));},path);
   await page.locator(`main[data-workspace-page="${path}"]`).waitFor();
   await page.getByRole('button',{name:'Copilot',exact:true}).waitFor();
   assert.equal(await page.getByRole('button',{name:'Copilot',exact:true}).count(),1,`single shared trigger on ${path}`);
   assert.equal(await page.getByLabel('全账户摘要',{exact:true}).count(),1,`single shared ribbon on ${path}`);
   await page.waitForLoadState('networkidle');
   await dismissToasts();
   const trigger=page.getByRole('button',{name:'Copilot',exact:true});await trigger.focus();await trigger.press('Enter');
   const dock=page.getByRole('complementary',{name:'Copilot',exact:true});await dock.waitFor();
   assert.equal(await dock.count(),1,`single dock on ${path}`);
   await page.keyboard.press('Escape');await dock.waitFor({state:'hidden'});
 }
 await page.setViewportSize({width:390,height:844});
 await page.evaluate(()=>{history.pushState({},'','/');window.dispatchEvent(new PopStateEvent('popstate'));});
 await page.getByRole('button',{name:'Copilot',exact:true}).waitFor();
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'mobile layout fits viewport');
 await page.screenshot({path:'../../bug-board-results/20261116/BUG-836-mobile.png',fullPage:true});
 await page.setViewportSize({width:1440,height:1000});
 await page.screenshot({path:'../../bug-board-results/20261116/BUG-836-desktop.png',fullPage:true});
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('PASS: merged warning and explicit retry, preserved filters, shared ribbon/Copilot across 12 routes, Escape and narrow viewport');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

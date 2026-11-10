// Focused regression: deployment cards use verified allocations and survive runtime pushes.
// Built assets are served directly through Playwright routes; no replacement application service.
const {chromium,expect}=require('@playwright/test');
const assert=require('node:assert/strict');
const {response,deployments}=require('./browser-fixtures.cjs');
const fs=require('node:fs');const path=require('node:path');
const dist=path.resolve(__dirname,'../../dist');
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await browser.newPage({viewport:{width:1920,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   localStorage.setItem('algotrader.language','en');localStorage.setItem('algotrader.language.user:workbench-test','en');
   window.__strategyCardSockets=[];
   class Socket extends EventTarget{
    static OPEN=1;static CONNECTING=0;static CLOSED=3;readyState=0;
    constructor(){super();window.__strategyCardSockets.push(this);queueMicrotask(()=>{this.readyState=1;this.dispatchEvent(new Event('open'));});}
    send(raw){const msg=JSON.parse(raw);if(msg.action==='ping')this.emit({type:'pong'});if(msg.action==='subscribe')for(const topic of msg.topics??[]){if(topic==='license.snapshot')this.emit({type:'event',event:topic,payload:{status:'active',features:{screeners:{visible:true}}}});if(topic==='system.info')this.emit({type:'event',event:topic,payload:{version:'test',demoMode:true}});}}
    emit(data){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)}));}close(){this.readyState=3;}
   }window.WebSocket=Socket;
  });
  await page.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url());
   if(req.resourceType()==='document')return route.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(dist,'index.html'))});
   if(url.pathname.startsWith('/assets/'))return route.fulfill({contentType:url.pathname.endsWith('.css')?'text/css':url.pathname.endsWith('.js')?'text/javascript':'application/octet-stream',body:fs.readFileSync(path.join(dist,url.pathname))});
   if(!/^\/(api|account|orders|risk|spec|specs|logs|market|data|system|services|notifications|runtime|config|screeners|trade_logs|audit)(\/|$)/.test(url.pathname))return route.continue();
   if(!['GET','HEAD'].includes(req.method())&&!url.pathname.includes('auth/refresh'))return route.fulfill({status:409,json:{detail:'Test writes disabled'}});
   if(url.pathname==='/specs/deployments')return route.fulfill({json:{items:[{...deployments[0],symbol:null,symbolOverride:null,packageName:'TrendTracker 2.1'}, {...deployments[1],symbol:'QQQ',symbolOverride:'QQQ',packageName:'QQQ strategy',subscriptionBindings:[{symbol:'QQQ',stream:'bars',timeframe:'5m'}]}, {...deployments[0],deploymentId:3,packageName:'Unallocated MNQ'}]}});
   if(url.pathname==='/orders/spec-daily-metrics')return route.fulfill({json:{items:[{deploymentId:1,dailyPnl:10,dailyTrades:1},{deploymentId:2,dailyPnl:0,dailyTrades:0},{deploymentId:3,dailyPnl:null,dailyTrades:null}]}});
   if(url.pathname==='/account/positions')return route.fulfill({json:{account:'QA-PAPER',positions:[{account:'QA-PAPER',symbol:'MNQ',local_symbol:'MNQZ6',contract_id:1,sec_type:'FUT',position:1,avg_cost:27997.25,market_price:28038.25,unrealized_pnl:82,multiplier:2},{account:'QA-PAPER',symbol:'QQQ',contract_id:2,sec_type:'STK',position:40,avg_cost:679.17,market_price:678.22,unrealized_pnl:-38,multiplier:1}]}});
   if(url.pathname==='/risk/exit/summary')return route.fulfill({json:{items:[{symbol:'MNQ',settings:{},stats:{},runtime:{strategy_positions:[{position_id:'lot1',deployment_id:1,strategy_name:'TrendTracker 2.1',position_qty:1,avg_cost:27997.25,contract_id:1,local_symbol:'MNQZ6'}]}},{symbol:'QQQ',settings:{},stats:{},runtime:{strategy_positions:[{position_id:'lot2',deployment_id:2,strategy_name:'QQQ strategy',position_qty:40,avg_cost:679.17,contract_id:2}]}}],logs:[],orders:[],intents:[]}});
   return route.fulfill({status:200,json:response(url.pathname,url.searchParams)});
  });
  await page.goto('http://ati-card.test/');
  const rail=page.getByRole('complementary',{name:'Strategies & screeners'});
  const card=name=>rail.getByRole('button').filter({has:page.getByText(name,{exact:true})});
  const mnq=card('TrendTracker 2.1'), qqq=card('QQQ strategy'),unallocated=card('Unallocated MNQ');
  await expect(mnq.getByText('MNQ',{exact:true})).toBeVisible();
  await expect(mnq.getByText('5m · Position 1',{exact:true})).toBeVisible();
  await expect(mnq.getByText('+92.00',{exact:true})).toBeVisible();
  await expect(qqq.getByText('5m · Position 40',{exact:true})).toBeVisible();
  await expect(qqq.getByText('-38.00',{exact:true})).toBeVisible();
  await expect(unallocated.getByText('—',{exact:true})).toBeVisible();
  const positive=await mnq.getByText('+92.00',{exact:true}).evaluate(el=>getComputedStyle(el).color);
  const negative=await qqq.getByText('-38.00',{exact:true}).evaluate(el=>getComputedStyle(el).color);assert.notEqual(positive,negative);
  // Full runtime messages omit top-level symbol; subscriptions remain authoritative.
  await page.evaluate(()=>{for(const socket of window.__strategyCardSockets)socket.emit({type:'event',event:'strategy_spec.runtime',payload:{deployment:{deploymentId:1,packageId:1,versionId:1,packageName:'TrendTracker 2.1',status:'running',subscriptionBindings:[{symbol:'MNQ',stream:'bars',timeframe:'5m'}]}}});});
  await expect(mnq.getByText('MNQ',{exact:true})).toBeVisible();await expect(mnq.getByText('+92.00',{exact:true})).toBeVisible();
  await page.evaluate(()=>{for(const socket of window.__strategyCardSockets)socket.emit({type:'event',event:'strategy_spec.metrics',payload:{deploymentId:1,dailyPnl:20,dailyTrades:2}});});
  await expect(mnq.getByText('+102.00',{exact:true})).toBeVisible();
  await page.evaluate(()=>{for(const socket of window.__strategyCardSockets)socket.emit({type:'event',event:'positions.pricing',payload:{account:'QA-PAPER',updated_at:new Date().toISOString(),prices:[{symbol:'MNQ',contract_id:1,mark_price:28048.25}],count:1}});});
  await expect(mnq.getByText('+122.00',{exact:true})).toBeVisible();
  await rail.screenshot({path:'/tmp/ati-strategy-cards.png'});
  assert.deepEqual(errors,[]);console.log(JSON.stringify({boundSymbols:true,positionQuantities:true,realizedPlusUnrealized:true,contractMultiplier:true,ownershipIsolation:true,runtimePushPreservesSymbol:true,metricPush:true,pricePush:true,errors}));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

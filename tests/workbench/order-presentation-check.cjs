// BUG-624: compact order presentation plus native query/pagination regression.
// All data is synthetic and all business writes are blocked.
const {chromium,expect}=require('@playwright/test');
const assert=require('node:assert/strict');
const {response,orders:examples}=require('./browser-fixtures.cjs');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{channel:'chrome'})});
 try{
  const page=await browser.newPage({viewport:{width:1920,height:1000}}),reads=[],errors=[];
  let rows=Array.from({length:12},(_,i)=>({...examples[0],id:100+i,symbol:`VALID${i}`,status:i%2?'Submitted':'Filled',filled_quantity:i%2?0:1,deployment_id:i<4?1:i===10?99:2,strategy:'spec-deployment:2',strategy_name:'spec-deployment:2',avg_fill_price:677.521234,commission:-1.558396,created_at:'2026-11-09T12:00:00Z',executed_at:i%2?null:'2026-11-09T12:34:56Z'}));
  rows.push(...['Cancelled','ApiCancelled','Inactive','Rejected'].map((status,i)=>({...examples[0],id:200+i,symbol:`INVALID${i}`,status})));
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   localStorage.setItem('algotrader.language','en');localStorage.setItem('algotrader.language.user:workbench-test','en');
   window.__orderSockets=[];window.__orderQueries=[];
   class Socket extends EventTarget{
    static OPEN=1;static CONNECTING=0;static CLOSED=3;readyState=0;
    constructor(){super();window.__orderSockets.push(this);queueMicrotask(()=>{this.readyState=1;this.dispatchEvent(new Event('open'));});}
    send(raw){const msg=JSON.parse(raw);if(msg.orders_query)window.__orderQueries.push(msg.orders_query);if(msg.action==='ping')this.emit({type:'pong'});if(msg.action==='subscribe')for(const topic of msg.topics??[]){if(topic==='license.snapshot')this.emit({type:'event',event:topic,payload:{status:'active',features:{screeners:{visible:true}}}});if(topic==='system.info')this.emit({type:'event',event:topic,payload:{version:'test',demoMode:true}});}}
    emit(data){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)}));}close(){this.readyState=3;}
   }window.WebSocket=Socket;
  });
  await page.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url());
   if(req.resourceType()==='document'||!/^\/(api|account|orders|risk|spec|specs|logs|market|data|system|services|notifications|runtime|config|screeners|trade_logs|audit)(\/|$)/.test(url.pathname))return route.continue();
   if(!['GET','HEAD'].includes(req.method())&&!url.pathname.includes('auth/refresh'))return route.fulfill({status:409,json:{detail:'Test writes disabled'}});
   if(url.pathname!=='/orders')return route.fulfill({status:200,json:response(url.pathname,url.searchParams)});
   const q=url.searchParams;reads.push(Object.fromEntries(q));
   let selected=rows.filter(row=>q.get('scope')!=='active'||!['Cancelled','ApiCancelled','Inactive','Rejected'].includes(row.status));
   if(q.has('status'))selected=selected.filter(row=>q.getAll('status').includes(row.status));
   if(q.has('deployment_id'))selected=selected.filter(row=>row.deployment_id===Number(q.get('deployment_id')));
   const pageNo=Number(q.get('page')||1),size=Number(q.get('page_size')||10);
   return route.fulfill({status:200,json:{items:selected.slice((pageNo-1)*size,pageNo*size),total:selected.length,page:pageNo,page_size:size,has_next:pageNo*size<selected.length}});
  });
  await page.goto(process.env.ATI_WORKBENCH_PREVIEW_URL||'http://127.0.0.1:4189/');
  const blotter=page.getByRole('region',{name:'Account positions & orders'}),table=blotter.getByRole('table',{name:'Account orders'});
  await expect(table.locator('tbody tr')).toHaveCount(10);await expect(table.getByText('Filled',{exact:true}).first()).toBeVisible();await expect(table.getByText('Working',{exact:true}).first()).toBeVisible();
  await expect(table.getByText('TrendTracker · 测试',{exact:true}).first()).toBeVisible();
  await expect(table.getByText('Opening Range · 测试',{exact:true}).first()).toBeVisible();
  for(const heading of ['Symbol/side','Fill/Qty','Fees','Action/reason','Filled at','Strategy','Placed at'])await expect(table.getByRole('columnheader',{name:heading,exact:true})).toBeVisible();
  const first=table.locator('tbody tr').first();
  await expect(first.getByText('#1',{exact:true})).toBeVisible();
  await expect(first.getByText('677.521',{exact:true})).toBeVisible();
  await expect(first.getByText('-1.558',{exact:true})).toBeVisible();
  assert.equal(await first.locator('time').nth(0).getAttribute('datetime'),'2026-11-09T12:34:56Z');
  assert.equal(await first.locator('time').nth(1).getAttribute('datetime'),'2026-11-09T12:00:00Z');
  assert.equal(await table.locator('tbody tr').nth(1).locator('time').nth(0).textContent(),'—');
  assert(!await table.getByText(/spec-deployment:/).count());
  if(process.env.ATI_ORDER_SCREENSHOT)await table.screenshot({path:process.env.ATI_ORDER_SCREENSHOT});
  assert(!await table.getByText(/^INVALID/).count());assert.equal(reads.at(-1).scope,'active');assert(!('status' in reads.at(-1)));
  const tabs=blotter.getByRole('tablist');await expect(tabs.getByRole('tab',{name:/^Active orders\s*12$/})).toBeVisible();
  await tabs.getByRole('tab',{name:/^Active orders/}).click();await blotter.getByRole('button',{name:'Next',exact:true}).click();await expect(table.locator('tbody tr')).toHaveCount(2);await expect.poll(()=>reads.at(-1).page).toBe('2');await expect(table.getByText('Unknown strategy',{exact:true})).toBeVisible();await expect(table.getByText('#99',{exact:true})).toBeVisible();
  await tabs.getByRole('tab',{name:/^Fills/}).click();await expect(table.locator('tbody tr')).toHaveCount(6);await expect(table.getByText('Working',{exact:true})).toHaveCount(0);
  await tabs.getByRole('tab',{name:'Positions & orders',exact:true}).click();await expect(table.locator('tbody tr')).toHaveCount(10);
  await expect.poll(()=>page.evaluate(()=>window.__orderQueries.at(-1)?.scope)).toBe('active');
  const query=await page.evaluate(()=>window.__orderQueries.at(-1));assert.deepEqual(query.status,[]);assert.equal(query.page,1);
  // A pushed canonical query snapshot may contain fills even when no orders remain working.
  await page.evaluate(()=>{const q=window.__orderQueries.at(-1);for(const socket of window.__orderSockets)socket.emit({type:'event',event:'orders.snapshot',payload:{orders:[{id:999,symbol:'PUSHED_FILL',side:'BUY',status:'Filled',quantity:1,filled_quantity:1,order_type:'MKT'}],total:1,page:1,page_size:q.page_size,has_next:false,metadata:{client_query:q.query_id,timestamp:new Date().toISOString()}}});});
  await expect(table.getByRole('button',{name:'PUSHED_FILL',exact:true})).toBeVisible();await expect(table.locator('tbody tr')).toHaveCount(1);
  await blotter.getByRole('button',{name:'Current strategy',exact:true}).click();await expect(table.locator('tbody tr')).toHaveCount(4);
  assert.equal(reads.at(-1).deployment_id,'1');assert.equal(reads.at(-1).scope,'active');
  await expect.poll(()=>page.evaluate(()=>window.__orderQueries.at(-1)?.deployment_id)).toBe(1);
  assert.deepEqual(errors,[]);console.log(JSON.stringify({compactHeaders:true,executionTime:true,exactStrategyNameAndId:true,unknownDeploymentFallback:true,numericPrecision:true,defaultActiveScope:true,workingAndFilledVisible:true,invalidExcluded:true,pagination:true,fillsTab:true,pushedFillVisible:true,exactDeploymentScope:true,errors}));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});


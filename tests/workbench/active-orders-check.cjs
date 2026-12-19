// Focused regression: native active scope includes working orders and fills.
const {chromium,expect}=require('@playwright/test');
const assert=require('node:assert/strict');
const {response,deployments,orders:examples}=require('./browser-fixtures.cjs');
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await browser.newPage({viewport:{width:1920,height:1000}}),reads=[],errors=[];
  const stoppedDeployment={...deployments[1],status:'stopped'};
  const runningDeployment={...deployments[0],deploymentId:1,status:'running'};
  let orderPage=false;
  let rows=Array.from({length:12},(_,i)=>({...examples[0],id:100+i,symbol:`VALID${i}`,status:i%2?'Submitted':'Filled',filled_quantity:i%2?0:1,deployment_id:i<4?1:2,source:i===0?'copilot':'strategy',pnl:i%2?null:i,commission:i%2?null:examples[0].commission,executed_at:i%2?null:new Date(Date.UTC(2026,11,19,1,59-i)).toISOString()}));
  rows.push(...['Cancelled','ApiCancelled','Inactive','Rejected'].map((status,i)=>({...examples[0],id:200+i,symbol:`INVALID${i}`,status,filled_quantity:0,executed_at:null,pnl:null,commission:null})));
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
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(req.resourceType()==='document'&&url.pathname==='/orders'){
    return route.fulfill({response:await route.fetch({url:new URL('/',url).href})});
   }
   if(req.resourceType()==='document'||!/^\/(api|account|orders|risk|spec|specs|logs|market|data|system|services|notifications|runtime|config|screeners|trade_logs|audit)(\/|$)/.test(url.pathname))return route.continue();
   if(!['GET','HEAD'].includes(req.method())&&!url.pathname.includes('auth/refresh'))return route.fulfill({status:409,json:{detail:'Test writes disabled'}});
   if(orderPage&&url.pathname==='/specs/deployments')return route.fulfill({status:200,json:{items:[stoppedDeployment,runningDeployment]}});
   if(url.pathname!=='/orders')return route.fulfill({status:200,json:response(url.pathname,url.searchParams)});
   const q=url.searchParams;reads.push(Object.fromEntries(q));
   let selected=rows.filter(row=>q.get('scope')!=='active'||!['Cancelled','ApiCancelled','Inactive','Rejected'].includes(row.status));
   if(q.has('status'))selected=selected.filter(row=>q.getAll('status').includes(row.status));
   if(q.has('deployment_id'))selected=selected.filter(row=>row.deployment_id===Number(q.get('deployment_id')));
   if(q.has('symbol'))selected=selected.filter(row=>row.symbol===q.get('symbol'));
   if(q.has('source'))selected=selected.filter(row=>row.source===q.get('source'));
   if(q.has('sort_by')){
    const field=q.get('sort_by'),ascending=q.get('sort_direction')==='asc';
    selected.sort((a,b)=>{
     if(a[field]==null)return b[field]==null?b.id-a.id:1;
     if(b[field]==null)return -1;
     return (a[field]>b[field]?1:a[field]<b[field]?-1:0)*(ascending?1:-1)||b.id-a.id;
    });
   }
   const pageNo=Number(q.get('page')||1),size=Number(q.get('page_size')||10);
   const items=selected.slice((pageNo-1)*size,pageNo*size);
   const sum=values=>values.length?values.reduce((total,value)=>total+value,0):null;
   const subtotal=q.has('sort_by')?{
    pnl:sum(items.flatMap(row=>row.pnl==null?[]:[row.pnl])),
    commission:sum(items.flatMap(row=>row.commission==null?[]:[-Math.abs(row.commission)]))
   }:undefined;
   return route.fulfill({status:200,json:{items,total:selected.length,page:pageNo,page_size:size,has_next:pageNo*size<selected.length,subtotal}});
  });
  await page.goto(process.env.ATI_WORKBENCH_PREVIEW_URL||'http://127.0.0.1:4189/');
  const blotter=page.getByRole('region',{name:'Account positions & orders'}),table=blotter.getByRole('table',{name:'Account orders'});
  await expect(table.locator('tbody tr')).toHaveCount(10);await expect(table.getByText('Filled',{exact:true}).first()).toBeVisible();await expect(table.getByText('Working',{exact:true}).first()).toBeVisible();
  assert(!await table.getByText(/^INVALID/).count());assert.equal(reads.at(-1).scope,'active');assert(!('status' in reads.at(-1)));
  const tabs=blotter.getByRole('tablist');await expect(tabs.getByRole('tab',{name:/^Active orders\s*12$/})).toBeVisible();
  await tabs.getByRole('tab',{name:/^Active orders/}).click();await blotter.getByRole('button',{name:'Next',exact:true}).click();await expect(table.locator('tbody tr')).toHaveCount(2);await expect.poll(()=>reads.at(-1).page).toBe('2');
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

  orderPage=true;
  await page.goto(new URL('/orders',page.url()).href);
  const source=page.getByRole('combobox',{name:'Source/Strategy',exact:true});
  const symbol=page.getByRole('combobox',{name:'Symbol',exact:true});
  const status=page.getByRole('combobox',{name:'Order Status',exact:true});
  const history=page.getByRole('table',{name:'Account orders'});
  await expect(page.getByRole('tab',{name:'All orders',exact:true})).toHaveAttribute('aria-selected','true');
  await expect(page.getByRole('tab',{name:'Fills',exact:true})).toHaveCount(0);
  await expect(source.locator('option')).toHaveCount(4);
  assert.deepEqual(await source.locator('option').evaluateAll(options=>options.map(option=>option.value)), ['', 'copilot','1','2']);
  await expect(status).toHaveValue('filled');
  await expect.poll(()=>reads.at(-1).status).toBe('Filled');
  assert.equal(reads.at(-1).sort_by,'executed_at');
  assert.equal(reads.at(-1).sort_direction,'desc');
  await expect(history.getByRole('columnheader',{name:'Filled at'})).toHaveAttribute('aria-sort','descending');
  await expect(history.locator('tbody tr').first()).toContainText('VALID0');
  await expect(history.locator('tfoot')).toContainText('Page subtotal');
  await expect(history.locator('tfoot td').nth(0)).toHaveText('30.00');
  await expect(history.locator('tfoot td').nth(1)).toHaveText('-7.32');

  await status.selectOption('all');
  await expect(page.getByRole('button',{name:'Next',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'Next',exact:true}).click();
  await expect.poll(()=>reads.at(-1).page).toBe('2');
  await expect(history.locator('tfoot td').nth(0)).toHaveText('—');
  await expect(history.locator('tfoot td').nth(1)).toHaveText('—');
  await history.getByRole('button',{name:'PnL',exact:true}).click();
  await expect.poll(()=>reads.at(-1).sort_by).toBe('pnl');
  assert.equal(reads.at(-1).page,'1');
  await expect(history.getByRole('columnheader',{name:'PnL'})).toHaveAttribute('aria-sort','ascending');
  await history.getByRole('button',{name:'PnL',exact:true}).click();
  await expect(history.getByRole('columnheader',{name:'PnL'})).toHaveAttribute('aria-sort','descending');
  await expect(history.locator('tbody tr').first()).toContainText('VALID10');
  await expect(history.locator('tfoot td').nth(0)).toHaveText('30.00');
  await expect(history.locator('tfoot td').nth(1)).toHaveText('-7.32');
  await expect.poll(()=>page.evaluate(()=>window.__orderQueries.at(-1)?.sort_direction)).toBe('desc');
  await page.evaluate(()=>{
   const query=window.__orderQueries.at(-1);
   for(const socket of window.__orderSockets)socket.emit({type:'event',event:'orders.snapshot',payload:{
    orders:[{id:700,symbol:'UPDATED',status:'Filled',quantity:1,filled_quantity:1,pnl:42,pnl_source:'order_execution'}],
    subtotal:{pnl:42,commission:-3},total:1,page:1,page_size:query.page_size,has_next:false,
    metadata:{client_query:query.query_id,timestamp:new Date().toISOString()}
   }});
  });
  await expect(history.locator('tfoot')).toContainText('42.00');
  await status.selectOption('filled');
  await expect(page.getByRole('button',{name:'Filters & management'})).toHaveCount(0);

  await symbol.fill(' valid0 ');
  await symbol.press('Enter');
  await expect.poll(()=>reads.at(-1).symbol).toBe('VALID0');
  await source.selectOption('copilot');
  await expect.poll(()=>reads.at(-1).source).toBe('copilot');
  assert.equal(reads.at(-1).symbol,'VALID0');
  await expect.poll(()=>page.evaluate(()=>window.__orderQueries.at(-1)?.source)).toBe('copilot');

  await source.selectOption('2');
  await expect.poll(()=>reads.at(-1).deployment_id).toBe('2');
  assert.equal(reads.at(-1).source,undefined);
  await page.getByRole('button',{name:'Reset',exact:true}).click();
  await expect(source).toHaveValue('');
  await expect(symbol).toHaveValue('');

  await page.reload();
  await symbol.focus();
  await expect(page.getByRole('option',{name:/VALID0/})).toBeVisible();
  await symbol.press('ArrowDown');
  await symbol.press('Enter');
  await expect.poll(()=>reads.at(-1).symbol).toBe('VALID0');
  await symbol.fill('');
  await symbol.press('Enter');
  await expect.poll(()=>reads.at(-1).symbol).toBeUndefined();

  await page.evaluate(deployment=>{
   for(const socket of window.__orderSockets)socket.emit({type:'event',event:'strategy_spec.runtime',payload:{deployment}});
  },{...stoppedDeployment,status:'running',packageName:'A first running strategy'});
  await expect(source.locator('option').nth(2)).toHaveAttribute('value','2');

  await source.selectOption('copilot');
  await expect.poll(()=>reads.at(-1).source).toBe('copilot');
  assert.equal(reads.at(-1).status,'Filled');
  await page.getByRole('button',{name:'Reset',exact:true}).click();
  await expect.poll(()=>reads.at(-1).source).toBeUndefined();
  assert.equal(reads.at(-1).status,'Filled');

  await page.setViewportSize({width:390,height:844});
  await expect(symbol).toBeVisible();
  await expect(source).toBeVisible();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'order filters must wrap within the mobile viewport');
  assert.deepEqual(errors,[]);console.log(JSON.stringify({defaultActiveScope:true,workingAndFilledVisible:true,invalidExcluded:true,pagination:true,fillsTab:true,pushedFillVisible:true,exactDeploymentScope:true,inlineFilters:true,symbolHistory:true,copilot:true,liveDeploymentSort:true,mobileLayout:true,defaultFilled:true,serverSort:true,liveSubtotal:true,errors}));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

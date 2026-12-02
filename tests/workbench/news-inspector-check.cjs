// BUG-632/634: synthetic read-only browser regression, never a production check.
const {chromium,expect}=require('@playwright/test');
const assert=require('node:assert/strict');
const {response,deployments,orders}=require('./browser-fixtures.cjs');
const fs=require('node:fs'),path=require('node:path');
const dist=path.resolve(__dirname,'../../dist');
const tradingDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(new Date());
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
 try{
  const page=await browser.newPage({viewport:{width:1920,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   localStorage.setItem('algotrader.language','en');localStorage.setItem('algotrader.language.user:workbench-test','en');
   window.__newsInspectorSockets=[];
   class Socket extends EventTarget{
    static OPEN=1;static CONNECTING=0;static CLOSED=3;readyState=0;
    constructor(){super();window.__newsInspectorSockets.push(this);queueMicrotask(()=>{this.readyState=1;this.dispatchEvent(new Event('open'));});}
    send(raw){const msg=JSON.parse(raw);if(msg.action==='ping')this.emit({type:'pong'});if(msg.action==='subscribe')for(const topic of msg.topics??[]){if(topic==='license.snapshot')this.emit({type:'event',event:topic,payload:{status:'active',features:{screeners:{visible:true}}}});if(topic==='system.info')this.emit({type:'event',event:topic,payload:{version:'test',demoMode:true}});}}
    emit(data){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)}));}close(){this.readyState=3;}
   }window.WebSocket=Socket;
  });
  await page.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url());
   if(req.resourceType()==='document')return route.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(dist,'index.html'))});
   if(url.pathname.startsWith('/assets/'))return route.fulfill({contentType:url.pathname.endsWith('.css')?'text/css':url.pathname.endsWith('.js')?'text/javascript':'application/octet-stream',body:fs.readFileSync(path.join(dist,url.pathname))});
   if(!/^\/(api|account|orders|risk|spec|specs|logs|market|data|system|services|notifications|runtime|config|screeners|trade_logs|audit)(\/|$)/.test(url.pathname))return route.fulfill({status:404});
   if(!['GET','HEAD'].includes(req.method())&&!url.pathname.includes('auth/refresh'))return route.fulfill({status:409,json:{detail:'Test writes disabled'}});
   if(url.pathname==='/specs/deployments')return route.fulfill({json:{items:[{...deployments[0],packageName:'TrendTracker 2.1 Pro'}]}});
   if(url.pathname==='/orders/spec-daily-metrics')return route.fulfill({json:{tradingDate,items:[{deploymentId:1,dailyPnl:27.5,dailyTrades:2}]}});
   if(url.pathname==='/account/positions')return route.fulfill({json:{account:'QA-PAPER',positions:[{account:'QA-PAPER',symbol:'MNQ',position:0,avg_cost:0}]}});
   if(url.pathname==='/orders')return route.fulfill({json:{items:['Submitted','Filled','PendingSubmit'].map((status,i)=>({...orders[0],id:100+i,status,deployment_id:1})),total:3,page:1,page_size:10,has_next:false}});
   if(url.pathname==='/market/news')return route.fulfill({json:{scope:'market',items:[{article_id:'body',title:'Headline with RSS details',source:'FinancialJuice',published_at:new Date(Date.now()-125000).toISOString()},{article_id:'empty',title:'Headline-only update',source:'FinancialJuice',published_at:new Date(Date.now()-7205000).toISOString()}]}});
   if(url.pathname.startsWith('/market/news/articles/'))return route.fulfill({json:{content:url.pathname.endsWith('/body')?'First paragraph\nSecond paragraph':'',source_url:'https://www.financialjuice.com/home'}});
   return route.fulfill({json:response(url.pathname,url.searchParams)});
  });
  await page.goto('http://ati-news-inspector.test/');
  const inspector=page.getByRole('complementary',{name:'Current strategy summary'});
  const metric=label=>inspector.locator('dl > div').filter({has:page.getByText(label,{exact:true})}).locator('dd');
  await expect(metric('Today’s net realized PnL')).toHaveText('+27.50');
  await expect(metric('Account positions in symbol')).toHaveText('0');
  await expect(metric('Active orders on page')).toHaveText('3');
  await inspector.screenshot({path:'/tmp/bug634-inspector.png'});
  await expect(page.getByRole('button',{name:'Hide news',exact:true})).toHaveAttribute('aria-pressed','true');
  const news=page.getByRole('complementary',{name:'Recent news'});
  await expect(news.getByText('2 min. ago')).toBeVisible();await expect(news.getByText('2 hr. ago')).toBeVisible();
  await expect(news.getByText('FinancialJuice',{exact:true})).toHaveCount(0);
  const headline=news.getByRole('button',{name:'Headline with RSS details'});
  const css=await headline.evaluate(el=>({border:getComputedStyle(el).borderTopWidth,radius:getComputedStyle(el).borderRadius}));
  assert.equal(css.border,'0px');assert.equal(css.radius,'0px');
  const heading=await news.getByRole('heading').boundingBox(),refresh=await news.getByRole('button',{name:'Refresh news'}).boundingBox();
  assert(Math.abs((heading.y+heading.height/2)-(refresh.y+refresh.height/2))<2);
  await news.screenshot({path:'/tmp/bug632-news.png'});
  await headline.click();await expect(page.getByRole('dialog')).toContainText('First paragraph');await expect(page.getByRole('dialog')).toContainText('Second paragraph');
  await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);
  await news.getByRole('button',{name:'Headline-only update'}).click();await expect(page.getByRole('dialog')).toContainText('The source provides a headline only');
  await expect(page.getByRole('dialog').getByRole('link',{name:'Read the original article'})).toBeVisible();
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{for(const s of window.__newsInspectorSockets)s.emit({type:'event',event:'strategy_spec.metrics',payload:{deploymentId:1,dailyPnl:null,dailyTrades:null,quality:{status:'INCOMPLETE',issues:[{code:'MISSING_OPENING_LOT'}]}}});});
  await expect(metric('Today’s net realized PnL')).toHaveText('—');await expect(inspector).toContainText('MISSING_OPENING_LOT');
  assert.deepEqual(errors,[]);console.log(JSON.stringify({newsLayout:true,relativeTimes:true,articleBody:true,headlineFallback:true,closedPositionZero:true,activeIncludesFilled:true,pnlFromApi:true,qualityFromWs:true,errors}));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

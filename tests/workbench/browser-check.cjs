const {chromium}=require('@playwright/test');
const {response,deployments,groups}=require('./browser-fixtures.cjs');
const fs=require('node:fs');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 const requests=[],errors=[];
 page.on('pageerror',e=>{errors.push(e.stack ?? e.message);console.log('PAGEERROR',e.stack);});
 await page.addInitScript(()=>{
   class Socket extends EventTarget {
     static OPEN=1;static CONNECTING=0;static CLOSED=3;readyState=0;
     constructor(url){super();this.url=url;queueMicrotask(()=>{this.readyState=1;this.dispatchEvent(new Event('open'));});}
     send(raw){const msg=JSON.parse(raw);if(msg.action==='ping')queueMicrotask(()=>this.emit({type:'pong'}));if(msg.action==='subscribe')for(const topic of msg.topics??[]){
       if(topic==='system.info')queueMicrotask(()=>this.emit({type:'event',event:topic,payload:{version:'QA',demoMode:true}}));
       if(topic==='license.snapshot')queueMicrotask(()=>this.emit({type:'event',event:topic,payload:{status:'active',features:{screeners:{visible:true}}}}));
       if(topic==='services.status')queueMicrotask(()=>this.emit({type:'event',event:topic,payload:{items:[]}}));
     }}
     emit(data){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)}));}
     close(){this.readyState=3;}
   }
   window.WebSocket=Socket;
 });
 await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(req.resourceType()==='document'||!/^\/(api|account|orders|risk|specs|market|data|system|services|notifications|runtime|config|screeners|trade_logs|audit)(\/|$)/.test(url.pathname))return route.continue();
   requests.push({method:req.method(),path:url.pathname,query:url.search});
   if(!['GET','HEAD'].includes(req.method())&&!url.pathname.includes('auth/refresh'))return route.fulfill({status:409,json:{detail:'Synthetic UI test: mutations disabled'}});
   return route.fulfill({status:200,json:response(url.pathname,url.searchParams)});
 });
 await page.goto(`${process.env.ATI_WORKBENCH_PREVIEW_URL ?? 'http://127.0.0.1:4188'}/`);
 await page.getByRole('region',{name:'全账户持仓与订单'}).waitFor({timeout:20000});
 await page.getByText('TrendTracker · 测试',{exact:true}).first().click();
 await page.getByRole('complementary',{name:'当前策略摘要'}).getByText('+136.00',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollHeight>innerHeight+2),false,'desktop workbench must fit the viewport with a long strategy list');
 assert(await page.getByRole('complementary',{name:'策略与扫描器'}).evaluate(el=>el.scrollHeight>el.clientHeight),'strategy rail must own its scrolling');
 await page.screenshot({path:'/private/tmp/ati-workbench-desktop.png',fullPage:true});
 await page.waitForTimeout(250);
 const beforeIdle=requests.length;
 await page.clock.install();
 await page.clock.fastForward(120000);
 await page.waitForTimeout(50);
 const idleReads=requests.length-beforeIdle;
 assert.equal(idleReads,0,'idle pages must not poll business APIs');
 await page.clock.resume();
 await page.getByRole('button',{name:'4 图',exact:true}).click();
 await page.getByRole('combobox',{name:'K线周期'}).nth(2).waitFor();
 await page.getByRole('combobox',{name:'K线周期'}).nth(1).selectOption('15m');
 assert.deepEqual(await page.getByRole('combobox',{name:'K线周期'}).evaluateAll(nodes=>nodes.map(node=>node.value)),['5m','15m','5m']);
 await page.screenshot({path:'/private/tmp/ati-workbench-four-charts.png',fullPage:true});
 await page.getByRole('button',{name:'1 图',exact:true}).click();
 await page.getByRole('combobox',{name:'K线周期'}).waitFor({state:'hidden'});
 const desktop={idleReads,horizontalOverflow:await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),requests:requests.length};
 await page.getByRole('button',{name:'完整详情 ↗'}).click();
 await page.getByRole('dialog').waitFor();
 await page.getByRole('tab',{name:'运行配置',exact:true}).click();
 await page.keyboard.press('Escape');
 await page.getByRole('dialog').waitFor({state:'hidden'});
 const focusRestored=await page.getByRole('button',{name:'完整详情 ↗'}).evaluate(el=>document.activeElement===el);
 await page.setViewportSize({width:390,height:844});
 await page.goto(`${process.env.ATI_WORKBENCH_PREVIEW_URL ?? 'http://127.0.0.1:4188'}/mobile`);
 await page.getByRole('navigation',{name:'移动端导航'}).waitFor();
 await page.screenshot({path:'/private/tmp/ati-workbench-mobile.png',fullPage:true});
 const mobile={horizontalOverflow:await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),fontSize:await page.locator('button').first().evaluate(el=>getComputedStyle(el).fontSize)};
 await page.getByRole('button',{name:'交易',exact:true}).last().click();
 await page.getByRole('table').waitFor();
 await page.screenshot({path:'/private/tmp/ati-workbench-mobile-orders.png',fullPage:true});
 await page.getByRole('button',{name:'详情',exact:true}).first().click();
 await page.getByRole('dialog').waitFor();
 assert.equal(requests.filter(request=>request.query.includes('view=raw')).length,0);
 const rawResponse=page.waitForResponse(response=>response.url().includes('view=raw'));
 await page.getByRole('tab',{name:'原始字段',exact:true}).click();
 await rawResponse;
 await page.keyboard.press('Escape');
 await page.getByRole('dialog').waitFor({state:'hidden'});
 await page.getByRole('button',{name:'策略',exact:true}).last().click();
 await page.getByRole('combobox',{name:'当前策略'}).waitFor();
 await page.screenshot({path:'/private/tmp/ati-workbench-mobile-strategy.png',fullPage:true});
 await page.getByRole('button',{name:'复盘',exact:true}).click();
 await page.getByRole('tab',{name:'盈亏日历',exact:true}).waitFor();
 await page.screenshot({path:'/private/tmp/ati-workbench-mobile-review.png',fullPage:true});
 assert.equal(requests.filter(request=>request.path==='/trade_logs').length,0,'calendar must not fetch journal bodies or lists');
 await page.getByRole('tab',{name:'交易日志',exact:true}).click();
 await page.getByText('明确标注的合成交易日志，用于页面验收。').waitFor();
 assert(requests.some(request=>request.path==='/trade_logs'&&request.query.includes('view=index')));
 assert(requests.some(request=>request.path==='/trade_logs/4'));
 await page.getByRole('button',{name:'更多',exact:true}).click();
 await page.getByRole('button',{name:'账户管理',exact:true}).click();
 await page.getByRole('dialog').waitFor();
 await page.keyboard.press('Escape');
 await page.getByRole('dialog').waitFor({state:'hidden'});
 await page.setViewportSize({width:375,height:812});
 await page.screenshot({path:'/private/tmp/ati-workbench-mobile-375.png',fullPage:true});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 assert.deepEqual(errors,[],'browser must not contain uncaught render errors');
 fs.writeFileSync('/private/tmp/ati-workbench-browser-results.json',JSON.stringify({desktop,mobile,focusRestored,errors,requests},null,2));
 console.log(JSON.stringify({desktop,mobile,focusRestored,errors}));
 await browser.close();
})().catch(error=>{console.error(error);process.exitCode=1;});

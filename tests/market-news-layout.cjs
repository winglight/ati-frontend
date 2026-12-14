const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');
const {chromium} = require('@playwright/test');

// Render the real panel, controls and Lightweight Charts renderer with fixture quotes and news.
(async () => {
  const root = path.resolve(__dirname, '..');
  const build = await esbuild.build({
    stdin: {resolveDir: root, loader: 'tsx', contents: `
      import React,{useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import Panel from './src/features/dashboard/components/MarketMonitorPanel';
      import {normalizeTickerPayload} from './src/services/marketNormalization';
      import './src/styles/global.css';
      const bars=Array.from({length:120},(_,i)=>({timestamp:new Date(Date.UTC(2026,10,16,10,i*5)).toISOString(),open:670+i/10,high:672+i/10,low:669+i/10,close:671+i/10,volume:100}));
      const symbols=[{symbol:'QQQ',description:'Invesco QQQ Trust',exchange:'NASDAQ'},
        {symbol:'SPY',description:'SPDR S&P 500 ETF Trust',exchange:'NYSE Arca'},
        {symbol:'MNQ',description:'Micro E-mini Nasdaq-100',exchange:'CME',secType:'FUT'},
        {symbol:'MES',description:'Micro E-mini S&P 500',exchange:'CME',secType:'FUT'}];
      function App(){const [symbol,chooseSymbol]=useState('QQQ'),[timeframe,chooseTimeframe]=useState('5m'),[indicator,setIndicator]=useState(true);
        const [liveTicker,setLiveTicker]=useState(null);
        window.setLayoutFixture=(s,t,enabled)=>{chooseSymbol(s);chooseTimeframe(t);setIndicator(enabled);};
        window.pushTickerFixture=payload=>setLiveTicker(normalizeTickerPayload(payload));
        return <div style={{height:'calc(100dvh - 40px)',overflow:'hidden'}}><Panel viewportHeight={600} symbols={symbols} selectedSymbol={symbol} selectedTimeframe={timeframe} timeframes={[{value:'5m',label:'5m'},{value:'1m',label:'1m'}]} bars={bars} ticker={liveTicker??{symbol,last:679.12,updatedAt:new Date(Date.now()+1000).toISOString()}} availability={null} position={null} riskRule={null} riskRuleSaving={false} subscription={{status:'ready'}} connectionStatus="connected" authToken="fixture" onSymbolChange={chooseSymbol} onTimeframeChange={chooseTimeframe} onRefresh={()=>{}} onSaveRiskRule={()=>{}} onToggleRiskRule={()=>{}} onRetryConnection={()=>{}} builtinIndicators={indicator?{series:[{id:'rsi14',title:'RSI',points:bars.map((b,i)=>({time:Date.parse(b.timestamp)/1000,value:40+i%30}))}]}:null}/></div>;
      }createRoot(document.getElementById('app')).render(<App/>);`},
    bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic', write: false,
    outdir: '/private/tmp/ati-news-layout-build', define: {'process.env.NODE_ENV':'"production"'},
    plugins: [{name:'fixtures',setup(b){
      b.onResolve({filter:/^(?:@i18n|react-i18next)$/},a=>({path:'i18n',namespace:'fixture'}));
      b.onResolve({filter:/^@services\/marketApi$/},a=>({path:'market',namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',contents:a.path==='i18n'?
        `const t=(key,fallback)=>typeof fallback==='string'?fallback:key;const i18n={resolvedLanguage:'en',language:'en',t};export default i18n;export const useTranslation=()=>({t,i18n});`:
        a.path==='market'?`
          export function resolveAggregationWindow(){return {intervalSeconds:300};}
          export async function fetchMarketAssetQuote(_,symbol){return {symbol,status:'ok',timestamp:new Date().toISOString(),last:678.91,close:682.91,open:symbol==='QQQ'?681.45:677.50,currency:'USD',local_symbol:symbol==='MNQ'?'MNQZ6':null,bid:678.89,bid_size:3,ask:678.92,ask_size:6,low:675.35,high:683.08,market_session:{is_open:symbol==='QQQ',transitions:[]}};}
          export async function fetchMarketHistorical(_,{symbol,start,scheduleBackfill}){if(scheduleBackfill!==false)throw Error('Expected cache-only history');return {symbol,items:Array.from({length:52},(_,i)=>({timestamp:new Date(Date.parse(start)+(7*i+1)*86400000).toISOString(),low:498.36+i,high:645.53+i}))};}
          export async function fetchMarketNews(){return {items:Array.from({length:10},(_,i)=>({article_id:String(i),published_at:new Date(Date.now()-23*60000).toISOString(),source:'fixture',title:'Long news headline that wraps across several lines '+i}))};}
          export async function fetchMarketNewsArticle(){return {content:'fixture'};}
        `:
        `export default function Empty(){return null;}`}));
    }}]
  });
  const js=build.outputFiles.find(item=>item.path.endsWith('.js')).text;
  const css=build.outputFiles.find(item=>item.path.endsWith('.css')).text;
  const browser=await chromium.launch({headless:true,channel:'chrome'});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('http://workspace.test/', route => route.fulfill({contentType:'text/html',
      body:`<style>body{margin:0;font:14px sans-serif}*{box-sizing:border-box}${css}</style><div id="app"></div><script defer src="/fixture.js"></script>`}));
    await page.route('http://workspace.test/fixture.js', route => route.fulfill({contentType:'text/javascript',body:js}));
    await page.goto('http://workspace.test/');
    await page.locator('[data-chart-frame] canvas').first().waitFor();
    const indicator = page.getByRole('button', {name:'indicators.button',exact:true});
    const hideNews = page.getByRole('button',{name:'dashboard.news.hide',exact:true});
    const showNews = page.getByRole('button',{name:'dashboard.news.show',exact:true});
    assert.equal(await indicator.evaluate(button=>button.firstChild.textContent.trim()),'I');
    assert.equal(await hideNews.getAttribute('aria-pressed'),'true');
    assert.notEqual(await hideNews.evaluate(button=>getComputedStyle(button).backgroundColor),
      await indicator.evaluate(button=>getComputedStyle(button).backgroundColor));
    assert.equal(await page.getByRole('button', {name:'dashboard.kline.controls.hide_aria',exact:true}).count(),0);
    async function fits(news){
      await page.waitForFunction(()=>{
        const f=document.querySelector('[data-chart-frame]'),shell=f?.firstElementChild;
        if(!f||!shell)return false;
        const bounds=f.getBoundingClientRect();
        const tables=[...shell.querySelectorAll('.tv-lightweight-charts table')];
        return Math.abs(bounds.height-shell.getBoundingClientRect().height)<2 &&
          tables.length>0 && tables.every(table=>table.getBoundingClientRect().bottom<=bounds.bottom+1);
      });
      const bounds=await page.evaluate(()=>{
        const frame=document.querySelector('[data-chart-frame]'),panel=frame.closest('section'),chart=frame.firstElementChild;
        const rect=n=>{const r=n.getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height};};
        const aside=panel.querySelector('aside'),list=aside?.querySelector('ul');
        return {panel:rect(panel),frame:rect(frame),chart:rect(chart),aside:aside?{...rect(aside),scroll:aside.scrollHeight,client:aside.clientHeight}:null,list:list?rect(list):null,summary:aside?.querySelector('section')?rect(aside.querySelector('section')):null,
          tables:[...chart.querySelectorAll('.tv-lightweight-charts table')].map(rect)};
      });
      assert(bounds.frame.height>80,JSON.stringify(bounds));
      assert(bounds.chart.bottom<=bounds.panel.bottom+1,JSON.stringify(bounds));
      assert(bounds.tables.every(table=>table.bottom<=bounds.frame.bottom+1),JSON.stringify(bounds));
      if(news){
        assert(bounds.aside.bottom<=bounds.panel.bottom+1,JSON.stringify(bounds));
        assert(bounds.aside.scroll>bounds.aside.client,'long news must scroll internally');
        assert(bounds.summary.bottom<=bounds.list.top,'instrument summary must be above the news');
      }
    }
    await page.getByRole('complementary').locator('li').first().waitFor();
    await fits(true);
    await hideNews.click();
    await fits(false);
    for(const size of [[1440,900],[1180,560],[1000,740],[600,700]]){
      await page.setViewportSize({width:size[0],height:size[1]});
      await showNews.click();
      const buttonSize = await indicator.boundingBox();
      const newsButtonSize = await hideNews.boundingBox();
      assert.equal(buttonSize.width,buttonSize.height);
      assert.equal(buttonSize.width,newsButtonSize.width);
      assert.equal(await indicator.evaluate(button=>getComputedStyle(button).borderTopWidth),'1px');
      const news = page.getByRole('complementary');
      await news.locator('li').first().waitFor();
      await news.getByText('679.12',{exact:true}).waitFor();
      await news.getByRole('group',{name:'dashboard.news.dayRange'}).waitFor();
      await news.getByRole('group',{name:'dashboard.news.yearRange'}).waitFor();
      const marketOpen = news.getByRole('img',{name:'dashboard.news.marketOpen'});
      await marketOpen.waitFor();
      assert.equal(await marketOpen.evaluate(x=>getComputedStyle(x).color),'rgb(8, 121, 101)');
      assert.equal(await marketOpen.textContent(),'');
      const statusBounds = await marketOpen.boundingBox();
      const summaryBounds = await news.getByRole('region',{name:'dashboard.news.asset'}).boundingBox();
      assert(Math.abs(statusBounds.x+statusBounds.width-summaryBounds.x-summaryBounds.width)<1);
      assert(Math.abs(statusBounds.y-summaryBounds.y)<1);
      for(const side of ['bid','ask']){
        const quote = await news.getByTitle('dashboard.news.'+side).boundingBox();
        assert(quote.y>=statusBounds.y+statusBounds.height && quote.x>=summaryBounds.x+summaryBounds.width*0.6-1);
      }
      const openGlyph = await marketOpen.locator('path').getAttribute('d');
      const priceBounds = await news.getByText('679.12',{exact:true}).boundingBox();
      const identityBounds = await news.getByText('QQQ/NASDAQ',{exact:true}).boundingBox();
      assert(identityBounds.x >= priceBounds.x + priceBounds.width || identityBounds.y >= priceBounds.y + priceBounds.height-1,
        'the instrument identity must not overlap the price');
      const fills = news.locator('[class*="rangeFill"]');
      assert.equal(await fills.count(),2);
      assert.deepEqual(await fills.evaluateAll(rows=>rows.map(x=>getComputedStyle(x).backgroundColor)),['rgb(188, 42, 69)','rgb(188, 42, 69)']);
      await fits(true);
      if(size[0]===1440){
        const handle=page.getByRole('separator',{name:'dashboard.news.resize'});
        const before=(await news.boundingBox()).width;
        const box=await handle.boundingBox();
        await page.mouse.move(box.x+box.width/2,box.y+60);
        await page.mouse.down();
        await page.mouse.move(box.x+box.width/2-80,box.y+60,{steps:6});
        await page.mouse.up();
        assert.equal(Math.round((await news.boundingBox()).width),Math.round(before)+80);
        await page.reload();
        await hideNews.waitFor();
        await news.getByText('679.12',{exact:true}).waitFor();
        assert.equal(Math.round((await news.boundingBox()).width),Math.round(before)+80,'stored width must survive reload');
      }
      await page.getByRole('button',{name:'Full screen',exact:true}).click();await fits(true);
      await page.keyboard.press('Escape');await fits(true);
      await page.evaluate(()=>window.setLayoutFixture('SPY','1m',false));await fits(true);
      const marketClosed = news.getByRole('img',{name:'dashboard.news.marketClosed'});
      assert.equal(await marketClosed.evaluate(x=>getComputedStyle(x).color),'rgb(188, 42, 69)');
      assert.notEqual(await marketClosed.locator('path').getAttribute('d'),openGlyph);
      assert.deepEqual(await fills.evaluateAll(rows=>rows.map(x=>getComputedStyle(x).backgroundColor)),['rgb(8, 121, 101)','rgb(8, 121, 101)']);
      await page.evaluate(()=>window.setLayoutFixture('QQQ','5m',true));await fits(true);
      if(size[0]===1440)await page.screenshot({path:'/private/tmp/ati-asset-news-layout.png'});
      await hideNews.click();await fits(false);
    }
    await page.setViewportSize({width:1440,height:900});
    await showNews.click();
    const asset = page.getByRole('region',{name:'dashboard.news.asset'});
    await page.evaluate(()=>window.setLayoutFixture('MNQ','5m',false));
    await asset.getByText('MNQZ6/CME',{exact:true}).waitFor();
    await page.evaluate(()=>window.pushTickerFixture({
      symbol:'MNQ',sec_type:'FUT',localSymbol:'MNQH7',last:26991.25,
      timestamp:new Date(Date.now()+1000).toISOString()
    }));
    await asset.getByText('MNQH7/CME',{exact:true}).waitFor();
    await asset.getByText('26,991.25',{exact:true}).waitFor();
    await page.evaluate(()=>window.setLayoutFixture('MES','5m',false));
    await asset.getByText('MES/CME',{exact:true}).waitFor();
    assert.equal(await asset.getByText('MNQH7/CME',{exact:true}).count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS chart/news layout, controls, and futures snapshot, rollover, and missing contract labels');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

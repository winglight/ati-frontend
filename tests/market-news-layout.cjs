const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');
const {chromium} = require('@playwright/test');

// Render the real panel, news list and Lightweight Charts renderer. Only data
// transport and unrelated indicator-library/watchlist dialogs are fixtures.
(async () => {
  const root = path.resolve(__dirname, '..');
  const build = await esbuild.build({
    stdin: {resolveDir: root, loader: 'tsx', contents: `
      import React,{useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import Panel from './src/features/dashboard/components/MarketMonitorPanel';
      const bars=Array.from({length:120},(_,i)=>({timestamp:new Date(Date.UTC(2026,10,16,10,i*5)).toISOString(),open:670+i/10,high:672+i/10,low:669+i/10,close:671+i/10,volume:100}));
      function App(){const [symbol,chooseSymbol]=useState('QQQ'),[timeframe,chooseTimeframe]=useState('5m'),[indicator,setIndicator]=useState(true);
        window.setLayoutFixture=(s,t,enabled)=>{chooseSymbol(s);chooseTimeframe(t);setIndicator(enabled);};
        return <div style={{height:'calc(100dvh - 40px)',overflow:'hidden'}}><Panel viewportHeight={600} symbols={[{symbol:'QQQ'},{symbol:'SPY'}]} selectedSymbol={symbol} selectedTimeframe={timeframe} timeframes={[{value:'5m',label:'5m'},{value:'1m',label:'1m'}]} bars={bars} ticker={null} availability={null} position={null} riskRule={null} riskRuleSaving={false} subscription={{status:'active'}} connectionStatus="connected" monitorActive authToken="fixture" onSymbolChange={chooseSymbol} onTimeframeChange={chooseTimeframe} onToggleMonitor={()=>{}} onRefresh={()=>{}} onSaveRiskRule={()=>{}} onToggleRiskRule={()=>{}} onRetryConnection={()=>{}} builtinIndicators={indicator?{series:[{id:'rsi14',title:'RSI',points:bars.map((b,i)=>({time:Date.parse(b.timestamp)/1000,value:40+i%30}))}]}:null}/></div>;
      }createRoot(document.getElementById('app')).render(<App/>);`},
    bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic', write: false,
    outdir: '/private/tmp/ati-news-layout-build', define: {'process.env.NODE_ENV':'"production"'},
    plugins: [{name:'fixtures',setup(b){
      b.onResolve({filter:/^(?:@i18n|react-i18next)$/},a=>({path:'i18n',namespace:'fixture'}));
      b.onResolve({filter:/^@services\/marketApi$/},a=>({path:'market',namespace:'fixture'}));
      b.onResolve({filter:/(?:IndicatorControls|AddToWatchlistButton)$/},a=>({path:'empty',namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',contents:a.path==='i18n'?
        `const t=(key,fallback)=>typeof fallback==='string'?fallback:key;const i18n={resolvedLanguage:'en',language:'en',t};export default i18n;export const useTranslation=()=>({t,i18n});`:
        a.path==='market'?`export function resolveAggregationWindow(){return {intervalSeconds:300};}export async function fetchMarketNews(){return {items:Array.from({length:80},(_,i)=>({article_id:String(i),published_at:'2026-11-16T10:00:00Z',source:'fixture',title:'Long news headline that wraps across several lines '+i}))};}export async function fetchMarketNewsArticle(){return {content:'fixture'};}`:
        `export default function Empty(){return null;}`}));
    }}]
  });
  const js=build.outputFiles.find(item=>item.path.endsWith('.js')).text;
  const css=build.outputFiles.find(item=>item.path.endsWith('.css')).text;
  const browser=await chromium.launch({headless:true,channel:'chrome'});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.setContent(`<style>body{margin:0;font:14px sans-serif}*{box-sizing:border-box}${css}</style><div id="app"></div>`);
    await page.addScriptTag({content:js});
    await page.locator('[data-chart-frame] canvas').first().waitFor();
    async function fits(news){
      await page.waitForFunction(()=>{
        const f=document.querySelector('[data-chart-frame]'),shell=f?.firstElementChild;
        return f&&shell&&Math.abs(f.getBoundingClientRect().height-shell.getBoundingClientRect().height)<2;
      });
      const bounds=await page.evaluate(()=>{
        const frame=document.querySelector('[data-chart-frame]'),panel=frame.closest('section'),chart=frame.firstElementChild;
        const rect=n=>{const r=n.getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height};};
        const aside=panel.querySelector('aside'),list=aside?.querySelector('ul');
        return {panel:rect(panel),frame:rect(frame),chart:rect(chart),aside:aside?rect(aside):null,list:list?{...rect(list),scroll:list.scrollHeight,client:list.clientHeight}:null,
          tables:[...chart.querySelectorAll('.tv-lightweight-charts table')].map(rect)};
      });
      assert(bounds.frame.height>80,JSON.stringify(bounds));
      assert(bounds.chart.bottom<=bounds.panel.bottom+1,JSON.stringify(bounds));
      assert(bounds.tables.every(table=>table.bottom<=bounds.frame.bottom+1),'indicator/time-axis table must fit');
      if(news){assert(bounds.aside.bottom<=bounds.panel.bottom+1,JSON.stringify(bounds));assert(bounds.list.scroll>bounds.list.client,'long news must scroll internally');}
    }
    await fits(false);
    for(const size of [[1440,900],[1180,560],[1000,740],[600,700]]){
      await page.setViewportSize({width:size[0],height:size[1]});
      await page.getByRole('button',{name:'dashboard.news.show',exact:true}).click();
      await page.getByRole('complementary').locator('li').first().waitFor();
      await fits(true);
      await page.getByRole('button',{name:'Full screen',exact:true}).click();await fits(true);
      await page.keyboard.press('Escape');await fits(true);
      await page.evaluate(()=>window.setLayoutFixture('SPY','1m',false));await fits(true);
      await page.evaluate(()=>window.setLayoutFixture('QQQ','5m',true));await fits(true);
      if(size[0]===1440)await page.screenshot({path:'/private/tmp/bug840-news-layout.png'});
      await page.getByRole('button',{name:'dashboard.news.hide',exact:true}).click();await fits(false);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS real chart/news bounds, scrolling, repeated toggles, resize, narrow rows, fullscreen/Escape, symbol/timeframe/indicator changes');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

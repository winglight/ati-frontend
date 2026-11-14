const path=require('node:path');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const esbuild=require(process.env.ESBUILD_PATH || 'esbuild');
(async()=>{
 const root=process.env.SOURCE_ROOT ? path.resolve(process.env.SOURCE_ROOT) : path.resolve(__dirname,'..');
 const stubs={
  '@i18n':`export default {t:(s)=>s,language:'en'};`,
  '@store/slices/authSlice':`export const requireEulaConsent=()=>({type:'eula'});`,
  '@store/thunks/auth':`export const checkCurrentEula=()=>({type:'check'});`,
  '@store/slices/toastSlice':`export const addToast=payload=>({type:'toast',payload});`,
  './browserSession':`export class SessionSupersededError extends Error{}; export const browserSession={getGeneration:()=>0,getToken:()=>null,subscribe:()=>{},recover:async()=>null};`,
  './membershipPurchase':`export const requestMembershipPurchase=()=>{};`
 };
 const result=await esbuild.build({stdin:{contents:`export * from './src/services/fetchGuard'; export * from './src/services/marketApi'; export * from './src/services/optionalMarketSnapshot';`,resolveDir:root},bundle:true,write:false,platform:'node',format:'cjs',logLevel:'silent',plugins:[{name:'test-host',setup(b){b.onResolve({filter:/.*/},a=>a.path in stubs?{path:a.path,namespace:'host'}:null);b.onLoad({filter:/.*/,namespace:'host'},a=>({contents:stubs[a.path],loader:'ts'}));}}]});
 const output=path.join(root,'.optional-price-test.cjs');fs.writeFileSync(output,result.outputFiles[0].text);
 const calls=[];let transport;
 global.window={location:{origin:'http://localhost',pathname:'/dashboard'},fetch:(...args)=>transport(...args)};
 const api=require(output);const actions=[];api.installGlobalFetchGuard({dispatch:a=>actions.push(a)});global.fetch=window.fetch;
 const hdr=api.OPTIONAL_LATEST_PRICE_HEADER;
 transport=async(input,init)=>{calls.push({url:String(input),headers:new Headers(init?.headers)});return new Response(JSON.stringify({detail:'No latest price data available for symbol'}),{status:404});};
 for(let i=0;i<8;i++){const r=await window.fetch('/api/market/price/latest?symbol=XAUUSD',{headers:{[hdr]:'true'}});assert.equal(r.status,404);assert.equal((await r.json()).detail,'No latest price data available for symbol');}
 assert.equal(actions.length,0);assert(calls.every(x=>!x.headers.has(hdr)),'UI marker must not reach server');
 for(const [tag,method,status,detail,optional,url] of [
  ['required','GET',404,'No latest price data available for symbol',false,'/api/market/price/latest'],
  ['wrong-detail','GET',404,'Unknown contract',true,'/api/market/price/latest'],
  ['outage','GET',503,'No latest price data available for symbol',true,'/api/market/price/latest'],
  ['auth','GET',401,'unauthorized',true,'/api/market/price/latest'],
  ['wrong-path','GET',404,'No latest price data available for symbol',true,'/api/orders'],
  ['write','POST',404,'No latest price data available for symbol',true,'/api/market/price/latest']]){
  actions.length=0;transport=async()=>new Response(JSON.stringify({detail}),{status});
  const response=await window.fetch(`${url}?case=${tag}`,{method,headers:optional?{[hdr]:'true'}:{}});
  assert.equal(response.status,status);
  assert.equal(api.isOptionalLatestPriceCacheMiss(url,method,new Headers(optional?{[hdr]:'true'}:{}),status,detail),false);
  if(status!==401) assert(actions.some(a=>a.type==='toast'),tag+' must remain visible');
 }
 actions.length=0;let count=0;const captured=[];
 transport=async(input,init)=>{const url=String(input);captured.push({url,headers:new Headers(init?.headers)});
  if(url.includes('/availability?'))return new Response(JSON.stringify({symbol:'XAUUSD',data_type:'bar_5m',status:'available',file_count:1}),{status:200});
  if(url.includes('/kline?') || url.includes('/historical?'))return new Response(JSON.stringify({items:[{timestamp:'2026-11-14T10:00:00Z',open:1,high:2,low:1,close:2,volume:10}]}),{status:200});
  if(url.includes('/price/latest?')){count++;return new Response(JSON.stringify({detail:'No latest price data available for symbol'}),{status:404});}
  throw Error('Unexpected route '+url);
 };
 const s=await api.loadMarketSnapshot('fixture',{symbol:'XAUUSD',timeframe:'5m',requireRealtime:true});
 assert.equal(s.ticker.last,2);assert.equal(s.ticker.updatedAt,'2026-11-14T10:00:00.000Z');assert.equal(s.kline.bars.length,1);assert.equal(s.kline.bars[0].close,2);assert.equal(actions.length,0);
 // Same URL and token, concurrent optional and required calls remain distinct.
 actions.length=0;count=0;
 const settled=await Promise.allSettled([api.fetchLatestPrice('same','XAUUSD',{optional:true}),api.fetchLatestPrice('same','XAUUSD')]);
 assert.equal(count,2);assert(settled.every(r=>r.status==='rejected'),'both callers retain real 404');assert.equal(actions.filter(a=>a.type==='toast').length,1);
 actions.length=0;
 transport=async(input)=>{const u=String(input); if(u.includes('/availability?'))return new Response(JSON.stringify({symbol:'EMPTY',data_type:'bar_5m',status:'missing',file_count:0}),{status:200}); if(u.includes('/kline?'))return new Response(JSON.stringify({items:[]}),{status:200}); return new Response(JSON.stringify({detail:u.includes('/price/latest?')?'No latest price data available for symbol':'No bar data available for symbol'}),{status:404});};
 const empty=await api.loadMarketSnapshot('empty',{symbol:'EMPTY',timeframe:'5m',requireRealtime:true}); assert.equal(empty.kline,null);assert.equal(empty.ticker,null);assert.equal(empty.availability.status,'missing');assert.equal(actions.length,0);
 console.log('BUG780: real guard + chart API integration passed, 8 repeated misses, 6 negative classifications, preserved OHLC, required/optional isolation');
 fs.unlinkSync(output);
})();

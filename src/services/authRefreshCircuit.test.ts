import {refreshBrowserSession} from './authApi';
import {BrowserSession, AuthApiError} from '../utils/auth-session';
const assert=(v:unknown,m:string)=>{if(!v)throw new Error(m);};
const originalFetch=globalThis.fetch;
const originalTimeout=globalThis.setTimeout;
const originalClear=globalThis.clearTimeout;
const timers=new Map<number,()=>void>();let timerId=0;let calls=0;
let mode:'timeout'|'ok'|'unauthorized'='timeout';
const token='e30.'+btoa(JSON.stringify({sub:'fixture',exp:4102444800}))+'.synthetic';
try {
 globalThis.setTimeout=((fn:()=>void,ms?:number)=>{assert(ms===15000,'real auth transport retains 15s deadline');timers.set(++timerId,fn);return timerId;}) as typeof setTimeout;
 globalThis.clearTimeout=((id:number)=>{timers.delete(id);}) as typeof clearTimeout;
 globalThis.fetch=async (_input,init)=>{
  calls++;assert(init?.credentials==='include','refresh uses only existing cookie');
  if(mode==='timeout')return await new Promise<Response>((_resolve,reject)=>{init?.signal?.addEventListener('abort',()=>reject(new DOMException('timed out','AbortError')),{once:true});});
  return new Response(JSON.stringify(mode==='ok'?{access_token:token,expires_in:900}:{detail:{code:'expired'}}),{status:mode==='ok'?200:401});
 };
 const s=new BrowserSession({refresh:refreshBrowserSession,lock:async f=>f(),login:async()=>({accessToken:token}),logout:async()=>{}});
 const first=Array.from({length:25},()=>s.recover());
 for(const fire of [...timers.values()])fire();
 await Promise.allSettled(first);
 await Promise.allSettled(Array.from({length:25},()=>s.recover()));
 assert(calls===1 && timers.size===0,'actual 15s abort leaves no timer or passive rotation loop');
 mode='ok';await s.recoverExplicitly();assert(calls===2 && s.getToken()===token,'explicit retry invokes real transport once');
 mode='unauthorized';await s.recover(token).catch(error=>assert(error instanceof AuthApiError && error.status===401,'401 remains definitive'));
 await s.recoverExplicitly().catch(()=>{});await s.recover().catch(()=>{});
 assert(calls===3 && s.getToken()===null,'no refresh after definitive401');
 console.log('BUG740 real refresh transport deadline/circuit tests passed');
} finally {globalThis.fetch=originalFetch;globalThis.setTimeout=originalTimeout;globalThis.clearTimeout=originalClear;}

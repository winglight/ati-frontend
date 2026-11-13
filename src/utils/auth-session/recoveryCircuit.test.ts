import {BrowserSession, AuthApiError, SessionSupersededError} from './index';
const assert=(v:unknown,m:string)=>{if(!v)throw new Error(m);};
const lock=async <T>(f:()=>Promise<T>)=>f();
const token='e30.'+btoa(JSON.stringify({sub:'fixture',exp:4102444800}))+'.synthetic';
const deferred=<T>()=>{let resolve!:(v:T)=>void;let reject!:(e:unknown)=>void;const promise=new Promise<T>((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
for(const error of [new DOMException('timeout','AbortError'),new AuthApiError('unavailable',503),new AuthApiError('limited',429)]){
  let calls=0;let pending=deferred<{accessToken:string}>();
  const s=new BrowserSession({lock,refresh:()=>{calls++;return pending.promise;},login:async()=>({accessToken:token}),logout:async()=>{}});
  const consumers=Array.from({length:25},()=>s.recover());
  assert(consumers.every(p=>p===consumers[0]),'startup/HTTP/WS share one flight');
  pending.reject(error);await Promise.allSettled(consumers);
  for(let i=0;i<3;i++)await Promise.allSettled(Array.from({length:25},()=>s.recover(token)));
  assert(calls===1,'timeout must not trigger serial background rotations');
  assert(s.getRecoveryNotice()!==null,'explicit retry remains visible');
  pending=deferred();const retry=s.recoverExplicitly();const joined=s.recover();assert(calls===2,'click starts one retry');
  pending.resolve({accessToken:token});await Promise.all([retry,joined]);
  assert(s.getToken()===token && s.getRecoveryNotice()===null,'explicit retry restores session');
}
{
  let calls=0;
  const s=new BrowserSession({lock,refresh:async()=>{calls++;throw new AuthApiError('ended',401);},login:async()=>({accessToken:token}),logout:async()=>{}});
  await s.recover().catch(()=>{});await s.recoverExplicitly().catch(()=>{});await s.recover().catch(()=>{});
  assert(calls===1 && s.getToken()===null,'definitive401 requires login, not retry');
}
for(const action of ['login','logout']){
 const old=deferred<{accessToken:string}>();
 const s=new BrowserSession({lock,refresh:()=>old.promise,login:async()=>({accessToken:token}),logout:async()=>{}});
 const outcome=s.recover().catch(e=>e);
 if(action==='login')await s.authenticate('fixture','synthetic');else await s.logout();
 old.reject(new DOMException('timeout','AbortError'));
 assert(await outcome instanceof SessionSupersededError,'stale failure cannot install circuit in new generation');
 if(action==='login')assert(await s.recover()===token,'new login unaffected');else assert(s.getToken()===null,'logout unaffected');
}

// A persisted login must reopen recovery even with missing/delayed tab notifications.
for (const explicit of [false, true]) {
 let intent: Parameters<BrowserSession['receive']>[0] | null = null;
 let calls=0;
 const s=new BrowserSession({lock,readIntent:()=>intent,refresh:async()=>{calls++;if(calls===1)throw new AuthApiError('offline',503);return {accessToken:token};},login:async()=>({accessToken:token}),logout:async()=>{}});
 await s.recover().catch(()=>{});
 intent={type:'login',order:100,id:'new-login'};
 assert(await (explicit?s.recoverExplicitly():s.recover())===token,'persisted login bypasses old failure');
 assert(calls===2,'persisted login starts only one flight');
 intent={type:'logout',order:101,id:'new-logout'};
 await s.recover().then(()=>{throw new Error('logout revived');},()=>{});
 assert(calls===2 && s.getToken()===null,'persisted logout forbids rotation');
}
console.log('BUG740 shared recovery circuit tests passed');

const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const esbuild = require(process.env.ESBUILD_PATH || 'esbuild');

(async () => {
  const root = process.env.SOURCE_ROOT || path.resolve(__dirname, '..');
  const shared = path.join(root, 'src/utils/auth-session/index.ts');
  const stubs = {
    '@i18n': `export default {t:s=>s,language:'en'};`,
    '@store/slices/authSlice': `export const requireEulaConsent=()=>({type:'eula'});`,
    '@store/thunks/auth': `export const checkCurrentEula=()=>({type:'check'});`,
    '@store/slices/toastSlice': `export const addToast=payload=>({type:'toast',payload});`,
    './membershipPurchase': `export const requestMembershipPurchase=()=>{};`,
    './config': `export const getApiBaseUrl=()=>window.location.origin;`,
    '@services/config': `export const resolveRequestUrl=path=>window.location.origin+path;`,
    './browserSession': `import {BrowserSession} from ${JSON.stringify(shared)};
      export {SessionSupersededError} from ${JSON.stringify(shared)};
      export const browserSession=new BrowserSession({lock:async f=>f(),
        refresh:()=>globalThis.authHost.refresh(),login:()=>globalThis.authHost.login(),logout:async()=>{}});`
  };
  const build = await esbuild.build({stdin:{contents:`export * from './src/services/fetchGuard';
      export {browserSession} from './browserSession'; export {AuthApiError} from './src/utils/auth-session';
      export {subscribePush} from './src/features/copilot/api';`,resolveDir:root},bundle:true,write:false,
    platform:'node',format:'cjs',logLevel:'silent',plugins:[{name:'host',setup(b){
      b.onLoad({filter:/[/\\]services[/\\]fetchGuard\.ts$/},a=>process.env.AUTH_GUARD_BASELINE?{
        contents:require('node:fs').readFileSync(process.env.AUTH_GUARD_BASELINE,'utf8'),loader:'ts',resolveDir:require('node:path').dirname(a.path)}:undefined);
      b.onLoad({filter:/[/\\]copilot[/\\]api\.ts$/},a=>process.env.COPILOT_API_BASELINE?{
        contents:require('node:fs').readFileSync(process.env.COPILOT_API_BASELINE,'utf8'),loader:'ts',resolveDir:require('node:path').dirname(a.path)}:undefined);
      b.onResolve({filter:/.*/},a=>a.path in stubs?{path:a.path,namespace:'host'}:null);
      b.onLoad({filter:/.*/,namespace:'host'},a=>({contents:stubs[a.path],loader:'ts',resolveDir:root}));
    }}]});
  function env(refresh, transport) {
    const calls=[];
    global.authHost={refresh,login:async()=>({accessToken:'new-login'})};
    global.window={location:{origin:'https://app.invalid',pathname:'/'},
      fetch:async(input,init)=>{calls.push({input,init});return transport(input,init);}};
    const module=new Module(path.join(root,'test-host.cjs'));module.filename=path.join(root,'test-host.cjs');
    module._compile(build.outputFiles[0].text,module.filename);
    const api=module.exports;api.installGlobalFetchGuard({dispatch:()=>{}});
    return {api,calls};
  }
  const response=(status=200)=>new Response('{}',{status});
  let finish, refreshes=0;
  const cold=env(()=>{refreshes++;return new Promise(r=>{finish=r;});},async()=>response());
  const pending=[window.fetch('/api/orders'),window.fetch('/api/account')];
  await new Promise(r=>setImmediate(r));
  assert.equal(cold.calls.length,0,'cold protected reads must wait for cookie recovery, not probe with an unauthenticated request');
  assert.equal(refreshes,1,'bootstrap consumers join one refresh');
  finish({accessToken:'restored'});await Promise.all(pending);assert.equal(cold.calls.length,2);
  assert(cold.calls.every(c=>new Headers(c.init.headers).get('Authorization')==='Bearer restored'));

  let invalidRefreshes=0;
  const real401=env(async()=>{invalidRefreshes++;throw new real401.api.AuthApiError('expired',401);},async()=>response());
  await assert.rejects(window.fetch('/api/orders'),e=>e.status===401);
  await assert.rejects(window.fetch('/api/account'),e=>e.status===401);
  assert.equal(invalidRefreshes,1);assert.equal(real401.calls.length,0);
  await real401.api.browserSession.authenticate('synthetic','not-a-real-password');
  assert.equal((await window.fetch('/api/orders')).status,200);

  const down=env(async()=>{throw new Error('offline');},async()=>response());
  await assert.rejects(window.fetch('/api/orders'),/offline/);
  await assert.rejects(window.fetch('/api/account'),/offline/);assert.equal(down.calls.length,0);
  const external=env(async()=>{throw new Error('must not refresh');},async()=>response(401));
  assert.equal((await window.fetch('https://other.invalid/api/orders')).status,401);
  assert.equal((await window.fetch('/api/orders',{headers:{Authorization:'Bearer external-token'}})).status,401);
  assert.equal(external.calls.length,2);

  const changed=env(()=>new Promise(r=>{finish=r;}),async()=>response());
  const old=window.fetch('/api/orders').catch(e=>e);await new Promise(r=>setImmediate(r));
  changed.api.browserSession.receive({type:'logout',order:1,id:'logout'});finish({accessToken:'stale'});
  assert.equal((await old).name,'SessionSupersededError');assert.equal(changed.calls.length,0);

  let n=0;
  const denied=env(async()=>({accessToken:'valid'}),async()=>{n++;return response(403);});
  assert.equal((await window.fetch('/api/orders')).status,403);assert.equal(n,1);
  assert.equal(denied.api.browserSession.getToken(),'valid');
  let writeRefreshes=0;
  const write=env(async()=>({accessToken:'write-token-'+(++writeRefreshes)}),async()=>response(401));
  const rejectedWrite=await window.fetch('/api/orders',{method:'POST',body:'{"synthetic":true}'});
  assert.equal(rejectedWrite.status,401,'real write 401 remains visible');
  assert.equal(write.calls.length,1,'a trading write must never be auto-replayed');
  assert.equal(new Headers(write.calls[0].init.headers).get('Authorization'),'Bearer write-token-1');
  assert.equal(writeRefreshes,2,'one bounded recovery after the genuine 401');

  let reads=0, renewals=0;
  const renewal=env(async()=>({accessToken:'read-token-'+(++renewals)}),async()=>response(++reads===1?401:200));
  assert.equal((await window.fetch('/api/orders')).status,200);
  assert.equal(reads,2);assert.equal(renewals,2);
  assert.equal(new Headers(renewal.calls[1].init.headers).get('Authorization'),'Bearer read-token-2');

  let publicRefreshes=0;
  const publicRequest=env(async()=>{publicRefreshes++;throw new Error('unexpected auth');},async()=>response());
  await window.fetch('/api/login',{method:'POST'});
  await window.fetch('/assets/app.js');
  assert.equal(publicRefreshes,0);assert.equal(publicRequest.calls.length,2);

  let releaseCopilot, copilotRefreshes=0;
  const copilot=env(()=>{copilotRefreshes++;return new Promise(resolve=>{releaseCopilot=resolve;});},async()=>response());
  const streamController=new AbortController();
  const assistantReads=['/copilot/capabilities','/copilot/sessions/fixture/events','/agent/sessions/fixture/events']
    .map(path=>window.fetch(path,{headers:{Accept:'text/event-stream','Last-Event-ID':'42'},signal:streamController.signal}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(copilot.calls.length,0,'Copilot and native Agent streams must join session recovery before first send');
  assert.equal(copilotRefreshes,1,'assistant consumers share the existing HTTP/WebSocket refresh flight');
  releaseCopilot({accessToken:'assistant-restored'});await Promise.all(assistantReads);
  assert.equal(copilot.calls.length,3);
  assert(copilot.calls.every(call=>new Headers(call.init.headers).get('Authorization')==='Bearer assistant-restored'));
  assert(copilot.calls.every(call=>new Headers(call.init.headers).get('Last-Event-ID')==='42'&&call.init.signal===streamController.signal));

  let streamReads=0,streamRefreshes=0;
  const stream=env(async()=>({accessToken:'stream-token-'+(++streamRefreshes)}),async()=>response(++streamReads===1?401:200));
  assert.equal((await window.fetch('/copilot/sessions/fixture/events',{headers:{'Last-Event-ID':'87'},signal:streamController.signal})).status,200);
  assert.equal(streamReads,2);assert.equal(streamRefreshes,2);
  assert.equal(new Headers(stream.calls[1].init.headers).get('Last-Event-ID'),'87','one bounded auth retry retains the SSE cursor');
  assert.equal(stream.calls[1].init.signal,streamController.signal);

  let assistantWrites=0;
  const writeAssistant=env(async()=>({accessToken:'assistant-write'}),async()=>{assistantWrites++;return response(401);});
  assert.equal((await window.fetch('/copilot/sessions/fixture/turns',{method:'POST',body:'{"requestId":"fixture-stable-key"}'})).status,401);
  assert.equal(assistantWrites,1,'ambiguous assistant generation/adoption writes must never be auto-replayed');

  const foreignAssistant=env(async()=>{throw Error('foreign credential must not rotate the local session');},async()=>response(401));
  assert.equal((await window.fetch('/copilot/sessions/fixture/events',{headers:{Authorization:'Bearer external-owner'}})).status,401);
  assert.equal(foreignAssistant.calls.length,1);

  // Actual Copilot SSE helper + actual global guard/coordinator, with fake wire
  // and reconnect timers. Expired SSE reconnect must not first send an old JWT.
  const original={fetch:globalThis.fetch,setTimeout:globalThis.setTimeout,clearTimeout:globalThis.clearTimeout,now:Date.now};
  let clock=Date.now(),timerId=0;
  const timers=new Map();
  const jwt=()=> 'e30.'+btoa(JSON.stringify({sub:'fixture',exp:Math.floor(clock/1000)+3600}))+'.synthetic';
  const settle=async()=>{for(let i=0;i<12;i++)await Promise.resolve();await new Promise(resolve=>setImmediate(resolve));};
  try{
    Date.now=()=>clock;
    globalThis.fetch=(...args)=>window.fetch(...args);
    globalThis.setTimeout=(callback,delay)=>{const id=++timerId;timers.set(id,{callback,delay});return id;};
    globalThis.clearTimeout=id=>timers.delete(id);
    let sseRefreshes=0,sequence=42;
    const sse=env(async()=>{sseRefreshes++;return {accessToken:jwt()};},async()=>new Response(
      `data: ${JSON.stringify({sequence:++sequence,type:'turn.completed',payload:{}})}\n\n`,
      {headers:{'Content-Type':'text/event-stream'}}));
    const firstToken=await sse.api.browserSession.recover(),events=[],connections=[],errors=[];
    const stop=sse.api.subscribePush('/copilot/sessions/fixture/events',()=>firstToken,42,{
      event:e=>events.push(e.sequence),connected:reconnected=>connections.push(reconnected),error:code=>errors.push(code)});
    await settle();assert.equal(sse.calls.length,1);assert.deepEqual(events,[43]);assert.equal(timers.size,1);
    clock+=2*3600000;
    const [id,retry]=[...timers][0];timers.delete(id);retry.callback();await settle();
    assert.equal(sseRefreshes,2);assert.equal(sse.calls.length,2,'expiry recovery sends one valid SSE request, no failing probe');
    assert.notEqual(new Headers(sse.calls[1].init.headers).get('Authorization'),'Bearer '+firstToken);
    assert.equal(new Headers(sse.calls[1].init.headers).get('Last-Event-ID'),'43');
    assert.deepEqual(events,[43,44]);assert.deepEqual(connections,[false,true]);assert.deepEqual(errors,[]);
    stop();assert.equal(timers.size,0);

    let terminalRefreshes=0;
    const terminal=env(async()=>{if(++terminalRefreshes===1)return {accessToken:jwt()};throw new terminal.api.AuthApiError('ended',401);},
      async()=>{throw Error('terminal session must not send an SSE business request');});
    const endedToken=await terminal.api.browserSession.recover();clock+=2*3600000;
    const endedErrors=[];
    const close=terminal.api.subscribePush('/copilot/sessions/fixture/events',()=>endedToken,44,{
      event:()=>{throw Error('no events after logout');},connected:()=>{},error:code=>endedErrors.push(code)});
    await settle();assert.equal(terminal.calls.length,0);assert.equal(terminalRefreshes,2);
    assert.equal(timers.size,0,'definitive refresh401 must stop SSE retries');assert.equal(endedErrors.length,1);close();
  }finally{globalThis.fetch=original.fetch;globalThis.setTimeout=original.setTimeout;globalThis.clearTimeout=original.clearTimeout;Date.now=original.now;}

  console.log('auth bootstrap and Copilot SSE: cold concurrency, expiry recovery, cursor continuity, terminal401, foreign credentials, no write replay passed');
})();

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
    './browserSession': `import {BrowserSession} from ${JSON.stringify(shared)};
      export {SessionSupersededError} from ${JSON.stringify(shared)};
      export const browserSession=new BrowserSession({lock:async f=>f(),
        refresh:()=>globalThis.authHost.refresh(),login:()=>globalThis.authHost.login(),logout:async()=>{}});`
  };
  const build = await esbuild.build({stdin:{contents:`export * from './src/services/fetchGuard';
      export {browserSession} from './browserSession'; export {AuthApiError} from './src/utils/auth-session';`,resolveDir:root},bundle:true,write:false,
    platform:'node',format:'cjs',logLevel:'silent',plugins:[{name:'host',setup(b){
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

  console.log('auth bootstrap: cold concurrency, outage, foreign credentials, logout race, real 403 passed');
})();

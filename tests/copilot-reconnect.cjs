const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(require('node:path').join(__dirname,'../src/features/copilot/CopilotPanel.tsx'),'utf8');
const body = source.slice(source.indexOf('    if(!active||!token)return;'),source.indexOf('  // scopeKey and ownerKey'));
const compiled = ts.transpileModule(`function run(){${body}}`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const flush = async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
function setup(){
  let handlers, reads=0, fail=false, deferred=null, stopped=false;
  const pendingRequests=new Map();
  const context={active:true,token:'token',hasSelectedScope:true,getToken:()=> 'token',loginScope:'login',ownerKey:'owner',key:'scope',scopeKey:'{}',tokenRef:{current:'token'},requestRead:{current:null},pendingRequests,composerDrafts:new Map(),AbortController,CopilotApiError:class extends Error{},subscribeCopilot:(_id,_token,_cursor,h)=>{handlers=h;return()=>{stopped=true;}},copilotRequest:async(path)=>{
    if(path==='sessions/resolve')return{id:'session',cursor:9};
    if(path.startsWith('capabilities'))return{};
    reads++;
    if(deferred)return deferred;
    if(fail)throw Error('network');
    return{items:[],nextCursor:null};
  }};
  for(const name of [...body.matchAll(/\b(set\w+)\(/g)].map(m=>m[1]))context[name]=()=>{};
  vm.createContext(context);vm.runInContext(compiled,context);
  const close=context.run();
  return{context,close,pendingRequests,get handlers(){return handlers;},get reads(){return reads;},get stopped(){return stopped;},setFail:v=>fail=v,setDeferred:v=>deferred=v};
}
(async()=>{
  const idle=setup();await flush();assert.equal(idle.reads,1);idle.handlers.connected(false);
  for(let i=0;i<5;i++)idle.handlers.connected(true);
  await flush();assert.equal(idle.reads,1,'idle TTL reconnect must not reload messages');
  idle.handlers.event({type:'turn.completed'});await flush();assert.equal(idle.reads,2,'replayed cross-client event must refresh');
  idle.handlers.connected(true);await flush();assert.equal(idle.reads,2);
  idle.setFail(true);idle.handlers.event({type:'turn.completed'});await flush();assert.equal(idle.reads,3);
  idle.setFail(false);idle.handlers.connected(true);await flush();assert.equal(idle.reads,4,'failed snapshot must retry even if event cursor advanced');
  idle.pendingRequests.set('scope',{requestId:'unknown'});idle.handlers.connected(true);await flush();assert.equal(idle.reads,5,'unknown submission outcome must reconcile');
  idle.pendingRequests.clear();
  let resolve;idle.setDeferred(new Promise(r=>resolve=r));idle.handlers.event({type:'turn.running'});idle.handlers.event({type:'turn.completed'});
  assert.equal(idle.reads,6);idle.setDeferred(null);resolve({items:[],nextCursor:null});await flush();assert.equal(idle.reads,7,'event during fetch needs trailing read');
  idle.handlers.connected(true);await flush();assert.equal(idle.reads,7);
  idle.close();assert.equal(idle.stopped,true);idle.handlers.connected(true);await flush();assert.equal(idle.reads,7,'closed effect must not read');
  const initial=setup();initial.setFail(true);await flush();assert.equal(initial.reads,1);initial.setFail(false);initial.handlers.connected(true);await flush();assert.equal(initial.reads,2,'failed initial read must recover');initial.close();
  console.log('PASS Copilot: idle reconnect, replay, failed snapshot, pending request, concurrent events, cleanup, initial failure');
})().catch(error=>{console.error(error);process.exitCode=1;});

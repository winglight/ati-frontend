// BUG-700: exercise real AuditPage state/rendering with mocked read-only transport.
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const esbuild = require('esbuild');
const {JSDOM} = require('jsdom');
const dom = new JSDOM('<html><body></body></html>', {url:'http://localhost/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
const React = require('react');
const {createRoot} = require('react-dom/client');
const act=React.act??require('react-dom/test-utils').act;
let pending=[], token='session-a', language='en';
const mock={
 useAppSelector:()=>token,
 useTranslation:()=>({}),
 get language(){return language;}, get resolvedLanguage(){return language;},
 fetchAuditFunnel:()=>new Promise((resolve,reject)=>pending.push({resolve,reject})),
 fetchAuditFunnelExplain:async()=>({}), fetchAuditIssues:async()=>[],
 fetchAuditCollectorStats:async()=>({available:true,requestCount:0}),
 fetchAuditToolboxTools:async()=>[],
};
globalThis.__auditMock=mock;
(async()=>{
 const built=await esbuild.build({entryPoints:[path.resolve(__dirname,'../src/pages/AuditPage.tsx')],bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',plugins:[{name:'boundary',setup(b){
  b.onResolve({filter:/.*/},a=>{
   if(a.kind==='entry-point')return;
   if(a.path==='react'||a.path==='react/jsx-runtime')return {path:a.path,external:true};
   return {path:a.path,namespace:'mock'};
  });
  b.onLoad({filter:/.*/,namespace:'mock'},a=>{
   if(a.path.endsWith('.css'))return {contents:'export default {}'};
   if(a.path.includes('PageHeader'))return {contents:`const React=require('react');module.exports=({actions})=>React.createElement('div',null,actions.map(a=>React.createElement('button',{key:a.label,onClick:a.onClick,disabled:a.disabled},a.label)));`};
   if(a.path.includes('LoadingIndicator'))return {contents:`const React=require('react');module.exports=({message})=>React.createElement('div',null,message);`};
   if(a.path.includes('Modal'))return {contents:'module.exports=()=>null;'};
   return {contents:'module.exports=globalThis.__auditMock;'};
  });
 }}]});
 const mod=new Module(path.resolve(__dirname,'audit-runtime.cjs'),module);mod.filename=path.resolve(__dirname,'audit-runtime.cjs');mod.paths=module.paths;mod._compile(built.outputFiles[0].text,mod.filename);
 const Page=mod.exports.default;
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const render=async()=>act(async()=>{root.render(React.createElement(Page));});
 const refresh=async()=>act(async()=>{[...host.querySelectorAll('button')].find(b=>/Refresh/.test(b.textContent)).click();});
 const settle=async(p,value=0)=>act(async()=>{p.resolve({totalEvents:value,stages:[]});});
 const fail=async p=>act(async()=>{p.reject(Error('504 Gateway Timeout'));});
 const unknown=()=>{assert.doesNotMatch(host.textContent,/No anomalies\.|Total Events/);assert.match(host.textContent,/unknown|not yet known/);};
 await render();await fail(pending.shift());unknown();
 await refresh();unknown();await settle(pending.shift());assert.match(host.textContent,/No anomalies\./);assert.match(host.textContent,/Total Events0/);
 await refresh();unknown();await fail(pending.shift());unknown();
 // An old success must not overwrite a newer session's failed read.
 await refresh();const old=pending.shift();token='session-b';await render();const current=pending.shift();await fail(current);await settle(old,999);unknown();assert.doesNotMatch(host.textContent,/999/);
 // Likewise an old failure cannot overwrite the newer successful zero result.
 await refresh();const oldFailure=pending.shift();token='session-c';await render();await settle(pending.shift());await fail(oldFailure);assert.match(host.textContent,/No anomalies\./);assert.doesNotMatch(host.textContent,/504 Gateway/);
 language='zh';await refresh();await fail(pending.shift());assert.match(host.textContent,/异常状态未知/);assert.doesNotMatch(host.textContent,/暂无异常问题/);
 await act(async()=>root.unmount());console.log('BUG-700 audit unavailable DOM: 6 scenarios passed');
})().catch(e=>{console.error(e);process.exitCode=1;});

// Real component lifecycle; only HTTP, session and dialog boundaries are isolated.
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const esbuild = require('esbuild');
const {JSDOM} = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', {url:'https://app.invalid/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,
  MutationObserver:dom.window.MutationObserver,IS_REACT_ACT_ENVIRONMENT:true});
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
const React = require('react');
const {createRoot} = require('react-dom/client');
const {configureStore} = require('@reduxjs/toolkit');
const act = React.act ?? require('react-dom/test-utils').act;
const rootDir = path.resolve(__dirname,'..');
const auth = (username='alice',token='synthetic')=>({auth:{token,user:{username,roles:['user']}}});
const store=configureStore({reducer:(state=auth(),action)=>action.type==='auth-test'?action.payload:state});
const group = (symbols=[])=>[{id:'1',name:'Favorites',items:symbols.map(symbol=>({id:symbol,groupId:'1',symbol,sortOrder:0})),sortOrder:0,groupType:'manual',strategyId:null}];
let reads=0,adds=[],published=[],toasts=0,readResult=group(),addResult=null;
globalThis.__watchButtonFixture={
  store,browserSession:{getGeneration:()=>0},
  useTranslation:()=>({t:(key)=>key}),
  fetchWatchlist:async()=>{reads++;return readResult;},
  addWatchlistItem:async(token,id,symbol)=>{adds.push({token,id,symbol});return addResult??group([symbol]);},
  addToast:()=>{toasts++;return {type:'toast'};},
  modal:({open,children})=>open?React.createElement('div',{role:'dialog'},children):null
};

(async()=>{
  const build=await esbuild.build({entryPoints:[process.env.WATCHLIST_COMPONENT_SOURCE||path.join(rootDir,'src/components/AddToWatchlistButton.tsx')],
    bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',external:['react','react/jsx-runtime','react-redux'],
    plugins:[{name:'boundaries',setup(b){
      b.onResolve({filter:/.*/},a=>{
        if(a.kind==='entry-point'||['react','react/jsx-runtime','react-redux'].includes(a.path))return;
        if(a.path.includes('useAuthenticatedScope'))return {path:path.join(rootDir,'src/hooks/useAuthenticatedScope.ts')};
        return {path:a.path,namespace:'fixture'};
      });
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path.endsWith('.css')?'module.exports={};':
        a.path.includes('/Modal')?'module.exports=globalThis.__watchButtonFixture.modal;':'module.exports=globalThis.__watchButtonFixture;'}));
    }}]});
  const loaded=new Module(path.join(rootDir,'tests/__watchlist_fixture.cjs'),module);
  loaded.filename=path.join(rootDir,'tests/__watchlist_fixture.cjs');loaded.paths=module.paths;
  loaded._compile(build.outputFiles[0].text,loaded.filename);const Button=loaded.exports.default;
  const node=document.createElement('div');document.body.appendChild(node);const root=createRoot(node);
  const render=props=>act(async()=>{root.render(React.createElement(Button,{onWatchlistChange:g=>published.push(g),...props}));await Promise.resolve();});
  const click=()=>act(async()=>{node.querySelector('button').click();await Promise.resolve();});
  const changeAuth=(username,token)=>act(async()=>{store.dispatch({type:'auth-test',payload:auth(username,token)});});

  await render({symbol:'AAPL',iconOnly:true,watchlistGroups:null});
  assert.equal(reads,0,'parent bootstrap owns the one page read; icon must not start a second one');
  assert.equal(node.querySelector('button').disabled,true);
  await render({symbol:'AAPL',iconOnly:true,watchlistGroups:group(['AAPL'])});
  assert.equal(node.querySelector('button').getAttribute('aria-pressed'),'true');
  await render({symbol:'MSFT',iconOnly:true,watchlistGroups:group(['AAPL'])});
  assert.equal(node.querySelector('button').disabled,false);
  await changeAuth('alice','rotated');assert.equal(reads,0);
  await render({symbol:'MSFT',iconOnly:true,watchlistGroups:group(['AAPL','MSFT'])});
  assert.equal(node.querySelector('button').disabled,true,'pushed addition updates the current symbol');
  await render({symbol:'MSFT',iconOnly:true,watchlistGroups:group(['AAPL'])});
  assert.equal(node.querySelector('button').disabled,false,'pushed removal clears watched state');
  await click();assert.equal(reads,0);assert.equal(adds.length,1);assert.equal(adds[0].token,'rotated');
  assert.equal(adds[0].symbol,'MSFT');assert.equal(published.length,1);
  await render({symbol:'MSFT',iconOnly:true,watchlistGroups:published[0]});await click();
  assert.equal(adds.length,1,'a watched symbol does not send another add');

  await render({symbol:'SPY',iconOnly:true,watchlistGroups:[]});await click();
  assert.match(node.textContent,/watchlistAction.noGroups/);assert.equal(reads,0);
  await act(async()=>root.unmount());
  const second=createRoot(node);
  const renderStandalone=()=>act(async()=>{second.render(React.createElement(Button,{symbol:'QQQ'}));await Promise.resolve();});
  await renderStandalone();assert.equal(reads,0,'standalone text button reads only after an explicit click');
  await click();assert.equal(reads,1);assert.equal(adds.length,2);assert.equal(adds[1].symbol,'QQQ');

  let resolveRead;readResult=new Promise(resolve=>{resolveRead=resolve;});
  await click();assert.equal(reads,2);await changeAuth('bob','other-user');
  await act(async()=>{resolveRead([{...group()[0],name:'OLD_PRIVATE_GROUP'}, {...group()[0],id:'2'}]);await Promise.resolve();});
  assert.equal(node.querySelector('[role="dialog"]'),null,'late previous-user groups cannot reopen a dialog');
  assert.doesNotMatch(node.textContent,/OLD_PRIVATE_GROUP/);
  await act(async()=>second.unmount());

  const third=createRoot(node);let resolveAdd;addResult=new Promise(resolve=>{resolveAdd=resolve;});
  const beforePublished=published.length,beforeToasts=toasts;
  await act(async()=>third.render(React.createElement(Button,{symbol:'IWM',iconOnly:true,watchlistGroups:group(),onWatchlistChange:g=>published.push(g)})));
  await click();await changeAuth('charlie','third-user');
  await act(async()=>{resolveAdd(group(['IWM']));await Promise.resolve();});
  assert.equal(published.length,beforePublished);assert.equal(toasts,beforeToasts,'old-user mutation completion is not shown to new user');
  await act(async()=>third.unmount());node.remove();dom.window.close();
  console.log('Watchlist button bootstrap, symbol changes, push, token rotation, mutation and owner-isolation checks passed');
})().catch(error=>{console.error(error);process.exitCode=1;});

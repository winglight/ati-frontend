// Real hooks/components with deterministic HTTP/WebSocket boundaries. No live service.
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const esbuild = require('esbuild');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', {url:'http://localhost/'});
Object.assign(globalThis, { window:dom.window, document:dom.window.document,
  HTMLElement:dom.window.HTMLElement, MutationObserver:dom.window.MutationObserver, IS_REACT_ACT_ENVIRONMENT:true });
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
const React = require('react');
const {createRoot} = require('react-dom/client');
const act = React.act ?? require('react-dom/test-utils').act;
const {Provider} = require('react-redux');
const {configureStore} = require('@reduxjs/toolkit');
const rootDir = path.resolve(__dirname,'..');
let generation=0, connections=0, disposals=0, deploymentReads=0, metricReads=0, diagnosticReads=0;
let chartWatchlistGroups=null,openWatchlist;
let sockets=[], pendingDeployments=null,exitReads=0,exitPending=null;
let accountConnections=0,riskConnections=0,marketConnections=0,watchlistReads=0,builtInReads=0,visibleGroups=[],brokerReads=0,watchlistFailure=false,watchlistPending=null;
class ReadClient {connect(){} disconnect(){} refreshSubscription(){}}
const versions=new WeakMap();
const noop=()=>{};
const t=(key)=>key;
const translation={t,i18n:{language:'en'}};
const leaf=({children})=>React.createElement('div',null,children);
const records=[{deploymentId:1,status:'running',packageName:'example',symbol:'TEST',name:'example',subscriptionBindings:[]}];
class OrdersClient { constructor(options){this.options=options;} connect(){connections++;} disconnect(){disposals++;} updateQuery(){} }
globalThis.__sessionMock={
  wt:key=>require('../src/i18n/locales/workbench.en.json')[key]??key,useWorkbenchLocale:()=>{},
  language:'en',resolvedLanguage:'en',
  fetchExitEngineSummary:async()=>{exitReads++;return exitPending??{items:[],logs:[],orders:[],intents:[],timestamp:null};},normalizeExitEngineSummary:x=>x,
  isAnonymousAccessAllowed:()=>false,licenseRealtimeRequested:()=>({type:'noop'}),
  BROKER_SWITCH_TOPICS:[],loadBrokerRuntime:()=>{brokerReads++;return {type:'noop'};},
  browserSession:{getGeneration:()=>generation},
  useCopilotAvailability:()=>false,
  useOrderDeploymentNames:()=>({}),
  ordersRealtime:OrdersClient,
  isCloudAdminRuntimeLease:()=>false,
  useNavigate:()=>noop,
  Link:leaf,
  resolveSpecStrategyAlert:()=>null,specSubscriptionHealth:()=>[],
  useTranslation:()=>translation,
  fetchSpecDeployments:async(token)=>{assert.ok(token);deploymentReads++;if(pendingDeployments)return pendingDeployments;return records;},
  fetchSpecDeploymentDailyMetrics:async(token,ids)=>{assert.ok(token);metricReads++;return ids.map(deploymentId=>({deploymentId,dailyPnl:1,dailyTrades:1}));},
  mapSpecDeploymentSummary:x=>x,
  dailyMetricsIssueCodes:quality=>(quality?.issues??[]).map(issue=>issue.code),
  startSpecDeployment:()=>{throw Error('no mutations');}, stopSpecDeployment:()=>{throw Error('no mutations');},
  SpecApiError:class extends Error {},
  subscribeWebSocket:options=>{const subscription={options,send:()=>true,dispose:()=>{subscription.disposed=true;}};sockets.push(subscription);return subscription;},
  today:()=> '2026-01-01',performanceRange:()=>({endTime:new Date(Date.now()+86400000).toISOString()}),
  describeExitSignalObservation:()=>'',instrumentDisplayLabel:(x)=>x||'TEST',
  fetchGlobalHaltDiagnostics:async()=>{diagnosticReads++;return {halt_active:false};},storedHaltState:()=> 'inactive',
  fetchRiskRules:async()=>[],
  buildGlobalHaltLocalizedContent:()=>null,
  getWatchlistVersion:groups=>versions.get(groups),
  mapWatchlistGroups:payload=>{const groups=payload.groups;versions.set(groups,payload.watchlistVersion);return groups;},
  positions:props=>{if(props.watchlistOnly)chartWatchlistGroups=props.watchlistGroups;return null;},
  chartWatchlist:props=>{visibleGroups=props.groups;openWatchlist=props.onManage;return null;},
  leaf,
  marketPanel:props=>{chartWatchlistGroups=props.watchlistGroups;return null;},
  AccountRealtimeClient:class extends ReadClient {connect(){accountConnections++;}},
  RiskRealtimeClient:class extends ReadClient {connect(){riskConnections++;}},
  MarketRealtimeClient:class extends ReadClient {connect(){marketConnections++;}},
  resolveAggregationWindow:()=>({intervalSeconds:60}),resolveInitialBarLoadPlan:()=>({durationSeconds:3600,targetBars:60,visibleBars:40}),
  fetchBuiltInIndicators:async()=>{builtInReads++;return {};},fetchWatchlist:async()=>{watchlistReads++;if(watchlistFailure)throw Error('offline');if(watchlistPending)return watchlistPending;return [];},
  WatchlistApiError:class extends Error {},setBuiltinIndicatorSnapshot:()=>({type:'noop'}),
  setOrderPanelFilters:()=>({type:'noop'}),fetchOrders:()=>({type:'noop'}),
  resetMarketHistory:()=>({type:'noop'}),fetchMarketSnapshot:()=>({type:'noop'})
};
async function load(entry){
 const result=await esbuild.build({entryPoints:[path.join(rootDir, entry)],bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',define:{'import.meta.env.VITE_BROKER_ADAPTER_SWITCH_UI_ENABLED':'"true"'},
  external:['react','react/jsx-runtime','react-redux','clsx'],plugins:[{name:'boundaries',setup(build){
   build.onResolve({filter:/.*/},args=>{
    if(['react','react/jsx-runtime','react-redux','clsx'].includes(args.path))return {path:args.path,external:true};
    if(args.kind==='entry-point')return;
    if(args.path==='@utils/timezone')return {path:path.join(rootDir,'src/utils/timezone.ts')};
    if(args.path.includes('strategyCardMetrics'))return {path:path.join(rootDir,'src/features/dashboard/strategyCardMetrics.ts')};
    if(args.path==='@services/tradingSnapshots')return {path:path.join(rootDir,'src/services/tradingSnapshots.ts')};
    if(args.path==='./sessionCache')return {path:path.join(rootDir,'src/services/sessionCache.ts')};
    if(args.path.includes('dashboardExitTargets'))return {path:path.join(rootDir,'src/pages/dashboardExitTargets.ts')};
    if(args.path.includes('useAuthenticatedScope'))return {path:path.join(rootDir,'src/hooks/useAuthenticatedScope.ts')};
    if(args.path.endsWith('/useWatchlistRealtime'))return {path:path.join(rootDir,'src/hooks/useWatchlistRealtime.ts')};
    if(args.path==='@services/watchlistRealtime')return {path:path.join(rootDir,'src/services/watchlistRealtime.ts')};
    if(args.path.endsWith('/useOrdersRealtime'))return {path:path.join(rootDir,'src/hooks/useOrdersRealtime.ts')};
    if(args.path==='@store/hooks')return {path:path.join(rootDir,'src/store/hooks.ts')};
    return {path:args.path,namespace:'mock'};
   });
   build.onLoad({filter:/.*/,namespace:'mock'},({path:p})=>{
    if(/Copilot(Dock|Panel)$/.test(p))return {contents:'module.exports = globalThis.__sessionMock.leaf; module.exports.CopilotConversation = globalThis.__sessionMock.leaf;'};
    if(p.endsWith('.css'))return {contents:'module.exports = {};'};
    if(p.includes('ordersRealtime'))return {contents:'module.exports = globalThis.__sessionMock.ordersRealtime;'};
    if(p.includes('WatchlistChartTabs'))return {contents:'module.exports = globalThis.__sessionMock.chartWatchlist;'};
    if(p.includes('WorkspacePageContext'))return {contents:'module.exports = {useWorkspacePage: () => ({copilotEnabled:false,copilotOpen:false,setCopilotOpen:()=>{}}),useWorkspacePageHeader:()=>{}};'};
    if(p.includes('MarketMonitorPanel'))return {contents:'module.exports = globalThis.__sessionMock.marketPanel;'};
    if(p.includes('PositionsPanel'))return {contents:'module.exports = globalThis.__sessionMock.positions;'};
    if(p.startsWith('@components/')||p.includes('PanelCard')||p.includes('Boundary')||p.includes('Modal')||p.includes('/components/')||p.includes('/workbench/'))return {contents:'module.exports = globalThis.__sessionMock.leaf;'};
    return {contents:'module.exports = globalThis.__sessionMock;'};
   });
  }}]});
 const m=new Module(path.join(rootDir,'tests/__fixture.cjs'),module);m.filename=path.join(rootDir,'tests/__fixture.cjs');m.paths=module.paths;m._compile(result.outputFiles[0].text,m.filename);return m.exports;
}
const state=(token='a',username='alice',roles=['user'])=>({auth:{token,consentStatus:'accepted',user:username?{username,roles}:null},orders:{status:'succeeded'},license:{snapshot:null}});
const store=configureStore({reducer:(s=state(),a)=>a.type==='state'?a.payload:s});
async function update(next){await act(async()=>{store.dispatch({type:'state',payload:next});await Promise.resolve();});}
async function render(Component){const node=document.createElement('div');document.body.appendChild(node);const root=createRoot(node);await act(async()=>root.render(React.createElement(Provider,{store},React.createElement(Component))));return {root,node,close:()=>act(async()=>{root.unmount();node.remove();})};}
(async()=>{
 const {useAuthenticatedScope}=await load('src/hooks/useAuthenticatedScope.ts');
 let scope;
 function Probe(){scope=useAuthenticatedScope();return null;}
 const probe=await render(Probe);const old=scope,oldProvider=scope.getToken;
 await update(state('b'));assert.equal(scope.scopeKey,old.scopeKey);assert.equal(scope.getToken,oldProvider);assert.equal(oldProvider(),'b');
 await update(state('c','bob'));assert.notEqual(scope.scopeKey,old.scopeKey);assert.equal(oldProvider(),null);
 const bob=scope;await update(state('d','bob',['admin']));assert.notEqual(scope.scopeKey,bob.scopeKey);assert.equal(bob.getToken(),null);
 const roleScope=scope;generation++;await update(state('e','bob',['admin']));assert.notEqual(scope.scopeKey,roleScope.scopeKey);
 await update(state(null,null));assert.equal(scope.scopeKey,null);assert.equal(scope.getToken(),null);await probe.close();
 await update(state());const useOrders= (await load('src/hooks/useOrdersRealtime.ts')).default;
 function Orders(){useOrders();return null;}
 const orders=await render(Orders);assert.equal(connections,1);await update(state('rotated'));assert.equal(connections,1);assert.equal(disposals,0);
 await update(state('other','bob'));assert.equal(connections,2);assert.equal(disposals,1);await orders.close();assert.equal(disposals,2);
 await update(state());const Spec=(await load('src/features/dashboard/components/SpecStrategiesPanel.tsx')).default;
 const spec=await render(Spec);assert.equal(deploymentReads,1);assert.equal(metricReads,1);assert.equal(sockets.length,1);
 await act(async()=>sockets[0].options.onOpen());
 await update(state('rotated'));assert.equal(deploymentReads,1);assert.equal(metricReads,1);assert.equal(sockets.length,1);
 await act(async()=>sockets[0].options.onMessage(JSON.stringify({type:'event',event:'strategy_spec.metrics',payload:{deploymentId:1,tradingDate:'2026-01-01',dailyPnl:42,dailyTrades:2,updatedAt:'2026-01-01T12:00:00Z'}})));
 assert.equal(deploymentReads,1);assert.equal(metricReads,1);assert.match(spec.node.textContent,/spec_panel.metrics.daily_trades2/);
 await act(async()=>{sockets[0].options.onOpen();await Promise.resolve();});assert.equal(deploymentReads,2);assert.equal(metricReads,2);
 await update(state('other','bob'));assert.equal(deploymentReads,3);assert.equal(sockets.length,2);assert.equal(sockets[0].disposed,true);
 await spec.close();assert.equal(sockets[1].disposed,true);
 // A same-user snapshot started before a push cannot roll back that pushed deployment.
 let resolveSnapshot;pendingDeployments=new Promise(resolve=>{resolveSnapshot=resolve;});generation++;await update(state());
 const racingSpec=await render(Spec);const racingSocket=sockets[sockets.length-1];
 await act(async()=>racingSocket.options.onMessage(JSON.stringify({type:'event',event:'strategy_spec.runtime',payload:{deployment:{...records[0],packageName:'PUSHED_RUNTIME',name:'PUSHED_RUNTIME'}}})));
 await act(async()=>{resolveSnapshot(records);await Promise.resolve();});assert.match(racingSpec.node.textContent,/PUSHED_RUNTIME/);
 await racingSpec.close();pendingDeployments=null;
 // Reconnect B supersedes A, including stale A rejection; subscription-status
 // logs received during B must also survive B's slower initial snapshot.
 let rejectA,resolveB;pendingDeployments=new Promise((_,reject)=>{rejectA=reject;});generation++;await update(state());
 const overlapping=await render(Spec);const overlapSocket=sockets[sockets.length-1];await act(async()=>overlapSocket.options.onOpen());
 pendingDeployments=new Promise(resolve=>{resolveB=resolve;});await act(async()=>overlapSocket.options.onOpen());
 await act(async()=>overlapSocket.options.onMessage(JSON.stringify({type:'event',event:'strategy_spec.subscription_status',payload:{deploymentId:1,runtimeLogGroups:{risk:[{payload:{status:'PUSH_LOG'},occurredAt:'2026-01-01T12:00:00Z'}]}}})));
 await act(async()=>{resolveB([{...records[0],packageName:'LATEST_REQUEST',runtimeLogGroups:{risk:[{payload:{status:'OLD_LOG'}}]}}]);await Promise.resolve();});
 assert.match(overlapping.node.textContent,/LATEST_REQUEST/);assert.match(overlapping.node.textContent,/PUSH_LOG/);assert.doesNotMatch(overlapping.node.textContent,/OLD_LOG/);
 await act(async()=>{rejectA(Error('OBSOLETE_REQUEST_ERROR'));await Promise.resolve();});assert.doesNotMatch(overlapping.node.textContent,/OBSOLETE_REQUEST_ERROR/);await overlapping.close();pendingDeployments=null;
 // A late response from the previous user cannot repopulate the new scope.
 let resolveOld;pendingDeployments=new Promise(resolve=>{resolveOld=resolve;});generation++;await update(state('one','alice'));
 const delayed=await render(Spec);pendingDeployments=null;await update(state('two','bob'));
 await act(async()=>{resolveOld([{...records[0],deploymentId:99,packageName:'OLD_PRIVATE',name:'OLD_PRIVATE'}]);await Promise.resolve();});
 assert.doesNotMatch(delayed.node.textContent,/OLD_PRIVATE/);await delayed.close();
 await update(state());const Banner=(await load('src/features/dashboard/components/GlobalHaltBanner.tsx')).default;
 function Halt(){const token=require('react-redux').useSelector(s=>s.auth.token);const {scopeKey,getToken}=useAuthenticatedScope();return React.createElement(Banner,{token,sessionScope:scopeKey,tokenProvider:getToken,brokerAccountId:'example-scope',revision:''});}
 const halt=await render(Halt);const haltSocket=sockets.at(-1);await update(state('rotated'));
 assert.equal(sockets.at(-1),haltSocket);assert.equal(diagnosticReads,0);
 await act(async()=>haltSocket.options.onMessage(JSON.stringify({type:'event',event:'risk.global_halt.example-scope',payload:{unavailable:true}})));
 assert.match(halt.node.textContent,/dashboard.risk.status_unavailable/);
 await halt.close();assert(haltSocket.disposed);
 // Legacy props-only consumers must not require a Redux Provider.
 const standaloneNode=document.createElement('div');document.body.appendChild(standaloneNode);const standaloneRoot=createRoot(standaloneNode);const beforeStandalone=sockets.length;
 await act(async()=>standaloneRoot.render(React.createElement(Banner,{token:'legacy',brokerAccountId:'example-scope',revision:''})));
 assert.equal(sockets.length,beforeStandalone+1);assert.equal(diagnosticReads,0);await act(async()=>{standaloneRoot.unmount();standaloneNode.remove();});
 const Dashboard=(await load('src/pages/DashboardPage.tsx')).default;
 const dashboardState=(token='a',username='alice')=>({...state(token,username),
  system:{info:{}},account:{summary:{},positions:[],summariesByAccount:{},positionsByAccount:{},selectedAccountId:null,status:'succeeded'},
  brokerRuntime:{profiles:[],activeProfileId:null},orders:{status:'succeeded',items:[],page:1},risk:{rules:[]},
  market:{symbols:[{symbol:'TEST'}],selectedSymbol:'TEST',timeframes:[{value:'1m'}],selectedTimeframe:'1m',status:'succeeded',history:{},subscription:{status:'ready'}},
  notifications:{items:[]},monitor:{active:true}});
 await update(dashboardState());const dashboard=await render(Dashboard);
 const baseline=[accountConnections,riskConnections,marketConnections,watchlistReads,builtInReads];
 assert.deepEqual(baseline,[1,1,1,1,1]);
 await update(dashboardState('rotated'));assert.deepEqual([accountConnections,riskConnections,marketConnections,watchlistReads,builtInReads],baseline);
 await update(dashboardState('rotated-again'));assert.deepEqual([accountConnections,riskConnections,marketConnections,watchlistReads,builtInReads],baseline);
 await update(dashboardState('new-user','bob'));assert.deepEqual([accountConnections,riskConnections,marketConnections,watchlistReads,builtInReads],[2,2,2,2,2]);
 const watchSocket=sockets[sockets.length-1];
 await act(async()=>{watchSocket.options.onOpen();watchSocket.options.onMessage(JSON.stringify({type:'event',event:'watchlist.changed',payload:{groups:[{name:'PUSHED',items:[]}],watchlistVersion:{epoch:'test',sequence:2}}}));});
 assert.equal(watchlistReads,2,'pushed watchlist is merged, not refetched');
 assert.equal(visibleGroups[0].name,'PUSHED');
 await act(async()=>watchSocket.options.onMessage(JSON.stringify({type:'event',event:'watchlist.changed',payload:{groups:[{name:'STALE',items:[]}],watchlistVersion:{epoch:'test',sequence:1}}})));
 assert.equal(visibleGroups[0].name,'PUSHED');
 await act(async()=>openWatchlist());
 assert.equal(chartWatchlistGroups,visibleGroups,'the watchlist editor shares the bootstrap/pushed snapshot');
 const changedSymbol=dashboardState('new-user','bob');changedSymbol.market.selectedSymbol='MSFT';await update(changedSymbol);
 assert.equal(watchlistReads,2,'selecting a chart symbol does not reread the watchlist');
 assert.equal(chartWatchlistGroups,visibleGroups);
 await dashboard.close();
 watchlistFailure=true;await update(dashboardState());const failed=await render(Dashboard);const failedReads=watchlistReads;
 await act(async()=>{await Promise.resolve();await Promise.resolve();});assert.equal(watchlistReads,failedReads,'failed bootstrap must not form a retry-effect polling loop');
 const recoverySocket=sockets[sockets.length-1];await act(async()=>{recoverySocket.options.onOpen();recoverySocket.options.onMessage(JSON.stringify({type:'event',event:'watchlist.changed',payload:{groups:[{name:'RECOVERED',items:[]}],watchlistVersion:{epoch:'recovered',sequence:1}}}));});
 assert.equal(visibleGroups[0].name,'RECOVERED');assert.equal(watchlistReads,failedReads);await failed.close();watchlistFailure=false;
 let resolveWatchlist;watchlistPending=new Promise(resolve=>{resolveWatchlist=resolve;});await update(dashboardState());const late=await render(Dashboard);
 const latestSocket=sockets[sockets.length-1];await act(async()=>{latestSocket.options.onOpen();latestSocket.options.onMessage(JSON.stringify({type:'event',event:'watchlist.changed',payload:{groups:[{name:'LATEST',items:[]}],watchlistVersion:{epoch:'latest',sequence:3}}}));});
 await act(async()=>{resolveWatchlist([{name:'OLD_HTTP',items:[]}]);await Promise.resolve();});assert.equal(visibleGroups[0].name,'LATEST');await late.close();watchlistPending=null;
 await update(state());const Bootstrap=(await load('src/components/AppRealtimeBootstrap.tsx')).default;
 const startSockets=sockets.length;const boot=await render(Bootstrap);assert.equal(sockets.length,startSockets+1);
 const bootSocket=sockets[sockets.length-1];await act(async()=>bootSocket.options.onOpen());assert.equal(brokerReads,1);
 await update(state('renewed'));assert.equal(sockets.length,startSockets+1);assert.equal(brokerReads,1);
 await act(async()=>bootSocket.options.onOpen());assert.equal(brokerReads,2,'real reconnect preserves adapter recovery');
 await update(state('newuser','bob'));assert.equal(bootSocket.disposed,true);assert.equal(sockets.length,startSockets+2);
 await boot.close();
 const Exit=(await load('src/features/dashboard/components/ExitEngineCompactPanel.tsx')).default;
 function ExitProbe(){const {scopeKey,getToken}=useAuthenticatedScope();const token=require('react-redux').useSelector(s=>s.auth.token);return React.createElement(Exit,{token,sessionScope:scopeKey,tokenProvider:getToken,onOpenDetails:noop});}
 await update(state());const exit=await render(ExitProbe);const exitSocket=sockets[sockets.length-1];assert.equal(exitReads,0);await act(async()=>exitSocket.options.onOpen());
 await update(state('renewed'));assert.equal(exitReads,0);assert.equal(sockets[sockets.length-1],exitSocket);
 const clickRefresh=async()=>act(async()=>{[...exit.node.querySelectorAll('button')].find(b=>b.textContent==='Refresh').dispatchEvent(new window.MouseEvent('click',{bubbles:true}));await Promise.resolve();});
 const pushedExit={items:[{symbol:'TEST',settings:{},runtime:{stop_loss_price:10,take_profit_price:20,atr_value:1},stats:{}}],logs:[],orders:[],intents:[],timestamp:'2026-01-01T12:00:00Z'};
 await act(async()=>exitSocket.options.onMessage(JSON.stringify({type:'event',event:'risk.exit.summary',payload:pushedExit})));assert.match(exit.node.textContent,/10.00/);assert.equal(exitReads,0);
 await act(async()=>exitSocket.options.onOpen());assert.equal(exitReads,0);
 let resolveExit;exitPending=new Promise(resolve=>{resolveExit=resolve;});await clickRefresh();assert.equal(exitReads,1);
 await act(async()=>exitSocket.options.onMessage(JSON.stringify({type:'event',event:'risk.exit.summary',payload:{...pushedExit,items:[{...pushedExit.items[0],runtime:{...pushedExit.items[0].runtime,stop_loss_price:12}}]}})));
 await act(async()=>{resolveExit({items:[],logs:[],orders:[],intents:[],timestamp:null});await Promise.resolve();});assert.match(exit.node.textContent,/12.00/);
 exitPending=null;await update(state('other','bob'));assert.equal(exitSocket.disposed,true);assert.equal(exitReads,1);
 await clickRefresh();assert.equal(exitReads,2,'manual refresh remains one authorized read');
 let resolveOldExit;exitPending=new Promise(resolve=>{resolveOldExit=resolve;});await clickRefresh();exitPending=null;
 await update(state('next','charlie'));await act(async()=>{resolveOldExit({...pushedExit,items:[{...pushedExit.items[0],runtime:{...pushedExit.items[0].runtime,stop_loss_price:99}}]});await Promise.resolve();});assert.doesNotMatch(exit.node.textContent,/99.00/);
 let rejectOldExit;exitPending=new Promise((_,reject)=>{rejectOldExit=reject;});await clickRefresh();exitPending=null;
 await update(state('next-again','dana'));await act(async()=>{rejectOldExit(Error('STALE_EXIT_ERROR'));await Promise.resolve();});assert.doesNotMatch(exit.node.textContent,/STALE_EXIT_ERROR/);await exit.close();
 const exitNode=document.createElement('div');document.body.appendChild(exitNode);const exitRoot=createRoot(exitNode);await act(async()=>exitRoot.render(React.createElement(Exit,{token:'legacy',onOpenDetails:noop})));await act(async()=>{exitRoot.unmount();exitNode.remove();});
 console.log('Session subscription DOM: PASS (rotation, scope isolation, logout, reconnect, pushed metrics, late responses, halt event)');
})().catch(error=>{console.error(error);process.exitCode=1;setTimeout(()=>process.exit(1),100).unref();}).finally(()=>dom.window.close());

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
let summaryReads=0, summaryAborts=0, repairReads=[],feedSockets=[],summaryOptions=[];
let generation=0, connections=0, disposals=0, deploymentReads=0, metricReads=0, diagnosticReads=0;
let sockets=[], pendingDeployments=null;
let accountConnections=0,riskConnections=0,marketConnections=0,watchlistReads=0,builtInReads=0,visibleGroups=[],brokerReads=0,watchlistFailure=false,watchlistPending=null;
class ReadClient {connect(){} disconnect(){} refreshSubscription(){}}
const versions=new WeakMap();
const emptyScreeners=()=>({realtime:{needsSnapshot:false},status:'succeeded',dashboardRecovery:{},itemsById:{},order:[]});
const received=[];
const task=()=>Object.assign(Promise.resolve(),{abort:()=>{summaryAborts++;}});
const noop=()=>{};
const t=(key)=>key;
const translation={t,i18n:{language:'en'}};
const leaf=({children})=>React.createElement('div',null,children);
const records=[{deploymentId:1,status:'running',packageName:'example',symbol:'TEST',name:'example',subscriptionBindings:[]}];
class OrdersClient { constructor(options){this.options=options;} connect(){connections++;} disconnect(){disposals++;} updateQuery(){} }
globalThis.__sessionMock={
  wt:key=>require('../src/i18n/locales/workbench.en.json')[key]??key,useWorkbenchLocale:()=>{},
  loadScreenerSummaries:options=>()=>{summaryReads++;summaryOptions.push(options);return task();},
  loadScreenerDashboard:id=>()=>{repairReads.push(id);return task();},
  screenersScopeReset:()=>({type:'scopeReset'}),screenersSnapshotRequested:()=>({type:'snapshotRequested'}),
  screenersRealtimeConnectionChanged:()=>({type:'noop'}),screenersRealtimeUnavailable:()=>({type:'noop'}),screenersRealtimeEnvelopeReceived:payload=>{received.push(payload);return {type:'noop'};},
  subscribeScreenersRealtime:options=>{const s={options,dispose:()=>{s.disposed=true;}};feedSockets.push(s);return s;},
  isAnonymousAccessAllowed:()=>false,licenseRealtimeRequested:()=>({type:'noop'}),
  BROKER_SWITCH_TOPICS:[],loadBrokerRuntime:()=>{brokerReads++;return {type:'noop'};},
  browserSession:{getGeneration:()=>generation},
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
  buildGlobalHaltLocalizedContent:()=>null,
  getWatchlistVersion:groups=>versions.get(groups),
  mapWatchlistGroups:payload=>{const groups=payload.groups;versions.set(groups,payload.watchlistVersion);return groups;},
  positions:()=>null,chartWatchlist:props=>{visibleGroups=props.groups;return null;},
  leaf,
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
    if(args.path.includes('useAuthenticatedScope'))return {path:path.join(rootDir,'src/hooks/useAuthenticatedScope.ts')};
    if(args.path.endsWith('/useWatchlistRealtime'))return {path:path.join(rootDir,'src/hooks/useWatchlistRealtime.ts')};
    if(args.path==='@services/watchlistRealtime')return {path:path.join(rootDir,'src/services/watchlistRealtime.ts')};
    if(args.path.endsWith('/useOrdersRealtime'))return {path:path.join(rootDir,'src/hooks/useOrdersRealtime.ts')};
    if(args.path==='@store/hooks')return {path:path.join(rootDir,'src/store/hooks.ts')};
    return {path:args.path,namespace:'mock'};
   });
   build.onLoad({filter:/.*/,namespace:'mock'},({path:p})=>{
    if(p.endsWith('.css'))return {contents:'module.exports = {};'};
    if(p.includes('ordersRealtime'))return {contents:'module.exports = globalThis.__sessionMock.ordersRealtime;'};
    if(p.includes('WatchlistChartTabs'))return {contents:'module.exports = globalThis.__sessionMock.chartWatchlist;'};
    if(p.includes('PositionsPanel'))return {contents:'module.exports = globalThis.__sessionMock.positions;'};
    if(p.startsWith('@components/')||p.includes('PanelCard')||p.includes('Boundary')||p.includes('Modal')||p.includes('/components/')||p.includes('/workbench/'))return {contents:'module.exports = globalThis.__sessionMock.leaf;'};
    return {contents:'module.exports = globalThis.__sessionMock;'};
   });
  }}]});
 const m=new Module(path.join(rootDir,'tests/__fixture.cjs'),module);m.filename=path.join(rootDir,'tests/__fixture.cjs');m.paths=module.paths;m._compile(result.outputFiles[0].text,m.filename);return m.exports;
}
const base = () => ({auth:{token:'fixture',user:{username:'alice',roles:['user']},consentStatus:'accepted'},screeners:emptyScreeners()});
const store=configureStore({reducer:(s=base(),a)=>a.type==='state'?a.payload:a.type==='scopeReset'?{...s,screeners:emptyScreeners()}:s});
(async()=>{
 const {useScreenersFeed}=await load('src/features/screeners/hooks/useScreenersFeed.ts');
 function Probe({selected}) {useScreenersFeed({definitionsOnly:true,selectedId:selected});return null;}
 const node=document.createElement('div');document.body.appendChild(node);const root=createRoot(node);
 const render=selected=>act(async()=>root.render(React.createElement(Provider,{store},React.createElement(Probe,{selected}))));
 await render(null);
 assert.deepEqual(summaryOptions,[{definitionsOnly:true}]);
 assert.equal(feedSockets.length,1,'empty list still receives new-definition preview events');
 await act(async()=>feedSockets[0].options.onEnvelope({event:'screener.preview.event',sequence:1,payload:{runId:'new-run',eventType:'screener.preview.completed'}}));
 assert.equal(received.at(-1).payload.runId,'new-run');
 await act(async()=>{feedSockets[0].options.onConnectionChange(true);feedSockets[0].options.onConnectionChange(true);});
 assert.deepEqual(summaryOptions.at(-1),{definitionsOnly:true},'empty reconnect never regresses to aggregate summary');
 const state={...base(),screeners:{...emptyScreeners(),order:['first','hidden'],itemsById:{first:{definition:{id:'first'}},hidden:{definition:{id:'hidden'}}}}};
 await act(async()=>store.dispatch({type:'state',payload:state}));
 const socket=feedSockets.at(-1);
 const before=received.length;
 await act(async()=>socket.options.onEnvelope({event:'screener.runtime.event',sequence:2,payload:{screenerId:'hidden',eventType:'screener.dashboard.snapshot',sequence:900}}));
 assert.equal(received.length,before,'per-instance snapshot sequence is not global');
 await act(async()=>socket.options.onEnvelope({event:'screener.runtime.summary',sequence:2,payload:{screenerId:'hidden',state:'RUNNING'}}));
 assert.equal(received.at(-1).sequence,2);
 assert.equal(received.at(-1).payload.screenerId,undefined,'hidden content is not stored');
 await act(async()=>socket.options.onEnvelope({event:'screener.runtime.summary',sequence:3,payload:{screenerId:'first',state:'PAUSED'}}));
 assert.equal(received.at(-1).payload.state,'PAUSED');
 await act(async()=>{socket.options.onConnectionChange(true);socket.options.onConnectionChange(true);});
 assert.equal(repairReads.at(-1),'first','selected-only reconnect repair');
 await render('hidden');
 assert.equal(feedSockets.at(-1),socket,'switching selection reuses the authenticated stream');
 await act(async()=>socket.options.onEnvelope({event:'screener.runtime.summary',sequence:4,payload:{screenerId:'first',state:'RUNNING'}}));
 assert.equal(received.at(-1).sequence,4);
 assert.equal(received.at(-1).payload.state,undefined,'the old selection contributes only sequence metadata');
 await act(async()=>socket.options.onEnvelope({event:'screener.runtime.summary',sequence:5,payload:{screenerId:'hidden',state:'PAUSED'}}));
 assert.equal(received.at(-1).payload.state,'PAUSED');
 const latest=feedSockets.at(-1);await act(async()=>root.unmount());assert(latest.disposed);assert(summaryAborts>0);
 node.remove();console.log('BUG646 selected feed: preview, scoped/global sequence, hidden filtering, reconnect and cancellation passed');
})().catch(error=>{console.error(error);process.exitCode=1;});

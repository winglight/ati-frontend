// Synthetic UI fixtures. No connection to a real broker or account.
const now = '2026-11-06T15:12:00Z';
const deployments = [
  {deploymentId: 1, packageId: 1, versionId: 1, packageKey: 'test-trend', packageName: 'TrendTracker · 测试', status: 'running', symbol: 'MNQ', symbolOverride:'MNQ', deploymentVersion:1, versionNo:1, versionLabel:'v2.1', runtimeProfileKey:'test', subscriptionBindings:[{symbol:'MNQ',timeframe:'5m',stream:'bars'}], runtimeState:{}, compatibilitySnapshot:{},deploymentValidation:{},lastHeartbeatAt:now},
  {deploymentId: 2, packageId: 2, versionId: 2, packageKey: 'test-opening', packageName: 'Opening Range · 测试', status: 'running', symbol: 'MES',symbolOverride:'MES',deploymentVersion:1,versionNo:1,versionLabel:'v1.4', runtimeProfileKey:'test',subscriptionBindings:[{symbol:'MES',timeframe:'5m',stream:'bars'}],runtimeState:{},compatibilitySnapshot:{},deploymentValidation:{},lastHeartbeatAt:now},
  {deploymentId: 3, packageId: 3, versionId: 3, packageKey: 'test-mean', packageName: 'Mean Reversion · 测试', status: 'stopped', symbol:'M2K',symbolOverride:'M2K',deploymentVersion:1,versionNo:1,versionLabel:'v1',runtimeProfileKey:'test',subscriptionBindings:[],runtimeState:{},compatibilitySnapshot:{},deploymentValidation:{}}
];
// A long real-world strategy list must scroll within the rail, not stretch the page.
for (let id=4;id<=12;id++) deployments.push({...deployments[2],deploymentId:id,packageId:id,versionId:id,packageKey:`qa-extra-${id}`,packageName:`额外策略 ${id} · 测试`});
const account={account:'QA-PAPER',currency:'USD',updated_at:now,fields:{},metrics:{NetLiquidation:10284,TotalCashValue:10187.5,AvailableFunds:8012,InitMarginReq:2272,FullInitMarginReq:0,RealizedPnLToday:187.5,DailyPnL:284,RealizedPnL:187.5,UnrealizedPnL:96.5}};
const positions={account:'QA-PAPER',currency:'USD',updated_at:now,count:2,positions:[{account:'QA-PAPER',contract_id:1,symbol:'MNQ',sec_type:'FUT',local_symbol:'MNQZ6',exchange:'CME',currency:'USD',position:1,avg_cost:28417.5,market_price:28443.25,unrealized_pnl:51.5,multiplier:2},{account:'QA-PAPER',contract_id:2,symbol:'MES',sec_type:'FUT',local_symbol:'MESZ6',exchange:'CME',currency:'USD',position:2,avg_cost:5912.25,market_price:5916.75,unrealized_pnl:45,multiplier:5}]};
const orders=[{id:11,adapter_id:'test',symbol:'MNQ',side:'BUY',status:'Filled',quantity:1,filled_quantity:1,order_type:'LMT',price:28417.5,avg_fill_price:28417.5,commission:1.22,pnl:51.5,source:'strategy',position_effect:'close',exit_reason_semantic:'take_profit',strategy_name:'TrendTracker · 测试',deployment_id:1,created_at:now,updated_at:now,executed_at:now,notes:'合成测试订单',raw_payload:{fixture:true}}, {id:12,adapter_id:'test',symbol:'MES',side:'SELL',status:'Submitted',quantity:2,filled_quantity:0,order_type:'STP',stop_price:5905.75,source:'risk',created_at:now,updated_at:now}];
const groups={subscription:[],processing:[],signal:[{id:1,eventType:'signal',eventName:'HOLD',severity:'info',occurredAt:now,payload:{reason:'按策略规则管理现有持仓',action:'HOLD'}}],risk:[],order:[]};
const performance={scope:'deployment',netPnl:84.5,realizedPnl:85.72,unrealizedPnl:51.5,commission:1.22,tradeCount:2,filledOrderCount:3,openPositionGroupCount:1,closedPositionGroupCount:2,quality:{status:'AVAILABLE'},byDay:[{date:'2026-11-06',netPnl:84.5,tradeCount:2}],recentOrders:[],positionGroups:[{positionGroupId:1,symbol:'MNQ',status:'open',netQuantity:1}],ordersTotal:0};
const bars=Array.from({length:120},(_,i)=>({timestamp:new Date(Date.parse(now)-(119-i)*300000).toISOString(),open:28400+Math.sin(i/10)*25+i*.3,close:28402+Math.sin(i/10)*25+i*.3,high:28405+Math.sin(i/10)*25+i*.3,low:28395+Math.sin(i/10)*25+i*.3,volume:20+i}));
function response(path, query){
 const p=path.replace(/^\/api(?=\/)/,'');
 if(p==='/auth/refresh'){const payload=Buffer.from(JSON.stringify({sub:'workbench-test',roles:['admin'],exp:4102444800})).toString('base64url');return {access_token:`e30.${payload}.test`,expires_in:3600};}
 if(p==='/license/eula/current')return {accepted:true,version:'qa-v1',title:'Test',content:'Test'};
 if(p==='/runtime/broker-adapter-types')return [];
 if(p==='/runtime/broker-accounts')return {profiles:[],active_profile_id:null};
 if(p==='/runtime/broker-adapters')return {profiles:[{profile_id:'fixture-profile',display_name:'模拟账户 · 测试',current_broker_account_id:'fixture-broker-account',adapter_type:'sim',environment:'SIMULATED',active:true,enabled:true,installed:true,configured:true}],active_profile_id:'fixture-profile',gate_active:false};
 if(p==='/auth/me')return {username:'workbench-test',roles:['admin'],expires_at:'2099-01-01T00:00:00Z'};
 if(p.startsWith('/account/summary'))return account;
 if(p.startsWith('/account/positions'))return positions;
 if(p.startsWith('/account/')&&!p.includes('watchlist'))return {items:[],status:'subscribed'};
 if(p==='/specs/runtime/events')return {items:[{id:1,deploymentId:1,eventName:'HOLD',severity:'info',occurredAt:now}]};
 if(p==='/specs/deployments')return {items:deployments};
 if(/\/specs\/deployments\/\d+\/performance$/.test(p))return {...performance,winRate:.667,maxDrawdown:0,byDay:Array.from({length:7},(_,i)=>({date:`2026-11-${String(i+1).padStart(2,'0')}`,netPnl:[99,46,702,311,340,58,84.5][i],tradeCount:2}))};
 if(/\/specs\/deployments\/\d+\/view/.test(p)){const d=deployments.find(x=>x.deploymentId===Number(p.split('/')[3]))??deployments[0];return {deployment:d,runtimeLogGroups:groups,performance,riskEESummary:{display:{}},bundle:{normalizedSpec:{},manifest:{},compiledSpec:{},releaseMetadata:{}}};}
 if(p.includes('/spec-daily-metrics'))return {items:query.getAll('deployment_ids').map(id=>({deploymentId:Number(id),dailyPnl:Number(id)===1?136:148,dailyTrades:2}))};
 if(p==='/orders/pnl-calendar/overview')return require('../../src/pages/pnl-calendar/fixtures/matched-report.json').partial;
 if(p==='/orders'){const statuses=query.getAll('status');const rows=orders.filter(order=>(!statuses.length||statuses.includes(order.status))&&(!query.get('deployment_id')||order.deployment_id===Number(query.get('deployment_id'))));return {items:rows,total:rows.length,page:1,page_size:10,has_next:false};}
 if(/^\/orders\/\d+$/.test(p))return {order:{...orders[0],pricing_trace_json:query.get('view')==='pricing'?{fixture:true}:undefined}};
 if(p==='/spec/llm/provider')return {providerType:'local_agent',name:'Fixture agent',baseUrl:'local-agent://installed',model:'codex',enabled:true,timeoutSeconds:60,apiKeyConfigured:false,configured:true};
 if(p==='/risk/rules')return {items:[]};
 if(p==='/risk/exit/summary')return {items:[{symbol:'MNQ',settings:{},stats:{},runtime:{stop_loss_price:28400,take_profit_price:28485,atr_value:34.5}}],logs:[],orders:[],intents:[],timestamp:now};
 if(p.includes('exit-engine'))return {items:[],logs:[],orders:[],intents:[],timestamp:now};
 if(p.includes('global-halt'))return {halt_active:false};
 if(p.includes('watchlist'))return {groups:[{id:'qa-watch',name:'测试自选',group_type:'manual',items:[{id:'qa-mnq',group_id:'qa-watch',symbol:'MNQ',sort_order:0}]}],watchlistVersion:1};
 if(p==='/market/indicators/snapshot')return {schemaVersion:'market_indicator_series.v1',symbol:'MNQ',timeframe:'5m',revision:1,asOf:now,series:[{id:'rsi14',title:'RSI',placement:'separate',paneKey:'rsi',style:'line',color:'#8b5cf6',points:bars.map((b,i)=>({time:Date.parse(b.timestamp)/1000,value:50+Math.sin(i/5)*15}))},{id:'cvd',title:'CVD',placement:'separate',paneKey:'cvd',style:'line',color:'#0d9488',points:bars.map((b,i)=>({time:Date.parse(b.timestamp)/1000,value:i-60}))}]};
 if(p.includes('/indicators/builtin'))return {schemaVersion:'market_indicator_series.v1',symbol:'MNQ',timeframe:'5m',revision:1,asOf:now,series:[]};
 if(p.includes('/market/')||p.includes('/data/')){
   if(p.includes('directory')||p.includes('symbols'))return {symbols:[{symbol:'MNQ',description:'测试品种',exchange:'CME',tickSize:.25},{symbol:'MES',description:'测试品种',exchange:'CME',tickSize:.25}],timeframes:[{value:'5m',label:'5m'}]};
   if(p.includes('availability')||p.includes('coverage'))return {symbol:'MNQ',data_type:'bar_5m',file_count:1,total_size:1,status:'ready'};
   if(p.includes('active'))return [];
   if(p.includes('kline')||p.includes('bars')||p.includes('historical')||p.includes('latest'))return {symbol:query.get('symbol')??'MNQ',timeframe:query.get('timeframe')??'5m',interval_seconds:300,duration_seconds:36000,items:bars,count:bars.length};
   return {status:'ready',items:[],series:[],schemaVersion:'market_indicator_series.v1',symbol:'MNQ',timeframe:'5m',revision:1};
 }
 if(p.startsWith('/notifications'))return {items:[],total:0};
 if(p.includes('/equity'))return {items:Array.from({length:7},(_,i)=>({trading_date_ny:`2026-11-${String(i+1).padStart(2,'0')}`,opening_equity:10000,latest_equity:10000+i*40,peak_equity:10250,latest_currency:'USD'}))};
 if(p==='/trade_logs')return [{id:4,date:'2026-11-06',type:'daily',trades_count:2}];
 if(p==='/trade_logs/4')return {id:4,date:'2026-11-06',type:'daily',trades_count:2,fact_record:'明确标注的合成交易日志，用于页面验收。'};
 if(p.startsWith('/trade_logs'))return [];
 if(p==='/screeners/summary')return {items:[{definition:{id:'fixture-screener',name:'Momentum · 测试',enabled:true,timezone:'America/New_York',adapterBinding:{provider:'SIM',environment:'PAPER'}},runtime:{state:'PAUSED',summary:{candidateCount:4,eventCount:18,lastCycleResult:{cycleId:'fixture-cycle',cycleAt:now}}}}]};
 if(p==='/screeners/definitions/fixture-screener/runtime/candidates')return {items:['MNQ','MES','M2K','MYM'].map((symbol,index)=>({symbol,lifecycle:'CANDIDATE',cycle_id:'fixture-cycle',cycle_at:now,fields:{price:28443.25-index*100,change_pct:.32-index*.1,score:90-index}})),total:4,candidateCount:4,hasMore:false,cycleAt:now};
 if(p==='/screeners/definitions/fixture-screener'&&query.get('view')==='conditions')return {filters:[{fieldKey:'price',operator:'GT',value:10}]};
 if(p==='/screeners/definitions/fixture-screener')return {schemaVersion:'screener.definition.v1',id:'fixture-screener',revision:1,name:'Momentum · 测试',adapterBinding:{bindingId:'fixture-binding',provider:'SIM',environment:'PAPER'},discoverySources:[],fields:[],customFields:[],filters:[{fieldKey:'price',operator:'GT',value:10}],detector:null,runtime:{},actions:{}};
 if(p.startsWith('/screeners'))return {items:[],total:0};
 if(p.startsWith('/system'))return {version:'QA',demoMode:true};
 if(p.startsWith('/services'))return {items:[]};
 if(p.startsWith('/license'))return {status:'active',features:{screeners:{visible:true}}};
 return {items:[],total:0};
}
module.exports={response,deployments,account,positions,orders,groups,performance};

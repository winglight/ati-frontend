import { OrdersRealtimeClient } from './ordersRealtime.js';
import type { AppDispatch, RootState } from '@store/index';
const assert=(v:unknown,m:string)=>{if(!v)throw new Error(m);};
const ctx=globalThis as typeof globalThis & {window:Window & typeof globalThis;name:string};
ctx.window ??= globalThis as unknown as Window & typeof globalThis;ctx.name ??='';
const originalFetch=globalThis.fetch, originalSet=window.setTimeout, originalClear=window.clearTimeout;
const timers=new Map<number,()=>void>();let next=0,requests=0;
window.setTimeout=((f:()=>void)=>{timers.set(++next,f);return next;}) as typeof window.setTimeout;
window.clearTimeout=((id:number)=>{timers.delete(id);}) as typeof window.clearTimeout;
globalThis.fetch=(()=>{requests++;return Promise.reject(new Error("Unexpected HTTP"));}) as typeof fetch;
const settle=async()=>{for(let i=0;i<25;i++)await Promise.resolve();};
const flush=()=>{const all=[...timers.values()];timers.clear();all.forEach(f=>f());};
const actions:{type:string;payload:Record<string, unknown>}[]=[];
const state={orders:{items:[],page:1,pageSize:25,filters:{status:[],symbol:'',source:'',includeDeleted:false}},realtime:{connections:{account:{status:'connected'}}}} as unknown as RootState;
const dispatch=((a:{type:string;payload:Record<string, unknown>})=>{actions.push(a);if(a.type==='orders/setOrdersSnapshot')state.orders.items=a.payload.items as typeof state.orders.items;return a;}) as AppDispatch;
let activeToken='fixture-session';
const client=new OrdersRealtimeClient({dispatch,tokenProvider:()=> activeToken,stateProvider:()=>state});
const c=client as unknown as {started:boolean;handleEvent(e:unknown):void};c.started=true;
const row=(id:number)=>({id,symbol:'FIXTURE',status:'Filled',pnl:0,realized_pnl:0,unrealized_pnl:0,pnl_source:'canonical_ledger',pnl_quality:'UNAVAILABLE',commission:0,commission_source:'option_fee_ledger'});
const snapshot=(overrides:Record<string,unknown>={},time=new Date(Date.now()+10).toISOString())=>c.handleEvent({event:'orders.snapshot',payload:{orders:Array.from({length:50},(_,i)=>row(i+1)),total:70,page:1,page_size:50,has_next:true,metadata:{timestamp:time,query:{filters:{include_deleted:false}}},...overrides}});
const fill=()=>c.handleEvent({event:'orders.fill',payload:{id:1,symbol:'FIXTURE',status:'Filled'}});
try {
 snapshot(); assert(requests === 0 && timers.size === 0, 'initial canonical snapshot does not refetch');
 assert(state.orders.items.length === 25 && state.orders.items[0].id === '1', 'covered first page is sliced');
 for (let i=0; i<100; i++) { fill(); snapshot(); }
 flush(); await settle(); assert(requests === 0, 'fill and snapshot storms never issue GET');
 state.orders.page=2; snapshot({}, new Date(Date.now()+300).toISOString());
 assert(state.orders.items[0].id === '26' && state.orders.items.length === 25, 'covered second page is sliced');
 state.orders.page=3; const before=actions.length;
 snapshot({}, new Date(Date.now()+400).toISOString());
 assert(!actions.slice(before).some(a=>a.type==='orders/setOrdersSnapshot'), 'uncovered legacy snapshot is ignored');
 assert(timers.size === 0 && requests === 0, 'uncovered pages cannot trigger HTTP fallback');
 state.orders.page=1; state.orders.filters.symbol='OTHER';
 snapshot({}, new Date(Date.now()+500).toISOString());
 assert(timers.size === 0 && requests === 0, 'filtered pages wait for their query push');
 activeToken='rotated-same-session'; fill(); snapshot({}, new Date(Date.now()+600).toISOString());
 flush(); await settle(); assert(requests === 0, 'credential rotation does not issue recovery GET');
 console.log('Snapshot and fill processing never falls back to browser HTTP queries');
} finally { await client.disconnect(); globalThis.fetch=originalFetch; window.setTimeout=originalSet; window.clearTimeout=originalClear; }

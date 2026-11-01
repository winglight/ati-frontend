import { OrdersRealtimeClient } from './ordersRealtime.js';
import type { AppDispatch, RootState } from '@store/index';
const assert=(v:unknown,m:string)=>{if(!v)throw new Error(m);};
const ctx=globalThis as typeof globalThis & {window:Window & typeof globalThis;name:string};
ctx.window ??= globalThis as unknown as Window & typeof globalThis;ctx.name ??='';
const originalFetch=globalThis.fetch, originalSet=window.setTimeout, originalClear=window.clearTimeout;
const timers=new Map<number,()=>void>();let next=0,requests=0;
window.setTimeout=((f:()=>void)=>{timers.set(++next,f);return next;}) as typeof window.setTimeout;
window.clearTimeout=((id:number)=>{timers.delete(id);}) as typeof window.clearTimeout;
const pending:((r:Response)=>void)[]=[];
globalThis.fetch=(()=>{requests++;return new Promise<Response>(resolve=>pending.push(resolve));}) as typeof fetch;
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
try{
 snapshot();assert(requests===0&&timers.size===0,'initial canonical snapshot must not refetch');
 assert(state.orders.items.length===25&&state.orders.items[0].id==='1','first 25 rows derived from covered snapshot');
 for(let i=0;i<100;i++)snapshot();flush();await settle();assert(requests===0,'100 complete canonical pushes require zero GET');
 fill();assert(timers.size===1,'fill without snapshot keeps fallback');snapshot({},new Date(Date.now()+100).toISOString());assert(timers.size===1,'snapshot timestamp alone cannot acknowledge a fill');
 fill();flush();await settle();assert(requests===1,'missing snapshot retains bounded fallback');snapshot({},new Date(Date.now()+200).toISOString());
 pending.shift()!(new Response(JSON.stringify({items:[{...row(1),pnl:999}]}),{status:200}));await settle();assert(!actions.some(a=>a.type==='orders/updateOrder' && (a.payload.changes as Record<string, unknown>).pnl===999),'snapshot rejects older inflight accounting read');assert(timers.size===1,'inflight source recovery remains without a ledger revision acknowledgement');flush();await settle();pending.shift()!(new Response(JSON.stringify({items:[row(1)]}),{status:200}));await settle();assert(timers.size===0,'one successful recovery settles invalidation');
 state.orders.page=2;snapshot({},new Date(Date.now()+300).toISOString());assert(state.orders.items[0].id==='26'&&state.orders.items.length===25,'covered second page not replaced by first page');
 state.orders.page=3;const before=actions.length;snapshot({},new Date(Date.now()+400).toISOString());assert(!actions.slice(before).some(a=>a.type==='orders/setOrdersSnapshot'),'uncovered page is not overwritten');assert(timers.size===1,'uncovered page retains fallback');
 await client.disconnect();c.started=true;state.orders.page=1;state.orders.filters.symbol='OTHER';snapshot({},new Date(Date.now()+500).toISOString());assert(timers.size===1,'filtered scope requires own authorized query');
 await client.disconnect();c.started=true;state.orders.filters.symbol='';snapshot({orders:[{id:1,symbol:'FIXTURE',status:'Filled'}]},new Date(Date.now()+600).toISOString());assert(timers.size===1,'incomplete snapshot needs fallback');
 await client.disconnect();c.started=true;fill();snapshot({},'2000-01-01T00:00:00Z');assert(timers.size===1,'old snapshot never clears a newer invalidation');
 // Credential rotation may discard an inflight read, but a later source
 // snapshot must revive genuine pending work once, without a polling loop.
 await client.disconnect();c.started=true;fill();flush();await settle();
 const beforeRenewal=actions.length;activeToken='renewed-same-user-token';
 pending.shift()!(new Response(JSON.stringify({items:[{...row(1),pnl:777}]}),{status:200}));await settle();
 assert(!actions.slice(beforeRenewal).some(a=>a.type==='orders/updateOrder'),'old credential response remains rejected');
 assert(timers.size===0,'renewal does not self-poll');snapshot({},new Date(Date.now()+700).toISOString());
 assert(timers.size===1,'new source snapshot revives pending credential-discarded recovery');flush();await settle();
 pending.shift()!(new Response(JSON.stringify({items:[row(1)]}),{status:200}));await settle();
 assert(timers.size===0,'successful bounded recovery settles pending work');
 snapshot({},new Date(Date.now()+800).toISOString());assert(timers.size===0,'settled snapshots do not restart GET');
 // A failed recovery has no self-triggered retries. It may retry on a new source event.
 fill();flush();await settle();pending.shift()!(new Response('unavailable',{status:503}));await settle();
 assert(timers.size===0,'HTTP failure does not create a timer retry loop');
 snapshot({},new Date(Date.now()+900).toISOString());assert(timers.size===1,'new event may recover a failed real invalidation');
 flush();await settle();const beforeSwitch=actions.length;activeToken='different-user-token';await client.disconnect();
 pending.shift()!(new Response(JSON.stringify({items:[{...row(1),pnl:888}]}),{status:200}));await settle();
 assert(!actions.slice(beforeSwitch).some(a=>a.type==='orders/updateOrder'),'disconnected old identity cannot apply late response');
 assert(timers.size===0,'old identity cannot schedule further work');
 console.log('orders snapshot canonical coverage/recovery tests passed');
}finally{await client.disconnect();globalThis.fetch=originalFetch;window.setTimeout=originalSet;window.clearTimeout=originalClear;}

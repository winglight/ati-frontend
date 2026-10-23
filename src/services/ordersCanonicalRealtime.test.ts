import type { AppDispatch, RootState } from '@store/index';
import { OrdersRealtimeClient } from './ordersRealtime.js';
import { mapOrderRecord } from './ordersApi.js';

const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
const context = globalThis as typeof globalThis & { window: Window & typeof globalThis; name: string };
context.window ??= globalThis as unknown as Window & typeof globalThis;
context.name ??= '';
const originalFetch = globalThis.fetch;
const originalSetTimeout = context.window.setTimeout;
const originalClearTimeout = context.window.clearTimeout;
const timers = new Map<number, () => void>();
let timerId = 0;
context.window.setTimeout = ((callback: () => void) => { const id=++timerId; timers.set(id, callback); return id; }) as typeof window.setTimeout;
context.window.clearTimeout = ((id: number) => { timers.delete(id); }) as typeof window.clearTimeout;
const flushTimers = () => { const callbacks = [...timers.values()]; timers.clear(); callbacks.forEach((callback) => callback()); };
const settle = async () => { for (let i=0;i<20;i++) await Promise.resolve(); };
let token = 'test-only';
const responses: ((response: Response) => void)[] = [];
let requests=0;
globalThis.fetch = (() => { requests++; return new Promise<Response>((resolve) => responses.push(resolve)); }) as typeof fetch;
const state = {
  orders: { items: [mapOrderRecord({id:7,symbol:'QQQ',status:'Filled',pnl:398,pnl_source:'canonical_ledger',commission:0,commission_source:'option_fee_ledger'})],
    page:1,pageSize:25,filters:{status:[],symbol:'',source:'',includeDeleted:false}},
  realtime: { connections: { account: { status:'connected' } } }
} as unknown as RootState;
const actions: { type: string; payload?: unknown }[]=[];
const dispatch = ((action: {type:string;payload?:unknown}) => { actions.push(action); return action; }) as AppDispatch;
const client = new OrdersRealtimeClient({dispatch,tokenProvider:()=>token,stateProvider:()=>state,refreshDebounceMs:10});
const internals = client as unknown as { started: boolean; handleEvent(event:unknown):void };
internals.started = true;
const event=(invalidated=true) => internals.handleEvent({event:'orders.status',payload:{id:7,symbol:'QQQ',status:'Filled',status_changed:false,pnl:813.06,realized_pnl:813.06,commission:2.0006,pnl_invalidated:invalidated}});
const resolve = (pnl=398) => responses.shift()!(new Response(JSON.stringify({items:[{id:7,symbol:'QQQ',status:'Filled',pnl,realized_pnl:pnl,pnl_source:'canonical_ledger',pnl_quality:'AVAILABLE',commission:0,commission_source:'option_fee_ledger'}]}),{status:200}));
const patches=() => actions.filter((action)=>action.type==='orders/updateOrder');
try {
  for(let i=0;i<100;i++) event();
  assert(requests===0 && timers.size===1,'100 source events must coalesce before fetch');
  const first=actions.find((action)=>action.type==='orders/upsertOrder')?.payload as {pnl:number|null;brokerReportedPnl:number};
  assert(first.pnl===null && first.brokerReportedPnl===813.06,'pending view cannot flash broker PnL as ledger PnL');
  flushTimers(); await settle();
  assert(requests===1,'burst must make one current-page request');
  for(let i=0;i<100;i++) event();
  assert(timers.size===0,'inflight burst cannot schedule parallel requests');
  resolve(100); await settle();
  assert(patches().length===0,'response predating source events must be discarded');
  assert(timers.size===1,'inflight invalidation schedules one follow-up');
  flushTimers(); await settle(); resolve(398); await settle();
  assert(requests===2 && patches().length===1,'two 100-event bursts need at most two reads');
  const patch=patches()[0].payload as {changes:Record<string,unknown>};
  assert(patch.changes.pnl===398 && !('status' in patch.changes),'refresh only patches accounting, never status');
  assert(patch.changes.commission===0 && patch.changes.commissionSource==='option_fee_ledger','fee refresh must preserve an exact zero commission');
  event(false); flushTimers(); await settle();
  const preserved=actions.filter(action=>action.type==='orders/upsertOrder').slice(-1)[0]?.payload as {commission:number;commissionSource:string};
  assert(preserved.commission===0 && preserved.commissionSource==='option_fee_ledger','status-only broker events cannot erase the option fee ledger');
  assert(requests===2,'ordinary status events must not recalculate ledger');
  event(); flushTimers(); await settle(); state.orders.page=2; resolve(999); await settle();
  assert(patches().length===1,'navigation rejects old-page response');
  event(); flushTimers(); await settle(); token='new-session'; resolve(999); await settle();
  assert(patches().length===1,'session change rejects old-token response');
  event(); flushTimers(); await settle(); await client.disconnect(); resolve(999); await settle();
  assert(patches().length===1 && timers.size===0,'disconnect rejects response and removes pending timer');
  console.log('orders canonical event-driven refresh tests passed');
} finally {
  await client.disconnect();
  globalThis.fetch=originalFetch;
  context.window.setTimeout=originalSetTimeout;
  context.window.clearTimeout=originalClearTimeout;
}

import assert from 'node:assert/strict';
import {act,render,waitFor} from '@testing-library/react';
import ExitEngineCompactPanel from './ExitEngineCompactPanel';

const token=()=> 'test-access';
const onOpenDetails=()=>{};
const rest: Array<{signal?:AbortSignal|null;reply:(payload:unknown)=>void}>=[];
class TestSocket extends window.EventTarget {
  static CONNECTING=0;
  static OPEN=1;
  static CLOSING=2;
  static CLOSED=3;
  static instances:TestSocket[]=[];
  readyState=TestSocket.CONNECTING;
  constructor() {super(); TestSocket.instances.push(this);}
  send() {}
  open() {
    this.readyState=TestSocket.OPEN;
    this.dispatchEvent(new window.Event('open'));
  }
  close(code=1000,reason='') {
    if(this.readyState===TestSocket.CLOSED)return;
    this.readyState=TestSocket.CLOSED;
    this.dispatchEvent(new window.CloseEvent('close',{code,reason,wasClean:code===1000}));
  }
  summary(payload:unknown) {
    this.message({type:'event',event:'risk.exit.summary',payload});
  }
  message(envelope:unknown) {
    this.dispatchEvent(new window.MessageEvent('message',{data:JSON.stringify(envelope)}));
  }
}
const snapshot=(time:string,level:number)=>({timestamp:'2026-11-23T'+time+'Z',items:[{
  symbol:'MNQ',settings:{},stats:{},runtime:{ownership_status:'verified',atr_value:null,strategy_positions:[{
    position_id:'test-lot',owner_id:'MANUAL',contract_id:42,local_symbol:'MNQZ6',broker_account_id:'test-logical',
    broker_profile_id:'test-profile',broker_environment:'PAPER',confirmed_protection:{stop_loss_price:level,stop_loss_source:'broker_stp',
      take_profit_price:25949.75,take_profit_source:'risk_trigger'},
  }]}
}]});
const originalFetch=globalThis.fetch,originalWebSocket=globalThis.WebSocket,originalWindowSocket=window.WebSocket;
const originalTimer=globalThis.setTimeout;
let view: ReturnType<typeof render>|undefined;
try {
  globalThis.setTimeout=((handler:Parameters<typeof globalThis.setTimeout>[0],timeout?:number,...args:unknown[])=>originalTimer(handler,timeout===5000?1:timeout,...args)) as typeof globalThis.setTimeout;
  globalThis.WebSocket=window.WebSocket=TestSocket as unknown as typeof WebSocket;
  globalThis.fetch=async(url,init)=>{
    const request=new URL(String(url),'http://localhost');
    assert.match(request.pathname,/\/risk\/exit\/summary$/);
    assert.equal(request.search,'?limit=1','Read only the compact risk summary without logs and order history');
    assert.equal(init?.method,'GET');
    const body=await new Promise<unknown>(reply=>rest.push({reply,signal:init?.signal}));
    return new Response(JSON.stringify(body));
  };
  let latest:number|null|undefined;
  const applied: Array<number|null|undefined>=[];
  const onItemsChange: NonNullable<Parameters<typeof ExitEngineCompactPanel>[0]['onItemsChange']> = items=>{
    const proof=items.find(item=>item.symbol==='CONTRACT:42')?.strategyPositions?.[0]?.confirmed_protection;
    latest=proof?.stop_loss_price;
    applied.push(latest);
  };
  const panel=(scope:string,revision=0)=><ExitEngineCompactPanel key={scope} hidden token={token()} tokenProvider={token}
    sessionScope={scope} positionRefreshRevision={revision} onItemsChange={onItemsChange} onOpenDetails={onOpenDetails}/>;
  view=render(panel('one'));
  await waitFor(()=>assert.equal(rest.length,1));
  const first=TestSocket.instances[0];
  assert(first);
  await act(async()=>{first.open(); first.summary(snapshot('14:33:00',26081));});
  assert.equal(latest,26081);
  await act(async()=>rest[0].reply(snapshot('14:32:00',26079.75)));
  assert.equal(latest,26081,'Prior REST cannot overwrite a more recent push');
  assert(!applied.includes(26079.75));

  view.rerender(panel('one',1));
  await waitFor(()=>assert.equal(rest.length,2));
  await act(async()=>{first.summary(snapshot('14:33:30',26080.5));});
  await act(async()=>rest[1].reply(snapshot('14:34:00',26082)));
  assert.equal(latest,26082,'An older push in flight cannot suppress the newer post-save read');
  await act(async()=>{first.summary(snapshot('14:33:59',26080));});
  assert.equal(latest,26082,'A delayed older push cannot replace newer authoritative levels');

  await act(async()=>first.close(1006));
  await waitFor(()=>assert.equal(TestSocket.instances.length,2));
  await act(async()=>TestSocket.instances[1].open());
  await waitFor(()=>assert.equal(rest.length,3,'Reconnect uses one authoritative catch-up'));

  view.rerender(panel('two'));
  await waitFor(()=>assert.equal(rest.length,4));
  assert.equal(rest[2].signal?.aborted,true,'Account/profile switch aborts the previous scope');
  await act(async()=>rest[2].reply(snapshot('14:35:00',26083)));
  assert(!applied.includes(26083));
  await act(async()=>rest[3].reply(snapshot('14:36:00',26084)));
  assert.equal(latest,26084);
  assert.equal(rest.length,4);

  view.unmount();
  view=render(<ExitEngineCompactPanel token={token()} tokenProvider={token} sessionScope="visible"
    onOpenDetails={onOpenDetails}/>);
  const visibleSocket=TestSocket.instances[TestSocket.instances.length-1];
  assert(visibleSocket);
  await act(async()=>{
    visibleSocket.open();
    visibleSocket.message({type:'error',topic:'risk.exit.summary',
      code:'risk_exit_summary_unavailable',timestamp:'2026-11-23T14:37:00Z'});
  });
  assert.match(view.getByRole('status').textContent ?? '', /unavailable|暂不可用/);
  assert.equal(view.queryByText(/^Assets$|^资产$/),null);
  await act(async()=>visibleSocket.summary(snapshot('14:37:01',26085)));
  assert.equal(view.queryByRole('status'),null);
  assert(view.getByRole('button',{name:'MNQ'}));
  assert.equal(rest.length,4,'The existing push subscription supplies the recovered snapshot');
  console.log('Position protection summary: bootstrap, readiness recovery, push, refresh, reconnect and scope isolation pass.');
} finally {
  view?.unmount();
  globalThis.fetch=originalFetch;
  globalThis.WebSocket=originalWebSocket;
  window.WebSocket=originalWindowSocket;
  globalThis.setTimeout=originalTimer;
}

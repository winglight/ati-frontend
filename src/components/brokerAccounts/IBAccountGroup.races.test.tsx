import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import IBAccountGroup from './IBAccountGroup';
import i18n from '@i18n';
import type { BrokerAccountGroup } from '@services/brokerAccountGroupsApi';
await i18n.changeLanguage('en');
class FakeSocket {
  static CONNECTING=0; static OPEN=1; static CLOSING=2; static CLOSED=3;
  static instances: FakeSocket[]=[];
  readyState=0;
  listeners=new Map<string, Set<(event: Event)=>void>>();
  constructor(readonly url: string) { FakeSocket.instances.push(this); }
  addEventListener(type: string, listener: (event: Event)=>void) { const set=this.listeners.get(type)??new Set(); set.add(listener); this.listeners.set(type,set); }
  removeEventListener(type: string, listener: (event: Event)=>void) {this.listeners.get(type)?.delete(listener);}
  send(_data: string) {}
  close() {this.readyState=3;}
  emit(type: string, payload?: string) {const event=new Event(type); if(payload!==undefined)Object.defineProperty(event,'data',{value:payload}); for(const listener of this.listeners.get(type)??[])listener(event);}
  open() {this.readyState=1; this.emit('open');}
  snapshot(account: string, equity: number) {this.emit('message',JSON.stringify({type:'event',event:'account.snapshot',payload:{broker_profile_id:'ib',account,equity}}));}
}
const originalFetch=globalThis.fetch, originalSocket=globalThis.WebSocket, originalWindowSocket=window.WebSocket;
globalThis.WebSocket=FakeSocket as unknown as typeof WebSocket; window.WebSocket=FakeSocket as unknown as typeof WebSocket;
const a={id:'a',masked:'*A',environment:'UNKNOWN' as const,environment_source:'UNKNOWN'};
const b={...a,id:'b',masked:'*B'};
const group=(revision:number,account=a):BrokerAccountGroup=>({profile_id:'ib',revision,execution_account_id:account.id,accounts:[a,b],observed:{status:'REGISTERED',account_id:account.id,environment:'UNKNOWN',environment_source:'UNKNOWN',identity_hash:account.id,masked:account.masked}});
const targets:Array<string|null>=[];
const props={profileId:'ib',token:'session-one',selectedAccountId:'a',readOnly:false,onSelect(){},onExecutionTarget:(id:string|null)=>targets.push(id)};
try {
  let response=group(3), reads=0;
  let finishPost: (()=>void)|null=null;
  globalThis.fetch=async(_url,init)=>{
    if(init?.method==='POST') return await new Promise<Response>(resolve=>{finishPost=()=>resolve(new Response(JSON.stringify(group(4))));});
    reads++;return new Response(JSON.stringify(response));
  };
  const ui=render(<IBAccountGroup {...props}/>);
  await ui.findByRole('button',{name:/View UNKNOWN.*A/});
  fireEvent.click(ui.getByRole('button',{name:'Confirm account environment label'}));
  fireEvent.change(ui.getByLabelText('Confirmed environment'),{target:{value:'PAPER'}});
  fireEvent.click(ui.getByRole('button',{name:'Save label only'}));
  await waitFor(()=>assert(finishPost));
  response=group(5,b);
  await act(async()=>FakeSocket.instances[FakeSocket.instances.length-1]!.open());
  await waitFor(()=>assert.equal(targets[targets.length-1],'b'));
  await act(async()=>finishPost?.());
  assert.equal(targets[targets.length-1],'b','older label response must not roll back the observed execution target');
  response=group(1,b);
  ui.rerender(<IBAccountGroup {...props} token="new-session"/>);
  await waitFor(()=>assert.equal(targets[targets.length-1],'b'));
  await ui.findByText(/Gateway observed.*UNKNOWN.*B/);
  const socket=FakeSocket.instances[FakeSocket.instances.length-1]!;
  await act(async()=>socket.open());
  const emit=(profile:string,account:string)=>socket.emit('message',JSON.stringify({type:'event',event:'account.snapshot',payload:{broker_profile_id:profile,account}}));
  await act(async()=>emit('ib','IB'));
  const before=reads;
  for(let n=0;n<6;n++) await act(async()=>emit(n%2?'ib':'alpaca',n%2?'IB':'ALPACA'));
  assert.equal(reads,before,'foreign-profile ticks must not replace the selected profile identity fingerprint');
  cleanup();
  let resetPosts=0, diagnosticReads=0, labelPosts=0, groupReads=0;
  let diagnosticFails=false, labelReadFails=false;
  const requestIds:string[]=[];
  globalThis.fetch=async(input,init)=>{
    const url=String(input);
    if(init?.method==='POST'){
      if(url.includes('register-observed'))labelPosts++;
      else {resetPosts++;requestIds.push(new URL(url,'http://fixture').searchParams.get('reset_request_id')||'');}
      throw new TypeError('Unknown write outcome');
    }
    if(url.includes('diagnostics')){
      diagnosticReads++;
      if(diagnosticFails)throw new TypeError('Readback offline');
      return new Response(JSON.stringify({daily_halt:true,halt_until:null,haltStateHash:'halt-A',riskIdentity:{scopeHash:'scope-A'}}));
    }
    groupReads++;
    if(labelReadFails)throw new TypeError('Group readback offline');
    return new Response(JSON.stringify(group(6)));
  };
  const second=render(<IBAccountGroup {...props} token="reset-session"/>);
  await second.findByRole('button',{name:'Reset selected account halt'});
  fireEvent.click(second.getByRole('button',{name:'Reset selected account halt'}));
  await act(async()=>await Promise.resolve());
  const initialReads=diagnosticReads;
  fireEvent.click(second.getByRole('button',{name:'Confirm reset'}));
  await second.findByText(/Current risk state has been read back/);
  assert(diagnosticReads>initialReads);
  assert.equal(resetPosts,1);
  assert.equal(second.queryByRole('button',{name:'Confirm reset'}),null);
  assert.match(requestIds[0],/^[0-9a-f-]{36}$/i);
  diagnosticFails=true;
  fireEvent.click(second.getByRole('button',{name:'Reset selected account halt'}));
  fireEvent.click(second.getByRole('button',{name:'Confirm reset'}));
  await second.findByText(/readback failed/);
  assert.equal(resetPosts,2);
  assert.notEqual(requestIds[0],requestIds[1],'a new explicit confirmation gets a new request identity');
  assert((second.getByRole('button',{name:'Reset selected account halt'}) as HTMLButtonElement).disabled);
  diagnosticFails=false;
  fireEvent.click(second.getByRole('button',{name:/Verify reset outcome/}));
  await waitFor(()=>assert(!(second.getByRole('button',{name:'Reset selected account halt'}) as HTMLButtonElement).disabled));
  assert.equal(resetPosts,2,'verification must only GET, never replay POST');
  fireEvent.click(second.getByRole('button',{name:'Confirm account environment label'}));
  fireEvent.change(second.getByLabelText('Confirmed environment'),{target:{value:'PAPER'}});
  const priorGroupReads=groupReads;
  labelReadFails=true;
  fireEvent.click(second.getByRole('button',{name:'Save label only'}));
  await second.findByText(/Label outcome is unknown/);
  assert(groupReads>priorGroupReads);
  assert.equal(labelPosts,1);
  assert.equal(second.queryByRole('button',{name:'Save label only'}),null);
  assert((second.getByRole('button',{name:'Confirm account environment label'}) as HTMLButtonElement).disabled);
  labelReadFails=false;
  fireEvent.click(second.getByRole('button',{name:'Refresh observation'}));
  await waitFor(()=>assert(!(second.getByRole('button',{name:'Confirm account environment label'}) as HTMLButtonElement).disabled));
  assert.equal(labelPosts,1);
} finally {cleanup();globalThis.fetch=originalFetch;globalThis.WebSocket=originalSocket;window.WebSocket=originalWindowSocket;}
console.log('IB account group race/unknown-write regression assertions passed');

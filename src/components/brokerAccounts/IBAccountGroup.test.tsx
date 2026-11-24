import assert from 'node:assert/strict';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import IBAccountGroup from './IBAccountGroup';
import styles from './BrokerAccountsModal.module.css';
import i18n from '@i18n';
import { accountSnapshotIdentity, type BrokerAccountGroup } from '@services/brokerAccountGroupsApi';

await i18n.changeLanguage('en');
assert.equal(accountSnapshotIdentity({ account: 'A', broker_account_id: 'one', equity: 1 }), accountSnapshotIdentity({ account: 'A', broker_account_id: 'one', equity: 99 }));
assert.notEqual(accountSnapshotIdentity({ account: 'A' }), accountSnapshotIdentity({ account: 'B' }));
assert.equal(accountSnapshotIdentity({ equity: 1 }), null);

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
const originalSocket=globalThis.WebSocket;
const originalWindowSocket=window.WebSocket;
const originalFetch=globalThis.fetch;
globalThis.WebSocket=FakeSocket as unknown as typeof WebSocket;
window.WebSocket=FakeSocket as unknown as typeof WebSocket;
const paper={id:'paper-id',masked:'*P',status:'active',environment:'PAPER' as const,environment_source:'USER_CONFIRMED'};
const live={id:'live-id',masked:'*L',status:'disabled',environment:'LIVE' as const,environment_source:'USER_CONFIRMED'};
let group: BrokerAccountGroup={profile_id:'ib',revision:3,execution_account_id:'paper-id',accounts:[paper,live],observed:{status:'UNKNOWN',account_id:null,environment:'UNKNOWN',environment_source:'UNKNOWN',identity_hash:'native-live-hash',masked:'*L'}};
let reads=0;
const writes: Array<{url:string;body:unknown;revision:string|null}>=[];
let resetResponse: {cleared:boolean;currentAccountRiskStillApplies:boolean;targetChanged:boolean;haltRelease?:{active:boolean;until:string}}={cleared:true,currentAccountRiskStillApplies:false,targetChanged:false,haltRelease:{active:true,until:'2026-11-14T02:00:00Z'}};
let finishReset: (()=>void)|null=null;
let delayReset=false;
function Harness({readOnly=false,token='fixture-token'}:{readOnly?:boolean;token?:string}) {
  const [selected,setSelected]=useState('paper-id');
  return <IBAccountGroup profileId="ib" token={token} selectedAccountId={selected} readOnly={readOnly} onSelect={account=>setSelected(account.id)}/>;
}
try {
  globalThis.fetch=async(input,init)=>{
    const url=String(input);
    if(init?.method==='POST') {
      writes.push({url,body:init.body?JSON.parse(String(init.body)):null,revision:new Headers(init.headers).get('If-Match')});
      if(url.includes('register-observed')) {
        group={...group,revision:4,observed:{...group.observed,status:'REGISTERED',account_id:'live-id',environment:'LIVE',environment_source:'USER_CONFIRMED'}};
        return new Response(JSON.stringify(group));
      }
      if(delayReset) await new Promise<void>(resolve=>{finishReset=resolve;});
      return new Response(JSON.stringify(resetResponse));
    }
    reads++; return new Response(JSON.stringify(group));
  };
  const ui=render(<Harness/>);
  await ui.findByRole('button',{name:/View PAPER/});
  assert(ui.getByText(/Use the connection switch above/));
  assert(ui.getByText(/Gateway observed.*UNKNOWN/));
  // Unknown/disconnected observation is never a prerequisite for resetting a known target.
  fireEvent.click(ui.getByRole('button',{name:'Reset selected account halt'}));
  const resetDialog = within(ui.getByRole('dialog', { name: 'Reset this account only' }));
  const resetCancel = resetDialog.getByRole('button', { name: 'Cancel' });
  assert(resetCancel.classList.contains(styles.secondaryButton));
  assert(resetDialog.getByRole('button', { name: 'Confirm reset' }).classList.contains(styles.primaryButton));
  fireEvent.click(resetCancel);
  assert.equal(writes.length,0);
  fireEvent.click(ui.getByRole('button',{name:'Reset selected account halt'}));
  fireEvent.keyDown(window,{key:'Escape'});
  assert.equal(ui.queryByRole('button',{name:'Confirm reset'}),null);
  assert.equal(writes.length,0);
  fireEvent.click(ui.getByRole('button',{name:/View LIVE/}));
  fireEvent.click(ui.getByRole('button',{name:'Reset selected account halt'}));
  delayReset=true;
  const resetButton=ui.getByRole('button',{name:'Confirm reset'});
  fireEvent.click(resetButton);
  fireEvent.click(resetButton);
  await waitFor(()=>assert.equal(writes.length,1));
  assert(writes[0].url.includes('broker_account_id=live-id'));
  await act(async()=>{ finishReset?.(); });
  await ui.findByText(/Other accounts were not changed/);
  assert(ui.getByText(/global halt released until/));
  assert(ui.getByText(/Existing order and position limits still apply/));
  delayReset=false;
  // No HTTP-200 false success when a new event/changed target still applies.
  resetResponse={cleared:false,currentAccountRiskStillApplies:true,targetChanged:true};
  fireEvent.click(ui.getByRole('button',{name:'Reset selected account halt'}));
  fireEvent.click(ui.getByRole('button',{name:'Confirm reset'}));
  await ui.findByText(/not confirmed clear/);
  // Explicit native observation mapping; empty environment cannot submit, not a switch.
  fireEvent.click(ui.getByRole('button',{name:'Confirm account environment label'}));
  const registrationDialog = within(ui.getByRole('dialog', { name: 'Confirm account environment label' }));
  const saveLabel = registrationDialog.getByRole<HTMLButtonElement>('button', { name: 'Save label only' });
  assert(registrationDialog.getByRole('button', { name: 'Cancel' }).classList.contains(styles.secondaryButton));
  assert(saveLabel.classList.contains(styles.primaryButton));
  assert(saveLabel.disabled);
  fireEvent.change(ui.getByLabelText('Confirmed environment'),{target:{value:'LIVE'}});
  assert(ui.getByText(/real-money account/));
  fireEvent.click(ui.getByRole('button',{name:'Save label only'}));
  await ui.findByText(/Account environment label saved/);
  const registration=writes.find(write=>write.url.includes('register-observed'))!;
  assert.equal(registration.revision,'3');
  assert.deepEqual(registration.body,{expected_identity_hash:'native-live-hash',environment:'LIVE',confirm_environment:true});
  assert.equal(group.execution_account_id,'paper-id');
  // Reconnect gets fresh state; account identity changes reload once, equity ticks do not.
  const socket=FakeSocket.instances[0];
  assert(socket);
  const beforeOpen=reads;
  await act(async()=>socket.open());
  await waitFor(()=>assert(reads>beforeOpen));
  const beforeEvent=reads;
  await act(async()=>socket.snapshot('native-L',1));
  await waitFor(()=>assert(reads>beforeEvent));
  const afterIdentity=reads;
  await act(async()=>{for(let n=0;n<10;n++)socket.snapshot('native-L',n+2);});
  assert.equal(reads,afterIdentity);
  await act(async()=>socket.snapshot('native-P',99));
  await waitFor(()=>assert(reads>afterIdentity));
  // Viewing selection is preserved when observed connection changes.
  assert.equal(ui.getByRole('button',{name:/View LIVE/}).getAttribute('aria-pressed'),'true');
  // An old authorized request may complete, but cannot paint success into a new login context.
  resetResponse={cleared:true,currentAccountRiskStillApplies:false,targetChanged:false};
  delayReset=true;
  const beforeOldContext=writes.length;
  fireEvent.click(ui.getByRole('button',{name:'Reset selected account halt'}));
  fireEvent.click(ui.getByRole('button',{name:'Confirm reset'}));
  await waitFor(()=>assert.equal(writes.length,beforeOldContext+1));
  ui.rerender(<Harness token="new-login"/>);
  assert.equal(ui.queryByRole('button',{name:'Confirm reset'}),null);
  await act(async()=>finishReset?.());
  assert.equal(ui.queryByText(/halt cleared. Other accounts/),null);
  ui.rerender(<Harness token="new-login" readOnly/>);
  assert.equal(ui.queryByRole('button',{name:'Reset selected account halt'}),null);
  cleanup();
  delayReset=false;
  group={...group,accounts:[{...paper,masked:'****1234',identity_status:'AVAILABLE'},
    {...live,masked:'****1234',identity_status:'AVAILABLE'},
    {...paper,id:'legacy-id',masked:'****1234',identity_status:'HISTORY_UNVERIFIED'}]};
  const beforeView=writes.length;
  const historyUi=render(<Harness/>);
  await historyUi.findByRole('button',{name:/View PAPER/});
  assert.equal(historyUi.getAllByRole('button',{name:/^View (PAPER|LIVE)/}).length,2);
  const history=historyUi.getByText(/Historical records — identity unavailable/).closest('details')!;
  fireEvent.click(historyUi.getByText(/Historical records — identity unavailable/));
  history.open=true;
  fireEvent.click(historyUi.getByRole('button',{name:/View historical record/}));
  assert.equal(historyUi.getByRole('button',{name:/View historical record/}).getAttribute('aria-pressed'),'true');
  assert.equal(writes.length,beforeView);
  fireEvent.click(historyUi.getByRole('button',{name:'Reset selected account halt'}));
  assert(historyUi.getByRole('dialog').textContent?.includes('Historical record · PAPER'));
  fireEvent.click(historyUi.getByRole('button',{name:'Confirm reset'}));
  await waitFor(()=>assert.equal(writes.length,beforeView+1));
  assert(writes[writes.length-1]!.url.includes('broker_account_id=legacy-id'));
  assert(historyUi.getByText(/Matching masked endings do not prove identity/));
  assert(historyUi.getByText(/Use Switch to PAPER\/LIVE above/));
  assert(historyUi.getByText(/does not reconnect or switch Gateway/));
  assert.equal(group.execution_account_id,'paper-id');
} finally {
  cleanup(); globalThis.fetch=originalFetch; globalThis.WebSocket=originalSocket; window.WebSocket=originalWindowSocket;
}
console.log('IB account group: observation, read-only selection, reset isolation, confirmation and WS delta checks passed');


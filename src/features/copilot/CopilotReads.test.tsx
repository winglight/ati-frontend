import assert from 'node:assert/strict';
import {useState} from 'react';
import {it} from 'node:test';
import {configureStore} from '@reduxjs/toolkit';
import {Provider} from 'react-redux';
import {MemoryRouter} from 'react-router-dom';
import {act,cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import {setLanguage} from '@i18n';
import {clearSessionCaches} from '@services/sessionCache';
import {useAppSelector} from '@store/hooks';
import {useAuthenticatedScope} from '../../hooks/useAuthenticatedScope';
import SpecStrategiesPanel from '@features/dashboard/components/SpecStrategiesPanel';
import ExitEngineCompactPanel from '@features/dashboard/components/ExitEngineCompactPanel';
import {CopilotConversation} from './CopilotPanel';
import CopilotDock from './CopilotDock';
import {useCopilotAvailability} from './useCopilotAvailability';

it('chat menu, layout changes and token renewal do not refresh deployments, metrics, EE or reopen SSE',async()=>{
  const originalFetch=globalThis.fetch,originalSocket=globalThis.WebSocket;
  class Socket extends EventTarget {
    static OPEN=1;static CONNECTING=0;static instances:Socket[]=[];readyState=0;
    constructor(){super();Socket.instances.push(this);queueMicrotask(()=>{this.readyState=1;this.dispatchEvent(new Event('open'));});}
    send(){} close(){this.readyState=3;}
    disconnect(){this.readyState=3;const event=new Event('close');Object.assign(event,{code:1006,reason:'test disconnect',wasClean:false});this.dispatchEvent(event);}
  }
  globalThis.WebSocket=Socket as unknown as typeof WebSocket;
  const initial={auth:{token:'first',user:{username:'user',roles:['admin']}},license:{snapshot:{install_id:'install',environment_id:'env',runtime_lease:{user_id:'cloud',tenant_id:'tenant'}}}};
  const store=configureStore({reducer:(state=initial,action:{type:string})=>action.type==='renew'?{...state,auth:{...state.auth,token:'renewed'}}:state});
  const calls:string[]=[],signals:AbortSignal[]=[],chatSignals:AbortSignal[]=[];let finishChats:()=>void=()=>{};
  let stream:ReadableStreamDefaultController<Uint8Array>|undefined,lastReadCredential='';
  globalThis.fetch=async(input,init)=>{
    const url=new URL(String(input),'http://localhost');calls.push(url.pathname);
    const json=(value:unknown)=>new Response(JSON.stringify(value));
    if(url.pathname==='/copilot/status')return json({enabled:true});
    if(url.pathname.endsWith('/resolve'))return json({id:'session',cursor:0,authorized:true,canAdopt:false});
    if(url.pathname==='/copilot/sessions'){
      if(url.searchParams.has('has_activity'))return json({items:[]});
      chatSignals.push(init!.signal!);
      return new Promise(resolve=>{finishChats=()=>resolve(json({items:[]}));});
    }
    if(url.pathname.endsWith('/messages')){lastReadCredential=(init!.headers as Record<string,string>).Authorization;return json({items:[],nextCursor:null});}
    if(url.pathname.endsWith('/events')){signals.push(init!.signal!);return new Response(new ReadableStream({start(value){stream=value;}}));}
    if(url.pathname==='/specs/deployments')return json({items:[{deploymentId:1,packageId:1,versionId:1,packageName:'Fixture',symbol:'AAA',status:'running',subscriptionBindings:[]}]});
    if(url.pathname==='/orders/spec-daily-metrics')return json({items:[]});
    if(url.pathname==='/risk/exit/summary')return json({items:[],logs:[],orders:[],intents:[],timestamp:new Date().toISOString()});
    assert.fail(`Unexpected endpoint ${url.pathname}`);
  };
  function Harness(){
    const [open,setOpen]=useState(false),enabled=useCopilotAvailability();
    const [strategyLayout,setStrategyLayout]=useState(0),[exitLayout,setExitLayout]=useState(0);
    const token=useAppSelector(state=>state.auth.token),{scopeKey,getToken}=useAuthenticatedScope();
    return <><button onClick={()=>setOpen(value=>!value)}>Toggle Copilot</button>
      <button onClick={()=>setStrategyLayout(value=>value+1)}>Change strategy layout</button>
      <button onClick={()=>setExitLayout(value=>value+1)}>Change exit layout</button>
      <SpecStrategiesPanel key={`strategy-${strategyLayout}`} compact/>
      <ExitEngineCompactPanel key={`exit-${exitLayout}`} hidden token={token} sessionScope={scopeKey} tokenProvider={getToken} onOpenDetails={()=>{}}/>
      <CopilotDock id="test" open={open&&enabled} onClose={()=>setOpen(false)}><CopilotConversation scope={{domain:'chart',instrument:'AAA'}} embedded/></CopilotDock></>;
  }
  const relevant=()=>calls.filter(path=>path==='/specs/deployments'||path==='/orders/spec-daily-metrics'||path==='/risk/exit/summary');
  try{
    clearSessionCaches();setLanguage('en');
    const view=render(<Provider store={store}><MemoryRouter><Harness/></MemoryRouter></Provider>);
    await waitFor(()=>assert.deepEqual([...relevant()].sort(),['/orders/spec-daily-metrics','/risk/exit/summary','/specs/deployments']));
    const before=[...relevant()];
    await act(async()=>{fireEvent.click(view.getByText('Change strategy layout'));});
    await act(async()=>{fireEvent.click(view.getByText('Change exit layout'));});
    assert.deepEqual(relevant(),before,'layout remounts must reuse the existing reads');
    fireEvent.click(view.getByText('Toggle Copilot'));
    await waitFor(()=>assert(view.container.querySelector('[data-connected="true"]')));
    fireEvent.click(view.getByRole('button',{name:/Chats/}));
    await waitFor(()=>assert.equal(chatSignals.length,1));
    for(let i=0;i<3;i++)fireEvent.resize(window);
    await act(async()=>{store.dispatch({type:'renew'});await Promise.resolve();});
    fireEvent.keyDown(view.getByRole('menu'),{key:'Escape'});
    fireEvent.click(view.getByRole('button',{name:/Chats/}));
    assert.equal(chatSignals.length,1,'reopening a pending list must share its existing read');
    assert.equal(chatSignals[0].aborted,false,'a menu toggle and credential renewal must not discard an in-flight read');
    assert.deepEqual(relevant(),before,'a pending recent-chat read and layout cannot refresh unrelated snapshots');
    assert.equal(calls.filter(path=>path==='/copilot/status').length,1,'credential rotation does not reset discovery');
    assert.equal(signals.length,1);assert.equal(signals[0].aborted,false);
    await act(async()=>{finishChats();});
    fireEvent.keyDown(view.getByRole('menu'),{key:'Escape'});
    fireEvent.click(view.getByRole('button',{name:/Chats/}));
    assert.equal(chatSignals.length,2,'a subsequent open refreshes a completed list');
    await act(async()=>{finishChats();});
    fireEvent.keyDown(view.getByRole('menu'),{key:'Escape'});
    assert.deepEqual(relevant(),before);assert.equal(calls.filter(path=>path.endsWith('/resolve')).length,1);
    assert.equal(signals.length,1);assert(view.container.querySelector('[data-connected="true"]'));
    await act(async()=>{stream!.enqueue(new TextEncoder().encode('data: {"sequence":1,"type":"turn.completed","payload":{}}\n\n'));});
    await waitFor(()=>assert.equal(lastReadCredential,'Bearer renewed','push-triggered reads use the current credential'));
    assert.deepEqual(relevant(),before);
    await act(async()=>{Socket.instances[0].dispatchEvent(new Event('open'));});
    assert.deepEqual(relevant(),before,'another open notification on the same socket cannot trigger snapshot reads');
    await act(async()=>{Socket.instances[0].disconnect();});
    await waitFor(()=>assert.equal(Socket.instances.length,2),{timeout:7000});
    await waitFor(()=>assert.equal(relevant().length,before.length*2));
    for(const path of before)assert.equal(relevant().filter(value=>value===path).length,2,'each real reconnect gets one compensation read: '+path);
    assert.equal(signals.length,1,'the unrelated Copilot SSE remains open during websocket recovery');
  }finally{cleanup();clearSessionCaches();globalThis.fetch=originalFetch;globalThis.WebSocket=originalSocket;}
});

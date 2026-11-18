import assert from 'node:assert/strict';
import {it} from 'node:test';
import {clearSessionCaches} from '@services/sessionCache';
import {subscribePush,retryPush,type PushEvent} from './pushStream';

const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};

it('reports a retained terminal failure to a new observer without automatic retry',async()=>{
  const original=globalThis.fetch;let calls=0;const errors:string[][]=[[],[]];
  globalThis.fetch=async()=>{calls++;return new Response('{}',{status:403});};
  const attach=(index:number)=>subscribePush('/copilot/sessions/retained-denied/events',()=> 'token',0,{
    event:()=>{},connected:()=>assert.fail('denied stream cannot connect'),error:code=>errors[index].push(code)
  },'owner');
  try{
    attach(0);await flush();attach(1);await flush();
    assert.deepEqual(errors,[['COPILOT_STREAM_UNAVAILABLE'],['COPILOT_STREAM_UNAVAILABLE']]);
    assert.equal(calls,1,'a new observer must not automatically retry authorization failures');
  }finally{clearSessionCaches();await flush();globalThis.fetch=original;}
});

for(const status of [401,403,404,410])it(`explicit retry recovers retained peers after ${status} without losing cursor or owner isolation`,async()=>{
  const original=globalThis.fetch;let credential='expired';
  const requests:RequestInit[]=[],events:number[][]=[[],[]],opens:boolean[][]=[[],[]];
  let stream:ReadableStreamDefaultController<Uint8Array>|undefined;
  globalThis.fetch=async(_url,init)=>{
    requests.push(init!);
    return requests.length===1?new Response('{}',{status}):new Response(new ReadableStream({start(value){stream=value;}}));
  };
  const path='/copilot/sessions/recover/events';
  const attach=(index:number)=>subscribePush(path,()=>credential,index===0?17:10,{
    event:event=>events[index].push(event.sequence),connected:value=>opens[index].push(value),error:()=>{}
  },'owner');
  try{
    attach(0);await flush();attach(1);await flush();assert.equal(requests.length,1);
    credential='renewed';assert.equal(retryPush(path,'other-owner'),false);await flush();assert.equal(requests.length,1);
    assert.equal(retryPush(path,'owner'),true);assert.equal(retryPush(path,'owner'),false);await flush();
    assert.equal(requests.length,2,'one explicit retry restores the one shared transport');
    assert.equal((requests[1].headers as Record<string,string>).Authorization,'Bearer renewed');
    assert.equal((requests[1].headers as Record<string,string>)['Last-Event-ID'],'10');
    assert.deepEqual(opens,[[false],[false]]);
    stream!.enqueue(new TextEncoder().encode('data: {"sequence":11,"payload":{}}\n\ndata: {"sequence":18,"payload":{}}\n\n'));await flush();
    assert.deepEqual(events,[[18],[11,18]]);
    clearSessionCaches();retryPush(path,'owner');await flush();
    assert.equal(requests.length,2,'retry after logout cannot resurrect an old stream');
  }finally{clearSessionCaches();await flush();globalThis.fetch=original;}
});

it('does not deliver connected twice when a callback registers a peer observer',async()=>{
  const original=globalThis.fetch;let calls=0,peerOpened=0;
  globalThis.fetch=async()=>{calls++;return new Response(new ReadableStream());};
  try{
    subscribePush('/copilot/sessions/reentrant/events',()=> 'token',0,{
      event:()=>{},error:()=>{},connected:()=>{
        subscribePush('/copilot/sessions/reentrant/events',()=> 'token',0,{event:()=>{},error:()=>{},connected:()=>{peerOpened++;}},'owner');
      }
    },'owner');
    await flush();assert.equal(calls,1);assert.equal(peerOpened,1);
  }finally{clearSessionCaches();await flush();globalThis.fetch=original;}
});

it('shares/refcounts streams, replays per reader, renews credentials only on disconnect and clears on logout',async()=>{
  const originalFetch=globalThis.fetch,originalTimeout=globalThis.setTimeout,originalClear=globalThis.clearTimeout;
  const timers=new Map<number,()=>void>();let next=0,credential='first';
  const requests:Array<{init:RequestInit;stream:ReadableStreamDefaultController<Uint8Array>}>=[];
  globalThis.setTimeout=((fn:()=>void)=>{timers.set(++next,fn);return next;}) as unknown as typeof setTimeout;
  globalThis.clearTimeout=((id:number)=>{timers.delete(id);}) as unknown as typeof clearTimeout;
  globalThis.fetch=async(_url,init)=>new Response(new ReadableStream({start(stream){requests.push({init:init!,stream});}}));
  const observed:number[][]=[[],[],[]],opens:boolean[][]=[[],[],[]];
  const attach=(index:number,cursor:number,owner='owner')=>subscribePush('/copilot/sessions/s/events',()=>credential,cursor,{
    event:event=>observed[index].push(event.sequence),connected:value=>opens[index].push(value),error:()=>{}
  },owner);
  const send=async(sequence:number)=>{
    const event:PushEvent={sequence,type:'turn.completed',payload:{}};
    requests[requests.length-1].stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\r\n\r\n`));await flush();
  };
  const runTimers=async()=>{const ready=[...timers.values()];timers.clear();ready.forEach(fn=>fn());await flush();};
  try{
    const first=attach(0,0);await flush();const second=attach(1,0);await flush();
    assert.equal(requests.length,1);await send(1);assert.deepEqual(observed.slice(0,2),[[1],[1]]);
    first();credential='renewed';await runTimers();assert.equal(requests.length,1,'remaining view keeps the original connection');
    await send(2);assert.deepEqual(observed[0],[1]);assert.deepEqual(observed[1],[1,2]);
    const replacement=attach(0,1);await flush();assert.equal(requests.length,1);assert.deepEqual(observed[0],[1,2],'new reader receives bounded local replay');
    requests[0].stream.close();await flush();await runTimers();assert.equal(requests.length,2);
    assert.equal((requests[1].init.headers as Record<string,string>).Authorization,'Bearer renewed');
    assert.equal((requests[1].init.headers as Record<string,string>)['Last-Event-ID'],'2');
    await send(2);await send(3);assert.deepEqual(observed[0],[1,2,3]);assert.deepEqual(observed[1],[1,2,3]);
    assert.deepEqual(opens[1],[false,true]);
    second();replacement();const strict=attach(0,3);await runTimers();assert.equal(requests.length,2,'immediate effect replacement reclaims the connection');
    const other=attach(2,0,'other-binding');await flush();assert.equal(requests.length,3,'binding identities never share');
    strict();await runTimers();assert.equal(requests[1].init.signal?.aborted,true);assert.equal(requests[2].init.signal?.aborted,false);
    clearSessionCaches();await flush();assert.equal(requests[2].init.signal?.aborted,true);other();await runTimers();
    const fresh=attach(2,0);await flush();assert.equal(requests.length,4,'new login cannot reuse a previous owner transport');fresh();await runTimers();
  }finally{clearSessionCaches();globalThis.fetch=originalFetch;globalThis.setTimeout=originalTimeout;globalThis.clearTimeout=originalClear;}
});

it('rewinds one transport when a new reader predates its replay and handles split CRLF frames',async()=>{
  const original=globalThis.fetch;const requests:Array<{init:RequestInit;stream:ReadableStreamDefaultController<Uint8Array>}>=[];
  globalThis.fetch=async(_url,init)=>new Response(new ReadableStream({start(stream){requests.push({init:init!,stream});}}));
  const first:number[]=[],second:number[]=[];
  const handlers=(rows:number[])=>({event:(event:PushEvent)=>rows.push(event.sequence),connected:()=>{},error:()=>{}});
  try{
    subscribePush('/agent/sessions/s/events',()=> 'token',10,handlers(first),'owner');await flush();
    subscribePush('/agent/sessions/s/events',()=> 'token',5,handlers(second),'owner');await flush();
    assert.equal(requests.length,2);assert.equal(requests[0].init.signal?.aborted,true);
    assert.equal((requests[1].init.headers as Record<string,string>)['Last-Event-ID'],'5');
    const encoder=new TextEncoder(),stream=requests[1].stream;
    for(const sequence of [6,10,11]){
      stream.enqueue(encoder.encode(`data: ${JSON.stringify({sequence,payload:{}})}\r`));await flush();
      stream.enqueue(encoder.encode('\n\r\n'));await flush();
    }
    assert.deepEqual(first,[11]);assert.deepEqual(second,[6,10,11]);
  }finally{clearSessionCaches();await flush();globalThis.fetch=original;}
});

it('does not retry terminal authorization failures or a late response after last unsubscribe',async()=>{
  const original=globalThis.fetch;let calls=0;const errors:string[]=[];
  globalThis.fetch=async()=>{calls++;return new Response('{}',{status:403});};
  try{
    const off=subscribePush('/copilot/sessions/denied/events',()=> 'token',0,{event:()=>{},connected:()=>{},error:code=>errors.push(code)},'owner');
    await flush();assert.equal(calls,1);assert.equal(errors.length,1);off();
    let finish:(response:Response)=>void=()=>{};
    globalThis.fetch=()=>new Promise(resolve=>{finish=resolve;});
    const off2=subscribePush('/copilot/sessions/late/events',()=> 'token',0,{event:()=>assert.fail(),connected:()=>assert.fail(),error:()=>assert.fail()},'owner');
    off2();clearSessionCaches();finish(new Response(new ReadableStream({start(controller){controller.close();}})));await flush();
  }finally{clearSessionCaches();globalThis.fetch=original;}
});

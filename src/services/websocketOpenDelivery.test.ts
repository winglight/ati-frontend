import assert from 'node:assert/strict';
import {it} from 'node:test';

it('delivers one open per subscriber/socket, including reentrant registration and queued late delivery',async()=>{
  const originalSocket=globalThis.WebSocket,originalTimeout=globalThis.setTimeout,originalClear=globalThis.clearTimeout;
  const windowTimeout=window.setTimeout,windowClear=window.clearTimeout;
  const timers=new Map<number,{run:()=>void;delay:number}>();let sequence=0;
  const timeout=((run:()=>void,delay=0)=>{timers.set(++sequence,{run,delay});return sequence;}) as unknown as typeof setTimeout;
  const clear=((id:number)=>{timers.delete(id);}) as unknown as typeof clearTimeout;
  globalThis.setTimeout=timeout;globalThis.clearTimeout=clear;
  window.setTimeout=timeout as unknown as typeof window.setTimeout;window.clearTimeout=clear as unknown as typeof window.clearTimeout;
  class Socket extends EventTarget {
    static OPEN=1;static CONNECTING=0;static CLOSED=3;static instances:Socket[]=[];
    readyState=0;sent:string[]=[];
    constructor(){super();Socket.instances.push(this);}
    open(){this.readyState=1;this.dispatchEvent(new Event('open'));}
    send(data:string){this.sent.push(data);}
    close(){this.readyState=3;}
    disconnect(){this.readyState=3;const event=new Event('close');Object.assign(event,{code:1006,reason:'test disconnect',wasClean:false});this.dispatchEvent(event);}
  }
  globalThis.WebSocket=Socket as unknown as typeof WebSocket;
  const stops:Array<()=>void>=[];
  try{
    const {subscribeWebSocket}=await import('./websocketHub');
    const counts={first:0,reentrant:0,late:0};let registered=false;
    const first=subscribeWebSocket({name:'open-delivery',tokenProvider:()=> 'test',onOpen:()=>{
      counts.first++;
      if(!registered){registered=true;const nested=subscribeWebSocket({name:'nested',tokenProvider:()=> 'test',onOpen:()=>{counts.reentrant++;}});stops.push(nested.dispose);}
    }});stops.push(first.dispose);
    const socket=Socket.instances[0];socket.open();await Promise.resolve();
    assert.deepEqual(counts,{first:1,reentrant:1,late:0},'a subscriber registered inside open must not receive both loop delivery and queued delivery');
    socket.open();await Promise.resolve();
    assert.deepEqual(counts,{first:1,reentrant:1,late:0},'duplicate notification on the same socket is not a reconnect');
    const late=subscribeWebSocket({name:'late',tokenProvider:()=> 'test',onOpen:()=>{counts.late++;}});stops.push(late.dispose);
    socket.disconnect();await Promise.resolve();
    assert.equal(counts.late,0,'queued notification from an already closed socket must not be delivered');
    const reconnect=[...timers].find(([,timer])=>timer.delay===5000);assert(reconnect);
    timers.delete(reconnect[0]);reconnect[1].run();Socket.instances[1].open();await Promise.resolve();
    assert.deepEqual(counts,{first:2,reentrant:2,late:1},'a new physical socket still notifies every live subscriber exactly once');
    assert.equal(socket.sent.filter(raw=>JSON.parse(raw).type==='auth').length,1);
  }finally{
    stops.reverse().forEach(stop=>stop());globalThis.WebSocket=originalSocket;globalThis.setTimeout=originalTimeout;globalThis.clearTimeout=originalClear;window.setTimeout=windowTimeout;window.clearTimeout=windowClear;
  }
});

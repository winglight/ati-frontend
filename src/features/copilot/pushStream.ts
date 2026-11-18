import { resolveRequestUrl } from '@services/config';
import { getCacheGeneration, registerSessionCache } from '@services/sessionCache';
import { AuthApiError, SessionSupersededError } from '../../utils/auth-session';

export interface PushEvent {createdAt?:number;sequence:number;type?:string;payload:Record<string,unknown>}
export interface PushHandlers {event:(event:PushEvent)=>void;hint?:()=>void;connected:(reconnected:boolean)=>void;error:(code:string)=>void}
interface Listener {token:()=>string|null;cursor:number;handlers:PushHandlers;opened:boolean;openedEpoch?:number}
const streams = new Map<string, SharedPush>();
const MAX_BYTES = 4 * 1024 * 1024;

/** One authenticated transport per login/binding/session; each observer owns its cursor. */
class SharedPush {
  listeners = new Set<Listener>();
  private controller?: AbortController;
  private reader?: ReadableStreamDefaultReader<Uint8Array>;
  private timer?: ReturnType<typeof setTimeout>;
  private release?: ReturnType<typeof setTimeout>;
  private epoch = 0;
  private attempt = 0;
  private connected = false;
  private terminal = false;
  private cursor: number;
  private floor: number;
  private replay: Array<{event:PushEvent;bytes:number}> = [];
  private bytes = 0;

  constructor(private key:string, private path:string, cursor:number) {this.cursor=cursor;this.floor=cursor;}

  add(listener:Listener) {
    if(this.release)clearTimeout(this.release);
    this.release=undefined;
    this.listeners.add(listener);
    if(listener.cursor < this.floor) {
      // The bounded replay no longer covers this reader. Rewind the ONE
      // transport; existing readers deduplicate the server replay themselves.
      this.stopTransport();
      this.cursor=Math.min(...[...this.listeners].map(item=>item.cursor));
      this.floor=this.cursor;this.replay=[];this.bytes=0;
    } else {
      for(const {event} of this.replay)this.deliver(listener,event);
      if(this.connected)this.opened(listener);
    }
    if(this.terminal)listener.handlers.error('COPILOT_STREAM_UNAVAILABLE');
    else if(!this.controller&&!this.timer)void this.connect();
    return ()=>{
      this.listeners.delete(listener);
      if(this.listeners.size)return;
      // React effect replacement/StrictMode can immediately reclaim the same
      // connection. An actually closed last view releases it next task.
      if(this.terminal||this.timer)this.dispose();
      else this.release=setTimeout(()=>{if(!this.listeners.size)this.dispose();},0);
    };
  }

  retryTerminal() {
    if(!this.terminal||!this.listeners.size)return false;
    // Only an explicit user retry can reopen a terminal failure. Keep the
    // shared identity and replay cursor so surviving peers recover together.
    this.stopTransport();this.terminal=false;this.attempt=0;
    void this.connect();
    return true;
  }

  private opened(listener:Listener) {
    if(listener.openedEpoch===this.epoch)return;
    const reconnected=listener.opened;
    listener.openedEpoch=this.epoch;listener.opened=true;
    listener.handlers.connected(reconnected);
  }
  private deliver(listener:Listener,event:PushEvent) {
    if(event.sequence<=listener.cursor)return;
    listener.handlers.event(event);listener.cursor=event.sequence;
  }
  private stopTransport() {
    this.epoch++;this.connected=false;
    this.controller?.abort();this.controller=undefined;
    void this.reader?.cancel().catch(()=>undefined);this.reader=undefined;
    if(this.timer)clearTimeout(this.timer);this.timer=undefined;
  }
  dispose() {
    this.stopTransport();
    if(this.release)clearTimeout(this.release);
    this.listeners.clear();this.replay=[];this.bytes=0;
    if(streams.get(this.key)===this)streams.delete(this.key);
  }
  private async connect() {
    const epoch=++this.epoch,controller=new AbortController();this.controller=controller;
    const current=()=>epoch===this.epoch&&!controller.signal.aborted;
    let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
    try {
      const credential=[...this.listeners].map(item=>item.token()).find(Boolean);
      if(!credential){this.terminal=true;throw new Error('COPILOT_STREAM_UNAVAILABLE');}
      const response=await fetch(resolveRequestUrl(this.path),{headers:{Accept:'text/event-stream',Authorization:'Bearer '+credential,'Last-Event-ID':String(this.cursor)},credentials:'include',signal:controller.signal});
      if(!current())return;
      if(!response.ok){
        this.terminal=[401,403,404,410].includes(response.status);
        throw new Error('COPILOT_STREAM_UNAVAILABLE');
      }
      if(!response.body)throw new Error('COPILOT_STREAM_UNAVAILABLE');
      this.connected=true;this.attempt=0;
      for(const item of this.listeners)this.opened(item);
      reader=response.body.getReader();this.reader=reader;
      const decoder=new TextDecoder();let buffer='';
      while(current()) {
        const chunk=await reader.read();if(!current()||chunk.done)break;
        buffer=(buffer+decoder.decode(chunk.value,{stream:true})).replace(/\r\n/g,'\n');
        if(buffer.length>MAX_BYTES)throw new Error('COPILOT_EVENT_TOO_LARGE');
        let boundary:number;
        while((boundary=buffer.indexOf('\n\n'))>=0) {
          const frame=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2);
          const data=frame.split('\n').filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
          if(!data)continue;
          const event=JSON.parse(data) as PushEvent;
          if(!Number.isSafeInteger(event.sequence)&&typeof event.type==='string'){
            for(const item of this.listeners)item.handlers.hint?.();continue;
          }
          if(!Number.isSafeInteger(event.sequence)||event.sequence<=this.cursor||!event.payload||typeof event.payload!=='object')continue;
          this.cursor=event.sequence;this.replay.push({event,bytes:data.length});this.bytes+=data.length;
          while(this.replay.length>1024||this.bytes>MAX_BYTES){const old=this.replay.shift()!;this.floor=old.event.sequence;this.bytes-=old.bytes;}
          for(const item of this.listeners)this.deliver(item,event);
        }
      }
    } catch(error) {
      if(!current())return;
      if(error instanceof SessionSupersededError){this.dispose();return;}
      if(error instanceof AuthApiError&&error.status===401)this.terminal=true;
      for(const item of [...this.listeners])item.handlers.error('COPILOT_STREAM_UNAVAILABLE');
    } finally {
      if(reader){await reader.cancel().catch(()=>undefined);reader.releaseLock();}
      if(current()){
        this.reader=undefined;this.controller=undefined;this.connected=false;
        if(!this.terminal&&this.listeners.size)this.timer=setTimeout(()=>{this.timer=undefined;void this.connect();},Math.min(20000,1000*2**this.attempt++)+Math.random()*250);
      }
    }
  }
}

registerSessionCache(()=>{for(const stream of streams.values())stream.dispose();});

/** Retry one owned shared stream after an explicit Reconnect action. */
export function retryPush(path:string,ownerKey:string) {
  return streams.get(JSON.stringify([getCacheGeneration(),ownerKey,path]))?.retryTerminal()??false;
}

export function subscribePush(path:string,token:()=>string|null,cursor:number,handlers:PushHandlers,ownerKey?:string) {
  // Legacy callers remain isolated by credential; owned consumers provide a
  // stable login/binding key so access-token renewal does not replace a stream.
  const key=JSON.stringify([getCacheGeneration(),ownerKey??token(),path]);
  let stream=streams.get(key);
  if(!stream){stream=new SharedPush(key,path,cursor);streams.set(key,stream);}
  return stream.add({token,cursor,handlers,opened:false});
}

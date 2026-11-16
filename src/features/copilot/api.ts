import {CopilotSessionMap} from './sessionMap';
import { resolveRequestUrl } from '@services/config';
import { registerSessionCache } from '@services/sessionCache';
import { AuthApiError, SessionSupersededError } from '../../utils/auth-session';

export type CopilotScope = Record<string,string|number|null>;
export interface CopilotChat {id:string;scope:CopilotScope;title:string;updatedAt:number;cursor:number;activeTurn:string|null}
export const chatSelections=new CopilotSessionMap<CopilotScope>('ati.copilot.chats.v1',(value):value is CopilotScope=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value)&&Object.values(value as object).every(item=>item===null||['string','number'].includes(typeof item)));
export interface CopilotTurn {
  id:string; contextId?:string|null; requestId:string; feature:string; state:string; createdAt:number; respondedAt?:number|null;
  input:{text:string;feature:string;constraints?:Record<string,unknown>};
  result:Record<string,unknown>|null; errorCode:string|null;
}
export interface Capabilities {authorized:boolean;reasonCode:string|null;modes:string[];agentMode:boolean;features:Array<{id:string;title:string}>}
export class CopilotApiError extends Error {
  constructor(public code:string,public status:number){super(code);}
}
export async function copilotRequest<T>(path:string,token:string,options:RequestInit={}):Promise<T>{
  const response=await fetch(resolveRequestUrl('/copilot/'+path),{...options,credentials:'include',headers:{Accept:'application/json',Authorization:'Bearer '+token,'X-ATI-CSRF':'1',...(options.body?{'Content-Type':'application/json'}:{}),...options.headers}});
  const result=await response.json().catch(()=>null);
  if(!response.ok)throw new CopilotApiError(result?.detail?.code||'COPILOT_UNAVAILABLE',response.status);
  return result as T;
}
export interface PendingRequest {session:string;requestId:string;payload:{text:string;feature:string;constraints:Record<string,unknown>};acceptedId?:string}
export const pendingRequests=new CopilotSessionMap<PendingRequest>('ati.copilot.pending.v1',(value):value is PendingRequest=>{
  if(!value||typeof value!=='object')return false;
  const item=value as PendingRequest;
  return typeof item.session==='string'&&item.session.length<=64&&typeof item.requestId==='string'&&item.requestId.length<=128&&Boolean(item.payload)&&typeof item.payload.text==='string'&&item.payload.text.length<=20000&&['chat','strategy.generate','plan.prepare'].includes(item.payload.feature)&&Boolean(item.payload.constraints)&&typeof item.payload.constraints==='object';
});
export const composerDrafts=new CopilotSessionMap<string>('ati.copilot.drafts.v1',(value):value is string=>typeof value==='string'&&value.length<=20000);
registerSessionCache(()=>{pendingRequests.clear();composerDrafts.clear();chatSelections.clear();});

/** Authenticated SSE. Timers retry a broken push connection, never poll status. */
export interface PushEvent {createdAt?:number;sequence:number;type?:string;payload:Record<string,unknown>}
export interface PushHandlers {event:(event:PushEvent)=>void;hint?:()=>void;connected:(reconnected:boolean)=>void;error:(code:string)=>void}
export function subscribeCopilot(session:string,token:()=>string|null,cursor:number,handlers:{event:(event:{sequence:number;type:string;payload:Record<string,unknown>})=>void;connected:(reconnected:boolean)=>void;error:(code:string)=>void}){
 return subscribePush(`/copilot/sessions/${encodeURIComponent(session)}/events`,token,cursor,{...handlers,event:event=>{if(typeof event.type==='string')handlers.event({...event,type:event.type});}});
}
export function subscribePush(path:string,token:()=>string|null,cursor:number,handlers:PushHandlers){
  let closed=false,controller:AbortController|undefined,timer:ReturnType<typeof setTimeout>|undefined,attempt=0,opened=false;
  const connect=async()=>{
    controller=new AbortController();
    try{
      const credential=token();if(!credential)return;
      const response=await fetch(resolveRequestUrl(path),{headers:{Accept:'text/event-stream',Authorization:'Bearer '+credential,'Last-Event-ID':String(cursor)},credentials:'include',signal:controller.signal});
      if(!response.ok){
        if([401,403,404,410].includes(response.status))closed=true;
        throw new CopilotApiError('COPILOT_STREAM_UNAVAILABLE',response.status);
      }
      if(!response.body)throw new Error('COPILOT_STREAM_UNAVAILABLE');
      handlers.connected(opened);opened=true;attempt=0;
      const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
      try{
        while(!closed){
          const chunk=await reader.read();if(chunk.done)break;
          buffer+=decoder.decode(chunk.value,{stream:true}).replace(/\r\n/g,'\n');
          if(buffer.length>4*1024*1024)throw new Error('COPILOT_EVENT_TOO_LARGE');
          let boundary:number;
          while((boundary=buffer.indexOf('\n\n'))>=0){
            const frame=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2);
            const data=frame.split('\n').filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
            if(!data)continue;
            const event=JSON.parse(data) as PushEvent;
            if(!Number.isSafeInteger(event.sequence)&&typeof event.type==='string'){handlers.hint?.();continue;}
            if(Number.isSafeInteger(event.sequence)&&event.sequence>cursor&&Boolean(event.payload)&&typeof event.payload==='object'){
              cursor=event.sequence;handlers.event(event);
            }
          }
        }
      }finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
    }catch(error){
      // The central guard can reject before transport when refresh definitively
      // ends the session. Stop here too; never retry a stale owner's stream.
      if(error instanceof SessionSupersededError){closed=true;return;}
      if(error instanceof AuthApiError&&error.status===401)closed=true;
      if(!controller.signal.aborted)handlers.error(error instanceof CopilotApiError?error.code:'COPILOT_STREAM_UNAVAILABLE');
    }
    if(!closed)timer=setTimeout(()=>{void connect();},Math.min(20000,1000*2**attempt++)+Math.random()*250);
  };
  void connect();
  return ()=>{closed=true;controller?.abort();if(timer)clearTimeout(timer);};
}

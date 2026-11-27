import {resolveRequestUrl} from '@services/config';
import {registerSessionCache} from '@services/sessionCache';
import {CopilotApiError,type PushEvent} from './api';
import {CopilotSessionMap} from './sessionMap';

export interface NativeSession {id:string;nativeSessionId:string|null;nativeModel?:string|null;nativePrepared?:boolean;provider:string;deviceKey:string;writerEpoch:number;writerOwned:boolean}
export interface NativePacket {id?:string|number;method:string;atiRequestToken?:string;params:Record<string,any>}
export interface NativeReceipt {state:string;result:Record<string,any>|null;session:NativeSession}
export interface NativeCapabilities {available:boolean;reasonCode?:string;provider?:string;deviceId?:string;workspace?:string;durableScheduler?:boolean;taskManagement?:boolean;attachExisting?:boolean}
export interface NativeMutation {path:string;body:{requestId:string;writerId:string;writerEpoch:number;method:string;params:Record<string,unknown>};preserveDraft?:boolean}
export const nativeWriters=new CopilotSessionMap<string>('ati.copilot.native-writers.v1',(value):value is string=>typeof value==='string'&&/^[0-9a-f-]{32,40}$/.test(value));
export const nativeModes=new CopilotSessionMap<'default'|'plan'>('ati.copilot.native-modes.v1',(value):value is 'default'|'plan'=>value==='default'||value==='plan');
export const nativePending=new CopilotSessionMap<NativeMutation>('ati.copilot.native-pending.v1',(value):value is NativeMutation=>{
 if(!value||typeof value!=='object')return false;const item=value as NativeMutation;
 return typeof item.path==='string'&&/^sessions\/[0-9a-f]{32}\/commands$/.test(item.path)&&Boolean(item.body)&&typeof item.body.requestId==='string'&&typeof item.body.writerId==='string'&&Number.isSafeInteger(item.body.writerEpoch)&&typeof item.body.method==='string'&&Boolean(item.body.params)&&typeof item.body.params==='object'
  &&(item.preserveDraft===undefined||typeof item.preserveDraft==='boolean');
});
registerSessionCache(()=>{nativeWriters.clear();nativePending.clear();nativeModes.clear();});
export async function nativeRequest<T>(path:string,token:string,options:RequestInit={}):Promise<T>{
 const response=await fetch(resolveRequestUrl('/agent/'+path),{...options,credentials:'include',headers:{Accept:'application/json',Authorization:'Bearer '+token,'X-ATI-CSRF':'1',...(options.body?{'Content-Type':'application/json'}:{}),...options.headers}});
 const value=await response.json().catch(()=>null);
 if(!response.ok)throw new CopilotApiError(value?.detail?.code||'AGENT_UNAVAILABLE',response.status);
 return value as T;
}

export function visibleNative(packet:NativePacket){return !packet.method.includes('reasoning')&&!['reasoning','reasoningSummary'].includes(packet.params?.item?.type);}
export function mergeNativeEvents(previous:PushEvent[],incoming:PushEvent[]){
 const rows=new Map(previous.map(row=>[row.sequence,row]));for(const row of incoming)if(visibleNative(row.payload as unknown as NativePacket))rows.set(row.sequence,row);
 return [...rows.values()].sort((a,b)=>a.sequence-b.sequence);
}
function nativeUserText(value:string){
 try{const parsed=JSON.parse(value);if(['ati.copilot.agent-turn/1','ati.agent.scheduled-task/1'].includes(parsed.schema)&&typeof parsed.userMessage==='string')return parsed.userMessage;}catch{}return value;
}
export function nativePresentation(rows:PushEvent[]){
 const messages=new Map<string,{role:string;text:string;createdAt?:number}>(),tools:NativePacket[]=[],pending=new Map<string,NativePacket>();let activeTurn:string|null=null;
 for(const row of rows){
  const packet=row.payload as unknown as NativePacket;if(!visibleNative(packet))continue;const params=packet.params||{},item=params.item||{};
  if(packet.method==='turn/started')activeTurn=params.turn?.id||null;
  if(packet.method==='turn/completed'&&params.turn?.id===activeTurn)activeTurn=null;
  if(packet.atiRequestToken)pending.set(packet.atiRequestToken,packet);
  if(packet.method==='ati/requestExpired')pending.delete(params.requestToken);
  if(packet.method==='serverRequest/resolved')for(const [token,request] of pending)if(request.id===params.requestId)pending.delete(token);
  const stamp=(prior?:{createdAt?:number})=>{const at=prior?.createdAt ?? row.createdAt;return typeof at==='number'&&Number.isFinite(at)&&at>0?{createdAt:at}:{};};
  if(packet.method==='item/agentMessage/delta'){
   const key=params.itemId||params.turnId||'native-message',prior=messages.get(key);
   messages.set(key,{role:'assistant',text:(prior?.text||'')+String(params.delta||''),...stamp(prior)});
  }
  if(['item/started','item/completed'].includes(packet.method)){
   if(item.type==='agentMessage'&&typeof item.text==='string')messages.set(item.id,{role:'assistant',text:item.text,...stamp(messages.get(item.id))});
   else if(item.type==='userMessage')messages.set(item.id,{role:'user',text:(item.content||[]).filter((part:any)=>part.type==='text').map((part:any)=>nativeUserText(String(part.text))).join('\n'),...stamp(messages.get(item.id))});
   else tools.push(packet);
  }else if(!['item/agentMessage/delta','serverRequest/resolved','ati/eventFiltered'].includes(packet.method))tools.push(packet);
 }
 return {messages:[...messages.entries()],tools,pending:[...pending.values()],activeTurn};
}

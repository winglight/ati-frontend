import {CopilotSessionMap} from './sessionMap';
import { resolveRequestUrl } from '@services/config';
import { registerSessionCache } from '@services/sessionCache';
import { subscribePush, type PushEvent, type PushHandlers } from './pushStream';
export { subscribePush, type PushEvent, type PushHandlers };
export { retryPush } from './pushStream';

export type CopilotScope = Record<string,string|number|null>;
export interface CopilotChat {id:string;scope:CopilotScope;title:string;updatedAt:number;cursor:number;activeTurn:string|null}
export interface AnalysisContext {instrument:string;timeframe:string}
export const chatSelections=new CopilotSessionMap<CopilotScope>('ati.copilot.chats.v1',(value):value is CopilotScope=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value)&&Object.values(value as object).every(item=>item===null||['string','number'].includes(typeof item)));
const isAnalysisContext=(value:unknown):value is AnalysisContext=>{
  if(!value||typeof value!=='object')return false;
  const {instrument,timeframe}=value as Partial<AnalysisContext>;
  return typeof instrument==='string'&&instrument.length>0&&instrument.length<=64&&typeof timeframe==='string'&&timeframe.length>0&&timeframe.length<=16;
};
export const analysisContexts=new CopilotSessionMap<AnalysisContext>('ati.copilot.analysis-context.v1',isAnalysisContext);

export function withAnalysisContext(scope:CopilotScope,context?:AnalysisContext):CopilotScope {
  if(!context)return scope;
  const result:CopilotScope={...scope,...context};
  if(context.instrument!==String(scope.instrument??'').trim().toUpperCase()){
    for(const name of ['deploymentId','objectType','objectId','subjectId','legsJson'])delete result[name];
  }
  return result;
}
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
export interface PendingRequest {session:string;requestId:string;payload:{text:string;feature:string;constraints:Record<string,unknown>;analysisContext?:AnalysisContext};acceptedId?:string}
export const pendingRequests=new CopilotSessionMap<PendingRequest>('ati.copilot.pending.v1',(value):value is PendingRequest=>{
  if(!value||typeof value!=='object')return false;
  const item=value as PendingRequest;
  return typeof item.session==='string'&&item.session.length<=64&&typeof item.requestId==='string'&&item.requestId.length<=128&&Boolean(item.payload)&&typeof item.payload.text==='string'&&item.payload.text.length<=20000&&['chat','strategy.generate','plan.prepare'].includes(item.payload.feature)&&Boolean(item.payload.constraints)&&typeof item.payload.constraints==='object'&&(item.payload.analysisContext===undefined||isAnalysisContext(item.payload.analysisContext));
});
export const composerDrafts=new CopilotSessionMap<string>('ati.copilot.drafts.v1',(value):value is string=>typeof value==='string'&&value.length<=20000);
registerSessionCache(()=>{pendingRequests.clear();composerDrafts.clear();chatSelections.clear();analysisContexts.clear();});

/** Shared authenticated SSE with per-consumer replay cursors. */
export function subscribeCopilot(session:string,token:()=>string|null,cursor:number,handlers:{event:(event:{sequence:number;type:string;payload:Record<string,unknown>})=>void;connected:(reconnected:boolean)=>void;error:(code:string)=>void},ownerKey?:string){
 return subscribePush(`/copilot/sessions/${encodeURIComponent(session)}/events`,token,cursor,{...handlers,event:event=>{if(typeof event.type==='string')handlers.event({...event,type:event.type});}},ownerKey);
}

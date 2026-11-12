import {CopilotSessionMap} from './sessionMap';
import {useSyncExternalStore} from 'react';
import {registerSessionCache} from '@services/sessionCache';
import {copilotRequest,CopilotApiError} from './api';

export interface CandidateMutation {kind:'edit'|'adopt';path:string;body:Record<string,unknown>;sending:boolean;error?:string}
const pending=new CopilotSessionMap<CandidateMutation>('ati.copilot.candidate-writes.v1',(value):value is CandidateMutation=>{
  if(!value||typeof value!=='object')return false;
  const item=value as CandidateMutation;
  return ['edit','adopt'].includes(item.kind)&&typeof item.path==='string'&&/^artifacts\/[A-Za-z0-9_-]{1,64}\/(versions|adopt)$/.test(item.path)&&Boolean(item.body)&&typeof item.body==='object'&&typeof item.body.requestId==='string';
},value=>({...value,sending:false,error:'COPILOT_REQUEST_OUTCOME_UNKNOWN'})),listeners=new Set<()=>void>();
export const candidateDrafts=new CopilotSessionMap<{version:number;text:string}>('ati.copilot.candidate-drafts.v1',(value):value is {version:number;text:string}=>{
  if(!value||typeof value!=='object')return false;const item=value as {version:number;text:string};
  return Number.isSafeInteger(item.version)&&item.version>=1&&typeof item.text==='string'&&item.text.length<=240000;
});
const emit=()=>listeners.forEach(listener=>listener());
export function useCandidateMutation(key:string){return useSyncExternalStore(listener=>{listeners.add(listener);return()=>listeners.delete(listener);},()=>pending.get(key));}
export function acknowledgeCandidateMutation(key:string){pending.delete(key);emit();}
export async function submitCandidateMutation<T>(key:string,token:string,mutation:Omit<CandidateMutation,'sending'>):Promise<T|undefined>{
  const previous=pending.get(key);
  if(previous?.sending)return;
  const current:CandidateMutation={...(previous||mutation),sending:true,error:undefined};
  pending.set(key,current);emit();
  try{
    const result=await copilotRequest<T>(current.path,token,{method:'POST',body:JSON.stringify(current.body)});
    if(pending.get(key)===current)acknowledgeCandidateMutation(key);
    return result;
  }catch(error){
    if(pending.get(key)===current){
      if(error instanceof CopilotApiError&&error.status<500)pending.delete(key);
      else pending.set(key,{...current,sending:false,error:'COPILOT_REQUEST_OUTCOME_UNKNOWN'});
      emit();
    }
    throw error;
  }
}
registerSessionCache(()=>{pending.clear();candidateDrafts.clear();emit();});

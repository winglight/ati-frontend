import {useSyncExternalStore} from 'react';
import {registerSessionCache} from '@services/sessionCache';
import {copilotRequest,CopilotApiError} from './api';

export interface CandidateMutation {kind:'edit'|'adopt';path:string;body:Record<string,unknown>;sending:boolean;error?:string}
const pending=new Map<string,CandidateMutation>(),listeners=new Set<()=>void>();
export const candidateDrafts=new Map<string,{version:number;text:string}>();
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

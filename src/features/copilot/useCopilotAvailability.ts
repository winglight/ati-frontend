import {useEffect,useState} from 'react';
import {useAuthenticatedScope} from '../../hooks/useAuthenticatedScope';
import {copilotRequest} from './api';

/** Deployment discovery is read on entry/auth changes, never polled. */
export function useCopilotAvailability(){
  const {scopeKey,getToken}=useAuthenticatedScope();
  const [enabled,setEnabled]=useState(false);
  useEffect(()=>{
    setEnabled(false);
    const token=getToken();
    if(!token)return;
    const controller=new AbortController();
    void copilotRequest<{enabled:boolean}>('status',token,{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted)setEnabled(value.enabled===true);})
      .catch(()=>undefined);
    return()=>controller.abort();
  },[scopeKey,getToken]);
  return enabled;
}

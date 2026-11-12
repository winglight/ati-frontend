import {useEffect,useState} from 'react';
import {useAppSelector} from '@store/hooks';
import {copilotRequest} from './api';

/** Deployment discovery is read on entry/auth changes, never polled. */
export function useCopilotAvailability(){
  const token=useAppSelector(state=>state.auth.token);
  const [enabled,setEnabled]=useState(false);
  useEffect(()=>{
    setEnabled(false);
    if(!token)return;
    const controller=new AbortController();
    void copilotRequest<{enabled:boolean}>('status',token,{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted)setEnabled(value.enabled===true);})
      .catch(()=>undefined);
    return()=>controller.abort();
  },[token]);
  return enabled;
}

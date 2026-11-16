import {useCallback,useEffect,useId,useState} from 'react';
import Modal from '@components/modals/Modal';
import {useTranslation} from '@i18n';
import {resolveRequestUrl} from '@services/config';
import {registerSessionCache} from '@services/sessionCache';
import {CopilotSessionMap} from './sessionMap';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';

type Policy={mode:'OFF'|'ADVISORY'|'REQUIRED';assets:string[];timeoutSeconds:number;ttlSeconds:number;revision:number};
type Write=Omit<Policy,'revision'>&{expectedRevision:number};
const pending=new CopilotSessionMap<Write>('ati.copilot.policy-pending.v1',(value):value is Write=>Boolean(value)&&typeof value==='object'&&['OFF','ADVISORY','REQUIRED'].includes((value as Write).mode)&&Number.isSafeInteger((value as Write).expectedRevision));
registerSessionCache(()=>pending.clear());

export default function AssessmentSettings({open,onClose,token,ownerKey}:{open:boolean;onClose:()=>void;token:string;ownerKey:string}){
 const {t}=useTranslation(),id=useId();
 const [policy,setPolicy]=useState<Policy|null>(null),[enabled,setEnabled]=useState(false),[before,setBefore]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[uncertain,setUncertain]=useState(false);
 const request=useCallback(async(method='GET',body?:Write,signal?:AbortSignal)=>{
  const response=await fetch(resolveRequestUrl('/ai/assessment-policy'),{method,signal,credentials:'include',headers:{Accept:'application/json',Authorization:'Bearer '+token,'X-ATI-CSRF':'1',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const value=await response.json();if(!response.ok)throw Object.assign(new Error(value.detail?.code||'COPILOT_UNAVAILABLE'),{status:response.status});return value as Policy;
 },[token]);
 const load=useCallback(async(signal?:AbortSignal)=>{
  setBusy(true);setError(null);
  try{
   const value=await request('GET',undefined,signal);if(signal?.aborted)return;
   const saved=pending.get(ownerKey);
   if(saved&&(value.revision>saved.expectedRevision))pending.delete(ownerKey);
   setUncertain(pending.has(ownerKey));setPolicy(value);setEnabled(value.mode!=='OFF');setBefore(value.mode==='REQUIRED');
  }catch(error){if(!signal?.aborted)setError(error instanceof Error?error.message:'COPILOT_UNAVAILABLE');}
  finally{if(!signal?.aborted)setBusy(false);}
 },[ownerKey,request]);
 useEffect(()=>{if(!open)return;const controller=new AbortController();setPolicy(null);void load(controller.signal);return()=>controller.abort();},[open,load]); // Read only on opening or explicit recovery.
 const save=async(retry=false)=>{
  if(!policy||busy||(!retry&&pending.has(ownerKey)))return;
  const write:Write=(retry?pending.get(ownerKey):undefined)||{mode:enabled?(before?'REQUIRED':'ADVISORY'):'OFF',assets:policy.assets,timeoutSeconds:policy.timeoutSeconds,ttlSeconds:policy.ttlSeconds,expectedRevision:policy.revision};
  pending.set(ownerKey,write);setBusy(true);setError(null);
  try{await request('PUT',write);pending.delete(ownerKey);setUncertain(false);onClose();}
  catch(error){if((error as {status?:number}).status&&((error as {status:number}).status<500))pending.delete(ownerKey);setUncertain(pending.has(ownerKey));setError(error instanceof Error?error.message:'COPILOT_UNAVAILABLE');}
  finally{setBusy(false);}
 };
 return <Modal open={open} onClose={onClose} title={t('copilot.assistance.settings')} size="lg">
  {error&&<p role="alert">{t('copilot.assistance.error',{code:error})}</p>}
  {uncertain&&<p role="status">{t('copilot.assistance.pending')}</p>}
  {!policy&&<p role="status">{t('common.loading')}</p>}
  <form onSubmit={event=>{event.preventDefault();void save();}}>
   <div className={buttons.formGrid}>
    <label className={buttons.field}><span>{t('copilot.assistance.enabled')}</span><input type="checkbox" checked={enabled} disabled={!policy||busy||uncertain} onChange={event=>setEnabled(event.target.checked)} aria-describedby={id+'-enabled'}/><small id={id+'-enabled'}>{t('copilot.assistance.enabledHelp')}</small></label>
    <label className={buttons.field}>{t('copilot.assistance.risk')}<select value={before?'PRE':'POST'} disabled={!policy||!enabled||busy||uncertain} onChange={event=>setBefore(event.target.value==='PRE')} aria-describedby={id+'-risk'}><option value="POST">{t('copilot.assistance.post')}</option><option value="PRE">{t('copilot.assistance.pre')}</option></select><small id={id+'-risk'}>{t('copilot.assistance.riskHelp')}</small></label>
   </div>
   <p>{t('copilot.assistance.nativeRisk')}</p>
   <div className={buttons.actions}>{uncertain&&<button type="button" className={buttons.secondaryButton} disabled={busy} onClick={()=>void save(true)}>{t('copilot.retrySame')}</button>}<button type="button" className={buttons.secondaryButton} disabled={busy} onClick={()=>void load()}>{t('copilot.assistance.readStatus')}</button><button type="submit" className={buttons.primaryButton} disabled={!policy||busy||uncertain}>{t('modals.common.save')}</button></div>
  </form>
 </Modal>;
}

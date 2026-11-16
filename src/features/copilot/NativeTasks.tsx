import {useEffect,useId,useRef,useState} from 'react';
import Modal from '@components/modals/Modal';
import {useTranslation} from '@i18n';
import type {NativeReceipt} from './nativeAgent';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import styles from './CopilotPanel.module.css';
interface Job {id:string;title:string;text:string;nextRunAt:number;intervalSeconds:number|null;enabled:boolean;version:number;state:string;error?:string;runs:Array<{id:string;state:string;nativeTurnId:string|null;startedAt:number}>}
interface Draft {job:Job|null;title:string;text:string;at:string;interval:string}
const localTime=(seconds:number)=>{const at=new Date(seconds*1000);return new Date(at.getTime()-at.getTimezoneOffset()*60000).toISOString().slice(0,16);};
export default function NativeTasks({open,onClose,execute,ensureSession,allowed,pending,sequence,sessionId}:{open:boolean;onClose:()=>void;execute:(method:string,params?:Record<string,unknown>)=>Promise<NativeReceipt|undefined>;ensureSession:()=>Promise<boolean>;allowed:boolean;pending:boolean;sequence:number;sessionId?:string}){
 const {t}=useTranslation(),id=useId(),live=useRef({execute,ensureSession,pending});live.current={execute,ensureSession,pending};
 const [jobs,setJobs]=useState<Job[]>([]),[draft,setDraft]=useState<Draft|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
 const load=async()=>{if(live.current.pending)return;if(!await live.current.ensureSession())return;const receipt=await live.current.execute('task.list');if(receipt?.state==='completed')setJobs(receipt.result?.items||[]);};
 const loadRef=useRef(load);loadRef.current=load;
 useEffect(()=>{if(open)void loadRef.current();},[open,sequence,sessionId]);
 const change=async(method:string,params:Record<string,unknown>)=>{if(busy||!allowed)return;setBusy(true);setError(null);try{const receipt=await execute(method,params);if(receipt?.state==='completed'){setDraft(null);await loadRef.current();}else setError(receipt?.result?.code||'AGENT_OUTCOME_UNKNOWN');}finally{setBusy(false);}};
 const edit=(job:Job|null)=>setDraft({job,title:job?.title||t('copilot.tasks.defaultTitle'),text:job?.text||'',at:localTime(job?.nextRunAt||Date.now()/1000+300),interval:job?.intervalSeconds?String(job.intervalSeconds):''});
 return <Modal open={open} onClose={onClose} title={t('copilot.tasks.title')} size="lg">
  <p className={styles.notice}>{t('copilot.tasks.hint')}</p>
  {error&&<p role="alert">{t('copilot.errors.'+error,{defaultValue:error})}</p>}
  {pending&&<p role="status">{t('copilot.pending')}</p>}
  {draft?<form onSubmit={event=>{event.preventDefault();const fields={title:draft.title,text:draft.text,nextRunAt:new Date(draft.at).getTime()/1000,intervalSeconds:draft.interval?Number(draft.interval):null};void change(draft.job?'task.update':'task.create',draft.job?{...fields,taskId:draft.job.id,expectedVersion:draft.job.version,enabled:false}:fields);}}>
   <div className={buttons.formGrid}>
    <label className={buttons.field}>{t('copilot.tasks.name')}<input required maxLength={120} value={draft.title} onChange={event=>setDraft({...draft,title:event.target.value})} aria-describedby={id+'-hint'}/></label>
    <label className={buttons.field}>{t('copilot.tasks.next')}<input required type="datetime-local" value={draft.at} onChange={event=>setDraft({...draft,at:event.target.value})} aria-describedby={id+'-hint'}/></label>
    <label className={buttons.field}>{t('copilot.tasks.interval')}<select value={draft.interval} onChange={event=>setDraft({...draft,interval:event.target.value})} aria-describedby={id+'-hint'}><option value="">{t('copilot.tasks.once')}</option><option value="60">{t('copilot.tasks.minute')}</option><option value="3600">{t('copilot.tasks.hour')}</option><option value="86400">{t('copilot.tasks.day')}</option>{draft.interval&&!['60','3600','86400'].includes(draft.interval)&&<option value={draft.interval}>{draft.interval} s</option>}</select></label>
   </div>
   <label className={buttons.field}>{t('copilot.tasks.prompt')}<textarea required maxLength={32000} rows={5} value={draft.text} onChange={event=>setDraft({...draft,text:event.target.value})} aria-describedby={id+'-hint'}/></label>
   <p id={id+'-hint'} className={styles.notice}>{t('copilot.tasks.saveHint')}</p>
   <div className={styles.actions}><button type="button" className={buttons.secondaryButton} onClick={()=>setDraft(null)}>{t('modals.common.cancel')}</button><button type="submit" className={buttons.primaryButton} disabled={!allowed||busy}>{t('modals.common.save')}</button></div>
  </form>:<>
   <div className={styles.actions}><button type="button" className={buttons.primaryButton} disabled={!allowed||busy} onClick={()=>edit(null)}>{t('copilot.tasks.create')}</button><button type="button" className={buttons.secondaryButton} disabled={!allowed||busy} onClick={()=>void load()}>{t('copilot.tasks.read')}</button></div>
   {!jobs.length&&<p>{t('copilot.tasks.empty')}</p>}
   {jobs.map(job=><article key={job.id} className={styles.turn}><strong>{job.title}</strong><p>{t('copilot.tasks.state.'+job.state,{defaultValue:job.state})} · {new Date(job.nextRunAt*1000).toLocaleString()}{job.error?' · '+job.error:''}</p>
    {job.state!=='canceled'&&<div className={styles.actions}><button type="button" className={buttons.secondaryButton} disabled={!allowed||busy} onClick={()=>edit(job)}>{t('copilot.tasks.edit')}</button><button type="button" className={buttons.secondaryButton} disabled={!allowed||busy} onClick={()=>void change('task.update',{taskId:job.id,expectedVersion:job.version,enabled:!job.enabled})}>{t(job.enabled?'copilot.tasks.pause':'copilot.tasks.enable')}</button><button type="button" className={buttons.secondaryButton} disabled={!allowed||busy} onClick={()=>void change('task.cancel',{taskId:job.id,expectedVersion:job.version})}>{t('copilot.tasks.cancel')}</button></div>}
    {job.runs.length>0&&<details><summary>{t('copilot.tasks.runs')}</summary>{job.runs.map(run=><p key={run.id}>{new Date(run.startedAt*1000).toLocaleString()} · {run.state} · <code>{run.nativeTurnId||'—'}</code></p>)}</details>}
   </article>)}
  </>}
 </Modal>;
}

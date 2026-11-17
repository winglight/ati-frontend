import {useEffect,useId,useRef,useState,useSyncExternalStore} from 'react';
import Modal from '@components/modals/Modal';
import {useTranslation} from '@i18n';
import {resolveRequestUrl} from '@services/config';
import {registerSessionCache} from '@services/sessionCache';
import {resolveAggregationWindow} from '@services/marketApi';
import {CopilotSessionMap} from './sessionMap';
import {CopilotApiError} from './api';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import styles from './CopilotPanel.module.css';

export interface TradePlan {id:string;side:'buy'|'sell';trigger:'close_break'|'close_break_retest';symbol:string;timeframe:string;entryPrice:string;stopLossPrice:string;takeProfitPrices:string[]}
interface Command {turnId:string;planId:string;quantity:number;targetIndex:number;expiresAt:number}
interface Receipt {status:string;deploymentId?:number;deploymentStatus?:string;request?:Command}
interface Mutation {body:Command;sending:boolean;receipt?:Receipt;error?:string}
const pending=new CopilotSessionMap<Mutation>('ati.copilot.plan-writes.v1',(value):value is Mutation=>{
  const item=value as Mutation;return Boolean(item?.body)&&typeof item.body.turnId==='string'&&typeof item.body.planId==='string'&&Number.isFinite(item.body.quantity)&&Number.isFinite(item.body.expiresAt);
},value=>({...value,sending:false}));
const drafts=new CopilotSessionMap<{quantity:string;minutes:string;target:string}>('ati.copilot.plan-drafts.v1',(value):value is {quantity:string;minutes:string;target:string}=>{
  const item=value as {quantity:string;minutes:string;target:string};return Boolean(item)&&['quantity','minutes','target'].every(key=>typeof item[key as keyof typeof item]==='string');
});
const listeners=new Set<()=>void>();
const changed=()=>listeners.forEach(listener=>listener());
registerSessionCache(()=>{pending.clear();drafts.clear();changed();});
export async function planRequest<T>(path:string,token:string,body?:Command):Promise<T>{
  const response=await fetch(resolveRequestUrl('/spec/copilot/plans/'+path),{method:body?'POST':'GET',credentials:'include',
    headers:{Accept:'application/json',Authorization:'Bearer '+token,'X-ATI-CSRF':'1',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const value=await response.json().catch(()=>null);
  if(!response.ok)throw new CopilotApiError(value?.detail?.code||(response.status===401?'COPILOT_PLAN_AUTH_REQUIRED':response.status===403?'COPILOT_PLAN_ACCESS_DENIED':'COPILOT_PLAN_OUTCOME_UNKNOWN'),response.status);
  if(!value||typeof value.status!=='string')throw new CopilotApiError('COPILOT_PLAN_OUTCOME_UNKNOWN',response.status);
  return value as T;
}

export default function TradePlans({plans,turnId,ownerKey,token,authorized}:{plans:TradePlan[];turnId:string;ownerKey:string;token:string;authorized:boolean}){
  const {t}=useTranslation();
  if(!plans.length)return null;
  return <div className={styles.candidate}><div className={styles.tableScroll}><table>
    <thead><tr><th>{t('copilot.plans.direction')}</th><th>{t('copilot.context')}</th><th>{t('copilot.plans.entry')}</th><th>SL</th><th>TP</th></tr></thead>
    <tbody>{plans.map(plan=><Plan key={ownerKey+':'+turnId+':'+plan.id} plan={plan} turnId={turnId} ownerKey={ownerKey} token={token} authorized={authorized}/>)}</tbody>
  </table></div></div>;
}

function Plan({plan,turnId,ownerKey,token,authorized}:{plan:TradePlan;turnId:string;ownerKey:string;token:string;authorized:boolean}){
  const {t}=useTranslation(),id=useId(),key=ownerKey+':'+turnId+':'+plan.id;
  const [open,setOpen]=useState(false),[reading,setReading]=useState(false),[error,setError]=useState<string|null>(null),[receipt,setReceipt]=useState<Receipt|null>(null);
  const [draft,setDraft]=useState(()=>drafts.get(key)||{quantity:'1',minutes:String(Math.ceil(Math.max(3600,resolveAggregationWindow(plan.timeframe).intervalSeconds*3)/60)),target:'0'});
  const mutation=useSyncExternalStore(listener=>{listeners.add(listener);return()=>listeners.delete(listener);},()=>pending.get(key));
  const stored=mutation?.receipt||receipt;
  const update=(field:keyof typeof draft,value:string)=>{const next={...draft,[field]:value};setDraft(next);drafts.set(key,next);};
  const read=async()=>{
    setReading(true);setError(null);
    try{const value=await planRequest<Receipt>(encodeURIComponent(turnId)+'/'+encodeURIComponent(plan.id),token);setReceipt(value);
      if(value.status==='armed'&&mutation){pending.set(key,{...mutation,sending:false,receipt:value});changed();}
      if(value.status==='pending'&&value.request&&!mutation){pending.set(key,{body:value.request,sending:false});changed();}
    }catch(failure){setError(failure instanceof CopilotApiError?failure.code:'COPILOT_PLAN_OUTCOME_UNKNOWN');}
    finally{setReading(false);}
  };
  const readRef=useRef(read);readRef.current=read;
  useEffect(()=>{if(open)void readRef.current();},[open]); // Explicitly opened details only.
  const start=async()=>{
    if(!authorized||mutation?.sending)return;
    const body=mutation?.body||{turnId,planId:plan.id,quantity:Number(draft.quantity),targetIndex:Number(draft.target),expiresAt:Date.now()/1000+Number(draft.minutes)*60};
    const current={body,sending:true};pending.set(key,current);changed();setError(null);
    try{const value=await planRequest<Receipt>('execute',token,body);pending.set(key,{...current,sending:false,receipt:value});changed();setReceipt(value);}
    catch(failure){const code=failure instanceof CopilotApiError?failure.code:'COPILOT_PLAN_OUTCOME_UNKNOWN';
      if(failure instanceof CopilotApiError&&failure.status<500&&!['COPILOT_PLAN_IN_PROGRESS','COPILOT_PLAN_ALREADY_ARMED'].includes(code))pending.delete(key);
      else pending.set(key,{...current,sending:false,error:code});changed();setError(code);}
  };
  const hasStarted=stored?.status==='armed',locked=Boolean(mutation)||hasStarted;
  return <>
    <tr><td><button type="button" className={styles.textButton} aria-label={t(hasStarted?'copilot.plans.details':mutation?'copilot.plans.recover':'copilot.plans.execute')} disabled={!authorized} onClick={event=>{event.currentTarget.focus();setOpen(true);}}>{plan.side.toUpperCase()}</button>{hasStarted&&<p role="status">{t('copilot.plans.armed',{id:stored.deploymentId})}</p>}</td><td>{plan.symbol} · {plan.timeframe}<div className={styles.notice}>{t('copilot.plans.'+plan.trigger)}</div></td><td>{plan.entryPrice}</td><td>{plan.stopLossPrice}</td><td>{plan.takeProfitPrices.join(' / ')}</td></tr>
    <Modal open={open} title={t('copilot.plans.title')} onClose={()=>setOpen(false)} size="lg">
      <p id={id+'-help'} className={styles.notice}>{t('copilot.plans.help')}</p>
      <p>{plan.symbol} · {plan.timeframe} · {plan.side.toUpperCase()} · {t('copilot.plans.'+plan.trigger)} {plan.entryPrice} · SL {plan.stopLossPrice}</p>
      {error&&<p role="alert">{t('copilot.plans.error',{code:error})}</p>}
      {reading&&<p role="status">{t('common.loading')}</p>}
      {mutation&&!mutation.receipt&&<p role="status">{t('copilot.plans.pending')}</p>}
      {hasStarted?<p role="status">{t('copilot.plans.armed',{id:stored.deploymentId})} {stored.deploymentStatus||''}</p>:
      <form onSubmit={event=>{event.preventDefault();void start();}}>
        <div className={buttons.formGrid}>
          <label className={buttons.field}>{t('copilot.plans.quantity')}<input aria-label={t('copilot.plans.quantity')} required type="number" min="0.00000001" step="any" value={mutation?String(mutation.body.quantity):draft.quantity} disabled={locked} onChange={event=>update('quantity',event.target.value)} aria-describedby={id+'-quantity'}/><small id={id+'-quantity'}>{t('copilot.plans.quantityHelp')}</small></label>
          <label className={buttons.field}>{t('copilot.plans.expiry')}<input aria-label={t('copilot.plans.expiry')} required type="number" min="1" step="1" value={draft.minutes} disabled={locked} onChange={event=>update('minutes',event.target.value)} aria-describedby={id+'-expiry'}/><small id={id+'-expiry'}>{t('copilot.plans.expiryHelp')}</small></label>
          <label className={buttons.field}>{t('copilot.plans.target')}<select aria-label={t('copilot.plans.target')} value={mutation?String(mutation.body.targetIndex):draft.target} disabled={locked} onChange={event=>update('target',event.target.value)} aria-describedby={id+'-target'}>{plan.takeProfitPrices.map((value,index)=><option key={index} value={index}>TP {value}</option>)}</select><small id={id+'-target'}>{t('copilot.plans.targetHelp')}</small></label>
        </div>
        <div className={styles.actions}><button type="button" className={buttons.secondaryButton} disabled={reading||mutation?.sending} onClick={()=>void read()}>{t('copilot.plans.read')}</button><button type="submit" className={buttons.primaryButton} disabled={!authorized||reading||mutation?.sending||Boolean(receipt&&receipt.status==='pending'&&!mutation)}>{t(mutation?'copilot.plans.retry':'copilot.plans.start')}</button></div>
      </form>}
    </Modal>
  </>;
}

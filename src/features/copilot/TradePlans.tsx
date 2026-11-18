import {useEffect,useId,useRef,useState,useSyncExternalStore} from 'react';
import Modal from '@components/modals/Modal';
import {useTranslation} from '@i18n';
import {resolveRequestUrl} from '@services/config';
import {registerSessionCache} from '@services/sessionCache';
import {resolveAggregationWindow} from '@services/marketApi';
import {CopilotSessionMap} from './sessionMap';
import {CopilotApiError} from './api';
import {subscribeWebSocket} from '@services/websocketHub';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import styles from './CopilotPanel.module.css';

export interface TradePlan {id:string;side:'buy'|'sell';trigger:'close_break'|'close_break_retest';symbol:string;timeframe:string;entryPrice:string;stopLossPrice:string;takeProfitPrices:string[]}
interface Command {turnId:string;planId:string;quantity:number;targetIndex:number;expiresAt:number;executionMode?:'direct'|'conditional';stopLossPrice?:number;takeProfitPrices?:number[];firstTakeProfitQuantity?:number}
interface PlanOrder {id?:number;status:string;filled_quantity?:number;quantity?:number;fill_price?:number;avg_fill_price?:number;position_effect?:string;exit_reason_semantic?:string;notes?:string;rejectionReason?:string}
interface Receipt {status:string;operationId?:string;executionMode?:string;deploymentId?:number;deploymentStatus?:string;request?:Command;orderType?:string;marketPrice?:number;order?:PlanOrder;orders?:PlanOrder[];ordersStatus?:string;confirmedStopLossPrice?:string;confirmedTakeProfitPrices?:string[];firstTakeProfitQuantity?:number}
interface Mutation {body:Command;sending:boolean;receipt?:Receipt;error?:string}
const pending=new CopilotSessionMap<Mutation>('ati.copilot.plan-writes.v1',(value):value is Mutation=>{
  const item=value as Mutation;return Boolean(item?.body)&&typeof item.body.turnId==='string'&&typeof item.body.planId==='string'&&Number.isFinite(item.body.quantity)&&Number.isFinite(item.body.expiresAt);
},value=>({...value,sending:false}));
interface Draft {quantity:string;minutes:string;target:string;stop:string;tp1:string;tp2:string;split:boolean;firstQuantity:string}
const drafts=new CopilotSessionMap<Draft>('ati.copilot.plan-drafts.v1',(value):value is Draft=>{
  const item=value as Draft;return Boolean(item)&&typeof item.quantity==='string'&&typeof item.minutes==='string';
});
const listeners=new Set<()=>void>();
export const planTransport={subscribe:subscribeWebSocket};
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

type TradePlansProps={plans:TradePlan[]} & (
  {pendingConfirmation:true} |
  {pendingConfirmation?:false;turnId:string;ownerKey:string;token:string;authorized:boolean}
);

export default function TradePlans({plans,...props}:TradePlansProps){
  const {t}=useTranslation();
  if(!plans.length)return null;
  return <div className={styles.candidate}><div className={styles.tableScroll}><table>
    {props.pendingConfirmation&&<caption>{t('copilot.plans.pendingConfirmation')}</caption>}
    <thead><tr><th>{t('copilot.plans.direction')}</th><th>{t('copilot.context')}</th><th>{t('copilot.plans.entry')}</th><th>SL</th><th>TP</th></tr></thead>
    <tbody>{plans.map(plan=>props.pendingConfirmation
      ?<tr key={plan.id}><td>{t('copilot.plans.'+(plan.side==='buy'?'long':'short'))}</td><PlanLevels plan={plan}/></tr>
      :<Plan key={props.ownerKey+':'+props.turnId+':'+plan.id} plan={plan} turnId={props.turnId} ownerKey={props.ownerKey} token={props.token} authorized={props.authorized}/>)}</tbody>
  </table></div></div>;
}

function PlanLevels({plan}:{plan:TradePlan}){
  const {t}=useTranslation();
  return <><td>{plan.symbol} · {plan.timeframe}<div className={styles.notice}>{t('copilot.plans.'+plan.trigger)}</div></td><td>{plan.entryPrice}</td><td>{plan.stopLossPrice}</td><td>{plan.takeProfitPrices.join(' / ')}</td></>;
}

function PriceField({id,label,value,suggestions,disabled,onChange,help}:{id:string;label:string;value:string;suggestions:string[];disabled:boolean;onChange:(value:string)=>void;help:string}){
  return <label className={buttons.field}>{label}<input role="combobox" aria-autocomplete="list" aria-label={label} list={id+'-list'} type="text" inputMode="decimal" pattern="[0-9]+([.][0-9]+)?" required value={value} disabled={disabled} onChange={event=>onChange(event.target.value)} aria-describedby={id+'-help'}/><datalist id={id+'-list'}>{[...new Set(suggestions)].map(price=><option key={price} value={price}/>)}</datalist><small id={id+'-help'}>{help}</small></label>;
}

function Plan({plan,turnId,ownerKey,token,authorized}:{plan:TradePlan;turnId:string;ownerKey:string;token:string;authorized:boolean}){
  const {t}=useTranslation(),id=useId(),key=ownerKey+':'+turnId+':'+plan.id;
  const [open,setOpen]=useState(false),[reading,setReading]=useState(false),[error,setError]=useState<string|null>(null),[receipt,setReceipt]=useState<Receipt|null>(null);
  const readBusy=useRef(false),readAgain=useRef(false),visible=useRef(false),readGeneration=useRef(0);
  const [draft,setDraft]=useState<Draft>(()=>{const saved=drafts.get(key);return {quantity:'1',minutes:String(Math.ceil(Math.max(3600,resolveAggregationWindow(plan.timeframe).intervalSeconds*3)/60)),target:'0',stop:plan.stopLossPrice,tp1:plan.takeProfitPrices[Number(saved?.target||0)]||plan.takeProfitPrices[0],tp2:plan.takeProfitPrices[1]||'',split:false,firstQuantity:'1',...saved};});
  const mutation=useSyncExternalStore(listener=>{listeners.add(listener);return()=>listeners.delete(listener);},()=>pending.get(key));
  const stored=mutation?.receipt||receipt;
  const storedRef=useRef(stored);storedRef.current=stored;
  const update=(field:keyof typeof draft,value:string|boolean)=>{const next={...draft,[field]:value};setDraft(next);drafts.set(key,next);};
  const read=async()=>{
    if(!visible.current)return;
    if(readBusy.current){readAgain.current=true;return;}
    const generation=readGeneration.current;
    readBusy.current=true;
    setReading(true);setError(null);
    try{const value=await planRequest<Receipt>(encodeURIComponent(turnId)+'/'+encodeURIComponent(plan.id),token);
      if(!visible.current||generation!==readGeneration.current)return;
      setReceipt(value);
      const current=pending.get(key);
      if(['armed','submitted','rejected'].includes(value.status)&&current){pending.set(key,{...current,sending:false,receipt:value});changed();}
      if(value.status==='pending'&&value.request&&!current){pending.set(key,{body:value.request,sending:false});changed();}
    }catch(failure){if(visible.current&&generation===readGeneration.current)setError(failure instanceof CopilotApiError?failure.code:'COPILOT_PLAN_OUTCOME_UNKNOWN');}
    finally{readBusy.current=false;if(visible.current)setReading(false);if(readAgain.current&&visible.current){readAgain.current=false;void readRef.current();}}
  };
  const readRef=useRef(read);readRef.current=read;
  useEffect(()=>{
    if(!open)return;
    const generation=readGeneration.current;
    let active=true;
    visible.current=true;
    void readRef.current();
    let connected=false;
    const seen=new Set<string>();
    const socket=planTransport.subscribe({name:'copilot-plan:'+key,path:'/ws/events',tokenProvider:()=>token,
      onOpen:()=>{if(!active)return;socket.send({action:'subscribe',topics:['orders.status','orders.fill']});if(connected)void readRef.current();connected=true;},
      onMessage:raw=>{try{
        const event=JSON.parse(raw),value=event.payload;
        if(!active||event.type!=='event'||!['orders.status','orders.fill'].includes(event.event)||!value||typeof value!=='object')return;
        const current=storedRef.current,orders=current?.orders|| (current?.order?[current.order]:[]);
        const operation=current?.operationId,command=value.command_id||value.commandId;
        const related=orders.some(order=>order.id!=null&&String(order.id)===String(value.id??value.order_id))||Boolean(operation&&(command==='copilot-plan:'+operation||value.metrics_owner_id==='copilot-plan:'+operation));
        if(!related)return;
        const fingerprint=JSON.stringify([event.event,value]);
        if(seen.has(fingerprint))return;
        seen.add(fingerprint);if(seen.size>64)seen.delete(seen.values().next().value!);
        void readRef.current();
      }catch{/* Protocol noise. */}}});
    return()=>{active=false;visible.current=false;readGeneration.current=generation+1;readAgain.current=false;socket.dispose();};
  },[open,key,token]);
  const start=async()=>{
    if(!authorized||mutation?.sending)return;
    const body=mutation?.body||{turnId,planId:plan.id,quantity:Number(draft.quantity),targetIndex:0,expiresAt:Date.now()/1000+Number(draft.minutes)*60,executionMode:'direct' as const,stopLossPrice:Number(draft.stop),takeProfitPrices:splitEnabled?[Number(draft.tp1),Number(draft.tp2)]:[Number(draft.tp1)],...(splitEnabled?{firstTakeProfitQuantity:Number(draft.firstQuantity)}:{})};
    const current={body,sending:true};pending.set(key,current);changed();setError(null);
    try{const value=await planRequest<Receipt>('execute',token,body);pending.set(key,{...current,sending:false,receipt:value});changed();setReceipt(value);void readRef.current();}
    catch(failure){const code=failure instanceof CopilotApiError?failure.code:'COPILOT_PLAN_OUTCOME_UNKNOWN';
      if(failure instanceof CopilotApiError&&failure.status<500&&!['COPILOT_PLAN_IN_PROGRESS','COPILOT_PLAN_ALREADY_ARMED'].includes(code))pending.delete(key);
      else pending.set(key,{...current,sending:false,error:code});changed();setError(code);}
  };
  const currentQuantity=mutation?.body.quantity??Number(draft.quantity);
  const splitEnabled=currentQuantity>1&&(mutation?Boolean(mutation.body.firstTakeProfitQuantity):draft.split);
  const hasStarted=Boolean(stored&&['armed','submitted','rejected'].includes(stored.status)),locked=Boolean(mutation)||hasStarted;
  return <>
    <tr><td><button type="button" className={styles.textButton} aria-label={t(hasStarted?'copilot.plans.details':mutation?'copilot.plans.recover':'copilot.plans.execute')} disabled={!authorized} onClick={event=>{event.currentTarget.focus();setOpen(true);}}>{plan.side.toUpperCase()}</button>{hasStarted&&<p role="status">{stored?.order?.id?'#'+stored.order.id+' · ':''}{t('copilot.plans.state_'+stored?.status)}</p>}</td><PlanLevels plan={plan}/></tr>
    <Modal open={open} title={t('copilot.plans.title')} onClose={()=>setOpen(false)} size="lg">
      <p id={id+'-help'} className={styles.notice}>{t(stored?.status==='armed'||(mutation&&mutation.body.executionMode!=='direct')?'copilot.plans.legacyHelp':'copilot.plans.help')}</p>
      <p>{plan.symbol} · {plan.timeframe} · {plan.side.toUpperCase()} · {t('copilot.plans.'+plan.trigger)} {plan.entryPrice} · {t('copilot.plans.suggestedStop',{price:plan.stopLossPrice})}</p>
      <p role={error?'alert':undefined} aria-hidden={!error} tabIndex={error?0:undefined} className={styles.planErrorStatus}>{error?t('copilot.plans.validation.'+error,{defaultValue:t('copilot.plans.error',{code:error})}):'\u00a0'}</p>
      <p role="status" aria-live="polite" aria-busy={reading} className={styles.planReadStatus}>{reading?t('common.loading'):'\u00a0'}</p>
      {mutation&&!mutation.receipt&&<p role="status">{t('copilot.plans.pending')}</p>}
      {hasStarted?<div role="status"><p>{t('copilot.plans.'+(stored?.status==='armed'?'armed':stored?.status==='rejected'?(stored?.deploymentId?'rejected':'orderRejected'):stored?.deploymentId?'submitted':'orderSubmitted'),{id:stored?.deploymentId})} {stored?.deploymentStatus||''}</p>
        {stored?.confirmedStopLossPrice&&<p>SL {stored.confirmedStopLossPrice} · {stored.confirmedTakeProfitPrices?.map((price,index)=>'TP'+(index+1)+' '+price).join(' · ')}{stored.firstTakeProfitQuantity?' · '+t('copilot.plans.splitReceipt',{first:stored.firstTakeProfitQuantity}):''}</p>}
        {stored?.orderType&&<p>{t('copilot.plans.routing',{type:stored.orderType,price:stored.marketPrice})}</p>}
        {(stored?.orders?.length?stored.orders:stored?.order?[stored.order]:[]).map((order,index)=><p key={order.id||index}>{t('copilot.plans.order',{id:order.id||'—',status:order.status,filled:order.filled_quantity??0,quantity:order.quantity??'—'})}{order.position_effect?' · '+order.position_effect:''}{order.exit_reason_semantic?' · '+t('copilot.plans.'+order.exit_reason_semantic,{defaultValue:order.exit_reason_semantic}):''}{order.fill_price||order.avg_fill_price?' · '+t('copilot.plans.fillPrice',{price:order.fill_price||order.avg_fill_price}):''}{order.rejectionReason?' · '+order.rejectionReason:['rejected','inactive','failed'].includes(order.status.toLowerCase())&&order.notes?' · '+order.notes:''}</p>)}
        {stored?.ordersStatus==='unavailable'&&<p>{t('copilot.plans.ordersUnavailable')}</p>}
        {stored?.status==='armed'&&!stored.orders?.length&&<p>{t('copilot.plans.waiting')}</p>}
        <button type="button" className={buttons.secondaryButton} disabled={reading} onClick={()=>void read()}>{t('copilot.plans.read')}</button>
      </div>:
      <form onSubmit={event=>{event.preventDefault();void start();}}>
        <div className={buttons.formGrid}>
          <label className={buttons.field}>{t('copilot.plans.quantity')}<input aria-label={t('copilot.plans.quantity')} required type="number" min="0.00000001" step="any" value={mutation?String(mutation.body.quantity):draft.quantity} disabled={locked} onChange={event=>update('quantity',event.target.value)} aria-describedby={id+'-quantity'}/><small id={id+'-quantity'}>{t('copilot.plans.quantityHelp')}</small></label>
          <label className={buttons.field}>{t('copilot.plans.expiry')}<input aria-label={t('copilot.plans.expiry')} required type="number" min="1" step="1" value={draft.minutes} disabled={locked} onChange={event=>update('minutes',event.target.value)} aria-describedby={id+'-expiry'}/><small id={id+'-expiry'}>{t('copilot.plans.expiryHelp')}</small></label>
          <PriceField id={id+'-stop'} label={t('copilot.plans.stop')} value={mutation?.body.stopLossPrice!=null?String(mutation.body.stopLossPrice):draft.stop} suggestions={[plan.stopLossPrice]} disabled={locked} onChange={value=>update('stop',value)} help={t('copilot.plans.priceHelp')}/>
          <PriceField id={id+'-tp1'} label={t('copilot.plans.tp1')} value={mutation?.body.takeProfitPrices?String(mutation.body.takeProfitPrices[0]):draft.tp1} suggestions={plan.takeProfitPrices} disabled={locked} onChange={value=>update('tp1',value)} help={t(splitEnabled?'copilot.plans.tp1SplitHelp':'copilot.plans.singleTargetHelp')}/>
          {splitEnabled&&<>
            <PriceField id={id+'-tp2'} label={t('copilot.plans.tp2')} value={mutation?.body.takeProfitPrices?String(mutation.body.takeProfitPrices[1]):draft.tp2} suggestions={plan.takeProfitPrices} disabled={locked} onChange={value=>update('tp2',value)} help={t('copilot.plans.tp2Help')}/>
            <label className={buttons.field}>{t('copilot.plans.firstQuantity')}<input aria-label={t('copilot.plans.firstQuantity')} type="number" min="0.00000001" max={currentQuantity-0.00000001} step="any" required value={mutation?.body.firstTakeProfitQuantity!=null?String(mutation.body.firstTakeProfitQuantity):draft.firstQuantity} disabled={locked} onChange={event=>update('firstQuantity',event.target.value)} aria-describedby={id+'-split-quantity'}/><small id={id+'-split-quantity'}>{t('copilot.plans.firstQuantityHelp',{remaining:currentQuantity-Number(mutation?.body.firstTakeProfitQuantity??draft.firstQuantity)})}</small></label>
          </>}
        </div>
        <label className={styles.actions}><input type="checkbox" checked={splitEnabled} disabled={locked||currentQuantity<=1} onChange={event=>update('split',event.target.checked)} aria-describedby={id+'-split-help'}/>{t('copilot.plans.split')}</label>
        <p id={id+'-split-help'} className={styles.notice}>{t('copilot.plans.splitHelp')}</p>
        <div className={styles.actions}><button type="button" className={buttons.secondaryButton} disabled={reading||mutation?.sending} onClick={()=>void read()}>{t('copilot.plans.read')}</button><button type="submit" className={buttons.primaryButton} disabled={!authorized||(!receipt&&!mutation)||mutation?.sending||Boolean(receipt&&receipt.status==='pending'&&!mutation)}>{t(mutation?'copilot.plans.retry':'copilot.plans.start')}</button></div>
      </form>}
    </Modal>
  </>;
}

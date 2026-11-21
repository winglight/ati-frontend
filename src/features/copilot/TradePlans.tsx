import {useEffect,useId,useRef,useState,useSyncExternalStore} from 'react';
import Modal from '@components/modals/Modal';
import {useTranslation} from '@i18n';
import {resolveRequestUrl} from '@services/config';
import {registerSessionCache} from '@services/sessionCache';
import {resolveAggregationWindow} from '@services/marketApi';
import {CopilotSessionMap} from './sessionMap';
import {CopilotApiError} from './api';
import {subscribeWebSocket} from '@services/websocketHub';
import CopilotTrailControl from './CopilotTrailControl';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import styles from './CopilotPanel.module.css';
import ticket from './TradePlans.module.css';

export interface TradePlan {id:string;side:'buy'|'sell';trigger:'close_break'|'close_break_retest';symbol:string;timeframe:string;entryPrice:string;stopLossPrice:string;takeProfitPrices:string[]}
interface Command {turnId:string;planId:string;quantity:number;targetIndex:number;expiresAt:number;executionMode?:'direct'|'conditional';eeMode?:'fixed'|'trail_stop';entryPrice?:number;stopLossPrice?:number;takeProfitPrices?:number[];firstTakeProfitQuantity?:number}
interface PlanOrder {id?:number;status:string;order_type?:string;limit_price?:number;broker_native_status?:string;adapter_id?:string;filled_quantity?:number;quantity?:number;fill_price?:number;avg_fill_price?:number;position_effect?:string;exit_reason_semantic?:string;notes?:string;rejection_reason?:string;rejectionReason?:string}
interface Receipt {status:string;eeMode?:'trail_stop';trailingPoints?:{copilotStop:number;copilotTarget:number;copilotPartialTarget?:number};operationId?:string;executionMode?:string;deploymentId?:number;request?:Command;orderType?:string;entryPrice?:number;order?:PlanOrder;orders?:PlanOrder[];ordersStatus?:string;confirmedStopLossPrice?:string;confirmedTakeProfitPrices?:string[];firstTakeProfitQuantity?:number}
interface Mutation {body:Command;sending:boolean;receipt?:Receipt;error?:string}
const pending=new CopilotSessionMap<Mutation>('ati.copilot.plan-writes.v1',(value):value is Mutation=>{
  const item=value as Mutation;return Boolean(item?.body)&&typeof item.body.turnId==='string'&&typeof item.body.planId==='string'&&Number.isFinite(item.body.quantity)&&Number.isFinite(item.body.expiresAt);
},value=>({...value,sending:false}));
interface Draft {quantity:string;trailStop?:boolean;entry?:string;minutes:string;target:string;stop:string;tp1:string;tp2:string;split:boolean;firstQuantity:string}
const drafts=new CopilotSessionMap<Draft>('ati.copilot.plan-drafts.v1',(value):value is Draft=>{
  const item=value as Draft;return Boolean(item)&&typeof item.quantity==='string'&&typeof item.minutes==='string';
});
const listeners=new Set<()=>void>();
export const planTransport={subscribe:subscribeWebSocket};
const changed=()=>listeners.forEach(listener=>listener());
registerSessionCache(()=>{pending.clear();drafts.clear();changed();});
export async function planRequest<T>(path:string,token:string,body?:Command|{limitPrice:number},method=body?'POST':'GET'):Promise<T>{
  const response=await fetch(resolveRequestUrl('/spec/copilot/plans/'+path),{method,credentials:'include',
    headers:{Accept:'application/json',Authorization:'Bearer '+token,'X-ATI-CSRF':'1',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const value=await response.json().catch(()=>null);
  if(!response.ok)throw new CopilotApiError(value?.detail?.code||(response.status===401?'COPILOT_PLAN_AUTH_REQUIRED':response.status===403?'COPILOT_PLAN_ACCESS_DENIED':'COPILOT_PLAN_OUTCOME_UNKNOWN'),response.status);
  if(!value||typeof value.status!=='string')throw new CopilotApiError('COPILOT_PLAN_OUTCOME_UNKNOWN',response.status);
  return value as T;
}

interface PlanAccess {turnId:string;ownerKey:string;token:string;authorized:boolean;brokerAccountId?:string}

export default function TradePlans({plans,pendingConfirmation=false,...access}:PlanAccess&{plans:TradePlan[];pendingConfirmation?:boolean}){
  const {t}=useTranslation();
  if(!plans.length)return null;
  return <div className={styles.candidate}><div className={styles.tableScroll}><table>
    {pendingConfirmation&&<caption>{t('copilot.plans.pendingConfirmation')}</caption>}
    <thead><tr><th>{t('copilot.plans.direction')}</th><th>{t('copilot.context')}</th><th>{t('copilot.plans.entry')}</th><th>SL</th><th>TP</th></tr></thead>
    <tbody>{plans.map(plan=><Plan key={access.ownerKey+':'+access.turnId+':'+plan.id} plan={plan} {...access}
      direction={pendingConfirmation?t('copilot.plans.'+(plan.side==='buy'?'long':'short')):plan.side.toUpperCase()}/>)}</tbody>
  </table></div></div>;
}

function PriceField({id,label,value,suggestions,disabled,onChange}:{id:string;label:string;value:string;suggestions?:string[];disabled:boolean;onChange:(value:string)=>void}){
  return <label className={ticket.field}>
    {label}
    <input type="text" aria-label={label} list={suggestions?.length ? id+'-list' : undefined}
      inputMode="decimal" pattern="[0-9]+([.][0-9]+)?" required value={value} disabled={disabled}
      onChange={event=>onChange(event.target.value)} />
    {suggestions?.length ? <datalist id={id+'-list'}>{[...new Set(suggestions)].map(price=><option key={price} value={price}/>)}</datalist> : null}
  </label>;
}

function Plan({plan,direction,turnId,ownerKey,token,authorized,brokerAccountId}:PlanAccess&{plan:TradePlan;direction:string}){
  const {t}=useTranslation(),id=useId(),key=ownerKey+':'+turnId+':'+plan.id;
  const [open,setOpen]=useState(false),[reading,setReading]=useState(false),[error,setError]=useState<string|null>(null),[receipt,setReceipt]=useState<Receipt|null>(null);
  const [expanded,setExpanded]=useState(false);
  const [manageError,setManageError]=useState<string|null>(null);
  const [newLimit,setNewLimit]=useState<string|null>(null);
  const [management,setManagement]=useState<'amend'|'cancel'|null>(null);
  const managing=useRef(false);
  const path=encodeURIComponent(turnId)+'/'+encodeURIComponent(plan.id);
  const readBusy=useRef(false),readAgain=useRef(false),visible=useRef(false),readGeneration=useRef(0);
  const [draft,setDraft]=useState<Draft>(()=>{const saved=drafts.get(key);return {entry:plan.entryPrice,quantity:'1',minutes:String(Math.ceil(Math.max(3600,resolveAggregationWindow(plan.timeframe).intervalSeconds*3)/60)),target:'0',stop:plan.stopLossPrice,tp1:plan.takeProfitPrices[Number(saved?.target||0)]||plan.takeProfitPrices[0],tp2:plan.takeProfitPrices[1]||'',split:false,firstQuantity:'1',...saved};});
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
    try{const value=await planRequest<Receipt>(path,token);
      if(!visible.current||generation!==readGeneration.current)return;
      setReceipt(value);
      const current=pending.get(key);
      if(['armed','submitted','rejected'].includes(value.status)&&current){pending.set(key,{...current,sending:false,receipt:value});changed();}
      if(['armed','submitted','rejected'].includes(value.status)){setOpen(false);setExpanded(true);}
      if(value.status==='pending'&&value.request&&!current){pending.set(key,{body:value.request,sending:false});changed();}
    }catch(failure){if(visible.current&&generation===readGeneration.current)setError(failure instanceof CopilotApiError?failure.code:'COPILOT_PLAN_OUTCOME_UNKNOWN');}
    finally{readBusy.current=false;if(visible.current)setReading(false);if(readAgain.current&&visible.current){readAgain.current=false;void readRef.current();}}
  };
  const readRef=useRef(read);readRef.current=read;
  const observing=open||expanded;
  useEffect(()=>{
    if(!observing)return;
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
  },[observing,key,token]);
  const start=async()=>{
    if(!authorized||pending.get(key)?.sending)return;
    const body=mutation?.body||{turnId,planId:plan.id,quantity:Number(draft.quantity),targetIndex:0,expiresAt:Date.now()/1000+Number(draft.minutes)*60,executionMode:'direct' as const,...(draft.trailStop?{eeMode:'trail_stop' as const}:{}),entryPrice:Number(draft.entry??plan.entryPrice),stopLossPrice:Number(draft.stop),takeProfitPrices:splitEnabled?[Number(draft.tp1),Number(draft.tp2)]:[Number(draft.tp1)],...(splitEnabled?{firstTakeProfitQuantity:Number(draft.firstQuantity)}:{})};
    const current={body,sending:true};pending.set(key,current);changed();setError(null);
    try{
      const value=await planRequest<Receipt>('execute',token,body);
      pending.set(key,{...current,sending:false,receipt:value});changed();setReceipt(value);
      setOpen(false);
      setExpanded(true);
      void readRef.current();
    }
    catch(failure){const code=failure instanceof CopilotApiError?failure.code:'COPILOT_PLAN_OUTCOME_UNKNOWN';
      if(failure instanceof CopilotApiError&&failure.status<500&&!['COPILOT_PLAN_IN_PROGRESS','COPILOT_PLAN_ALREADY_ARMED'].includes(code))pending.delete(key);
      else pending.set(key,{...current,sending:false,error:code});changed();setError(code);}
  };
  const currentQuantity = mutation?.body.quantity ?? Number(draft.quantity);
  const splitEnabled = currentQuantity > 1 && (mutation ? Boolean(mutation.body.firstTakeProfitQuantity) : draft.split);
  const hasStarted = Boolean(stored && ['armed', 'submitted', 'rejected'].includes(stored.status));
  const orders = stored?.orders?.length ? stored.orders : stored?.order ? [stored.order] : [];
  const entryOrder = orders.find(order => order.id && order.id === stored?.order?.id);
  const orderType = entryOrder?.order_type || (stored?.orderType === 'limit' ? 'LMT' : 'MKT');
  const isLimit = orderType === 'LMT';
  const working = isLimit && entryOrder && ['Submitted', 'PreSubmitted'].includes(entryOrder.status)
    && !['PendingCancel', 'PendingCxl', 'CancelSubmitted'].includes(entryOrder.broker_native_status || '');
  const canAmend = working && entryOrder.adapter_id === 'ibkr_paper';
  const limitPrice = entryOrder?.limit_price ?? (isLimit ? stored?.entryPrice : undefined);
  const limitDraft = newLimit ?? String(limitPrice ?? '');
  const onManage = async (action: 'amend' | 'cancel') => {
    if (!authorized || !working || managing.current) return;
    managing.current = true;
    setManagement(action);
    setManageError(null);
    try {
      const value = action === 'amend'
        ? await planRequest<Receipt>(path+'/order', token, {limitPrice: Number(limitDraft)}, 'PATCH')
        : await planRequest<Receipt>(path+'/order', token, undefined, 'DELETE');
      const current = pending.get(key);
      if (current) { pending.set(key, {...current, receipt: value}); changed(); }
      setReceipt(value);
      setNewLimit(null);
    } catch (failure) {
      setManageError(failure instanceof CopilotApiError ? failure.code : 'COPILOT_PLAN_OUTCOME_UNKNOWN');
    } finally {
      await readRef.current();
      managing.current = false;
      setManagement(null);
    }
  };
  const statusText = (order: PlanOrder) => {
    const status = order.broker_native_status || order.status;
    return t('copilot.plans.orderStatus.'+status, {defaultValue: status});
  };
  const alertText = (code: string) => t('copilot.plans.validation.'+code, {
    defaultValue: t('copilot.plans.error', {code}),
  });
  const formDisabled = Boolean(mutation);
  const trailStop = mutation ? mutation.body.eeMode === 'trail_stop' : Boolean(draft.trailStop);
  const orderLabel = expanded ? t('copilot.plans.hideDetails') : t('copilot.plans.details');
  const buttonLabel = hasStarted ? orderLabel : t(mutation ? 'copilot.plans.recover' : 'copilot.plans.execute');
  const formId = id+'-entry-form';
  return <>
    <tr>
      <td>
        <button type="button" className={styles.textButton} aria-label={buttonLabel} disabled={!authorized}
          aria-expanded={hasStarted ? expanded : undefined}
          onClick={event=>{
            event.currentTarget.focus();
            if (hasStarted) { setExpanded(!expanded); setNewLimit(null); setManageError(null); }
            else setOpen(true);
          }}>{direction}</button>
        {hasStarted && <div className={ticket.rowStatus} role="status">
          {entryOrder ? '#'+entryOrder.id+' · '+statusText(entryOrder) : t('copilot.plans.state_'+stored?.status)}
        </div>}
      </td>
      <td>{plan.symbol} · {plan.timeframe}<div className={styles.notice}>{t('copilot.plans.'+plan.trigger)}</div></td>
      <td>{plan.entryPrice}</td><td>{plan.stopLossPrice}</td><td>{plan.takeProfitPrices.join(' / ')}</td>
    </tr>
    {expanded && hasStarted && <tr>
      <td colSpan={5}>
        <section className={ticket.receipt} aria-label={t('copilot.plans.details')} aria-busy={reading}>
          <div className={ticket.receiptHeader}>
            <strong>{entryOrder ? t('copilot.plans.'+(isLimit?'limitOrder':'marketOrder')) : t('copilot.plans.state_'+stored?.status)}</strong>
            {limitPrice != null && <span>{t('copilot.plans.currentLimit', {price: limitPrice})}</span>}
            <button type="button" className={styles.textButton} disabled={reading} onClick={()=>void read()}>{t('copilot.plans.read')}</button>
          </div>
          {orders.map((order,index)=>{
            const fill = order.fill_price || order.avg_fill_price;
            const rejection = order.rejectionReason?.trim() || order.rejection_reason?.trim();
            return <p key={order.id || index} role="status">
              {order.id && t('copilot.plans.order', {id:order.id,status:statusText(order),filled:order.filled_quantity??0,quantity:order.quantity??'—'})}
              {fill ? ' · '+t('copilot.plans.fillPrice',{price:fill}) : ''}
              {order.exit_reason_semantic ? ' · '+t('copilot.plans.'+order.exit_reason_semantic,{defaultValue:order.exit_reason_semantic}) : ''}
              {rejection && <span className={ticket.error}>{rejection}</span>}
            </p>;
          })}
          {stored?.confirmedStopLossPrice && <p className={styles.notice}>
            {stored.eeMode === 'trail_stop' && stored.trailingPoints
              ? t('copilot.plans.trailingReceipt', {
                stop: stored.trailingPoints.copilotStop,
                targets: [stored.trailingPoints.copilotPartialTarget, stored.trailingPoints.copilotTarget].filter(value=>value != null).join(' / '),
              })
              : 'SL '+stored.confirmedStopLossPrice+' · '+stored.confirmedTakeProfitPrices?.map((price,index)=>'TP'+(index+1)+' '+price).join(' · ')}
            {stored.firstTakeProfitQuantity ? ' · '+t('copilot.plans.splitReceipt',{first:stored.firstTakeProfitQuantity}) : ''}
          </p>}
          {stored?.status==='armed' && !orders.length && <p>{t('copilot.plans.waiting')}</p>}
          {brokerAccountId && stored?.operationId && stored.status==='submitted' && entryOrder &&
            (entryOrder.status.toLowerCase()==='filled' || Number(entryOrder.filled_quantity)>0) &&
            <CopilotTrailControl key={brokerAccountId+':'+stored.operationId} token={token} authorized={authorized}
              symbol={plan.symbol} brokerAccountId={brokerAccountId} operationId={stored.operationId}/>}
          {stored?.ordersStatus==='unavailable' && <p>{t('copilot.plans.ordersUnavailable')}</p>}
          {working && <form className={ticket.manage} onSubmit={event=>{event.preventDefault();void onManage('amend');}}>
            {canAmend && <>
              <PriceField id={id+'-amend'} label={t('copilot.plans.newLimit')} value={limitDraft}
                disabled={Boolean(management)} onChange={setNewLimit}/>
              <button type="submit" className={buttons.secondaryButton}
                disabled={Boolean(management) || Number(limitDraft)<=0 || Number(limitDraft)===limitPrice}>
                {t('copilot.plans.amend')}
              </button>
            </>}
            <button type="button" className={ticket.cancelOrder} disabled={Boolean(management)}
              onClick={()=>void onManage('cancel')}>{t('copilot.plans.cancelOrder')}</button>
            {management && <span className={styles.notice} role="status">{t('common.loading')}</span>}
          </form>}
          {(manageError || error) && <p className={ticket.error} role="alert">{alertText((manageError || error)!)}</p>}
        </section>
      </td>
    </tr>}
    <Modal open={open} title={t('copilot.plans.title')} subtitle={plan.symbol+' · '+plan.timeframe+' · '+t('copilot.plans.'+(plan.side==='buy'?'long':'short'))}
      dialogClassName={ticket.dialog} onClose={()=>setOpen(false)}
      footer={<div className={ticket.footer}>
        {error && <p className={ticket.error} role="alert">{alertText(error)}</p>}
        <div className={ticket.footerActions}>
          {mutation && !mutation.sending
            ? <button type="button" className={buttons.secondaryButton} disabled={reading} onClick={()=>void read()}>{t('copilot.plans.read')}</button>
            : <button type="button" className={buttons.secondaryButton} onClick={()=>setOpen(false)}>{t('common.cancel')}</button>}
          <button type="submit" form={formId} className={buttons.primaryButton}
            disabled={!authorized || (!receipt && !mutation) || mutation?.sending || (receipt?.status==='pending' && !mutation)}>
            {t(mutation?.sending ? 'copilot.plans.sending' : mutation ? 'copilot.plans.retry' : 'copilot.plans.start')}
          </button>
        </div>
      </div>}>
      {mutation ? <p role="status" className={ticket.hint}>{t(mutation.sending?'copilot.plans.sending':'copilot.plans.pending')}</p> : null}
      <form id={formId} className={ticket.form} aria-busy={reading} onSubmit={event=>{event.preventDefault();void start();}}>
        <div className={ticket.grid}>
          <PriceField id={id+'-entry'} label={t('copilot.plans.entryPrice')} value={String(mutation?.body.entryPrice ?? draft.entry ?? plan.entryPrice)}
            disabled={formDisabled} onChange={value=>update('entry',value)}/>
          <label className={ticket.field}>{t('copilot.plans.quantity')}
            <input required type="number" min="0.00000001" step="any"
              value={mutation?.body.quantity ?? draft.quantity} disabled={formDisabled} onChange={event=>update('quantity',event.target.value)}/>
          </label>
        </div>
        <p className={ticket.hint}>{t('copilot.plans.'+(plan.side==='buy'?'routeLong':'routeShort'))}</p>
        <div className={ticket.protection}>
          <h3>{t('copilot.plans.protection')}</h3>
          <label className={ticket.toggle}>
            <input type="checkbox" checked={trailStop} disabled={formDisabled}
              aria-describedby={trailStop ? id+'-trailing-help' : undefined}
              onChange={event=>update('trailStop',event.target.checked)}/>
            {t('copilot.plans.trailStop')}
          </label>
          {trailStop && <p className={ticket.hint} id={id+'-trailing-help'}>{t('copilot.plans.trailStopHelp')}</p>}
          <div className={ticket.grid}>
            <PriceField id={id+'-stop'} label={t('copilot.plans.stop')} value={String(mutation?.body.stopLossPrice ?? draft.stop)}
              suggestions={[plan.stopLossPrice]} disabled={formDisabled} onChange={value=>update('stop',value)}/>
            <PriceField id={id+'-tp1'} label={t('copilot.plans.tp1')} value={String(mutation?.body.takeProfitPrices?.[0] ?? draft.tp1)}
              suggestions={plan.takeProfitPrices} disabled={formDisabled} onChange={value=>update('tp1',value)}/>
            {splitEnabled && <>
              <PriceField id={id+'-tp2'} label={t('copilot.plans.tp2')} value={String(mutation?.body.takeProfitPrices?.[1] ?? draft.tp2)}
                suggestions={plan.takeProfitPrices} disabled={formDisabled} onChange={value=>update('tp2',value)}/>
              <label className={ticket.field}>{t('copilot.plans.firstQuantity')}
                <input type="number" min="0.00000001" max={currentQuantity-0.00000001} step="any" required
                  value={mutation?.body.firstTakeProfitQuantity ?? draft.firstQuantity} disabled={formDisabled} onChange={event=>update('firstQuantity',event.target.value)}/>
              </label>
            </>}
          </div>
          <label className={ticket.toggle}>
            <input type="checkbox" checked={splitEnabled} disabled={formDisabled || currentQuantity<=1} onChange={event=>update('split',event.target.checked)}/>
            {t('copilot.plans.split')}
          </label>
        </div>
      </form>
    </Modal>
  </>;
}

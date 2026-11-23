import {useEffect,useId,useRef,useState} from 'react';
import {useTranslation} from '@i18n';
import Modal from '@components/modals/Modal';
import {resolveRequestUrl} from '@services/config';
import {CopilotApiError} from './api';
import {subscribeWebSocket} from '@services/websocketHub';
import CopilotTrailControl from './CopilotTrailControl';
import ConditionalPlanRow from './ConditionalPlanRow';
import ImmediatePlanRow from './ImmediatePlanRow';
import PriceField from './TradePlanPriceField';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import styles from './CopilotPanel.module.css';
import ticket from './TradePlans.module.css';

interface PlanLevels {id:string;side:'buy'|'sell';symbol:string;timeframe:string;entryPrice:string;stopLossPrice:string;takeProfitPrices:string[]}
export type ConditionalTradePlan = PlanLevels & {trigger:'close_break'|'close_break_retest'};
export type ImmediateTradePlan = PlanLevels & {trigger:'immediate'};
export type TradePlan = ConditionalTradePlan | ImmediateTradePlan;
interface PlanOrder {id?:number;status:string;order_type?:string;limit_price?:number;broker_native_status?:string;adapter_id?:string;filled_quantity?:number;quantity?:number;fill_price?:number;avg_fill_price?:number;position_effect?:string;exit_reason_semantic?:string;notes?:string;rejection_reason?:string;rejectionReason?:string}
interface Receipt {status:string;eeMode?:'trail_stop';trailingPoints?:{copilotStop:number;copilotTarget:number;copilotPartialTarget?:number};operationId?:string;executionMode?:string;deploymentId?:number;orderType?:string;entryPrice?:number;order?:PlanOrder;orders?:PlanOrder[];ordersStatus?:string;confirmedStopLossPrice?:string;confirmedTakeProfitPrices?:string[];firstTakeProfitQuantity?:number}
// The legacy route remains for reading/managing a previously submitted order.
// Conditional cards never POST to /execute.
export const planTransport={subscribe:subscribeWebSocket};
export async function planRequest<T>(path:string,token:string,body?:{limitPrice:number},method:'GET'|'PATCH'|'DELETE'='GET'):Promise<T>{
  if (!/^[^/]+\/[^/]+(?:\/order)?$/.test(path) || (method==='GET' ? path.endsWith('/order') : !path.endsWith('/order'))) {
    throw new CopilotApiError('COPILOT_CONDITIONAL_UNAVAILABLE',0);
  }
  const response=await fetch(resolveRequestUrl('/spec/copilot/plans/'+path),{method,credentials:'include',
    headers:{Accept:'application/json',Authorization:'Bearer '+token,'X-ATI-CSRF':'1',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const value=await response.json().catch(()=>null);
  if(!response.ok)throw new CopilotApiError(value?.detail?.code||(response.status===401?'COPILOT_PLAN_AUTH_REQUIRED':response.status===403?'COPILOT_PLAN_ACCESS_DENIED':'COPILOT_PLAN_OUTCOME_UNKNOWN'),response.status);
  if(!value||typeof value.status!=='string')throw new CopilotApiError('COPILOT_PLAN_OUTCOME_UNKNOWN',response.status);
  return value as T;
}

interface PlanAccess {turnId:string;ownerKey:string;token:string;authorized:boolean;brokerAccountId?:string}

export function renderedTradePlans(raw: unknown, allowImmediate = false): TradePlan[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set<string>();
  return raw.filter((item: unknown): item is TradePlan => {
    if (!item || typeof item !== 'object') return false;
    const plan = item as Partial<TradePlan>;
    if (typeof plan.id !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(plan.id) || ids.has(plan.id) ||
        (plan.side!=='buy'&&plan.side!=='sell') || (plan.trigger!=='close_break'&&plan.trigger!=='close_break_retest'&&!(allowImmediate&&plan.trigger==='immediate')) ||
        typeof plan.symbol!=='string' || typeof plan.timeframe!=='string' ||
        typeof plan.entryPrice!=='string' || typeof plan.stopLossPrice!=='string' ||
        !Array.isArray(plan.takeProfitPrices) || !plan.takeProfitPrices.length ||
        plan.takeProfitPrices.some(price=>typeof price!=='string')) return false;
    ids.add(plan.id);
    return true;
  });
}

export function tradePlanPresentation(feature:string,result?:{recommendation?:unknown;tradePlans?:unknown}|null){
  const candidate=result?.recommendation;
  const recommendation=feature==='chat'||feature==='plan.prepare'
    ? candidate==='HOLD'||candidate==='CONDITIONAL'||candidate==='IMMEDIATE'?candidate:undefined
    : undefined;
  const allowImmediate=feature==='chat'&&recommendation==='IMMEDIATE';
  const plans=allowImmediate
    ?renderedTradePlans(result?.tradePlans,true).filter(plan=>plan.trigger==='immediate')
    :feature==='chat'&&recommendation==='CONDITIONAL'?renderedTradePlans(result?.tradePlans):[];
  return {recommendation,plans,allowImmediate};
}

export function historicalConditionalWatches(feature:string,result:Record<string,unknown>|null,visiblePlans:TradePlan[]):ConditionalTradePlan[] {
  if (!result || (feature!=='chat'&&feature!=='plan.prepare')) return [];
  const ids = new Set(visiblePlans.map(plan=>plan.id));
  // Only the current owned turn's old structured lanes, which were bounded to four per lane.
  const trade = Array.isArray(result.tradePlans)?result.tradePlans.slice(0,4):[];
  const contingency = feature==='chat'&&Array.isArray(result.contingencyPlans)?result.contingencyPlans.slice(0,4):[];
  return renderedTradePlans([...trade,...contingency]).filter(
    (plan):plan is ConditionalTradePlan=>plan.trigger!=='immediate'&&!ids.has(plan.id));
}

export default function TradePlans({plans,pendingConfirmation=false,allowImmediate=false,...access}:PlanAccess&{plans:TradePlan[];pendingConfirmation?:boolean;allowImmediate?:boolean}){
  const {t}=useTranslation();
  const rows=renderedTradePlans(plans,allowImmediate&&!pendingConfirmation);
  if(!rows.length)return null;
  return <div className={styles.candidate}><div className={styles.tableScroll}><table>
    {pendingConfirmation&&<caption>{t('copilot.plans.pendingConfirmation')}</caption>}
    <thead><tr><th>{t('copilot.plans.direction')}</th><th>{t('copilot.context')}</th><th>{t('copilot.plans.entry')}</th><th>SL</th><th>TP</th></tr></thead>
    <tbody>{rows.map(plan=><HistoricalPlan key={access.ownerKey+':'+access.turnId+':'+plan.id+':'+(access.brokerAccountId||'')} plan={plan} {...access}/>)}</tbody>
  </table></div></div>;
}

function HistoricalPlan({plan,turnId,ownerKey,token,authorized,brokerAccountId}:PlanAccess&{plan:TradePlan}){
  const {t}=useTranslation(),id=useId(),key=ownerKey+':'+turnId+':'+plan.id;
  const [reading,setReading]=useState(false),[error,setError]=useState<string|null>(null),[stored,setReceipt]=useState<Receipt|null>(null);
  const [selectedOrderId,setSelectedOrderId]=useState<number>();
  const [manageError,setManageError]=useState<string|null>(null);
  const [newLimit,setNewLimit]=useState<string|null>(null);
  const [management,setManagement]=useState<'amend'|'cancel'|null>(null);
  const managing=useRef(false);
  const path=encodeURIComponent(turnId)+'/'+encodeURIComponent(plan.id);
  const openOrderDetails=(orderId:number)=>{
    setReceipt(null);setNewLimit(null);setManageError(null);setError(null);setSelectedOrderId(orderId);
  };
  const readBusy=useRef(false),readAgain=useRef(false),visible=useRef(false),readGeneration=useRef(0);
  const storedRef=useRef(stored);storedRef.current=stored;
  const read=async()=>{
    if(!visible.current)return;
    if(readBusy.current){readAgain.current=true;return;}
    const generation=readGeneration.current;
    readBusy.current=true;
    setReading(true);setError(null);
    try{const value=await planRequest<Receipt>(path,token);
      if(!visible.current||generation!==readGeneration.current)return;
      if(value.order?.id!==selectedOrderId){setReceipt(null);setError('COPILOT_PLAN_OUTCOME_UNKNOWN');return;}
      setReceipt(value);
    }catch(failure){if(visible.current&&generation===readGeneration.current)setError(failure instanceof CopilotApiError?failure.code:'COPILOT_PLAN_OUTCOME_UNKNOWN');}
    finally{readBusy.current=false;if(visible.current)setReading(false);if(readAgain.current&&visible.current){readAgain.current=false;void readRef.current();}}
  };
  const readRef=useRef(read);readRef.current=read;
  const observing=selectedOrderId!==undefined&&authorized;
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
  },[observing,key,token,selectedOrderId]);
  const orders = stored?.orders?.length ? stored.orders : stored?.order ? [stored.order] : [];
  const entryOrder = orders.find(order => order.id && order.id === stored?.order?.id);
  const orderType = entryOrder?.order_type || (stored?.orderType === 'limit' ? 'LMT' : 'MKT');
  const isLimit = orderType === 'LMT';
  const working = stored?.status === 'submitted' && isLimit && entryOrder && ['Submitted', 'PreSubmitted'].includes(entryOrder.status)
    && !['PendingCancel', 'PendingCxl', 'CancelSubmitted'].includes(entryOrder.broker_native_status || '');
  const canAmend = working && entryOrder.adapter_id === 'ibkr_paper';
  const limitPrice = entryOrder?.limit_price ?? (isLimit ? stored?.entryPrice : undefined);
  const limitDraft = newLimit ?? String(limitPrice ?? '');
  const onManage = async (action: 'amend' | 'cancel') => {
    if (!authorized || !working || entryOrder.id!==selectedOrderId || !brokerAccountId || managing.current) return;
    managing.current = true;
    setManagement(action);
    setManageError(null);
    try {
      const value = action === 'amend'
        ? await planRequest<Receipt>(path+'/order', token, {limitPrice: Number(limitDraft)}, 'PATCH')
        : await planRequest<Receipt>(path+'/order', token, undefined, 'DELETE');
      if(value.order?.id===selectedOrderId){setReceipt(value);setNewLimit(null);}
      else setManageError('COPILOT_PLAN_OUTCOME_UNKNOWN');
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
  return <>
    {plan.trigger==='immediate'
      ?<ImmediatePlanRow plan={plan} turnId={turnId} ownerKey={ownerKey} token={token} authorized={authorized} onOrderDetails={openOrderDetails}/>
      :<ConditionalPlanRow plan={plan} turnId={turnId} ownerKey={ownerKey} token={token} authorized={authorized} onOrderDetails={openOrderDetails}/>}
    <Modal open={observing} title={t('copilot.plans.details')} subtitle={plan.symbol+' · '+plan.timeframe}
      dialogClassName={ticket.dialog} onClose={()=>{if(!managing.current)setSelectedOrderId(undefined);}}>
        <section className={ticket.receipt} aria-label={t('copilot.plans.details')} aria-busy={reading}>
          <div className={ticket.receiptHeader}>
            <strong>{entryOrder ? t('copilot.plans.'+(isLimit?'limitOrder':'marketOrder'))
              : stored && ['submitted','armed','rejected'].includes(stored.status) ? t('copilot.plans.state_'+stored.status)
              : reading ? t('common.loading') : ''}</strong>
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
          {working && brokerAccountId && <form className={ticket.manage} onSubmit={event=>{event.preventDefault();void onManage('amend');}}>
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
    </Modal>
  </>;
}

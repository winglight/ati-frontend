import {useCallback,useEffect,useId,useRef,useState} from 'react';
import Modal from '@components/modals/Modal';
import {useTranslation} from '@i18n';
import {registerSessionCache} from '@services/sessionCache';
import {subscribeWebSocket} from '@services/websocketHub';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import {CopilotApiError} from './api';
import {conditionalPlanRequest,type ConditionalPlan,type ConditionalReceipt,type ConditionalStatus} from './conditionalPlanApi';
import {CopilotSessionMap} from './sessionMap';
import type {TradePlan} from './TradePlans';
import styles from './CopilotPanel.module.css';
import ticket from './TradePlans.module.css';

const unknownMutations = new CopilotSessionMap<string>('ati.copilot.conditional-write-unknown.v1', (v): v is string => v === 'POST' || v === 'DELETE');
registerSessionCache(() => unknownMutations.clear());

export const conditionalTransport={subscribe:subscribeWebSocket};

const waiting = (status?: ConditionalStatus) => status === 'waiting_breakout' || status === 'waiting_retest';
const notStarted = (status?: ConditionalStatus) => status === 'not_started';
const preAdmissionRejections = new Set([
  'COPILOT_CONDITIONAL_EXPIRY_TOO_SOON', 'COPILOT_CONDITIONAL_SESSION_CHANGED',
  'COPILOT_CONDITIONAL_PATTERN_UNAVAILABLE', 'COPILOT_PLAN_TARGET_INVALID',
  'COPILOT_CONDITIONAL_TICK_SIZE_UNAVAILABLE', 'COPILOT_CONDITIONAL_PRICE_BOUNDARY_UNAVAILABLE',
]);
const failureCode = (e: unknown) => e instanceof CopilotApiError ? e.code : 'COPILOT_CONDITIONAL_OUTCOME_UNKNOWN';
const formatExpiry = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ')+' UTC';

function Conditions({plan}:{plan:ConditionalPlan}){
  const {t}=useTranslation();
  const tt=(key:string, params:Record<string,unknown>={})=>t('copilot.conditional.'+key,params);
  const buy=plan.side==='buy';
  return <>
    <dl className={ticket.conditionalFields}>
      <dt>{tt('contract')}</dt><dd>{plan.contract.localSymbol} · {plan.contract.id}</dd>
      <dt>{tt('session')}</dt><dd>{plan.session.start}–{plan.session.end} · {plan.session.timezone}</dd>
      <dt>{tt('scope')}</dt><dd>{tt(plan.account.brokerEnvironment==='LIVE'?'liveShadow':plan.account.brokerEnvironment==='PAPER'?'paperShadow':'noAccount')}
        {plan.account.label ? ' · '+plan.account.label : ''}</dd>
      <dt>{tt('protection')}</dt><dd>SL {plan.stopLossPrice} · TP {plan.takeProfitPrice}</dd>
      <dt>{tt('netRR')}</dt><dd>{plan.minimumNetRewardRisk}</dd>
      <dt>{tt('priceBoundary')}</dt>
      <dd>{plan.priceEvidence==='fresh'&&plan.entryPriceBoundary
        ? tt(buy?'maxPrice':'minPrice',{price:plan.entryPriceBoundary}) : tt('priceUnavailable')}</dd>
      {plan.illustrativeGrossBoundary&&<>
        <dt>{tt('illustrativeBoundary')}</dt>
        <dd>{tt(buy?'maxPrice':'minPrice',{price:plan.illustrativeGrossBoundary})}</dd>
      </>}
    </dl>
    <ol className={ticket.conditionalSteps}>
      <li>{tt(buy?'buyBreakout':'sellBreakout',{level:plan.breakoutPrice})}</li>
      <li>{tt(buy?'buyRetest':'sellRetest',{level:plan.breakoutPrice,bars:plan.maxRetestBars})}</li>
      <li>{tt('recheck')}</li>
    </ol>
  </>;
}

export default function ConditionalPlanRow({plan,turnId,ownerKey,token,authorized,readHistory,historyExpanded}:{
  plan:TradePlan;turnId:string;ownerKey:string;token:string;authorized:boolean;readHistory?:()=>void;historyExpanded?:boolean;
}){
  const {t}=useTranslation(), formId=useId();
  const key=JSON.stringify([ownerKey,turnId,plan.id]);
  const eligible=plan.trigger==='close_break_retest'&&plan.timeframe==='5m';
  const [open,setOpen]=useState(false),[receipt,setReceipt]=useState<ConditionalReceipt>();
  const [busy,setBusy]=useState<'POST'|'DELETE'|null>(null),[reading,setReading]=useState(false);
  const [confirmation,setConfirmation]=useState(false),[cancelConfirmation,setCancelConfirmation]=useState(false);
  const [quantity,setQuantity]=useState('1'),[minutes,setMinutes]=useState('30');
  const [error,setError]=useState<string|null>(null),[readFailed,setReadFailed]=useState(false);
  const [previewChanged,setPreviewChanged]=useState(false);
  const [unknown,setUnknown]=useState(()=>unknownMutations.get(key));
  const inFlight=useRef(false),readControl=useRef<AbortController|null>(null),sequence=useRef(0);
  const receiptRef=useRef<ConditionalReceipt>();
  const preview=receipt?.conditionalPlan, status=receipt?.status, previewBinding=receipt?.previewBinding;
  const tt=(name:string,params:Record<string,unknown>={})=>t('copilot.conditional.'+name,params);
  const read=useCallback(async()=>{
    if(!authorized||!eligible||inFlight.current||readControl.current)return;
    const control=new AbortController(), observed=++sequence.current;
    readControl.current=control;
    setReading(true);
    try{
      const next=await conditionalPlanRequest(turnId,plan.id,token,plan,'GET',undefined,control.signal);
      if(control.signal.aborted||observed!==sequence.current)return;
      const current=receiptRef.current;
      if(current?.operationId&&(!next.operationId||next.operationId!==current.operationId||
          (next.revision<current.revision||(next.revision===current.revision&&next.status!==current.status)))){
        setReadFailed(true);setError('COPILOT_CONDITIONAL_OUTCOME_UNKNOWN');return;
      }
      if(next.previewBinding!==current?.previewBinding||next.canArm!==current?.canArm||
          JSON.stringify(next.conditionalPlan)!==JSON.stringify(current?.conditionalPlan))setConfirmation(false);
      receiptRef.current=next;setReceipt(next);setReadFailed(false);setError(null);
      // Preserve uncertain state if a concurrent write is not yet visible. Never turn that into another arm.
      const uncertain=unknownMutations.get(key);
      if(next.status!=='not_started'&&(uncertain!=='DELETE'||!waiting(next.status))){
        unknownMutations.delete(key);setUnknown(undefined);
      }
    }catch(failure){
      if(!control.signal.aborted&&observed===sequence.current){setReadFailed(true);setError(failureCode(failure));}
    }finally{
      if(readControl.current===control){readControl.current=null;setReading(false);}
    }
  },[authorized,eligible,key,plan,token,turnId]);

  useEffect(()=>{
    if(!open||!authorized)return;
    void read();
    return ()=>{sequence.current++;readControl.current?.abort();readControl.current=null;};
  },[open,authorized,read]);

  useEffect(()=>{
    if(!open||!authorized||!waiting(status)||busy)return;
    const timer=window.setInterval(()=>void read(),5000);
    return ()=>window.clearInterval(timer);
  },[open,authorized,status,busy,read]);

  useEffect(()=>{
    if(!open||!authorized||!receipt?.operationId||!waiting(status))return;
    const operationId=receipt.operationId;
    let latest=receipt.revision, active=true;
    const socket=conditionalTransport.subscribe({name:'copilot-conditional:'+key,path:'/ws/events',tokenProvider:()=>token,
      onOpen:()=>{if(active)socket.send({action:'subscribe',topics:['copilot.conditional.changed']});},
      onMessage:raw=>{try{
        const event=JSON.parse(raw), payload=event.payload;
        if(!active||event.type!=='event'||event.event!=='copilot.conditional.changed'||payload?.operationId!==operationId
          ||!Number.isSafeInteger(payload.revision)||payload.revision<=latest)return;
        latest=payload.revision;
        void read();
      }catch{/* Ignore unrelated events. */}}});
    return ()=>{active=false;socket.dispose();};
  },[authorized,key,open,read,receipt?.operationId,receipt?.revision,status,token]);

  const amount=Number(quantity), duration=Number(minutes);
  const validInputs=Number.isSafeInteger(amount)&&amount>=1&&amount<=100&&Number.isSafeInteger(duration)&&duration>=15&&duration<=1440;
  const canArm=authorized&&eligible&&open&&!inFlight.current&&!busy&&!reading&&!readFailed&&!unknown
    && notStarted(status)&&Boolean(preview)&&Boolean(previewBinding)&&receipt?.canArm===true&&confirmation&&validInputs;
  const canCancel=authorized&&eligible&&open&&!inFlight.current&&!busy&&!reading&&!readFailed&&!unknown&&waiting(status);
  const mutate=async(method:'POST'|'DELETE')=>{
    if(method==='POST'?(!canArm||!previewBinding):(!canCancel||!cancelConfirmation))return;
    let refreshPreview=false;
    const observed=++sequence.current;
    inFlight.current=true;setBusy(method);setError(null);setPreviewChanged(false);setCancelConfirmation(false);setConfirmation(false);
    // Latch before sending; remounting or transport loss cannot transform uncertainty into a new submission.
    unknownMutations.set(key,method);setUnknown(method);
    try{
      const next=await conditionalPlanRequest(turnId,plan.id,token,plan,method,
        method==='POST'&&previewBinding?{quantity:amount,expiresAt:Math.floor(Date.now()/1000)+duration*60,targetIndex:0,previewBinding}:undefined);
      const prior=receiptRef.current;
      if((method==='POST'&&next.previewBinding!==previewBinding)||next.status==='not_started'||(method==='DELETE'&&waiting(next.status))||
          (prior?.operationId&&(next.operationId!==prior.operationId||next.revision<=prior.revision)))
        throw new CopilotApiError('COPILOT_CONDITIONAL_OUTCOME_UNKNOWN',0);
      unknownMutations.delete(key);
      if(observed!==sequence.current)return;
      receiptRef.current=next;setReceipt(next);setUnknown(undefined);setReadFailed(false);
    }catch(failure){
      const code=failureCode(failure);
      const stalePreview=method==='POST'&&failure instanceof CopilotApiError&&failure.status===409
        &&code==='COPILOT_CONDITIONAL_PREVIEW_CHANGED';
      const noAdmission=stalePreview||(method==='POST'&&failure instanceof CopilotApiError&&[409,422].includes(failure.status)
        &&preAdmissionRejections.has(code));
      if(noAdmission)unknownMutations.delete(key);
      if(observed===sequence.current){
        if(noAdmission)setUnknown(undefined);
        if(stalePreview){setPreviewChanged(true);refreshPreview=true;}
        else setError(code);
        setReadFailed(true);
      }
    }finally{
      inFlight.current=false;setBusy(null);
      if(refreshPreview)void read();
    }
  };
  const openPreview=()=>{setConfirmation(false);setCancelConfirmation(false);setOpen(true);};
  const dismiss=()=>{if(!inFlight.current)setOpen(false);};
  const action=tt(plan.side==='buy'?'armLong':'armShort');
  return <>
    <tr>
      <td>
        <button type="button" className={styles.textButton} disabled={!authorized||!eligible}
          onClick={event=>{event.currentTarget.focus();openPreview();}}>
          {status&&status!=='not_started'?tt('showStatus',{action}):action}
        </button>
        <div className={ticket.rowStatus} role="status">{!eligible?tt('unsupported'):
          unknown?tt('outcomeUnknown'):status?tt('status.'+status):tt('shadow')}</div>
        {readHistory&&<button type="button" className={styles.textButton} disabled={!authorized}
          aria-expanded={historyExpanded} onClick={readHistory}>{tt('history')}</button>}
      </td>
      <td>{plan.symbol} · {plan.timeframe}<div className={styles.notice}>{tt('levelsNotOrders')}</div></td>
      <td>{plan.entryPrice}</td><td>{plan.stopLossPrice}</td><td>{plan.takeProfitPrices.join(' / ')}</td>
    </tr>
    <Modal open={open} title={action} subtitle={plan.symbol+' · '+plan.timeframe} dialogClassName={ticket.dialog} onClose={dismiss}
      footer={<div className={ticket.footer}>
        {previewChanged&&<p role="status" className={ticket.hint}>{tt('reason.COPILOT_CONDITIONAL_PREVIEW_CHANGED')}</p>}
        {error&&<p role="alert" className={ticket.error}>{tt('reason.'+error,{defaultValue:tt('failure',{code:error})})}</p>}
        <div className={ticket.footerActions}>
          <button type="button" className={buttons.secondaryButton} disabled={Boolean(busy)} onClick={dismiss}>{tt('close')}</button>
          <button type="button" className={buttons.secondaryButton} disabled={reading||Boolean(busy)} onClick={()=>void read()}>{tt('refresh')}</button>
          {notStarted(status)&&<button type="submit" form={formId} className={buttons.primaryButton} disabled={!canArm}>{tt('confirmArm')}</button>}
          {waiting(status)&&<button type="button" className={ticket.cancelOrder} disabled={!canCancel}
            onClick={()=>{if(cancelConfirmation)void mutate('DELETE');else setCancelConfirmation(true);}}>
            {tt(cancelConfirmation?'confirmCancel':'cancel')}
          </button>}
        </div>
      </div>}>
      <div aria-busy={reading||Boolean(busy)} className={ticket.form}>
        <p className={ticket.hint}>{tt('noOrders')}</p>
        {receipt&&<p role="status">{tt('status.'+status)}{receipt.barsWaited!=null&&' · '+tt('barsWaited',{count:receipt.barsWaited})}
          {receipt.expiresAt&&' · '+tt('expires',{time:formatExpiry(receipt.expiresAt)})}</p>}
        {receipt?.firstEligibleBarStart&&<p className={ticket.hint}>{tt('firstBar',{time:formatExpiry(Date.parse(receipt.firstEligibleBarStart)/1000)})}</p>}
        {receipt?.canArm!==true&&notStarted(status)&&<p className={ticket.hint}>{tt('notReady')}</p>}
        {receipt?.setupConfirmed&&<p className={ticket.hint}>{tt('setupConfirmed')}</p>}
        {receipt?.reason&&<p className={ticket.hint}>{tt('reason.'+receipt.reason,{defaultValue:tt('failure',{code:receipt.reason})})}</p>}
        {unknown&&<p role="alert" className={ticket.error}>{tt('outcomeUnknown')}</p>}
        {cancelConfirmation&&<p role="status">{tt('cancelExplanation')}</p>}
        {preview?<Conditions plan={preview}/>:<p className={ticket.hint}>{tt(reading?'loading':'previewUnavailable')}</p>}
        {preview&&notStarted(status)&&<form id={formId} onSubmit={event=>{event.preventDefault();void mutate('POST');}}>
          <div className={ticket.grid}>
            <label className={ticket.field}>{tt('quantity')}
              <input type="number" value={quantity} min={1} max={100} step={1} required disabled={Boolean(busy)||Boolean(unknown)}
                onChange={event=>{setQuantity(event.target.value);setConfirmation(false);}}/>
            </label>
            <label className={ticket.field}>{tt('minutes')}
              <input type="number" value={minutes} min={15} max={1440} step={1} required disabled={Boolean(busy)||Boolean(unknown)}
                onChange={event=>{setMinutes(event.target.value);setConfirmation(false);}}/>
            </label>
          </div>
          <p className={ticket.hint}>{tt('validityHelp')}</p>
          <label className={ticket.toggle}><input type="checkbox" checked={confirmation}
            disabled={reading||readFailed||Boolean(busy)||Boolean(unknown)||receipt?.canArm!==true}
            onChange={event=>{setConfirmation(event.target.checked);if(event.target.checked)setPreviewChanged(false);}}/>{tt('acknowledge')}</label>
        </form>}
      </div>
    </Modal>
  </>;
}

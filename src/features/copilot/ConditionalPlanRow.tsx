import {useCallback,useEffect,useId,useRef,useState} from 'react';
import Modal from '@components/modals/Modal';
import {useTranslation} from '@i18n';
import {registerSessionCache} from '@services/sessionCache';
import {subscribeWebSocket} from '@services/websocketHub';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import {CopilotApiError} from './api';
import {usesLatestPriceAfterClose, conditionalPlanRequest,previewConditionalProtection,type ConditionalPlan,type ConditionalPreview,type ConditionalReceipt,type ConditionalStatus} from './conditionalPlanApi';
import {CopilotSessionMap} from './sessionMap';
import type {ConditionalTradePlan} from './TradePlans';
import PriceField from './TradePlanPriceField';
import styles from './CopilotPanel.module.css';
import ticket from './TradePlans.module.css';

const unknownMutations = new CopilotSessionMap<string>('ati.copilot.conditional-write-unknown.v1', (v): v is string => v === 'POST' || v === 'DELETE');
registerSessionCache(() => unknownMutations.clear());

export const conditionalTransport={subscribe:subscribeWebSocket};

const entryReviewRequired = 'COPILOT_CONDITIONAL_ENTRY_CAP_REQUIRES_REVIEW';
const waiting = (status?: ConditionalStatus) => status === 'waiting_breakout' || status === 'waiting_retest' || status === 'waiting_entry';
const trackStatus = (status?: ConditionalStatus) => waiting(status)||status==='outcome_unknown';
const notStarted = (status?: ConditionalStatus) => status === 'not_started';
const preAdmissionRejections = new Set([
  'COPILOT_CONDITIONAL_EXPIRY_TOO_SOON', 'COPILOT_CONDITIONAL_ADVICE_EXPIRED', 'COPILOT_CONDITIONAL_SESSION_CHANGED',
  'COPILOT_CONDITIONAL_PATTERN_UNAVAILABLE', 'COPILOT_PLAN_TARGET_INVALID',
  'COPILOT_CONDITIONAL_TICK_SIZE_UNAVAILABLE', 'COPILOT_CONDITIONAL_PRICE_BOUNDARY_UNAVAILABLE',
  'COPILOT_CONDITIONAL_ENTRY_REWARD_RISK_TOO_LOW',
  'COPILOT_CONDITIONAL_PRE_ARM_STOP_TOUCHED', 'COPILOT_CONDITIONAL_PRE_ARM_TARGET_TOUCHED',
  'COPILOT_CONDITIONAL_PRE_ARM_TRADE_UNAVAILABLE',
  'COPILOT_PLAN_PRICES_INVALID', 'COPILOT_PLAN_SPLIT_INVALID', 'COPILOT_PLAN_LIMIT_TICK_INVALID',
  entryReviewRequired,
]);
const failureCode = (e: unknown) => e instanceof CopilotApiError ? e.code : 'COPILOT_CONDITIONAL_OUTCOME_UNKNOWN';
const positive = (raw:string) => /^\d+(?:\.\d+)?$/.test(raw.trim())&&Number.isFinite(Number(raw))&&Number(raw)>0;
const formatExpiry = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ')+' UTC';

function Conditions({plan,monitoringOnly}:{plan:ConditionalPlan;monitoringOnly:boolean}){
  const {t}=useTranslation();
  const tt=(key:string, params:Record<string,unknown>={})=>t('copilot.conditional.'+key,params);
  const buy=plan.side==='buy';
  return <>
    <dl className={ticket.conditionalFields}>
      <dt>{tt('contract')}</dt><dd>{plan.contract.localSymbol} · {plan.contract.id}</dd>
      <dt>{tt('protection')}</dt><dd>SL {plan.stopLossPrice} · TP {plan.takeProfitPrice}</dd>
      {plan.protection&&<>
        {monitoringOnly&&<><dt>{tt('reviewedEntry')}</dt><dd>{plan.protection.entryPrice}</dd></>}
        <dt>{tt('reviewedProtectionMode')}</dt><dd>{tt(plan.protection.eeMode==='trail_stop'?'previewTrail':'previewFixed')}</dd>
        {plan.protection.firstTakeProfitQuantity!==null&&<>
          <dt>{tt('reviewedSplitTarget')}</dt>
          <dd>{plan.protection.takeProfitPrices[0]} · {t('copilot.plans.splitReceipt',{first:plan.protection.firstTakeProfitQuantity})}</dd>
        </>}
      </>}
      {monitoringOnly?<>
        {plan.minimumNetRewardRisk&&<><dt>{tt('netRR')}</dt><dd>{plan.minimumNetRewardRisk}</dd></>}
        <dt>{tt('priceBoundary')}</dt>
        <dd>{plan.priceEvidence==='fresh'&&plan.entryPriceBoundary
          ?tt(buy?'maxPrice':'minPrice',{price:plan.entryPriceBoundary}):tt('priceUnavailable')}</dd>
        {plan.illustrativeGrossBoundary&&<>
          <dt>{tt('illustrativeBoundary')}</dt>
          <dd>{tt(buy?'maxPrice':'minPrice',{price:plan.illustrativeGrossBoundary})}</dd>
        </>}
      </>:<>
        <dt>{tt('breakoutThreshold')}</dt><dd>{plan.breakoutPrice}</dd>
        <dt>{tt(buy?'buyCap':'sellFloor')}</dt><dd>{plan.entryPriceBoundary}</dd>
        {plan.entryRoomPoints&&<><dt>{tt('entryRoom')}</dt><dd>{tt('entryRoomPoints',{points:plan.entryRoomPoints})}</dd></>}
        {plan.minimumGrossRewardRisk&&<><dt>{tt('grossRewardRisk')}</dt><dd>{plan.minimumGrossRewardRisk}:1</dd></>}
      </>}
    </dl>
    <ol className={ticket.conditionalSteps}>
      <li>{tt(buy?'buyBreakout':'sellBreakout',{level:plan.breakoutPrice})}</li>
      {plan.trigger==='close_break_retest'&&<li>{tt(buy?'buyRetest':'sellRetest',{level:plan.breakoutPrice,bars:plan.maxRetestBars})}</li>}
      {usesLatestPriceAfterClose(plan.priceEvidence)&&plan.entryPriceBoundary&&
        <li>{tt(buy?'liveBuyEntry':'liveSellEntry',{limit:plan.entryPriceBoundary,level:plan.breakoutPrice})}</li>}
      <li>{tt(monitoringOnly?'recheck':'recheckStandard')}</li>
    </ol>
  </>;
}

export default function ConditionalPlanRow({plan,turnId,ownerKey,token,authorized,onOrderDetails}:{
  plan:ConditionalTradePlan;turnId:string;ownerKey:string;token:string;authorized:boolean;onOrderDetails:(orderId:number)=>void;
}){
  const {t}=useTranslation(), formId=useId();
  const key=JSON.stringify([ownerKey,turnId,plan.id]);
  const eligible=plan.timeframe==='5m'&&(plan.trigger==='close_break'||plan.trigger==='close_break_retest');
  const needsRetest=plan.trigger==='close_break_retest';
  const [open,setOpen]=useState(false),[receipt,setReceipt]=useState<ConditionalReceipt>();
  const [busy,setBusy]=useState<'POST'|'DELETE'|null>(null),[reading,setReading]=useState(false);
  const [confirmation,setConfirmation]=useState(false),[cancelConfirmation,setCancelConfirmation]=useState(false);
  const [quantity,setQuantity]=useState('1'),[minutes,setMinutes]=useState<string>(),[targetIndex,setTargetIndex]=useState(0);
  const [edit,setEdit]=useState(false),[reviewedDraft,setReviewedDraft]=useState<string>();
  const [entryReviewRequiredHere,setEntryReviewRequiredHere]=useState(false);
  const [protection,setProtection]=useState({entry:plan.entryPrice,stop:plan.stopLossPrice,tp1:plan.takeProfitPrices[0]??'',
    tp2:plan.takeProfitPrices[1]??'',trail:false,split:false,firstQuantity:'1'});
  const updateProtection=<K extends keyof typeof protection>(field:K,value:(typeof protection)[K])=>{
    setProtection(current=>({...current,[field]:value}));setConfirmation(false);setReviewedDraft(undefined);
  };
  const [error,setError]=useState<string|null>(null),[readFailed,setReadFailed]=useState(false);
  const [previewChanged,setPreviewChanged]=useState(false);
  const [unknown,setUnknown]=useState(()=>unknownMutations.get(key));
  const inFlight=useRef(false),readControl=useRef<AbortController|null>(null),sequence=useRef(0),pushReadPending=useRef(false);
  const receiptRef=useRef<ConditionalReceipt>();
  const preview=receipt?.conditionalPlan, status=receipt?.status, previewBinding=receipt?.previewBinding;
  const monitoringOnly=receipt?.dispatchMode==='shadow';
  const reviewEntry=entryReviewRequiredHere&&notStarted(status)&&!monitoringOnly;
  const observedOrderId=receipt?.observedOrderId;
  const tt=(name:string,params:Record<string,unknown>={})=>t('copilot.conditional.'+name,params);
  const reasonKey=(code:string)=>code===entryReviewRequired
    ?plan.side==='buy'?'reviewBuyCap':'reviewSellFloor'
    :code==='COPILOT_CONDITIONAL_EXPIRY_TOO_SOON'&&!needsRetest?'closeBreakExpiryTooSoon'
    :code==='COPILOT_CONDITIONAL_CANCELLED'&&!monitoringOnly?'standardCancelled':code;
  const read=useCallback(async function readStatus(draft?:ConditionalPreview){
    if(!authorized||!eligible||inFlight.current||readControl.current)return;
    const control=new AbortController(), observed=++sequence.current;
    readControl.current=control;
    setReading(true);
    try{
      const next=draft
        ?await previewConditionalProtection(turnId,plan.id,token,plan,draft,control.signal)
        :await conditionalPlanRequest(turnId,plan.id,token,plan,'GET',undefined,control.signal,targetIndex);
      if(control.signal.aborted||observed!==sequence.current)return;
      const current=receiptRef.current;
      if(current?.operationId&&(!next.operationId||next.operationId!==current.operationId||
          (next.revision<current.revision||(next.revision===current.revision&&next.status!==current.status)))){
        setReadFailed(true);setError('COPILOT_CONDITIONAL_OUTCOME_UNKNOWN');return;
      }
      if(next.previewBinding!==current?.previewBinding||next.canArm!==current?.canArm||
          JSON.stringify(next.conditionalPlan)!==JSON.stringify(current?.conditionalPlan))setConfirmation(false);
      if(next.status==='not_started'&&next.reason===entryReviewRequired)setEntryReviewRequiredHere(true);
      setReviewedDraft(draft&&next.status==='not_started'?JSON.stringify(draft):undefined);
      receiptRef.current=next;setReceipt(next);setReadFailed(false);setError(null);
      // Preserve uncertain state if a concurrent write is not yet visible. Never turn that into another arm.
      const uncertain=unknownMutations.get(key);
      if(next.status!=='not_started'&&(uncertain!=='DELETE'||!waiting(next.status))){
        unknownMutations.delete(key);setUnknown(undefined);
      }
    }catch(failure){
      if(!control.signal.aborted&&observed===sequence.current){setReadFailed(true);setError(failureCode(failure));}
    }finally{
      if(readControl.current===control){
        readControl.current=null;setReading(false);
        if(pushReadPending.current){pushReadPending.current=false;void readStatus();}
      }
    }
  },[authorized,eligible,key,plan,targetIndex,token,turnId]);

  useEffect(()=>{
    if(!open||!authorized)return;
    void read();
    return ()=>{sequence.current++;readControl.current?.abort();readControl.current=null;};
  },[open,authorized,read]);

  const trackedOperation=authorized&&trackStatus(status)?receipt?.operationId:undefined;
  useEffect(()=>{
    if(!trackedOperation)return;
    let active=true;
    const refreshFromPush=()=>{
      if(readControl.current||inFlight.current)pushReadPending.current=true;
      else void read();
    };
    const socket=conditionalTransport.subscribe({name:'copilot-conditional:'+key,path:'/ws/events',tokenProvider:()=>token,
      onOpen:()=>{if(active){socket.send({action:'subscribe',topics:['copilot.conditional.changed']});refreshFromPush();}},
      onMessage:raw=>{try{
        const event=JSON.parse(raw), payload=event.payload;
        if(!active||event.type!=='event'||event.event!=='copilot.conditional.changed'||payload?.operationId!==trackedOperation
          ||!Number.isSafeInteger(payload.revision)||payload.revision<=(receiptRef.current?.revision??0))return;
        refreshFromPush();
      }catch{/* Ignore unrelated events. */}}});
    return ()=>{active=false;pushReadPending.current=false;socket.dispose();};
  },[key,read,token,trackedOperation]);

  const policy=receipt?.monitoringPolicy;
  const {minMinutes,maxMinutes,stepMinutes,defaultMinutes}=policy??{minMinutes:15,maxMinutes:1440,stepMinutes:1,defaultMinutes:30};
  const durationText=minutes??String(defaultMinutes);
  const amount=Number(quantity), duration=Number(durationText);
  const validInputs=Number.isSafeInteger(amount)&&amount>=1&&amount<=100&&Number.isSafeInteger(duration)&&
    duration>=minMinutes&&duration<=maxMinutes&&duration%stepMinutes===0;
  const validProtection=positive(protection.entry)&&positive(protection.stop)&&positive(protection.tp1)&&
    (!protection.split||(amount>1&&positive(protection.tp2)&&positive(protection.firstQuantity)&&Number(protection.firstQuantity)<amount));
  const activeTarget=edit?0:targetIndex;
  const useEditedPreview=edit||reviewEntry;
  const custom:ConditionalPreview|undefined=useEditedPreview&&validInputs&&positive(protection.entry)&&(!edit||validProtection)?{
    quantity:amount,targetIndex:activeTarget,entryPrice:Number(protection.entry),
    ...(edit?{
      stopLossPrice:Number(protection.stop),
      takeProfitPrices:protection.split?[Number(protection.tp1),Number(protection.tp2)]:[Number(protection.tp1)],
      ...(protection.split?{firstTakeProfitQuantity:Number(protection.firstQuantity)}:{}),
      ...(protection.trail?{eeMode:'trail_stop' as const}:{}),
    }:{}),
  }:undefined;
  const isCurrentPreview=preview?.targetIndex===activeTarget&&(useEditedPreview
    ?Boolean(custom&&preview?.protection&&reviewedDraft===JSON.stringify(custom))
    :!preview?.protection);
  const prepared=Boolean(preview?.minimumGrossRewardRisk);
  const canArm=authorized&&eligible&&open&&!inFlight.current&&!busy&&!reading&&!readFailed&&!unknown
    && notStarted(status)&&receipt?.dispatchMode==='standard'&&isCurrentPreview&&Boolean(previewBinding)&&receipt?.canArm===true&&(prepared||confirmation)&&validInputs;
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
        method==='POST'&&previewBinding?{...(custom??{quantity:amount,targetIndex}),previewBinding,
          ...(policy?{monitoringMinutes:duration}:{expiresAt:Math.floor(Date.now()/1000)+duration*60})}:undefined);
      const prior=receiptRef.current;
      if((method==='POST'&&(next.dispatchMode!=='standard'||next.previewBinding!==previewBinding))||next.status==='not_started'||(method==='DELETE'&&waiting(next.status))||
          (prior?.operationId&&(next.operationId!==prior.operationId||next.revision<=prior.revision)))
        throw new CopilotApiError('COPILOT_CONDITIONAL_OUTCOME_UNKNOWN',0);
      unknownMutations.delete(key);
      if(observed!==sequence.current)return;
      receiptRef.current=next;setReceipt(next);setUnknown(undefined);setReadFailed(false);
      if(method==='POST'&&waiting(next.status))setOpen(false);
    }catch(failure){
      const code=failureCode(failure);
      const stalePreview=method==='POST'&&failure instanceof CopilotApiError&&failure.status===409
        &&code==='COPILOT_CONDITIONAL_PREVIEW_CHANGED';
      const rolloutDisabled=method==='POST'&&failure instanceof CopilotApiError&&failure.status===503
        &&code==='COPILOT_CONDITIONAL_ROLLOUT_DISABLED';
      const noAdmission=stalePreview||rolloutDisabled||(method==='POST'&&failure instanceof CopilotApiError&&[409,422].includes(failure.status)
        &&preAdmissionRejections.has(code));
      if(noAdmission)unknownMutations.delete(key);
      if(observed===sequence.current){
        if(noAdmission)setUnknown(undefined);
        if(noAdmission&&code===entryReviewRequired)setEntryReviewRequiredHere(true);
        if(stalePreview){setPreviewChanged(true);refreshPreview=true;}
        else setError(code);
        setReadFailed(true);
      }
    }finally{
      inFlight.current=false;setBusy(null);
      if(refreshPreview)void read(custom);
      else if(pushReadPending.current){pushReadPending.current=false;void read();}
    }
  };
  const openPreview=()=>{setReviewedDraft(undefined);setConfirmation(false);setCancelConfirmation(false);setOpen(true);};
  const dismiss=()=>{if(!inFlight.current)setOpen(false);};
  const editingDisabled=reading||Boolean(busy)||Boolean(unknown);
  const hasStatus=Boolean(status&&!notStarted(status));
  const action=tt(hasStatus?'conditionalStatusTitle':plan.side==='buy'?'armLong':'armShort');
  return <>
    <tr>
      <td>
        <button type="button" className={styles.textButton} disabled={!authorized||!eligible} title={!eligible?tt('unsupported'):undefined}
          onClick={event=>{event.currentTarget.focus();openPreview();}}>
          {t('copilot.plans.'+(plan.side==='buy'?'long':'short'))}
        </button>
        {hasStatus&&<div role="status" className={ticket.hint}>{tt('status.'+status)}</div>}
      </td>
      <td>{plan.symbol} · {plan.timeframe}</td>
      <td>{plan.entryPrice}</td><td>{plan.stopLossPrice}</td><td>{plan.takeProfitPrices.join(' / ')}</td>
    </tr>
    <Modal open={open} title={action} subtitle={plan.symbol+' · '+plan.timeframe} dialogClassName={ticket.dialog} onClose={dismiss}
      footer={<div className={ticket.footer}>
        {previewChanged&&<p role="status" className={ticket.hint}>{tt('reason.COPILOT_CONDITIONAL_PREVIEW_CHANGED')}</p>}
        {error&&<p role="alert" className={ticket.error}>{tt('reason.'+reasonKey(error),{defaultValue:t('copilot.plans.validation.'+error,{defaultValue:tt('failure',{code:error})})})}</p>}
        <div className={ticket.footerActions}>
          <button type="button" className={styles.textButton} disabled={reading||Boolean(busy)} onClick={()=>void read(!unknown&&!reviewEntry?custom:undefined)}>{tt('refresh')}</button>
          {observedOrderId&&authorized&&!readFailed&&<button type="button" className={buttons.secondaryButton} disabled={reading||Boolean(busy)}
            onClick={()=>{dismiss();onOrderDetails(observedOrderId);}}>{t('copilot.plans.details')}</button>}
          {waiting(status)&&<button type="button" className={buttons.secondaryButton} disabled={!canCancel}
            onClick={()=>{if(cancelConfirmation)void mutate('DELETE');else setCancelConfirmation(true);}}>
            {tt(cancelConfirmation?'confirmCancel':'cancel')}
          </button>}
          <button type="button" className={hasStatus?buttons.primaryButton:buttons.secondaryButton} disabled={Boolean(busy)} onClick={dismiss}>{tt('close')}</button>
          {notStarted(status)&&!monitoringOnly&&<button type="submit" form={formId} className={buttons.primaryButton} disabled={!canArm}>{tt('confirmArm')}</button>}
        </div>
      </div>}>
      <div aria-busy={reading||Boolean(busy)} className={ticket.form}>
        <p className={ticket.hint}>{tt(monitoringOnly?'historicalShadow':'standardEntryHint')}</p>
        {status==='submitted'&&<p role="status" className={ticket.hint}>{tt(receipt?.brokerSubmitted?'brokerAcknowledged':'ordersAccepted')}</p>}
        {status==='outcome_unknown'&&<p role="alert" className={ticket.error}>{tt('dispatchOutcomeUnknown')}</p>}
        {receipt?.observedClosePrice&&<p className={ticket.hint}>{tt('observedClose',{price:receipt.observedClosePrice})}</p>}
        {receipt?.observedMarketPrice&&<p className={ticket.hint}>{tt('observedLatestPrice',{price:receipt.observedMarketPrice})}</p>}
        {receipt?.observedTradePrice&&<p className={ticket.hint}>{tt('observedTrade',{price:receipt.observedTradePrice})}</p>}
        {receipt&&<p role="status">{tt('status.'+status)}{needsRetest&&receipt.barsWaited!=null&&' · '+tt('barsWaited',{count:receipt.barsWaited})}
          {receipt.expiresAt&&' · '+tt('expires',{time:formatExpiry(receipt.expiresAt)})}</p>}
        {receipt?.firstEligibleBarStart&&<p className={ticket.hint}>{tt('firstBar',{time:formatExpiry(Date.parse(receipt.firstEligibleBarStart)/1000)})}</p>}
        {receipt?.lastEligibleCloseAt&&<p className={ticket.hint}>{tt('lastEligibleClose',{time:formatExpiry(receipt.lastEligibleCloseAt)})}</p>}
        {receipt?.lastBarEnd ? <p className={ticket.hint}>
          {tt(receipt.lastBarClosePrice ? 'lastCheckedCloseWithPrice' : 'lastCheckedClose', {
            time: formatExpiry(Date.parse(receipt.lastBarEnd)/1000), price: receipt.lastBarClosePrice,
          })}
        </p> : receipt?.firstEligibleBarStart && <p className={ticket.hint}>{tt('noCheckedClose')}</p>}
        {receipt?.canArm!==true&&!monitoringOnly&&receipt?.conditionalRolloutEnabled!==false&&notStarted(status)&&!receipt?.reason&&<p className={ticket.hint}>{tt('notReady')}</p>}
        {receipt?.setupConfirmed&&<p className={ticket.hint}>{tt(monitoringOnly?'historicalSetup':needsRetest?'standardRetestConfirmed':'standardBreakConfirmed')}</p>}
        {receipt?.reason&&<p className={ticket.hint}>{tt('reason.'+reasonKey(receipt.reason),{defaultValue:tt('failure',{code:receipt.reason})})}</p>}
        {unknown&&<p role="alert" className={ticket.error}>{tt('outcomeUnknown')}</p>}
        {cancelConfirmation&&<p role="status">{tt(monitoringOnly?'cancelExplanation':'cancelStandardExplanation')}</p>}
        {reviewEntry&&preview&&<div className={ticket.protection} role="group" aria-label={tt('requiredEntryReview')}>
          <PriceField id={formId+'-required-entry'} label={tt(plan.side==='buy'?'editBuyCap':'editSellFloor')}
            value={protection.entry} disabled={editingDisabled} onChange={value=>updateProtection('entry',value)}/>
          <p className={ticket.hint}>{tt(edit?'requiredEntryAndProtectionHelp':'entryLimitHelp')}</p>
          <button type="button" className={buttons.secondaryButton} disabled={editingDisabled||!custom}
            onClick={()=>{setConfirmation(false);void read(custom);}}>
            {tt(edit?'reviewProtection':'reviewEntryLimit')}
          </button>
        </div>}
        {preview&&(!notStarted(status)||isCurrentPreview||reviewEntry)?<Conditions plan={preview} monitoringOnly={monitoringOnly}/>:<p className={ticket.hint}>
          {tt(reading?'loading':edit&&notStarted(status)?'protectionReviewNeeded':'previewUnavailable')}</p>}
        {preview&&notStarted(status)&&!monitoringOnly&&<form id={formId} onSubmit={event=>{event.preventDefault();void mutate('POST');}}>
          <div className={ticket.grid}>
            <label className={ticket.field}>{tt('quantity')}
              <input type="number" value={quantity} min={1} max={100} step={1} required disabled={Boolean(busy)||Boolean(unknown)}
                onChange={event=>{setQuantity(event.target.value);setConfirmation(false);setReviewedDraft(undefined);}}/>
            </label>
            <label className={ticket.field}>{tt('minutes')}
              <input type="number" value={durationText} min={minMinutes} max={maxMinutes} step={stepMinutes} required disabled={Boolean(busy)||Boolean(unknown)}
                onChange={event=>{setMinutes(event.target.value);setConfirmation(false);}}/>
            </label>
          </div>
          {!edit&&preview.takeProfitChoices.length>1&&<label className={ticket.field}>{tt('targetChoice')}
            <select value={targetIndex} disabled={reading||Boolean(busy)||Boolean(unknown)}
              onChange={event=>{
                setConfirmation(false);setReviewedDraft(undefined);
                setTargetIndex(Number(event.target.value));
              }}>
              {preview.takeProfitChoices.map((price,index)=><option key={index} value={index}>{tt('targetOption',{number:index+1,price})}</option>)}
            </select>
          </label>}
          <label className={ticket.toggle}><input type="checkbox" checked={edit} disabled={editingDisabled}
            onChange={event=>{
              const checked=event.target.checked;
              if(checked&&!preview.protection)setProtection(p=>({...p,tp1:preview.takeProfitPrice,
                entry:prepared?preview.entryPriceBoundary??p.entry:p.entry}));
              setEdit(checked);setConfirmation(false);setReviewedDraft(undefined);
              if(!checked)void read();
            }}/>{tt('editProtection')}</label>
          {edit&&<div className={ticket.protection} role="group" aria-label={t('copilot.plans.protection')}>
            {!reviewEntry&&<p className={ticket.hint}>{tt('entryLimitHelp')}</p>}
            <div className={ticket.grid}>
              {!reviewEntry&&<PriceField id={formId+'-entry'} label={tt('editEntryLimit')} value={protection.entry}
                disabled={editingDisabled} onChange={value=>updateProtection('entry',value)}/>}
              <PriceField id={formId+'-stop'} label={t('copilot.plans.stop')} value={protection.stop}
                suggestions={[plan.stopLossPrice]} disabled={editingDisabled} onChange={value=>updateProtection('stop',value)}/>
              <PriceField id={formId+'-tp1'} label={t('copilot.plans.tp1')} value={protection.tp1}
                suggestions={plan.takeProfitPrices} disabled={editingDisabled} onChange={value=>updateProtection('tp1',value)}/>
              {protection.split&&<>
                <PriceField id={formId+'-tp2'} label={t('copilot.plans.tp2')} value={protection.tp2}
                  suggestions={plan.takeProfitPrices} disabled={editingDisabled} onChange={value=>updateProtection('tp2',value)}/>
                <label className={ticket.field}>{t('copilot.plans.firstQuantity')}
                  <input type="number" min="0.00000001" max={Math.max(0,amount-.00000001)} step="any" required
                    value={protection.firstQuantity} disabled={editingDisabled}
                    onChange={event=>updateProtection('firstQuantity',event.target.value)}/>
                </label>
              </>}
            </div>
            <label className={ticket.toggle}><input type="checkbox" checked={protection.trail} disabled={editingDisabled}
              onChange={event=>updateProtection('trail',event.target.checked)}/>{t('copilot.plans.trailStop')}</label>
            <label className={ticket.toggle}><input type="checkbox" checked={protection.split}
              disabled={editingDisabled||(!protection.split&&amount<=1)}
              onChange={event=>updateProtection('split',event.target.checked)}/>{t('copilot.plans.split')}</label>
            {!reviewEntry&&<button type="button" className={buttons.secondaryButton} disabled={editingDisabled||!custom}
              onClick={()=>{setConfirmation(false);void read(custom);}}>{tt('reviewProtection')}</button>}
          </div>}
          <p className={ticket.hint}>{policy?tt('monitoringWindowHelp',{min:minMinutes,max:maxMinutes,step:stepMinutes}):
            tt(needsRetest?'validityHelp':'closeBreakValidityHelp')}</p>
          {!prepared&&<label className={ticket.toggle}><input type="checkbox" checked={confirmation}
            disabled={reading||readFailed||Boolean(busy)||Boolean(unknown)||receipt?.canArm!==true||!isCurrentPreview}
            onChange={event=>{setConfirmation(event.target.checked);if(event.target.checked)setPreviewChanged(false);}}/>{tt('acknowledge')}</label>}
        </form>}
      </div>
    </Modal>
  </>;
}

import {useEffect,useId,useRef,useState} from 'react';
import Modal from '@components/modals/Modal';
import {useTranslation} from '@i18n';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import {resolveAggregationWindow} from '@services/marketApi';
import {resolveRequestUrl} from '@services/config';
import {registerSessionCache} from '@services/sessionCache';
import {CopilotSessionMap} from './sessionMap';
import PriceField from './TradePlanPriceField';
import type {ImmediateTradePlan} from './TradePlans';
import styles from './CopilotPanel.module.css';
import ticket from './TradePlans.module.css';

const uncertain=new CopilotSessionMap<boolean>('ati.copilot.immediate-unknown.v1',(value):value is boolean=>value===true);
registerSessionCache(()=>uncertain.clear());
const validDecimal=(text:string)=>/^\d+(?:\.\d+)?$/.test(text)&&Number.isFinite(Number(text))&&Number(text)>0;
const settled=(status:unknown)=>status==='submitted'||status==='rejected';
const rejectedBeforeAdmission=new Set(['COPILOT_PLAN_PRICES_INVALID','COPILOT_PLAN_SPLIT_INVALID',
  'COPILOT_PLAN_LIMIT_TICK_INVALID','COPILOT_PLAN_TARGET_INVALID','COPILOT_CONDITIONAL_ARM_REQUIRED',
  'COPILOT_PLAN_EXECUTION_DISPOSITION_UNAVAILABLE']);
type Scope={turnId:string;planId:string;token:string};
type Authority={status?:unknown;executionDisposition?:unknown;executionMode?:unknown;operationId?:unknown;turnId?:unknown;planId?:unknown;order?:{id?:unknown}|null};
const receiptMatches=(value:Authority|null,turnId:string,planId:string)=>Boolean(value&&settled(value.status)
  &&value.executionMode==='direct'&&value.turnId===turnId&&value.planId===planId
  &&typeof value.operationId==='string'&&/^[a-f0-9]{64}$/.test(value.operationId));
const observedOrder=(value:Authority|null) => {
  const orderId=value?.order?.id;
  return typeof orderId==='number'&&Number.isSafeInteger(orderId)&&orderId>0?orderId:undefined;
};
type Draft={entry:string;stop:string;tp1:string;tp2:string;quantity:string;first:string;trail:boolean;split:boolean};
const planPath=(turnId:string,planId:string)=>'/spec/copilot/plans/'+encodeURIComponent(turnId)+'/'+encodeURIComponent(planId);
const authHeaders=(token:string)=>({Accept:'application/json',Authorization:'Bearer '+token,'X-ATI-CSRF':'1'});

export default function ImmediatePlanRow({plan,turnId,ownerKey,token,authorized,onOrderDetails}:{
  plan:ImmediateTradePlan;turnId:string;ownerKey:string;token:string;authorized:boolean;
  onOrderDetails:(orderId:number)=>void;
}){
  const {t}=useTranslation(),formId=useId();
  const key=JSON.stringify([ownerKey,turnId,plan.id]);
  const [open,setOpen]=useState(false),[reading,setReading]=useState(false),[verified,setVerified]=useState(false);
  const [busy,setBusy]=useState(false),[unknown,setUnknown]=useState(()=>uncertain.get(key)===true);
  const [problem,setProblem]=useState<string>();
  const [currentReceipt,setCurrentReceipt]=useState<Authority>();
  const [draft,setDraft]=useState<Draft>({entry:plan.entryPrice,stop:plan.stopLossPrice,tp1:plan.takeProfitPrices[0],
    tp2:plan.takeProfitPrices[1]??'',quantity:'1',first:'1',trail:false,split:false});
  const trust=useRef<Scope>(),turn=useRef(0),sending=useRef(false);
  const control=useRef<AbortController>();
  const current=useRef({turnId,planId:plan.id,token});
  current.current={turnId,planId:plan.id,token};
  const sameScope=(authority:Scope|undefined)=>Boolean(authority&&authority.turnId===current.current.turnId
    &&authority.planId===current.current.planId&&authority.token===current.current.token);
  const read=async()=>{
    if(!open||!authorized||sending.current||control.current)return;
    const abort=new AbortController(),generation=++turn.current, scoped={turnId,planId:plan.id,token};
    control.current=abort;
    trust.current=undefined;setVerified(false);setReading(true);setProblem(undefined);setCurrentReceipt(undefined);
    try{
      const response=await fetch(resolveRequestUrl(planPath(turnId,plan.id)),{method:'GET',credentials:'include',
        cache:'no-store',signal:abort.signal,headers:authHeaders(token)});
      const value:Authority|null=await response.json().catch(()=>null);
      if(abort.signal.aborted||generation!==turn.current||!sameScope(scoped))return;
      if(!response.ok||!value){setProblem('immediateUnavailable');return;}
      if(receiptMatches(value,turnId,plan.id)){
        uncertain.delete(key);setUnknown(false);setCurrentReceipt(value);return;
      }
      if(value.status==='not_started'&&value.executionDisposition==='immediate'&&(value.executionMode==null||value.executionMode==='direct')){
        if(!uncertain.get(key)){trust.current=scoped;setVerified(true);}
      }else setProblem('immediateUnavailable');
    }catch{
      if(!abort.signal.aborted&&generation===turn.current)setProblem('immediateUnavailable');
    }finally{
      if(control.current===abort){control.current=undefined;setReading(false);}
    }
  };
  const readRef=useRef(read);readRef.current=read;
  useEffect(()=>{
    if(open&&authorized)void readRef.current();
    return ()=>{turn.current++;trust.current=undefined;control.current?.abort();control.current=undefined;};
  },[open,authorized,key,token]);

  const qty=Number(draft.quantity), first=Number(draft.first),disabled=reading||busy||unknown||!authorized||!verified||!sameScope(trust.current);
  const valid=validDecimal(draft.quantity)&&validDecimal(draft.entry)&&validDecimal(draft.stop)&&validDecimal(draft.tp1)&&
    (!draft.split||(qty>1&&validDecimal(draft.tp2)&&validDecimal(draft.first)&&first<qty));
  const update=<K extends keyof Draft>(field:K,value:Draft[K])=>setDraft(v=>({...v,[field]:value}));
  const send=async()=>{
    if(disabled||sending.current||!valid||plan.trigger!=='immediate')return;
    const generation=++turn.current,scoped=trust.current;
    if(!sameScope(scoped))return;
    trust.current=undefined;setVerified(false);sending.current=true;setBusy(true);setProblem(undefined);
    uncertain.set(key,true);setUnknown(true);
    try{
      const minutes=Math.ceil(Math.max(3600,resolveAggregationWindow(plan.timeframe).intervalSeconds*3)/60);
      const response=await fetch(resolveRequestUrl('/spec/copilot/plans/execute'),{method:'POST',credentials:'include',
        headers:{...authHeaders(token),'Content-Type':'application/json'},
        body:JSON.stringify({turnId,planId:plan.id,quantity:qty,targetIndex:0,expiresAt:Date.now()/1000+minutes*60,
          executionMode:'direct',entryPrice:Number(draft.entry),stopLossPrice:Number(draft.stop),
          takeProfitPrices:draft.split?[Number(draft.tp1),Number(draft.tp2)]:[Number(draft.tp1)],
          ...(draft.split?{firstTakeProfitQuantity:first}:{}),...(draft.trail?{eeMode:'trail_stop'}:{})}),
      });
      const value=await response.json().catch(()=>null);
      const known=response.ok&&receiptMatches(value,turnId,plan.id);
      const noAdmission=Boolean([409,422].includes(response.status)&&rejectedBeforeAdmission.has(value?.detail?.code));
      if(known||noAdmission)uncertain.delete(key);
      if(generation!==turn.current||!sameScope(scoped))return;
      if(known){setUnknown(false);setCurrentReceipt(value);}
      else if(noAdmission){setUnknown(false);setProblem(value.detail.code);}
    }catch{/* A lost admission response must not enable a second order. */}
    finally{
      sending.current=false;setBusy(false);
    }
  };
  const close=()=>{if(!sending.current)setOpen(false);};
  const direction=t('copilot.plans.'+(plan.side==='buy'?'long':'short'));
  const orderId=observedOrder(currentReceipt??null);
  return <>
    <tr>
      <td>
        <button type="button" className={styles.textButton} disabled={!authorized}
          onClick={event=>{event.currentTarget.focus();setOpen(true);}}>{direction}</button>
      </td>
      <td>{plan.symbol} · {plan.timeframe}</td>
      <td>{plan.entryPrice}</td><td>{plan.stopLossPrice}</td><td>{plan.takeProfitPrices.join(' / ')}</td>
    </tr>
    <Modal open={open} title={t('copilot.plans.title')} subtitle={plan.symbol+' · '+plan.timeframe+' · '+direction}
      dialogClassName={ticket.dialog} onClose={close} footer={<div className={ticket.footerActions}>
        <button type="button" className={buttons.secondaryButton} onClick={close} disabled={busy}>{t('common.cancel')}</button>
        <button type="button" className={buttons.secondaryButton} onClick={()=>void read()} disabled={reading||busy}>{t('copilot.plans.read')}</button>
        {orderId&&authorized&&<button type="button" className={buttons.primaryButton} onClick={()=>{close();onOrderDetails(orderId);}}>
          {t('copilot.plans.details')}
        </button>}
        {!currentReceipt&&<button type="submit" form={formId} className={buttons.primaryButton} disabled={disabled||!valid}>
          {t(busy?'copilot.plans.sending':'copilot.plans.start')}
        </button>}
      </div>}>
      {unknown&&<p role="alert" className={ticket.error}>{t('copilot.plans.immediateUnknown')}</p>}
      {problem&&<p role="alert" className={ticket.error}>{t('copilot.plans.validation.'+problem,{defaultValue:t('copilot.plans.immediateUnavailable')})}</p>}
      {reading&&<p role="status">{t('copilot.plans.immediateChecking')}</p>}
      {currentReceipt&&<p role="status">{t('copilot.plans.state_'+(currentReceipt.status==='submitted'?'submitted':'rejected'))}</p>}
      {!currentReceipt&&<form id={formId} className={ticket.form} onSubmit={event=>{event.preventDefault();void send();}}>
        <p className={ticket.hint}>{t('copilot.plans.'+(plan.side==='buy'?'routeLong':'routeShort'))}</p>
        <div className={ticket.grid}>
          <PriceField id={formId+'-entry'} label={t('copilot.plans.entryPrice')} value={draft.entry} disabled={disabled} onChange={v=>update('entry',v)}/>
          <label className={ticket.field}>{t('copilot.plans.quantity')}
            <input type="number" min="0.00000001" step="any" required disabled={disabled} value={draft.quantity}
              onChange={event=>update('quantity',event.target.value)}/>
          </label>
        </div>
        <div className={ticket.protection}>
          <h3>{t('copilot.plans.protection')}</h3>
          <label className={ticket.toggle}><input type="checkbox" checked={draft.trail} disabled={disabled}
            onChange={event=>update('trail',event.target.checked)}/>{t('copilot.plans.trailStop')}</label>
          {draft.trail&&<p className={ticket.hint}>{t('copilot.plans.trailStopHelp')}</p>}
          <div className={ticket.grid}>
            <PriceField id={formId+'-stop'} label={t('copilot.plans.stop')} value={draft.stop} suggestions={[plan.stopLossPrice]}
              disabled={disabled} onChange={v=>update('stop',v)}/>
            <PriceField id={formId+'-tp1'} label={t('copilot.plans.tp1')} value={draft.tp1} suggestions={plan.takeProfitPrices}
              disabled={disabled} onChange={v=>update('tp1',v)}/>
            {draft.split&&<>
              <PriceField id={formId+'-tp2'} label={t('copilot.plans.tp2')} value={draft.tp2} suggestions={plan.takeProfitPrices}
                disabled={disabled} onChange={v=>update('tp2',v)}/>
              <label className={ticket.field}>{t('copilot.plans.firstQuantity')}
                <input type="number" min="0.00000001" step="any" required disabled={disabled} value={draft.first}
                  onChange={event=>update('first',event.target.value)}/>
              </label>
            </>}
          </div>
          <label className={ticket.toggle}><input type="checkbox" checked={draft.split} disabled={disabled||(!draft.split&&qty<=1)}
            onChange={event=>update('split',event.target.checked)}/>{t('copilot.plans.split')}</label>
        </div>
      </form>}
    </Modal>
  </>;
}

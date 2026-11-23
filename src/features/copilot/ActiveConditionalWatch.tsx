import {useEffect,useMemo,useRef,useState} from 'react';
import Modal from '@components/modals/Modal';
import {useTranslation} from '@i18n';
import {readActiveConditionalWatch,cancelActiveConditionalWatch,type ConditionalReceipt} from './conditionalPlanApi';
import type {ConditionalTradePlan} from './TradePlans';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import styles from './CopilotPanel.module.css';

type WaitingProps = {
  turnId: string;
  token: string;
  plan: ConditionalTradePlan;
};

export default function ActiveConditionalWatch({turnId,token,plan}: WaitingProps) {
  const {t}=useTranslation();
  const marker=useRef<HTMLDivElement>(null);
  const scope=useRef<AbortController|null>(null);
  const action=useRef(false);
  const [receipt,setReceipt]=useState<ConditionalReceipt>();
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<'cancelled'|'noLongerWaiting'|'outcomeUnknown'>();
  const {id,symbol,side,timeframe,trigger}=plan;
  const expected=useMemo(()=>({symbol,side,timeframe,trigger}),[symbol,side,timeframe,trigger]);

  useEffect(()=>{
    const target=marker.current?.closest('article')??marker.current;
    if(!target||typeof IntersectionObserver!=='function')return;
    const context=new AbortController();
    scope.current=context;
    action.current=false;
    setReceipt(undefined);setOpen(false);setBusy(false);setResult(undefined);
    let started=false;
    const observer=new IntersectionObserver(entries=>{
      if(started||context.signal.aborted||!entries.some(entry=>entry.isIntersecting))return;
      started=true;
      observer.disconnect();
      void readActiveConditionalWatch(turnId,id,token,expected,context.signal).then(value=>{
        if(!context.signal.aborted)setReceipt(value);
      }).catch(()=>{/* No management affordance without an owned waiting receipt. */});
    });
    observer.observe(target);
    return()=>{
      context.abort();
      observer.disconnect();
      if(scope.current===context)scope.current=null;
    };
  },[turnId,id,token,expected]);

  function close() {
    if(action.current)return;
    setOpen(false);
    setResult(undefined);
  }

  async function manage() {
    const context=scope.current,prior=receipt;
    if(!context||!prior||action.current)return;
    action.current=true;
    setBusy(true);
    setResult(undefined);
    setOpen(true);
    try{
      const fresh=await readActiveConditionalWatch(turnId,id,token,expected,context.signal);
      if(context.signal.aborted)return;
      if(!fresh||fresh.operationId!==prior.operationId||fresh.revision<prior.revision){
        setReceipt(undefined);
        setResult('noLongerWaiting');
        return;
      }
      setReceipt(fresh);
    }catch{
      if(!context.signal.aborted){setReceipt(undefined);setResult('outcomeUnknown');}
    }finally{
      if(!context.signal.aborted){action.current=false;setBusy(false);}
    }
  }

  async function confirmCancel() {
    const context=scope.current,prior=receipt;
    if(!context||!prior||!open||action.current||result)return;
    action.current=true;
    setBusy(true);
    try{
      const next=await cancelActiveConditionalWatch(turnId,id,token,expected,prior,context.signal);
      if(context.signal.aborted)return;
      setReceipt(undefined);
      setResult(next.status==='cancelled'?'cancelled':'noLongerWaiting');
    }catch{
      if(!context.signal.aborted){setReceipt(undefined);setResult('outcomeUnknown');}
    }finally{
      if(!context.signal.aborted){action.current=false;setBusy(false);}
    }
  }

  const tr=(key:string)=>t('copilot.conditional.'+key);
  return <div ref={marker} hidden={!receipt} className={receipt?styles.evidenceLinks:undefined}>
    {receipt&&<button type="button" className={styles.textButton} onClick={()=>void manage()}>{tr('manageActiveWatch')}</button>}
    {open&&<Modal open title={tr('manageActiveWatch')} subtitle={symbol} onClose={close}
      footer={<>
        <button type="button" className={buttons.secondaryButton} disabled={busy} onClick={close}>{tr('close')}</button>
        {!result&&receipt&&<button type="button" className={buttons.primaryButton} disabled={busy}
          onClick={()=>void confirmCancel()}>{tr('confirmCancel')}</button>}
      </>}>
      {busy?<p role="status">{t('common.loading')}</p>:result?
        <p role={result==='outcomeUnknown'?'alert':'status'}>{tr(result==='cancelled'?'status.cancelled':result==='noLongerWaiting'?'watchNoLongerWaiting':'cancelWatchOutcomeUnknown')}</p>
        :<p>{tr('cancelWatchExplanation')}</p>}
    </Modal>}
  </div>;
}

import {useId,useRef,useState,type FormEvent} from 'react';
import {useTranslation} from '@i18n';
import type {PositionExitField,StrategyPositionExitSummary} from '@services/riskApi';
import styles from './PositionDetailModal.module.css';

export type SavePositionProtection = (row:StrategyPositionExitSummary,field:PositionExitField,price:number)=>Promise<number | void>;

export type SaveManualNetProtection = (field:PositionExitField,price:number)=>Promise<number | void>;

export default function PositionProtectionEditor({row,onSave}:{row?:StrategyPositionExitSummary;onSave:SaveManualNetProtection}) {
  const {t}=useTranslation();
  const id=useId();
  const [editing,setEditing]=useState<PositionExitField|null>(null);
  const [draft,setDraft]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const [result,setResult]=useState<{field:PositionExitField;price?:number}|null>(null);
  const saving=useRef(false);
  const tr=(key:string)=>t('dashboard.positions.'+key);
  const fieldName=(field:PositionExitField)=>tr(field==='sl'?'protection_stop':'protection_target');

  function begin(field:PositionExitField) {
    if(saving.current)return;
    const value=field==='sl' ? row?.confirmed_protection?.saved_unconfirmed_stop_loss_price??row?.stop_loss_price : row?.take_profit_price;
    setEditing(field);setDraft(value==null?'':String(value));setError(null);setResult(null);
  }

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!editing||saving.current)return;
    const input=draft.trim(), price=Number(input);
    if(!/^\d+(?:\.\d+)?$/.test(input)||!Number.isFinite(price)||price<=0){
      setError(tr('protection_positive_price'));return;
    }
    saving.current=true;setBusy(true);setError(null);setResult(null);
    try {
      const saved=await onSave(editing,price);
      setEditing(null);setResult({field:editing,price:typeof saved==='number'?saved:undefined});
    }catch(failure){
      setError(failure instanceof Error&&failure.message ? failure.message : tr('protection_edit_failed'));
    }finally{
      saving.current=false;
      setBusy(false);
    }
  }

  return <div className={styles.protectionEditor}>
    <div className={styles.protectionButtons}>
      {(['sl','tp'] as const).map(field=><button key={field} type="button" className={styles.button}
        aria-expanded={editing===field} disabled={busy} onClick={()=>begin(field)}>
        {t('dashboard.positions.protection_edit_field',{field:fieldName(field)})}
      </button>)}
    </div>
    {editing&&<form className={styles.protectionForm} onSubmit={event=>void submit(event)}>
      <label htmlFor={id}>{fieldName(editing)}</label>
      <input id={id} type="text" inputMode="decimal" value={draft} disabled={busy}
        onChange={event=>{setDraft(event.target.value);setError(null);}} />
      <button type="submit" className={styles.button} disabled={busy||!draft.trim()}>{busy?tr('protection_saving'):tr('protection_save')}</button>
      <button type="button" className={styles.button} disabled={busy} onClick={()=>{setEditing(null);setError(null);}}>{tr('protection_cancel')}</button>
    </form>}
    {error&&<p role="alert">{error}</p>}
    {result&&<p role="status">{result.price!=null
      ?t('dashboard.positions.protection_price_saved',{field:fieldName(result.field),price:result.price})
      :tr('protection_saved_refreshing')}</p>}
  </div>;
}

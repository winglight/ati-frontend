import { useEffect, useRef, useState } from 'react';
import Modal from '@components/modals/Modal';
import { useTranslation } from '@i18n';
import { reportRequest, type Combination, type Metrics } from './reportsApi';
import { money } from './AccountReport';
import styles from './Reports.module.css';

interface ComparisonResult {
  comparable: boolean; differences: string[]; commonDates: string[];
  excludedDates: Array<{date: string; reason: string}>;
  items: Array<Metrics & {comboId: string; strategyName: string; versionLabel: string;
    completeDays: number; availableCompleteDays: number; netRealizedPnl: string | null;
    dailyRealizedMaxDrawdown: string | null; tradeCount: number; profitableDays: number; losingDays: number}>;
}

export default function CombinationComparison({token, items}: {token: string; items: Combination[]}) {
  const {t}=useTranslation();
  const l=(key: string, values?: Record<string, unknown>)=>t(`reports.combinations.${key}`,values);
  const [open,setOpen]=useState(false),[selected,setSelected]=useState<string[]>([]);
  const [result,setResult]=useState<ComparisonResult|null>(null),[error,setError]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const request=useRef<AbortController|null>(null);
  const sequence=useRef(0);
  useEffect(()=>{request.current?.abort();sequence.current++;setBusy(false);setResult(null);setError(null);
    return()=>{request.current?.abort();sequence.current++;};},[token,items]);
  const change=(ids: string[])=>{request.current?.abort();sequence.current++;setBusy(false);setSelected(ids);setResult(null);setError(null);};
  const close=()=>{request.current?.abort();sequence.current++;setBusy(false);setOpen(false);};
  async function compare() {
    if(selected.length<2||busy)return;
    request.current?.abort();const controller=new AbortController();request.current=controller;
    const current=++sequence.current;setBusy(true);setError(null);setResult(null);
    try {
      const response=await reportRequest<ComparisonResult>('/combinations/compare',token,controller.signal,{comboIds:selected});
      if(current===sequence.current&&!controller.signal.aborted)setResult(response);
    } catch(reason) {if(!controller.signal.aborted)setError(reason instanceof Error?reason.message:String(reason));}
    finally {if(current===sequence.current)setBusy(false);}
  }
  return <>
    <button className={styles.secondaryButton} disabled={items.length<2} onClick={()=>setOpen(true)}>{l('compare')}</button>
    <Modal open={open} onClose={close} title={l('compare')} size="xl">
      <div className={styles.toolbar}>
        <button onClick={()=>change(items.map(item=>item.comboId))}>{l('selectAll')}</button>
        <button onClick={()=>change([])}>{l('clearSelection')}</button><span>{l('selectedCount',{count:selected.length})}</span>
      </div>
      <div className={styles.form}>{items.map(item=><label key={item.comboId}>
        <span><input type="checkbox" checked={selected.includes(item.comboId)} onChange={e=>change(e.target.checked?[...selected,item.comboId]:selected.filter(id=>id!==item.comboId))}/>
        {item.screenerName} × {item.strategyName} · {item.versionLabel}</span>
      </label>)}</div>
      <p className={styles.muted}>{l('comparisonHelp')}</p>
      <button className={styles.primary} disabled={busy||selected.length<2} onClick={()=>void compare()}>{busy?l('checkingData'):l('compareSelected')}</button>
      {error&&<p role="alert">{error}</p>}
      {result&&<div aria-live="polite">
        <p>{l('commonDays',{count:result.commonDates.length})} · {result.commonDates[0]??'—'} — {result.commonDates[result.commonDates.length-1]??'—'}</p>
        {!result.comparable&&<p role="status">{result.differences.length?l('comparisonMismatch',{fields:result.differences.join(', ')}):l('noCommonDays')}</p>}
        {result.comparable&&<div className={styles.tablePanel}><table className={styles.table}><thead><tr>
          <th>{l('strategy')}</th><th>{l('netPnl')}</th><th>{l('grossPnl')}</th><th>{l('fees')}</th><th>{l('returnPercent')}</th><th>{l('maxDrawdown')}</th><th>{l('winRate')}</th><th>{l('profitFactor')}</th><th>{l('dailyRealizedDrawdown')}</th><th>{l('roundTrips')}</th><th>{l('profitableDays')}</th><th>{l('losingDays')}</th><th>{l('availableDays')}</th>
        </tr></thead><tbody>{result.items.map(item=><tr key={item.comboId}>
          <td>{item.strategyName}<small>{item.versionLabel}</small></td><td>{money(item.netRealizedPnl,items.find(i=>i.comboId===item.comboId)?.currency??null)}</td>
          <td>{money(item.grossRealizedPnl,items.find(i=>i.comboId===item.comboId)?.currency??null)}</td>
          <td>{money(item.fees,items.find(i=>i.comboId===item.comboId)?.currency??null)}</td>
          <td>{item.returnPercent==null?'—':`${item.returnPercent.toFixed(2)}%`}</td>
          <td>{money(item.maxDrawdown??null,items.find(i=>i.comboId===item.comboId)?.currency??null)}</td>
          <td>{item.winRate==null?'—':`${(item.winRate*100).toFixed(1)}%`}</td>
          <td>{item.profitFactor==null?'—':item.profitFactor.toFixed(2)}</td>
          <td>{money(item.dailyRealizedMaxDrawdown,items.find(i=>i.comboId===item.comboId)?.currency??null)}</td>
          <td>{item.tradeCount}</td><td>{item.profitableDays}</td><td>{item.losingDays}</td><td>{item.availableCompleteDays}</td>
        </tr>)}</tbody></table></div>}
        {result.excludedDates.length>0&&<details><summary>{l('excludedDays',{count:result.excludedDates.length})}</summary>{result.excludedDates.map(day=><p key={day.date}>{day.date} · {day.reason}</p>)}</details>}
      </div>}
    </Modal>
  </>;
}

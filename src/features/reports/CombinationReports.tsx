import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '@i18n';
import Modal from '@components/modals/Modal';
import { reportRequest, ReportRequestError, type Combination, type ReportOptions, type CalculationRequest, type CalculationResult } from './reportsApi';
import { money, tone } from './AccountReport';
import { mergeCombination, newerCombination, reconcileCombinationList } from './combinationUpdates';
import styles from './Reports.module.css';
import CombinationDaysTable from './CombinationDaysTable';
import CombinationComparison from './CombinationComparison';

export default function CombinationReports({ token, refreshVersion=0, updates }: { token: string; refreshVersion?: number; updates?: Combination[] }) {
  const { t } = useTranslation();
  const label = (key: string, values?: Record<string, unknown>) => t(`reports.combinations.${key}`, values);
  const stateLabel = (state: string) => label(`states.${state}`, { defaultValue: label('unknownState') });
  const replayReason = (reason?: string | null) => reason ? label(`reasons.${reason}`, { defaultValue: /^[A-Z][A-Z0-9_]+$/.test(reason) ? label('reasonUnavailable') : reason }) : label('replayUnavailable');
  const [items,setItems]=useState<Combination[]>([]), [error,setError]=useState<string|null>(null);
  const [loading,setLoading]=useState(true), [reload,setReload]=useState(0);
  const [options,setOptions]=useState<ReportOptions|null>(null), [creating,setCreating]=useState(false);
  const [screenerId,setScreener]=useState(''), [packageId,setPackage]=useState(''), [auto,setAuto]=useState(false);
  const submitting=useRef(false);
  const createDialog=useRef<HTMLDivElement>(null), reportDialog=useRef<HTMLDivElement>(null), errorDialog=useRef<HTMLDivElement>(null);
  const policyDialog=useRef<HTMLDivElement>(null);
  const snapshotSequence=useRef(0);
  const receivedSnapshots=useRef(new Map<string,{sequence:number;combination:Combination}>());
  const calculationRequests=useRef(new Map<string,CalculationRequest>());
  const [calculationResults,setCalculationResults]=useState<Record<string,CalculationResult>>({});
  const [calculationVersion,setCalculationVersion]=useState(0);
  const [busy,setBusy]=useState(false), [formError,setFormError]=useState<string|null>(null);
  const [selected,setSelected]=useState<Combination|null>(null), [search,setSearch]=useState('');
  const [policyOpen,setPolicyOpen]=useState(false);
  const [policyDraft,setPolicyDraft]=useState<'historical-only'|'verified-current-fallback'>('historical-only');
  const hasSelected=Boolean(selected);
  const selectedStrategy=options?.strategies.find(strategy=>String(strategy.packageId)===packageId);
  const autoUpdateAvailable=selectedStrategy?.autoUpdateAvailable===true;
  const unavailableReason=replayReason(selectedStrategy?.autoUpdateUnavailableReason);
  const [sort,setSort]=useState<'updated'|'days'|'pnl'>('updated'), [ascending,setAscending]=useState(false);
  const acceptCombination = useCallback((combination: Combination) => {
    const previous=receivedSnapshots.current.get(combination.comboId);
    if(previous&&previous.combination.revision>=combination.revision)return;
    receivedSnapshots.current.set(combination.comboId,{sequence:++snapshotSequence.current,combination});
    setItems(current=>mergeCombination(current,combination));
    setSelected(current=>current?newerCombination(current,combination):null);
  },[]);
  // Cached props already present on mount/reconnect precede the new list read.
  useEffect(()=>{
    updates?.forEach(acceptCombination);
  },[updates,acceptCombination]);
  useEffect(()=>{
    const controller=new AbortController();setLoading(true);setError(null);
    const requestSequence=snapshotSequence.current;
    reportRequest<{items:Combination[]}>('/combinations',token,controller.signal).then(response=>{
      if(controller.signal.aborted)return;
      const afterRequest=Array.from(receivedSnapshots.current.values()).filter(snapshot=>snapshot.sequence>requestSequence).map(snapshot=>snapshot.combination);
      setItems(current=>reconcileCombinationList(current,response.items,afterRequest));
      setSelected(current=>current?reconcileCombinationList([current],response.items,afterRequest).find(item=>item.comboId===current.comboId)??null:null);
    }).catch(err=>{if(!controller.signal.aborted)setError(err.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[reload,token,refreshVersion]);
  useEffect(()=>{
    if(!creating)return;const controller=new AbortController();setOptions(null);setAuto(false);
    reportRequest<ReportOptions>('/options',token,controller.signal).then(response=>{if(controller.signal.aborted)return;setOptions(response);setScreener(response.screeners[0]?.screenerId??'');setPackage(String(response.strategies[0]?.packageId??''));}).catch(err=>{if(!controller.signal.aborted)setFormError(err.message);});
    return ()=>controller.abort();
  },[creating,token]);
  useEffect(()=>{
    if((!creating&&!hasSelected)||!formError)return;
    const form=creating?createDialog.current:policyOpen?policyDialog.current:reportDialog.current, error=errorDialog.current;
    const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
    form?.setAttribute('inert','');form?.setAttribute('aria-hidden','true');
    error?.querySelector<HTMLButtonElement>('button')?.focus();
    const trapFocus=(event:KeyboardEvent)=>{
      if(event.key!=='Tab'||!error)return;
      const buttons=Array.from(error.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      const first=buttons[0], last=buttons[buttons.length-1];
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
    };
    error?.addEventListener('keydown',trapFocus);
    return ()=>{
      error?.removeEventListener('keydown',trapFocus);
      form?.removeAttribute('inert');form?.removeAttribute('aria-hidden');
      if(previous?.isConnected&&form?.contains(previous)&&!previous.matches(':disabled'))previous.focus();
      else form?.querySelector<HTMLElement>('input:not(:disabled),select:not(:disabled),button:not(:disabled)')?.focus();
    };
  },[creating,formError,hasSelected,policyOpen]);
  const sorted=items.filter(c=>`${c.screenerName} ${c.strategyName}`.toLowerCase().includes(search.toLowerCase())).sort((a,b)=>{
    const av=sort==='days'?a.lifetimeBacktestDays:sort==='pnl'?a.netRealizedPnl==null?null:Number(a.netRealizedPnl):Date.parse(a.updatedAt);
    const bv=sort==='days'?b.lifetimeBacktestDays:sort==='pnl'?b.netRealizedPnl==null?null:Number(b.netRealizedPnl):Date.parse(b.updatedAt);
    if(av==null)return bv==null?a.comboId.localeCompare(b.comboId):1;if(bv==null)return -1;
    return (ascending?1:-1)*(av-bv)||a.comboId.localeCompare(b.comboId);
  });
  async function save() {
    if(formError||submitting.current||busy||!options||!selectedStrategy||!options.screeners.some(screener=>screener.screenerId===screenerId))return;submitting.current=true;setBusy(true);setFormError(null);
    try {
      const pair={screenerId,packageId:Number(packageId),versionId:selectedStrategy.versionId,autoUpdate:auto&&autoUpdateAvailable};
      const preview=await reportRequest<{snapshotToken:string}>('/combinations/preview',token,undefined,pair);
      const result=await reportRequest<{combination:Combination;created:boolean}>('/combinations',token,undefined,{...pair,snapshotToken:preview.snapshotToken});
      setCreating(false);setSelected(result.combination);setReload(v=>v+1);
    } catch(err) {setFormError(err instanceof Error?err.message:String(err));}finally{submitting.current=false;setBusy(false);}
  }
  async function calculate(item:Combination) {
    if(submitting.current||busy||loading||error||formError||!item.autoUpdateAvailable)return;
    submitting.current=true;setBusy(true);setFormError(null);
    let request=calculationRequests.current.get(item.comboId);
    const recovering=Boolean(request);
    if(!request){request={requestId:crypto.randomUUID(),expectedRevision:item.revision};calculationRequests.current.set(item.comboId,request);}
    try {
      let result:CalculationResult|undefined;
      if(recovering){
        const receipt=await reportRequest<{state:'COMMITTED'|'UNKNOWN';result:CalculationResult|null}>(`/combinations/${encodeURIComponent(item.comboId)}/calculations/${encodeURIComponent(request.requestId)}`,token);
        if(receipt.state==='COMMITTED'&&receipt.result)result=receipt.result;
      }
      if(!result)result=await reportRequest<CalculationResult>(`/combinations/${encodeURIComponent(item.comboId)}/calculate`,token,undefined,request);
      calculationRequests.current.delete(item.comboId);
      setCalculationResults(current=>({...current,[item.comboId]:result}));
      if(result.combination)acceptCombination(result.combination);
      setCalculationVersion(value=>value+1);
    } catch(err) {
      if(err instanceof ReportRequestError&&err.status===409){calculationRequests.current.delete(item.comboId);setLoading(true);setReload(value=>value+1);}
      setFormError(err instanceof Error?err.message:String(err));
    } finally {submitting.current=false;setBusy(false);}
  }
  async function toggle(item: Combination) {
    if(busy||(!item.autoUpdateAvailable&&!item.autoUpdate))return;setBusy(true);setError(null);
    try {const result=await reportRequest<Combination>(`/combinations/${item.comboId}`,token,undefined,{autoUpdate:!item.autoUpdate,expectedRevision:item.revision},'PATCH');acceptCombination(result);}
    catch(err){setError(err instanceof Error?err.message:String(err));setReload(v=>v+1);}finally{setBusy(false);}
  }
  async function savePolicy(item: Combination) {
    if(busy||submitting.current)return;
    submitting.current=true;setBusy(true);setFormError(null);
    try {
      const result=await reportRequest<Combination>(`/combinations/${encodeURIComponent(item.comboId)}/instrument-policy`,token,undefined,
        {instrumentSpecPolicy:policyDraft,expectedRevision:item.revision},'PATCH');
      acceptCombination(result);setPolicyOpen(false);
    } catch(err){setFormError(err instanceof Error?err.message:String(err));}
    finally{submitting.current=false;setBusy(false);}
  }
  return <>
    <div className={styles.toolbar}><h2>{label('heading')}</h2><CombinationComparison token={token} items={items}/><button className={styles.primary} onClick={()=>{setFormError(null);setCreating(true);}}>{label('new')}</button></div>
    <div className={styles.toolbar}><input className={styles.searchInput} aria-label={label('search')} type="search" placeholder={label('searchPlaceholder')} value={search} onChange={e=>setSearch(e.target.value)}/><span className={styles.muted}>{label('independent')}</span></div>
    {error&&<div className={styles.notice} role="alert">{error}<button onClick={()=>setReload(v=>v+1)}>{label('retry')}</button></div>}
    <section className={`${styles.panel} ${styles.tablePanel}`} aria-busy={loading}>
      {loading?<div className={styles.empty}>{label('loading')}</div>:<table className={styles.table}><thead><tr><th>{label('combination')}</th><th><button onClick={()=>{setSort('pnl');setAscending(sort==='pnl'?!ascending:false);}}>{label('netPnl')}</button></th><th>{label('grossPnl')}</th><th>{label('fees')}</th><th>{label('returnPercent')}</th><th>{label('maxDrawdown')}</th><th>{label('profitFactor')}</th><th>{label('dailyRealizedDrawdown')}</th><th>{label('winRate')}</th><th>Sharpe</th><th><button onClick={()=>{setSort('days');setAscending(sort==='days'?!ascending:false);}}>{label('backtestDays')}</button></th><th>{label('roundTrips')}</th><th>{label('coverageTarget')}</th><th>{label('dataState')}</th><th>{label('autoUpdate')}</th><th/></tr></thead><tbody>{sorted.map(c=><tr key={c.comboId}><td><strong>{c.screenerName}</strong><small>→ {c.strategyName} · {c.versionLabel}</small></td><td className={tone(c.netRealizedPnl)}>{money(c.netRealizedPnl,c.currency)}</td><td>{money(c.grossRealizedPnl,c.currency)}</td><td>{money(c.fees,c.currency)}</td><td>{c.returnPercent==null?'—':`${c.returnPercent.toFixed(2)}%`}</td><td>{money(c.maxDrawdown??null,c.currency)}</td><td>{c.profitFactor==null?'—':c.profitFactor.toFixed(2)}</td><td>{money(c.dailyRealizedMaxDrawdown??null,c.currency)}</td><td>{c.winRate==null?'—':`${(c.winRate*100).toFixed(1)}%`}</td><td>{c.sharpe==null?'—':c.sharpe.toFixed(2)}</td><td>{label('days', { count: c.lifetimeBacktestDays })}</td><td>{c.lifetimeBacktestDays?c.tradeCount:'—'}</td><td>{label('coverageDays', { complete: c.completeDays, target: c.targetDays })}<small>{c.historyStart??'—'} — {c.targetDate??'—'}</small>{Boolean(c.excludedDays)&&<small>{label('excludedDays', { count: c.excludedDays })}</small>}</td><td>{stateLabel(c.dataState)}</td><td><input type="checkbox" checked={c.autoUpdate} disabled={busy||(!c.autoUpdateAvailable&&!c.autoUpdate)} title={c.autoUpdateAvailable?undefined:replayReason(c.autoUpdateUnavailableReason)} aria-label={label('autoUpdateLabel', { name: c.screenerName })} onChange={()=>void toggle(c)}/></td><td><button onClick={()=>setSelected(c)}>{label('viewReport')}</button></td></tr>)}</tbody></table>}
      {!loading&&!error&&!sorted.length&&<div className={styles.empty}>{items.length?label('noMatches'):label('noCombinations')}</div>}
    </section>
    <Modal dialogRef={createDialog} open={creating} onClose={()=>{if(!busy)setCreating(false);}} title={label('createTitle')} size="lg" actions={[{label:busy?label('saving'):label('create'),variant:'secondary',onClick:()=>void save()}]}>
      <div className={styles.form}>
        <label>Screener<select value={screenerId} disabled={!options||busy} onChange={e=>setScreener(e.target.value)}>{options?.screeners.map(s=><option key={s.screenerId} value={s.screenerId}>{s.name}</option>)}</select></label>
        <label>{label('strategy')}<select value={packageId} disabled={!options||busy} onChange={e=>{setPackage(e.target.value);setAuto(false);}}>{options?.strategies.map(s=><option key={s.packageId} value={s.packageId}>{s.name} · {s.versionLabel}</option>)}</select></label>
        <div className={styles.notice}>{label('selectionRule')}<br/>{label('frozenConfig')}</div>
        <label><span><input type="checkbox" checked={auto} disabled={busy||!autoUpdateAvailable} onChange={e=>setAuto(autoUpdateAvailable&&e.target.checked)}/> {label('afterClose')}</span></label>
        {!autoUpdateAvailable&&<p className={styles.muted} role="status">{options?unavailableReason:label('checkingReplay')}</p>}
      </div>
    </Modal>
    <Modal dialogRef={reportDialog} open={Boolean(selected)} onClose={()=>{if(!busy){setSelected(null);setFormError(null);}}} title={selected?`${selected.screenerName} × ${selected.strategyName}`:label('reportTitle')} size="xl">
      {selected&&<div className={styles.combinationDetail}><div className={styles.metrics}>{[[label('backtestNetPnl'),money(selected.netRealizedPnl,selected.currency)],['Sharpe',selected.sharpe??'—'],[label('replayDays'),selected.lifetimeBacktestDays],[label('roundTrips'),selected.lifetimeBacktestDays?selected.tradeCount:'—']].map(([label,value])=><div className={styles.metric} key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
      <p className={styles.muted}>{label('frozenConfig')}</p>
      {error&&<div className={styles.notice} role="alert"><span className={styles.negative}>{label('refreshFailed', { error })}</span> <button onClick={()=>{setLoading(true);setReload(value=>value+1);}}>{label('retryReport')}</button></div>}
      {!selected.autoUpdateAvailable&&<p className={styles.muted} role="status">{label('autoUnavailable', { reason: replayReason(selected.autoUpdateUnavailableReason) })}</p>}
      <section className={`${styles.panel} ${styles.backfillPanel}`} aria-label={label('calculateHistory')}>
        <div className={styles.toolbar}><span>{label(selected.instrumentSpecPolicy==='verified-current-fallback'?'instrumentPolicyCurrent':'instrumentPolicyHistorical')}</span>
          <button className={styles.secondaryButton} disabled={busy} onClick={()=>{setPolicyDraft(selected.instrumentSpecPolicy??'historical-only');setPolicyOpen(true);}}>{label('instrumentPolicySettings')}</button></div>
        {selected.instrumentSpecPolicy==='verified-current-fallback'&&<p className={styles.muted}>{label('instrumentPolicyHelp')}</p>}
        <div className={styles.toolbar}><button className={styles.primary} disabled={busy||loading||Boolean(error)||Boolean(formError)||!selected.autoUpdateAvailable} onClick={()=>void calculate(selected)}>{busy?label('checkingData'):label('calculate')}</button></div>
        {calculationResults[selected.comboId]&&<div role="status">{label('calculationSummary', { eligible: calculationResults[selected.comboId].eligibleDays, skipped: calculationResults[selected.comboId].skipped.length })}
          {calculationResults[selected.comboId].skipped.length>0&&<details><summary>{label('skippedReasons')}</summary><ul>{calculationResults[selected.comboId].skipped.map(day=><li key={day.sessionDate}>{day.sessionDate} · {replayReason(day.reason)}</li>)}</ul></details>}
        </div>}
      </section>
      <CombinationDaysTable key={selected.comboId} combination={selected} token={token} refreshVersion={refreshVersion+reload} calculationVersion={calculationVersion}/>
      </div>}
    </Modal>
    <Modal dialogRef={policyDialog} open={policyOpen&&Boolean(selected)} onClose={()=>setPolicyOpen(false)} title={label('instrumentPolicySettings')} size="lg"
      actions={[{label:busy?label('saving'):label('saveInstrumentPolicy'),variant:'secondary',onClick:()=>{if(selected)void savePolicy(selected);}}]}>
      <div className={`${styles.form} ${styles.instrumentPolicyForm}`}>
        <label>{label('instrumentPolicyLabel')}<select aria-describedby="instrument-policy-help" value={policyDraft} disabled={busy}
          onChange={event=>setPolicyDraft(event.target.value as typeof policyDraft)}>
          <option value="historical-only">{label('instrumentPolicyHistorical')}</option>
          <option value="verified-current-fallback">{label('instrumentPolicyCurrent')}</option>
        </select></label>
        <p id="instrument-policy-help" className={styles.instrumentPolicyHelp}>{label('instrumentPolicyHelp')} {label('instrumentPolicySaveHelp')}</p>
      </div>
    </Modal>
    <Modal dialogRef={errorDialog} open={(creating||Boolean(selected))&&Boolean(formError)} onClose={()=>setFormError(null)} title={creating?label('createFailed'):label('calculateFailed')} actions={[{label:creating?label('backToEdit'):label('backToReport'),variant:'secondary',onClick:()=>setFormError(null)}]}>
      <p className={styles.negative} role="alert">{formError}</p>
    </Modal>
  </>;
}


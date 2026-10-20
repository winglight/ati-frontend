import { useEffect, useRef, useState } from 'react';
import Modal from '@components/modals/Modal';
import { reportRequest, ReportRequestError, type Combination, type ReportOptions, type CalculationRequest, type CalculationResult } from './reportsApi';
import { money, tone } from './AccountReport';
import styles from './Reports.module.css';

const states: Record<string,string>={NEW:'尚未计算',PARTIAL:'部分日期可用',NO_REPLAYABLE_DATA:'暂无可计算数据',COMPLETE:'已完成',WAITING_DATA:'数据待补',PENDING:'待计算',UNREPLAYABLE:'不可回放',QUEUED:'排队中',RUNNING:'计算中',FAILED:'计算失败',CANCELLED:'已取消',SUPERSEDED:'已由新版替代',COMPLETE_NO_SELECTION:'已完成（无符合标的）',COMPLETE_NO_TRADES:'已完成（无交易）'};
const replayReason=(reason?:string|null)=>reason==='REPORT_REQUIRED_PRICE_VIEW_UNPROVEN'?'策略要求的复权/价格口径尚无数据证明，无法启用自动回放':reason??'当前策略尚不支持完整历史回放';
export default function CombinationReports({ token, refreshVersion=0 }: { token: string; refreshVersion?: number }) {
  const [items,setItems]=useState<Combination[]>([]), [error,setError]=useState<string|null>(null);
  const [loading,setLoading]=useState(true), [reload,setReload]=useState(0);
  const [options,setOptions]=useState<ReportOptions|null>(null), [creating,setCreating]=useState(false);
  const [screenerId,setScreener]=useState(''), [packageId,setPackage]=useState(''), [auto,setAuto]=useState(false);
  const submitting=useRef(false);
  const createDialog=useRef<HTMLDivElement>(null), reportDialog=useRef<HTMLDivElement>(null), errorDialog=useRef<HTMLDivElement>(null);
  const calculationRequests=useRef(new Map<string,CalculationRequest>());
  const [calculationResults,setCalculationResults]=useState<Record<string,CalculationResult>>({});
  const [busy,setBusy]=useState(false), [formError,setFormError]=useState<string|null>(null);
  const [selected,setSelected]=useState<Combination|null>(null), [search,setSearch]=useState('');
  const hasSelected=Boolean(selected);
  const hasActiveJobs=items.some(item=>item.days?.some(day=>['QUEUED','RUNNING','PENDING'].includes(day.state)));
  const hasWaitingJobs=items.some(item=>item.days?.some(day=>day.state==='WAITING_DATA'));
  const pollInterval=hasActiveJobs?5000:hasWaitingJobs?30000:null;
  useEffect(()=>{
    if(pollInterval===null)return;
    const timer=setInterval(()=>setReload(value=>value+1),pollInterval);
    return ()=>clearInterval(timer);
  },[pollInterval]);
  const selectedStrategy=options?.strategies.find(strategy=>String(strategy.packageId)===packageId);
  const autoUpdateAvailable=selectedStrategy?.autoUpdateAvailable===true;
  const unavailableReason=replayReason(selectedStrategy?.autoUpdateUnavailableReason);
  const [sort,setSort]=useState<'updated'|'days'|'pnl'>('updated'), [ascending,setAscending]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();setLoading(true);setError(null);
    reportRequest<{items:Combination[]}>('/combinations',token,controller.signal).then(response=>{if(!controller.signal.aborted){setItems(response.items);setSelected(current=>current?response.items.find(item=>item.comboId===current.comboId)??null:null);}}).catch(err=>{if(!controller.signal.aborted)setError(err.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[reload,token,refreshVersion]);
  useEffect(()=>{
    if(!creating)return;const controller=new AbortController();setOptions(null);setAuto(false);
    reportRequest<ReportOptions>('/options',token,controller.signal).then(response=>{if(controller.signal.aborted)return;setOptions(response);setScreener(response.screeners[0]?.screenerId??'');setPackage(String(response.strategies[0]?.packageId??''));}).catch(err=>{if(!controller.signal.aborted)setFormError(err.message);});
    return ()=>controller.abort();
  },[creating,token]);
  useEffect(()=>{
    if((!creating&&!hasSelected)||!formError)return;
    const form=creating?createDialog.current:reportDialog.current, error=errorDialog.current;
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
  },[creating,formError,hasSelected]);
  const sorted=items.filter(c=>`${c.screenerName} ${c.strategyName}`.toLowerCase().includes(search.toLowerCase())).sort((a,b)=>{
    const av=sort==='days'?a.lifetimeBacktestDays:sort==='pnl'?a.netRealizedPnl==null?null:Number(a.netRealizedPnl):Date.parse(a.updatedAt);
    const bv=sort==='days'?b.lifetimeBacktestDays:sort==='pnl'?b.netRealizedPnl==null?null:Number(b.netRealizedPnl):Date.parse(b.updatedAt);
    if(av==null)return bv==null?a.comboId.localeCompare(b.comboId):1;if(bv==null)return -1;
    return (ascending?1:-1)*(av-bv)||a.comboId.localeCompare(b.comboId);
  });
  async function save() {
    if(formError||submitting.current||busy||!options||!selectedStrategy||!options.screeners.some(screener=>screener.screenerId===screenerId))return;submitting.current=true;setBusy(true);setFormError(null);
    try {
      const pair={screenerId,packageId:Number(packageId),autoUpdate:auto&&autoUpdateAvailable};
      const preview=await reportRequest<{snapshotToken:string}>('/combinations/preview',token,undefined,pair);
      const result=await reportRequest<{combination:Combination;created:boolean}>('/combinations',token,undefined,{...pair,snapshotToken:preview.snapshotToken});
      setCreating(false);setSelected(result.combination);setReload(v=>v+1);
    } catch(err) {setFormError(err instanceof Error?err.message:String(err));}finally{submitting.current=false;setBusy(false);}
  }
  async function calculate(item:Combination) {
    if(submitting.current||busy||loading||error||formError||!item.autoUpdateAvailable)return;
    submitting.current=true;setBusy(true);setFormError(null);
    let request=calculationRequests.current.get(item.comboId);
    if(!request){request={requestId:crypto.randomUUID(),expectedRevision:item.revision};calculationRequests.current.set(item.comboId,request);}
    try {
      const result=await reportRequest<CalculationResult>(`/combinations/${encodeURIComponent(item.comboId)}/calculate`,token,undefined,request);
      calculationRequests.current.delete(item.comboId);
      setCalculationResults(current=>({...current,[item.comboId]:result}));
      setLoading(true);setReload(value=>value+1);
    } catch(err) {
      if(err instanceof ReportRequestError&&err.status===409){calculationRequests.current.delete(item.comboId);setLoading(true);setReload(value=>value+1);}
      setFormError(err instanceof Error?err.message:String(err));
    } finally {submitting.current=false;setBusy(false);}
  }
  async function toggle(item: Combination) {
    if(busy||(!item.autoUpdateAvailable&&!item.autoUpdate))return;setBusy(true);setError(null);
    try {const result=await reportRequest<Combination>(`/combinations/${item.comboId}`,token,undefined,{autoUpdate:!item.autoUpdate,expectedRevision:item.revision},'PATCH');setItems(current=>current.map(c=>c.comboId===result.comboId?result:c));}
    catch(err){setError(err instanceof Error?err.message:String(err));setReload(v=>v+1);}finally{setBusy(false);}
  }
  return <>
    <div className={styles.toolbar}><h2>Screener × 策略</h2><button className={styles.primary} onClick={()=>{setFormError(null);setCreating(true);}}>＋ 新建组合</button></div>
    <div className={styles.toolbar}><input className={styles.searchInput} aria-label="搜索组合" type="search" placeholder="搜索 Screener、策略" value={search} onChange={e=>setSearch(e.target.value)}/><span className={styles.muted}>BACKTEST · 独立于账户交易</span></div>
    {error&&<div className={styles.notice} role="alert">{error}<button onClick={()=>setReload(v=>v+1)}>重试</button></div>}
    <section className={`${styles.panel} ${styles.tablePanel}`} aria-busy={loading}>
      {loading?<div className={styles.empty}>加载中…</div>:<table className={styles.table}><thead><tr><th>组合</th><th><button onClick={()=>{setSort('pnl');setAscending(sort==='pnl'?!ascending:false);}}>净 PnL</button></th><th>Sharpe</th><th><button onClick={()=>{setSort('days');setAscending(sort==='days'?!ascending:false);}}>回测天数</button></th><th>交易轮次</th><th>覆盖 / 目标</th><th>数据状态</th><th>自动更新</th><th/></tr></thead><tbody>{sorted.map(c=><tr key={c.comboId}><td><strong>{c.screenerName}</strong><small>→ {c.strategyName} · {c.versionLabel}</small></td><td className={tone(c.netRealizedPnl)}>{money(c.netRealizedPnl,c.currency)}</td><td>{c.sharpe==null?'—':c.sharpe.toFixed(2)}</td><td>{c.lifetimeBacktestDays} 天</td><td>{c.lifetimeBacktestDays?c.tradeCount:'—'}</td><td>{c.completeDays} / {c.targetDays} 日<small>{c.historyStart??'—'} — {c.targetDate??'—'}</small>{Boolean(c.excludedDays)&&<small>未计入 {c.excludedDays} 日</small>}</td><td>{states[c.dataState]??c.dataState}</td><td><input type="checkbox" checked={c.autoUpdate} disabled={busy||(!c.autoUpdateAvailable&&!c.autoUpdate)} title={c.autoUpdateAvailable?undefined:replayReason(c.autoUpdateUnavailableReason)} aria-label={`${c.screenerName} 收市后自动更新`} onChange={()=>void toggle(c)}/></td><td><button onClick={()=>setSelected(c)}>查看报告</button></td></tr>)}</tbody></table>}
      {!loading&&!error&&!sorted.length&&<div className={styles.empty}>{items.length?'没有匹配的组合':'尚未创建组合'}</div>}
    </section>
    <Modal dialogRef={createDialog} open={creating} onClose={()=>{if(!busy)setCreating(false);}} title="新建 Screener × 策略组合" size="lg" actions={[{label:busy?'保存中…':'创建组合',variant:'secondary',onClick:()=>void save()}]}>
      <div className={styles.form}>
        <label>Screener<select value={screenerId} disabled={!options||busy} onChange={e=>setScreener(e.target.value)}>{options?.screeners.map(s=><option key={s.screenerId} value={s.screenerId}>{s.name}</option>)}</select></label>
        <label>策略<select value={packageId} disabled={!options||busy} onChange={e=>{setPackage(e.target.value);setAuto(false);}}>{options?.strategies.map(s=><option key={s.packageId} value={s.packageId}>{s.name} · {s.versionLabel}</option>)}</select></label>
        <div className={styles.notice}>每20分钟检查 · 当日出现≥3次 · 每日累计最多3个回测实例<br/>策略发布版本和执行默认配置在创建时冻结。</div>
        <label><span><input type="checkbox" checked={auto} disabled={busy||!autoUpdateAvailable} onChange={e=>setAuto(autoUpdateAvailable&&e.target.checked)}/> 收市后自动更新</span></label>
        {!autoUpdateAvailable&&<p className={styles.muted} role="status">{options?unavailableReason:'正在检查策略回放能力…'}</p>}
      </div>
    </Modal>
    <Modal dialogRef={reportDialog} open={Boolean(selected)} onClose={()=>{if(!busy){setSelected(null);setFormError(null);}}} title={selected?`${selected.screenerName} × ${selected.strategyName}`:'组合报表'} size="xl">
      {selected&&<><div className={styles.metrics}>{[['回测净 PnL',money(selected.netRealizedPnl,selected.currency)],['Sharpe',selected.sharpe??'—'],['完整交易日',selected.lifetimeBacktestDays],['交易轮次',selected.lifetimeBacktestDays?selected.tradeCount:'—']].map(([label,value])=><div className={styles.metric} key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
      <p className={styles.muted}>BACKTEST · {selected.versionLabel}</p>
      {error&&<div className={styles.notice} role="status">报告刷新失败：{error} <button onClick={()=>{setLoading(true);setReload(value=>value+1);}}>重试加载报告</button></div>}
      {!selected.autoUpdateAvailable&&<p className={styles.muted} role="status">自动回放不可用：{replayReason(selected.autoUpdateUnavailableReason)}</p>}
      <p className={styles.muted}>行情价格口径：{selected.priceView==='provider-unspecified'?'提供方原样返回，未声明复权口径':selected.priceView??'尚无已验证行情口径'}</p>
      <section className={`${styles.panel} ${styles.backfillPanel}`} aria-label="计算历史数据">
        <div className={styles.toolbar}><h3>历史数据</h3><button className={styles.primary} disabled={busy||loading||Boolean(error)||Boolean(formError)||!selected.autoUpdateAvailable} onClick={()=>void calculate(selected)}>{busy?'正在检查数据…':'计算 / 更新历史'}</button></div>
        <p className={styles.muted}>自动发现已有完整扫描归档的交易日，复用未变化的结果。缺失或不完整的日期不计收益。</p>
        {calculationResults[selected.comboId]&&<div role="status">本次可计算 {calculationResults[selected.comboId].eligibleDays} 日，跳过 {calculationResults[selected.comboId].skipped.length} 日。
          {calculationResults[selected.comboId].skipped.length>0&&<details><summary>查看跳过原因</summary><ul>{calculationResults[selected.comboId].skipped.map(day=><li key={day.sessionDate}>{day.sessionDate} · {day.reason}</li>)}</ul></details>}
        </div>}
      </section>
      <div className={styles.tablePanel}><table className={styles.table}><thead><tr><th>日期</th><th>覆盖状态</th><th>任务 ID</th><th>原因</th></tr></thead><tbody>{selected.days?.map(d=><tr key={d.date}><td>{d.date}</td><td>{states[d.state]??d.state}</td><td className={styles.jobId}>{d.jobId??'—'}</td><td>{d.reason??'—'}</td></tr>)}</tbody></table></div>
      {!selected.targetDays&&<div className={styles.empty}>尚无可用回放日结果。</div>}</>}
    </Modal>
    <Modal dialogRef={errorDialog} open={(creating||Boolean(selected))&&Boolean(formError)} onClose={()=>setFormError(null)} title={creating?'创建组合失败':'历史计算失败'} actions={[{label:creating?'返回修改':'返回报告',variant:'secondary',onClick:()=>setFormError(null)}]}>
      <p role="alert">{formError}</p>
    </Modal>
  </>;
}

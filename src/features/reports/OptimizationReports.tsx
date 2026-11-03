import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@i18n';
import Modal from '@components/modals/Modal';
import { reportRequest, ReportRequestError, type OptimizationTask } from './reportsApi';
import { money } from './AccountReport';
import type { Period } from './PeriodNavigator';
import styles from './Reports.module.css';
import OptimizationLifecycle from './OptimizationLifecycle';
import { optimizationEvent, optimizationEventReason, optimizationNativeState, optimizationQuality, optimizationReason } from './optimizationPresentation';

const stateLabels:Record<string,string>={ASSESSMENT_READY:'评估已就绪',WAITING_AGENT:'待 Agent 研究',NATIVE_PENDING:'原生命令待对账',STUDY_BOUND:'已关联 Study',KEEP:'保持配置',REJECT:'不采纳',CANCELLED:'已停止跟进',CANDIDATE_FROZEN:'候选已冻结',COMPARISON_PENDING:'对照计算中',COMPARISON_READY:'对照已就绪',FORWARD_RUNNING:'前向验证中',FORWARD_COMPLETED:'前向验证通过',FORWARD_FAILED:'前向证据未通过',FORWARD_STOPPED:'前向已停止',APPLICATION_PENDING:'配置等待应用',APPLIED_WAITING_ACTIVATION:'等待新交易生效',EFFECT_TRACKING:'效果跟踪中',REVIEW_DUE:'待复评',REVIEWED:'已复评'};
function studyView(value:unknown):Record<string,unknown> {
  let result=value;
  for(let i=0;i<5;i++){
    if(!result||typeof result!=='object')return {};
    const current=result as Record<string,unknown>;
    if(!current.data||typeof current.data!=='object')return current;
    result=current.data;
  }
  return {};
}
const axisLabels:Record<string,string>={EE:'退出与风控',PARAMETERS:'参数',STRUCTURE:'策略结构'};
export default function OptimizationReports({token,period,packageIds=[],refreshVersion=0}:{token:string;period:Period;packageIds?:number[];refreshVersion?:number}) {
  const {i18n}=useTranslation();
  const zh=(i18n.resolvedLanguage??i18n.language).toLowerCase().startsWith('zh');
  const L=(z:string,e:string)=>zh?z:e;
  const [items,setItems]=useState<OptimizationTask[]>([]),[strategies,setStrategies]=useState<Array<{packageId:number;name:string}>>([]);
  const [selected,setSelected]=useState<OptimizationTask|null>(null),[previews,setPreviews]=useState<OptimizationTask[]>([]);
  const [creating,setCreating]=useState(false),[chosen,setChosen]=useState<number[]>(packageIds);
  const [error,setError]=useState<string|null>(null),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
  const [objective,setObjective]=useState(''),[axis,setAxis]=useState('EE'),[tolerance,setTolerance]=useState('0'),[months,setMonths]=useState('1'),[limit,setLimit]=useState(''),[stop,setStop]=useState(''),[reason,setReason]=useState('');
  const [mcp,setMcp]=useState(false);
  const pending=useRef(new Map<string,{requestId:string;expectedRevision:number}>());
  const locked=useRef(false);
  const hasActive=items.some(t=>!['KEEP','REJECT','CANCELLED'].includes(t.state));
  useEffect(()=>{if(!hasActive)return;const timer=setInterval(()=>setReload(v=>v+1),15000);return()=>clearInterval(timer);},[hasActive]);
  useEffect(()=>{
    const abort=new AbortController();setError(null);
    Promise.all([reportRequest<{items:OptimizationTask[]}>('/optimization',token,abort.signal),reportRequest<{items:Array<{packageId:number;name:string}>}>('/optimization/strategies',token,abort.signal)])
      .then(([tasks,options])=>{if(abort.signal.aborted)return;setItems(tasks.items);setStrategies(options.items);})
      .catch(err=>{if(!abort.signal.aborted)setError(err.message);});
    return()=>abort.abort();
  },[token,reload,refreshVersion]);
  const selectedId=selected?.id;
  useEffect(()=>{
    if(selectedId===undefined)return;
    const abort=new AbortController();
    reportRequest<OptimizationTask>(`/optimization/${encodeURIComponent(selectedId)}`,token,abort.signal)
      .then(task=>{if(!abort.signal.aborted)setSelected(current=>current?.id===task.id?{...task,...(current.nativeReadAt&&current.studyId===task.studyId?{nativeStudy:current.nativeStudy,nativeReadAt:current.nativeReadAt}:{})}:current);}).catch(err=>{if(!abort.signal.aborted)setError(err.message);});
    return()=>abort.abort();
  },[selectedId,token,reload]);
  const presetKey=packageIds.join(',');
  useEffect(()=>{if(presetKey){setChosen(presetKey.split(',').map(Number));setCreating(true);}},[presetKey]);
  function resetPlanForm(){setObjective('');setAxis('EE');setTolerance('0');setMonths('1');setLimit('');setStop('');setReason('');}
  function publish(task:OptimizationTask){if(selected?.id!==task.id)resetPlanForm();setItems(current=>[task,...current.filter(t=>t.id!==task.id)]);setSelected(task);}
  async function run(action:()=>Promise<void>){if(locked.current)return;locked.current=true;setBusy(true);setError(null);try{await action();}catch(err){setError(err instanceof Error?err.message:String(err));}finally{setBusy(false);locked.current=false;}}
  async function command(task:OptimizationTask,name:string,body:Record<string,unknown>={}) {
    const key=`${task.id}:${name}:${JSON.stringify(body)}`;
    let receipt=pending.current.get(key);
    if(!receipt){receipt={requestId:crypto.randomUUID(),expectedRevision:task.revision};pending.current.set(key,receipt);}
    try {
      const result=await reportRequest<OptimizationTask>(`/optimization/${encodeURIComponent(task.id)}/commands/${name}`,token,undefined,{...body,...receipt});
      pending.current.delete(key);publish(result);return result;
    } catch(err){if(err instanceof ReportRequestError&&err.status===409){pending.current.delete(key);setReload(v=>v+1);}throw err;}
  }
  function preview(){void run(async()=>{
    const results:OptimizationTask[]=[];
    for(const packageId of chosen)results.push(await reportRequest<OptimizationTask>('/optimization/assessment/preview',token,undefined,{packageId,...period}));
    setPreviews(results);
  });}
  function commitAssessment(){void run(async()=>{
    const remaining=[...previews];
    while(remaining.length){const task=remaining[0];await command(task,'commit_assessment',{previewHash:task.previewHash});remaining.shift();setPreviews([...remaining]);}
    setCreating(false);setReload(v=>v+1);
  });}
  const native=studyView(selected?.nativeStudy);
  const nativeStudy=native.study&&typeof native.study==='object'?native.study as Record<string,unknown>:{};
  const validPlan=objective.trim()&&stop.trim()&&tolerance.trim()!==''&&Number.isFinite(Number(tolerance))&&Number(tolerance)>=0&&Number.isInteger(Number(months))&&Number(months)>=1&&Number(months)<=120&&(!limit||(Number.isInteger(Number(limit))&&Number(limit)>0));
  return <>
    <div className={styles.toolbar}><h2>策略优化</h2><div className={styles.toolbar}><button onClick={()=>setMcp(true)}>MCP 操作</button><button className={styles.primary} onClick={()=>{setChosen([]);setPreviews([]);setCreating(true);}}>评估策略</button></div></div>
    {error&&<div className={styles.notice} role="alert">{error} <button onClick={()=>setReload(v=>v+1)}>刷新</button></div>}
    <section className={`${styles.panel} ${styles.tablePanel}`}><table className={styles.table}><thead><tr><th>策略</th><th>评估范围</th><th>实际净 PnL</th><th>研究目标</th><th>状态</th><th/></tr></thead><tbody>{items.map(task=><tr key={task.id}><td><strong>{task.name}</strong></td><td>{task.evidence.scope.from.slice(0,10)} — {task.evidence.scope.toExclusive.slice(0,10)}<small>结束日期不含当日</small></td><td>{money(task.evidence.ledger.metrics.netRealizedPnl,task.evidence.ledger.metrics.currency)}</td><td>{task.plan?.objective??'待制定'}<small>{task.plan?axisLabels[task.plan.axis]:''}</small></td><td>{stateLabels[task.state]??task.state}</td><td><button onClick={()=>void run(async()=>{resetPlanForm();publish(await reportRequest<OptimizationTask>(`/optimization/${encodeURIComponent(task.id)}`,token));})}>查看任务</button></td></tr>)}</tbody></table>{!items.length&&<div className={styles.empty}>尚无优化任务</div>}</section>
    <Modal open={creating} onClose={()=>{if(!busy){setCreating(false);setPreviews([]);}}} title="评估策略" size="lg">
      <div className={styles.form}>
        {!previews.length?<><p className={styles.muted}>基于当前报表周期冻结成交与配置证据。</p><div className={styles.strategyChoices}>{strategies.map(s=><label key={s.packageId}><input type="checkbox" checked={chosen.includes(s.packageId)} disabled={busy} onChange={e=>setChosen(current=>e.target.checked?[...current,s.packageId]:current.filter(id=>id!==s.packageId))}/>{s.name}</label>)}</div><div className={styles.optimizationActions}><button disabled={busy||!chosen.length} className={styles.primary} onClick={preview}>{busy?'读取证据…':'预览评估'}</button></div></>:<>{previews.map(p=><section key={p.id} className={styles.panel}><h3>{p.name}</h3><dl><dt>{L('净 PnL','Net PnL')}</dt><dd>{money(p.evidence.ledger.metrics.netRealizedPnl,p.evidence.ledger.metrics.currency)}</dd><dt>{L('完整交易轮次','Complete trades')}</dt><dd>{p.evidence.ledger.metrics.tradeCount}</dd><dt>{L('数据质量','Data quality')}</dt><dd>{optimizationQuality(p.evidence.ledger.quality.status,zh)}</dd></dl></section>)}<div className={styles.optimizationActions}><button disabled={busy} className={styles.primary} onClick={commitAssessment}>{busy?'保存中…':'创建评估任务'}</button></div></>}
        {error&&<p role="alert">{error}</p>}
      </div>
    </Modal>
    <Modal open={Boolean(selected)&&!creating} onClose={()=>{if(!busy)setSelected(null);}} title={selected?.name??'优化任务'} size="xl">
      {selected&&<div className={styles.optimizationDetail}>
        <div className={styles.toolbar}><strong>{stateLabels[selected.state]??selected.state}</strong><span className={styles.muted}>修订 {selected.revision}</span></div>
        <div className={styles.phaseStrip}>{['成交评估','研究计划','原生 Study','独立验证','前向验证','决策与效果'].map((label,i)=><span key={label} aria-current={i===(!selected.plan?0:selected.application?5:selected.forward?4:selected.candidate?3:selected.studyId?2:1)?'step':undefined}>{label}</span>)}</div>
        <section className={styles.panel}><h3>{L('冻结的成交事实','Frozen trade facts')}</h3><dl className={styles.optimizationFacts}><div><dt>{L('已实现净 PnL','Realized net PnL')}</dt><dd>{money(selected.evidence.ledger.metrics.netRealizedPnl,selected.evidence.ledger.metrics.currency)}</dd></div><div><dt>{L('完整交易轮次','Complete trades')}</dt><dd>{selected.evidence.ledger.metrics.tradeCount}</dd></div><div><dt>{L('数据质量','Data quality')}</dt><dd>{optimizationQuality(selected.evidence.ledger.quality.status,zh)}</dd></div><div><dt>{L('部署配置数','Deployments')}</dt><dd>{selected.evidence.configurations.length}</dd></div></dl></section>
        {!selected.plan&&selected.state==='ASSESSMENT_READY'&&<section className={`${styles.panel} ${styles.form}`}><h3>制定研究计划</h3>
          <label>优化目标<textarea value={objective} onChange={e=>setObjective(e.target.value)}/></label>
          <label>研究方向<select value={axis} onChange={e=>setAxis(e.target.value)}>{Object.entries(axisLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <div className={styles.planFields}><label>净经济性容忍值<input type="number" min="0" step="any" value={tolerance} onChange={e=>setTolerance(e.target.value)}/></label><label>复评间隔（月）<input type="number" min="1" max="120" value={months} onChange={e=>setMonths(e.target.value)}/></label><label>候选上限（留空不限）<input type="number" min="1" value={limit} onChange={e=>setLimit(e.target.value)}/></label></div>
          <label>停止条件<textarea value={stop} onChange={e=>setStop(e.target.value)}/></label>
          <button className={styles.primary} disabled={busy||!validPlan} onClick={()=>void run(async()=>{await command(selected,'commit_plan',{objective:objective.trim(),axis,economicTolerance:Number(tolerance),reviewMonths:Number(months),maxCandidates:limit?Number(limit):null,stopCondition:stop.trim()});})}>保存计划，等待 Agent</button>
        </section>}
        {selected.plan&&<section className={styles.panel}><h3>{selected.plan.objective}</h3><dl><dt>方向</dt><dd>{axisLabels[selected.plan.axis]}</dd><dt>净经济性容忍值</dt><dd>{selected.plan.economicTolerance}</dd><dt>候选上限</dt><dd>{selected.plan.maxCandidates??'不限'}</dd><dt>复评间隔</dt><dd>{selected.plan.reviewMonths} 个月</dd><dt>停止条件</dt><dd>{selected.plan.stopCondition}</dd></dl><p className={styles.muted}>Agent 通过 MCP 读取原生合同、执行研究并关联 Study。组合回测独立运行。</p></section>}
        {selected.pendingNative&&<div className={styles.notice}>{L('一项后台操作的结果待核对，原有记录已保留。','A background action awaits reconciliation. Existing records are retained.')}</div>}
        {selected.studyId&&<section className={styles.panel}><div className={styles.toolbar}><h3>{L('研究状态','Research status')}</h3><button disabled={busy} onClick={()=>void run(async()=>publish(await reportRequest<OptimizationTask>(`/optimization/${encodeURIComponent(selected.id)}?reconcile=true`,token)))}>{L('同步研究状态','Refresh research status')}</button></div><dl><dt>{L('研究状态','Research status')}</dt><dd>{optimizationNativeState(nativeStudy.state,zh)}</dd><dt>{L('执行就绪','Execution readiness')}</dt><dd>{native.executionReady===true?L('已就绪','Ready'):native.executionReady===false?L('尚未就绪','Not ready'):L('状态待核对','Status unavailable')}</dd></dl>{native.blockedReason&&native.executionReady!==true?<p className={styles.muted}>{optimizationReason(native.blockedReason,zh)}</p>:null}</section>}
        <OptimizationLifecycle key={selected.id} task={selected} busy={busy} command={command} run={run} onReview={id=>void run(async()=>publish(await reportRequest<OptimizationTask>(`/optimization/${encodeURIComponent(id)}`,token)))}/>
        {Boolean(selected.timeline?.length)&&<details><summary>{L('研究记录','Research history')}（{selected.timeline?.length}）</summary><ol className={styles.timeline}>{[...(selected.timeline??[])].reverse().map((e,i)=><li key={i}><strong>{optimizationEvent(e.event,zh)}</strong>{typeof e.at==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(e.at)&&Number.isFinite(Date.parse(e.at))&&<small>{e.at}</small>}{e.event==='operation_failed'&&<small>{optimizationEventReason(e.result,e.details,zh)}</small>}</li>)}</ol></details>}
        {selected.decision&&<section className={styles.notice}><strong>{selected.decision.outcome==='KEEP'?'保持配置':selected.decision.outcome==='REJECT'?'不采纳':'需要更多证据'}</strong><p>{selected.decision.rationale}</p></section>}
        {!selected.application&&!['KEEP','REJECT','CANCELLED'].includes(selected.state)&&!selected.pendingNative&&!selected.loopIntent&&<section className={styles.form}><label>决策说明<textarea value={reason} onChange={e=>setReason(e.target.value)}/></label><div className={styles.toolbar}>{[['KEEP','保持配置'],['REJECT','不采纳'],['NEEDS_MORE_EVIDENCE','补充证据']].map(([outcome,label])=><button disabled={busy||!reason.trim()} key={outcome} onClick={()=>void run(async()=>{await command(selected,'decision',{outcome,rationale:reason.trim()});setReason('');})}>{label}</button>)}</div></section>}
        <div className={styles.toolbar}><button onClick={()=>setMcp(true)}>MCP 操作</button>{!['KEEP','REJECT'].includes(selected.state)&&<button disabled={busy||Boolean(selected.pendingNative)} onClick={()=>void run(async()=>{await command(selected,selected.state==='CANCELLED'?'resume':'cancel');})}>{selected.state==='CANCELLED'?'恢复跟进':'停止跟进'}</button>}</div>
        {error&&<div role="alert" className={styles.notice}>{error}</div>}
      </div>}
    </Modal>
    <Modal open={mcp} onClose={()=>setMcp(false)} title="MCP 操作" size="lg"><p>连接当前系统的 <code>/spec/reports/v2/mcp</code>，使用当前用户凭据。</p><p>Agent 从 reports_get_context 读取报表合同，通过已连接的 Strategy Studio MCP 执行原生研究，再关联 Study，完成对照、前向验证、应用和复评。每次变更带 expectedRevision 与 requestId；原生变更保留其 idempotencyKey。</p><pre className={styles.code}>{JSON.stringify({tool:'reports_get_optimization',arguments:{taskId:selected?.id??'任务 ID',reconcile:true}},null,2)}</pre></Modal>
  </>;
}

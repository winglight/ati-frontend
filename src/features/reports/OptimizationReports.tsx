import CopilotOptimization from './CopilotOptimization';
import {AuditActions, CandidatePicker, LocalPicker, strategyUrl} from './OptimizationActions';
import {bounds} from './period';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from '@i18n';
import Modal from '@components/modals/Modal';
import { hasCloudEnvironmentBinding, type LicenseSnapshot } from '@services/licenseApi';
import { reportRequest, ReportRequestError, type OptimizationTask } from './reportsApi';
import { money } from './AccountReport';
import type { Period } from './PeriodNavigator';
import styles from './Reports.module.css';
import OptimizationLifecycle from './OptimizationLifecycle';
import { optimizationEvent, optimizationEventReason, optimizationNativeState, optimizationQuality, optimizationReason, optimizationRequestReason } from './optimizationPresentation';

type Phase = 'assessment'|'plan'|'research'|'comparison'|'forward'|'decision';
const phaseNames: Array<[Phase,string,string]> = [['assessment','成交评估','Trade assessment'],['plan','研究计划','Research plan'],['research','研究进度','Research progress'],['comparison','独立验证','Independent validation'],['forward','前向验证','Forward validation'],['decision','决策与效果','Decision and effects']];
const initialPhase = (task:OptimizationTask):Phase => task.route==='local'||task.application||task.decision&&!task.audit?'decision':task.forward?'forward':task.candidate?'comparison':task.studyId||task.audit||task.plan?'research':'plan';
const stateLabels:Record<string,[string,string]>={LOCAL_SELECTED:['已选本地方案','Local solution selected'],AUDIT_BOUND:['已关联研究','Audit linked'],AUDIT_DRAFT:['原策略草稿已保存','Original draft saved'],AUDIT_STARTED:['已建立运行','Audit run created'],ASSESSMENT_READY:['评估已就绪','Assessment ready'],WAITING_AGENT:['等待后续研究','Awaiting further research'],NATIVE_PENDING:['原生命令待对账','Native action awaiting reconciliation'],STUDY_BOUND:['已关联 Study','Study linked'],KEEP:['保持配置','Keep configuration'],REJECT:['不采纳','Reject'],CANCELLED:['已停止跟进','Follow-up stopped'],CANDIDATE_FROZEN:['候选已冻结','Candidate frozen'],COMPARISON_PENDING:['对照待处理','Comparison pending'],COMPARISON_READY:['对照已就绪','Comparison ready'],FORWARD_RUNNING:['前向验证已启动','Forward validation started'],FORWARD_WAITING_SESSION:['等待下个交易时段','Waiting for the next trading session'],FORWARD_COMPLETED:['前向验证通过','Forward validation passed'],FORWARD_FAILED:['前向验证已终止，原因待核对','Forward validation ended; reason unavailable'],FORWARD_STOPPED:['前向已停止','Forward validation stopped'],APPLICATION_PENDING:['配置等待应用','Configuration awaiting application'],APPLIED_WAITING_ACTIVATION:['等待新交易生效','Awaiting activation on new trades'],EFFECT_TRACKING:['效果跟踪中','Tracking effects'],EFFECT_CONFIGURATION_CHANGED:['配置已变更，效果待核对','Configuration changed; effects need review'],REVIEW_PENDING:['复评待处理','Review pending'],REVIEW_DUE:['待复评','Review due'],REVIEWED:['已复评','Reviewed']};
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
const axisLabels:Record<string,[string,string]>={EE:['退出与风控','Exit and risk'],PARAMETERS:['参数','Parameters'],STRUCTURE:['策略结构','Strategy structure']};
// Editable plan examples only. These words are not an automated stop rule.
const planPresets=[
  {axis:'EE',label:['平衡改进','Balanced improvement'],objective:['在可比条件下评估收益与风险的平衡改进，保留原版作为独立对照。','Evaluate balanced return and risk improvements under comparable conditions, retaining the original as an independent baseline.'],stop:['在既有候选上限与已批准预算内研究；无明确改进时保留原配置并记录原因。','Research within the existing candidate limit and approved budget; retain the original and record why when no clear improvement is found.']},
  {axis:'PARAMETERS',label:['控制回撤','Reduce drawdown'],objective:['评估能否降低回撤，并同时核对收益与交易成本变化。','Evaluate whether drawdown can be reduced while checking changes in returns and trading costs.'],stop:['达到既有研究限制时停止；若风险降低以不可接受的经济性损失为代价，保留原配置。','Stop at existing research limits; retain the original if lower risk comes at an unacceptable economic cost.']},
  {axis:'STRUCTURE',label:['检查稳健性','Check robustness'],objective:['检查候选表现是否在可比条件与独立证据中保持一致。','Check whether candidate performance remains consistent under comparable conditions and independent evidence.'],stop:['遵守既有研究限制与验收门槛；没有稳定改进证据时保留原配置并记录结论。','Respect existing research limits and acceptance gates; retain the original and record the conclusion without evidence of stable improvement.']},
] as const;
// Neutral, editable examples do not select an outcome or assert a research result.
const rationalePresets=[
  {label:['一般说明','General rationale'],text:['根据当前可用的信息和策略目标，作出所选决定。','The selected decision is based on currently available information and the strategy goals.']},
  {label:['风险考量','Risk considerations'],text:['综合现阶段可用信息与风险考量，作出所选决定。','The selected decision reflects currently available information and risk considerations.']},
  {label:['后续核对','Future review'],text:['根据当前可用信息作出所选决定；如出现新信息，应重新核对。','The selected decision is based on currently available information; check again if new information emerges.']},
] as const;
export default function OptimizationReports({token,period,packageIds=[],refreshVersion=0,locationParams,navigate,licenseSnapshot}:{token:string;locationParams?:URLSearchParams;navigate?:(params:URLSearchParams,replace:boolean)=>void;period:Period;packageIds?:number[];refreshVersion?:number;licenseSnapshot?:LicenseSnapshot|null}) {
  const {i18n}=useTranslation();
  const zh=(i18n.resolvedLanguage??i18n.language).toLowerCase().startsWith('zh');
  const L=(z:string,e:string)=>zh?z:e;
  const stateLabel=(value:string,forwardState?:string,verdict?:string)=>{
    if(value==='FORWARD_RUNNING'&&forwardState==='WAITING_SESSION')return L('等待下个交易时段','Waiting for the next trading session');
    if(value==='FORWARD_FAILED'&&verdict==='FAILED')return L('前向验收未通过','Forward validation did not meet acceptance criteria');
    if(value==='FORWARD_FAILED'&&verdict==='INSUFFICIENT')return L('前向验证已终止，证据不足','Forward validation ended; insufficient evidence');
    return stateLabels[value]?.[zh?0:1]??L('状态待核对','Status unavailable');
  };
  const axisLabel=(value:string)=>axisLabels[value]?.[zh?0:1]??L('方向待核对','Direction unavailable');
  function errorLabel(value:unknown):string {
    if(value instanceof ReportRequestError){
      const reason=optimizationRequestReason(value.code,zh);
      if(!reason&&value.code&&/^(AUDIT_|STUDIO_|APPLICATION_|LOCAL_|ASSESSMENT_|OPTIMIZATION_|NATIVE_|DEPLOYMENT_|FORWARD_)/.test(value.code))return (reason??L('请核对操作条件','Check prerequisites'))+' · '+value.code;
      if(reason)return reason;
      if(value.status===401)return L('需要登录，详情暂不可用。','Sign-in required. Details unavailable.');
      if(value.status===403)return L('访问被拒绝，详情暂不可用。','Access denied. Details unavailable.');
      return L(`请求失败（HTTP ${value.status}），详情暂不可用。`,`Request failed (HTTP ${value.status}). Details unavailable.`);
    }
    return L('请求失败，请重试。','Request failed. Try again.');
  }
  const [routeOverride,setRouteOverride]=useState<'local'|'cloud'|'copilot'|null>(locationParams?.get('route')==='copilot'?'copilot':locationParams?.get('route')==='local'?'local':locationParams?.get('route')==='cloud'?'cloud':null);
  const [loading,setLoading]=useState(true),[decisionOpen,setDecisionOpen]=useState(false);
  const [batch,setBatch]=useState<TaskResult[]>([]),[progress,report]=useState('');
  type TaskResult={name:string;id:string};
  const [localLoaded,loadLocal]=useState(false);
  const interval=bounds(period);
  const route=routeOverride??(packageIds.length>0||hasCloudEnvironmentBinding(licenseSnapshot)?'cloud':'local');
  function locate(route:string,id='',step='',replace=false){
    if(!navigate||!locationParams)return;
    const next=new URLSearchParams(locationParams);
    next.set('route',route);next.delete('packages');next.delete('automation');
    if(id){next.set('task',id);next.set('phase',step);}else{next.delete('task');next.delete('phase');}
    navigate(next,replace);
  }
  function setRoute(r:'cloud'|'local'|'copilot'){setRouteOverride(r);locate(r);}

  const [planOpen,setPlanOpen]=useState(false);
  const [phase,setPhase]=useState<Phase>('plan');
  const [localStep,setLocalStep]=useState('select');
  const [search,setSearch]=useState(''),[stateFilter,setStateFilter]=useState('all');
  const [items,setItems]=useState<OptimizationTask[]>([]),[strategies,setStrategies]=useState<Array<{packageId:number;name:string}>>([]);
  const [selected,setSelected]=useState<OptimizationTask|null>(null),[previews,setPreviews]=useState<OptimizationTask[]>([]);
  const [creating,setCreating]=useState(false),[chosen,setChosen]=useState<number[]>(packageIds);
  const [error,setError]=useState<{value:unknown}|null>(null),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
  const [objective,setObjective]=useState(''),[axis,setAxis]=useState('EE'),[tolerance,setTolerance]=useState('0'),[months,setMonths]=useState('1'),[limit,setLimit]=useState(''),[stop,setStop]=useState(''),[reason,setReason]=useState('');
  const [objectivePreset,setObjectivePreset]=useState<number|null>(0),[stopPreset,setStopPreset]=useState<number|null>(0);
  const [reasonPreset,setReasonPreset]=useState<number|null>(0),[decisionOutcome,setDecisionOutcome]=useState('');
  const [decisionAttempted,setDecisionAttempted]=useState(false),[decisionValidationOpen,setDecisionValidationOpen]=useState(false);
  const decisionErrorId=useId(),reasonRef=useRef<HTMLTextAreaElement>(null),firstDecisionRef=useRef<HTMLInputElement>(null);
  const effectiveReason=reasonPreset===null?reason:rationalePresets[reasonPreset].text[zh?0:1];
  const effectiveObjective=objectivePreset===null?objective:planPresets[objectivePreset].objective[zh?0:1];
  const effectiveStop=stopPreset===null?stop:planPresets[stopPreset].stop[zh?0:1];
  const [planAttempted,setPlanAttempted]=useState(false),[planValidationOpen,setPlanValidationOpen]=useState(false);
  const planErrorId=useId();
  const objectiveRef=useRef<HTMLTextAreaElement>(null),stopRef=useRef<HTMLTextAreaElement>(null),toleranceRef=useRef<HTMLInputElement>(null),monthsRef=useRef<HTMLInputElement>(null),limitRef=useRef<HTMLInputElement>(null);
  const pending=useRef(new Map<string,{requestId:string;expectedRevision:number}>());
  const locked=useRef(false);
  const loadCloud=route==='cloud'||selected!==null||localLoaded||!!locationParams?.get('task');
  useEffect(()=>{
    if(!loadCloud)return;
    const abort=new AbortController();setLoading(true);
    Promise.all([reportRequest<{items:OptimizationTask[]}>('/optimization',token,abort.signal),reportRequest<{items:Array<{packageId:number;name:string}>}>('/optimization/strategies',token,abort.signal)])
      .then(([tasks,options])=>{if(abort.signal.aborted)return;setLoading(false);setItems(tasks.items);setStrategies(options.items);})
      .catch(err=>{if(!abort.signal.aborted)setError({value:err});});
    return()=>abort.abort();
  },[token,reload,refreshVersion,loadCloud]);
  const requested=locationParams?.get('task'),requestedPhase=locationParams?.get('phase');
  const selectedId=requested||selected?.id;
  useEffect(()=>{
    if(!locationParams)return;
    const r=locationParams.get('route');
    setRouteOverride(r==='local'||r==='cloud'||r==='copilot'?r:null);
    if(!requested){setSelected(null);return;}
    if(phaseNames.some(([key])=>key===requestedPhase))setPhase(requestedPhase as Phase);
  },[locationParams,requested,requestedPhase]);
  useEffect(()=>{
    if(selectedId===undefined)return;
    const abort=new AbortController();
    reportRequest<OptimizationTask>(`/optimization/${encodeURIComponent(selectedId)}`,token,abort.signal)
      .then(task=>{if(!abort.signal.aborted)setSelected(current=>current?.id===task.id?current.revision>task.revision?current:{...task,...(current.nativeReadAt&&current.studyId===task.studyId?{nativeStudy:current.nativeStudy,nativeReadAt:current.nativeReadAt}:{})}:task);}).catch(err=>{if(!abort.signal.aborted)setError({value:err});});
    return()=>abort.abort();
  },[selectedId,token,reload,refreshVersion]);
  const presetKey=packageIds.join(',');
  useEffect(()=>{if(presetKey){setChosen(presetKey.split(',').map(Number));setCreating(true);}},[presetKey]);
  function resetDecisionForm(){setReason('');setReasonPreset(0);setDecisionOutcome('');setDecisionAttempted(false);setDecisionValidationOpen(false);}
  function resetPlanForm(){setPlanOpen(false);setObjective('');setObjectivePreset(0);setAxis('EE');setTolerance('0');setMonths('1');setLimit('');setStop('');setStopPreset(0);resetDecisionForm();setPlanAttempted(false);setPlanValidationOpen(false);}
  function publish(task:OptimizationTask){
    const next=selected?.id!==task.id||selected.state!==task.state?initialPhase(task):phase;
    if(selected?.id!==task.id){resetPlanForm();setDecisionOpen(false);}
    setPhase(next);setItems(current=>[task,...current.filter(t=>t.id!==task.id)]);
    setSelected(task);locate(task.route??'cloud',task.id,next,selected?.id===task.id);
  }
  async function run(action:()=>Promise<void>){if(locked.current)return;locked.current=true;setBusy(true);setError(null);try{await action();}catch(err){setError({value:err});}finally{setBusy(false);locked.current=false;}}
  async function command(task:OptimizationTask,name:string,body:Record<string,unknown>={}) {
    const key=`${task.id}:${name}:${JSON.stringify(body)}`;
    let receipt=pending.current.get(key);
    if(!receipt){receipt={requestId:crypto.randomUUID(),expectedRevision:task.revision};pending.current.set(key,receipt);}
    try {
      const result=await reportRequest<OptimizationTask>(`/optimization/${encodeURIComponent(task.id)}/commands/${name}`,token,undefined,{...body,...receipt});
      pending.current.delete(key);if(name!=='commit_assessment')publish(result);return result;
    } catch(err){if(err instanceof ReportRequestError&&err.status===409){pending.current.delete(key);setReload(v=>v+1);}throw err;}
  }
  function preview(){void run(async()=>{
    const results:OptimizationTask[]=[];
    setBatch([]);for(const packageId of chosen){
      report((results.length+1)+' / '+chosen.length);
      results.push(await reportRequest<OptimizationTask>('/optimization/assessment/preview',token,undefined,{packageId,...period}));
    }
    setPreviews(results);
  });}
  function commitAssessment(){void run(async()=>{
    const remaining=[...previews];
    let last:OptimizationTask|undefined;
    while(remaining.length){
      const task=remaining[0];last=await command(task,'commit_assessment',{previewHash:task.previewHash});
      setBatch(b=>[...b,{id:task.id,name:task.name}]);remaining.shift();setPreviews([...remaining]);
    }
    if(last&&previews.length===1&&!batch.length)publish(last);
    setCreating(false);setReload(v=>v+1);
  });}
  const decisionAllowed=Boolean(selected&&!selected.application&&!['KEEP','REJECT','CANCELLED'].includes(selected.state)&&!selected.pendingNative&&!selected.loopIntent&&(selected.allowedActions===undefined||(Array.isArray(selected.allowedActions)&&selected.allowedActions.includes('decision'))));
  const decisionSelected=['KEEP','REJECT','NEEDS_MORE_EVIDENCE'].includes(decisionOutcome);
  const reasonLength=Array.from(effectiveReason.trim()).length;
  const reasonValid=reasonLength>0&&reasonLength<=4000;
  const decisionValid=decisionSelected&&reasonValid;
  function submitDecision(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!decisionOpen||phase!=='decision'||locked.current||!decisionAllowed)return;setDecisionAttempted(true);
    if(!decisionValid){(decisionSelected?reasonRef:firstDecisionRef).current?.focus();setDecisionValidationOpen(true);return;}
    if(selected)void run(async()=>{await command(selected,'decision',{outcome:decisionOutcome,rationale:effectiveReason.trim()});resetDecisionForm();setDecisionOpen(false);});
  }
  const native=studyView(selected?.nativeStudy);
  const nativeStudy=native.study&&typeof native.study==='object'?native.study as Record<string,unknown>:{};
  const objectiveLength=Array.from(effectiveObjective.trim()).length;
  const objectiveValid=objectiveLength>0&&objectiveLength<=4000;
  const stopLength=Array.from(effectiveStop.trim()).length;
  const stopValid=stopLength>0&&stopLength<=4000;
  const toleranceValid=tolerance.trim()!==''&&Number.isFinite(Number(tolerance))&&Number(tolerance)>=0;
  const monthsValid=Number.isInteger(Number(months))&&Number(months)>=1&&Number(months)<=120;
  const limitValid=!limit||(Number.isInteger(Number(limit))&&Number(limit)>0);
  const validPlan=objectiveValid&&stopValid&&toleranceValid&&monthsValid&&limitValid;
  function editPlan(task:OptimizationTask){
    const draft=task.planDraft;
    if(draft&&!objective&&!stop){
      setObjectivePreset(null);setStopPreset(null);setObjective(draft.objective);setStop(draft.stopCondition);
      setMonths(String(draft.reviewMonths));setLimit(String(draft.maxCandidates??''));
      setTolerance(String(draft.economicTolerance));setAxis(draft.axis);
    }
    setPlanOpen(true);
  }
  function submitPlan(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!planOpen||phase!=='plan'||locked.current)return;setPlanAttempted(true);
    if(!validPlan){(objectiveValid?(stopValid?(toleranceValid?(monthsValid?limitRef:monthsRef):toleranceRef):stopRef):objectiveRef).current?.focus();setPlanValidationOpen(true);return;}
    if(selected)void run(async()=>{await command(selected,'commit_plan',{objective:effectiveObjective.trim(),axis,economicTolerance:Number(tolerance),reviewMonths:Number(months),maxCandidates:limit?Number(limit):null,stopCondition:effectiveStop.trim()});setPlanOpen(false);});
  }
  const taskUrl=(id:string,step:Phase)=>'?'+new URLSearchParams({...Object.fromEntries(locationParams??[]),tab:'optimization',route:'cloud',task:id,phase:step});
  const visibleItems=items.filter(task=>task.route!=='local').sort((a,b)=>(b.createdAt??'').localeCompare(a.createdAt??'')).filter(task=>(!search.trim()||`${task.name} ${task.plan?.objective??''}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))&&(stateFilter==='all'||task.state===stateFilter));
  return <div className={styles.optimizationPage}>
    <div className={styles.toolbar}><h2>{L('策略优化','Strategy optimization')}</h2>{route==='cloud'&&!selected&&<div className={styles.toolbar}><button className={styles.primary} onClick={()=>{if(!previews.length)setBatch([]);setCreating(true);}}>{L('评估策略','Assess strategies')}</button></div>}</div>
    <p className={styles.muted}>{L('选择已有方案、云端研究或 Copilot 定时任务提示词对照。','Choose an existing solution, a Studio study or a Copilot prompt comparison.')}</p>
    {!selected&&<div className={styles.optimizationRoutes} aria-label={L('优化路线','Optimization route')}>
      <button aria-pressed={route==='local'} onClick={()=>setRoute('local')}><strong>{L('本地手动选择','Local manual selection')}</strong><span>{L('选择方案 → 确认实际变更 → 应用与效果','Select solution → Review effective changes → Application and effects')}</span><small>{L('无需云研究资格 · 应用前核对差异','No cloud research qualification required · Review before applying')}</small></button>
      <button aria-pressed={route==='cloud'} onClick={()=>setRoute('cloud')}><strong>{L('Cloud Studio 研究','Cloud Studio research')}</strong><span>{L('成交评估、计划、研究、独立验证、前向验证与决策','Assessment, planning, research, independent validation, forward validation and decisions')}</span><small>{L('可选云路线 · 仅显示已保存记录与真实状态','Optional cloud route · Saved records and actual states only')}</small></button>
      <button aria-pressed={route==='copilot'} onClick={()=>setRoute('copilot')}><strong>{L('Copilot 定时任务','Copilot scheduled tasks')}</strong><span>{L('优化开仓与平仓提示词，对照同一时点的行情快照','Compare entry and exit prompts on identical market snapshots')}</span><small>{L('历史对照 · 独立验证 · 前向观察 · 人工复核','Replay · Validation · Forward observation · Review')}</small></button>
    </div>}
    {route==='copilot'&&!selected&&<CopilotOptimization key={token} token={token} refreshVersion={refreshVersion} taskId={locationParams?.get('automation')}/>}
    {route==='cloud'&&<section className={styles.panel} aria-label={L('Cloud 绑定缓存','Cached Cloud binding')}>
      <h3>{L('Cloud 绑定缓存','Cached Cloud binding')}</h3>
      <p role="status">{licenseSnapshot==null?L('绑定记录未知：尚无缓存快照。','Binding record unknown: no cached snapshot is available.'):hasCloudEnvironmentBinding(licenseSnapshot)?L('缓存中有 Cloud 绑定记录。','The cache contains a Cloud binding record.'):L('缓存中未发现 Cloud 绑定记录。','No Cloud binding record was found in the cache.')}</p>
      <p className={styles.muted}>{L('仅显示已有缓存，未经实时验证；不代表当前连接有效、会员有效或具备研究资格。本地手动路线不受此状态限制。','Existing cache only, not verified in real time. This does not prove an active connection, valid membership, or research eligibility. Local manual selection is not restricted by this status.')}</p>
      <a href="/onboarding">{L('前往 Cloud 连接设置（手动操作）','Open Cloud connection setup (manual action)')}</a>
    </section>}
    {route==='local'&&!selected&&<section className={styles.optimizationWorkspace} aria-label={L('本地手动选择','Local manual selection')}>
      <nav className={styles.optimizationSteps} aria-label={L('本地步骤','Local steps')}>{[['select','选择方案','Select solution'],['review','确认实际变更','Review effective changes'],['effect','应用与效果','Application and effects']].map(([key,z,e],index)=><button key={key} aria-current={localStep===key?'step':undefined} onClick={()=>setLocalStep(key)}><span>{index+1}</span>{L(z,e)}</button>)}</nav>
      <div className={styles.optimizationMain}><section className={styles.panel}><h3>{localStep==='select'?L('选择已有本地方案','Select an existing local solution'):localStep==='review'?L('核对最终有效配置','Review the effective configuration'):L('应用与效果','Application and effects')}</h3>
        {localStep==='select'?<LocalPicker {...{token,busy,run,L}} accept={publish}/>:<p>{L('选择本地方案后，在对应记录中核对差异、申请切换或查看回执。','Choose a version, then open the saved selection to review differences, authorize cutover or inspect receipts.')}</p>}
        <button className={styles.secondaryButton} disabled={busy} onClick={()=>{loadLocal(true);setReload(v=>v+1);}}>{L('查看已保存的本地方案','Load saved selections')}</button>
        {localLoaded&&!loading&&!items.some(t=>t.route==='local')&&<p>{L('暂无选择','No selections yet')}</p>}
        {items.filter(t=>t.route==='local').map(t=><p key={t.id}><button className={styles.secondaryButton} onClick={()=>void run(async()=>publish(await reportRequest<OptimizationTask>('/optimization/'+encodeURIComponent(t.id),token)))}>{t.name} · {new Date(t.createdAt).toLocaleString()} · {stateLabel(t.state)}</button></p>)}
        <button className={styles.secondaryButton} onClick={()=>setRoute('cloud')}>{L('查看云端研究记录','View cloud research records')}</button>
      </section></div>
    </section>}
    {error!==null&&<div className={styles.notice} role="alert">{errorLabel(error.value)} <button className={styles.secondaryButton} onClick={()=>{setError(null);setReload(v=>v+1);}}>{L('刷新','Refresh')}</button></div>}
    {route==='cloud'&&!selected&&<section className={`${styles.panel} ${styles.tablePanel}`}> {loading&&!error&&<p role="status">{L('正在读取任务…','Loading tasks…')}</p>}
      {batch.length>0&&<p role="status">{L('已创建','Created')} {batch.length} · {batch.map(t=><a key={t.id} href={taskUrl(t.id,'assessment')}>{t.name} </a>)}</p>}
      <div className={styles.optimizationFilters}><label>{L('搜索任务','Search tasks')}<input className={styles.searchInput} type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder={L('策略名称或研究目标','Strategy name or research objective')}/></label><label>{L('筛选状态','Filter status')}<select value={stateFilter} onChange={e=>setStateFilter(e.target.value)}><option value="all">{L('全部状态','All states')}</option>{[...new Set(items.map(task=>task.state))].map(state=><option key={state} value={state}>{stateLabel(state)}</option>)}</select></label></div><div className={styles.optimizationTable}><table className={styles.table}><thead><tr><th>{L('策略','Strategy')}</th><th>{L('评估范围','Assessment period')}</th><th>{L('实际净 PnL','Actual net PnL')}</th><th>{L('研究目标','Research objective')}</th><th>{L('状态','Status')}</th><th/></tr></thead><tbody>{visibleItems.map(task=><tr key={task.id}><td><strong><a href={taskUrl(task.id,initialPhase(task))}>{task.name}</a></strong><small>{optimizationQuality(task.evidence.ledger.quality.status,zh)} · {task.tradeCounts?.completed??task.evidence.ledger.metrics.tradeCount} {L('笔完整交易','complete trades')}</small></td><td>{task.evidence.scope.from.slice(0,10)} — {task.evidence.scope.toExclusive.slice(0,10)}<small>{L('结束日期不含当日','End date exclusive')}</small></td><td>{money(task.evidence.ledger.metrics.netRealizedPnl,task.evidence.ledger.metrics.currency)}</td><td>{task.plan?.objective??L('待制定','Not planned')}<small>{task.plan?axisLabel(task.plan.axis):''}</small></td><td>{stateLabel(task.state,task.forward?.state,task.forward?.verdict?.status)}{task.decision&&<small>{task.decision.outcome==='NEEDS_MORE_EVIDENCE'?L('需要更多证据','More evidence needed'):task.decision.outcome}</small>}</td><td><button className={styles.secondaryButton} onClick={()=>void run(async()=>{resetPlanForm();publish(await reportRequest<OptimizationTask>(`/optimization/${encodeURIComponent(task.id)}`,token));})}>{L('查看任务','View task')}</button></td></tr>)}</tbody></table></div>{!loading&&!error&&!visibleItems.length&&<div className={styles.empty}>{items.some(t=>t.route!=='local')?L('没有匹配任务，请调整搜索或筛选。','No matching tasks. Adjust your search or filter.'):L('尚无优化任务','No optimization tasks')}</div>}</section>}
    <Modal dialogClassName={styles.optimizationDialog} open={creating} onClose={()=>setCreating(false)} title={L('评估策略','Assess strategies')} size="lg">
      <div className={styles.form}>
        {!previews.length?<><p>{interval.start} — {interval.end} · {L('结束日不含','End exclusive')}</p><p className={styles.muted}>{L('基于当前报表周期冻结成交与配置证据。','Freeze trade and configuration evidence for the current report period.')}</p><div className={styles.optimizationActions}><button className={styles.secondaryButton} disabled={busy} onClick={()=>setChosen(strategies.map(strategy=>strategy.packageId))}>{L('全选','Select all')}</button><button className={styles.secondaryButton} disabled={busy} onClick={()=>setChosen([])}>{L('清空','Clear')}</button><span>{L(`已选 ${chosen.length} 项`,`${chosen.length} selected`)}</span></div><div className={styles.strategyChoices}>{strategies.map(s=><label key={s.packageId}><input type="checkbox" checked={chosen.includes(s.packageId)} disabled={busy} onChange={e=>setChosen(current=>e.target.checked?[...current,s.packageId]:current.filter(id=>id!==s.packageId))}/>{s.name}</label>)}</div><div className={styles.optimizationActions}><button disabled={busy||!chosen.length} className={styles.primary} onClick={preview}>{busy?L('读取证据…','Reading evidence…')+(chosen.length>1?' '+progress:''):L('预览评估','Preview assessment')}</button></div></>:<><p>{interval.start} — {interval.end} · {L('结束日不含','End exclusive')} · {previews.length} {L('项','selected')}</p>
          <div className={styles.tablePanel}><table className={styles.table}><thead><tr>{[['策略','Strategy'],['净 PnL','Net PnL'],['已实现','Realized trades'],['完整平仓','Complete trades'],['匹配','Matched executions'],['排除','Excluded'],['质量','Data quality'],['证据截止','As of']].map(([z,e])=><th key={z}>{L(z,e)}</th>)}</tr></thead>
          <tbody>{previews.map(p=>{const {metrics:m,reportingScope:r,quality:q}=p.evidence.ledger;return <tr key={p.id}><td>{p.evidence.configurations?.[0]?<a href={strategyUrl(p.evidence.configurations[0].deploymentId)} target="_blank" rel="noreferrer">{p.name}</a>:p.name}</td><td>{money(m.netRealizedPnl,m.currency)}</td><td>{p.tradeCounts?.realized??m.realizedTradeCount??'—'}</td><td>{p.tradeCounts?.completed??m.completedTradeCount??m.tradeCount}</td><td>{r?.matchedExecutionCount??m.fillCount??'—'}</td><td>{r?.excludedExecutionCount??'—'}</td><td>{optimizationQuality(q.status,zh)}</td><td>{p.evidence.scope?.asOf?new Date(p.evidence.scope.asOf).toLocaleString():'—'}</td></tr>})}</tbody></table></div>
          {batch.length>0&&<p role="status">{L('已保存','Saved')} · {batch.map(t=><a key={t.id} href={taskUrl(t.id,'assessment')}>{t.name} </a>)}</p>}
          <button className={styles.secondaryButton} disabled={busy||!previews.some(p=>p.evidence.ledger.reportingScope?.hasMatchedTrades)} onClick={()=>setPreviews(previews.filter(p=>p.evidence.ledger.reportingScope?.hasMatchedTrades))}>{L('仅保留有匹配成交的策略','Keep matched strategies only')}</button>
          <p className={styles.muted}>{L('发生已实现成交即计一次交易，包括部分平仓；同一轮次分批成交不重复计数。完整平仓轮次另列。部分匹配状态仅统计已匹配成交。','A realized allocation counts as one trade, including partial exits. Split fills in the same cycle count once. Fully closed cycles are shown separately. Matched subset status reports matched executions only.')}</p><div className={styles.optimizationActions}><button className={styles.secondaryButton} disabled={busy} onClick={()=>{setPreviews([]);if(batch.length)setChosen(previews.map(p=>p.packageId));}}>{L('重新选择策略','Select strategies again')}</button><button disabled={busy} className={styles.primary} onClick={commitAssessment}>{busy?L('保存中…','Saving…'):L('创建评估任务','Create assessment task')+(previews.length>1?' × '+previews.length:'')}</button></div></>}
        {error!==null&&<p role="alert">{errorLabel(error.value)}</p>}
      </div>
    </Modal>
    {selected&&!creating&&<section className={styles.optimizationDetail} role="region" aria-label={selected.name}>
      <div className={styles.toolbar}><button className={styles.secondaryButton} disabled={busy} onClick={()=>{setSelected(null);if(selected.route==='local')loadLocal(true);locate(selected.route??'cloud');}}>{L('← 返回优化任务','← Back to optimization tasks')}</button><strong>{stateLabel(selected.state,selected.forward?.state,selected.forward?.verdict?.status)}</strong></div>
      <h2>{selected.evidence.configurations.length===1?<a href={strategyUrl(selected.evidence.configurations[0].deploymentId)} target="_blank" rel="noreferrer">{selected.name}</a>:selected.name}</h2>
      {selected.evidence.configurations.length>1&&<div className={styles.toolbar}>{selected.evidence.configurations.map((d,i)=><a key={d.deploymentId} href={strategyUrl(d.deploymentId)} target="_blank" rel="noreferrer">{selected.name} · {selected.versionLabels?.[d.versionId]??L('部署','Deployment')+' '+(i+1)}</a>)}</div>}
      {selected.route==='local'?<OptimizationLifecycle phase="decision" key={selected.id} task={selected} busy={busy} command={command} run={run} onReview={id=>void run(async()=>publish(await reportRequest<OptimizationTask>('/optimization/'+encodeURIComponent(id),token)))}/>:<><p className={styles.muted}>{L('评估区间','Assessment period')} {selected.evidence.scope.from.slice(0,10)} — {selected.evidence.scope.toExclusive.slice(0,10)} · {L('结束日期不含当日','End date exclusive')}</p>{selected.evidence.scope.asOf&&<p>{L('证据截止','Evidence through')} · {new Date(selected.evidence.scope.asOf).toLocaleString()}</p>}
      <div className={styles.optimizationWorkspace}>
      <nav className={styles.optimizationSteps} aria-label={L('研究阶段','Research stages')}>{phaseNames.map(([key,z,e],index)=><button key={key} aria-current={phase===key?'step':undefined} onClick={()=>{setPhase(key);locate('cloud',selected.id,key);}}><span>{index+1}</span>{L(z,e)}</button>)}<p className={styles.muted}>{L('浏览阶段不会启动研究或改变资格。数据来自当前已保存的任务。','Browsing stages starts no research and changes no qualification. Data comes from the saved task.')}</p></nav>
      <div className={styles.optimizationMain}>
        <section hidden={phase!=='assessment'&&phase!=='plan'} className={styles.panel}><h3>{L('冻结的成交事实','Frozen trade facts')}</h3><dl className={styles.optimizationFacts}><div><dt>{L('已实现净 PnL','Realized net PnL')}</dt><dd>{money(selected.evidence.ledger.metrics.netRealizedPnl,selected.evidence.ledger.metrics.currency)}</dd></div><div><dt>{L('已实现交易次数','Realized trades')}</dt><dd>{selected.tradeCounts?.realized??selected.evidence.ledger.metrics.realizedTradeCount??'—'}</dd></div><div><dt>{L('完整平仓轮次','Complete trades')}</dt><dd>{selected.tradeCounts?.completed??selected.evidence.ledger.metrics.completedTradeCount??selected.evidence.ledger.metrics.tradeCount}</dd></div><div><dt>{L('已匹配成交记录','Matched executions')}</dt><dd>{selected.evidence.ledger.reportingScope?.matchedExecutionCount??selected.evidence.ledger.metrics.fillCount??'—'}</dd></div><div><dt>{L('数据质量','Data quality')}</dt><dd>{optimizationQuality(selected.evidence.ledger.quality.status,zh)}</dd></div><div><dt>{L('部署配置数','Deployments')}</dt><dd>{selected.evidence.configurations.length}</dd></div></dl><p className={styles.muted}>{L('已实现交易次数：本区间发生已实现成交的每个交易轮次计 1 次，部分平仓也计入，同轮次拆分成交不重复。完整平仓轮次另列；胜率仍以完整平仓轮次为分母。部分匹配状态排除未匹配部分。','Realized trades counts each cycle with a realized allocation in this period once, including partial exits and deduplicating split fills. Fully closed cycles are shown separately and remain the denominator for win rate. Matched subset reports exclude unmatched executions.')}</p></section>
        <section hidden={phase!=='assessment'} className={styles.panel}><h3>{L('评估范围与质量','Assessment scope and quality')}</h3><dl className={styles.optimizationFacts}><div><dt>{L('开始日期','Start date')}</dt><dd>{selected.evidence.scope.from.slice(0,10)}</dd></div><div><dt>{L('结束日期（不含当日）','End date (exclusive)')}</dt><dd>{selected.evidence.scope.toExclusive.slice(0,10)}</dd></div><div><dt>{L('币种','Currency')}</dt><dd>{selected.evidence.ledger.metrics.currency}</dd></div><div><dt>{L('已记录费用','Recorded fees')}</dt><dd>{money(selected.evidence.ledger.metrics.fees,selected.evidence.ledger.metrics.currency)}</dd></div></dl><p className={styles.muted}>{L('这里只展示该任务冻结的成交与配置证据，不把历史成交评估等同于未来收益或候选验收。','Only the trade and configuration evidence frozen for this task is shown. Historical trade assessment proves neither future returns nor candidate qualification.')}</p><div className={styles.optimizationActions}><button className={styles.secondaryButton} onClick={()=>{setPhase('plan');locate('cloud',selected.id,'plan');}}>{L('查看研究计划','View research plan')}</button></div></section>
        <div hidden={phase!=='plan'} className={styles.optimizationPlanLayout}><div>
        {!selected.plan&&selected.state==='ASSESSMENT_READY'&&<section className={styles.panel}><h3>{L('制定研究计划','Create research plan')}</h3><p>{L('先编辑并保存计划，再由已授权 Agent 启动和关联 Studio 研究。','Edit and save a plan, then have an authorized agent start and link Studio research.')}</p><button className={styles.secondaryButton} onClick={()=>editPlan(selected)}>{L('编辑研究计划','Edit research plan')}</button><Modal dialogClassName={styles.optimizationDialog} open={planOpen&&phase==='plan'} onClose={()=>setPlanOpen(false)} title={L('编辑研究计划','Edit research plan')} size="lg"><form className={styles.form} noValidate onSubmit={submitPlan}><h3>{L('制定研究计划','Create research plan')}</h3>
          <p className={styles.muted}>{L('目标与停止条件是供后续研究参考的文字，不会自动监控或执行。保存后计划不可修改，请先核对并按实际策略编辑。','The objective and stop condition are notes for future research; they are not automatically monitored or executed. The plan cannot be edited after saving, so review and adapt it to your strategy first.')}</p>
          <fieldset className={styles.planPresets}><legend>{L('计划预设','Plan presets')}</legend><p className={styles.muted}>{L('选择预设仅替换目标和停止条件，不会更改研究方向或数值；选择后仍可编辑。','Choosing a preset replaces only the objective and stop condition. It does not change the research direction or numeric values. You can edit the text afterward.')}</p><div className={styles.planPresetButtons}>{planPresets.map((preset,index)=><button type="button" className={styles.secondaryButton} key={preset.axis} disabled={busy} aria-pressed={objectivePreset===index&&stopPreset===index} aria-label={L(`${preset.label[0]}预设`,`${preset.label[1]} preset`)} onClick={()=>{setObjectivePreset(index);setStopPreset(index);setPlanAttempted(false);}}>{preset.label[zh?0:1]}</button>)}</div></fieldset>
          <label><span>{L('优化目标','Research objective')} <span aria-hidden="true" className={styles.requiredMark}>*</span></span><textarea ref={objectiveRef} disabled={busy} aria-label={L('优化目标','Research objective')} aria-required="true" aria-invalid={planAttempted&&!objectiveValid} aria-describedby={planAttempted&&!objectiveValid?planErrorId:undefined} value={effectiveObjective} onChange={e=>{setObjective(e.target.value);setObjectivePreset(null);}}/></label>
          <fieldset disabled={busy} role="radiogroup" aria-label={L('研究方向','Research direction')} aria-required="true" className={styles.planPresets}><legend>{L('研究方向','Research direction')} <span aria-hidden="true" className={styles.requiredMark}>*</span></legend><div className={styles.planPresetButtons}>{Object.entries(axisLabels).map(([value,label])=><button type="button" value={value} role="radio" aria-checked={axis===value} className={styles.secondaryButton} disabled={busy} key={value} onClick={()=>setAxis(value)}>{label[zh?0:1]}</button>)}</div></fieldset>
          <p className={styles.muted}>{L('以下原有默认值可修改：容忍值 0 表示候选净增量不得低于零；复评间隔为 1 个月；候选上限留空表示不限。这些值会保存到计划中，请结合策略核对。','The existing defaults can be changed: tolerance 0 means the candidate net increment must not be below zero; the review interval is one month; a blank candidate limit means no limit. These values are saved with the plan, so review them for your strategy.')}</p>
          <div className={styles.planFields}><label><span>{L('净经济性容忍值','Economic tolerance')} <span aria-hidden="true" className={styles.requiredMark}>*</span></span><input aria-label={L('净经济性容忍值','Economic tolerance')} aria-required="true" ref={toleranceRef} disabled={busy} aria-invalid={planAttempted&&!toleranceValid} aria-describedby={planAttempted&&!toleranceValid?planErrorId:undefined} type="number" min="0" step="any" value={tolerance} onChange={e=>setTolerance(e.target.value)}/></label><label><span>{L('复评间隔（月）','Review interval (months)')} <span aria-hidden="true" className={styles.requiredMark}>*</span></span><input aria-label={L('复评间隔（月）','Review interval (months)')} aria-required="true" ref={monthsRef} disabled={busy} aria-invalid={planAttempted&&!monthsValid} aria-describedby={planAttempted&&!monthsValid?planErrorId:undefined} type="number" min="1" max="120" value={months} onChange={e=>setMonths(e.target.value)}/></label><label>{L('候选上限（留空不限）','Candidate limit (leave blank for no limit)')}<input ref={limitRef} disabled={busy} aria-invalid={planAttempted&&!limitValid} aria-describedby={planAttempted&&!limitValid?planErrorId:undefined} type="number" min="1" value={limit} onChange={e=>setLimit(e.target.value)}/></label></div>
          <label><span>{L('停止条件','Stop condition')} <span aria-hidden="true" className={styles.requiredMark}>*</span></span><textarea ref={stopRef} disabled={busy} aria-label={L('停止条件','Stop condition')} aria-required="true" aria-invalid={planAttempted&&!stopValid} aria-describedby={planAttempted&&!stopValid?planErrorId:undefined} value={effectiveStop} onChange={e=>{setStop(e.target.value);setStopPreset(null);}}/></label>
          {planAttempted&&!validPlan&&!planValidationOpen&&<div id={planErrorId} className={styles.notice}>{(!objectiveValid||!stopValid)&&<p>{L('请填写目标和停止条件，各不超过 4000 字。','Enter an objective and stop condition, each no more than 4,000 characters.')}</p>}{(!toleranceValid||!monthsValid||!limitValid)&&<p>{L('请检查数值：容忍值不得小于 0，复评间隔为 1–120 个月，候选上限为空或正整数。','Check the values: tolerance must be nonnegative, review interval must be 1–120 months, and the candidate limit must be blank or a positive integer.')}</p>}</div>}
          <Modal dialogClassName={styles.optimizationDialog} open={planValidationOpen} onClose={()=>setPlanValidationOpen(false)} title={L('检查研究计划','Check research plan')} size="md"><div id={planErrorId} role="alert">{(!objectiveValid||!stopValid)&&<p>{L('请填写目标和停止条件，各不超过 4000 字。','Enter an objective and stop condition, each no more than 4,000 characters.')}</p>}{(!toleranceValid||!monthsValid||!limitValid)&&<p>{L('请检查数值：容忍值不得小于 0，复评间隔为 1–120 个月，候选上限为空或正整数。','Check the values: tolerance must be nonnegative, review interval must be 1–120 months, and the candidate limit must be blank or a positive integer.')}</p>}</div><div className={styles.optimizationActions}><button type="button" className={styles.primary} onClick={()=>setPlanValidationOpen(false)}>{L('返回修改','Return to edit')}</button></div></Modal>
          <p>{L('保存前核对','Review before saving')} · {axisLabel(axis)} · {L('容差（账户币种）','Tolerance (account currency)')} {tolerance} · {L('候选','Candidates')} {limit||L('不限','Unlimited')} · {months} {L('个月',months==='1'?'month':'months')}</p>
          <div className={styles.optimizationActions}><button type="submit" className={styles.primary} disabled={busy}>{L('保存研究计划','Save research plan')}</button></div>
        </form>{error!==null&&<p role="alert">{errorLabel(error.value)}</p>}</Modal></section>}
        {selected.plan&&<section className={styles.panel}><h3>{selected.plan.objective}</h3>
          {selected.state==='WAITING_AGENT'&&!selected.audit&&!selected.studyId&&<button className={styles.secondaryButton} disabled={busy} onClick={()=>void run(async()=>publish(await reportRequest<OptimizationTask>('/optimization/'+encodeURIComponent(selected.id)+'/revision',token,undefined,{})))}>{L('派生新计划（保留原记录，不启动）','Open a new plan revision without starting research')}</button>}<dl><dt>{L('方向','Direction')}</dt><dd>{axisLabel(selected.plan.axis)}</dd><dt>{L('净经济性容忍值','Economic tolerance')}</dt><dd>{selected.plan.economicTolerance}</dd><dt>{L('候选上限','Candidate limit')}</dt><dd>{selected.plan.maxCandidates??L('不限','Unlimited')}</dd><dt>{L('复评间隔','Review interval')}</dt><dd>{selected.plan.reviewMonths} {L('个月',selected.plan.reviewMonths===1?'month':'months')}</dd><dt>{L('停止条件','Stop condition')}</dt><dd>{selected.plan.stopCondition}</dd></dl>{!selected.audit&&!selected.studyId&&<p className={styles.muted}>{L('计划保存成功。研究尚未启动，暂无研究结果。本页保存的是研究交接计划；需由已授权 Agent 在 Studio 启动研究并关联记录。','Plan saved successfully. Research has not started and no research results exist yet. This page saves a handoff plan; an authorized agent must start research in Studio and link its record.')}</p>}</section>}
        </div><aside className={styles.panel}><h3>{L('提交后会发生什么','What happens after saving')}</h3><p className={styles.muted}>{L('保存当前研究目标与停止条件，等待后续研究。页面只显示后端返回的进度和结果。','Save the current research objective and stop condition for further research. This page shows only progress and results returned by the service.')}</p><ul className={styles.muted}><li>{L('保存不会自动开始研究。','Saving does not automatically start research.')}</li><li>{L('云账户、会员权限和研究授权须分别验证。','Cloud account, membership and research authorization require separate verification.')}</li><li>{L('云候选仍须独立验证与前向验收。','Cloud candidates still require independent and forward validation.')}</li><li>{L('不会自动应用到交易配置。','No configuration is applied automatically.')}</li></ul></aside></div>
        <div hidden={phase!=='research'}>
        {selected.plan&&!selected.studyId&&['WAITING_AGENT','AUDIT_BOUND','AUDIT_DRAFT','AUDIT_STARTED'].includes(selected.state)&&<AuditActions key={selected.id} task={selected} {...{L,token,busy,run,command}}/>}
        {!selected.studyId&&!selected.audit&&<section className={styles.panel}><h3>{selected.pendingNative||selected.loopIntent?L('研究启动状态待确认','Research start is not yet confirmed'):L('研究尚未开始','Research has not started')}</h3><p>{selected.pendingNative||selected.loopIntent?L('后台操作已受理，但尚未确认研究是否启动。请等待并刷新任务状态；当前不能判定成功或失败。','A background operation was accepted, but research startup has not been confirmed. Wait and refresh the task state; success or failure is not yet known.'):selected.plan?L('研究未启动。计划已保存成功，但尚未关联 Studio 研究，暂无研究结果。请由已授权 Agent 启动研究并将记录关联到本任务。','Research has not started. The plan was saved successfully, but no Studio research is linked and no research results exist. Create or link an Audit below.'):L('尚未保存研究计划。可先查看成交评估并制定计划。','No research plan has been saved. Review the assessment and prepare a plan first.')}</p><button className={styles.secondaryButton} onClick={()=>{setPhase('plan');locate('cloud',selected.id,'plan');}}>{L('查看研究计划','View research plan')}</button></section>}
        {selected.pendingNative&&<div className={styles.notice}>{L('一项后台操作的结果待核对，原有记录已保留。','A background action awaits reconciliation. Existing records are retained.')}</div>}
        {selected.studyId&&<section className={styles.panel}><div className={styles.toolbar}><h3>{L('研究状态','Research status')}</h3><button className={styles.secondaryButton} disabled={busy} onClick={()=>{if(phase==='research')void run(async()=>publish(await reportRequest<OptimizationTask>(`/optimization/${encodeURIComponent(selected.id)}?reconcile=true`,token)));}}>{L('同步研究状态','Refresh research status')}</button></div><dl><dt>{L('研究状态','Research status')}</dt><dd>{typeof nativeStudy.state==='string'?optimizationNativeState(nativeStudy.state,zh):L('研究已关联，尚未读取运行状态。请点击“同步研究状态”。','Research is linked; its run state has not been read. Select Refresh research status.')}</dd><dt>{L('执行就绪','Execution readiness')}</dt><dd>{native.executionReady===true?L('已就绪','Ready'):native.executionReady===false?L('尚未就绪','Not ready'):L('状态待核对','Status unavailable')}</dd></dl>{native.blockedReason&&native.executionReady!==true?<p className={styles.muted}>{optimizationReason(native.blockedReason,zh)}</p>:null}</section>}
        </div>
        {phase==='comparison'&&!selected.candidate&&(selected.audit||selected.studyId)&&<CandidatePicker key={selected.id} task={selected} {...{L,token,busy,run,command}}/>}
        <OptimizationLifecycle phase={phase} key={selected.id} task={selected} busy={busy} command={command} run={run} onReview={id=>void run(async()=>publish(await reportRequest<OptimizationTask>(`/optimization/${encodeURIComponent(id)}`,token)))}/>
        <div hidden={phase!=='research'}>
        {Boolean(selected.timeline?.length)&&<details><summary>{L('研究记录','Research history')}（{selected.timeline?.length}）</summary><ol className={styles.timeline}>{[...(selected.timeline??[])].reverse().map((e,i)=><li key={i}><strong>{optimizationEvent(e.event,zh)}</strong>{typeof e.at==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(e.at)&&Number.isFinite(Date.parse(e.at))&&<small>{new Date(e.at).toLocaleString()}</small>}{e.event==='operation_failed'&&<small>{optimizationEventReason(e.result,e.details,zh)}</small>}</li>)}</ol></details>}
        </div>
        <div hidden={phase!=='decision'}>
        {selected.decision&&<section className={styles.notice}><strong>{selected.decision.outcome==='KEEP'?L('保持配置','Keep configuration'):selected.decision.outcome==='REJECT'?L('不采纳','Reject'):selected.decision.outcome==='NEEDS_MORE_EVIDENCE'?L('需要更多证据','More evidence needed'):L('状态待核对','Status unavailable')}</strong><p>{selected.decision.rationale}</p></section>}
        {decisionAllowed&&<section className={styles.panel}><button className={styles.primary} onClick={()=>setDecisionOpen(true)}>{L('记录决策','Record decision')}</button><Modal dialogClassName={styles.optimizationDialog} open={decisionOpen&&phase==='decision'} onClose={()=>setDecisionOpen(false)} title={L('记录决策','Record decision')} size="lg"><form className={styles.form} noValidate onSubmit={submitDecision}><h3>{L('记录决策','Record decision')}</h3>
          <p className={styles.muted}>{L('保持配置或不采纳会结束此任务跟进；若有前向验证，其记录会被标记为停止。已接纳的原生任务不保证停止。这些决定不会自动应用或回滚配置。补充证据只记录决策，不会自动启动研究。','Keep configuration or Reject ends follow-up for this task; any forward validation record is marked stopped. Previously accepted native tasks are not guaranteed to stop. These decisions do not automatically apply or roll back a configuration. Gather more evidence only records the decision; it does not start research automatically.')}</p>
          <fieldset role="radiogroup" aria-required="true" className={styles.decisionChoices} aria-invalid={decisionAttempted&&!decisionSelected} aria-describedby={decisionAttempted&&!decisionSelected?decisionErrorId:undefined}><legend>{L('选择决策','Choose a decision')} <span aria-hidden="true" className={styles.requiredMark}>*</span></legend>{[['KEEP',L('保持配置','Keep configuration')],['REJECT',L('不采纳','Reject')],['NEEDS_MORE_EVIDENCE',L('补充证据','Gather more evidence')]].map(([outcome,label],index)=><label key={outcome}><input ref={index===0?firstDecisionRef:undefined} type="radio" name="optimization-decision" value={outcome} checked={decisionOutcome===outcome} disabled={busy} onChange={()=>setDecisionOutcome(outcome)}/>{label}</label>)}</fieldset>
          <fieldset className={styles.planPresets}><legend>{L('说明模板','Rationale templates')}</legend><p className={styles.muted}>{L('选择模板会替换当前说明；模板仅提供通用文字，不选择决策或核实事实。请按实际情况编辑。','Choosing a template replaces the current rationale. Templates provide general wording only; they do not choose a decision or verify facts. Edit the text to fit your situation.')}</p><div className={styles.planPresetButtons}>{rationalePresets.map((preset,index)=><button type="button" className={styles.secondaryButton} key={preset.label[1]} disabled={busy} onClick={()=>{setReasonPreset(index);setDecisionAttempted(false);}}>{preset.label[zh?0:1]}</button>)}</div></fieldset>
          <label><span>{L('决策说明','Decision rationale')} <span aria-hidden="true" className={styles.requiredMark}>*</span></span><textarea ref={reasonRef} disabled={busy} aria-label={L('决策说明','Decision rationale')} aria-required="true" aria-invalid={decisionAttempted&&!reasonValid} aria-describedby={decisionAttempted&&!reasonValid?decisionErrorId:undefined} value={effectiveReason} onChange={e=>{setReason(e.target.value);setReasonPreset(null);}}/></label>
          {decisionAttempted&&!decisionValid&&!decisionValidationOpen&&<div id={decisionErrorId} className={styles.notice}>{!decisionSelected&&<p>{L('请选择一项决策。','Choose a decision.')}</p>}{!reasonValid&&<p>{L('请填写决策说明，不超过 4000 字。','Enter a decision rationale of no more than 4,000 characters.')}</p>}</div>}
          <Modal dialogClassName={styles.optimizationDialog} open={decisionValidationOpen} onClose={()=>setDecisionValidationOpen(false)} title={L('检查决策','Check decision')} size="md"><div id={decisionErrorId} role="alert">{!decisionSelected&&<p>{L('请选择一项决策。','Choose a decision.')}</p>}{!reasonValid&&<p>{L('请填写决策说明，不超过 4000 字。','Enter a decision rationale of no more than 4,000 characters.')}</p>}</div><div className={styles.optimizationActions}><button type="button" className={styles.primary} onClick={()=>setDecisionValidationOpen(false)}>{L('返回修改','Return to edit')}</button></div></Modal>
          <div className={styles.optimizationActions}><button type="submit" className={styles.primary} disabled={busy}>{L('记录决策','Record decision')}</button></div>
        </form></Modal></section>}
        </div>
        <div hidden={phase!=='research'} className={styles.optimizationActions}>{selected.studyId&&!['KEEP','REJECT'].includes(selected.state)&&<button className={styles.secondaryButton} disabled={busy||Boolean(selected.pendingNative)} onClick={()=>{if(phase==='research')void run(async()=>{await command(selected,selected.state==='CANCELLED'?'resume':'cancel');});}}>{selected.state==='CANCELLED'?L('恢复跟进','Resume follow-up'):L('停止跟进','Stop follow-up')}</button>}</div>
        {error!==null&&<div role="alert" className={styles.notice}>{errorLabel(error.value)}</div>}
      </div></div></>}
    </section>}
  </div>;
}

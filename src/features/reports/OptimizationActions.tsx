import {useState,useRef} from 'react';
import Modal from '@components/modals/Modal';
import {reportRequest, type OptimizationTask as Task} from './reportsApi';
import styles from './Reports.module.css';

type L=(zh:string,en:string)=>string;
type Controls={L:L;token:string;busy:boolean;run:(fn:()=>Promise<void>)=>Promise<void>};
type Detail=Controls & {task:Task; command:(task:Task,name:string,body?:Record<string,unknown>)=>Promise<Task>};
type Installed={deploymentId:number;deploymentVersion:number;name:string;versionId:number;status:string;versions:{id:number;label:string}[]};
type Project={projectId:string;title:string;status:string};
type AuditStatus={activeReplay?:{title:string;branchId:string;samePlan:boolean;run?:{runId:string};progress?:AuditStatus['progress']};progress?:{stageKey?:string;status?:string;gate?:string;reason?:string};branches?:{title:string;branchId:string;status:string}[];status:string;title:string;plan?:{planRevisionId:string;contentHash:string;status:string};run?:{runId:string;status:string}};
export const strategyUrl=(id:number)=>'/strategies?deploymentId='+encodeURIComponent(id);
const auditUrl=(id:string)=>'https://ati-studio.broyustudio.com/audits/'+encodeURIComponent(id);
const cleanTitle=(name:string)=>name.replace(/\s*·\s*rp-[a-f0-9]{32}$/i,'');
type Candidate={branchId?:string;branchTitle?:string;candidateId?:string;label?:string;configurationHash?:string;status:string};

export function LocalPicker({L,token,busy,run,accept}:{accept:(task:Task)=>void}&Controls){
  const [open,show]=useState(false);
  const [items,setItems]=useState<Installed[]>([]);
  const [deployment,choose]=useState(0),[target,select]=useState(0);
  const [overlays,policy]=useState('retain'),[months,review]=useState('1');
  const receipt=useRef({key:'',requestId:''});
  const current=items.find(d=>d.deploymentId===deployment);
  const load=()=>void run(async()=>{
    const data=await reportRequest<{items:Installed[]}>('/optimization/local/catalog',token);
    setItems(data.items);choose(data.items[0]?.deploymentId??0);select(0);show(true);
  });
  function submit(){
    if(!current||!target)return;
    const body={deploymentId:deployment,deploymentVersion:current.deploymentVersion,versionId:target,overlays,reviewMonths:Number(months)};
    const key=JSON.stringify(body);
    if(receipt.current.key!==key)receipt.current={key,requestId:crypto.randomUUID()};
    show(false);
    void run(async()=>{
      const task=await reportRequest<Task>('/optimization/local/select',token,undefined,{...body,requestId:receipt.current.requestId});
      receipt.current={key:'',requestId:''};accept(task);
    });
  }
  return <>
    <p>{L('从同一策略的已安装版本选择，下一步核对实际差异。无需云端资格。','Select an installed version of the same strategy, then review effective changes. No cloud qualification required.')}</p>
    <button className={styles.primary} disabled={busy} onClick={load}>{L('选择本地方案','Choose installed version')}</button>
    <Modal dialogClassName={styles.optimizationDialog} open={open} onClose={()=>show(false)} title={L('本地方案','Installed solutions')} size="lg">
      {!current?<p>{L('未找到部署，请先在策略管理创建部署。','No deployments. Create one in Strategies first.')}</p>:<>
      <div className={styles.planFields}>
        <label>{L('待修改部署','Deployment')}<select value={deployment} onChange={e=>{choose(+e.target.value);select(0);}}>{items.map(d=><option key={d.deploymentId} value={d.deploymentId}>{d.name} · {d.versions.find(v=>v.id===d.versionId)?.label??L('当前版本','Current version')} · {d.status}</option>)}</select></label>
        <label>{L('目标版本','Target version')}<select value={target} onChange={e=>select(+e.target.value)}><option value={0}>{L('请选择','Choose version')}</option>{current.versions.map(v=><option key={v.id} value={v.id}>{v.label} {v.id===current.versionId?L('当前','Current'):''}</option>)}</select></label>
        <label>{L('部署覆盖','Deployment overrides')}<select value={overlays} onChange={e=>policy(e.target.value)}><option value="retain">{L('保留当前覆盖','Keep current overrides')}</option><option value="version">{L('恢复版本风险、退出与数量','Reset risk, exits and quantity to version defaults')}</option></select></label>
        <label>{L('首次新交易后复评（月）','Review after first new trade (months)')}<input type="number" min={1} max={120} value={months} onChange={e=>review(e.target.value)}/></label>
      </div>
      <p><a href={strategyUrl(current.deploymentId)} target="_blank" rel="noreferrer">{current.name}</a></p>
      <p>{L('只保存选择，不改变运行配置。保留覆盖可能使版本内设置不生效。','Saves the selection only. Existing overrides can supersede version settings.')}</p>
      <button className={styles.primary} disabled={busy||!target||(target===current.versionId&&overlays==='retain')||!Number.isInteger(+months)||+months<1||+months>120} onClick={submit}>{L('保存并核对','Save for review')}</button></>}
    </Modal>
  </>;
}

export function AuditActions({L,task,token,run,command,busy}:Detail){
  const [dialog,show]=useState(''),[project,choose]=useState(''),[projects,list]=useState<Project[]>([]);
  const [info,setInfo]=useState<AuditStatus>(),[brief,setBrief]=useState('');
  const deployments=task.evidence.configurations;
  const [deploymentId,select]=useState(deployments[0]?.deploymentId);
  const base='/optimization/'+encodeURIComponent(task.id);
  const locked=busy||!!task.loopIntent||!!task.pendingNative||['CANCELLED','KEEP','REJECT'].includes(task.state);
  const invoke=(name:string,body:Record<string,unknown>={})=>{
    show('');void run(async()=>{await command(task,name,body);setInfo(undefined);});
  };
  const a=task.audit;
  const replay=info?.activeReplay;
  const latest=replay?.progress;
  const otherBranches=info?.branches?.filter(b=>b.branchId!==replay?.branchId)??[];
  const link=()=>invoke('link_audit',{deploymentId,...(project?{projectId:project}:{})});
  const title=dialog==='create'?L('新建原生研究','Create Audit'):dialog==='bind'?L('关联已有研究','Link Audit'):dialog==='draft'?L('提交原策略','Submit original strategy'):dialog==='start'?L('建立研究运行','Start Audit run'):L('授权代理交接','Agent handoff');
  return <section className={styles.panel}>
    <h3>{L('ATI策略研究','ATI Strategy Studio')} · Audit</h3>
    <div className={styles.auditSummary}>
    {a&&<>
      <dl className={styles.optimizationFacts}>
        <div><dt>{L('研究项目','Audit')}</dt><dd><a href={auditUrl(a.projectId)} target="_blank" rel="noreferrer">{cleanTitle(info?.title??a.title??task.name)}</a></dd></div>
        <div><dt>{L('研究分支','Branch')}</dt><dd><a href={auditUrl(a.projectId)+'?branchId='+encodeURIComponent(a.branchId)+'&stage=R02'} target="_blank" rel="noreferrer">{a.branchTitle??(a.createdHere?L('基线','Baseline'):L('查看分支','View branch'))}</a></dd></div>
        <div><dt>{L('原生计划','Audit plan')}</dt><dd><a href={auditUrl(a.projectId)+'?branchId='+encodeURIComponent(a.branchId)+'&stage=R03'} target="_blank" rel="noreferrer">{info?.plan?.status==='FROZEN'?L('已冻结','Frozen'):info?.plan?L('草稿','Draft'):a.draftId?L('已提交原策略','Strategy submitted'):L('查看计划','View plan')}</a></dd></div>
        <div><dt>{L('运行状态','Run status')}</dt><dd>{info?.run?<a href={auditUrl(a.projectId)+'?'+new URLSearchParams({branchId:a.branchId,runId:info.run.runId,stage:info.progress?.stageKey??'R04'})} target="_blank" rel="noreferrer">{info.progress?.stageKey} · {(info.progress?.status??info.run.status).replace(/_/g,' ')}</a>:(info?L('未启动','Not started'):L('待同步','Refresh to check'))}</dd></div>
      </dl>
      {info?.progress?.gate&&<p className={styles.notice}>{L('阶段核验','Stage result')} · {info.progress.gate} {info.progress.reason}</p>}
      {replay&&<div className={styles.notice}>
        <strong>{replay.samePlan?L('原计划复验','Original plan replay'):L('其他计划，结果独立','Separate research plan')}</strong>
        {' · '}<a href={auditUrl(a.projectId)+'?'+new URLSearchParams({branchId:replay.branchId,...(replay.run?{runId:replay.run.runId,stage:latest?.stageKey??'R04'}:{})})} target="_blank" rel="noreferrer">{cleanTitle(replay.title)}</a>
        {latest?.stageKey&&<> · {latest.stageKey} · {latest.status?.replace(/_/g,' ')}</>}
        {latest?.gate&&<> · {latest.gate}</>}
        {latest?.gate==='FAIL'&&<p>{L('本阶段未通过，打开复验详情查看原因。未变更部署。','This stage failed. Open the replay for evidence. Deployment unchanged.')}</p>}
      </div>}
      {!!otherBranches.length&&<p>{L('派生分支','Research branches')} · {otherBranches.map(b=><a key={b.branchId} href={auditUrl(a.projectId)+'?branchId='+encodeURIComponent(b.branchId)} target="_blank" rel="noreferrer">{cleanTitle(b.title)} </a>)}</p>}
      <p className={styles.muted}>{info?.run?L('在研究分支查看阶段进度及审批证据。','Open the branch for stage progress and approval evidence.'):L('在研究分支核对数据、费用、候选范围和独立留出。冻结计划后同步状态，再建立运行。','Check data, costs, candidates and holdout in the branch. Refresh after freezing the plan to start a run.')}</p>
    </>}
    <div className={styles.optimizationActions}>
    {!deploymentId?<p>{L('评估中没有部署，无法确定研究基线。','No deployment in this assessment. A baseline cannot be established.')}</p>:
    <button className={styles.secondaryButton} disabled={busy} onClick={()=>void run(async()=>{
      const data=await reportRequest<Record<string,unknown>>(base+'/handoff?deploymentId='+(a?.deploymentId??deploymentId),token);
      setBrief(JSON.stringify({...data,audit:a},null,2));show('brief');
    })}>{L('查看代理交接材料','View agent handoff')}</button>}
    {a?<>
      <button className={styles.secondaryButton} disabled={busy} onClick={()=>void run(async()=>setInfo(await reportRequest<AuditStatus>(base+'/audit',token)))}>{L('同步原生状态','Refresh Audit')}</button>
      {a.createdHere&&!a.draftId&&!info?.plan&&<button className={styles.primary} disabled={locked} onClick={()=>show('draft')}>{L('提交原策略草稿','Save original draft')}</button>}
      {info?.plan?.status==='FROZEN'&&!info.run&&<button className={styles.primary} disabled={locked} onClick={()=>show('start')}>{L('建立研究运行','Start Audit run')}</button>}
    </>:<>
      <button className={styles.primary} disabled={locked||!deploymentId} onClick={()=>{choose('');show('create');}}>{L('新建原生研究','Create Audit')}</button>
      <button className={styles.secondaryButton} disabled={locked||!deploymentId} onClick={()=>void run(async()=>{const data=await reportRequest<{items:Project[]}>('/optimization/studio/catalog',token);list(data.items);choose(data.items[0]?.projectId??'');show('bind');})}>{L('关联已有研究','Link existing Audit')}</button>
    </>}
    </div>
    </div>
    <Modal dialogClassName={styles.optimizationDialog} open={!!dialog} onClose={()=>show('')} title={title} size="lg">
      {dialog==='brief'?<><p>{task.name} · {task.plan?.objective}</p><p>{task.plan?.stopCondition}</p><p className={styles.muted}>{L('复制内容包含完整策略、参数和校验编号，仅供授权研究代理使用。','The copy includes the full strategy, parameters and verification identifiers for the authorized research agent.')}</p><button className={styles.secondaryButton} onClick={()=>void navigator.clipboard.writeText(brief)}>{L('复制交接材料','Copy handoff')}</button></>:
      dialog==='draft'?<><p>{L('将该部署的有效策略图及风险、退出规则发送至已关联的 ATI策略研究，保存 R02 草稿，不启动计算。','Send the effective graph, risk and exit rules to the linked Audit for an R02 draft. No computation starts.')}</p><button className={styles.primary} onClick={()=>invoke('save_audit_draft')}>{L('确认保存草稿','Confirm draft')}</button></>:
      dialog==='start'?<><p>{L('仅在已授权的冻结计划上建立 Run。各阶段仍需独立启动。','Create a run on the authorized frozen plan. Stages require separate starts.')} {task.name}</p><button className={styles.primary} onClick={()=>invoke('start_audit',{planRevisionId:info?.plan?.planRevisionId})}>{L('确认建立运行','Confirm run')}</button></>:
      <><div className={styles.planFields}><label>{L('冻结基线部署','Assessed deployment')}<select value={deploymentId} onChange={e=>select(+e.target.value)}>{deployments.map((d,i)=><option key={d.deploymentId} value={d.deploymentId}>{task.name} · {task.versionLabels?.[d.versionId]??L('部署','Deployment')+' '+(i+1)}</option>)}</select></label>
        {dialog==='bind'&&<label>Audit<select value={project} onChange={e=>choose(e.target.value)}>{projects.map(p=><option key={p.projectId} value={p.projectId}>{cleanTitle(p.title)} · {p.status}</option>)}</select></label>}</div>
        <p>{dialog==='bind'&&!project?L('未找到可关联研究','No available Audit'):L('关联后不可替换。新建会把目标、限制和基线标识发送至当前绑定的 ATI策略研究。此操作不会提交计算或交易。','Binding is permanent. Creation sends the objective, limits and baseline identifiers to the bound Studio workspace. No computation or trades are submitted.')}</p>
        <button className={styles.primary} disabled={locked||!deploymentId||(dialog==='bind'&&!project)} onClick={link}>{L('确认关联','Confirm link')}</button></>}
    </Modal>
  </section>;
}

export function CandidatePicker({L,token,task,busy,run,command}:Detail){
  const [rows,list]=useState<Candidate[]>([]),[open,show]=useState(false);
  const [index,select]=useState(0), [deploymentId,deploy]=useState(task.evidence.configurations[0]?.deploymentId);
  const pick=rows[index];
  const load=()=>void run(async()=>{
    const data=await reportRequest<{items:Candidate[]}>('/optimization/'+encodeURIComponent(task.id)+'/candidates',token);
    list(data.items);select(0);show(true);
  });
  function adopt(){
    show(false);void run(async()=>{
      if(task.audit)await command(task,'adopt_audit',{candidateId:pick.candidateId,branchId:pick.branchId});
      else await command(task,'adopt_candidate',{deploymentId,configurationHash:pick.configurationHash});
    });
  }
  return <>
    <p>{L('读取关联研究的真实候选。仅允许通过最终审批的方案进入同条件对照。','Read candidates from the linked research. Only a candidate with final approval can enter comparison.')}</p>
    <button className={styles.secondaryButton} disabled={busy} onClick={load}>{L('查看研究候选','View research candidates')}</button>
    <Modal dialogClassName={styles.optimizationDialog} open={open} onClose={()=>show(false)} title={L('核验并冻结候选','Verify and freeze candidate')} size="lg">
      {pick?<><div className={styles.planFields}>
        <label>{L('候选及当前状态','Candidate and status')}<select value={index} onChange={e=>select(+e.target.value)}>{rows.map((v,i)=><option key={i} value={i}>{v.branchTitle?cleanTitle(v.branchTitle)+' · ':''}{v.label??L('候选','Candidate')+' '+(i+1)} · {v.status}</option>)}</select></label>
        {!task.audit&&<label>{L('对照部署','Baseline deployment')}<select value={deploymentId} onChange={e=>deploy(+e.target.value)}>{task.evidence.configurations.map((d,i)=><option key={d.deploymentId} value={d.deploymentId}>{task.name} · {task.versionLabels?.[d.versionId]??L('部署','Deployment')+' '+(i+1)}</option>)}</select></label>}
      </div>{task.audit&&<p><a href={auditUrl(task.audit.projectId)+'/compare?branchId='+encodeURIComponent(pick.branchId??task.audit.branchId)} target="_blank" rel="noreferrer">{pick.label??L('查看候选对照','Compare candidates')}</a></p>}<button className={styles.primary} disabled={busy||(!task.audit&&pick.status!=='QUALIFIED')} onClick={adopt}>{L('核验审批并冻结，不应用','Verify approval and freeze without applying')}</button></>:<p>{L('暂无候选。请核对原生研究阶段和最终审批。','No candidates. Check the native research stages and final approval.')}</p>}
    </Modal>
  </>;
}

export function ApplicationPanel({task,L,invoke,locked}:{task:Task;L:L;locked:boolean;invoke:(name:string,body?:Record<string,unknown>)=>void}){
  const p=task.applyPreview, a=task.application;
  const [hash,review]=useState(''),[reason,edit]=useState('');
  const allowed=task.route==='local'||task.forward?.verdict.status==='PASSED';
  const valid=p?.content&&p.rollback===Boolean(a)&&p.expiresAt&&Date.parse(p.expiresAt)>Date.now()&&!a?.rollback;
  return <section className={styles.panel}>
    <h3>{L('配置应用与回滚','Application and rollback')}</h3>
    {task.applicationWaiting&&<p>{L('等待平仓与挂单结束','Waiting for positions and orders to settle')} · {task.applicationWaiting.openPositionCount} / {task.applicationWaiting.pendingOrderCount}</p>}
    {!allowed?<p>{L('尚无配置应用记录。云端候选须通过同条件对照与新行情前向验证。','No configuration application is recorded. Cloud candidates require comparison and a passed forward gate.')}</p>:
    !a?.rollback&&<button className={styles.secondaryButton} disabled={locked} onClick={()=>invoke('preview_apply',{rollback:!!a})}>{a?L('预览回滚','Preview rollback'):L('预览有效配置','Preview effective configuration')}</button>}
    {p&&valid&&<>
      <p><a href={strategyUrl(p.deploymentId!)} target="_blank" rel="noreferrer">{task.name}</a> · {task.versionLabels?.[p.currentVersionId!]??L('当前版本','Current version')} → {task.versionLabels?.[p.targetVersionId!]??L('目标方案','Target configuration')} · {L('有效期至','Expires')} {new Date(p.expiresAt!).toLocaleString()}</p>
      <div className={styles.tablePanel}><table className={styles.table}><thead><tr><th>{L('字段','Field')}</th><th>{L('当前','Current')}</th><th>{L('目标','Target')}</th></tr></thead><tbody>{p.content!.changes.map(c=><tr key={c.path}>{[c.path,JSON.stringify(c.before)??'—',JSON.stringify(c.after)??'—'].map((value,i)=><td key={i} style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxWidth:320}}>{value}</td>)}</tr>)}</tbody></table></div>
      {!p.content!.changes.length&&<p>{L('有效设置相同，仅版本标识变化。','Effective settings are identical. Only version identity changes.')}</p>}
      <button className={styles.secondaryButton} disabled={locked} onClick={()=>{edit('');review(p.previewHash);}}>{L('核对并授权','Review authorization')}</button>
      <Modal dialogClassName={styles.optimizationDialog} open={!!hash&&hash===p.previewHash} title={p.rollback?L('确认回滚','Confirm rollback'):L('确认应用','Confirm application')} onClose={()=>review('')}>
        <p>{L('将修改运行部署，仅在空仓且没有待处理订单时切换。已有订单不会自动撤销。新交易可能采用修改后的规则。','Changes the running deployment only when flat with no pending orders. Orders are not cancelled. New trades may use the changed rules.')}</p>
        <p><a href={strategyUrl(p.deploymentId!)} target="_blank" rel="noreferrer">{task.name}</a></p>
        <label>{L('授权理由','Authorization rationale')}<textarea maxLength={4000} value={reason} onChange={e=>edit(e.target.value)}/></label>
        <button className={styles.primary} disabled={!reason.trim()||locked} onClick={()=>{review('');invoke('apply_configuration',{previewHash:hash,authorization:reason.trim()});}}>{p.rollback?L('授权回滚','Authorize rollback'):L('授权应用','Authorize application')}</button>
      </Modal>
    </>}
    {a?.rollback&&<p>{L('回滚已保存','Rollback saved')} · {task.versionLabels?.[a.versionId!]??task.name}</p>}
    {a?.status==='CONFIGURATION_DRIFT'&&<p role="alert">{L('部署已变更，效果统计已冻结。','Deployment changed. Effect tracking frozen.')}</p>}
  </section>;
}

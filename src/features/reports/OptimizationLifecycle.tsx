import {Fragment,useId,useState} from 'react';
import {useTranslation} from '@i18n';
import {optimizationReason} from './optimizationPresentation';
import type {OptimizationTask} from './reportsApi';
import styles from './Reports.module.css';

export type OptimizationPhase='assessment'|'plan'|'research'|'comparison'|'forward'|'decision';

type Command=(task:OptimizationTask,name:string,body?:Record<string,unknown>)=>Promise<OptimizationTask>;
const phaseOperations:Record<string,OptimizationPhase>={adopt_candidate:'comparison',compare:'comparison',start_forward:'forward',stop_forward:'forward',restart_forward:'forward',refresh_effect:'decision',review_effect:'decision',review_decision:'decision'};
const labels:Record<string,[string,string]>={PASSED:['通过','Passed'],FAILED:['未通过','Failed'],INSUFFICIENT:['证据不足','Insufficient evidence'],RUNNING:['运行中','Running'],WAITING_SESSION:['等待下个交易时段','Waiting for the next trading session'],COMPLETED:['已完成','Completed'],STOPPED:['已停止','Stopped'],GAP:['行情缺口','Market data gap'],ERROR:['错误','Error'],ENGINE_CHANGED:['引擎已变更','Engine changed'],MISSED_BEFORE_PREPARATION:['准备前已开市','Market opened before preparation']};
const decisions:Record<string,[string,string]>={KEEP:['保留配置','Keep configuration'],RESEARCH:['建议进一步研究','Recommend further research'],ROLLBACK:['建议回滚','Recommend rollback']};
const operations:Record<string,[string,string]>={adopt_candidate:['冻结候选','Freeze candidate'],compare:['计算对照','Calculate comparison'],start_forward:['启动前向验证','Start forward validation'],stop_forward:['停止验证','Stop validation'],restart_forward:['重新验证','Restart validation'],preview_apply:['预览配置','Preview configuration'],apply_configuration:['应用配置','Apply configuration'],refresh_effect:['更新效果','Refresh effect'],review_effect:['核对复评证据','Check review evidence'],review_decision:['记录复评决定','Record review decision']};
function translatedLabel(value:string, labels:Record<string,[string,string]>, zh:boolean):string {
  return Object.prototype.hasOwnProperty.call(labels,value)?labels[value][zh?0:1]:zh?'状态待核对':'Status unavailable';
}
// Read only documented business fields. Opaque identities and unknown objects must
// never become display strings or an invented configuration diff.
function record(value:unknown):Record<string,unknown> {
  return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
}
function numberValue(value:unknown):string {
  if(typeof value==='number')return Number.isFinite(value)?String(value):'—';
  return typeof value==='string'&&value.length<=32&&/^-?\d+(?:\.\d+)?$/.test(value)?value:'—';
}
function dateValue(value:unknown):string {
  return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)&&Number.isFinite(Date.parse(value))?value:'—';
}
function symbolValue(value:unknown):string {
  return typeof value==='string'&&value.length<=24&&/^[A-Za-z0-9][A-Za-z0-9. /:-]*$/.test(value)?value:'—';
}
export default function OptimizationLifecycle({task,busy,command,run,onReview,phase}:{task:OptimizationTask;busy:boolean;command:Command;run:(a:()=>Promise<void>)=>Promise<void>;onReview:(id:string)=>void;phase?:OptimizationPhase}) {
  const {i18n}=useTranslation();
  const zh=(i18n.resolvedLanguage??i18n.language).toLowerCase().startsWith('zh');
  const L=(z:string,e:string)=>zh?z:e;
  const [baselinePolicy,setBaselinePolicy]=useState('STUDY_C0');
  const [forwardAttempted,setForwardAttempted]=useState(false);
  const forwardValidationId=useId();
  const [hash,setHash]=useState(''),[deployment,setDeployment]=useState(String(task.evidence.configurations[0]?.deploymentId??''));
  const [sessions,setSessions]=useState(''),[trades,setTrades]=useState(''),[pnl,setPnl]=useState(''),[drawdown,setDrawdown]=useState(''),[authorization,setAuthorization]=useState(''),[reviewReason,setReviewReason]=useState('');
  const invoke=(name:string,body:Record<string,unknown>={}):void=>{
    // Hidden sections remain mounted, but stale/programmatic events must not
    // dispatch another phase's actions or revive the legacy application route.
    if(phase!==undefined&&name!=='abort_operation'&&phaseOperations[name]!==phase)return;
    void run(async()=>{await command(task,name,body);});
  };
  const locked=busy||Boolean(task.loopIntent)||Boolean(task.pendingNative);
  const validSessions=Number.isInteger(Number(sessions))&&Number(sessions)>0&&Number(sessions)<=252;
  const validTrades=Number.isInteger(Number(trades))&&Number(trades)>0;
  const validPnl=pnl.trim()!==''&&Number.isFinite(Number(pnl));
  const validDrawdown=drawdown.trim()!==''&&Number.isFinite(Number(drawdown))&&Number(drawdown)>=0;
  const validForward=validSessions&&validTrades&&validPnl&&validDrawdown;
  const forwardFields=[
    {key:'sessions',label:L('最少交易时段','Minimum trading sessions'),value:sessions,set:setSessions,min:1,max:252,step:1,valid:validSessions,error:L('最少交易时段为必填项，须为 1 至 252 的整数。','Minimum trading sessions is required and must be an integer from 1 to 252.')},
    {key:'trades',label:L('最少完整交易','Minimum complete trades'),value:trades,set:setTrades,min:1,max:undefined,step:1,valid:validTrades,error:L('最少完整交易为必填项，须为大于 0 的整数。','Minimum complete trades is required and must be a positive integer.')},
    {key:'pnl',label:L('最低净 PnL','Minimum net PnL'),value:pnl,set:setPnl,min:undefined,max:undefined,step:'any',valid:validPnl,error:L('最低净 PnL 为必填项，请填写有效数字。','Minimum net PnL is required and must be a finite number.')},
    {key:'drawdown',label:L('最大回撤（金额）','Maximum drawdown (amount)'),value:drawdown,set:setDrawdown,min:0,max:undefined,step:'any',valid:validDrawdown,error:L('最大回撤为必填项，须为大于或等于 0 的有效数字。','Maximum drawdown is required and must be a finite number greater than or equal to 0.')},
  ];
  const c=task.comparison, f=task.forward, a=task.application;
  const conditions=record(c?.conditions), execution=record(conditions.execution), instrument=record(conditions.instrument), scope=record(conditions.scope), protocol=record(f?.protocol);
  const conditionsRows=[
    [L('标的','Symbol'),symbolValue(instrument.symbol)],
    [L('对照开始时间','Comparison start'),dateValue(scope.from)],
    [L('对照结束时间（不含）','Comparison end (exclusive)'),dateValue(scope.toExclusive)],
    [L('行情起点（含预热）','Market data start (including warm-up)'),dateValue(conditions.sourceOrigin)],
    [L('行情结束时间（不含）','Market data end (exclusive)'),dateValue(conditions.sourceEndExclusive)],
    [L('固定交易数量','Fixed trade quantity'),numberValue(execution.defaultQuantity)],
    [L('币种','Currency'),typeof execution.currency==='string'&&/^[A-Z]{3}$/.test(execution.currency)?execution.currency:'—'],
    [L('费用模型','Commission model'),execution.commissionModel==='IBKR_DEFAULT'?L('IBKR 默认费用模型','IBKR default commission model'):'—'],
    [L('引擎记录','Engine record'),typeof conditions.engineDigest==='string'&&/^[a-f0-9]{64}$/.test(conditions.engineDigest)?L('已记录','Recorded'):'—'],
  ];
  const thresholdRows=[
    [L('最少交易时段','Minimum trading sessions'),numberValue(protocol.minimumSessions)],
    [L('最少完整交易','Minimum complete trades'),numberValue(protocol.minimumTrades)],
    [L('最低净 PnL','Minimum net PnL'),numberValue(protocol.minimumNetPnl)],
    [L('最大回撤（金额）','Maximum drawdown (amount)'),numberValue(protocol.maximumDrawdown)],
  ];
  return <>
    {task.operationError&&<div role="alert" className={styles.notice}>{optimizationReason(task.operationError.code,zh)}</div>}
    {task.loopIntent&&<div className={styles.notice}><strong>{L('后台操作：','Background action: ')}{translatedLabel(task.loopIntent.name,operations,zh)}</strong><p>{L('任务已持久保存，可关闭页面。失败记录会保留，结果未知时请沿用原请求。','The task is saved and you may close this page. Failed records are retained. If the outcome is unknown, use the original request.')}</p><button disabled={busy} onClick={()=>invoke('abort_operation')}>{L('取消待处理操作','Cancel pending action')}</button></div>}
    {/* Keep each phase mounted so changing tabs does not discard input state. */}
    <div hidden={phase!==undefined&&phase!=='comparison'}><div className={styles.optimizationDetail}>
    {phase!==undefined&&!task.candidate&&<section className={styles.panel}>
      <h3>{L('尚无可核验候选','No candidate is ready for verification')}</h3>
      <p>{L('候选目录暂不可用，当前接口尚未提供可选择的完整候选清单。这里不会生成示例方案，也不要求手动填写配置哈希。','The candidate catalog is unavailable. The current API does not provide a complete selectable candidate list. No example solutions are generated and no configuration hash is required.')}</p>
      <p className={styles.muted}>{task.studyId?L('研究已经关联，但尚未收到已冻结候选。可在研究进度中查看现有记录。','Research is linked, but no frozen candidate has been received. Check the existing records in Research progress.'):L('当前任务尚未关联研究候选。可先查看研究进度与来源。','No research candidate is linked to this task. Check Research progress and its source first.')}</p>
    </section>}
    {phase===undefined&&task.studyId&&!task.candidate&&<section className={`${styles.panel} ${styles.form}`}><h3>{L('冻结候选','Freeze candidate')}</h3><p className={styles.muted}>{L('从原生 Study 读取已通过独立验收的候选，核对当前部署与 C0。','Read an independently accepted candidate from the native Study and check the current deployment against C0.')}</p><label>{L('候选配置哈希','Candidate configuration hash')}<input value={hash} onChange={e=>setHash(e.target.value.trim())}/></label><label>{L('对照原版','Baseline')}<select value={baselinePolicy} onChange={e=>setBaselinePolicy(e.target.value)}><option value="STUDY_C0">{L('Study C0 与当前部署一致','Study C0 matches the current deployment')}</option><option value="FROZEN_DEPLOYMENT">{L('使用冻结部署原版（参数或结构改进）','Use the frozen deployment baseline (parameter or structural improvements)')}</option></select></label><label>{L('目标部署','Target deployment')}<select value={deployment} onChange={e=>setDeployment(e.target.value)}><option value="">{L('选择部署','Select deployment')}</option>{task.evidence.configurations.map(d=><option key={d.deploymentId} value={d.deploymentId}>{L('部署','Deployment')} {d.deploymentId} · {L('版本','Version')} {d.versionId}</option>)}</select></label><button disabled={locked||!/^[a-f0-9]{64}$/.test(hash)||!deployment} onClick={()=>invoke('adopt_candidate',{configurationHash:hash,deploymentId:Number(deployment),baselinePolicy})}>{L('核验并冻结候选','Verify and freeze candidate')}</button></section>}
    {task.candidate&&<section className={styles.panel}>
      <h3>{L('同条件对照','Like-for-like comparison')}</h3>
      <p><strong>{L('已冻结研究候选','Frozen research candidate')}</strong> · {L('候选名称暂不可用','Candidate name unavailable')}</p>
      <p className={styles.muted}>{L('当前接口未提供完整候选目录，不能在此切换候选。以下仅展示已冻结候选的现有记录。','The current API does not provide a complete candidate catalog, so candidates cannot be changed here. Only existing records for the frozen candidate are shown.')}</p>
      {!c?<><p className={styles.muted}>{L('尚无同条件对照结果。计算完成后将展示实际成交、原版重放和候选重放的差异。','No matched-condition comparison is available yet. Once calculated, the differences between actual trades, baseline replay, and candidate replay will appear here.')}</p><button disabled={locked} onClick={()=>invoke('compare')}>{L('计算原版与候选对照','Compare baseline and candidate')}</button></>:<>
        <div className={styles.tablePanel}><table className={styles.table}><thead><tr><th>{L('实际 A','Actual A')}</th><th>{L('原版重放 B','Baseline replay B')}</th><th>{L('候选重放 C','Candidate replay C')}</th><th>{L('执行偏差 A−B','Execution gap A−B')}</th><th>{L('候选增量 C−B','Candidate increment C−B')}</th></tr></thead><tbody><tr><td>{numberValue(c.actualNetPnl)}</td><td>{numberValue(c.baselineNetPnl)}</td><td>{numberValue(c.candidateNetPnl)}</td><td>{numberValue(c.executionGap)}</td><td>{numberValue(c.candidateIncrement)}</td></tr></tbody></table></div>
        <p className={styles.muted}>{L('差值是描述性证据，不代表统计显著性或未来收益。未提供的条件标为“—”，不推断为已经核验。','Differences are descriptive evidence, not proof of statistical significance or future returns. Missing conditions are marked “—” and are not assumed to be verified.')}</p>
        <details><summary>{L('对照条件与来源','Comparison conditions and sources')}</summary><dl>{conditionsRows.map(([label,value])=><Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl></details>
      </>}
    </section>}
    {c?.economicGate==='FAILED'&&<div className={styles.notice}>{L('候选增量未达到已固定的经济性容忍值，无法进入前向验证。','The candidate increment did not meet the fixed economic tolerance, so forward validation cannot begin.')}</div>}
    </div></div>
    <div hidden={phase!==undefined&&phase!=='forward'}><div className={styles.optimizationDetail}>
    {phase!==undefined&&!f&&(!c||c.economicGate==='FAILED')&&<section className={styles.panel}>
      <h3>{L('前向验证尚未开始','Forward validation has not started')}</h3>
      <p>{c?.economicGate==='FAILED'?L('候选未通过已固定的经济性门槛，不能启动前向验证。请回到候选对照查看证据。','The candidate did not pass the fixed economic gate, so forward validation cannot start. Review the evidence in Candidates & comparison.'):L('尚无同条件对照结果。研究路线需先取得对照证据，再固定前向验证门槛；不会因切换页面自动启动。','No matched-condition comparison is available. The research route needs comparison evidence before forward thresholds can be fixed. Switching pages starts nothing automatically.')}</p>
    </section>}
    {c&&c.economicGate!=='FAILED'&&!f&&<section className={`${styles.panel} ${styles.form}`}>
      <h3>{L('新行情前向验证','Forward validation on new market data')}</h3>
      <p className={styles.muted}>{L('从下一个完整交易时段开始，使用独立模拟账本。启动前固定全部验收门槛。','Start with the next full trading session using an independent simulated ledger. Fix all acceptance thresholds before starting.')}</p>
      <div className={styles.planFields}>{forwardFields.map(field=>{
        const invalid=phase!==undefined&&forwardAttempted&&!field.valid;
        return <label key={field.key}><span>{field.label}{phase!==undefined&&<span className={styles.requiredMark} aria-hidden="true"> *</span>}</span><input type="number" min={field.min} max={field.max} step={field.step} value={field.value} onChange={e=>field.set(e.target.value)} aria-required={phase!==undefined?true:undefined} aria-invalid={invalid?true:undefined} aria-describedby={invalid?`${forwardValidationId}-${field.key}`:undefined}/></label>;
      })}</div>
      {phase!==undefined&&forwardAttempted&&!validForward&&<div role="alert" className={styles.notice}>
        <strong>{L('请补全并核对前向验证门槛，尚未启动验证。','Complete and check the forward-validation thresholds. Validation has not started.')}</strong>
        <ul>{forwardFields.filter(field=>!field.valid).map(field=><li key={field.key} id={`${forwardValidationId}-${field.key}`}>{field.error}</li>)}</ul>
      </div>}
      <button disabled={locked||(phase===undefined&&!validForward)} onClick={()=>{
        if(phase!==undefined){
          if(phase!=='forward'||locked)return;
          setForwardAttempted(true);
          if(!validForward)return;
        }
        invoke('start_forward',{protocol:{minimumSessions:Number(sessions),minimumTrades:Number(trades),minimumNetPnl:Number(pnl),maximumDrawdown:Number(drawdown)}});
      }}>{L('启动前向验证','Start forward validation')}</button>
    </section>}
    {f&&<section className={styles.panel}><div className={styles.toolbar}><h3>{L('前向验证','Forward validation')} · {translatedLabel(f.state,labels,zh)}</h3>{!['COMPLETED','FAILED','STOPPED'].includes(f.state)&&<button disabled={locked} onClick={()=>invoke('stop_forward')}>{L('停止验证','Stop validation')}</button>}{['FAILED','STOPPED'].includes(f.state)&&<button disabled={locked} onClick={()=>invoke('restart_forward')}>{L('保留记录并重新验证','Retain records and restart validation')}</button>}</div><dl><dt>{L('验收','Acceptance')}</dt><dd>{translatedLabel(f.verdict.status,labels,zh)}</dd><dt>{L('交易时段 / 交易数','Trading sessions / trades')}</dt><dd>{f.verdict.sessions??0} / {f.verdict.trades??0}</dd><dt>{L('净 PnL / 最大回撤','Net PnL / maximum drawdown')}</dt><dd>{f.verdict.netPnl??'—'} / {f.verdict.maxDrawdown??'—'}</dd></dl><table className={styles.table}><thead><tr><th>{L('交易日','Trading day')}</th><th>{L('状态','Status')}</th><th>{L('新行情数量','New market data count')}</th><th>{L('原因','Reason')}</th></tr></thead><tbody>{f.sessions.map(s=><tr key={s.date}><td>{s.date}</td><td>{translatedLabel(s.state,labels,zh)}</td><td>{s.observedBars??0}</td><td>{s.reason?optimizationReason(s.reason,zh):'—'}</td></tr>)}</tbody></table>{phase!==undefined&&f.sessions.length===0&&<p className={styles.notice}>{L('尚无交易时段记录。等待下一个完整交易时段及真实行情；不会填入模拟成绩。','No trading-session records are available. Waiting for the next full session and real market data; no synthetic performance is inserted.')}</p>}<details><summary>{L('固定门槛与历史尝试','Fixed thresholds and previous attempts')}</summary>{phase===undefined?<pre className={styles.code}>{JSON.stringify({protocol:f.protocol,previousAttempts:task.forwardAttempts},null,2)}</pre>:<><dl>{thresholdRows.map(([label,value])=><Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl><p className={styles.muted}>{L('已保留历史尝试：','Retained previous attempts: ')}{task.forwardAttempts?.length??0}</p></>}</details></section>}
    </div></div>
    <div hidden={phase!==undefined&&phase!=='decision'}><div className={styles.optimizationDetail}>
    {phase!==undefined&&<section className={styles.panel}>
      <h3>{L('配置应用暂不可用','Configuration application is unavailable')}</h3>
      <p>{L('完整有效配置差异、部署覆盖处理、内容冻结与并发写入保护尚未核实。当前记录不能作为完整应用或回滚预览，本界面不提供确认应用入口。','Complete effective-configuration differences, deployment-override handling, content freezing, and concurrent-write protections have not been verified. Current records are not a complete application or rollback preview, and this workspace offers no application confirmation.')}</p>
      <p className={styles.muted}>{L('这属于技术接入缺口，不是要求本地手选方案补做研究或绩效验证。已有研究路线的验证规则保持不变。','This is a technical integration gap, not a requirement for local manual choices to undergo research or performance validation. Existing research-route validation rules remain unchanged.')}</p>
      {!a&&!task.applicationWaiting&&<p className={styles.notice}>{L('尚无配置应用记录，此界面不会自动发起配置修改。','No configuration application is recorded. This workspace does not automatically request configuration changes.')}</p>}
      {task.applicationWaiting&&<p className={styles.notice}>{L('已有应用请求正在等待','An existing application request is waiting for')} {task.applicationWaiting.openPositionCount} {L('个旧持仓与','existing positions and')} {task.applicationWaiting.pendingOrderCount} {L('个挂单结束。此处仅显示已有状态。','pending orders to close. This workspace only displays the existing state.')}</p>}
    </section>}
    {phase===undefined&&f?.verdict.status==='PASSED'&&<section className={`${styles.panel} ${styles.form}`}><h3>{L('配置应用','Apply configuration')}</h3><div className={styles.toolbar}><button disabled={locked} onClick={()=>invoke('preview_apply',{rollback:false})}>{L('预览候选配置','Preview candidate configuration')}</button>{a&&<button disabled={locked} onClick={()=>invoke('preview_apply',{rollback:true})}>{L('预览回滚','Preview rollback')}</button>}</div>{task.applyPreview&&<><dl><dt>{L('部署修订','Deployment revision')}</dt><dd>{task.applyPreview.deploymentVersion}</dd><dt>{L('变更','Change')}</dt><dd>{task.applyPreview.rollback?L('回滚至原配置','Roll back to the original configuration'):L('应用冻结候选','Apply the frozen candidate')}</dd><dt>{L('生效边界','Activation boundary')}</dt><dd>{L('现有持仓与挂单全部结束后，新交易使用新配置','New trades use the new configuration after all existing positions and pending orders are closed.')}</dd></dl><details><summary>{L('查看配置差异','View configuration changes')}</summary><pre className={styles.code}>{JSON.stringify(task.applyPreview,null,2)}</pre></details><label>{L('应用授权说明','Application authorization')}<textarea value={authorization} onChange={e=>setAuthorization(e.target.value)}/></label><button className={styles.primary} disabled={locked||!authorization.trim()} onClick={()=>invoke('apply_configuration',{previewHash:task.applyPreview!.previewHash,authorization:authorization.trim()})}>{L('确认应用此配置','Confirm application of this configuration')}</button></>}{task.applicationWaiting&&<p className={styles.notice}>{L('等待','Waiting for')} {task.applicationWaiting.openPositionCount} {L('个旧持仓与','existing positions and')} {task.applicationWaiting.pendingOrderCount} {L('个挂单结束。','pending orders to close.')}</p>}</section>}
    {a&&<section className={styles.panel}><div className={styles.toolbar}><h3>{L('应用效果','Application effect')}</h3><button disabled={locked} onClick={()=>invoke('refresh_effect')}>{L('更新效果','Refresh effect')}</button></div><dl><dt>{L('配置已保存','Configuration saved')}</dt><dd>{a.savedAt}</dd><dt>{L('运行时确认','Runtime confirmation')}</dt><dd>{a.runtimeAcknowledgedAt}</dd><dt>{L('首笔新交易','First new trade')}</dt><dd>{a.activationAt??L('等待新交易实际成交','Waiting for a new trade to fill')}</dd><dt>{L('复评时间','Review due')}</dt><dd>{a.reviewDueAt??L('从实际生效开始计算','Calculated from actual activation')}</dd><dt>{L('已实现净 PnL','Realized net PnL')}</dt><dd>{task.effect?.snapshot.metrics.netRealizedPnl??'—'}</dd></dl></section>}
    {Boolean(task.applicationHistory?.length)&&<section className={styles.panel}><h3>{L('历史应用效果','Previous application effects')}</h3><table className={styles.table}><thead><tr><th>{L('配置版本','Configuration version')}</th><th>{L('实际生效','Activated')}</th><th>{L('已实现净 PnL','Realized net PnL')}</th></tr></thead><tbody>{task.applicationHistory?.map(row=><tr key={row.application.id}><td>{row.application.versionId}</td><td>{row.application.activationAt??L('未产生新交易','No new trades')}</td><td>{row.effect?.snapshot.metrics.netRealizedPnl??'—'}</td></tr>)}</tbody></table></section>}
    {task.reviews?.map(review=><section className={`${styles.panel} ${styles.form}`} key={review.id}><h3>{L('效果复评','Effect review')}</h3><p>{review.from} — {review.toExclusive}</p><div className={styles.toolbar}><button onClick={()=>{if(phase===undefined||phase==='decision')onReview(review.reviewTaskId);}}>{L('打开复评任务','Open review task')}</button><button disabled={locked} onClick={()=>invoke('review_effect')}>{L('核对复评证据','Check review evidence')}</button></div>{review.decision?<p>{translatedLabel(review.decision.outcome,decisions,zh)} · {review.decision.rationale}</p>:<><label>{L('复评意见','Review rationale')}<textarea value={reviewReason} onChange={e=>setReviewReason(e.target.value)}/></label><div className={styles.toolbar}>{Object.entries(decisions).map(([outcome,label])=><button key={outcome} disabled={locked||!reviewReason.trim()} onClick={()=>invoke('review_decision',{reviewId:review.id,outcome,rationale:reviewReason.trim()})}>{label[zh?0:1]}</button>)}</div></>}</section>)}
    </div></div>
  </>;
}

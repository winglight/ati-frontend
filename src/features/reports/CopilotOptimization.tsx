import {useEffect, useRef, useState} from 'react';
import Modal from '@components/modals/Modal';
import {useTranslation} from '@i18n';
import {copilotRequest} from '../copilot/api';
import {automationRequest, type TradingTask} from '../copilot/automationApi';
import styles from './Reports.module.css';

type Plan = {requestId:string; taskId:string; revision:number; samples:number; objective:string; entry:string; exit:string};
type Arm = {signal:string; notes:boolean; exceedsStop?:boolean; answer:string; watches:number; side:string|null; trigger:string|null;
  entryPrice:string|null; stopLossPrice:string|null; takeProfitPrices:string[]|null; tokens:number|null; cost:number|null};
type Stage = 'development'|'validation'|'forward'|'decision';
type Study = {id:string; name:string; revision:number; created:number; phase:Stage; plan:Plan; prompt:string;
  candidate:string; pairs:{phase:Stage; at:number; prompt:Arm; candidate:Arm; threshold:string}[];
  model?:string[]; decision?:{action:'shortlist'|'keep'; reason:string}; failure?:string; running?:number};
const link = (id='') => '/reports?tab=optimization&route=copilot'+(id?'&automation='+encodeURIComponent(id):'');
const button = styles.secondaryButton;
const id = () => crypto.randomUUID().replace(/-/g,'');
const changed = (a:Arm,b:Arm) => ['signal','side','trigger','entryPrice','stopLossPrice','takeProfitPrices']
  .some(key=>JSON.stringify(a[key as keyof Arm])!==JSON.stringify(b[key as keyof Arm]));

export default function CopilotOptimization({token,refreshVersion,taskId}:{token:string;refreshVersion:number;taskId?:string|null}) {
  const {i18n}=useTranslation();
  const zh=(i18n.resolvedLanguage??i18n.language).startsWith('zh');
  const L=(z:string,e:string)=>zh?z:e;
  const stage={development:L('历史对照','Historical replay'),validation:L('独立验证','Validation'),
    forward:L('前向观察','Forward observation'),decision:L('人工复核','Review')};
  const messages:Record<string,string>={
    PROMPT_HISTORY:L('当前版本的定时快照不足。请减少每组样本数，或等任务累积更多记录。','Too few scheduled snapshots for this revision. Reduce the group size or collect more records.'),
    PROMPT_WAIT:L('正在等待独立验证结束后的新定时快照。本次没有调用模型。','Waiting for a new scheduled snapshot after validation. No model calls made.'),
    PROMPT_CHANGED:L('任务版本、账户或行情证据已变化，请保留原版并重新规划。','Task, account or evidence changed. Keep the original and create a new plan.'),
    PROMPT_STRUCTURED:L('此提示词含策略实验室的结构化合同，不能追加自由文本。','Structured Lab prompts cannot accept free-text additions.'),
    PROMPT_MODEL:L('模型版本不一致，无法比较。','Model versions could not be matched.'),
    PROMPT_EMPTY:L('快照没有可供分析的行情。','No usable market snapshot.'),
    PROMPT_BUSY:L('对照仍在执行，请稍后读取结果。','Comparison in progress. Read results later.'),
    PROMPT_STALE:L('记录已变更，请刷新结果。','This record changed. Refresh the results.'),
    COPILOT_PLAN_ADMIN_REQUIRED:L('仅管理员可查看定时任务。','Administrator access is required.'),
  };
  const [tasks,setTasks]=useState<TradingTask[]>([]);
  const [studies,setStudies]=useState<Study[]>([]);
  const [reload,refresh]=useState(0);
  const [ready,setReady]=useState(false);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const [draft,edit]=useState<Plan|null>(null);
  const [modal,open]=useState<'plan'|'preview'|'keep'|'shortlist'|'copy'|null>(null);
  const [focus,select]=useState<Study|null>(null);
  const [reason,explain]=useState('');
  const [copy,copied]=useState<TradingTask|null>(null);
  const [pendingTask,setPendingTask]=useState<TradingTask|null>(null);
  const [available,count]=useState<number|null>(null);
  useEffect(()=>{
    if(!pendingTask)return;
    const abort=new AbortController();
    count(null);
    const params=new URLSearchParams({taskId:pendingTask.id,revision:String(pendingTask.revision)});
    void copilotRequest<{available:number}>('prompt-studies/availability?'+params,token,{signal:abort.signal})
      .then(r=>{if(!abort.signal.aborted)count(r.available);})
      .catch(()=>{if(!abort.signal.aborted)count(null);});
    return ()=>abort.abort();
  },[pendingTask,token,refreshVersion,reload]);
  const active=tasks.find(t=>t.id===taskId);
  const date=(value:number)=>new Date(value*1000).toLocaleString(i18n.language);
  const showError=(e:unknown)=>setError(e instanceof Error?e.message:'unavailable');
  const alert=error&&<p role="alert">{messages[error]??L('操作未确认。请检查 Copilot 权限和服务，刷新记录后再继续。','Outcome unconfirmed. Check Copilot availability and access, then refresh records.')}</p>;
  useEffect(()=>{
    const abort=new AbortController();
    const {signal}=abort;
    void Promise.all([
      automationRequest<{items:TradingTask[]}>(()=>token,'/tasks','GET',undefined,signal),
      copilotRequest<{items:Study[]}>('prompt-studies',token,{signal}),
    ]).then(([list,history])=>{
      if(signal.aborted)return;
      setTasks(list.items.filter(t=>['scheduled','hybrid'].includes(t.config.mode)));
      setStudies(prev=>[...new Map([...history.items,...prev].sort((a,b)=>a.revision-b.revision).map(s=>[s.id,s])).values()].sort((a,b)=>b.created-a.created));setReady(true);
    }).catch(e=>{if(!signal.aborted)showError(e);});
    return ()=>abort.abort();
  },[token,refreshVersion,reload]);
  function start(task:TradingTask) {
    setError('');
    if(draft&&draft.taskId===task.id&&draft.revision===task.revision){open('plan');return;}
    setPendingTask(task);
    edit({requestId:id(),taskId:task.id,revision:task.revision,samples:1,
      objective:L('比较入场选择和保护价变化，证据不足时保留原版。','Review entries and protection levels. Keep the original if evidence is insufficient.'),
      entry:L('仅在已收盘的主周期 K 线确认信号后考虑开仓，信号冲突时等待。','Require confirmation on a completed primary bar. Wait on conflicting signals.'),
      exit:L('明确失效位置及止损、止盈依据，保护价缺少行情支持时放弃入场。','Explain invalidation, stops and targets. Skip entries without supported protection levels.')});
    open('plan');
  }
  async function send(body:Plan|{action:string;revision:number;reason?:string},study?:Study) {
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try{
      const result=await copilotRequest<Study>('prompt-studies'+(study?'/'+study.id:''),token,{method:'POST',body:JSON.stringify(body)});
      setStudies(prev=>[result,...prev.filter(s=>s.id!==result.id)]);
      if(!study){edit(null);setPendingTask(null);}
      open(null);
    }catch(e){showError(e);}finally{setBusy(false);lock.current=false;}
  }
  async function saveDraft(study:Study) {
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try{
      copied(await automationRequest<TradingTask>(()=>token,'/prompt-studies/'+study.id+'/draft','POST'));
      open(null);refresh(n=>n+1);
    }catch(e){showError(e);}finally{lock.current=false;setBusy(false);}
  }
  const preview=[pendingTask?.config.prompt,draft?.entry.trim()&&'[Entry / 开仓]\n'+draft.entry.trim(),
    draft?.exit.trim()&&'[Exit / 平仓]\n'+draft.exit.trim()].filter(Boolean).join('\n\n');
  function renderArm(a:Arm,label:string){
    const signal:Record<string,string>={IMMEDIATE:L('即时入场','Immediate'),CONDITIONAL:L('条件入场','Conditional'),
      HOLD:L('等待','Hold'),OBSERVATION:L('观察','Observe')};
    return <div><strong>{label} · {signal[a.signal]??L('待核查','Review')}</strong>
      {a.side&&<p>{a.side==='buy'?L('买入','Buy'):L('卖出','Sell')} {a.entryPrice} · {L('止损','Stop')} {a.stopLossPrice??'—'} · {L('止盈','Targets')} {a.takeProfitPrices?.join(' / ')??'—'}</p>}
      {a.exceedsStop&&<p>{L('超过任务初始止损上限，不可直接执行。','Exceeds the initial stop limit. Not executable.')}</p>}
      <p>{a.answer}</p>
      <small>{a.notes&&L('含未通过校验的建议 · ','Includes unvalidated advice · ')}{L('观察条件','Watches')} {a.watches} · {a.tokens??'—'} tokens · {a.cost??'—'} USD</small>
    </div>;
  }
  const rows=studies.filter(s=>!taskId||s.plan.taskId===taskId);
  return <div className={styles.optimizationMain}>
    <section className={styles.panel}>
      <div className={styles.toolbar}><h3>{L('定时任务与提示词','Scheduled tasks and prompts')}</h3>
        {taskId&&<a href={link()}>{L('全部定时任务','All scheduled tasks')}</a>}
        <button className={button} disabled={busy} onClick={()=>{setError('');refresh(n=>n+1);}}>{L('刷新记录','Refresh records')}</button></div>
      <p>{L('仅回放定时触发。两版复用同一快照和原收益风险比门槛。平仓比较限于建议的止损、目标及失效逻辑，条件单保护价仍由系统计算。','Only scheduled triggers are replayed. Both prompts use the same snapshot and reward/risk minimum. Exits cover proposed stops, targets and invalidation. The system computes conditional protection.')}</p>
      <p className={styles.muted}>{L('每次对照最多调用模型两次，可能计费。不会下单或更改任务。决策差异不代表收益改善。','Up to two potentially billable calls per pair. No orders or task changes. Decision differences do not measure profit.')}</p>
      {!modal&&alert}
      {busy&&<p role="status">{L('正在处理，请勿重复提交…','Processing…')}</p>}
      {!ready&&!error&&<p role="status">{L('正在载入…','Loading…')}</p>}
      {ready&&!(taskId?active:tasks.length)&&<p>{L('没有可用的定时或混合任务。请在 Copilot 交易对话中查看任务。','No scheduled or hybrid tasks available. Check tasks in Copilot trading chat.')}</p>}
      {copy&&<p role="status">{L('已保存停用的副本','Disabled copy saved')} <a href={link(copy.id)}>{copy.config.name}</a></p>}
      {tasks.filter(t=>!taskId||t.id===taskId).map(t=><div key={t.id}>
        <div className={styles.toolbar}><a href={link(t.id)}>{t.config.name}</a>
          <span>{t.config.symbol} · {t.config.timeframe} · {t.config.session} · {t.environment} · {L('版本','Version')} {t.revision} · {t.enabled?L('运行中','Enabled'):L('已暂停','Paused')}</span>
          <button className={styles.primary} disabled={busy} onClick={()=>start(t)}>{L('规划提示词对照','Plan prompt comparison')}</button></div>
        {taskId&&<><p>{t.config.timezone} · {t.config.start?t.config.start+' – '+t.config.end:L('完整交易时段','Full session')} · {Math.ceil(t.config.interval/5)*5} {L('分钟','minutes')} · {t.config.autoExecute?L('自动执行','Automatic execution'):L('人工执行','Manual execution')}</p>
          <p className={styles.promptText}>{t.config.prompt}</p></>}
      </div>)}
    </section>
    {rows.map(s=>{
      const current=tasks.some(t=>t.id===s.plan.taskId&&t.revision===s.plan.revision);
      const done=!!s.decision;
      const decision=(kind:'keep'|'shortlist'|'copy')=>{select(s);open(kind);explain('');setError('');};
      return <section className={styles.panel} key={s.id}>
        <div className={styles.toolbar}><a href={link(s.plan.taskId)}>{s.name}</a><span>{date(s.created)} · {L('版本','Version')} {s.plan.revision}</span>
          <strong>{done?(s.decision?.action==='keep'?L('保留原版','Original retained'):L('候选待复核','Shortlisted')):stage[s.phase]}</strong></div>
        <p>{s.plan.objective}</p>
        <details><summary className={styles.promptSummary}>{L('冻结的原版与候选','Frozen original and candidate')}</summary>
          <div className={styles.promptPair}><div className={styles.promptText}>{s.prompt}</div><div className={styles.promptText}>{s.candidate}</div></div></details>
        <p>{L('已完成对照','Pairs completed')} {s.pairs.length} / {3*s.plan.samples} · {L('开平仓建议有差异','Entry or exit differences')} {s.pairs.filter(p=>changed(p.prompt,p.candidate)).length}
          {s.model&&' · '+s.model[0]}</p>
        {s.pairs.map((p,i)=><details key={i} open={i===s.pairs.length-1}>
          <summary className={styles.promptSummary}>{stage[p.phase]} · {date(p.at)} · {L('最低收益风险比','Minimum reward/risk')} {p.threshold}</summary>
          <div className={styles.promptPair}>{renderArm(p.prompt,L('原版','Original'))}{renderArm(p.candidate,L('候选','Candidate'))}</div>
        </details>)}
        {!current&&!done&&<p>{messages.PROMPT_CHANGED}</p>}
        {s.failure&&<p role="alert">{messages[s.failure]??L('本次对照缺少完整回执，已停止。请核对模型服务后另建计划。','Pair incomplete. Check inference service before making a new plan.')}</p>}
        {s.running&&<p>{L('对照已提交，请刷新记录。若超过 100 秒仍无结果，可选择保留原版。','Submitted. Refresh records. After 100 seconds without a result you can keep the original.')}</p>}
        {!done&&s.phase==='forward'&&<p>{L('仅读取验证结束后本任务的新定时快照。未出现新记录时不计费。','Only new scheduled snapshots after validation qualify. No call without a new record.')}</p>}
        {done&&<p>{s.decision?.reason}</p>}
        <div className={styles.toolbar}>
          {!done&&<button className={button} disabled={busy} onClick={()=>decision('keep')}>{L('结束并保留原版','End and keep original')}</button>}
          {!done&&current&&!s.failure&&!s.running&&(s.phase==='decision'?
            <button className={styles.primary} disabled={busy} onClick={()=>decision('shortlist')}>{L('记录候选意见','Shortlist for review')}</button>:
            <button className={styles.primary} disabled={busy} onClick={()=>void send({action:'pair',revision:s.revision},s)}>
              {stage[s.phase]} · {L('运行一组对照（最多 2 次推理）','Run one pair (up to 2 calls)')}</button>)}
          {current&&s.decision?.action==='shortlist'&&<button className={button} disabled={busy} onClick={()=>decision('copy')}>{L('另存停用副本','Save disabled copy')}</button>}
        </div>
      </section>;
    })}
    {modal&&<Modal open size="lg" title={modal==='plan'?L('规划提示词对照','Plan prompt comparison'):modal==='preview'?L('核对候选与用量','Review candidate and usage'):L('人工复核','Review')} onClose={()=>open(null)}>
      <form className={styles.form+' '+styles.optimizationDialog} onSubmit={e=>{
        e.preventDefault();
        if(busy)return;
        if(modal==='plan')open('preview');
        else if(modal==='preview'&&draft)void send(draft);
        else if(modal==='copy'&&focus)void saveDraft(focus);
        else if(focus)void send({action:modal,revision:focus.revision,reason},focus);
      }}>
        {alert}
        {modal==='plan'&&draft&&pendingTask&&<>
          <a href={link(pendingTask.id)}>{pendingTask.config.name}</a>
          <p>{L('当前版本可用定时快照','Scheduled snapshots for this revision')} {available===null?'—':available===10?'10+':available} · {L('需要','Required')} {2*draft.samples}</p>
          {available!==null&&available<2*draft.samples&&<p>{messages.PROMPT_HISTORY}</p>}
          {!pendingTask.enabled&&<p>{L('任务已暂停。重新启用会产生新版本，前向观察需按新版本重新规划。','Paused. Re-enabling creates a new revision that requires a new plan for forward observation.')}</p>}
          <details><summary className={styles.promptSummary}>{L('原提示词','Original prompt')}</summary><p className={styles.promptText}>{pendingTask.config.prompt}</p></details>
          <label>{L('研究目标与停止条件（仅用于复核）','Objective and stop rule for review only')}
            <textarea required maxLength={500} value={draft.objective} onChange={e=>edit({...draft,objective:e.target.value})}/></label>
          <label>{L('开仓补充规则（清空则沿用原版）','Entry instructions, blank to preserve original')}
            <textarea maxLength={2500} value={draft.entry} onChange={e=>edit({...draft,entry:e.target.value})}/></label>
          <label>{L('平仓补充规则（清空则沿用原版）','Exit instructions, blank to preserve original')}
            <textarea maxLength={2500} value={draft.exit} onChange={e=>edit({...draft,exit:e.target.value})}/></label>
          <div className={styles.planFields}><label>{L('每阶段快照数（1–5）','Snapshots per stage (1–5)')}
            <select value={draft.samples} onChange={e=>edit({...draft,samples:Number(e.target.value)})}>{[1,2,3,4,5].map(n=><option key={n}>{n}</option>)}</select></label></div>
          <p>{L('至少填写一项补充规则。追加后总长度','Add at least one rule. Combined length')} {Array.from(preview).length} / 6000</p>
          <button className={styles.primary} disabled={(available!==null&&available<2*draft.samples)||!draft.objective.trim()||!(draft.entry.trim()||draft.exit.trim())||Array.from(preview).length>6000}>{L('预览候选','Preview candidate')}</button>
        </>}
        {modal==='preview'&&draft&&<>
          <p className={styles.promptText}>{preview}</p>
          <p>{L('冻结当前版本最近的定时快照，按先后分为历史与验证两组。前向组等待新快照。保存不启动推理。','Freeze the latest scheduled snapshots, older half for development and newer half for validation. Forward pairs require new snapshots. Saving starts no inference.')}</p>
          <p>{L('需要历史快照','Historical snapshots required')} {2*draft.samples} · {L('全部运行最多调用模型','Total model call limit')} {6*draft.samples}</p>
          <div className={styles.toolbar}><button type="button" disabled={busy} className={button} onClick={()=>open('plan')}>{L('返回修改','Edit')}</button>
            <button className={styles.primary} disabled={busy}>{L('仅保存计划','Save plan only')}</button></div>
        </>}
        {modal==='copy'&&focus&&<>
          <p>{L('生成一个暂停且关闭自动执行的副本。原任务保持不变。','Save a paused copy with automatic execution off. The original stays unchanged.')}</p>
          <p className={styles.promptText}>{focus.candidate}</p>
          <button className={styles.primary} disabled={busy}>{L('确认另存','Confirm copy')}</button>
        </>}
        {(modal==='keep'||modal==='shortlist')&&<>
          <label>{L('记录理由与证据局限。不会更改交易配置。','Record rationale and evidence limitations. Trading settings remain unchanged.')}
            <textarea required maxLength={500} value={reason} onChange={e=>explain(e.target.value)}/></label>
          <button className={styles.primary} disabled={busy||!reason.trim()}>{modal==='keep'?L('确认保留原版','Confirm keeping original'):L('确认列为候选','Confirm shortlist')}</button>
        </>}
      </form>
    </Modal>}
  </div>;
}

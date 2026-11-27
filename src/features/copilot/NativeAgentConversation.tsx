import {useCallback,useEffect,useId,useMemo,useRef,useState,type ReactNode} from 'react';
import {useChatScroll} from './useChatScroll';
import Modal from '@components/modals/Modal';
import {useTranslation} from '@i18n';
import {CopilotApiError,composerDrafts,subscribePush,retryPush,type PushEvent,type CopilotScope} from './api';
import {nativeRequest,nativeWriters,nativePending,nativeModes,mergeNativeEvents,nativePresentation,type NativeSession,type NativeCapabilities,type NativeReceipt,type NativePacket} from './nativeAgent';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import styles from './CopilotPanel.module.css';
import NativeTasks from './NativeTasks';
import CopilotMarkdown from './CopilotMarkdown';
import MessageTime from './MessageTime';
import UserMessage from './UserMessage';
import {useComposerShortcut} from './composerShortcut';

export default function NativeAgentConversation({contextKey,ownerKey,token,authorized,scope,composerControls,onConnectionChange,onActivityChange,sessionScope,tokenProvider}:{contextKey:string;ownerKey:string;token:string;authorized:boolean;scope?:CopilotScope;composerControls?:ReactNode;onConnectionChange?:(value:boolean,failed:boolean)=>void;onActivityChange?:(active:boolean|null)=>void;sessionScope?:string|null;tokenProvider?:()=>string|null}){
 const {t}=useTranslation(),key=ownerKey+':native:'+contextKey;
 const [session,setSession]=useState<NativeSession|null>(null),[caps,setCaps]=useState<NativeCapabilities|null>(null),[rows,setRows]=useState<PushEvent[]>([]);
 const [error,setError]=useState<string|null>(null),[sending,setSending]=useState(false),[revision,setRevision]=useState(0),[connected,setConnected]=useState(false);
 const [connectionError,setConnectionError]=useState<string|null>(null);
 const [liveRequests,setLiveRequests]=useState<NativePacket[]>([]),[draft,setDraft]=useState(()=>composerDrafts.get(key)||''),[review,setReview]=useState<NativePacket|null>(null),[answers,setAnswers]=useState<Record<string,string>>({}),[selections,setSelections]=useState<Record<string,string[]>>({});
 const [nativeActive,setNativeActive]=useState<string|null>(null);
 const [settings,setSettings]=useState(false),[turnMode,setTurnMode]=useState<'default'|'plan'>(()=>nativeModes.get(key)||'default'),[modeDraft,setModeDraft]=useState<'default'|'plan'>(()=>nativeModes.get(key)||'default');
 const [approvalScope,setApprovalScope]=useState('once');
 const [tasksOpen,setTasksOpen]=useState(false);
 const [older,setOlder]=useState<number|null>(null),[reload,setReload]=useState(0);
 useEffect(()=>{onConnectionChange?.(connected,Boolean(connectionError));return()=>onConnectionChange?.(false,false);},[connected,connectionError,onConnectionChange]);
 const sendingTurn=useRef(false);
 const composerShortcut=useComposerShortcut();
 const scroll=useChatScroll(rows);
 const live=useRef({key,token,authorized});live.current={key,token,authorized};
 const fallbackToken=useCallback(()=>live.current.token,[]),getToken=tokenProvider??fallbackToken;
 const rowRef=useRef<NativeSession|null>(null),refresh=useRef<()=>Promise<void>>(async()=>undefined),lock=useRef(false),id=useId();
 const writer=nativeWriters.get(key)||crypto.randomUUID();if(!nativeWriters.has(key))nativeWriters.set(key,writer);
 void revision;const pending=nativePending.get(key),view=useMemo(()=>nativePresentation(rows),[rows]);
 const activity=connected?Boolean(view.messages.length||older||pending||nativeActive||sending||liveRequests.length):null;
 useEffect(()=>{onActivityChange?.(activity);return()=>onActivityChange?.(null);},[activity,onActivityChange]);
 const replace=(value:NativeSession)=>{rowRef.current=value;setSession(value);};
 useEffect(()=>{
  const token=getToken();if(!token)return;
  let current=true,stop:undefined|(()=>void),reading=false,dirty=false;const controller=new AbortController();
  rowRef.current=null;setSession(null);setRows([]);setError(null);setConnectionError(null);setConnected(false);setCaps(null);setLiveRequests([]);setReview(null);setDraft(composerDrafts.get(key)||'');
  const state=async()=>{
   const token=getToken();if(!current||!token)return;
   if(reading){dirty=true;return;}reading=true;
   try{
    const capability=await nativeRequest<NativeCapabilities>('capabilities',token,{signal:controller.signal});if(!current)return;setCaps(capability);
    const row=rowRef.current;
    if((row?.nativeSessionId||row?.nativePrepared)&&row?.writerOwned&&capability.available&&authorized){
     const result=await nativeRequest<NativeReceipt>(`sessions/${row.id}/commands`,token,{method:'POST',signal:controller.signal,body:JSON.stringify({requestId:crypto.randomUUID(),writerId:writer,writerEpoch:row.writerEpoch,method:'session.read',params:{}})});
     if(current&&result.state==='completed'){setLiveRequests(result.result?.pendingRequests||[]);setNativeActive(result.result?.turns?.find((turn:{id:string;status:string})=>turn.status==='inProgress')?.id||null);replace(result.session);}
    }else setLiveRequests([]);
   }catch(error){if(current&&!controller.signal.aborted)setConnectionError(error instanceof CopilotApiError?error.code:'AGENT_UNAVAILABLE');}
   finally{reading=false;if(dirty&&current){dirty=false;void state();}}
  };
  refresh.current=state;
  void(async()=>{
   try{
    const resolved=await nativeRequest<NativeSession>('sessions/resolve',token,{method:'POST',signal:controller.signal,body:JSON.stringify({contextKey,writerId:writer})});
    if(!current)return;replace(resolved);
    const history=await nativeRequest<{items:PushEvent[];nextCursor:number|null}>(`sessions/${resolved.id}/history`,token,{signal:controller.signal});
    if(!current)return;setRows(history.items);setOlder(history.nextCursor);await state();if(!current)return;
    stop=subscribePush(`/agent/sessions/${resolved.id}/events`,()=>live.current.token,history.items[history.items.length-1]?.sequence||0,{
     event:event=>{if(!current)return;setRows(previous=>mergeNativeEvents(previous,[event]));const method=(event.payload as unknown as NativePacket).method;if(method?.endsWith('requestApproval')||method==='item/tool/requestUserInput'||method==='mcpServer/elicitation/request'||method==='serverRequest/resolved'||method==='turn/completed')void state();},
     hint:()=>{if(current)void state();},connected:reconnected=>{if(current){setConnected(true);setConnectionError(null);if(reconnected)void state();}},error:code=>{if(current){setConnected(false);setConnectionError(code);}}
    },JSON.stringify([sessionScope,ownerKey]));
   }catch(error){if(current&&!controller.signal.aborted)setConnectionError(error instanceof CopilotApiError?error.code:'AGENT_UNAVAILABLE');}
  })();
  return()=>{current=false;controller.abort();stop?.();refresh.current=async()=>undefined;};
 },[key,getToken,sessionScope,ownerKey,contextKey,authorized,reload,writer]);
 const execute=async(method:string,params:Record<string,unknown>={},preserveDraft=false)=>{
  const row=rowRef.current;if(!row||lock.current||!authorized||!caps?.available)return;
  const atKey=key;
  const mutation=nativePending.get(atKey)||{path:`sessions/${row.id}/commands`,body:{requestId:method==='session.create'?'create:'+row.id:crypto.randomUUID(),writerId:writer,writerEpoch:row.writerEpoch,method,params},preserveDraft};
  nativePending.set(atKey,mutation);lock.current=true;setSending(true);setError(null);setRevision(value=>value+1);
  try{
   const result=await nativeRequest<NativeReceipt>(mutation.path,token,{method:'POST',body:JSON.stringify(mutation.body)});
   if(['completed','rejected'].includes(result.state))nativePending.delete(atKey);
   if(live.current.key!==atKey)return;
   replace(result.session);
   if(result.state==='completed'){
    if(mutation.body.method==='turn.start'&&!mutation.preserveDraft){setDraft('');composerDrafts.delete(atKey);}
    setReview(null);await refresh.current();
   }else setError(result.result?.code||'AGENT_OUTCOME_UNKNOWN');
   return result;
  }catch(error){
   if(error instanceof CopilotApiError&&error.status<500)nativePending.delete(atKey);
   if(live.current.key===atKey)setError(error instanceof CopilotApiError?error.code:'AGENT_OUTCOME_UNKNOWN');
  }finally{lock.current=false;if(live.current.key===atKey){setSending(false);setRevision(value=>value+1);}}
 };
 const activeTurn=view.activeTurn||nativeActive;
 const allowed=Boolean(authorized&&caps?.available&&session?.writerOwned&&!sending&&!pending),requests=liveRequests;
 const reviewToken=review?.atiRequestToken;
 const validReview=Boolean(reviewToken&&requests.some(packet=>packet.atiRequestToken===reviewToken));
 const inputRequest=review?.method==='item/tool/requestUserInput';
 const mcpRequest=review?.method==='mcpServer/elicitation/request';
 const mcpSupported=mcpRequest&&review?.params.mode==='form'&&review.params._meta?.codex_approval_kind==='mcp_tool_call'&&review.params.requestedSchema?.type==='object'&&review.params.requestedSchema.properties&&Object.keys(review.params.requestedSchema.properties).length===0;
 const offeredScopes=review?.params._meta?.persist;
 const approvalScopes=Array.isArray(offeredScopes)?offeredScopes:typeof offeredScopes==='string'?[offeredScopes]:[];
 const replyApproval=(decision:'accept'|'decline')=>void execute('request.reply',{requestToken:reviewToken,result:mcpRequest?{action:decision,content:null,...(decision==='accept'&&approvalScope!=='once'?{_meta:{persist:approvalScope}}:{})}:{decision}});

 const questions: Array<{id:string;question:string;header?:string;options?:Array<{label:string;description:string}>;multiSelect?:boolean}>=inputRequest?review!.params.questions||[]:[];
 const earlier=async()=>{
  if(!session||!older)return;
  const history=await nativeRequest<{items:PushEvent[];nextCursor:number|null}>(`sessions/${session.id}/history?before=${older}`,token);
  setRows(previous=>mergeNativeEvents(previous,history.items));setOlder(history.nextCursor);
 };
 const send=async(text:string,{preserveDraft=false}={})=>{
  if(sendingTurn.current||lock.current||!allowed||activeTurn||!text.trim())return;
  sendingTurn.current=true;
  try{
   if(!rowRef.current?.nativeSessionId&&!rowRef.current?.nativePrepared){
    const created=await execute('session.create');if(created?.state!=='completed')return;
   }
   const native=rowRef.current;if(!native?.nativeSessionId&&!native?.nativePrepared)return;
   await execute('turn.start',{text:JSON.stringify({schema:'ati.copilot.agent-turn/1',userMessage:text,pageReferences:scope||{},contextPolicy:'Page references only. Resolve current native data through authorized ATI tools; these references are not prices, authorization or execution receipts.'}),...(native.nativeModel||native.provider==='claude'?{mode:turnMode}:{})},preserveDraft);
  }finally{sendingTurn.current=false;}
 };
 const tools=view.tools.filter(packet=>['item/started','item/completed','item/commandExecution/outputDelta','item/fileChange/outputDelta','item/mcpToolCall/progress'].includes(packet.method));
 return <section className={`${styles.panel} ${styles.nativePanel}`} aria-label={t('copilot.native.title')}>
  {caps&&!caps.available&&<p role="status" className={styles.error}>{t(`copilot.errors.${caps.reasonCode}`,{defaultValue:caps.reasonCode||t('copilot.native.unavailable')})}</p>}
  {connectionError&&<div role="alert" className={styles.error}>{t(`copilot.errors.${connectionError}`,{defaultValue:connectionError})}<button type="button" className={styles.textButton} onClick={()=>{
   if(session&&retryPush(`/agent/sessions/${session.id}/events`,JSON.stringify([sessionScope,ownerKey]))){
    setConnected(false);setConnectionError(null);return;
   }
   setReload(value=>value+1);
  }}>{t('copilot.retryConnection')}</button></div>}
  {error&&<p role="alert" className={styles.error}>{t(`copilot.errors.${error}`,{defaultValue:error})}</p>}
  {session&&!session.writerOwned&&<div className={styles.actions}><button type="button" className={buttons.secondaryButton} disabled={!authorized||!caps?.available||sending||Boolean(pending)} onClick={()=>void execute('writer.takeover',{nextEpoch:session.writerEpoch+1})}>{t('copilot.native.takeover')}</button></div>}
  {pending&&<div className={styles.actions}><p className={styles.notice}>{t('copilot.pending')}</p><button type="button" className={buttons.secondaryButton} disabled={sending||!authorized||!caps?.available} onClick={()=>void execute(pending.body.method,pending.body.params)}>{t('copilot.retrySame')}</button></div>}
  <div ref={scroll.ref} onScroll={scroll.onScroll} className={styles.timeline} role="log" aria-live="polite">
   {older&&<button type="button" className={buttons.secondaryButton} onClick={()=>void earlier().catch(()=>setError('AGENT_UNAVAILABLE'))}>{t('copilot.earlier')}</button>}
   {!view.messages.length&&<div className={styles.emptyState}><strong>{t('copilot.welcome')}</strong></div>}
   {view.messages.map(([identity,message],index)=><article key={identity} className={styles.turn}>{message.role==='user'?<UserMessage text={message.text} resendDisabled={!allowed||Boolean(activeTurn)} onResend={()=>void send(message.text,{preserveDraft:true})}/>:<CopilotMarkdown>{message.text}</CopilotMarkdown>}<MessageTime at={message.createdAt} previousAt={view.messages[index-1]?.[1].createdAt}/></article>)}
   {tools.length>0&&<details><summary>{t('copilot.native.tools')} ({tools.length})</summary>{tools.map((packet,index)=><pre key={index} className={styles.preview}>{JSON.stringify(packet,null,2)}</pre>)}</details>}
   {requests.map(packet=><article key={packet.atiRequestToken} className={styles.turn}><strong>{t(packet.method==='item/tool/requestUserInput'?'copilot.native.input':'copilot.native.approval')}</strong><button type="button" className={buttons.secondaryButton} disabled={!allowed} onClick={event=>{event.currentTarget.focus();setAnswers({});setSelections({});setApprovalScope('once');setReview(packet);}}>{t('copilot.native.review')}</button></article>)}
  </div>
  <form className={`${styles.composer} ${styles.chatComposer}`} onSubmit={event=>{event.preventDefault();void send(draft);}}>
   <label className={styles.srOnly} htmlFor={id}>{t('copilot.question')}</label><textarea id={id} aria-keyshortcuts="Meta+Enter Control+Enter" {...composerShortcut} placeholder={t('copilot.placeholder',{context:String(scope?.instrument||'ATI')})} maxLength={20000} value={draft} disabled={!allowed||Boolean(activeTurn)} onChange={event=>{setDraft(event.target.value);composerDrafts.set(key,event.target.value);}} aria-describedby={id+'-help'}/>
   <small id={id+'-help'} className={styles.srOnly}>{t('copilot.native.sendHint')}</small>
   <div className={styles.composerBar}>
    <button type="button" className={styles.textButton} onClick={event=>{event.currentTarget.focus();setModeDraft(turnMode);setSettings(true);}}>{t('copilot.native.turnSettings')}</button>
    {composerControls||<span className={styles.nativeModel}>{session?.nativeModel||caps?.provider||'Agent'}</span>}
    {activeTurn?<button type="button" className={styles.sendButton} aria-label={t('copilot.interrupt')} title={t('copilot.interrupt')} disabled={!allowed} onClick={()=>void execute('turn.interrupt',{turnId:activeTurn})}>■</button>:<button type="submit" className={styles.sendButton} aria-label={t('copilot.send')} title={t('copilot.send')} disabled={!allowed||!draft.trim()}>↑</button>}
   </div>
  </form>
  <NativeTasks open={tasksOpen} onClose={()=>setTasksOpen(false)} execute={execute} ensureSession={async()=>{if(rowRef.current?.nativeSessionId)return true;return (await execute('session.create'))?.state==='completed';}} allowed={allowed} pending={Boolean(pending)} sessionId={session?.id} sequence={rows.filter(row=>(row.payload as unknown as NativePacket).method==='ati/taskChanged').slice(-1)[0]?.sequence||0}/>
  <Modal open={settings} onClose={()=>setSettings(false)} title={t('copilot.native.turnSettings')} size="lg">
   <div className={styles.nativeDetails}><span>{session?.nativeModel||caps?.provider||'Agent'}</span><code>{session?.nativeSessionId}</code><code>{caps?.deviceId}</code></div>
   {caps?.taskManagement&&<button type="button" className={buttons.secondaryButton} disabled={!allowed} onClick={event=>{event.currentTarget.focus();setTasksOpen(true);}}>{t('copilot.tasks.title')}</button>}
   <form onSubmit={event=>{event.preventDefault();nativeModes.set(key,modeDraft);setTurnMode(modeDraft);setSettings(false);}}><div className={buttons.formGrid}><label className={buttons.field}>{t('copilot.native.collaborationMode')}<select value={modeDraft} onChange={event=>setModeDraft(event.target.value as 'default'|'plan')} aria-describedby={id+'-mode'}><option value="default">{t('copilot.native.defaultMode')}</option><option value="plan" disabled={!session?.nativeModel&&session?.provider!=='claude'}>{t('copilot.native.planMode')}</option></select></label></div><p id={id+'-mode'} className={styles.notice}>{t('copilot.native.modeHint')}</p><button type="submit" className={buttons.primaryButton}>{t('copilot.native.saveMode')}</button></form>
  </Modal>
  <Modal open={Boolean(review)} onClose={()=>setReview(null)} title={t(inputRequest?'copilot.native.input':'copilot.native.approval')} size="lg">
   <pre className={styles.preview}>{JSON.stringify(review?.params,null,2)}</pre>
   {mcpSupported&&<div className={buttons.formGrid}><label className={buttons.field}>{t('copilot.native.approvalScope')}<select value={approvalScope} onChange={event=>setApprovalScope(event.target.value)} aria-describedby={id+'-approval-scope'}><option value="once">{t('copilot.native.approvalOnce')}</option>{approvalScopes.includes('session')&&<option value="session">{t('copilot.native.approvalSession')}</option>}{approvalScopes.includes('always')&&<option value="always">{t('copilot.native.approvalAlways')}</option>}</select><small id={id+'-approval-scope'}>{t('copilot.native.approvalScopeHint')}</small></label></div>}

   {inputRequest?<form onSubmit={event=>{event.preventDefault();if(validReview)void execute('request.reply',{requestToken:reviewToken,result:{answers:Object.fromEntries(questions.map(question=>[question.id,{answers:question.multiSelect?[...(selections[question.id]||[]),...(answers[question.id]?.trim()?[answers[question.id]]:[])]:[answers[question.id]]}]))}});}}>
    <div className={buttons.formGrid}>{questions.map(question=>question.multiSelect?<fieldset key={question.id} className={buttons.field}>
      <legend>{question.question}</legend><div className={styles.actions}><button type="button" className={buttons.secondaryButton} onClick={()=>setSelections(previous=>({...previous,[question.id]:(question.options||[]).map(option=>option.label)}))}>{t('copilot.native.selectAll')}</button><button type="button" className={buttons.secondaryButton} onClick={()=>setSelections(previous=>({...previous,[question.id]:[]}))}>{t('copilot.native.clearSelection')}</button><small>{t('copilot.native.selectedCount',{count:(selections[question.id]||[]).length})}</small></div>
      {(question.options||[]).map(option=><label key={option.label}><input type="checkbox" checked={(selections[question.id]||[]).includes(option.label)} onChange={event=>setSelections(previous=>({...previous,[question.id]:event.target.checked?[...(previous[question.id]||[]),option.label]:(previous[question.id]||[]).filter(label=>label!==option.label)}))}/>{option.label}<small>{option.description}</small></label>)}
      <label>{t('copilot.native.customAnswer')}<input value={answers[question.id]||''} maxLength={4000} onChange={event=>setAnswers(previous=>({...previous,[question.id]:event.target.value}))}/></label>
    </fieldset>:<label key={question.id} className={buttons.field}>{question.question}<input value={answers[question.id]||''} required maxLength={4000} onChange={event=>setAnswers(previous=>({...previous,[question.id]:event.target.value}))} aria-describedby={id+'-'+question.id}/><small id={id+'-'+question.id}>{question.options?.map(option=>option.label+': '+option.description).join(' / ')}</small></label>)}</div>
    <button type="submit" className={buttons.primaryButton} disabled={!allowed||!validReview||questions.some(question=>!answers[question.id]?.trim()&&(!question.multiSelect||!(selections[question.id]||[]).length))}>{t('copilot.native.respond')}</button>
   </form>:<div className={styles.actions}>
    <button type="button" className={buttons.secondaryButton} disabled={!allowed||!validReview} onClick={()=>replyApproval('decline')}>{t('copilot.native.decline')}</button>
    <button type="button" className={buttons.primaryButton} disabled={!allowed||!validReview||Boolean(mcpRequest&&!mcpSupported)} onClick={()=>replyApproval('accept')}>{t(mcpRequest?'copilot.native.approveMcp':'copilot.native.accept')}</button>
   </div>}
  </Modal>
 </section>;
}

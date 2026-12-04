import AssessmentSettings from './AssessmentSettings';
import AnalysisContextDialog from './AnalysisContextDialog';
import CoverageNotes from './CoverageNotes';
import {useCallback,useEffect,useId,useMemo,useRef,useState} from 'react';
import CopilotMenu from './CopilotMenu';
import {useChatScroll} from './useChatScroll';
import WorkspaceIcon from '@features/workbench/WorkspaceIcon';
import CandidateDialog from './CandidateDialog';
import EvidenceDialog from './EvidenceDialog';
import NativeAgentConversation from './NativeAgentConversation';
import Modal from '@components/modals/Modal';
import {useAppSelector} from '@store/hooks';
import {useTranslation} from '@i18n';
import {copilotRequest,subscribeCopilot,retryPush,pendingRequests,composerDrafts,CopilotApiError,chatSelections,analysisContexts,withAnalysisContext,type AnalysisContext,type CopilotChat,type CopilotScope,type CopilotTurn,type PendingRequest,type ResolvedCopilotSession} from './api';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import styles from './CopilotPanel.module.css';
import CopilotDock from './CopilotDock';
import CopilotMarkdown,{identifierFactDisplays} from './CopilotMarkdown';
import MessageTime,{ChatTime} from './MessageTime';
import UserMessage from './UserMessage';
import {useAuthenticatedScope} from '../../hooks/useAuthenticatedScope';
import {useComposerShortcut} from './composerShortcut';
import TradePlans,{historicalConditionalWatches,tradePlanPresentation} from './TradePlans';
import ActiveConditionalWatch from './ActiveConditionalWatch';
import TradingConversation from './TradingConversation';
import systemTabs from '@components/modals/ConfigurationModal.module.css';

type RecentChats = { scope: string; items: CopilotChat[]; status: 'loading' | 'ready' | 'error' };

export function CopilotConversation({scope,active=true,mobile=false,embedded=false,followChart=false}:{scope:CopilotScope;active?:boolean;mobile?:boolean;embedded?:boolean;followChart?:boolean}){
  const {t}=useTranslation();
  const composerShortcut=useComposerShortcut();
  const token=useAppSelector(state=>state.auth.token);
  const marketSymbols=useAppSelector(state=>state.market?.symbols);
  const brokerProfileId=useAppSelector(state=>state.brokerRuntime?.activeProfileId);
  const brokerProfile=useAppSelector(state=>state.brokerRuntime?.profiles.find(
    profile=>profile.profileId===state.brokerRuntime.activeProfileId));
  const brokerAccountId=brokerProfile?.brokerAccountId ?? undefined;
  const {scopeKey:loginScope,getToken}=useAuthenticatedScope();
  const username=useAppSelector(state=>state.auth.user?.username);
  const isAdmin=useAppSelector(state=>state.auth.user?.roles?.includes('admin') ?? false);
  const binding=useAppSelector(state=>state.license.snapshot);
  const ownerKey=JSON.stringify([username,binding?.install_id,binding?.environment_id,binding?.runtime_lease?.user_id,binding?.runtime_lease?.tenant_id]);
  const recentChatScope = active && loginScope ? JSON.stringify([loginScope, ownerKey]) : null;
  // The chart seeds a first conversation when the owner has no history.
  const pageScope=useRef(scope);pageScope.current=scope;
  const [selection,setSelection]=useState<{key:string;scope:CopilotScope}|null>(null);
  const selectedScope=recentChatScope ? (selection?.key===recentChatScope?selection.scope:chatSelections.get(ownerKey)) : undefined;
  const hasSelectedScope=Boolean(selectedScope);
  const activeScope=selectedScope??scope;
  const scopeKey=JSON.stringify(Object.fromEntries(Object.entries(activeScope).sort(([a],[b])=>a.localeCompare(b))));
  const [recentChats, setRecentChats] = useState<RecentChats | null>(null);
  const visibleChats = recentChats?.scope === recentChatScope ? recentChats : null;
  const chats = visibleChats?.items ?? [];
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [panel,setPanel]=useState<'conversation'|'trading'>('conversation');
  const [tradingActions,setTradingActions]=useState<HTMLDivElement|null>(null);
  const panelId=useId();
  const canOpenTrading=Boolean(loginScope && isAdmin && !String(scope.domain ?? '').startsWith('options.'));
  const showingTrading=canOpenTrading && panel==='trading';
  const [nativeConnected,setNativeConnected]=useState(false),[nativeConnectionFailed,setNativeConnectionFailed]=useState(false);
  const historyRequest = useRef<{ scope: string; controller: AbortController } | null>(null);
  useEffect(() => {
    setRecentChats(null);
    return () => {
      const request = historyRequest.current;
      if (request && request.scope === recentChatScope) {
        historyRequest.current = null;
        request.controller.abort();
      }
    };
  }, [recentChatScope]);
  const authorizationRevision=JSON.stringify([binding?.license_state,binding?.runtime_lease?.expires_at,binding?.runtime_lease?.license_status,binding?.runtime_lease?.binding_generation,binding?.runtime_lease?.product_grant?.signature]);
  const key=ownerKey+scopeKey,liveKey=useRef(key),tokenRef=useRef(token);liveKey.current=key;tokenRef.current=token;
  const [mode,setMode]=useState<'inference'|'agent'>('inference');
  const [session,setSession]=useState<string|null>(null),[rows,setRows]=useState<CopilotTurn[]>([]),[permissions,setPermissions]=useState<ResolvedCopilotSession|null>(null);
  const [messagesReadFor,setMessagesReadFor]=useState<string|null>(null);
  const [nativeActivity,setNativeActivity]=useState<boolean|null>(null);
  const [draft,setDraft]=useState(()=>composerDrafts.get(key)||''),[error,setError]=useState<string|null>(null),[connected,setConnected]=useState(false);
  const [connectionError,setConnectionError]=useState<string|null>(null);
  const [loadingSession,setLoading]=useState(false),[sending,setSending]=useState(false),[refreshVersion,setRefreshVersion]=useState(0),[pendingVersion,setPendingVersion]=useState(0);
  const loading=loadingSession||Boolean(recentChatScope&&!selectedScope&&!connectionError);
  const [savedAnalysis,setSavedAnalysis]=useState<{key:string;value:AnalysisContext}|null>(null);
  const lastChartContext=useRef<{owner:string;instrument:string;timeframe:string}|null>(null);
  const analysisContext=savedAnalysis?.key===key?savedAnalysis.value:analysisContexts.get(key);
  const analysisScope=useMemo(()=>withAnalysisContext(activeScope,analysisContext),[activeScope,analysisContext]);
  const [contextEditor,setContextEditor]=useState<string|null>(null);
  const [contextId,setContextId]=useState<string|null>(null);
  const [candidateId,setCandidateId]=useState<string|null>(null),[candidateRevision,setCandidateRevision]=useState(0);
  const [strategyUsage,setStrategyUsage]=useState<'AUTO'|'GENERAL'|'SCREENER'>('AUTO');
  const [nextCursor,setNextCursor]=useState<string|null>(null),[generationOpen,setGenerationOpen]=useState(false),[goal,setGoal]=useState('');
  const pending=safePending(),composerId=useId(),goalId=useId();
  const composerRef=useRef<HTMLTextAreaElement>(null);
  function safePending(){void pendingVersion;return pendingRequests.get(key);}
  const requestRead=useRef<()=>Promise<void>>(async()=>undefined);
  const inFlight=useRef(false);

  useEffect(()=>{
    const credential=getToken();
    if(!recentChatScope||!credential||chatSelections.has(ownerKey))return;
    const controller=new AbortController();
    setConnectionError(null);
    void copilotRequest<{items:CopilotChat[]}>('sessions?limit=1&has_activity=true',credential,{signal:controller.signal})
      .then(({items})=>{
        if(controller.signal.aborted)return;
        const next=chatSelections.get(ownerKey)??items[0]?.scope??pageScope.current;
        chatSelections.set(ownerKey,next);
        setSelection({key:recentChatScope,scope:next});
      })
      .catch(error=>{
        if(!controller.signal.aborted&&!chatSelections.has(ownerKey))
          setConnectionError(error instanceof CopilotApiError?error.code:'COPILOT_UNAVAILABLE');
      });
    return()=>controller.abort();
  },[recentChatScope,getToken,ownerKey,refreshVersion]);

  useEffect(()=>{
    const token=getToken();
    if(!active||!token)return;
    if(!hasSelectedScope)return;
    let current=true,stop:undefined|(()=>void),reading=false,readAgain=false,needsSync=true;
    const controller=new AbortController();
    setSession(null);setRows([]);setMessagesReadFor(null);setError(null);setConnectionError(null);setConnected(false);setLoading(true);setPermissions(null);
    setDraft(composerDrafts.get(key)||'');setCandidateId(null);setContextId(null);
    const read=async(id:string)=>{
      const token=getToken();if(!current||!token)return;
      if(reading){readAgain=true;return;}
      reading=true;needsSync=true;
      try{
        const value=await copilotRequest<{items:CopilotTurn[];nextCursor:string|null}>(`sessions/${id}/messages`,token,{signal:controller.signal});
        if(!current)return;
        setRows(value.items);setNextCursor(value.nextCursor);setMessagesReadFor(key);needsSync=false;
        const queued=pendingRequests.get(key);
        if(queued&&value.items.some(row=>row.requestId===queued.requestId)){
          pendingRequests.delete(key);setPendingVersion(value=>value+1);
        }
      }catch(error){if(current&&!controller.signal.aborted)setConnectionError(error instanceof CopilotApiError?error.code:'COPILOT_UNAVAILABLE');}
      finally{reading=false;if(readAgain&&current){readAgain=false;void read(id);}}
    };
    void(async()=>{
      try{
        const resolved=await copilotRequest<ResolvedCopilotSession>('sessions/resolve',token,{
          method:'POST',body:JSON.stringify({scope:JSON.parse(scopeKey)}),signal:controller.signal
        });
        if(!current)return;
        setSession(resolved.id);setPermissions(resolved);requestRead.current=()=>read(resolved.id);
        await read(resolved.id);
        if(!current)return;
        stop=subscribeCopilot(resolved.id,()=>tokenRef.current,resolved.cursor,{
          event:event=>{if(event.type.startsWith('candidate.'))setCandidateRevision(value=>value+1);void read(resolved.id);},
          connected:reconnected=>{if(current){setConnected(true);setConnectionError(null);// SSE expiry reconnects are normal; cursor replay handles unseen events.
            // Retry failed snapshots even when the SSE cursor already advanced.
            if(reconnected&&(needsSync||pendingRequests.has(key)))void read(resolved.id);}},
          error:code=>{if(current){setConnected(false);setConnectionError(code);}}
        },JSON.stringify([loginScope,ownerKey]));
      }catch(error){if(current&&!controller.signal.aborted)setConnectionError(error instanceof CopilotApiError?error.code:'COPILOT_UNAVAILABLE');}
      finally{if(current)setLoading(false);}
    })();
    return()=>{current=false;controller.abort();stop?.();requestRead.current=async()=>undefined;};
  // scopeKey and ownerKey are stable serialized identities, not presentation labels.
  },[active,getToken,key,scopeKey,hasSelectedScope,ownerKey,loginScope,refreshVersion,authorizationRevision]);

  useEffect(()=>{
    const {instrument,timeframe}=scope;
    if(!followChart||!recentChatScope||typeof instrument!=='string'||typeof timeframe!=='string')return;
    const previous=lastChartContext.current;
    const next={owner:recentChatScope,instrument,timeframe};
    if(previous?.owner!==recentChatScope){lastChartContext.current=next;return;}
    if(previous.instrument===instrument&&previous.timeframe===timeframe)return;
    if(messagesReadFor!==key||loading||connectionError||(mode==='agent'&&nativeActivity===null))return;
    lastChartContext.current=next;
    if(rows.length||nextCursor||pendingRequests.has(key)||inFlight.current||(mode==='agent'&&nativeActivity))return;
    const value={instrument,timeframe};
    analysisContexts.set(key,value);
    setSavedAnalysis({key,value});
  },[followChart,recentChatScope,scope,key,messagesReadFor,loading,connectionError,mode,nativeActivity,rows,nextCursor]);

  const sendRequest=async(payload:PendingRequest['payload'],{clearDraft=false,retryPending=false}={})=>{
    if(!token||!session||inFlight.current||!payload.text.trim()||loading||!permissions?.authorized||rows.some(row=>['queued','running'].includes(row.state)))return;
    const atKey=key;
    const pending=pendingRequests.get(atKey);
    if(retryPending!==Boolean(pending))return;
    const queued=pending??{session,requestId:crypto.randomUUID(),payload};
    pendingRequests.set(atKey,queued);
    inFlight.current=true;setSending(true);setError(null);setPendingVersion(value=>value+1);
    try{
      const result=await copilotRequest<{id:string}>(`sessions/${queued.session}/turns`,token,{method:'POST',body:JSON.stringify({requestId:queued.requestId,...queued.payload})});
      queued.acceptedId=result.id;
      if(liveKey.current!==atKey)return;
      if(clearDraft&&queued.payload.feature==='chat'&&composerDrafts.get(atKey)===queued.payload.text){setDraft('');composerDrafts.delete(atKey);}
      setGenerationOpen(false);await requestRead.current();
    }catch(error){
      if(error instanceof CopilotApiError&&error.status<500)pendingRequests.delete(atKey);
      if(liveKey.current===atKey)setError(error instanceof CopilotApiError?error.code:'COPILOT_REQUEST_OUTCOME_UNKNOWN');
    }finally{inFlight.current=false;if(liveKey.current===atKey){setSending(false);setPendingVersion(value=>value+1);}}
  };
  const submitOriginal=(text:string,feature:PendingRequest['payload']['feature']='chat',sourceTurnId?:string)=>sendRequest({text,feature,
    constraints:{contextReferences:analysisScope,...(feature==='strategy.generate'?{strategyUsage}: {}),...(sourceTurnId?{sourceTurnId}:{})},
    ...(analysisContext&&feature!=='plan.prepare'?{analysisContext}:{})}, {clearDraft:feature==='chat'});
  const submit=async(text:string,feature:PendingRequest['payload']['feature']='chat',sourceTurnId?:string)=>{
    if(feature!=='chat'||!text.includes('<ATI_TRADING_PROMPT>'))return submitOriginal(text,feature,sourceTurnId);
    if(!token)return;
    try {
      const next=await copilotRequest<{context:{instrument:string;timeframe:string}}>('trading-prompt/validate',token,{method:'POST',body:JSON.stringify({text})});
      if(!window.confirm(`本次使用 ATI 原生行情分析 ${next.context.instrument} · ${next.context.timeframe}？`))return;
      await sendRequest({text,feature,analysisContext:next.context,constraints:{}},{clearDraft:true});
    } catch(error) {
      setError(error instanceof CopilotApiError?error.code:'COPILOT_UNAVAILABLE');
    }
  };
  const resendTurn=({feature,input}:CopilotTurn)=>{
    void sendRequest({text:input.text,feature,constraints:input.constraints??{},
      ...(input.analysis_context?{analysisContext:input.analysis_context}:{})});
  };

  const activeTurn=rows.find(row=>['queued','running'].includes(row.state));
  const unavailable=!permissions?.authorized||!session||loading||sending||Boolean(activeTurn)||Boolean(pending);
  const timeline=useMemo(()=>[...rows].sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id)),[rows]);
  const loadEarlier=async()=>{
    if(!token||!session||!nextCursor)return;
    const value=await copilotRequest<{items:CopilotTurn[];nextCursor:string|null}>(`sessions/${session}/messages?before=${encodeURIComponent(nextCursor)}`,token);
    setRows(current=>[...current,...value.items.filter(row=>!current.some(item=>item.id===row.id))]);setNextCursor(value.nextCursor);
  };
  const interrupt=async()=>{
    if(!token||!activeTurn)return;
    try{await copilotRequest(`turns/${activeTurn.id}/interrupt`,token,{method:'POST'});await requestRead.current();}
    catch(error){setError(error instanceof CopilotApiError?error.code:'COPILOT_UNAVAILABLE');}
  };
  const scroll=useChatScroll(rows);
  const nativeConnectionChanged=useCallback((value:boolean,failed:boolean)=>{setNativeConnected(value);setNativeConnectionFailed(failed);},[]);
  const readChats = async () => {
    const credential = getToken();
    if (!credential || !recentChatScope || historyRequest.current?.scope === recentChatScope) return;
    historyRequest.current?.controller.abort();
    const request = { scope: recentChatScope, controller: new AbortController() };
    historyRequest.current = request;
    setRecentChats({ scope: request.scope, items: chats, status: 'loading' });
    try {
      const { items } = await copilotRequest<{ items: CopilotChat[] }>('sessions', credential, { signal: request.controller.signal });
      if (historyRequest.current === request) setRecentChats({ scope: request.scope, items, status: 'ready' });
    } catch {
      if (historyRequest.current === request) setRecentChats({ scope: request.scope, items: chats, status: 'error' });
    } finally {
      if (historyRequest.current === request) historyRequest.current = null;
    }
  };
  const chooseScope=(next:CopilotScope)=>{
    if(!recentChatScope)return;
    chatSelections.set(ownerKey,next);setSelection({key:recentChatScope,scope:next});
  };
  const strategyDraft=()=>{setMode('inference');setGoal(draft||t('copilot.defaultGoal'));setGenerationOpen(true);};
  const modeControl=<select className={styles.modeSelect} aria-label={t('copilot.native.modes')} value={mode} onChange={event=>setMode(event.target.value as 'inference'|'agent')}><option value="inference">{t('copilot.native.inference')}</option><option value="agent">{t('copilot.native.title')}</option></select>;
  const live=mode==='agent'?nativeConnected:connected;
  const connectionFailed=mode==='agent'?nativeConnectionFailed:Boolean(connectionError);
  return <section className={`${styles.panel} ${mobile?styles.mobile:''} ${embedded?styles.embedded:''}`} aria-label={t('copilot.title')}>
    {!embedded&&!mobile&&<strong className={styles.standaloneTitle}>{t('copilot.title')}</strong>}
    {canOpenTrading&&<div className={styles.panelTabBar}>
      <div className={`${systemTabs.sectionTabs} ${styles.panelTabs}`} role="tablist" aria-label={t('copilot.automation.panelTabs')}
      onKeyDown={event=>{
        const key=event.key;
        if (!['ArrowLeft','ArrowRight','Home','End'].includes(key)) return;
        event.preventDefault();
        const next=key==='Home'?'conversation':key==='End'?'trading':showingTrading?'conversation':'trading';
        setPanel(next);
        event.currentTarget.querySelector<HTMLButtonElement>(`[data-panel="${next}"]`)?.focus();
      }}>
      {(['conversation','trading'] as const).map(value => {
        const selected=(value==='trading')===showingTrading;
        return <button key={value} type="button" role="tab" data-panel={value} id={panelId+'-tab-'+value}
          aria-controls={panelId+'-'+value} aria-selected={selected} tabIndex={selected?0:-1} onClick={()=>setPanel(value)}>
          {t('copilot.automation.'+value)}
        </button>;
      })}
      </div>
      {showingTrading&&active&&<div className={styles.panelTabActions} ref={setTradingActions}/>}
    </div>}
    <div id={panelId+'-conversation'} role={canOpenTrading?'tabpanel':undefined}
      aria-labelledby={canOpenTrading?panelId+'-tab-conversation':undefined} className={styles.conversation} hidden={showingTrading}>
    <header className={styles.chatHeader}>
      <CopilotMenu label={t('copilot.chats')} onOpen={readChats}>{close=><>
        {visibleChats?.status==='loading'&&<span className={styles.menuNotice}>{t('common.loading')}</span>}
        {visibleChats?.status==='error'&&<button type="button" role="menuitem" onClick={readChats}>{t('common.retry')}</button>}
        {visibleChats?.status==='ready'&&!chats.length&&<span className={styles.menuNotice}>{t('copilot.noRecentChats')}</span>}
        {chats.map(chat=><button type="button" role="menuitem" key={chat.id} aria-current={session===chat.id?'true':undefined} title={chat.title} onClick={()=>{chooseScope(chat.scope);close();}}><span className={styles.chatTitle}>{chat.title||[chat.scope.instrument,chat.scope.timeframe].filter(Boolean).join(' · ')||t('copilot.untitledChat')}</span><ChatTime at={chat.updatedAt}/></button>)}
      </>}</CopilotMenu>
      <button type="button" className={`${styles.menuTrigger} ${styles.newChatButton}`} aria-label={t('copilot.newChat')} title={t('copilot.newChat')} disabled={loading||!permissions?.authorized} onClick={()=>chooseScope({...analysisScope,conversationId:crypto.randomUUID()})}><WorkspaceIcon name="plus" size={15}/></button>
      <button type="button" className={styles.contextChip} aria-haspopup="dialog" title={t('copilot.editContext')} disabled={!selectedScope||loading} onClick={event=>{event.currentTarget.focus();setContextEditor(key);}}>{[analysisScope.instrument,analysisScope.timeframe].filter(Boolean).join(' · ')||t('copilot.editContext')}</button>
      <button type="button" className={styles.textButton} disabled={unavailable} title={t('copilot.generate')} onClick={event=>{event.currentTarget.focus();strategyDraft();}}>{t('copilot.generateStrategy')}</button>
      <button type="button" className={styles.textButton} aria-label={t('copilot.assistance.settings')} title={t('copilot.assistance.settings')} onClick={event=>{event.currentTarget.focus();setSettingsOpen(true);}}><WorkspaceIcon name="settings" size={16}/></button>
      <span role="status" className={styles.connectionDot} data-connected={live} title={live?t('copilot.connected'):connectionFailed?t('copilot.disconnected'):t('copilot.connecting')} aria-label={live?t('copilot.connected'):connectionFailed?t('copilot.disconnected'):t('copilot.connecting')}/>
    </header>
    {error&&<p role="alert" className={styles.error}>{t(`copilot.errors.${error}`,{defaultValue:t('copilot.unavailable')})}</p>}
    {connectionError&&<div role="alert" className={styles.error}>{t(`copilot.errors.${connectionError}`,{defaultValue:t('copilot.unavailable')})}<button type="button" className={styles.textButton} onClick={()=>{
      if(session&&retryPush(`/copilot/sessions/${encodeURIComponent(session)}/events`,JSON.stringify([loginScope,ownerKey]))){
        setConnected(false);setConnectionError(null);return;
      }
      setRefreshVersion(value=>value+1);
    }}>{t('copilot.retryConnection')}</button></div>}
    {mode==='agent'?(session&&token?<NativeAgentConversation key={key} contextKey={session} ownerKey={ownerKey} token={token} sessionScope={loginScope} tokenProvider={getToken} scope={analysisScope} authorized={permissions?.authorized===true} composerControls={modeControl} onConnectionChange={nativeConnectionChanged} onActivityChange={setNativeActivity}/>:<p role="status" className={styles.notice}>{loading?t('common.loading'):t('copilot.unavailable')}</p>):<>
    {permissions&&!permissions.authorized&&<p role="status" className={styles.notice}>{t('copilot.authorizationRequired')}</p>}
    <div ref={scroll.ref} onScroll={scroll.onScroll} className={styles.timeline} data-empty={!rows.length} role="log" aria-live="polite">
      {nextCursor&&<button type="button" className={buttons.secondaryButton} onClick={()=>void loadEarlier().catch(()=>setError('COPILOT_UNAVAILABLE'))}>{t('copilot.earlier')}</button>}
      {!rows.length&&!loading&&<div className={styles.emptyState}><strong>{t('copilot.welcome')}</strong><div className={styles.suggestions}><button type="button" onClick={()=>{const text=t('copilot.chartPrompt');setDraft(text);composerDrafts.set(key,text);composerRef.current?.focus();}}>{t('copilot.analyzeChart')}</button></div></div>}
      {timeline.map((row,index)=>{
        const {recommendation,plans,allowImmediate}=tradePlanPresentation(row.feature,row.result);
        const resendable=['chat','strategy.generate','plan.prepare'].includes(row.feature);
        return <article key={row.id} className={styles.turn}>
        <div className={styles.meta} data-state={row.state}><span>{t(`copilot.states.${row.state}`,{defaultValue:row.state})}</span></div>
        <UserMessage text={row.input.text} resendDisabled={unavailable} onResend={resendable?()=>resendTurn(row):undefined}/>
        <MessageTime at={row.createdAt} previousAt={timeline[index-1]?.respondedAt ?? timeline[index-1]?.createdAt}/>
        {recommendation&&<p className={styles.notice}>{t('copilot.recommendation.'+recommendation)}</p>}
        {row.result&&['chat','plan.prepare'].includes(row.feature)&&<><CopilotMarkdown plans={plans} suppressTables={recommendation==='HOLD'}
          protectedValues={identifierFactDisplays(row.result.facts)}>{String(row.result.answer||'')}</CopilotMarkdown>
          <CoverageNotes missingInputs={row.result.missingInputs} limitations={row.result.limitations}/></>}
        {token&&plans.length>0&&<TradePlans allowImmediate={allowImmediate} plans={plans} turnId={row.id} ownerKey={ownerKey}
          token={token} brokerAccountId={brokerAccountId} authorized={permissions?.authorized===true}
          pendingConfirmation={recommendation==='CONDITIONAL'}/>}
        {active&&session&&token&&recentChatScope&&permissions?.authorized===true&&row.state==='completed'&&
          historicalConditionalWatches(row.feature,row.result,plans).map(plan=><ActiveConditionalWatch
            key={JSON.stringify([recentChatScope,session,row.id,plan.id])} turnId={row.id} token={token} plan={plan}/>)}
        {row.result&&<div className={styles.evidenceLinks}>
          {Array.isArray(row.result.facts)&&row.result.facts.length>0&&<details><summary>{t('copilot.numericFacts')}</summary><ul className={styles.issues}>{row.result.facts.map((fact:unknown,index:number)=>{const value=fact as {label?:unknown;display?:unknown};return <li key={index}>{String(value.label||'')}: {String(value.display??'')}</li>;})}</ul></details>}
          {row.contextId&&<button type="button" className={styles.textButton} onClick={event=>{event.currentTarget.focus();setContextId(row.contextId!);}}>{t('copilot.reference')}</button>}
        </div>}
        {row.result&&row.feature==='strategy.generate'&&<div className={styles.candidate}>
          <strong>{row.result.state==='valid_candidate'?t('copilot.validCandidate'):t('copilot.invalidCandidate')}</strong>
          <p className={styles.notice}>{t(row.result.state==='valid_candidate'?'copilot.candidateHint':'copilot.invalidCandidateHint')}</p>
          <button type="button" className={buttons.secondaryButton} onClick={event=>{event.currentTarget.focus();setCandidateId(row.id);}}>{t('copilot.reviewCandidate')}</button>
        </div>}
        {row.result&&row.feature==='strategy.adopt'&&<p className={styles.notice}>{t('copilot.adopted',{packageId:row.result.packageId,versionId:row.result.versionId})}</p>}
        {row.result&&<MessageTime at={row.respondedAt} previousAt={row.createdAt}/>}
        {row.errorCode&&<div role="alert" className={styles.error}>
          <p>{t(`copilot.errors.${row.errorCode}`,{defaultValue:t('copilot.errors.COPILOT_REQUEST_FAILED')})}</p>
          <small>{row.errorCode} · {t('copilot.requestId', {defaultValue:'Request ID'})}: {row.requestId}</small>
          {row.state==='failed'&&resendable&&<div className={styles.retryMessage}>
            <button type="button" className={styles.textButton} disabled={unavailable} onClick={()=>resendTurn(row)}>{t('common.retry')}</button>
          </div>}
        </div>}
      </article>;})}
      {pending&&<p role="status" className={styles.notice}>{t('copilot.pending')}</p>}
    </div>
    {pending&&!sending&&<div className={styles.actions}><button type="button" className={buttons.secondaryButton} onClick={()=>void requestRead.current()}>{t('copilot.recover')}</button>
      <button type="button" className={buttons.secondaryButton} onClick={()=>void sendRequest(pending.payload,{clearDraft:true,retryPending:true})}>{t('copilot.retrySame')}</button></div>}
    <form className={`${styles.composer} ${styles.chatComposer}`} onSubmit={event=>{event.preventDefault();if(!unavailable)void submit(draft);}}>
      <label className={styles.srOnly} htmlFor={composerId}>{t('copilot.question')}</label><textarea ref={composerRef} id={composerId} aria-keyshortcuts="Meta+Enter Control+Enter" {...composerShortcut} value={draft} disabled={unavailable} placeholder={t('copilot.placeholder',{context:String(analysisScope.instrument||'ATI')})} onChange={event=>{setDraft(event.target.value);composerDrafts.set(key,event.target.value);}} aria-describedby={composerId+'-help'} maxLength={20000}/>
      <small id={composerId+'-help'} className={styles.srOnly}>{t('copilot.questionHint')}</small>
      <div className={styles.composerBar}>
        {modeControl}
        <button type={activeTurn?'button':'submit'} className={styles.sendButton} aria-label={t(activeTurn?'copilot.interrupt':sending?'copilot.sending':'copilot.send')} title={t(activeTurn?'copilot.interrupt':'copilot.send')} disabled={activeTurn?false:unavailable||!draft.trim()} onClick={activeTurn?()=>void interrupt():undefined}>{activeTurn?<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="1" fill="currentColor"/></svg>:'↑'}</button>
      </div>
    </form>
    </>}
    {selectedScope&&contextEditor===key&&<AnalysisContextDialog
      context={{instrument:String(analysisScope.instrument??''),timeframe:String(analysisScope.timeframe??'')}}
      onClose={()=>setContextEditor(null)} onSave={value=>{
        analysisContexts.set(key,value);setSavedAnalysis({key,value});setContextEditor(null);
      }}/>}
    {recentChatScope&&<AssessmentSettings key={'assessment-settings:'+recentChatScope} open={settingsOpen}
      onClose={()=>setSettingsOpen(false)} getToken={getToken} ownerKey={ownerKey}/>}
    <EvidenceDialog key={ownerKey+'evidence'} identity={contextId} onClose={()=>setContextId(null)}/>
    <CandidateDialog key={ownerKey} identity={candidateId} ownerKey={ownerKey} onClose={()=>setCandidateId(null)} authorized={permissions?.authorized===true} canAdopt={permissions?.canAdopt===true} pushRevision={candidateRevision}/>
    <Modal open={generationOpen} onClose={()=>setGenerationOpen(false)} title={t('copilot.generate')} size="lg">
      <form className={styles.composer} onSubmit={event=>{event.preventDefault();void submit(goal,'strategy.generate');}}>
        <label>{t('copilot.strategyUsage')}<select value={strategyUsage} onChange={event=>setStrategyUsage(event.target.value as typeof strategyUsage)} aria-describedby={goalId+'-usage-help'}>
          <option value="AUTO">{t('copilot.usageAuto')}</option><option value="GENERAL">{t('copilot.usageGeneral')}</option><option value="SCREENER">{t('copilot.usageScreener')}</option>
        </select></label><p id={goalId+'-usage-help'} className={styles.notice}>{t('copilot.usageHelp')}</p>
        <label htmlFor={goalId}>{t('copilot.goal')}</label><textarea className={styles.goal} id={goalId} value={goal} maxLength={20000} onChange={event=>setGoal(event.target.value)} aria-describedby={goalId+'-help'} required/>
        <p id={goalId+'-help'} className={styles.notice}>{t('copilot.goalHint')}</p>
        <button type="submit" className={buttons.primaryButton} disabled={sending||!goal.trim()}>{t('copilot.generateDraft')}</button>
      </form>
    </Modal>
    </div>
    {showingTrading&&active?<TradingConversation key={JSON.stringify([recentChatScope,brokerProfileId,brokerAccountId])}
      id={panelId+'-trading'} labelledBy={panelId+'-tab-trading'} getToken={getToken} ownerKey={ownerKey}
      actionHost={tradingActions} brokerProfile={brokerProfile} symbols={marketSymbols}/>
      :canOpenTrading&&<div id={panelId+'-trading'} role="tabpanel" aria-labelledby={panelId+'-tab-trading'} hidden/>}
  </section>;
}

export default function CopilotPanel({open,onClose,scope}:{open:boolean;onClose:()=>void;scope:CopilotScope}){
  return <CopilotDock id="page-copilot" open={open} onClose={onClose}><CopilotConversation active={open} scope={scope} embedded/></CopilotDock>;
}


import ScreenerStrategyRules from '@pages/components/ScreenerStrategyRules';
import type {ScreenerStrategyContract} from '@services/specApi';
import {useEffect,useId,useRef,useState} from 'react';
import {useAppSelector} from '@store/hooks';
import {useTranslation} from '@i18n';
import Modal from '@components/modals/Modal';
import {copilotRequest,CopilotApiError,type CopilotTurn} from './api';
import {acknowledgeCandidateMutation,candidateDrafts,submitCandidateMutation,useCandidateMutation} from './candidateState';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import styles from './CopilotPanel.module.css';

interface Candidate {
  id:string;sessionId:string;version:number;currentVersion:number;versionHash:string;state:string;
  workflow:Record<string,unknown>;normalizedSpec?:Record<string,unknown>;adoptionEligible?:boolean;adoptionBlockers?:string[];
  validationIssues?:unknown[];attempts?:unknown[];diff?:unknown[];
  versions:Array<{version:number;versionHash:string;state:string;requestId?:string}>;
}
interface CandidateIssue {severity:string; message:string; path?:string; code?:string}

function readIssues(value:unknown):CandidateIssue[] {
  if(!Array.isArray(value))return [];
  return value.filter((item):item is CandidateIssue=>item&&typeof item.severity==='string'&&typeof item.message==='string'&&item.message.trim());
}

export default function CandidateDialog({identity,ownerKey,onClose,authorized,canAdopt,pushRevision}:{identity:string|null;ownerKey:string;onClose:()=>void;authorized:boolean;canAdopt:boolean;pushRevision:number}){
  const {t}=useTranslation(),token=useAppSelector(state=>state.auth.token);
  const key=ownerKey+':'+identity,pending=useCandidateMutation(key),id=useId();
  const [candidate,setCandidate]=useState<Candidate|null>(null),[draft,setDraft]=useState(''),[loading,setLoading]=useState(false),[error,setError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null),[confirm,setConfirm]=useState(false);
  const chosen=useRef<number|undefined>(),liveKey=useRef(key);liveKey.current=key;
  const read=async(version?:number,signal?:AbortSignal)=>{
    if(!token||!identity)return;
    const captured=key;
    const value=await copilotRequest<Candidate>(`artifacts/${identity}`+(version?`?version=${version}`:''),token,{signal});
    if(liveKey.current!==captured||signal?.aborted)return;
    setCandidate(value);chosen.current=value.version;
    const saved=candidateDrafts.get(key);
    setDraft(saved?.version===value.version?saved.text:JSON.stringify(value.workflow,null,2));
    if(pending?.kind==='edit'&&value.versions.some(item=>item.requestId===pending.body.requestId))acknowledgeCandidateMutation(key);
    if(pending?.kind==='adopt'){
      const history=await copilotRequest<{items:CopilotTurn[]}>(`sessions/${value.sessionId}/messages`,token,{signal});
      if(history.items.some(item=>item.requestId===pending.body.requestId))acknowledgeCandidateMutation(key);
    }
  };
  useEffect(()=>{
    setCandidate(null);setError(null);setNotice(null);chosen.current=undefined;setConfirm(false);
  },[key]);
  useEffect(()=>{
    if(!identity||!token)return;
    const controller=new AbortController();setLoading(true);
    void read(chosen.current,controller.signal).catch(error=>{if(!controller.signal.aborted)setError(error instanceof CopilotApiError?error.code:'COPILOT_UNAVAILABLE');}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();
  // Reads follow entry, user selection or pushed candidate changes, never a timer.
  },[identity,token,key,pushRevision]);
  const act=async(kind:'edit'|'adopt')=>{
    if(!token||!candidate||!authorized)return;
    setError(null);setNotice(null);
    const captured=key;
    try{
      const workflow=kind==='edit'?JSON.parse(draft):undefined;
      if(kind==='edit'&&(!workflow||typeof workflow!=='object'||Array.isArray(workflow)))throw new Error('invalid-json');
      if(kind==='edit'&&new TextEncoder().encode(JSON.stringify(workflow)).length>256000)throw new CopilotApiError('COPILOT_CANDIDATE_TOO_LARGE',413);
      const result=await submitCandidateMutation<Candidate|{id:string}>(key,token,{
        kind,path:`artifacts/${candidate.id}/`+(kind==='edit'?'versions':'adopt'),
        body:kind==='edit'?{requestId:crypto.randomUUID(),expectedVersion:candidate.version,workflow}:{requestId:crypto.randomUUID(),version:candidate.version,versionHash:candidate.versionHash}
      });
      if(liveKey.current!==captured||!result)return;
      if(kind==='edit'&&'workflow' in result){candidateDrafts.delete(key);setCandidate(result);chosen.current=result.version;setDraft(JSON.stringify(result.workflow,null,2));setNotice('copilot.versionSaved');}
      if(kind==='adopt'){setConfirm(false);setNotice('copilot.adoptionQueued');}
    }catch(error){if(liveKey.current===captured)setError(error instanceof CopilotApiError?error.code:kind==='edit'?'COPILOT_CANDIDATE_JSON_INVALID':'COPILOT_REQUEST_OUTCOME_UNKNOWN');}
  };
  const download=()=>{
    if(!candidate)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(candidate,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download=`ati-copilot-${candidate.id}-v${candidate.version}.json`;link.click();URL.revokeObjectURL(url);
  };
  const invalid=candidate?.state==='invalid_candidate';
  const metadata=candidate?.workflow?.metadata as {validationIssues?:unknown}|undefined;
  const limitations=invalid&&candidate.validationIssues===undefined?readIssues(metadata?.validationIssues).filter(issue=>issue.severity==='error'):[];
  const lastAttempt=candidate?.attempts?.[candidate.attempts.length-1] as {issues?:unknown}|undefined;
  const issues=readIssues(candidate?.validationIssues??lastAttempt?.issues).filter(issue=>issue.code!=='strategy_rules_unsupported');
  const findings=[...new Set(issues.map(issue=>{
    if(issue.code==='agent_workflow_not_publishable'||issue.path==='outputNodeId'&&issue.message.includes('trade_signal_batch')){
      return t('copilot.missingStrategyOutput');
    }
    if(issue.path==='nativeSpec'&&issue.message.startsWith('Exit execution requires at least one enabled executable EE rule')){
      return t('copilot.missingStrategyExit');
    }
    return issue.message;
  }))];
  const draftChanged=Boolean(candidate)&&draft.trim()!==JSON.stringify(candidate?.workflow,null,2);
  const blockers=candidate?.adoptionBlockers??[];
  return <Modal open={Boolean(identity)} onClose={onClose} title={t('copilot.reviewCandidate')} size="xl">
    <div className={styles.composer}>
      {error&&<p role="alert" className={styles.error}>{t(`copilot.errors.${error}`,{defaultValue:t('copilot.unavailable')})}</p>}
      {notice&&<p role="status" className={styles.notice}>{t(notice)}</p>}
      {candidate&&<>
        <div className={styles.candidate}>
          <strong>{t(invalid?'copilot.candidateValidationFailed':'copilot.validCandidate')}</strong>
          <p className={styles.notice}>{t(invalid?'copilot.invalidCandidateHint':'copilot.candidateHint')}</p>
        </div>
        {invalid&&limitations.length>0&&<section className={styles.candidate}>
          <strong>{t('copilot.unimplementedRules')}</strong>
          <ul className={styles.issues}>{limitations.map((issue,index)=><li key={index}>{issue.message}</li>)}</ul>
          <p className={styles.notice}>{t('copilot.unimplementedRulesHint')}</p>
        </section>}
        {findings.length>0&&<section className={styles.candidate}>
          <strong>{t('copilot.validationFindings')}</strong>
          <ul className={styles.issues}>{findings.map(message=><li key={message}>{message}</li>)}</ul>
        </section>}
        <div className={buttons.formGrid}><label className={buttons.field}>{t('copilot.version')}<select value={candidate.version} disabled={loading||Boolean(pending)} onChange={event=>{setLoading(true);void read(Number(event.target.value)).catch(()=>setError('COPILOT_UNAVAILABLE')).finally(()=>setLoading(false));}}>{candidate.versions.map(item=><option key={item.version} value={item.version}>v{item.version} · {t(`copilot.candidateStates.${item.state}`,{defaultValue:item.state})}</option>)}</select></label></div>
        {candidate.version!==candidate.currentVersion&&<p className={styles.notice}>{t('copilot.currentVersion',{version:candidate.currentVersion})}</p>}
        {candidate.workflow?.schemaVersion === 'ati-screener-strategy.v1' && Boolean(candidate.workflow.parameters) && Boolean(candidate.workflow.risk) && <ScreenerStrategyRules contract={candidate.workflow as unknown as ScreenerStrategyContract}/>}
        <details><summary>{t('copilot.advancedCandidate')}</summary>
          <label htmlFor={id}>{t('copilot.workflowJson')}</label><textarea id={id} className={styles.goal} value={draft} disabled={!authorized||loading||Boolean(pending)||candidate.version!==candidate.currentVersion} onChange={event=>{setDraft(event.target.value);candidateDrafts.set(key,{version:candidate.version,text:event.target.value});}} aria-describedby={id+'-help'} maxLength={240000}/>
          <small id={id+'-help'} className={styles.notice}>{t('copilot.editHint')}</small>
          <div className={styles.actions}><button type="button" className={buttons.secondaryButton} disabled={!draftChanged||!authorized||loading||Boolean(pending)||candidate.version!==candidate.currentVersion} onClick={()=>void act('edit')}>{t('copilot.saveVersion')}</button></div>
          <details><summary>{t('copilot.validation')}</summary><pre className={styles.preview}>{JSON.stringify(candidate.validationIssues||candidate.attempts,null,2)}</pre>{Boolean(candidate.diff?.length)&&<pre className={styles.preview}>{JSON.stringify(candidate.diff,null,2)}</pre>}</details>
        </details>
        <div className={styles.actions}><button type="button" className={buttons.secondaryButton} disabled={loading||pending?.sending} onClick={()=>{setLoading(true);void read().catch(()=>setError('COPILOT_UNAVAILABLE')).finally(()=>setLoading(false));}}>{t('copilot.reloadCandidate')}</button>
          <button type="button" className={buttons.secondaryButton} onClick={download}>{t('copilot.download')}</button>
          {!invalid&&<button type="button" className={buttons.secondaryButton} disabled={!authorized||!canAdopt||!candidate.adoptionEligible||loading||Boolean(pending)||draftChanged} onClick={event=>{event.currentTarget.focus();setConfirm(true);}}>{t('copilot.adopt')}</button>}
          <button type="button" className={invalid?buttons.primaryButton:buttons.secondaryButton} onClick={onClose}>{t('common.close')}</button>
        </div>
        {!invalid&&!candidate.adoptionEligible&&blockers.length>0&&<p className={styles.notice}>{t('copilot.adoptionBlocked')} {blockers.map(code=>t(`copilot.blockers.${code}`,{defaultValue:code})).join(', ')}</p>}
      </>}
      {pending&&<p role="status" className={styles.notice}>{t(pending.sending?'copilot.sending':'copilot.pending')}</p>}
      {pending&&!pending.sending&&<div className={styles.actions}><button type="button" className={buttons.secondaryButton} onClick={()=>void read(chosen.current).catch(()=>setError('COPILOT_UNAVAILABLE'))}>{t('copilot.recover')}</button><button type="button" className={buttons.secondaryButton} disabled={!authorized} onClick={()=>void act(pending.kind)}>{t('copilot.retrySame')}</button></div>}
    </div>
    <Modal open={confirm} onClose={()=>setConfirm(false)} title={t('copilot.adopt')} size="md">
      <p>{t('copilot.adoptHint')}</p><p>{String(candidate?.workflow?.name||'')} · v{candidate?.version}</p>
      <button type="button" className={buttons.primaryButton} disabled={Boolean(pending)||!authorized} onClick={()=>void act('adopt')}>{t('copilot.confirmAdopt')}</button>
    </Modal>
  </Modal>;
}

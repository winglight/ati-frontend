import {useEffect,useState} from 'react';
import Modal from '@components/modals/Modal';
import {useAppSelector} from '@store/hooks';
import {useTranslation} from '@i18n';
import {copilotRequest,CopilotApiError} from './api';
import styles from './CopilotPanel.module.css';

interface Evidence {contextHash:string;capturedAt:string;atomicSnapshot:false;missingInputs:string[];parts:Array<{id:string;kind:string;source:string;nativePath:string;payloadHash:string;capturedAt:string;data:unknown;limitations:string[]}>}
export default function EvidenceDialog({identity,onClose}:{identity:string|null;onClose:()=>void}){
  const {t}=useTranslation(),token=useAppSelector(state=>state.auth.token);
  const [value,setValue]=useState<Evidence|null>(null),[error,setError]=useState<string|null>(null);
  useEffect(()=>{
    setValue(null);setError(null);if(!identity||!token)return;
    const controller=new AbortController();
    void copilotRequest<Evidence>('contexts/'+encodeURIComponent(identity),token,{signal:controller.signal})
      .then(result=>{if(!controller.signal.aborted)setValue(result);})
      .catch(error=>{if(!controller.signal.aborted)setError(error instanceof CopilotApiError?error.code:'COPILOT_UNAVAILABLE');});
    return()=>controller.abort();
  },[identity,token]);
  return <Modal open={Boolean(identity)} onClose={onClose} title={t('copilot.evidence')} size="lg">
    {error&&<p role="alert" className={styles.error}>{t(`copilot.errors.${error}`,{defaultValue:t('copilot.unavailable')})}</p>}
    {value&&<div className={styles.candidate}>
      <p className={styles.notice}>{t('copilot.evidenceHint')}</p>
      <p className={styles.notice}>{t('copilot.capturedAt')}: <time dateTime={value.capturedAt}>{new Date(value.capturedAt).toLocaleString()}</time></p>
      <code className={styles.answer}>{value.contextHash}</code>
      {value.missingInputs.length>0&&<p className={styles.notice}>{t('copilot.missingInputs')}: {value.missingInputs.join(', ')}</p>}
      {value.parts.map(part=><details key={part.id} className={styles.turn}><summary>{part.kind} · {part.source}</summary>
        <p className={styles.notice}>{part.nativePath}</p><code className={styles.answer}>{part.id}</code>
        {part.limitations.map((limitation,index)=><p key={index} className={styles.notice}>{limitation}</p>)}
        <pre className={styles.preview}>{JSON.stringify(part.data,null,2)}</pre>
      </details>)}
    </div>}
  </Modal>;
}

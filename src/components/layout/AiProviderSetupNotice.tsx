import {useEffect,useRef,useState} from 'react';
import {useTranslation} from '@i18n';
import {fetchLocalLlmProvider,type LocalLlmProviderStatus} from '@services/specApi';
import {subscribeWebSocket,type WebSocketSubscription} from '@services/websocketHub';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import styles from './AppShell.module.css';

/** Configuration readiness is independent of native Agent process health. */
export default function AiProviderSetupNotice({token,onConfigure}:{token:string;onConfigure:()=>void}) {
 const {t}=useTranslation();
 const [state,setState]=useState<'loading'|'required'|'saved'|'unknown'>('loading');
 const revision=useRef(-1);
 useEffect(()=>{
  let active=true,opened=false,subscription:WebSocketSubscription|undefined;
  revision.current=-1;setState('loading');
  const update=(value:LocalLlmProviderStatus)=>{
   if(!active||(value.revision??0)<revision.current)return;
   revision.current=value.revision??0;
   setState(value.configState==='configured'?'saved':'required');
  };
  const read=()=>void fetchLocalLlmProvider(token).then(update).catch(()=>{if(active&&revision.current<0)setState('unknown');});
  // Subscribe before reading so a concurrent successful settings save wins by
  // revision. Reconnect performs one catch-up read.
  subscription=subscribeWebSocket({name:'ws',tokenProvider:()=>token,onOpen:()=>{
   subscription?.send({action:'subscribe',topics:['ai.provider.changed']});if(opened)read();opened=true;
  },onMessage:raw=>{
   try{const envelope=JSON.parse(raw);if(envelope.type==='event'&&envelope.event==='ai.provider.changed')update(envelope.payload);}catch{/* Ignore unrelated malformed frames. */}
  }});
  read();
  return ()=>{active=false;subscription?.dispose();};
 },[token]);
 if(state==='loading'||state==='saved')return null;
 return <aside role="status" className={styles.providerNotice}><p>{t(state==='required'?'spec_panel.provider.setupRequired':'spec_panel.provider.setupUnknown')}</p><button type="button" className={buttons.secondaryButton} onClick={onConfigure}>{t('spec_panel.provider.setupAction')}</button></aside>;
}

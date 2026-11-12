import {useEffect,useState} from 'react';
import {useLocation} from 'react-router-dom';
import {useTranslation} from '@i18n';
import LocalLlmProviderModal from '@components/modals/LocalLlmProviderModal';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';

/** Options embeds this exact core editor; credentials never cross postMessage. */
export default function SharedAiSettingsPage(){
 const {t}=useTranslation(),location=useLocation();
 const embedded=new URLSearchParams(location.search).get('embed')==='options'&&window.parent!==window;
 const [open,setOpen]=useState(true);
 const notify=(type:string)=>{if(embedded)window.parent.postMessage({type},window.location.origin);};
 useEffect(()=>{
  if(!embedded)return;
  const reopen=(event:MessageEvent)=>{if(event.origin===window.location.origin&&event.source===window.parent&&event.data?.type==='ati.ai-settings.open')setOpen(true);};
  window.addEventListener('message',reopen);return()=>window.removeEventListener('message',reopen);
 },[embedded]);
 return <section><button type="button" className={buttons.secondaryButton} onClick={()=>setOpen(true)}>{t('spec_panel.provider.setupAction')}</button><LocalLlmProviderModal open={open} onClose={()=>{setOpen(false);notify('ati.ai-settings.close');}} onSaved={()=>notify('ati.ai-settings.saved')}/></section>;
}

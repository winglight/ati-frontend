import {useEffect,useMemo} from 'react';
import {Link,useLocation} from 'react-router-dom';
import {useTranslation} from '@i18n';
import {CopilotConversation} from './CopilotPanel';
import type {CopilotScope} from './api';

export default function MobileCopilotPage(){
  const {t}=useTranslation(),location=useLocation();
  const embedded=new URLSearchParams(location.search).get('embed')==='options'&&window.parent!==window;
  useEffect(()=>{
    if(!embedded)return;
    const close=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!document.querySelector('[role=dialog],dialog[open]'))window.parent.postMessage({type:'ati.copilot.close'},window.location.origin);};
    window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close);
  },[embedded]);
  const scope=useMemo<CopilotScope>(()=>{
    try{
      const raw=new URLSearchParams(location.search).get('scope');
      const value=raw&&raw.length<=8000?JSON.parse(raw):null;
      if(value&&typeof value==='object'&&!Array.isArray(value)&&typeof value.domain==='string'&&
        Object.values(value).every(item=>item===null||typeof item==='string'||typeof item==='number'))return value;
    }catch{/* Invalid links use a real generic context, without fabricated business IDs. */}
    return {domain:'trading'};
  },[location.search]);
  return <div style={embedded?{height:'100dvh', display:'flex', flexDirection:'column'}:undefined}>{!embedded&&<Link to="/mobile?module=more">‹ {t('copilot.back')}</Link>}<CopilotConversation scope={scope} mobile={!embedded} embedded={embedded}/></div>;
}

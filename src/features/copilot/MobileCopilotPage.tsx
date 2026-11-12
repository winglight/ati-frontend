import {useMemo} from 'react';
import {Link,useLocation} from 'react-router-dom';
import {useTranslation} from '@i18n';
import {CopilotConversation} from './CopilotPanel';
import type {CopilotScope} from './api';

export default function MobileCopilotPage(){
  const {t}=useTranslation(),location=useLocation();
  const scope=useMemo<CopilotScope>(()=>{
    try{
      const raw=new URLSearchParams(location.search).get('scope');
      const value=raw&&raw.length<=8000?JSON.parse(raw):null;
      if(value&&typeof value==='object'&&!Array.isArray(value)&&typeof value.domain==='string'&&
        Object.values(value).every(item=>item===null||typeof item==='string'||typeof item==='number'))return value;
    }catch{/* Invalid links use a real generic context, without fabricated business IDs. */}
    return {domain:'trading'};
  },[location.search]);
  return <div><Link to="/mobile?module=more">‹ {t('copilot.back')}</Link><CopilotConversation scope={scope} mobile/></div>;
}

import {useTranslation} from '@i18n';
import {formatLocalDateTime} from '@utils/dateTime';
export default function OrderAssessments({items,status}:{items?:Array<Record<string,unknown>>;status?:string|null}){
 const {t}=useTranslation();
 if(!items?.length&&status!=='UNAVAILABLE')return null;
 return <section aria-label={t('copilot.assistance.records')}><h3>{t('copilot.assistance.records')}</h3>
  {status==='UNAVAILABLE'?<p role="status">{t('copilot.assistance.recordsUnavailable')}</p>:items?.map(item=>{
   const result=item.result&&typeof item.result==='object'?item.result as Record<string,unknown>:{};
   const reason=Array.isArray(result.reasonCodes)?result.reasonCodes.map(String).join(', '):String(item.noticeCode||'');
   return <article key={String(item.assessmentId||item.eventId)}><strong>{item.mode==='REQUIRED'?t('copilot.assistance.pre'):item.mode==='ADVISORY'?t('copilot.assistance.post'):t('copilot.assistance.records')} · {String(result.result||item.state||'UNKNOWN')}</strong>
    <p>{String(result.answer||reason)}</p>{result.answer&&reason?<small>{reason}</small>:null}
    <small>{String(item.eventType||'')} · {typeof item.createdAt==='number'?formatLocalDateTime(new Date(item.createdAt*1000).toISOString()):'—'} · {String(item.assessmentId||item.eventId||'')}</small>
   </article>;
  })}
 </section>;
}

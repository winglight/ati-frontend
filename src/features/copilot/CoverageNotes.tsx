import {useTranslation} from '@i18n';
import styles from './CopilotPanel.module.css';

export default function CoverageNotes({missingInputs,limitations}:{missingInputs?:unknown;limitations?:unknown}){
  const {t}=useTranslation();
  const missing=Array.isArray(missingInputs)?[...new Set(missingInputs.map(String))]:[];
  const limits=Array.isArray(limitations)?[...new Set(limitations.map(String))]:[];
  if(!missing.length&&!limits.length)return null;
  return <details className={styles.notice}>
    <summary>{t('copilot.coverageNotes',{count:missing.length+limits.length})}</summary>
    <p>{t('copilot.coverageHint')}</p>
    {missing.length>0&&<><strong>{t('copilot.missingInputs')}</strong><ul className={styles.issues}>{missing.map(item=><li key={item}>{t(`copilot.contextGaps.${item}`,{defaultValue:item})}</li>)}</ul></>}
    {limits.length>0&&<><strong>{t('copilot.coverageLimitations')}</strong><ul className={styles.issues}>{limits.map(item=><li key={item}>{item}</li>)}</ul></>}
  </details>;
}

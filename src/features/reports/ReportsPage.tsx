import { useEffect, useState } from 'react';
import { useTranslation } from '@i18n';
import { useSearchParams } from 'react-router-dom';
import { useAppSelector } from '@store/hooks';
import { subscribeWebSocket } from '@services/websocketHub';
import PageHeader from '../../pages/components/PageHeader';
import PeriodNavigator, { today, bounds, type Grain } from './PeriodNavigator';
import AccountReport from './AccountReport';
import CombinationReports from './CombinationReports';
import OptimizationReports from './OptimizationReports';
import { combinationFromEvent, mergeCombination } from './combinationUpdates';
import { accountRequest, type AccountSnapshot, type Combination } from './reportsApi';
import styles from './Reports.module.css';

export default function ReportsPage({embeddedToday=false}:{embeddedToday?:boolean}={}) {
  const { t } = useTranslation();
  const [combinationUpdates, setCombinationUpdates] = useState<{token: string | null; items: Combination[]}>({token:null,items:[]});
  const [connectionVersion, setConnectionVersion] = useState(0);
  const token=useAppSelector(state=>state.auth.token);
  const licenseSnapshot=useAppSelector(state=>state.license.snapshot);
  const [params,setParams]=useSearchParams();
  const tab=!embeddedToday&&['combinations','optimization'].includes(params.get('tab')??'')?params.get('tab')!:'account';
  const rawGrain=params.get('grain');
  const grain:Grain=embeddedToday?'day':rawGrain&&['day','week','month','year'].includes(rawGrain)?rawGrain as Grain:'month';
  const rawAnchor=params.get('anchorDate');
  const anchorDate=embeddedToday?today():rawAnchor&&/^\d{4}-\d{2}-\d{2}$/.test(rawAnchor)&&!Number.isNaN(Date.parse(rawAnchor))?rawAnchor:today();
  const [snapshot,setSnapshot]=useState<AccountSnapshot|null>(null),[error,setError]=useState<string|null>(null);
  const [loading,setLoading]=useState(false),[reload,setReload]=useState(0);
  const interval=bounds({grain,anchorDate});
  useEffect(()=>{
    if(!token||tab!=='account')return;const controller=new AbortController();setLoading(true);setError(null);setSnapshot(null);
    accountRequest({grain,anchorDate},token,controller.signal).then(setSnapshot).catch(err=>{if(!controller.signal.aborted)setError(err.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[token,tab,grain,anchorDate,reload]);
  useEffect(()=>{
    if(!token)return;let active=true;let opened=false;let pending:ReturnType<typeof setTimeout>|undefined;
    const topics=['strategy_spec.metrics','orders.fill','strategy_spec.reports'];
    const subscription=subscribeWebSocket({name:'report-performance',path:'/ws/events',tokenProvider:()=>token,
      onOpen:()=>{if(!active)return;subscription.send({action:'subscribe',topics});if(opened){setReload(v=>v+1);setConnectionVersion(v=>v+1);}opened=true;},
      onMessage:raw=>{
        if(!active)return;
        try {
          const message=JSON.parse(raw);
          const combination=combinationFromEvent(message);
          if(combination){
            setCombinationUpdates(current=>({token,items:mergeCombination(current.token===token?current.items:[],combination)}));
            return;
          }
          // Combination jobs publish their snapshots, never a GET per day.
          // Account/optimization invalidation must not refresh combinations.
          if(message.type==='event'&&topics.includes(String(message.event??''))&&message.payload?.reportType!=='combination'){
            if(pending)clearTimeout(pending);
            pending=setTimeout(()=>setReload(v=>v+1),250);
          }
        }catch{/* Ignore heartbeat/non-JSON frames. */}
      },
    });
    return ()=>{active=false;subscription.send({action:'unsubscribe',topics});subscription.dispose();if(pending)clearTimeout(pending);};
  },[token]);
  return <div className={`${styles.page} ${embeddedToday?styles.embedded:''}`}>
    {!embeddedToday?<PageHeader title={t("reports.page.title", "研究与绩效报告")} description={t("reports.page.description", "账户结果、组合研究与优化评估。")}/>:null}
    {!embeddedToday?<div className={styles.tabs} role="tablist" aria-label={t('reports.tabs.label')}>
      {['account','combinations','optimization'].map(id=>[id,t(`reports.tabs.${id}`)]).map(([id,label])=><button key={id} role="tab" aria-selected={tab===id} onClick={()=>setParams({tab:id,grain,anchorDate})}>{label}</button>)}
    </div>:null}
    {tab==='account'?<>
      {!embeddedToday?<PeriodNavigator period={{grain,anchorDate}} onChange={period=>setParams({tab,...period})}/>:null}
      {loading&&<section className={styles.panel} aria-busy="true"><div className={styles.empty}>{t('reports.combinations.loading')}</div></section>}
      {error&&<div className={styles.notice} role="alert">{error} <button onClick={()=>setReload(v=>v+1)}>{t('reports.combinations.retry')}</button></div>}
      {!token&&<div className={styles.empty}>{t('reports.signIn')}</div>}
      {snapshot&&snapshot.scope.from===interval.start&&snapshot.scope.toExclusive===interval.end&&!loading&&!error&&<AccountReport snapshot={snapshot} onAssess={embeddedToday?undefined:ids=>setParams({tab:"optimization",grain,anchorDate,packages:ids.join(",")})}/>}
    </>:token?(tab==='combinations'?<CombinationReports key={token} token={token} refreshVersion={connectionVersion} updates={combinationUpdates.token===token?combinationUpdates.items:undefined}/>:<OptimizationReports token={token} licenseSnapshot={licenseSnapshot} period={{grain,anchorDate}} packageIds={(params.get('packages')??'').split(',').filter(id=>/^\d+$/.test(id)).map(Number)} refreshVersion={reload}/>):<div className={styles.empty}>{t('reports.signIn')}</div>}
  </div>;
}


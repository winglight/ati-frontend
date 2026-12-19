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
import PortfolioMonthly from './PortfolioMonthly';
import { combinationFromEvent, mergeCombination } from './combinationUpdates';
import { accountRequest, type AccountSnapshot, type Combination } from './reportsApi';
import styles from './Reports.module.css';

export default function ReportsPage({embeddedToday=false}:{embeddedToday?:boolean}={}) {
  const { t } = useTranslation();
  const [combinationUpdates, setCombinationUpdates] = useState<{token: string | null; items: Combination[]}>({token:null,items:[]});
  const [portfolioUpdates, setPortfolioUpdates] = useState<{token: string; months: Record<string, number>} | null>(null);
  const [connectionVersion, setConnectionVersion] = useState(0);
  const token=useAppSelector(state=>state.auth.token);
  const copilotDetails = useAppSelector(state => state.auth.user?.roles.includes('admin')) && !embeddedToday;
  const brokerScope = useAppSelector(state => JSON.stringify([
    state.brokerRuntime?.activeProfileId,
    state.brokerRuntime?.profiles.find(profile => profile.profileId === state.brokerRuntime.activeProfileId)?.brokerAccountId,
  ]));
  const licenseSnapshot=useAppSelector(state=>state.license.snapshot);
  const [params,setParams]=useSearchParams();
  const tabs = [
    { id: 'account', label: t('reports.tabs.account') },
    { id: 'combinations', label: t('reports.tabs.combinations') },
    { id: 'optimization', label: t('reports.tabs.optimization') },
  ];
  if (copilotDetails) tabs.push({ id: 'portfolio', label: t('reports.portfolio.title', '组合月报') });
  const tab = (!embeddedToday && tabs.find(item => item.id === params.get('tab'))?.id) || 'account';
  const rawGrain=params.get('grain');
  const grain:Grain=embeddedToday?'day':rawGrain&&['day','week','month','year'].includes(rawGrain)?rawGrain as Grain:'month';
  const rawAnchor=params.get('anchorDate');
  const anchorDate=embeddedToday?today():rawAnchor&&/^\d{4}-\d{2}-\d{2}$/.test(rawAnchor)&&!Number.isNaN(Date.parse(rawAnchor))?rawAnchor:today();
  const [account,setAccount]=useState<{token:string; brokerScope:string; snapshot:AccountSnapshot} | null>(null);
  const [error,setError]=useState<string|null>(null);
  const [loading,setLoading]=useState(false),[reload,setReload]=useState(0);
  const [copilotReload, setCopilotReload] = useState(0);
  const interval=bounds({grain,anchorDate});
  const snapshot = account?.token === token && account.brokerScope === brokerScope
    && account.snapshot.scope.from === interval.start && account.snapshot.scope.toExclusive === interval.end
    ? account.snapshot : null;
  useEffect(()=>{
    if(!token||tab!=='account')return;
    const controller=new AbortController();
    setLoading(true);
    setError(null);
    accountRequest({grain,anchorDate},token,controller.signal)
      .then(snapshot => { if (!controller.signal.aborted) setAccount({token, brokerScope, snapshot}); })
      .catch(err=>{if(!controller.signal.aborted)setError(err.message);})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[token,tab,grain,anchorDate,reload,brokerScope]);
  useEffect(()=>{
    if(!token)return;let active=true;let opened=false;
    let pending: ReturnType<typeof setTimeout> | undefined;
    let pendingCopilot: ReturnType<typeof setTimeout> | undefined;
    const accountTopics = ['strategy_spec.metrics', 'orders.fill', 'strategy_spec.reports'];
    const detailTopics = copilotDetails ? ['orders.status', 'copilot.conditional.changed'] : [];
    const topics = [...accountTopics, ...detailTopics];
    const subscription=subscribeWebSocket({name:'report-performance',path:'/ws/events',tokenProvider:()=>token,
      onOpen:()=>{if(!active)return;subscription.send({action:'subscribe',topics});if(opened){setReload(v=>v+1);setConnectionVersion(v=>v+1);}opened=true;},
      onMessage:raw=>{
        if(!active)return;
        try {
          const message=JSON.parse(raw);
          if (message.type === 'event' && message.event === 'strategy_spec.reports' && message.payload?.reportType === 'portfolio-monthly') {
            const value = message.payload.month;
            if (copilotDetails && typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])-01$/.test(value)) {
              const month = value.slice(0, 7);
              setPortfolioUpdates(current => {
                const months = current?.token === token ? current.months : {};
                return { token, months: { ...months, [month]: (months[month] ?? 0) + 1 } };
              });
            }
            return;
          }
          const combination=combinationFromEvent(message);
          if(combination){
            setCombinationUpdates(current=>({token,items:mergeCombination(current.token===token?current.items:[],combination)}));
            return;
          }
          // Combination jobs publish their snapshots, never a GET per day.
          // Account/optimization invalidation must not refresh combinations.
          if (message.type === 'event' && message.payload?.reportType !== 'combination') {
            if (accountTopics.includes(message.event)) {
              clearTimeout(pending);
              clearTimeout(pendingCopilot);
              pending = setTimeout(() => {
                pending = undefined;
                setReload(v => v+1);
              }, 250);
            } else if (pending === undefined && detailTopics.includes(message.event) && !message.payload?.runtime) {
              clearTimeout(pendingCopilot);
              pendingCopilot = setTimeout(() => setCopilotReload(v => v+1), 250);
            }
          }
        }catch{/* Ignore heartbeat/non-JSON frames. */}
      },
    });
    return ()=>{active=false;subscription.send({action:'unsubscribe',topics});subscription.dispose();clearTimeout(pending);clearTimeout(pendingCopilot);};
  },[token,copilotDetails]);
  return <div className={`${styles.page} ${embeddedToday?styles.embedded:''}`}>
    {!embeddedToday?<PageHeader title={t("reports.page.title", "研究与绩效报告")} description={t("reports.page.description", "账户结果、组合研究与优化评估。")}/>:null}
    {!embeddedToday?<div className={styles.tabs} role="tablist" aria-label={t('reports.tabs.label')}>
      {tabs.map(({id, label}) => <button key={id} id={`reports-tab-${id}`} type="button" role="tab"
        aria-controls={tab === id ? 'reports-tab-panel' : undefined} aria-selected={tab === id}
        onClick={() => setParams({tab:id,grain,anchorDate})}>{label}</button>)}
    </div>:null}
    <div className={styles.tabContent} role={embeddedToday ? undefined : 'tabpanel'}
      id={embeddedToday ? undefined : 'reports-tab-panel'} aria-labelledby={embeddedToday ? undefined : `reports-tab-${tab}`}>
    {tab==='account'?<>
      {!embeddedToday?<PeriodNavigator period={{grain,anchorDate}} onChange={period=>setParams({tab,...period})}/>:null}
      {token&&loading&&!snapshot&&<section className={styles.panel} aria-busy="true"><div className={styles.empty}>{t('reports.combinations.loading')}</div></section>}
      {error&&<div className={styles.notice} role="alert">{error} <button onClick={()=>setReload(v=>v+1)}>{t('reports.combinations.retry')}</button></div>}
      {!token&&<div className={styles.empty}>{t('reports.signIn')}</div>}
      {snapshot&&!error&&<AccountReport snapshot={snapshot}
        copilot={copilotDetails && token ? {token, refreshVersion: reload + copilotReload} : undefined}
        onAssess={embeddedToday?undefined:ids=>setParams({tab:"optimization",grain,anchorDate,packages:ids.join(",")})}/>}
    </>:!token?<div className={styles.empty}>{t('reports.signIn')}</div>
    :tab==='portfolio'?<PortfolioMonthly token={token} brokerScope={brokerScope} connectionVersion={connectionVersion}
      monthUpdates={portfolioUpdates?.token===token?portfolioUpdates.months:undefined}/>
    :tab==='combinations'?<CombinationReports key={token} token={token} refreshVersion={connectionVersion} updates={combinationUpdates.token===token?combinationUpdates.items:undefined}/>
    :<OptimizationReports locationParams={params} navigate={(p,replace)=>setParams(p,{replace})} token={token} licenseSnapshot={licenseSnapshot} period={{grain,anchorDate}} packageIds={(params.get('packages')??'').split(',').filter(id=>/^\d+$/.test(id)).map(Number)} refreshVersion={reload+(params.get('route')==='copilot'?copilotReload:0)}/>}
    </div>
  </div>;
}


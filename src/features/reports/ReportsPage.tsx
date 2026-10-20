import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAppSelector } from '@store/hooks';
import { subscribeWebSocket } from '@services/websocketHub';
import PeriodNavigator, { today, bounds, type Grain } from './PeriodNavigator';
import AccountReport from './AccountReport';
import CombinationReports from './CombinationReports';
import OptimizationReports from './OptimizationReports';
import { accountRequest, type AccountSnapshot } from './reportsApi';
import styles from './Reports.module.css';

export default function ReportsPage() {
  const token=useAppSelector(state=>state.auth.token);
  const [params,setParams]=useSearchParams();
  const tab=['combinations','optimization'].includes(params.get('tab')??'')?params.get('tab')!:'account';
  const rawGrain=params.get('grain');
  const grain:Grain=rawGrain&&['day','week','month','year'].includes(rawGrain)?rawGrain as Grain:'month';
  const rawAnchor=params.get('anchorDate');
  const anchorDate=rawAnchor&&/^\d{4}-\d{2}-\d{2}$/.test(rawAnchor)&&!Number.isNaN(Date.parse(rawAnchor))?rawAnchor:today();
  const [snapshot,setSnapshot]=useState<AccountSnapshot|null>(null),[error,setError]=useState<string|null>(null);
  const [loading,setLoading]=useState(false),[reload,setReload]=useState(0);
  const interval=bounds({grain,anchorDate});
  useEffect(()=>{
    if(!token||tab!=='account')return;const controller=new AbortController();setLoading(true);setError(null);setSnapshot(null);
    accountRequest({grain,anchorDate},token,controller.signal).then(setSnapshot).catch(err=>{if(!controller.signal.aborted)setError(err.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[token,tab,grain,anchorDate,reload]);
  useEffect(()=>{
    if(!token)return;let pending:ReturnType<typeof setTimeout>|undefined;
    const topics=['strategy_spec.metrics','orders.fill','strategy_spec.reports'];
    const subscription=subscribeWebSocket({name:'report-performance',path:'/ws/events',tokenProvider:()=>token,
      onOpen:()=>{subscription.send({action:'subscribe',topics});setReload(v=>v+1);},
      onMessage:raw=>{try {const message=JSON.parse(raw);if(message.type==='event'&&topics.includes(String(message.event??''))){if(pending)clearTimeout(pending);pending=setTimeout(()=>setReload(v=>v+1),250);}}catch{/* Ignore heartbeat/non-JSON frames. */}},
    });
    return ()=>{subscription.send({action:'unsubscribe',topics});subscription.dispose();if(pending)clearTimeout(pending);};
  },[token]);
  return <div className={styles.page}>
    <div className={styles.tabs} role="tablist" aria-label="报表类型">
      {[['account','账户总览'],['combinations','组合回测'],['optimization','策略优化']].map(([id,label])=><button key={id} role="tab" aria-selected={tab===id} onClick={()=>setParams({tab:id,grain,anchorDate})}>{label}</button>)}
    </div>
    {tab==='account'?<>
      <PeriodNavigator period={{grain,anchorDate}} onChange={period=>setParams({tab,...period})}/>
      {loading&&<section className={styles.panel} aria-busy="true"><div className={styles.empty}>加载中…</div></section>}
      {error&&<div className={styles.notice} role="alert">{error} <button onClick={()=>setReload(v=>v+1)}>重试</button></div>}
      {!token&&<div className={styles.empty}>请登录后查看</div>}
      {snapshot&&snapshot.scope.from===interval.start&&snapshot.scope.toExclusive===interval.end&&!loading&&!error&&<AccountReport snapshot={snapshot} onAssess={ids=>setParams({tab:"optimization",grain,anchorDate,packages:ids.join(",")})}/>}
    </>:token?(tab==='combinations'?<CombinationReports token={token} refreshVersion={reload}/>:<OptimizationReports token={token} period={{grain,anchorDate}} packageIds={(params.get('packages')??'').split(',').filter(id=>/^\d+$/.test(id)).map(Number)} refreshVersion={reload}/>):<div className={styles.empty}>请登录后查看</div>}
  </div>;
}

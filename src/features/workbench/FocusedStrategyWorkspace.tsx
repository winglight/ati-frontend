import {wt, useWorkbenchLocale} from '@i18n/workbench';
import {useEffect,useState} from 'react';
import type {SpecStrategyCardView} from '@features/dashboard/components/SpecStrategiesPanel';
import {fetchSpecDeploymentPerformance,type SpecPerformanceDetailResponse} from '@services/specApi';
import {useAuthenticatedScope} from '../../hooks/useAuthenticatedScope';
import {resolveSpecStrategyAlert,specSubscriptionHealth} from '@utils/specStrategyHealth';
import styles from './FocusedStrategyWorkspace.module.css';
const money=(value:number|null|undefined)=>value==null?'—':`${value>=0?'+':''}${value.toFixed(2)}`;
export default function FocusedStrategyWorkspace({strategy,revision,onOpen,onToggle,busy}:{strategy:SpecStrategyCardView;revision:number;onOpen:()=>void;onToggle:()=>void;busy:boolean}){
  useWorkbenchLocale();
  const {scopeKey,getToken}=useAuthenticatedScope();
  const [period,setPeriod]=useState<'day'|'week'|'month'>('week');
  const [performance,setPerformance]=useState<SpecPerformanceDetailResponse|null>(null);
  const [error,setError]=useState<string|null>(null);
  const deployment=strategy.deployment;
  useEffect(()=>{
    const token=getToken();if(!scopeKey||!token)return;
    let active=true;setPerformance(null);setError(null);
    const end=new Date(),start=new Date(end);start.setDate(start.getDate()-(period==='day'?1:period==='week'?7:30));
    void fetchSpecDeploymentPerformance(token,deployment.deploymentId,{startTime:start.toISOString(),endTime:end.toISOString(),ordersPageSize:1}).then(result=>{if(active)setPerformance(result);}).catch(reason=>{if(active)setError(reason instanceof Error?reason.message:String(reason));});
    return()=>{active=false;};
  },[deployment.deploymentId,getToken,period,revision,scopeKey]);
  const alert=resolveSpecStrategyAlert(deployment,deployment.runtimeLogGroups);
  const subscriptions=specSubscriptionHealth(deployment,deployment.runtimeLogGroups);
  const daily=[...(performance?.byDay??[])].sort((a,b)=>a.date.localeCompare(b.date)).slice(-7);
  const largest=Math.max(1,...daily.map(day=>Math.abs(day.netPnl??0)));
  const events=Object.values(deployment.runtimeLogGroups??{}).flat().sort((a,b)=>(b.occurredAt??'').localeCompare(a.occurredAt??'')).slice(0,3);
  return <div className={styles.workspace}>
    <header><div><h2>{strategy.displayName}</h2><p>{strategy.symbol} · {deployment.versionLabel}</p></div><span>{deployment.status}</span></header>
    <section className={styles.decision}><small>{wt("当前执行决定")}</small><strong>{alert?.title??(typeof deployment.runtimeState.last_decision_action === 'string' ? deployment.runtimeState.last_decision_action : null)??(deployment.status==='running'?wt("等待决策"):wt("策略未运行"))}</strong>{alert?.detail?<p>{alert.detail}</p>:null}<button type="button" onClick={onOpen}>{wt("查看执行与问题 ›")}</button></section>
    <div className={styles.period} role="group" aria-label={wt("策略统计区间")}>{(['day','week','month'] as const).map((value,index)=><button type="button" key={value} aria-pressed={period===value} onClick={()=>setPeriod(value)}>{[wt("近一日"),wt("近一周"),wt("近一月")][index]}</button>)}</div>
    <div className={styles.metrics}><div><span>{wt("净已实现盈亏")}</span><strong data-tone={(performance?.netPnl??0)>=0?'positive':'negative'}>{money(performance?.netPnl)}</strong></div><div><span>{wt("已平仓交易")}</span><strong>{performance?.tradeCount??'—'}</strong></div><div><span>{wt("胜率")}</span><strong>{performance?.winRate==null?'—':`${(performance.winRate*100).toFixed(1)}%`}</strong></div></div>
    <section><h3>{wt("最近 7 个记录日")}</h3>{error?<p role="status">{error}</p>:daily.length?<div className={styles.bars}>{daily.map(day=><div key={day.date}><span>{money(day.netPnl)}</span><i data-tone={(day.netPnl??0)>=0?'positive':'negative'} style={{height:`${Math.max(2,Math.abs(day.netPnl??0)/largest*58)}px`}}/><small>{day.date.slice(5)}</small></div>)}</div>:<p>{wt("暂无可用日级绩效记录。")}</p>}</section>
    <section><h3>{wt("数据订阅")}</h3>{subscriptions.length?subscriptions.map(row=><div className={styles.row} key={row.id}><span>{String(row.binding.symbol??strategy.symbol)} · {row.label}</span><strong>{row.status}</strong></div>):<p>{wt("当前策略未声明数据订阅。")}</p>}</section>
    <section><h3>{wt("最近运行事件")}</h3>{events.length?events.map((event,index)=><button className={styles.event} type="button" key={event.id??index} onClick={onOpen}><span>{event.eventName}</span><small>{event.occurredAt?new Date(event.occurredAt).toLocaleTimeString():'—'} ›</small></button>):<p>{wt("暂无运行事件。")}</p>}</section>
    <footer><button type="button" onClick={onOpen}>{wt("完整详情")}</button><button type="button" disabled={busy||deployment.status==='starting'} onClick={onToggle}>{busy?wt("处理中…"):deployment.status==='running'?wt("停止策略"):wt("启动策略")}</button></footer>
  </div>;
}

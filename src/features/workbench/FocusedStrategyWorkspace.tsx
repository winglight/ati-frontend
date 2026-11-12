import {today, performanceRange} from '@features/reports/period';
import {todayRealizedPnl, type StrategyDailyMetric} from '@utils/strategyDailyMetric';
import {wt, useWorkbenchLocale} from '@i18n/workbench';
import {useEffect, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {useTranslation} from '@i18n';
import type {SpecStrategyCardView} from '@features/dashboard/components/SpecStrategiesPanel';
import {fetchSpecDeploymentPerformance, type SpecPerformanceDetailResponse} from '@services/specApi';
import {useAuthenticatedScope} from '../../hooks/useAuthenticatedScope';
import {resolveSpecStrategyAlert, specSubscriptionHealth} from '@utils/specStrategyHealth';
import WorkspaceIcon from './WorkspaceIcon';
import styles from './FocusedStrategyWorkspace.module.css';
const money = (value:number|null|undefined) => value == null ? '—' : `${value >= 0 ? '+' : ''}${value.toLocaleString('en-US', {minimumFractionDigits:2,maximumFractionDigits:2})}`;
interface Props {
  dailyMetric?: StrategyDailyMetric | null;
  strategy: SpecStrategyCardView; revision: number; onOpen:()=>void; onToggle:()=>void; busy:boolean;
  onChart?:()=>void; onLogs:()=>void; onPerformance:()=>void;
}
export default function FocusedStrategyWorkspace({dailyMetric, strategy, revision, onOpen, onToggle, busy, onChart, onLogs, onPerformance}:Props) {
  useWorkbenchLocale();
  const {t, i18n} = useTranslation();
  const en = (i18n.resolvedLanguage ?? i18n.language).startsWith('en');
  const l = (english:string, chinese:string) => en ? english : chinese;
  const navigate = useNavigate();
  const {scopeKey, getToken} = useAuthenticatedScope();
  const [period, setPeriod] = useState<'day'|'week'|'month'>('day');
  const [performance, setPerformance] = useState<SpecPerformanceDetailResponse|null>(null);
  const [error, setError] = useState<string|null>(null);
  const deployment = strategy.deployment;
  useEffect(() => {
    const token = getToken(); if (!scopeKey || !token) return;
    let active = true; setPerformance(null); setError(null);
    const range = performanceRange({grain:period,anchorDate:today()});
    void fetchSpecDeploymentPerformance(token, deployment.deploymentId, {...range,ordersPageSize:1})
      .then(result => {if(active) setPerformance(result);})
      .catch(reason => {if(active) setError(reason instanceof Error ? reason.message : String(reason));});
    return () => {active = false;};
  }, [deployment.deploymentId, getToken, period, revision, scopeKey]);
  const realizedToday = todayRealizedPnl(dailyMetric, deployment.deploymentId);
  const alert = resolveSpecStrategyAlert(deployment, deployment.runtimeLogGroups);
  const subscriptions = specSubscriptionHealth(deployment, deployment.runtimeLogGroups);
  const daily = [...(performance?.byDay ?? [])].sort((a,b) => a.date.localeCompare(b.date)).slice(-7);
  const largest = Math.max(1, ...daily.map(day => Math.abs(day.netPnl ?? 0)));
  return <div className={styles.workspace}>
    <div className={styles.decision}><span data-running={deployment.status === 'running'}>{t(deployment.status === 'running' ? 'spec_panel.status.running' : deployment.status === 'starting' ? 'spec_panel.status.starting' : 'spec_panel.status.stopped')}</span><button type="button" onClick={onOpen}>{alert?.title ?? (typeof deployment.runtimeState.last_decision_action === 'string' ? deployment.runtimeState.last_decision_action : null) ?? (deployment.status === 'running' ? wt('等待决策') : wt('策略未运行'))}</button></div>
    <div className={styles.period}><span>{l('Strategy performance','策略绩效')}</span><div role="group" aria-label={wt('策略统计区间')}>{(['day','week','month'] as const).map((value,index) => <button type="button" key={value} aria-pressed={period === value} onClick={() => setPeriod(value)}>{[l('Today','今日'),l('This week','本周'),l('This month','本月')][index]}</button>)}</div></div>
    <div className={styles.metrics}>
      <div><span>{l('Today’s net realized PnL','今日净已实现盈亏')}</span><strong data-tone={realizedToday == null ? undefined : realizedToday >= 0 ? 'positive' : 'negative'}>{money(realizedToday)}</strong><small>{dailyMetric?.deploymentId === deployment.deploymentId ? dailyMetric.tradingDate ?? '—' : '—'} · {l('New York market day · includes fees','纽约市场日 · 含手续费')}</small></div>
      <div><span>{wt('胜率')}</span><strong>{performance?.winRate == null ? '—' : `${(performance.winRate * 100).toFixed(1)}%`}</strong></div>
      <div><span>{l('Max drawdown','最大回撤')}</span><strong>{performance?.maxDrawdown == null ? '—' : performance.maxDrawdown.toLocaleString('en-US', {maximumFractionDigits:2})}</strong></div>
      <div><span>{l('Closed trades','平仓交易')}</span><strong>{performance?.tradeCount ?? '—'}<small>{l(' trades',' 笔')}</small></strong></div>
    </div>
    <section className={styles.history}><div><h3>{l('Recent recorded days','最近记录日')}</h3><span>{l('Realized','已实现')} · USD</span></div>{error ? <p role="status">{error}</p> : daily.length ? <div className={styles.bars}>{daily.map(day => <div key={day.date}><span>{money(day.netPnl)}</span><i data-tone={(day.netPnl ?? 0) >= 0 ? 'positive' : 'negative'} style={{height:`${Math.max(2,Math.abs(day.netPnl ?? 0) / largest * 58)}px`}}/><small>{day.date.slice(5)}</small></div>)}</div> : <p>{wt('暂无可用日级绩效记录。')}</p>}</section>
    <div className={styles.dataStatus}><span>◉ {l('Data','数据')} {subscriptions[0]?.status ?? '—'}</span><span>{performance?.openPositionGroupCount ?? '—'} {l('open groups','持仓组')}</span><button type="button" onClick={onLogs}>{l('Logs','日志')}</button></div>
    <footer><button type="button" disabled={!onChart} onClick={onChart}><WorkspaceIcon name="reports" size={16}/>{l('Chart','K线')}</button><button type="button" onClick={onOpen}>{wt('完整详情')}</button><button type="button" disabled={busy || deployment.status === 'starting'} onClick={onToggle}>{busy ? wt('处理中…') : deployment.status === 'running' ? l('Stop','停止') : l('Start','启动')}</button></footer>
    <nav className={styles.links}><button type="button" onClick={onOpen}>{l('Configuration / deploy','配置 / 部署')}</button><button type="button" onClick={onPerformance}>{l('All strategy performance','全部策略绩效')}</button><button type="button" onClick={() => navigate('/spec-runtime')}>{wt('策略库')}</button></nav>
  </div>;
}


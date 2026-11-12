import StrategyIdentity from '@components/strategy/StrategyIdentity';
import {useTranslation} from '@i18n';
import {todayRealizedPnl} from '@utils/strategyDailyMetric';
import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { useState, type ReactNode } from 'react';
import type { SpecStrategyCardView, StrategyDetailTarget } from '@features/dashboard/components/SpecStrategiesPanel';
import type { OrderItem, PositionItem } from '@features/dashboard/types';
import { resolveSpecStrategyAlert } from '@utils/specStrategyHealth';
import styles from './StrategyInspector.module.css';

export default function StrategyInspector({ strategy, positions, orders, onOpenDetail, copilot }: {
  strategy: SpecStrategyCardView | null;
  positions: PositionItem[];
  orders: OrderItem[];
  onOpenDetail: (target?: StrategyDetailTarget) => void;
  copilot?: ReactNode;
}) {
  useWorkbenchLocale();
  const {i18n} = useTranslation();
  const en = (i18n.resolvedLanguage ?? i18n.language).startsWith('en');
  const [tab, setTab] = useState<'overview' | 'events' | 'configuration'>('overview');
  const [copilotOpen, setCopilotOpen] = useState(false);
  const showingCopilot = Boolean(copilot) && copilotOpen;
  const deployment = strategy?.deployment;
  const realizedToday = strategy && deployment ? todayRealizedPnl({deploymentId:deployment.deploymentId,tradingDate:strategy.tradingDate,dailyPnl:strategy.dailyPnl ?? null},deployment.deploymentId) : null;
  const alert = deployment ? resolveSpecStrategyAlert(deployment, deployment.runtimeLogGroups) : null;
  const linkedOrders = orders.filter((order) => order.deploymentId === deployment?.deploymentId);
  // Match the orders API's active scope, which includes filled orders.
  const activeOrders = linkedOrders.filter((order) => !['cancelled', 'inactive', 'rejected'].includes(order.status));
  // Account net positions alone cannot prove strategy ownership.
  const symbolPositions = positions.filter((position) => position.symbol === strategy?.symbol && Number.isFinite(position.quantity) && position.quantity !== 0);
  return <aside className={styles.inspector} aria-label={wt("当前策略摘要")}>
    <header className={styles.header}>
      {copilot ? <div className={styles.viewButtons}>
        <button type="button" aria-pressed={!showingCopilot} onClick={()=>setCopilotOpen(false)}>{wt("当前策略")}</button>
        <button type="button" aria-pressed={showingCopilot} onClick={()=>setCopilotOpen(true)}>Copilot</button>
      </div> : wt("当前策略")}
      {!showingCopilot && <span>{deployment?.status ?? wt("未选择")}</span>}
    </header>
    {showingCopilot ? <div className={styles.conversation}>{copilot}</div> : !strategy || !deployment ? <div className={styles.empty}>{wt("从左侧选择策略，查看当前状态、待处理问题与执行上下文。")}</div> : <>
      <div className={styles.identity}><h2>{strategy.displayName}</h2><StrategyIdentity deployment={deployment} symbol={strategy.symbol}/></div>
      <div className={styles.tabs} role="tablist" aria-label={wt("策略摘要")}>
        {(['overview', 'events', 'configuration'] as const).map((value, index) => <button type="button" key={value} role="tab" aria-selected={tab === value} onClick={() => setTab(value)}>{[wt("概览"), wt("最近事件"), wt("配置")][index]}</button>)}
      </div>
      <div className={styles.body}>
        {alert ? <div className={styles.alert}><strong>{alert.title}</strong><p>{alert.detail}</p><button type="button" onClick={()=>onOpenDetail(alert.target==='events'?'events':'configuration')}>{wt("查看影响与处理入口 →")}</button></div> : <p className={styles.status}>{deployment.status === 'running' ? wt("策略运行中，等待或处理下一次决策。") : wt("策略当前未运行。")}</p>}
        {tab === 'overview' ? <>
          <dl className={styles.metrics}><div><dt>{en ? 'Today’s net realized PnL' : '今日净已实现盈亏'}</dt><dd data-tone={realizedToday==null||realizedToday===0?'neutral':realizedToday>0?'positive':'negative'}>{realizedToday == null ? '—' : `${realizedToday >= 0 ? '+' : ''}${realizedToday.toFixed(2)}`}</dd></div><div><dt>{wt("本页活动订单")}</dt><dd>{activeOrders.length}</dd></div><div><dt>{wt("同品种账户持仓")}</dt><dd>{symbolPositions.length}</dd></div><div><dt>{wt("最近心跳")}</dt><dd className={styles.timestamp}>{deployment.lastHeartbeatAt ? new Date(deployment.lastHeartbeatAt).toLocaleTimeString() : '—'}</dd></div></dl>
          <p className={styles.hint}>{strategy.tradingDate ?? '—'} · {en ? 'New York market day · includes fees' : '纽约市场日 · 含手续费'}</p>
          {realizedToday == null && <p className={styles.hint} role="status">
            {strategy.metricsError || wt("盈亏数据不可用，请查看策略详情中的账本质量；不以零代替缺失数据。")}
            {strategy.qualityIssueCodes?.length ? ` (${strategy.qualityIssueCodes.join(', ')})` : ''}
          </p>}
          <p className={styles.hint}>{wt("委托数量限当前已载入页；同品种账户净持仓不代表策略归属。完整持仓、盈亏与账本质量见策略详情。")}</p>
        </> : null}
        {tab === 'events' ? <div className={styles.events}>{Object.values(deployment.runtimeLogGroups ?? {}).flat().slice(0, 3).map((event, index) => <article key={event.id ?? index}><strong>{event.eventName}</strong><p>{event.occurredAt ?? '—'}</p></article>)}<button type="button" onClick={()=>onOpenDetail('events')}>{wt("完整运行事件 →")}</button></div> : null}
        {tab === 'configuration' ? <dl className={styles.config}><dt>{wt("策略包")}</dt><dd>{deployment.packageKey}</dd><dt>{wt("版本")}</dt><dd>{deployment.versionLabel}</dd><dt>{wt("订阅")}</dt><dd>{deployment.subscriptionBindings.map((binding) => `${binding.symbol ?? strategy.symbol} ${binding.timeframe ?? binding.stream}`).join(' / ') || wt("暂无订阅")}</dd>{deployment.packageType!=='ML_STRATEGY_PACKAGE'?<><dt>{wt("参数编辑")}</dt><dd><button type="button" onClick={()=>onOpenDetail('configuration')}>{wt("打开运行配置")}</button></dd></>:null}</dl> : null}
      </div>
      <footer className={styles.footer}><button type="button" onClick={()=>onOpenDetail('overview')}>{wt("完整详情 ↗")}</button></footer>
    </>}
  </aside>;
}


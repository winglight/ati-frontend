import { useState } from 'react';
import Modal from '@components/modals/Modal';
import type { AccountSnapshot, Strategy, ReportingScope } from './reportsApi';
import styles from './Reports.module.css';
import { reportMetricsAvailable } from './reportingScope';

export function money(value: string | number | null | undefined, currency?: string | null) {
  if (value == null) return '—';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  const plain = amount.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});
  return currency && /^[A-Z]{3}$/.test(currency) ? new Intl.NumberFormat(undefined,{style:'currency',currency}).format(amount) : `${currency?`${currency} `:''}${plain}`;
}
export const percent = (value: number | null) => value == null ? '—' : `${(value*100).toFixed(1)}%`;
export const tone = (value: string | null) => value == null ? '' : Number(value)<0 ? styles.negative : styles.positive;
function Curve({ points }: { points: AccountSnapshot['byDay'] }) {
  const valid = points.filter(p=>p.cumulativePnl!=null);
  if (!valid.length) return <div className={styles.empty}>暂无可计算的曲线</div>;
  const values = valid.map(p=>Number(p.cumulativePnl));
  const lo = Math.min(0,...values), hi = Math.max(0,...values), span = hi-lo || 1;
  const x = (i: number) => 56 + i/Math.max(points.length-1,1)*660;
  const y = (value: number) => 210-(value-lo)/span*175;
  const segments: string[] = []; let segment: string[] = [];
  points.forEach((p,i)=>{if(p.cumulativePnl==null){if(segment.length)segments.push(segment.join(' '));segment=[];}else segment.push(`${x(i)},${y(Number(p.cumulativePnl))}`);});
  if(segment.length)segments.push(segment.join(' '));
  return <svg className={styles.chart} viewBox="0 0 750 240" role="img" aria-label="累计已实现净PnL">
    {[lo,(lo+hi)/2,hi].map((v,i)=><g key={i}><line x1="56" x2="716" y1={y(v)} y2={y(v)} stroke="var(--color-border-subtle)"/><text x="48" y={y(v)+4} textAnchor="end">{Math.round(v)}</text></g>)}
    {segments.map((line,i)=><polyline key={i} points={line} fill="none" stroke="var(--color-primary)" strokeWidth="2.2"/>)}
    {points.map((p,i)=>p.cumulativePnl!=null ? <circle key={p.date} cx={x(i)} cy={y(Number(p.cumulativePnl))} r="3" fill="var(--color-primary)"><title>{p.date} · {money(p.cumulativePnl,p.currency)}</title></circle> : null)}
    <text x="56" y="235">{points[0]?.date}</text><text x="716" y="235" textAnchor="end">{points[points.length-1]?.date}</text>
  </svg>;
}
function ScopeNotice({ scope }: { scope?: ReportingScope }) {
  if (!scope) return null;
  const reasons: Record<string, string> = {
    UNMATCHED_OPENING_REMAINDER: '未配对开仓余量',
    UNMATCHED_CLOSING_REMAINDER: '未配对平仓余量',
  };
  return <div className={styles.notice} role="status">
    <strong>PAPER 配对成交范围</strong>：仅统计已验证配对的成交，不代表完整账户收益。
    已配对 {scope.matchedExecutionCount} 笔成交；排除 {scope.excludedExecutionCount} 笔未配对成交（数量 {scope.excludedQuantity}）。
    {!scope.hasMatchedTrades && <span>当前范围暂无配对成交，收益指标不可用。</span>}
    {scope.exclusions.length > 0 && <details><summary>查看排除原因</summary><ul>
      {scope.exclusions.map((item, index) => <li key={`${item.fillId}:${index}`}>
        {item.fillId} · {reasons[item.reason] ?? item.reason} · 数量 {item.quantity}
      </li>)}
    </ul></details>}
  </div>;
}
export default function AccountReport({ snapshot }: { snapshot: AccountSnapshot }) {
  const [strategy, setStrategy] = useState<Strategy | null>(null);
  const m=snapshot.metrics;
  const selected = strategy ? snapshot.strategies.find(s=>s.strategyId===strategy.strategyId) ?? null : null;
  return <>
    <ScopeNotice scope={snapshot.reportingScope}/>
    {snapshot.quality.status==='INCOMPLETE' && <div className={styles.notice} role="alert">计算不完整：{[...new Set(snapshot.quality.issues.map(i=>i.code))].join('、') || '币种需要换算'}。缺失项恢复后自动重算。</div>}
    <div className={styles.metrics}>
      {[["已实现净 PnL",money(m.netRealizedPnl,m.currency)],["完整交易轮次",reportMetricsAvailable(snapshot.quality, snapshot.reportingScope)?m.tradeCount:'—'],["胜率",percent(m.winRate)],["交易费用",money(m.fees,m.currency)]].map(([label,value])=><div className={styles.metric} key={label}><span>{label}</span><strong className={label==='已实现净 PnL'?tone(m.netRealizedPnl):''}>{value}</strong></div>)}
    </div>
    <div className={styles.columns}>
      <section className={styles.panel}><h3>累计已实现净 PnL</h3><Curve points={reportMetricsAvailable(snapshot.quality, snapshot.reportingScope) ? snapshot.byDay : []}/></section>
      <section className={styles.panel}><h3>范围与对账</h3><dl>
        <dt>日期范围</dt><dd>{snapshot.scope.from} 起</dd>
        <dt>手工 / 未归因</dt><dd>{money(snapshot.reconciliation.manualAndUnattributed,m.currency)}</dd>
        <dt>归属计算</dt><dd>{snapshot.reportingScope ? (reportMetricsAvailable(snapshot.quality, snapshot.reportingScope) ? '配对范围可用' : '配对范围不可用') : snapshot.quality.status==='COMPLETE'?'已完成':'待核对'}</dd>
        <dt>券商对账差异</dt><dd>{money(snapshot.reconciliation.brokerDelta,m.currency)}</dd>
        <dt>报表时间</dt><dd>America/New_York</dd>
      </dl></section>
    </div>
    <section className={styles.panel}><h3>策略贡献</h3><table className={styles.table}>
      <thead><tr><th>策略 / 版本</th><th>净 PnL</th><th>完整交易轮次</th><th>胜率</th><th>费用</th><th/></tr></thead>
      <tbody>{snapshot.strategies.map(s=><tr key={s.strategyId}><td><strong>{s.name}</strong>{s.reportingScope && <small>PAPER 配对范围 · 排除 {s.reportingScope.excludedExecutionCount} 笔</small>}<small>{[...new Set(s.versions.map(v=>v.versionId==null?'—':`版本 ${v.versionId}`))].join(' · ')}</small></td><td className={tone(s.netRealizedPnl)}>{money(s.netRealizedPnl,s.currency)}</td><td>{reportMetricsAvailable(s.quality, s.reportingScope)?s.tradeCount:'—'}</td><td>{percent(s.winRate)}</td><td>{money(s.fees,s.currency)}</td><td><button onClick={()=>setStrategy(s)}>版本明细</button></td></tr>)}</tbody>
    </table>{!snapshot.strategies.length && <div className={styles.empty}>当前范围暂无策略成交</div>}</section>
    <Modal open={Boolean(selected)} onClose={()=>setStrategy(null)} title={selected?.name ?? '版本明细'} size="lg">
      <ScopeNotice scope={selected?.reportingScope}/>
      <table className={styles.table}><thead><tr><th>版本 / 部署</th><th>净 PnL</th><th>完整交易轮次</th><th>胜率</th><th>费用</th></tr></thead><tbody>{selected?.versions.map(v=><tr key={`${v.ownerId}:${v.versionId}`}><td>{v.versionId ?? '—'}<small>{v.ownerId}</small></td><td>{money(v.netRealizedPnl,v.currency)}</td><td>{v.quality==='INCOMPLETE'?'—':v.tradeCount}</td><td>{percent(v.winRate)}</td><td>{money(v.fees,v.currency)}</td></tr>)}</tbody></table>
    </Modal>
  </>;
}

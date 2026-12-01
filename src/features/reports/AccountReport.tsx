import { useId, useState } from 'react';
import { useTranslation } from '@i18n';
import type { TFunction } from 'i18next';
import Modal from '@components/modals/Modal';
import type { AccountSnapshot, Strategy, ReportingScope, ReportExclusion } from './reportsApi';
import styles from './Reports.module.css';
import CopilotPerformance from './CopilotPerformance';
import { reportMetricsAvailable } from './reportingScope';

export function money(value: string | number | null | undefined, currency?: string | null, locale?: string) {
  if (value == null) return '—';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  const plain = amount.toLocaleString(locale,{minimumFractionDigits:2,maximumFractionDigits:2});
  return currency && /^[A-Z]{3}$/.test(currency) ? new Intl.NumberFormat(locale,{style:'currency',currency}).format(amount) : `${currency?`${currency} `:''}${plain}`;
}
export const percent = (value: number | null) => value == null ? '—' : `${(value*100).toFixed(1)}%`;
export const tone = (value: string | null) => value == null ? '' : Number(value)<0 ? styles.negative : styles.positive;
function Curve({ points }: { points: AccountSnapshot['byDay'] }) {
  const { t, i18n } = useTranslation();
  const valid = points.filter(p=>p.cumulativePnl!=null);
  if (!valid.length) return <div className={styles.empty}>{t('reports.account.curveEmpty')}</div>;
  const values = valid.map(p=>Number(p.cumulativePnl));
  const lo = Math.min(0,...values), hi = Math.max(0,...values), span = hi-lo || 1;
  const x = (i: number) => 56 + i/Math.max(points.length-1,1)*660;
  const y = (value: number) => 210-(value-lo)/span*175;
  const segments: string[] = []; let segment: string[] = [];
  points.forEach((p,i)=>{if(p.cumulativePnl==null){if(segment.length)segments.push(segment.join(' '));segment=[];}else segment.push(`${x(i)},${y(Number(p.cumulativePnl))}`);});
  if(segment.length)segments.push(segment.join(' '));
  return <svg className={styles.chart} viewBox="0 0 750 240" role="img" aria-label={t('reports.account.cumulativePnl')}>
    {[lo,(lo+hi)/2,hi].map((v,i)=><g key={i}><line x1="56" x2="716" y1={y(v)} y2={y(v)} stroke="var(--color-border-subtle)"/><text x="48" y={y(v)+4} textAnchor="end">{Math.round(v)}</text></g>)}
    {segments.map((line,i)=><polyline key={i} points={line} fill="none" stroke="var(--color-primary)" strokeWidth="2.2"/>)}
    {points.map((p,i)=>p.cumulativePnl!=null ? <circle key={p.date} cx={x(i)} cy={y(Number(p.cumulativePnl))} r="3" fill="var(--color-primary)"><title>{p.date} · {money(p.cumulativePnl,p.currency,i18n.resolvedLanguage)}</title></circle> : null)}
    <text x="56" y="235">{points[0]?.date}</text><text x="716" y="235" textAnchor="end">{points[points.length-1]?.date}</text>
  </svg>;
}
const executionTimeFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset',
});
function executionTime(t: TFunction, value?: string | null) {
  if (!value?.trim()) return t('reports.account.missing');
  // A timestamp without an offset must not be silently interpreted in the browser's time zone.
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value.trim())) return t('reports.account.incompleteTime');
  const date = new Date(value.trim());
  if (Number.isNaN(date.getTime())) return t('reports.account.invalidTime');
  const parts = Object.fromEntries(executionTimeFormat.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} ${parts.timeZoneName} · America/New_York`;
}
function decimalText(value?: string | null) {
  // Preserve execution precision instead of rounding prices to two currency decimals.
  const text = value?.trim();
  return text && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(text) ? text : '—';
}
const exclusionReasons: Record<string, { label: string; explanation: string }> = {
  UNMATCHED_OPENING_REMAINDER: {
    label: 'reports.account.openingRemainder',
    explanation: 'reports.account.openingExplanation',
  },
  UNMATCHED_CLOSING_REMAINDER: {
    label: 'reports.account.closingRemainder',
    explanation: 'reports.account.closingExplanation',
  },
};
function ExcludedExecution({ item }: { item: ReportExclusion }) {
  const { t } = useTranslation();
  const reason = Object.prototype.hasOwnProperty.call(exclusionReasons, item.reason) ? exclusionReasons[item.reason] : undefined;
  const side = item.side?.trim().toUpperCase();
  const price = decimalText(item.price);
  const currency = item.currency?.trim();
  const version = item.versionId == null ? '' : String(item.versionId).trim();
  return <li className={styles.exclusionItem}>
    <div className={styles.exclusionHeading}>
      <strong>{item.symbol?.trim() || t('reports.account.missingSymbol')}</strong>
      <span>{side === 'BUY' ? t('reports.account.buy') : side === 'SELL' ? t('reports.account.sell') : t('reports.account.missingSide')}</span>
      <span className={styles.exclusionReason}>{t(reason?.label ?? 'reports.account.unmatchedExecution')}</span>
    </div>
    <p className={styles.exclusionExplanation}>{t(reason?.explanation ?? 'reports.account.unknownExclusion')}</p>
    <dl className={styles.exclusionFacts}>
      <div className={styles.exclusionTime}><dt>{t('reports.account.executionTime')}</dt><dd>{executionTime(t, item.at)}</dd></div>
      <div><dt>{t('reports.account.executionQuantity')}</dt><dd>{decimalText(item.fillQuantity)}</dd></div>
      <div><dt>{t('reports.account.unmatchedQuantity')}</dt><dd>{decimalText(item.quantity)}</dd></div>
      <div><dt>{t('reports.account.executionPrice')}</dt><dd>{price}{price !== '—' && currency ? ` ${currency}` : ''}</dd></div>
      {item.strategyName?.trim() && <div><dt>{t('reports.account.strategy')}</dt><dd>{item.strategyName.trim()}</dd></div>}
      {version && <div><dt>{t('reports.account.strategyVersion')}</dt><dd>{version}</dd></div>}
      {item.orderId?.trim() && <div><dt>{t('reports.account.orderId')}</dt><dd>{item.orderId.trim()}</dd></div>}
    </dl>
    <div className={styles.exclusionId}>{t('reports.account.fillId', { id: item.fillId || t('reports.account.missing') })}</div>
    {!reason && item.reason && <div className={styles.exclusionId}>{t('reports.account.reasonCode', { code: item.reason })}</div>}
  </li>;
}
function ScopeNotice({ scope }: { scope?: ReportingScope }) {
  const { t } = useTranslation();
  if (!scope) return null;
  return <div className={styles.notice} role="status">
    <strong>{t('reports.account.matchedScope')}</strong>{' '}{t('reports.account.scopeExplanation')}
    {' '}{t('reports.account.scopeCounts', { matched: scope.matchedExecutionCount, excluded: scope.excludedExecutionCount, quantity: scope.excludedQuantity })}
    {!scope.hasMatchedTrades && <span>{t('reports.account.noMatchedTrades')}</span>}
    {scope.exclusions.length > 0 && <details className={styles.exclusionDetails}><summary>{t('reports.account.showExclusions')}</summary><ul className={styles.exclusionList}>
      {scope.exclusions.map((item, index) => <ExcludedExecution key={`${item.fillId}:${index}`} item={item} />)}
    </ul></details>}
  </div>;
}
export default function AccountReport({ snapshot, onAssess, copilot }: {
  snapshot: AccountSnapshot; onAssess?: (ids: number[]) => void;
  copilot?: { token: string; refreshVersion: number };
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const [chosen,setChosen]=useState<number[]>([]);
  const [strategy, setStrategy] = useState<Strategy | null>(null);
  const [showCopilot, setShowCopilot] = useState(false);
  const copilotDetailsId = useId();
  const hasCopilot = snapshot.strategies.some(item => item.strategyId === 'owner:copilot');
  const copilotDetailsButton = copilot && <button type="button" aria-expanded={showCopilot}
    aria-controls={showCopilot ? copilotDetailsId : undefined} onClick={() => setShowCopilot(open => !open)}>
    {t('reports.account.copilotDetails')}
  </button>;
  const visibleChosen=chosen.filter(id=>snapshot.strategies.some(item=>item.packageId===id));
  const m=snapshot.metrics;
  const selected = strategy ? snapshot.strategies.find(s=>s.strategyId===strategy.strategyId) ?? null : null;
  return <>
    <ScopeNotice scope={snapshot.reportingScope}/>
    {snapshot.quality.status==='INCOMPLETE' && <div className={styles.notice} role="alert">{t('reports.account.incomplete', { issues: [...new Set(snapshot.quality.issues.map(i=>i.code))].join(', ') || t('reports.account.currencyConversion') })}</div>}
    <div className={styles.metrics}>
      {[[t('reports.account.netRealizedPnl'),money(m.netRealizedPnl,m.currency,locale)],[t('reports.account.tradeCount'),reportMetricsAvailable(snapshot.quality, snapshot.reportingScope)?m.tradeCount:'—'],[t('reports.account.winRate'),percent(m.winRate)],[t('reports.account.tradingFees'),money(m.fees,m.currency,locale)]].map(([label,value], index)=><div className={styles.metric} key={label}><span>{label}</span><strong className={index===0?tone(m.netRealizedPnl):''}>{value}</strong></div>)}
    </div>
    <div className={styles.columns}>
      <section className={styles.panel}><h3>{t('reports.account.cumulativePnl')}</h3><Curve points={reportMetricsAvailable(snapshot.quality, snapshot.reportingScope) ? snapshot.byDay : []}/></section>
      <section className={styles.panel}><h3>{t('reports.account.rangeAndReconciliation')}</h3><dl>
        <dt>{t('reports.account.dateRange')}</dt><dd>{t('reports.account.fromDate', { date: snapshot.scope.from })}</dd>
        <dt>{t('reports.account.manualUnattributed')}</dt><dd>{money(snapshot.reconciliation.manualAndUnattributed,m.currency,locale)}</dd>
        <dt>{t('reports.account.attribution')}</dt><dd>{snapshot.reportingScope ? (reportMetricsAvailable(snapshot.quality, snapshot.reportingScope) ? t('reports.account.matchedAvailable') : t('reports.account.matchedUnavailable')) : snapshot.quality.status==='COMPLETE'?t('reports.account.complete'):t('reports.account.pendingReview')}</dd>
        <dt>{t('reports.account.brokerDelta')}</dt><dd>{money(snapshot.reconciliation.brokerDelta,m.currency,locale)}</dd>
        <dt>{t('reports.account.reportTime')}</dt><dd>America/New_York</dd>
      </dl></section>
    </div>
    <section className={styles.panel}><div className={styles.toolbar}><h3>{t('reports.account.strategyContribution')}</h3>{onAssess&&<button disabled={!visibleChosen.length} onClick={()=>onAssess(visibleChosen)}>{t('reports.account.assessSelected', { count: visibleChosen.length })}</button>}</div><table className={styles.table}>
      <thead><tr><th>{t('reports.account.strategyAndVersion')}</th><th>{t('reports.account.netPnl')}</th><th>{t('reports.account.tradeCount')}</th><th>{t('reports.account.winRate')}</th><th>{t('reports.account.fees')}</th><th/></tr></thead>
      <tbody>{snapshot.strategies.map(s => {
        const isCopilot = s.strategyId === 'owner:copilot';
        return <tr key={s.strategyId}>
          <td>
            {onAssess && s.packageId != null && <input type="checkbox" aria-label={t('reports.account.selectStrategy', { name: s.name })}
              checked={chosen.includes(s.packageId)} onChange={e => setChosen(current => e.target.checked
                ? [...current, s.packageId!] : current.filter(id => id !== s.packageId))}/>}
            <strong>{s.name}</strong>
            {s.reportingScope && <small>{t('reports.account.strategyScope', { count: s.reportingScope.excludedExecutionCount })}</small>}
            {!isCopilot && <small>{[...new Set(s.versions.map(v => v.versionId == null ? '—' : t('reports.account.version', { id: v.versionId })))].join(' · ')}</small>}
          </td>
          <td className={tone(s.netRealizedPnl)}>{money(s.netRealizedPnl, s.currency, locale)}</td>
          <td>{reportMetricsAvailable(s.quality, s.reportingScope) ? s.tradeCount : '—'}</td>
          <td>{percent(s.winRate)}</td>
          <td>{money(s.fees, s.currency, locale)}</td>
          <td>{isCopilot ? copilotDetailsButton : <button onClick={() => setStrategy(s)}>{t('reports.account.versionDetails')}</button>}</td>
        </tr>;
      })}
      {copilot && !hasCopilot && <tr>
        <td><strong>Copilot</strong></td><td>—</td><td>—</td><td>—</td><td>—</td><td>{copilotDetailsButton}</td>
      </tr>}
      </tbody>
    </table>
    {!copilot && !snapshot.strategies.length && <div className={styles.empty}>{t('reports.account.noStrategyTrades')}</div>}
    {copilot && showCopilot && <CopilotPerformance id={copilotDetailsId} token={copilot.token}
      from={snapshot.scope.from} toExclusive={snapshot.scope.toExclusive} refreshVersion={copilot.refreshVersion}/>}
    </section>
    <Modal open={Boolean(selected)} onClose={()=>setStrategy(null)} title={selected?.name ?? t('reports.account.versionDetails')} size="lg">
      <ScopeNotice scope={selected?.reportingScope}/>
      <table className={styles.table}><thead><tr><th>{t('reports.account.versionAndDeployment')}</th><th>{t('reports.account.netPnl')}</th><th>{t('reports.account.tradeCount')}</th><th>{t('reports.account.winRate')}</th><th>{t('reports.account.fees')}</th></tr></thead><tbody>{selected?.versions.map(v=><tr key={`${v.ownerId}:${v.versionId}`}><td>{v.versionId ?? '—'}<small>{v.ownerId}</small></td><td>{money(v.netRealizedPnl,v.currency,locale)}</td><td>{v.quality==='INCOMPLETE'?'—':v.tradeCount}</td><td>{percent(v.winRate)}</td><td>{money(v.fees,v.currency,locale)}</td></tr>)}</tbody></table>
    </Modal>
  </>;
}

import type { PnLReportingScope } from '@services/pnlCalendarApi';
import { useTranslation } from '@i18n';
import styles from './PnLCalendarPage.module.css';

export default function PnlMatchedScopeNotice({ scope }: { scope: PnLReportingScope }) {
  const { i18n } = useTranslation();
  const english = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
  const text = (en: string, zh: string) => english ? en : zh;
  return <section className={styles.availabilityNotice} role="status" aria-label={text('Matched trades scope', '已配对交易统计范围')}>
    <strong>{scope.hasMatchedTrades ? text('Matched trades only', '已配对交易') : text('No matched trades', '无已配对交易')}</strong>
    <p>{text('PAPER: realized PnL includes only matched opening and closing quantities and their allocated fees. This is not complete account PnL. Open positions are not realized PnL.', 'PAPER：仅统计已配对开平仓数量及其分摊费用的已实现盈亏，不代表完整账户盈亏。未平仓部分不计入已实现盈亏。')}</p>
    <p>{text('Matched trades only; sharing is not supported yet.', '仅已配对交易统计，暂不支持分享。')}</p>
    {scope.hasMatchedTrades && scope.excludedExecutionCount > 0 ? <p>{text('Partial coverage (PARTIAL)', '部分覆盖（PARTIAL）')}</p> : null}
    <p>{text('Excluded executions', '已排除成交')}: {scope.excludedExecutionCount} · {text('Excluded quantity', '排除数量')}: {scope.excludedQuantity}</p>
    {scope.exclusions.length > 0 ? <details>
      <summary>{text('Exclusion reasons', '查看排除原因')}</summary>
      <ul>{scope.exclusions.map((item, index) => <li key={`${item.fillId}-${index}`}>
        <strong>{item.reason}</strong> · {text('Quantity', '数量')}: {item.quantity} · fillId: {item.fillId} · orderId: {item.orderId}
      </li>)}</ul>
    </details> : null}
  </section>;
}

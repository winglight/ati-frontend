import type { PnLReportingScope } from '@services/pnlCalendarApi';
import { useTranslation } from '@i18n';
import styles from './PnLCalendarPage.module.css';

export default function PnlMatchedScopeNotice({ scope }: { scope: PnLReportingScope }) {
  const { i18n } = useTranslation();
  const english = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
  const text = (en: string, zh: string) => english ? en : zh;
  return <details className={styles.dataDetails}>
    <summary>{text('Data details', '数据详情')}</summary>
    <p>{text('PAPER realized PnL uses matched quantities and allocated fees. It excludes open positions and unmatched executions, so it is not complete account PnL.', 'PAPER 已实现盈亏按配对数量及分摊费用计算，不含未平仓及未配对成交，不代表完整账户盈亏。')}</p>
    <p>{text('Excluded executions', '已排除成交')}: {scope.excludedExecutionCount} · {text('Excluded quantity', '排除数量')}: {scope.excludedQuantity}</p>
    {scope.exclusions.length > 0 ? <ul>{scope.exclusions.map((item, index) => <li key={`${item.fillId}-${index}`}>
      <strong>{item.reason}</strong> · {text('Quantity', '数量')}: {item.quantity} · fillId: {item.fillId} · orderId: {item.orderId}
    </li>)}</ul> : null}
  </details>;
}

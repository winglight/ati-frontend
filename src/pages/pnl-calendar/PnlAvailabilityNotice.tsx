import { PnLCalendarNoMatchesError, PnLCalendarUnavailableError } from '@services/pnlCalendarApi';
import { useTranslation } from '@i18n';
import PnlMatchedScopeNotice from './PnlMatchedScopeNotice';
import styles from './PnLCalendarPage.module.css';

export default function PnlAvailabilityNotice({ loading, error }: { loading: boolean; error: Error | null }) {
  const { i18n } = useTranslation();
  const english = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
  const text = (en: string, zh: string) => english ? en : zh;
  if (loading) {
    return <div className={styles.availabilityNotice} role="status">{text('Loading PnL data…', '正在加载盈亏数据…')}</div>;
  }
  if (error instanceof PnLCalendarNoMatchesError) return <div className={styles.availabilityNotice} role="status">
    <strong>{text('No PnL data', '暂无盈亏数据')}</strong>
    <PnlMatchedScopeNotice scope={error.reportingScope} />
  </div>;
  const incomplete = error instanceof PnLCalendarUnavailableError ? error : null;
  return <div className={styles.availabilityNotice} role="alert">
    <strong>{text('PnL unavailable', '盈亏暂不可用')}</strong>
    <p>{incomplete
      ? text('Accounting data is incomplete. PnL and performance metrics are unavailable until the missing trade records are reconciled.', '账务数据不完整。缺失交易记录完成核对前，盈亏和绩效指标暂不可用。')
      : error?.message ?? text('PnL data has not loaded.', '盈亏数据尚未加载。')}</p>
    {incomplete?.quality.issues.length ? <ul>
      {incomplete.quality.issues.map((issue, index) => {
        const location = ['fillId', 'orderId', 'at', 'owner', 'packageId', 'versionId']
          .flatMap((key) => typeof issue[key] === 'string' || typeof issue[key] === 'number' ? [`${key}: ${issue[key]}`] : []);
        return <li key={`${issue.code}-${index}`}><strong>{issue.code}</strong>{location.length ? ` · ${location.join(' · ')}` : ''}</li>;
      })}
    </ul> : null}
    {incomplete?.ledgerRevision ? <small>{text('Ledger revision', '账本版本')}: {incomplete.ledgerRevision}</small> : null}
  </div>;
}

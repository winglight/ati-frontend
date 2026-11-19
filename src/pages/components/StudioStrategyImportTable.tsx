import type { SpecCloudWorkflowSummary } from '@services/specApi';
import WorkspaceIcon from '@features/workbench/WorkspaceIcon';
import { useTranslation } from '@i18n';
import { CLOUD_STUDIO_URL } from '../../config/cloudEndpoints';
import styles from '../SpecRuntimePage.module.css';

type Props = {
  items: SpecCloudWorkflowSummary[];
  importing: string | null;
  onImport: (item: SpecCloudWorkflowSummary) => void;
};

export default function StudioStrategyImportTable({ items, importing, onImport }: Props) {
  const { i18n } = useTranslation();
  const en = (i18n.resolvedLanguage ?? i18n.language).startsWith('en');
  const l = (english: string, chinese: string) => en ? english : chinese;
  const locale = en ? 'en-US' : 'zh-CN';
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 });
  const metric = (value: number | null | undefined, format = number) =>
    value != null && Number.isFinite(value) ? format.format(value) : '—';
  const sourceTypes: Record<string, string> = {
    manual: l('Manual definition', '手动定义'),
    imported: l('Imported definition', '导入定义'),
    agent_generated: l('Agent generated', 'Agent 生成'),
  };

  return (
    <table className={`${styles.table} ${styles.cloudStrategyTable}`} aria-label={l('Studio strategies', 'Studio 策略')}>
      <thead>
        <tr>
          <th scope="col">{l('Strategy name', '策略名称')}</th>
          <th scope="col">{l('Research provenance', '验证来源')}</th>
          <th scope="col">{l('Version', '版本')}</th>
          <th scope="col" className={styles.cloudMetric}>PnL</th>
          <th scope="col" className={styles.cloudMetric}>ANN</th>
          <th scope="col" className={styles.cloudMetric}>Sharpe</th>
          <th scope="col">{l('Updated', '最近更新')}</th>
          <th scope="col" className={styles.cloudMetric}>{l('Actions', '操作')}</th>
        </tr>
      </thead>
      <tbody>
        {items.map(item => {
          const importLabel = importing === item.workflowId ? l('Importing', '正在导入') : l('Import', '导入');
          const date = item.updatedAt ? new Date(item.updatedAt) : null;
          const source = item.sourceBranchTitle || item.sourceAuditTitle || l('Source Audit', '来源 Audit');
          return (
            <tr key={item.workflowId}>
              <td>
                <strong>{item.name}</strong>
                <small>{item.symbol || '—'} · {item.timeframe || '—'}</small>
                {item.adapterCompatibility?.requiresSymbolChange && <small>{l('Review unsupported symbols before deployment.', '部署前检查不支持的标的。')}</small>}
              </td>
              <td>
                {item.sourceAuditId ? (
                  <a href={new URL(`/audits/${encodeURIComponent(item.sourceAuditId)}`, CLOUD_STUDIO_URL).href}
                    target="_blank" rel="noopener noreferrer">{source}</a>
                ) : item.sourceBranchTitle || item.sourceAuditTitle || sourceTypes[item.sourceType ?? ''] || '—'}
                {item.sourceBranchTitle && item.sourceAuditTitle && item.sourceBranchTitle !== item.sourceAuditTitle && <small>{item.sourceAuditTitle}</small>}
              </td>
              <td>{item.versionNumber != null ? `v${item.versionNumber}` : '—'}</td>
              <td className={styles.cloudMetric}>{metric(item.latestBacktest?.totalPnl)}</td>
              <td className={styles.cloudMetric}>{metric(item.latestBacktest?.annualizedReturn, percent)}</td>
              <td className={styles.cloudMetric}>{metric(item.latestBacktest?.sharpeRatio)}</td>
              <td>{date && Number.isFinite(date.getTime()) ? date.toLocaleString(locale, { hour12: false }) : '—'}</td>
              <td className={styles.cloudMetric}>
                <button type="button" className={`${styles.iconActionButton} ${styles.cloudIconButton}`} title={importLabel}
                  aria-label={`${importLabel} ${item.name}`} disabled={importing !== null} onClick={() => onImport(item)}>
                  <WorkspaceIcon name="download" size={17} />
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

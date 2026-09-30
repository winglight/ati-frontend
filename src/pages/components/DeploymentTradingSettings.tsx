import type { SpecDeploymentSummary } from '@services/specApi';
import { useTranslation } from '@i18n';
import styles from '../SpecRuntimePage.module.css';

export default function DeploymentTradingSettings({ deployment }: { deployment: SpecDeploymentSummary }) {
  const { i18n } = useTranslation();
  const english = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
  const l = (en: string, zh: string) => english ? en : zh;
  const override = deployment.runtimeOverride ?? {};
  const source = override._screenerSource && typeof override._screenerSource === 'object'
    ? override._screenerSource as Record<string, unknown> : {};
  const symbols = Array.from(new Set(deployment.subscriptionBindings.map((binding) => binding.symbol).filter(Boolean))).join(', ');
  const symbol = deployment.assignedSymbol || deployment.symbolOverride || deployment.symbol || symbols || '—';
  const value = (input: unknown) => input == null ? '—' : String(input);
  const fields = [
    [l('Trading asset', '交易资产'), symbol],
    [l('Quantity', '数量'), value(override.quantity)],
    [l('Maximum completed trades', '最大完成交易次数'), value(override.maxCompletedTrades)],
    ...(source.screenerId || deployment.screenerId ? [[l('Source screener', '来源 Screener'), value(source.screenerId ?? deployment.screenerId)]] : [])
  ];
  return <section className={styles.subPanel} aria-label={l('Deployment trading settings', '部署交易设置')}>
    <div className={styles.metaList}>{fields.map(([label, content]) => (
      <div className={styles.metaRow} key={label}><span className={styles.metaKey}>{label}</span><span>{content}</span></div>
    ))}</div>
  </section>;
}

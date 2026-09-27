import type { SpecRiskEEEditablePayload } from '@services/specApi';
import { useTranslation } from '@i18n';
import { deploymentThresholdLabel } from './DeploymentRiskEEThresholdFields';

export default function DeploymentReviewSummary({ symbol, strategy, version, quantity, maxTrades, original, draft }: {
  symbol: string; strategy: string; version: number | null; quantity: string; maxTrades: string;
  original: SpecRiskEEEditablePayload | null; draft: SpecRiskEEEditablePayload;
}) {
  const { i18n } = useTranslation();
  const language: 'en' | 'zh' = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? 'en' : 'zh';
  const l = (en: string, zh: string) => language === 'en' ? en : zh;
  const previous = new Map((original?.thresholds ?? []).map(field => [field.key, field.value]));
  const changes = (draft.thresholds ?? []).filter(field => field.value !== previous.get(field.key));
  return <section aria-label={l('Deployment confirmation', '部署确认')}>
    <h3>{l('Confirm this deployment', '确认本次部署')}</h3>
    <p>{symbol} · {strategy} · {l('version', '版本')} {version} · {l('quantity', '数量')} {quantity} · {l(`up to ${maxTrades} completed trades`, `最多完成 ${maxTrades} 笔交易`)}</p>
    <p>{l('Threshold changes apply only to this deployment and do not modify the strategy version.', '阈值调整仅用于本次部署，不修改策略版本。')}</p>
    {changes.length ? <ul>{changes.map(field => <li key={field.key}>
      {deploymentThresholdLabel(field, language)}: {previous.get(field.key) ?? '—'} → {field.value} {field.unit}
    </li>)}</ul> : <p>{l('All Risk / EE thresholds inherit the strategy version.', 'Risk / EE 阈值全部继承策略版本。')}</p>}
  </section>;
}

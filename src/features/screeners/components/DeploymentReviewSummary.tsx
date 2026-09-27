import type { SpecRiskEEEditablePayload } from '@services/specApi';
import { deploymentThresholdLabel } from './DeploymentRiskEEThresholdFields';

export default function DeploymentReviewSummary({ symbol, strategy, version, quantity, maxTrades, original, draft }: {
  symbol: string; strategy: string; version: number | null; quantity: string; maxTrades: string;
  original: SpecRiskEEEditablePayload | null; draft: SpecRiskEEEditablePayload;
}) {
  const previous = new Map((original?.thresholds ?? []).map(field => [field.key, field.value]));
  const changes = (draft.thresholds ?? []).filter(field => field.value !== previous.get(field.key));
  return <section aria-label="部署确认">
    <h3>确认本次部署</h3>
    <p>{symbol} · {strategy} · 版本 {version} · 数量 {quantity} · 最多完成 {maxTrades} 笔交易</p>
    <p>阈值调整仅用于本次部署，不修改策略版本。</p>
    {changes.length ? <ul>{changes.map(field => <li key={field.key}>
      {deploymentThresholdLabel(field)}：{previous.get(field.key) ?? '—'} → {field.value} {field.unit}
    </li>)}</ul> : <p>Risk / EE 阈值全部继承策略版本。</p>}
  </section>;
}

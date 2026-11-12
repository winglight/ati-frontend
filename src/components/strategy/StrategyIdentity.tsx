import type {SpecDeploymentSummary} from '@services/specApi';
import styles from './StrategyIdentity.module.css';

type IdentityDeployment = Pick<SpecDeploymentSummary, 'deploymentId' | 'versionLabel' | 'subscriptionBindings'>;
const value = (input: unknown) => typeof input === 'string' && input.trim() ? input.trim() : '—';

export function strategyIdentityText(deployment: IdentityDeployment, symbol: unknown): string {
  const timeframes = [...new Set((deployment.subscriptionBindings ?? []).filter(binding => value(symbol) !== '—' && value(binding.symbol).toUpperCase() === value(symbol).toUpperCase()).map(binding => value(binding.timeframe)).filter(timeframe => timeframe !== '—'))];
  const deploymentId = Number.isSafeInteger(deployment.deploymentId) && deployment.deploymentId > 0 ? `#${deployment.deploymentId}` : '—';
  return [value(symbol), timeframes.length ? timeframes.join(' / ') : '—', deploymentId, value(deployment.versionLabel)].join(' · ');
}

export default function StrategyIdentity({deployment, symbol}: {deployment: IdentityDeployment; symbol: unknown}) {
  const text = strategyIdentityText(deployment, symbol);
  return <span className={styles.identity} title={text} data-strategy-identity={deployment.deploymentId}>{text}</span>;
}

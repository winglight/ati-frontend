import type { SpecDeploymentSummary } from '@services/specApi';

export const getPnlDeploymentId = (strategy: string): number | null => {
  const match = /^spec-deployment:(\d+)$/.exec(strategy);
  return match ? Number(match[1]) : null;
};

// Use deployment metadata, never guess a ticker from a strategy's name.
export const getPnlStrategyLabel = (
  strategy: string,
  deployments: readonly SpecDeploymentSummary[],
  english: boolean
): string => {
  const id = getPnlDeploymentId(strategy);
  if (id === null) return strategy;
  const deployment = deployments.find((item) => item.deploymentId === id);
  const name = deployment?.packageName.trim() || (english ? 'Deployment' : '部署');
  const subscribedSymbols = [...new Set((deployment?.subscriptionBindings ?? [])
    .flatMap((binding) => typeof binding.symbol === 'string' && binding.symbol.trim() ? [binding.symbol.trim()] : []))].join(', ');
  const symbol = [deployment?.assignedSymbol, deployment?.symbolOverride, deployment?.symbol, subscribedSymbols]
    .find((value) => value?.trim())?.trim();
  return `${name}${symbol ? ` - ${symbol}` : ''} #${id}`;
};

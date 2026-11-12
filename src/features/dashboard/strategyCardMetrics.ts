import type {PositionItem} from './types';
import type {SpecDeploymentSummary} from '@services/specApi';
import type {ExitOverlayTarget} from '@pages/dashboardExitTargets';

export function strategyCardSymbol(deployment: SpecDeploymentSummary): string {
  const candidates = [deployment.assignedSymbol, deployment.symbol, deployment.symbolOverride,
    deployment.deploymentValidation?.symbolOverride, deployment.runtimeOverride?.symbol,
    deployment.runtimeOverride?.primary_symbol, ...deployment.subscriptionBindings.map(binding => binding.symbol)];
  return candidates.find((value): value is string => typeof value === 'string' && Boolean(value.trim()))?.trim() ?? '—';
}

// Match verified deployment allocations to the exact account contract, never by strategy name.
export function strategyCardPosition(deploymentId: number, positions: PositionItem[], targets: Record<string, ExitOverlayTarget>) {
  const seen = new Set<string>();
  let incomplete = false;
  const owned = positions.flatMap(position => {
    const target = (position.contractId != null ? targets[`CONTRACT:${position.contractId}`] : undefined)
      ?? (position.localSymbol ? targets[position.localSymbol.toUpperCase()] : undefined)
      ?? targets[position.symbol.toUpperCase()];
    return (target?.strategyPositions ?? []).flatMap(row => {
      if (row.deployment_id !== deploymentId && row.owner_id !== `spec-deployment:${deploymentId}`) return [];
      if (row.deployment_id !== deploymentId || row.owner_id !== `spec-deployment:${deploymentId}` || !row.position_id || !Number.isFinite(row.position_qty) || !row.position_qty) {
        incomplete = true;
        return [];
      }
      if (seen.has(row.position_id)) return [];
      if (row.contract_id != null && row.contract_id !== position.contractId) return [];
      if (row.contract_id == null && row.local_symbol && row.local_symbol !== (position.localSymbol || position.symbol)) return [];
      if (row.contract_id == null && !row.local_symbol && positions.filter(item => item.symbol === position.symbol).length !== 1) return [];
      seen.add(row.position_id);
      const multiplier = position.multiplier ?? (position.secType === 'STK' ? 1 : null);
      const pnl = position.markPrice != null && Number.isFinite(position.markPrice) && Number.isFinite(row.avg_cost) &&
        multiplier != null && Number.isFinite(multiplier) && multiplier > 0
        ? (position.markPrice - row.avg_cost) * row.position_qty * multiplier : null;
      return [{symbol: position.symbol, quantity: row.position_qty, pnl}];
    });
  });
  // A known owned lot without a matching quote/contract is missing evidence,
  // not permission to present the remaining valued lots as the whole strategy.
  for (const target of Object.values(targets)) {
    if ((target.strategyPositions ?? []).some(row => (row.deployment_id === deploymentId || row.owner_id === `spec-deployment:${deploymentId}`) &&
        (row.deployment_id !== deploymentId || row.owner_id !== `spec-deployment:${deploymentId}` ||
          !row.position_id || !seen.has(row.position_id)))) incomplete = true;
  }
  return {
    symbol: owned.length ? [...new Set(owned.map(row => row.symbol))].join(' / ') : null,
    quantity: owned.reduce((sum, row) => sum + Math.abs(row.quantity), 0),
    unrealizedPnl: !incomplete && owned.length && owned.every(row => row.pnl != null && Number.isFinite(row.pnl))
      ? owned.reduce((sum, row) => sum + row.pnl!, 0) : null
  };
}


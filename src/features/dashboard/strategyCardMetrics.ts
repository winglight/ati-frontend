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
  const owned = positions.flatMap(position => {
    const target = (position.contractId != null ? targets[`CONTRACT:${position.contractId}`] : undefined)
      ?? (position.localSymbol ? targets[position.localSymbol.toUpperCase()] : undefined)
      ?? targets[position.symbol.toUpperCase()];
    return (target?.strategyPositions ?? []).flatMap(row => {
      if (row.deployment_id !== deploymentId || !Number.isFinite(row.position_qty) || !row.position_qty || seen.has(row.position_id)) return [];
      if (row.contract_id != null && row.contract_id !== position.contractId) return [];
      if (row.contract_id == null && row.local_symbol && row.local_symbol !== (position.localSymbol || position.symbol)) return [];
      if (row.contract_id == null && !row.local_symbol && positions.filter(item => item.symbol === position.symbol).length !== 1) return [];
      seen.add(row.position_id);
      const multiplier = position.multiplier ?? (position.secType === 'STK' ? 1 : null);
      const pnl = position.markPrice != null && multiplier != null && multiplier > 0
        ? (position.markPrice - row.avg_cost) * row.position_qty * multiplier : null;
      return [{symbol: position.symbol, quantity: row.position_qty, pnl}];
    });
  });
  return {
    symbol: owned.length ? [...new Set(owned.map(row => row.symbol))].join(' / ') : null,
    quantity: owned.reduce((sum, row) => sum + Math.abs(row.quantity), 0),
    unrealizedPnl: owned.length && owned.every(row => row.pnl != null && Number.isFinite(row.pnl))
      ? owned.reduce((sum, row) => sum + row.pnl!, 0) : null
  };
}

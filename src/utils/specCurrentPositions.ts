import type { SpecCurrentPosition, SpecPerformanceDetailResponse } from '../services/specApi';

/** Only the current Orders-owned projection can establish current inventory.
 * Historical positionGroups and an account net quantity are not substitutes.
 */
export function currentStrategyPositions(
  performance: SpecPerformanceDetailResponse | null | undefined,
  deploymentId: number | null,
): SpecCurrentPosition[] | null {
  if (deploymentId == null || performance?.currentPositionsQuality?.status !== 'AVAILABLE' ||
      !Array.isArray(performance.currentPositions)) return null;
  const rows = performance.currentPositions;
  if (rows.some((row) => !row || row.deploymentId !== deploymentId ||
      row.ownerId !== `spec-deployment:${deploymentId}` || !row.positionId || !row.symbol ||
      !['LONG', 'SHORT'].includes(row.side) || typeof row.quantity !== 'string' ||
      row.quantity.trim() === '' || !Number.isFinite(Number(row.quantity)) || Number(row.quantity) <= 0 ||
      !Array.isArray(row.issues) || row.issues.length > 0)) return null;
  return rows;
}

import type { StrategyPositionExitSummary } from '@services/riskApi';

export interface ExitOverlayTarget {
  sl: number | null;
  tp: number | null;
  strategyPositions?: StrategyPositionExitSummary[];
}

export interface ExitOverlayItem extends ExitOverlayTarget {
  symbol: string;
  atr: number | null;
}

export interface ExitOverlayMergeResult {
  targets: Record<string, ExitOverlayTarget>;
  atrValues: Record<string, number | null>;
}

export const mergeExitOverlayItems = (
  _currentTargets: Record<string, ExitOverlayTarget>,
  _currentAtrValues: Record<string, number | null>,
  items: ExitOverlayItem[]
): ExitOverlayMergeResult => {
  const targets: Record<string, ExitOverlayTarget> = {};
  const atrValues: Record<string, number | null> = {};

  for (const item of items) {
    const key = item.symbol.trim().toUpperCase();
    if (!key) {
      continue;
    }
    targets[key] = { sl: item.sl, tp: item.tp, strategyPositions: item.strategyPositions };
    atrValues[key] = item.atr;
  }

  return { targets, atrValues };
};

export const sameExitOverlayTargets = (
  left: Record<string, ExitOverlayTarget>,
  right: Record<string, ExitOverlayTarget>
): boolean => {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return (
    leftKeys.length === rightKeys.length &&
    rightKeys.every((key) => left[key]?.sl === right[key]?.sl && left[key]?.tp === right[key]?.tp &&
      JSON.stringify(left[key]?.strategyPositions) === JSON.stringify(right[key]?.strategyPositions))
  );
};

export const sameExitAtrValues = (
  left: Record<string, number | null>,
  right: Record<string, number | null>
): boolean => {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return leftKeys.length === rightKeys.length && rightKeys.every((key) => left[key] === right[key]);
};

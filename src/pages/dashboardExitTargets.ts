export interface ExitOverlayTarget {
  sl: number | null;
  tp: number | null;
}

export interface ExitOverlayItem extends ExitOverlayTarget {
  symbol: string;
  atr: number | null;
}

export interface ExitOverlayMergeResult {
  targets: Record<string, ExitOverlayTarget>;
  atrValues: Record<string, number | null>;
}

const hasTargetPrice = (target: ExitOverlayTarget | null | undefined): boolean =>
  target?.sl != null || target?.tp != null;

export const mergeExitOverlayItems = (
  currentTargets: Record<string, ExitOverlayTarget>,
  currentAtrValues: Record<string, number | null>,
  items: ExitOverlayItem[]
): ExitOverlayMergeResult => {
  const targets: Record<string, ExitOverlayTarget> = {};
  const atrValues: Record<string, number | null> = {};

  for (const item of items) {
    const key = item.symbol.trim().toUpperCase();
    if (!key) {
      continue;
    }
    const currentTarget = currentTargets[key] ?? null;
    const incomingTarget = { sl: item.sl, tp: item.tp };
    targets[key] =
      !hasTargetPrice(incomingTarget) && hasTargetPrice(currentTarget)
        ? currentTarget
        : incomingTarget;

    const currentAtr = currentAtrValues[key];
    atrValues[key] = item.atr == null && currentAtr != null ? currentAtr : item.atr;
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
    rightKeys.every((key) => left[key]?.sl === right[key]?.sl && left[key]?.tp === right[key]?.tp)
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

import type { StrategyPositionExitSummary } from '@services/riskApi';
import type { PositionItem } from '@features/dashboard/types';
import { normalizeServerTimestampToUtc } from '@utils/timezone';

export interface ExitOverlayTarget {
  sl: number | null;
  tp: number | null;
  strategyPositions?: StrategyPositionExitSummary[];
  ownershipStatus?: string;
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
    targets[key] = { sl: item.sl, tp: item.tp, strategyPositions: item.strategyPositions, ownershipStatus: item.ownershipStatus };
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
      left[key]?.ownershipStatus === right[key]?.ownershipStatus &&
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

export interface PositionExitScope {
  brokerAccountId: string;
  brokerProfileId: string;
  environment: string;
  nativeAccountId: string;
}

export const positionExitTargetKey = (position: Pick<PositionItem,'id'>) => `POSITION:${position.id}`;

const timestamp = (value: string | null | undefined) => Date.parse(normalizeServerTimestampToUtc(value) ?? '');
const amount = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

// A broker account position is a selector for Risk to validate, not an Orders lot.
export function selectManualNetProtection(
  position: PositionItem,
  positions: readonly PositionItem[],
  scope: PositionExitScope | null,
  target: ExitOverlayTarget | null | undefined,
): { position_scope: 'manual_net'; expected_position_quantity: number; contract_id: number } | null {
  const { accountId, contractId, quantity, secType } = position;
  if (!scope?.brokerAccountId || !scope.brokerProfileId || !scope.nativeAccountId ||
      !['LIVE', 'PAPER'].includes(scope.environment) || accountId !== scope.nativeAccountId ||
      !(secType === 'FUT' || secType === 'STK') || !position.symbol.trim() ||
      typeof contractId !== 'number' || !Number.isSafeInteger(contractId) || contractId <= 0 ||
      !Number.isFinite(quantity) || quantity === 0 || position.direction !== (quantity < 0 ? 'short' : 'long') ||
      target?.strategyPositions?.length) return null;
  const candidates = positions.filter(row=>row.accountId===accountId && row.contractId===contractId && row.quantity!==0);
  if (candidates.length!==1) return null;
  const [current] = candidates;
  if (current.id!==position.id || current.quantity!==quantity || current.direction!==position.direction ||
      current.symbol!==position.symbol || current.localSymbol!==position.localSymbol || current.secType!==secType) return null;
  return {position_scope:'manual_net',expected_position_quantity:quantity,contract_id:contractId};
}

export function resolveVerifiedPositionExitTarget(
  position: PositionItem,
  targets: Record<string, ExitOverlayTarget>,
  scope: PositionExitScope | null,
): ExitOverlayTarget | null {
  if (!scope || !scope.brokerAccountId || !scope.brokerProfileId || !scope.nativeAccountId || position.accountId !== scope.nativeAccountId ||
      !['LIVE', 'PAPER'].includes(scope.environment) || !Number.isFinite(position.quantity) || position.quantity === 0 ||
      !Number.isSafeInteger(position.contractId) || (position.contractId ?? 0) <= 0) return null;
  const source = targets[`CONTRACT:${position.contractId}`];
  if (source?.ownershipStatus !== 'verified' || !source.strategyPositions?.length) return null;
  const rows = source.strategyPositions.filter(row =>
    row.contract_id === position.contractId && row.broker_account_id === scope.brokerAccountId &&
    row.broker_profile_id === scope.brokerProfileId && row.broker_environment === scope.environment &&
    (!position.localSymbol || row.local_symbol?.trim().toUpperCase() === position.localSymbol.trim().toUpperCase()));
  if (!rows.length || rows.some(row => !row.position_id || !row.owner_id ||
      !Number.isFinite(timestamp(row.position_opened_at)) ||
      !Number.isFinite(row.position_qty) || row.position_qty * position.quantity <= 0) ||
      new Set(rows.map(row => row.position_id)).size !== rows.length ||
      Math.abs(rows.reduce((total,row) => total + row.position_qty,0) - position.quantity) > 1e-9) return null;
  // Broker account snapshots do not identify Orders ledger lot opening time.
  // Select the fresh Risk-owned lot(s), not the account view's optional time.
  const owned = rows.map(row => {
    const proof = row.confirmed_protection;
    const sl = proof?.stop_loss_source==='broker_stp'||proof?.stop_loss_source==='risk_market'
      ? amount(proof.stop_loss_price) : null;
    const tp = proof?.take_profit_source==='risk_trigger' ? amount(proof.take_profit_price) : null;
    const desired = amount(proof?.saved_unconfirmed_stop_loss_price);
    const last = amount(proof?.last_recorded_stop_loss_price);
    // Do not promote legacy effective/preview prices or detached stop receipts.
    return {...row, stop_loss_price: sl, take_profit_price: tp,
      confirmed_stop_price: proof?.stop_loss_source==='broker_stp' ? sl : null,
      confirmed_protection: proof ? {...proof,last_recorded_stop_loss_price:last,saved_unconfirmed_stop_loss_price: desired!==sl ? desired : null} : undefined};
  });
  return {
    sl: owned.length === 1 ? owned[0].stop_loss_price : null,
    tp: owned.length === 1 ? owned[0].take_profit_price : null,
    strategyPositions: owned,
    ownershipStatus: 'verified',
  };
}

export function resolveChartPosition(positions: PositionItem[], symbol: string): PositionItem | null {
  const key = symbol.trim().toUpperCase();
  const pending = positions.filter(position=>position.quantity !== 0);
  const exact = pending.filter(position=>position.localSymbol?.trim().toUpperCase() === key);
  const candidates = exact.length ? exact : pending.filter(position=>position.symbol.trim().toUpperCase() === key);
  return candidates.length === 1 ? candidates[0] : null;
}

export function resolveNativePositionAccount(
  positions: PositionItem[], balanceAccountId: string | null | undefined, selectedAccountId: string | null | undefined,
): string | null {
  if (balanceAccountId) return balanceAccountId;
  const candidates=new Set(positions.filter(row=>row.quantity!==0&&!!row.accountId).map(row=>row.accountId!));
  if (selectedAccountId) return candidates.has(selectedAccountId) ? selectedAccountId : null;
  return candidates.size===1 ? [...candidates][0] : null;
}

// The recorded linked stop price is still useful, but never upgrades a stale
// working receipt into the currently confirmed stop.
export function displayedPositionStop(current: number | null | undefined, row?: StrategyPositionExitSummary | null) {
  const live=amount(current);
  const last=live==null ? amount(row?.confirmed_protection?.last_recorded_stop_loss_price) : null;
  const saved=amount(row?.confirmed_protection?.saved_unconfirmed_stop_loss_price);
  return {price:live??last,source:last!=null?'recorded':live!=null?'current':null,
    pending:saved!=null&&saved!==(live??last) ? saved : null} as const;
}

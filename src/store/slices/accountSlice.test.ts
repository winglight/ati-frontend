const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

import reducer, { setPositions, updatePositionPricing, updatePositionPricingBatch } from './accountSlice.js';

const createBaseState = () => reducer(undefined, { type: '@@INIT' });

const shortPosition = {
  id: 'short-1',
  symbol: 'ESM4',
  direction: 'short' as const,
  quantity: 2,
  avgPrice: 100,
  markPrice: 100,
  pnl: 0,
  multiplier: 1
};

const stateWithShort = reducer(createBaseState(), setPositions([shortPosition]));

const updated = reducer(stateWithShort, updatePositionPricing({ symbol: 'ESM4', price: 110 }));
const updatedPosition = updated.positions[0];

assert(updatedPosition.pnl === -20, 'Short positions should lose value when price rises');
assert(updatedPosition.markPrice === 110, 'Short position mark price should update with latest price');

const mnqPosition = {
  id: 'mnq-1',
  symbol: 'MNQZ4',
  direction: 'long' as const,
  quantity: 1,
  avgPrice: 15000,
  markPrice: 15000,
  pnl: 0,
  multiplier: 2
};

const mnqState = reducer(createBaseState(), setPositions([mnqPosition]));
const mnqUpdated = reducer(mnqState, updatePositionPricing({ symbol: 'MNQZ4', price: 15001 }));
const mnqUpdatedPosition = mnqUpdated.positions[0];

assert(mnqUpdatedPosition.pnl === 2, 'MNQ positions should gain $2 per point when price rises by one point');
assert(mnqUpdatedPosition.markPrice === 15001, 'MNQ mark price should update to the latest price');

const rootPosition = {
  id: 'es-root-1',
  symbol: 'ES',
  direction: 'long' as const,
  quantity: 1,
  avgPrice: 4200,
  markPrice: 4200,
  pnl: 0,
  multiplier: 1
};

const rootState = reducer(createBaseState(), setPositions([rootPosition]));
const rootPricingUpdated = reducer(
  rootState,
  updatePositionPricing({ symbol: 'ESM4', price: 4210 })
);
const rootPricingPosition = rootPricingUpdated.positions[0];

assert(rootPricingPosition.markPrice === 4210, 'Root symbol positions should update with month symbol pricing');
assert(rootPricingPosition.pnl === 10, 'Root symbol pricing should compute floating PnL against month symbol updates');

const m2kRootPosition = {
  id: 'm2k-root-1',
  symbol: 'M2K',
  direction: 'long' as const,
  quantity: 3,
  avgPrice: 1800.0,
  markPrice: 1800.0,
  pnl: 0,
  multiplier: 5
};

const m2kRootState = reducer(createBaseState(), setPositions([m2kRootPosition]));
const m2kPricingUpdated = reducer(
  m2kRootState,
  updatePositionPricing({ symbol: 'M2KZ5', price: 1800.1 })
);
const m2kPricingPosition = m2kPricingUpdated.positions[0];

assert(
  m2kPricingPosition.markPrice === 1800.1,
  'M2K root positions should update with month symbol pricing'
);
assert(
  m2kPricingPosition.pnl === 1.5,
  'M2K pricing should compute floating PnL correctly for long positions'
);

const multiContractPricingState = reducer(
  createBaseState(),
  setPositions([
    {
      id: 'contract:770561201:synthetic:DU9956252:MNQ:FUT:CME:USD',
      contractId: 770561201,
      symbol: 'MNQ',
      localSymbol: 'MNQM6',
      direction: 'long' as const,
      quantity: 2,
      avgPrice: 30180.5,
      markPrice: 30216.25,
      pnl: 143.26,
      multiplier: 2
    },
    {
      id: 'contract:793356225:synthetic:DU9956252:MNQ:FUT:CME:USD',
      contractId: 793356225,
      symbol: 'MNQ',
      localSymbol: 'MNQU6',
      direction: 'short' as const,
      quantity: -6,
      avgPrice: 30490.5,
      markPrice: null,
      pnl: 0,
      multiplier: 2
    }
  ])
);

const ambiguousRootPricingState = reducer(
  multiContractPricingState,
  updatePositionPricing({ symbol: 'MNQ', price: 30223 })
);

assert(
  ambiguousRootPricingState.positions[0]?.markPrice === 30216.25 &&
    ambiguousRootPricingState.positions[1]?.markPrice === null,
  'Root MNQ pricing should not update multiple contract-specific positions'
);

const localSymbolPricingState = reducer(
  multiContractPricingState,
  updatePositionPricing({ symbol: 'MNQ', localSymbol: 'MNQU6', price: 30500 })
);

assert(
  localSymbolPricingState.positions[0]?.markPrice === 30216.25 &&
    localSymbolPricingState.positions[1]?.markPrice === 30500,
  'Local symbol pricing should update only the matching futures contract'
);

const contractPricingState = reducer(
  multiContractPricingState,
  updatePositionPricing({ symbol: 'MNQ', contractId: 770561201, price: 30230 })
);

assert(
  contractPricingState.positions[0]?.markPrice === 30230 &&
    contractPricingState.positions[1]?.markPrice === null,
  'Contract id pricing should update only the matching futures contract'
);

const stablePositionA = {
  id: 'stable-a',
  symbol: 'MES',
  direction: 'long' as const,
  quantity: 1,
  avgPrice: 5000,
  markPrice: 5001,
  pnl: 5,
  multiplier: 5
};

const stablePositionB = {
  id: 'stable-b',
  symbol: 'MNQ',
  direction: 'long' as const,
  quantity: 0,
  avgPrice: 0,
  markPrice: 21000,
  pnl: 0,
  multiplier: 2
};

const stableOrderState = reducer(createBaseState(), setPositions([stablePositionA, stablePositionB]));
const reorderedStableState = reducer(stableOrderState, setPositions([stablePositionB, stablePositionA]));

assert(
  reorderedStableState.positions[0].id === 'stable-a' && reorderedStableState.positions[1].id === 'stable-b',
  'Incoming position snapshots should preserve existing UI order when the same ids are received in a different order'
);
assert(
  reorderedStableState.positions[0] === stableOrderState.positions[0] &&
    reorderedStableState.positions[1] === stableOrderState.positions[1],
  'Unchanged positions should retain object identity so unrelated rows do not rerender'
);

const updatedStableState = reducer(
  stableOrderState,
  setPositions([
    stablePositionA,
    {
      ...stablePositionB,
      markPrice: 21010,
      pnl: 20
    }
  ])
);

assert(
  updatedStableState.positions[0] === stableOrderState.positions[0],
  'Rows without field changes should keep the same reference during snapshot reconciliation'
);
assert(
  updatedStableState.positions[1] !== stableOrderState.positions[1],
  'Only the position that actually changed should receive a new object reference'
);

const subsetStableState = reducer(
  stableOrderState,
  setPositions([stablePositionA])
);

assert(
  subsetStableState.positions.length === 2,
  'Subset snapshots should preserve existing zero-quantity rows to avoid panel blinking between full and current-only payloads'
);
assert(
  subsetStableState.positions[1]?.id === 'stable-b' && subsetStableState.positions[1]?.quantity === 0,
  'Zero-quantity rows should remain visible when a later snapshot omits them'
);

const pricedPosition = {
  id: 'priced-mnq',
  symbol: 'MNQ',
  direction: 'long' as const,
  quantity: 3,
  avgPrice: 29376.75,
  markPrice: 29404.75,
  marketPriceUpdatedAt: '2026-05-21T09:00:05Z',
  pnl: 168,
  multiplier: 2
};

const staleSnapshotState = reducer(createBaseState(), setPositions([pricedPosition]));
const realtimePricedState = reducer(
  staleSnapshotState,
  updatePositionPricingBatch([
    {
      symbol: 'MNQ',
      price: 29420.25,
      pnl: 261,
      updatedAt: '2026-05-21T09:00:10Z'
    }
  ])
);
const reconciledStaleState = reducer(
  realtimePricedState,
  setPositions([
    {
      ...pricedPosition,
      markPrice: 29404.75,
      marketPriceUpdatedAt: '2026-05-21T09:00:05Z',
      pnl: 168
    }
  ])
);

assert(
  reconciledStaleState.positions[0]?.markPrice === 29420.25,
  'Older snapshot pricing should not overwrite fresher realtime position pricing'
);
assert(
  reconciledStaleState.positions[0]?.marketPriceUpdatedAt === '2026-05-21T09:00:10Z',
  'Realtime pricing timestamp should be preserved when a stale snapshot arrives later'
);

console.log('accountSlice floating PnL tests passed');

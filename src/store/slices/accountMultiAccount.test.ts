import reducer, {
  selectAccount,
  setAccountPositions,
  setAccountSummary
} from './accountSlice.js';

const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

const summary = (accountId: string, equity: number) => ({
  accountId,
  balance: equity,
  equity,
  available: equity,
  marginUsed: 0,
  pnlRealized: 0,
  pnlUnrealized: 0,
  marginRatio: 0,
  updatedAt: '2026-08-16T13:00:00Z'
});

const spotAccountId = 'okx-demo';
const perpetualAccountId = 'okx-demo-perpetual';
let state = reducer(undefined, setAccountSummary(summary('DEMO', 0)));
state = reducer(state, setAccountSummary(summary(spotAccountId, 10)));
assert(
  !state.summariesByAccount.DEMO,
  'the old synthetic DEMO account must be removed when a real account arrives'
);
state = reducer(state, setAccountSummary(summary(perpetualAccountId, 20)));

const stateBeforeEmptyFallback = state;
state = reducer(state, setAccountSummary(summary('', 0)));
assert(
  state === stateBeforeEmptyFallback,
  'empty fallback summaries must not create a bogus Spot account tab'
);
state = reducer(state, setAccountPositions({ accountId: '  ', positions: [] }));
assert(
  state === stateBeforeEmptyFallback,
  'empty fallback position snapshots must not create a bogus account'
);

state = reducer(state, setAccountPositions({
  accountId: perpetualAccountId,
  positions: [{
    id: 'spot-in-wrong-envelope',
    accountId: spotAccountId,
    symbol: 'BTC/USDT',
    secType: 'CRYPTO_SPOT',
    direction: 'long',
    quantity: 1,
    avgPrice: 0,
    markPrice: null,
    pnl: 0
  }]
}));
assert(
  state.positionsByAccount[perpetualAccountId]?.length === 0,
  'positions must use their own account identity instead of a mismatched envelope account'
);

assert(
  state.summary?.accountId === spotAccountId,
  'Another account snapshot must not auto-switch the selected account'
);

state = reducer(state, setAccountPositions({
  accountId: perpetualAccountId,
  positions: [{
    id: 'perpetual-btc',
    accountId: perpetualAccountId,
    symbol: 'BTC/USDT:USDT',
    secType: 'CRYPTO_PERPETUAL',
    direction: 'long',
    quantity: 0,
    avgPrice: 0,
    markPrice: 63_000,
    pnl: 0,
    multiplier: 0.01
  }]
}));
state = reducer(state, selectAccount(perpetualAccountId));

assert(
  state.summary?.accountId === perpetualAccountId &&
    state.positions[0]?.accountId === perpetualAccountId,
  'Explicit selection must switch the summary and positions atomically'
);

console.log('accountSlice multi-account selection tests passed');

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
let state = reducer(undefined, setAccountSummary(summary(spotAccountId, 10)));
state = reducer(state, setAccountSummary(summary(perpetualAccountId, 20)));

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

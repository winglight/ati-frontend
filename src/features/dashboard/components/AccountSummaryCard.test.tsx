import { formatDashboardCurrency, formatDashboardCurrencyTitle } from '../utils/currencyFormatting.js';
import AccountSummaryCard, { accountValuationCurrencies } from './AccountSummaryCard.js';
import { renderToString } from 'react-dom/server';

const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

assert(formatDashboardCurrency(1234.56, 'USD') === '$1,234.56', 'USD should use native currency formatting');
assert(formatDashboardCurrency(null, 'USD') === '—', 'Unknown broker PnL must not render a fabricated zero');
assert(formatDashboardCurrencyTitle(null, 'USD') === '—', 'Unknown broker PnL tooltip must remain unknown');
const unknownAccount = { accountId: 'paper', currency: 'USD', balance: 1000, equity: 1000,
  available: 900, marginUsed: 100, pnlRealized: null, pnlUnrealized: null, marginRatio: .1,
  updatedAt: '2026-10-29T15:35:00Z' };
const unknownRender = renderToString(<AccountSummaryCard account={unknownAccount} />);
assert(!unknownRender.includes('data-positive='), 'Unknown PnL must not be marked as positive');
assert(!unknownRender.includes('$0.00'), 'Unknown PnL must not present a zero amount');
assert(
  formatDashboardCurrency(1234.56, 'BASE') === '1,234.56 BASE',
  'BASE should render as a label instead of throwing'
);
assert(
  accountValuationCurrencies('ccxt_crypto').join(',') === 'USD,USDT,USDC',
  'CCXT should offer USD, USDT and USDC valuation units'
);
assert(
  accountValuationCurrencies('sim').join(',') === 'USD',
  'Non-CCXT adapters should only offer USD valuation'
);
assert(
  formatDashboardCurrencyTitle(1234.56789, 'BASE') === '1,234.56789 BASE',
  'BASE title formatting should keep precision without throwing'
);

console.log('AccountSummaryCard component test passed');

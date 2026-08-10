import { formatDashboardCurrency, formatDashboardCurrencyTitle } from '../utils/currencyFormatting.js';
import { accountValuationCurrencies } from './AccountSummaryCard.js';

const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

assert(formatDashboardCurrency(1234.56, 'USD') === '$1,234.56', 'USD should use native currency formatting');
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

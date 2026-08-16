import { mapStrategyRecord } from './strategyApi.js';

const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

const mapped = mapStrategyRecord({
  id: 7,
  name: 'BTC perpetual strategy',
  enabled: true,
  active: true,
  symbol: 'BTC/USDT',
  parameters: {
    symbol: 'BTC/USDT',
    sec_type: 'CRYPTO_PERPETUAL'
  }
});

assert(mapped.symbol === 'BTC/USDT', 'strategy symbol should be preserved');
assert(
  mapped.instrumentType === 'CRYPTO_PERPETUAL',
  'strategy mapping must retain explicit perpetual parameter metadata'
);

console.log('strategyApi instrument type mapping tests passed');

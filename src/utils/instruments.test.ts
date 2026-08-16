import {
  instrumentDisplayLabel,
  resolveCryptoAssetClass
} from './instruments';

const assert = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message);
};

assert(
  resolveCryptoAssetClass('BTC/USDT', null) === 'CRYPTO_SPOT',
  'A slash-delimited crypto pair must resolve to spot'
);
assert(
  resolveCryptoAssetClass('BTC/USDT:USDT', null) === 'CRYPTO_PERPETUAL',
  'A settled CCXT symbol must resolve to perpetual'
);
assert(
  resolveCryptoAssetClass('BTC/USDT', 'CRYPTO_PERPETUAL') === 'CRYPTO_PERPETUAL',
  'Explicit instrument metadata must take precedence over symbol inference'
);
assert(
  instrumentDisplayLabel('BTC/USDT', 'CRYPTO_SPOT', 'zh-CN') === 'BTC/USDT · 现货',
  'Spot assets must have an explicit Chinese product label'
);
assert(
  instrumentDisplayLabel('BTC/USDT:USDT', 'CRYPTO_PERPETUAL', 'en') ===
    'BTC/USDT:USDT · Perpetual',
  'Perpetual assets must have an explicit English product label'
);

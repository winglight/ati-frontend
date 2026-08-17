import {
  instrumentDisplayLabel,
  hasDistinctCryptoAccountTypes,
  resolveAccountSummaryAssetClass,
  resolveCryptoAssetClass,
  resolveInstrumentTypeHint
} from './instruments';

const assert = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message);
};

assert(
  resolveAccountSummaryAssetClass('opaque-account-2', 'CRYPTO_PERPETUAL') ===
    'CRYPTO_PERPETUAL',
  'Explicit account metadata must take precedence over account-id inference'
);
assert(
  !hasDistinctCryptoAccountTypes([
    { accountId: 'spot-primary', assetClass: 'CRYPTO_SPOT' },
    { accountId: 'degraded-fallback', assetClass: 'CRYPTO_SPOT' }
  ]),
  'Two Spot summaries must never enable Spot/Perpetual account tabs'
);
assert(
  hasDistinctCryptoAccountTypes([
    { accountId: 'opaque-account-1', assetClass: 'CRYPTO_SPOT' },
    { accountId: 'opaque-account-2', assetClass: 'CRYPTO_PERPETUAL' }
  ]),
  'One explicit Spot and one explicit Perpetual summary should enable account tabs'
);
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
  resolveCryptoAssetClass('BTC/USDT', 'SWAP') === 'CRYPTO_PERPETUAL',
  'Broker swap metadata must resolve to perpetual'
);
assert(
  resolveInstrumentTypeHint({ parameters: { sec_type: 'CRYPTO_PERPETUAL' } }) ===
    'CRYPTO_PERPETUAL',
  'Nested strategy parameter metadata must preserve the instrument type'
);
assert(
  resolveInstrumentTypeHint({
    subscriptionBindings: [{ metadata: { assetClass: 'CRYPTO_PERPETUAL' } }]
  }) === 'CRYPTO_PERPETUAL',
  'SPEC subscription binding metadata must preserve the instrument type'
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

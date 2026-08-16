export type CryptoAssetClass = 'CRYPTO_SPOT' | 'CRYPTO_PERPETUAL';

const normalize = (value?: string | null): string => value?.trim().toUpperCase() ?? '';

export const resolveAccountAssetClass = (accountId: string): CryptoAssetClass =>
  /PERPETUAL|\bPERP\b|SWAP/.test(normalize(accountId))
    ? 'CRYPTO_PERPETUAL'
    : 'CRYPTO_SPOT';

export const resolveAccountSummaryAssetClass = (
  accountId: string,
  assetClass?: string | null
): CryptoAssetClass => {
  const explicit = normalize(assetClass);
  if (explicit === 'CRYPTO_PERPETUAL') return 'CRYPTO_PERPETUAL';
  if (explicit === 'CRYPTO_SPOT') return 'CRYPTO_SPOT';
  return resolveAccountAssetClass(accountId);
};

export const hasDistinctCryptoAccountTypes = (
  accounts: Array<{ accountId: string; assetClass?: string | null }>
): boolean => {
  const assetClasses = new Set(
    accounts.map((account) =>
      resolveAccountSummaryAssetClass(account.accountId, account.assetClass)
    )
  );
  return assetClasses.has('CRYPTO_SPOT') && assetClasses.has('CRYPTO_PERPETUAL');
};

export const assetClassLabel = (
  assetClass: CryptoAssetClass,
  language: string
): string => {
  const english = language.toLowerCase().startsWith('en');
  if (assetClass === 'CRYPTO_PERPETUAL') return english ? 'Perpetual' : '永续';
  return english ? 'Spot' : '现货';
};

export const resolveCryptoAssetClass = (
  symbol: string,
  secType?: string | null
): CryptoAssetClass | null => {
  const normalizedType = normalize(secType);
  if (normalizedType === 'CRYPTO_PERPETUAL') return 'CRYPTO_PERPETUAL';
  if (normalizedType === 'CRYPTO_SPOT') return 'CRYPTO_SPOT';

  const normalizedSymbol = normalize(symbol);
  if (!normalizedSymbol.includes('/')) return null;
  return normalizedSymbol.includes(':') ? 'CRYPTO_PERPETUAL' : 'CRYPTO_SPOT';
};

export const cryptoProductLabel = (
  symbol: string,
  secType: string | null | undefined,
  language: string
): string | null => {
  const assetClass = resolveCryptoAssetClass(symbol, secType);
  if (!assetClass) return null;
  return assetClassLabel(assetClass, language);
};

export const instrumentDisplayLabel = (
  symbol: string,
  secType: string | null | undefined,
  language: string
): string => {
  const normalizedSymbol = normalize(symbol);
  const product = cryptoProductLabel(normalizedSymbol, secType, language);
  return product ? `${normalizedSymbol} · ${product}` : normalizedSymbol;
};

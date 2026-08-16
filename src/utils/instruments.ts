export type CryptoAssetClass = 'CRYPTO_SPOT' | 'CRYPTO_PERPETUAL';

const normalize = (value?: string | null): string => value?.trim().toUpperCase() ?? '';

const INSTRUMENT_TYPE_KEYS = new Set([
  'assetclass',
  'asset_class',
  'instrumenttype',
  'instrument_type',
  'primarysectype',
  'primary_sec_type',
  'sectype',
  'sec_type'
]);

const INSTRUMENT_TYPE_CONTAINERS = new Set([
  'assignedcontract',
  'assigned_contract',
  'binding',
  'contractidentity',
  'contract_identity',
  'instrument',
  'metadata',
  'parameters',
  'runtimeoverride',
  'runtime_override',
  'runtimestate',
  'runtime_state',
  'subscriptionbindings',
  'subscription_bindings'
]);

const resolveInstrumentTypeHintValue = (
  value: unknown,
  seen: Set<object>,
  depth: number
): string | null => {
  if (depth > 6 || value === null || value === undefined) return null;
  if (typeof value === 'string') return normalize(value) || null;
  if (typeof value !== 'object') return null;
  if (seen.has(value)) return null;
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      const resolved = resolveInstrumentTypeHintValue(item, seen, depth + 1);
      if (resolved) return resolved;
    }
    return null;
  }

  const record = value as Record<string, unknown>;
  const parameterName = typeof record.name === 'string' ? normalize(record.name).toLowerCase() : '';
  if (INSTRUMENT_TYPE_KEYS.has(parameterName)) {
    return resolveInstrumentTypeHintValue(record.value, seen, depth + 1);
  }
  for (const [key, item] of Object.entries(record)) {
    if (INSTRUMENT_TYPE_KEYS.has(key.toLowerCase())) {
      const resolved = resolveInstrumentTypeHintValue(item, seen, depth + 1);
      if (resolved) return resolved;
    }
  }
  for (const [key, item] of Object.entries(record)) {
    if (INSTRUMENT_TYPE_CONTAINERS.has(key.toLowerCase())) {
      const resolved = resolveInstrumentTypeHintValue(item, seen, depth + 1);
      if (resolved) return resolved;
    }
  }
  return null;
};

export const resolveInstrumentTypeHint = (...sources: unknown[]): string | null => {
  for (const source of sources) {
    const resolved = resolveInstrumentTypeHintValue(source, new Set<object>(), 0);
    if (resolved) return resolved;
  }
  return null;
};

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
  if (['CRYPTO_PERPETUAL', 'PERPETUAL', 'PERP', 'SWAP'].includes(normalizedType)) {
    return 'CRYPTO_PERPETUAL';
  }
  if (['CRYPTO_SPOT', 'SPOT'].includes(normalizedType)) return 'CRYPTO_SPOT';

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

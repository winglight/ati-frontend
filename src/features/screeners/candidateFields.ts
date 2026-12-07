import type { ScreenerDefinition } from './types';

export const BASE_CANDIDATE_FIELD_KEYS = [
  'price',
  'bid',
  'ask',
  'volume',
  'change_pct',
  'high_of_day',
  'sector',
  'industry'
] as const;

export const NATIVE_DISCOVERY_ONLY_FIELDS = new Set(['numSharesAbove', 'numSharesBelow']);

export const candidateColumns = (
  definition: ScreenerDefinition | null | undefined,
  t: (key: string) => string,
  nativeNames = new Map<string, string>()
): Array<{ key: string; label: string }> => {
  const base = BASE_CANDIDATE_FIELD_KEYS.map((key) => ({ key, label: t({
    price: 'screeners.preview.columns.price', bid: 'screeners.preview.columns.bid',
    ask: 'screeners.preview.columns.ask', volume: 'screeners.preview.columns.volume',
    change_pct: 'screeners.preview.columns.change', high_of_day: 'screeners.preview.columns.highOfDay',
    sector: 'screeners.table.sector', industry: 'screeners.table.industry'
  }[key]) }));
  if (!definition) return base;
  const customNames = new Map(definition.customFields.map((field) => [String(field.key), String(field.name ?? field.key)]));
  const configured = [
    ...definition.discoverySources.flatMap((source) => Object.keys(
      source.parameters && typeof source.parameters === 'object' ? source.parameters : {}
    ).filter((key) => !NATIVE_DISCOVERY_ONLY_FIELDS.has(key))),
    ...definition.filters.map((filter) => String(filter.fieldKey ?? ''))
  ].map((key) => ({ priceAbove: 'price', priceBelow: 'price', volumeAbove: 'volume',
    volumeBelow: 'volume', floatSharesAbove: 'float_shares', floatSharesBelow: 'float_shares'
  }[key] ?? key)).filter(Boolean);
  return [...base, ...Array.from(new Set(configured)).filter((key) => !BASE_CANDIDATE_FIELD_KEYS.some((baseKey) => baseKey === key)).map((key) => ({
    key, label: key === 'float_shares' ? t('screeners.table.floatShares')
      : customNames.get(key) ?? nativeNames.get(key) ?? key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ')
  }))];
};

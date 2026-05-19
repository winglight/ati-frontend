import type { SpecBundle } from '@services/specApi';

const COMMON_RUNTIME_OVERRIDE_DEFAULTS: Record<string, unknown> = {
  amount: 1,
  quantity: 1,
  orderQuantity: 1,
  cooldownSeconds: 120,
  orderType: 'market'
};

const COMMON_OVERRIDE_KEYS = [
  'amount',
  'quantity',
  'orderQuantity',
  'defaultQuantity',
  'quantityMultiplier',
  'cooldownSeconds',
  'cooldown_seconds',
  'entryCooldownSeconds',
  'entry_cooldown_seconds',
  'tradingWindowStart',
  'tradingWindowEnd',
  'sessionStart',
  'sessionEnd',
  'tradingTimezone',
  'timezone',
  'marketTimezone',
  'startTime',
  'endTime'
] as const;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const pickFirstString = (...values: unknown[]): string | null => {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return null;
};

const normalizeRuntimeProfileKey = (value?: string | null): string => {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized || normalized === 'local-spec-runtime-0.1') {
    return 'strategy-spec-service-default';
  }
  return normalized;
};

const walkObjectValues = (
  value: unknown,
  visitor: (record: Record<string, unknown>) => void
): void => {
  if (Array.isArray(value)) {
    value.forEach((item) => walkObjectValues(item, visitor));
    return;
  }
  if (!isPlainObject(value)) {
    return;
  }
  visitor(value);
  Object.values(value).forEach((item) => walkObjectValues(item, visitor));
};

export const resolveRuntimeOverrideDefaults = (
  bundle?: SpecBundle | null,
  currentOverride?: Record<string, unknown> | null
): Record<string, unknown> => {
  const defaults: Record<string, unknown> = { ...COMMON_RUNTIME_OVERRIDE_DEFAULTS };
  if (bundle) {
    for (const container of [
      bundle.releaseMetadata,
      bundle.manifest,
      bundle.compiledSpec,
      bundle.uiLayout,
      bundle.normalizedSpec
    ]) {
      walkObjectValues(container, (record) => {
        for (const key of COMMON_OVERRIDE_KEYS) {
          if (defaults[key] !== undefined && defaults[key] !== COMMON_RUNTIME_OVERRIDE_DEFAULTS[key]) {
            continue;
          }
          const candidate = record[key];
          if (
            candidate !== undefined &&
            candidate !== null &&
            (typeof candidate === 'string' || typeof candidate === 'number' || typeof candidate === 'boolean')
          ) {
            defaults[key] = candidate;
          }
        }
      });
    }
  }
  return {
    ...defaults,
    ...(currentOverride ?? {})
  };
};

export const resolveDeploymentDefaults = (
  versionId: number,
  bundle?: SpecBundle | null
): {
  versionId: number;
  runtimeProfileKey: string;
  symbolOverride: string;
  runtimeOverride: string;
} => {
  if (!bundle) {
    return {
      versionId,
      runtimeProfileKey: 'strategy-spec-service-default',
      symbolOverride: '',
      runtimeOverride: JSON.stringify(COMMON_RUNTIME_OVERRIDE_DEFAULTS, null, 2)
    };
  }

  const dataSubscriptionSpec = isPlainObject(bundle.normalizedSpec?.dataSubscriptionSpec)
    ? bundle.normalizedSpec.dataSubscriptionSpec
    : null;
  const riskManagementSpec = isPlainObject(bundle.normalizedSpec?.riskManagementSpec)
    ? bundle.normalizedSpec.riskManagementSpec
    : null;
  const subscriptions = Array.isArray(dataSubscriptionSpec?.subscriptions) ? dataSubscriptionSpec.subscriptions : [];
  const assetRules = Array.isArray(riskManagementSpec?.assetRules) ? riskManagementSpec.assetRules : [];
  const subscription = isPlainObject(subscriptions[0]) ? subscriptions[0] : null;
  const assetRule =
    assetRules.find((item): item is Record<string, unknown> => isPlainObject(item) && typeof item.symbol === "string") ?? null;
  const deploymentDefaults = [
    bundle.releaseMetadata,
    bundle.manifest,
    bundle.compiledSpec,
    bundle.uiLayout
  ].flatMap((item) => (isPlainObject(item) ? [item, item.deploymentDefaults] : []));
  const runtimeProfileKey = normalizeRuntimeProfileKey(
    pickFirstString(...deploymentDefaults.map((item) => (isPlainObject(item) ? item.runtimeProfileKey : null))) ??
      'strategy-spec-service-default'
  );
  const symbolOverride =
    pickFirstString(subscription?.symbol, assetRule?.symbol, ...deploymentDefaults.map((item) => (isPlainObject(item) ? item.symbolOverride : null))) ??
    '';

  return {
    versionId,
    runtimeProfileKey,
    symbolOverride,
    runtimeOverride: JSON.stringify(resolveRuntimeOverrideDefaults(bundle), null, 2)
  };
};

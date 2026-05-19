import type { SpecBundle } from '@services/specApi';

const DEFAULT_RUNTIME_OVERRIDE: Record<string, unknown> = {
  quantity: 1,
  cooldownSeconds: 120,
  orderType: 'market'
};

const RUNTIME_OVERRIDE_KEYS = [
  'quantity',
  'cooldownSeconds',
  'orderType',
  'quantityMultiplier',
  'tradingWindowStart',
  'tradingWindowEnd',
  'tradingTimezone',
  'sessionStart',
  'sessionEnd',
  'timezone',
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

const collectDeploymentDefaults = (bundle?: SpecBundle | null): Record<string, unknown>[] => {
  if (!bundle) {
    return [];
  }
  const containers: unknown[] = [
    bundle.releaseMetadata,
    bundle.manifest,
    bundle.compiledSpec,
    bundle.uiLayout,
    bundle.normalizedSpec?.metadata
  ];
  const items: Record<string, unknown>[] = [];
  for (const container of containers) {
    if (!isPlainObject(container)) {
      continue;
    }
    if (isPlainObject(container.deploymentDefaults)) {
      items.push(container.deploymentDefaults);
    }
    if (isPlainObject(container.runtimeOverrideDefaults)) {
      items.push(container.runtimeOverrideDefaults);
    }
  }
  return items;
};

const normalizeRuntimeOverride = (value?: Record<string, unknown> | null): Record<string, unknown> => {
  const raw = isPlainObject(value) ? value : {};
  const normalized: Record<string, unknown> = {};
  const quantityCandidate =
    raw.quantity ?? raw.amount ?? raw.orderQuantity ?? raw.defaultQuantity;
  if (quantityCandidate != null) {
    normalized.quantity = quantityCandidate;
  }
  const cooldownCandidate =
    raw.cooldownSeconds ??
    raw.cooldown_seconds ??
    raw.entryCooldownSeconds ??
    raw.entry_cooldown_seconds;
  if (cooldownCandidate != null) {
    normalized.cooldownSeconds = cooldownCandidate;
  }
  if (raw.orderType != null) {
    normalized.orderType = raw.orderType;
  }
  for (const [key, item] of Object.entries(raw)) {
    if (
      key === 'quantity' ||
      key === 'amount' ||
      key === 'orderQuantity' ||
      key === 'defaultQuantity' ||
      key === 'cooldownSeconds' ||
      key === 'cooldown_seconds' ||
      key === 'entryCooldownSeconds' ||
      key === 'entry_cooldown_seconds' ||
      key === 'orderType'
    ) {
      continue;
    }
    normalized[key] = item;
  }
  return normalized;
};

export const resolveRuntimeOverrideDefaults = (
  bundle?: SpecBundle | null,
  currentOverride?: Record<string, unknown> | null
): Record<string, unknown> => {
  const resolved = { ...DEFAULT_RUNTIME_OVERRIDE };
  for (const defaults of collectDeploymentDefaults(bundle)) {
    for (const key of RUNTIME_OVERRIDE_KEYS) {
      if (defaults[key] !== undefined) {
        resolved[key] = defaults[key];
      }
    }
  }
  return {
    ...resolved,
    ...normalizeRuntimeOverride(currentOverride)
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
      runtimeOverride: JSON.stringify(DEFAULT_RUNTIME_OVERRIDE, null, 2)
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
    assetRules.find((item): item is Record<string, unknown> => isPlainObject(item) && typeof item.symbol === 'string') ?? null;
  const deploymentDefaults = collectDeploymentDefaults(bundle);
  const runtimeProfileKey = normalizeRuntimeProfileKey(
    pickFirstString(...deploymentDefaults.map((item) => item.runtimeProfileKey)) ?? 'strategy-spec-service-default'
  );
  const symbolOverride =
    pickFirstString(subscription?.symbol, assetRule?.symbol, ...deploymentDefaults.map((item) => item.symbolOverride)) ?? '';

  return {
    versionId,
    runtimeProfileKey,
    symbolOverride,
    runtimeOverride: JSON.stringify(resolveRuntimeOverrideDefaults(bundle), null, 2)
  };
};

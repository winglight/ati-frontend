import { resolveRequestUrl } from './config.js';

export const BROKER_SWITCH_STATUSES = [
  'gating',
  'validating',
  'blocked',
  'staging',
  'restarting_target',
  'verifying_target',
  'refreshing_dependents',
  'rolling_back',
  'completed',
  'failed_rolled_back',
  'failed_manual_intervention'
] as const;

export type BrokerSwitchStatus = (typeof BROKER_SWITCH_STATUSES)[number];

export interface BrokerCapabilities {
  assetClasses: string[];
  orderTypes: string[];
  timeInForce: string[];
  marketDataStreams: string[];
  accountFeatures: string[];
  supportsFractional: boolean;
  supportsShorting: boolean;
  supportsReplace: boolean;
  supportsPartialFills: boolean;
  supportsScreener: boolean;
  supportsOptions: boolean;
  supportsFutures: boolean;
  symbolExamples: Record<string, string[]>;
}

export interface PerpetualSafetySummary {
  paperOnly: boolean;
  executionTargetId: string;
  marketDataTargetId: string;
  positionMode: string;
  marginMode: string;
  leverageDecimal: string;
  readiness: string;
  reconciliationReady: boolean;
  markAgeSeconds: number | null;
  indexAgeSeconds: number | null;
  fundingAgeSeconds: number | null;
  minimumLiquidationDistanceDecimal: string | null;
  fundingExposureDecimal: string;
}

export interface BrokerProfile {
  profileId: string;
  brokerAccountId?: string | null;
  maskedAccount?: string | null;
  accountDisplayName?: string | null;
  adapterType?: string;
  displayName: string;
  environment: string;
  enabled: boolean;
  installed: boolean;
  configured: boolean;
  configurationStatus: string;
  active: boolean;
  adapterVersion: string | null;
  protocolVersion: string | null;
  executionMode: string | null;
  dryRun: boolean | null;
  diagnosticCodes: string[];
  capabilities: BrokerCapabilities | null;
  perpetualSafety?: PerpetualSafetySummary | null;
}

export interface BrokerSwitchBlocker {
  code: string;
  source: string;
  message: string;
  details: Record<string, unknown>;
}

export interface BrokerSwitchOperation {
  operationId: string;
  previousAdapterId: string;
  targetAdapterId: string;
  status: BrokerSwitchStatus;
  correlationId: string | null;
  createdAt: string;
  updatedAt: string;
  transitionSequence: number;
  blockers: BrokerSwitchBlocker[];
  errorCode: string | null;
  errorMessage: string | null;
}

export interface BrokerRuntimeSnapshot {
  registryMode: boolean;
  activeProfileId: string | null;
  profiles: BrokerProfile[];
  operation: BrokerSwitchOperation | null;
  gateActive: boolean;
  controlPlaneAvailable?: boolean;
  error?: { code: string | null; message: string | null } | null;
}

export interface BrokerTargetValidation {
  adapterId: string;
  valid: boolean;
  blockers: BrokerSwitchBlocker[];
}

export interface BrokerExecutionModeChange {
  profileId: string;
  previousExecutionMode: string;
  executionMode: 'dry_run' | 'read_only';
  changed: boolean;
  status: string;
  operationId: string | null;
}

export interface BrokerRuntimeErrorOptions {
  status?: number;
  code?: string | null;
  requestId?: string | null;
  system?: boolean;
  response?: unknown;
}

export class BrokerRuntimeApiError extends Error {
  readonly status?: number;
  readonly code: string | null;
  readonly requestId: string | null;
  readonly system: boolean;
  readonly response?: unknown;

  constructor(message: string, options: BrokerRuntimeErrorOptions = {}) {
    super(message);
    this.name = 'BrokerRuntimeApiError';
    this.status = options.status;
    this.code = options.code ?? null;
    this.requestId = options.requestId ?? null;
    this.system = options.system ?? (!options.status || options.status >= 500);
    this.response = options.response;
  }
}

type JsonObject = Record<string, unknown>;

const asObject = (value: unknown): JsonObject =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : {};

const asString = (value: unknown, fallback = ''): string =>
  typeof value === 'string' && value.trim() ? value.trim() : fallback;

const asNullableString = (value: unknown): string | null => {
  const normalized = asString(value);
  return normalized || null;
};

const asBoolean = (value: unknown): boolean => value === true;

const asNullableNumber = (value: unknown): number | null => {
  const normalized = Number(value);
  return value !== null && value !== '' && Number.isFinite(normalized) ? normalized : null;
};

const asStringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((item) => asString(item)).filter(Boolean) : [];

const asStringArrayRecord = (value: unknown): Record<string, string[]> =>
  Object.fromEntries(
    Object.entries(asObject(value))
      .map(([key, items]) => [key, asStringArray(items)] as const)
      .filter(([, items]) => items.length > 0)
  );

const mapBrokerCapabilities = (value: unknown): BrokerCapabilities | null => {
  const payload = asObject(value);
  if (!Object.keys(payload).length) return null;
  return {
    assetClasses: asStringArray(payload.asset_classes),
    orderTypes: asStringArray(payload.order_types),
    timeInForce: asStringArray(payload.time_in_force),
    marketDataStreams: asStringArray(payload.market_data_streams),
    accountFeatures: asStringArray(payload.account_features),
    supportsFractional: asBoolean(payload.supports_fractional),
    supportsShorting: asBoolean(payload.supports_shorting),
    supportsReplace: asBoolean(payload.supports_replace),
    supportsPartialFills: asBoolean(payload.supports_partial_fills),
    supportsScreener: asBoolean(payload.supports_screener),
    supportsOptions: asBoolean(payload.supports_options),
    supportsFutures: asBoolean(payload.supports_futures),
    symbolExamples: asStringArrayRecord(payload.symbol_examples)
  };
};

export const mapPerpetualSafetySummary = (
  value: unknown
): PerpetualSafetySummary | null => {
  const payload = asObject(value);
  if (!Object.keys(payload).length) return null;
  return {
    paperOnly: asBoolean(payload.paperOnly),
    executionTargetId: asString(payload.executionTargetId),
    marketDataTargetId: asString(payload.marketDataTargetId),
    positionMode: asString(payload.positionMode, 'UNKNOWN'),
    marginMode: asString(payload.marginMode, 'UNKNOWN'),
    leverageDecimal: asString(payload.leverageDecimal),
    readiness: asString(payload.readiness, 'unavailable'),
    reconciliationReady: asBoolean(payload.reconciliationReady),
    markAgeSeconds: asNullableNumber(payload.markAgeSeconds),
    indexAgeSeconds: asNullableNumber(payload.indexAgeSeconds),
    fundingAgeSeconds: asNullableNumber(payload.fundingAgeSeconds),
    minimumLiquidationDistanceDecimal: asNullableString(
      payload.minimumLiquidationDistanceDecimal
    ),
    fundingExposureDecimal: asString(payload.fundingExposureDecimal, '0')
  };
};

const isBrokerSwitchStatus = (value: string): value is BrokerSwitchStatus =>
  (BROKER_SWITCH_STATUSES as readonly string[]).includes(value);

export const mapBrokerProfile = (value: unknown): BrokerProfile => {
  const payload = asObject(value);
  return {
    profileId: asString(payload.profile_id),
    brokerAccountId: asNullableString(payload.current_broker_account_id),
    maskedAccount: asNullableString(asObject(payload.broker_account).broker_account_masked),
    accountDisplayName: asNullableString(asObject(payload.broker_account).display_name),
    adapterType: asString(payload.adapter_type, asString(payload.profile_id)),
    displayName: asString(payload.display_name, asString(payload.profile_id, 'Broker Adapter')),
    environment: asString(payload.environment, 'UNKNOWN').toUpperCase(),
    enabled: asBoolean(payload.enabled),
    installed: asBoolean(payload.installed),
    configured: asBoolean(payload.configured),
    configurationStatus: asString(payload.configuration_status, 'unknown'),
    active: asBoolean(payload.active),
    adapterVersion: asNullableString(payload.adapter_version),
    protocolVersion: asNullableString(payload.protocol_version),
    executionMode: asNullableString(payload.execution_mode),
    dryRun: typeof payload.dry_run === 'boolean' ? payload.dry_run : null,
    diagnosticCodes: asStringArray(payload.diagnostic_codes),
    capabilities: mapBrokerCapabilities(payload.capabilities),
    perpetualSafety: mapPerpetualSafetySummary(payload.perpetual_safety_summary)
  };
};

export const mapBrokerSwitchOperation = (value: unknown): BrokerSwitchOperation | null => {
  const payload = asObject(value);
  const operationId = asString(payload.operation_id);
  const rawStatus = asString(payload.status);
  if (!operationId || !isBrokerSwitchStatus(rawStatus)) {
    return null;
  }
  const blockers = Array.isArray(payload.blockers)
    ? payload.blockers.map((item): BrokerSwitchBlocker => {
        const blocker = asObject(item);
        return {
          code: asString(blocker.code, 'broker_switch_preflight_unavailable'),
          source: asString(blocker.source, 'unknown'),
          message: asString(blocker.message, 'Broker adapter switch was blocked'),
          details: asObject(blocker.details)
        };
      })
    : [];
  return {
    operationId,
    previousAdapterId: asString(payload.previous_adapter_id),
    targetAdapterId: asString(payload.target_adapter_id),
    status: rawStatus,
    correlationId: asNullableString(payload.correlation_id),
    createdAt: asString(payload.created_at),
    updatedAt: asString(payload.updated_at),
    transitionSequence: Number.isFinite(Number(payload.transition_sequence))
      ? Number(payload.transition_sequence)
      : 0,
    blockers,
    errorCode: asNullableString(payload.error_code),
    errorMessage: asNullableString(payload.error_message)
  };
};

export const mapBrokerRuntimeSnapshot = (value: unknown): BrokerRuntimeSnapshot => {
  const payload = asObject(value);
  const profiles = Array.isArray(payload.profiles)
    ? payload.profiles.map(mapBrokerProfile).filter((profile) => profile.profileId)
    : [];
  return {
    registryMode: asBoolean(payload.registry_mode),
    activeProfileId: asNullableString(payload.active_profile_id),
    profiles,
    operation: mapBrokerSwitchOperation(payload.switch),
    gateActive: asBoolean(payload.gate_active),
    controlPlaneAvailable: payload.control_plane_available !== false,
    error: Object.keys(asObject(payload.error)).length
      ? {
          code: asNullableString(asObject(payload.error).code),
          message: asNullableString(asObject(payload.error).message)
        }
      : null
  };
};

const parseResponseBody = async (response: Response): Promise<unknown> => {
  const text = await response.text();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new BrokerRuntimeApiError('Broker runtime returned an invalid JSON response', {
      status: response.status,
      requestId: response.headers.get('x-request-id'),
      system: true,
      response: text
    });
  }
};

const errorFromResponse = (response: Response, body: unknown): BrokerRuntimeApiError => {
  const payload = asObject(body);
  const detail = payload.detail;
  const detailObject = asObject(detail);
  const message =
    asString(detailObject.message) ||
    (typeof detail === 'string' ? detail : '') ||
    asString(payload.message) ||
    `Broker runtime request failed (HTTP ${response.status})`;
  const code = asNullableString(detailObject.code) ?? asNullableString(payload.code);
  return new BrokerRuntimeApiError(message, {
    status: response.status,
    code,
    requestId: response.headers.get('x-request-id'),
    system: response.status >= 500 || response.status < 400,
    response: body
  });
};

const requestBrokerRuntime = async (
  path: string,
  init: RequestInit = {},
  timeoutMs?: number
): Promise<unknown> => {
  let response: Response;
  const timeoutController = timeoutMs ? new AbortController() : null;
  let timedOut = false;
  const forwardAbort = () => timeoutController?.abort();
  if (timeoutController && init.signal) {
    if (init.signal.aborted) {
      timeoutController.abort();
    } else {
      init.signal.addEventListener('abort', forwardAbort, { once: true });
    }
  }
  const timeoutId = timeoutController
    ? globalThis.setTimeout(() => {
        timedOut = true;
        timeoutController.abort();
      }, timeoutMs)
    : null;
  const cleanup = () => {
    if (timeoutId !== null) globalThis.clearTimeout(timeoutId);
    init.signal?.removeEventListener('abort', forwardAbort);
  };
  try {
    response = await fetch(resolveRequestUrl(path), {
      credentials: 'include',
      ...init,
      signal: timeoutController?.signal ?? init.signal,
      headers: {
        Accept: 'application/json',
        ...(init.headers ?? {})
      }
    });
  } catch (error) {
    cleanup();
    if (timedOut) {
      throw new BrokerRuntimeApiError('Broker adapter safety checks timed out', {
        code: 'broker_runtime_request_timeout',
        system: true
      });
    }
    throw new BrokerRuntimeApiError(
      error instanceof Error ? error.message : 'Broker runtime network request failed',
      { system: true }
    );
  }
  try {
    const body = await parseResponseBody(response);
    if (!response.ok) {
      throw errorFromResponse(response, body);
    }
    return body;
  } catch (error) {
    if (timedOut) {
      throw new BrokerRuntimeApiError('Broker adapter safety checks timed out', {
        code: 'broker_runtime_request_timeout',
        system: true
      });
    }
    throw error;
  } finally {
    cleanup();
  }
};

export const fetchBrokerAdapters = async (): Promise<BrokerRuntimeSnapshot> =>
  mapBrokerRuntimeSnapshot(await requestBrokerRuntime('/runtime/broker-adapters'));

export const fetchBrokerSelector = async (): Promise<BrokerRuntimeSnapshot> =>
  mapBrokerRuntimeSnapshot(await requestBrokerRuntime('/runtime/broker-adapters/selector'));

export const validateBrokerAdapter = async (
  adapterId: string,
  signal?: AbortSignal,
  timeoutMs = 60_000
): Promise<BrokerTargetValidation> => {
  const payload = asObject(
    await requestBrokerRuntime(
      `/runtime/broker-adapters/${encodeURIComponent(adapterId)}/validate`,
      { method: 'POST', signal },
      timeoutMs
    )
  );
  const blockers = Array.isArray(payload.blockers)
    ? payload.blockers.map((item): BrokerSwitchBlocker => {
        const blocker = asObject(item);
        return {
          code: asString(blocker.code, 'broker_switch_preflight_unavailable'),
          source: asString(blocker.source, 'unknown'),
          message: asString(blocker.message, 'Broker adapter switch preflight failed'),
          details: asObject(blocker.details)
        };
      })
    : [];
  return {
    adapterId: asString(payload.adapter_id, adapterId),
    valid: payload.valid === true && blockers.length === 0,
    blockers
  };
};

export const changeBrokerExecutionMode = async (
  adapterId: string,
  executionMode: 'dry_run' | 'read_only'
): Promise<BrokerExecutionModeChange> => {
  const payload = asObject(
    await requestBrokerRuntime(
      `/runtime/broker-adapters/${encodeURIComponent(adapterId)}/execution-mode`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ execution_mode: executionMode, confirm: true })
      }
    )
  );
  const profileId = asString(payload.profile_id);
  const returnedMode = asString(payload.execution_mode);
  if (
    !profileId ||
    (returnedMode !== 'dry_run' && returnedMode !== 'read_only') ||
    typeof payload.changed !== 'boolean'
  ) {
    throw new BrokerRuntimeApiError(
      'Broker runtime returned an invalid execution-mode result',
      { system: true, response: payload }
    );
  }
  return {
    profileId,
    previousExecutionMode: asString(payload.previous_execution_mode),
    executionMode: returnedMode,
    changed: payload.changed,
    status: asString(payload.status),
    operationId: asNullableString(payload.operation_id)
  };
};

export const activateBrokerAdapter = async (
  adapterId: string,
  idempotencyKey: string
): Promise<BrokerSwitchOperation> => {
  const payload = await requestBrokerRuntime(
    `/runtime/broker-adapters/${encodeURIComponent(adapterId)}/activate`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey
      },
      body: '{}'
    }
  );
  const operation = mapBrokerSwitchOperation(payload);
  if (!operation) {
    throw new BrokerRuntimeApiError('Broker runtime returned an invalid switch operation', {
      system: true,
      response: payload
    });
  }
  return operation;
};

export const createBrokerSwitchIdempotencyKey = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `broker-switch-${crypto.randomUUID()}`;
  }
  return `broker-switch-${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

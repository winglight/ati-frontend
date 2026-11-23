import i18n from '@i18n';
import { recoverableOrderCommand } from './orderCommandRecovery';
import type { OrderItem } from '@features/dashboard/types';
import {
  buildGetRequestCoalesceKey,
  coalesceGetJsonRequest,
  isCoalescableGetRequest,
  resolveRequestUrl
} from './config.js';

export interface OrderRecordPayload {
  id?: number | string;
  order_id?: number | string | null;
  client_order_id?: number | string | null;
  adapter_id?: string | null;
  adapter_order_id?: number | string | null;
  adapter_order_ref?: number | string | null;
  adapter_metadata?: Record<string, unknown> | null;
  symbol?: string | null;
  side?: string | null;
  status?: string | null;
  quantity?: number | string | null;
  filled_quantity?: number | string | null;
  filled?: number | string | null;
  order_type?: string | null;
  type?: string | null;
  price?: number | string | null;
  limit_price?: number | string | null;
  stop_price?: number | string | null;
  account?: string | null;
  account_id?: string | null;
  commission?: number | string | null;
  pnl?: number | string | null;
  realized_pnl?: number | string | null;
  unrealized_pnl?: number | string | null;
  rejection_reason?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  timestamp?: string | null;
  order_source?: string | null;
  source?: string | null;
  strategy?: string | null;
  strategy_name?: string | null;
  rule_id?: string | null;
  notes?: string | null;
  position_effect?: string | null;
  position_opened_at?: string | null;
  positionOpenedAt?: string | null;
  decision_trace_id?: string | null;
  sim_run_id?: string | null;
  exec_plan_id?: string | null;
  execution_kind?: string | null;
  exit_reason_semantic?: string | null;
  intent_id?: string | null;
  exit_id?: string | null;
  pnl_estimated?: boolean | null;
  metadata?: Record<string, unknown> | null;
  raw_payload?: Record<string, unknown> | null;
  pricing_trace_json?: Record<string, unknown> | string | null;
  [key: string]: unknown;
}

export interface OrderEventPayload extends OrderRecordPayload {
  status_changed?: boolean | null;
  remaining_quantity?: number | string | null;
  fill_delta?: number | string | null;
  last_fill_price?: number | string | null;
  last_fill_quantity?: number | string | null;
}

export interface OrderListResponsePayload {
  items?: OrderRecordPayload[] | null;
  total?: number | null;
  page?: number | null;
  page_size?: number | null;
  has_next?: boolean | null;
}

export type OrderListScope = 'active' | 'pnl' | 'all';

export interface OrderListParams {
  scope?: OrderListScope;
  page?: number;
  pageSize?: number;
  symbol?: string;
  decisionTraceId?: string;
  simRunId?: string;
  execPlanId?: string;
  packageId?: number;
  packageVersionId?: number;
  deploymentId?: number;
  positionGroupId?: number;
  status?: string[];
  strategy?: string;
  source?: string;
  start?: string;
  end?: string;
  includeDeleted?: boolean;
  ruleId?: string;
}

export interface OrderListResult {
  items: OrderItem[];
  total: number;
  page: number;
  pageSize: number;
  hasNext: boolean;
}

const BACKEND_STATUS_VALUES = new Set([
  'PendingSubmit',
  'Submitted',
  'PreSubmitted',
  'Filled',
  'Cancelled',
  'ApiCancelled',
  'Inactive',
  'Rejected',
  'Unknown'
]);

export const mapStatusFilterToBackend = (status: string): string[] => {
  if (BACKEND_STATUS_VALUES.has(status)) {
    return [status];
  }
  const normalized = normalizeStatusKey(status);
  const mapped: Record<string, string[]> = {
    pending: ['PendingSubmit'],
    working: ['Submitted', 'PreSubmitted'],
    filled: ['Filled'],
    cancelled: ['Cancelled', 'ApiCancelled'],
    rejected: ['Rejected'],
    inactive: ['Inactive']
  };
  return mapped[normalized] ?? [status];
};

interface OrderResponsePayload {
  order?: OrderRecordPayload | null;
}

export interface CreateOrderRequest {
  symbol: string;
  secType?: string | null;
  side: 'buy' | 'sell';
  type: 'limit' | 'market' | 'stop';
  quantity: number;
  price?: number | null;
  stopPrice?: number | null;
  timeInForce?: string | null;
  destination?: string | null;
  transmit?: boolean;
  tag?: string | null;
  comment?: string | null;
  manualProtection?: {stopLossPrice:number;takeProfitPrice:number};
  manualProtectionConfirmationId?: string;
}

export interface CancelAllOrdersResponse {
  [key: string]: unknown;
}

export interface SyncOrdersResponsePayload {
  accepted?: boolean | null;
  job_id?: string | null;
  started?: boolean | null;
  status?: string | null;
  received_at?: string | null;
}

export interface SyncOrdersResult {
  accepted: boolean;
  jobId: string;
  started: boolean;
  status: string;
  receivedAt: string;
}

export class OrdersApiError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'OrdersApiError';
  }
}

const requestJson = async <T>(
  path: string,
  token: string,
  init: RequestInit = {},
  options: { errorMessage?: string } = {}
): Promise<T> => {
  const url = resolveRequestUrl(path);
  const headers: HeadersInit = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
    ...(init.headers ?? {})
  };
  if (init.body && !(headers as Record<string, string>)['Content-Type']) {
    (headers as Record<string, string>)['Content-Type'] = 'application/json';
  }

  const send = async (): Promise<T> => {
    const response = await fetch(url, { ...init, headers, credentials: 'include' });

    if (response.status === 401) {
      throw new OrdersApiError(i18n.t('orders.errors.unauthorized'), response.status);
    }
    if (!response.ok) {
      let detail = options.errorMessage ?? i18n.t('orders.errors.list_failed');
      try {
        const payload = await response.json();
        if (payload && typeof payload === 'object' && typeof payload.detail === 'string') {
          detail = payload.detail;
        }
      } catch (_error) {
        void _error;
      }
      throw new OrdersApiError(detail, response.status);
    }

    try {
      return (await response.json()) as T;
    } catch (_error) {
      throw new OrdersApiError(i18n.t('orders.errors.invalid_response'), response.status);
    }
  };

  if (isCoalescableGetRequest(init)) {
    return coalesceGetJsonRequest(buildGetRequestCoalesceKey(url, token), send);
  }
  return send();
};

const toNumber = (value: unknown): number => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
};

const toNullableNumber = (value: unknown): number | null => {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const toNullableString = (value: unknown): string | null => {
  if (value === null || value === undefined) {
    return null;
  }
  const text = String(value).trim();
  return text.length > 0 ? text : null;
};

const normalizeSide = (value: string | null | undefined): OrderItem['side'] => {
  const normalized = value?.toString().trim().toLowerCase();
  if (normalized === 'buy' || normalized === 'b' || normalized === 'long') {
    return 'buy';
  }
  if (normalized === 'sell' || normalized === 's' || normalized === 'short') {
    return 'sell';
  }
  return 'buy';
};

const normalizeType = (value: string | null | undefined): OrderItem['type'] => {
  const normalized = value?.toString().trim().toLowerCase();
  if (!normalized) {
    return 'limit';
  }
  if (normalized === 'mkt' || normalized.includes('market')) {
    return 'market';
  }
  if (normalized.startsWith('stp') || normalized.includes('stop')) {
    return 'stop';
  }
  if (normalized === 'lmt' || normalized.includes('limit')) {
    return 'limit';
  }
  return 'limit';
};

const normalizeStatusKey = (value: string): string => value.replace(/[\s_-]+/g, '').toLowerCase();

const STATUS_LOOKUP: Record<string, OrderItem['status']> = {
  filled: 'filled',
  executed: 'filled',
  done: 'filled',
  completed: 'filled',
  complete: 'filled',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  cancelledunfilled: 'cancelled',
  canceledunfilled: 'cancelled',
  cancelledfilled: 'cancelled',
  canceledfilled: 'cancelled',
  cancelledpartial: 'cancelled',
  canceledpartial: 'cancelled',
  apicancelled: 'cancelled',
  pendingcancel: 'pending',
  pendingcxl: 'pending',
  cancelsubmitted: 'pending',
  rejected: 'rejected',
  decline: 'rejected',
  declined: 'rejected',
  pending: 'pending',
  pendingnew: 'pending',
  pendingsubmit: 'pending',
  submitted: 'working',
  presubmitted: 'working',
  working: 'working',
  live: 'working',
  open: 'working',
  inactive: 'inactive'
};

const STATUS_PATTERNS: Array<[RegExp, OrderItem['status']]> = [
  [/inactive/, 'inactive'],
  [/pendingcancel|pendingcxl|cancelsubmit/, 'pending'],
  [/apicancel/, 'cancelled'],
  [/(cancel|cxl)/, 'cancelled'],
  [/(reject|declin)/, 'rejected'],
  [/(filled|execut|done|complete)/, 'filled'],
  [/pending|queue|hold/, 'pending'],
  [/(submit|work|live|open)/, 'working']
];

const resolveEffectiveFilledState = (context?: {
  quantity?: number | null;
  filled?: number | null;
  remaining?: number | null;
}): boolean => {
  if (!context) {
    return false;
  }
  const quantity = typeof context.quantity === 'number' && Number.isFinite(context.quantity) ? context.quantity : null;
  const filled = typeof context.filled === 'number' && Number.isFinite(context.filled) ? context.filled : null;
  const remaining =
    typeof context.remaining === 'number' && Number.isFinite(context.remaining) ? context.remaining : null;
  const tolerance = 1e-9;

  if (filled === null || filled <= tolerance) {
    return false;
  }
  if (quantity !== null && filled >= Math.max(quantity - tolerance, 0)) {
    return true;
  }
  return remaining !== null && remaining <= tolerance;
};

const normalizeStatus = (
  value: string | null | undefined,
  context?: {
    quantity?: number | null;
    filled?: number | null;
    remaining?: number | null;
  }
): OrderItem['status'] => {
  if (value === null || value === undefined) {
    return resolveEffectiveFilledState(context) ? 'filled' : 'pending';
  }
  const text = value.toString().trim();
  if (!text) {
    return resolveEffectiveFilledState(context) ? 'filled' : 'pending';
  }

  const canonical = normalizeStatusKey(text);
  const effectivelyFilled = resolveEffectiveFilledState(context);
  if (effectivelyFilled && (canonical in STATUS_LOOKUP || /inactive|cancel|cxl/.test(canonical))) {
    return 'filled';
  }
  if (canonical in STATUS_LOOKUP) {
    return STATUS_LOOKUP[canonical];
  }

  for (const [pattern, status] of STATUS_PATTERNS) {
    if (pattern.test(canonical)) {
      return status;
    }
  }

  return effectivelyFilled ? 'filled' : 'pending';
};

const extractRawStatus = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
};

const resolveSource = (payload: OrderRecordPayload): string => {
  const normalize = (value: unknown): string | null => {
    if (typeof value !== 'string') {
      return null;
    }
    const text = value.trim();
    return text.length > 0 ? text : null;
  };

  const explicitSource = normalize(payload.source);
  if (explicitSource) {
    return explicitSource;
  }

  const metadataSource =
    typeof payload.metadata === 'object' && payload.metadata
      ? normalize((payload.metadata as Record<string, unknown>).source)
      : null;
  if (metadataSource) {
    return metadataSource;
  }

  const orderSource = normalize(payload.order_source);
  if (orderSource) {
    return orderSource;
  }

  const strategyName = normalize(payload.strategy_name);
  if (strategyName) {
    return strategyName;
  }
  const strategy = normalize(payload.strategy);
  if (strategy) {
    return strategy;
  }

  return '—';
};

const toNullableBoolean = (value: unknown): boolean | null => {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const token = value.trim().toLowerCase();
    if (token === 'true' || token === '1' || token === 'yes' || token === 'on') {
      return true;
    }
    if (token === 'false' || token === '0' || token === 'no' || token === 'off') {
      return false;
    }
  }
  return null;
};

const resolvePnlEstimated = (payload: OrderRecordPayload): boolean => {
  const explicit = toNullableBoolean(payload.pnl_estimated);
  if (explicit !== null) {
    return explicit;
  }
  const metadata =
    typeof payload.metadata === 'object' && payload.metadata
      ? (payload.metadata as Record<string, unknown>)
      : null;
  const metadataFlag = metadata ? toNullableBoolean(metadata.pnl_estimated) : null;
  if (metadataFlag !== null) {
    return metadataFlag;
  }
  const rawPayload =
    typeof payload.raw_payload === 'object' && payload.raw_payload
      ? (payload.raw_payload as Record<string, unknown>)
      : null;
  const rawMetadata =
    rawPayload && typeof rawPayload.metadata === 'object' && rawPayload.metadata
      ? (rawPayload.metadata as Record<string, unknown>)
      : null;
  return toNullableBoolean(rawMetadata?.pnl_estimated) ?? false;
};

const resolveExecutionKind = (
  payload: OrderRecordPayload | OrderEventPayload
): OrderItem['executionKind'] => {
  const record = payload as Record<string, unknown>;
  const rawPayload =
    typeof payload.raw_payload === 'object' && payload.raw_payload
      ? (payload.raw_payload as Record<string, unknown>)
      : null;
  const rawMetadata =
    rawPayload && typeof rawPayload.metadata === 'object' && rawPayload.metadata
      ? (rawPayload.metadata as Record<string, unknown>)
      : null;
  const candidates = [
    payload.execution_kind,
    record.executionKind,
    rawPayload?.execution_kind,
    rawPayload?.executionKind,
    rawMetadata?.execution_kind,
    rawMetadata?.executionKind
  ];
  for (const value of candidates) {
    if (typeof value !== 'string') {
      continue;
    }
    const normalized = value.trim().toLowerCase();
    if (normalized === 'intent' || normalized === 'exit') {
      return normalized;
    }
  }
  if (payload.exit_id || rawPayload?.exit_id || rawPayload?.exitId || rawMetadata?.exit_id || rawMetadata?.exitId) {
    return 'exit';
  }
  if (payload.intent_id || rawPayload?.intent_id || rawPayload?.intentId || rawMetadata?.intent_id || rawMetadata?.intentId) {
    return 'intent';
  }
  return null;
};

const resolveTimestamp = (payload: OrderRecordPayload): string => {
  const candidates = [payload.timestamp, payload.updated_at, payload.created_at];
  for (const entry of candidates) {
    if (entry && typeof entry === 'string' && entry.trim()) {
      return entry;
    }
  }
  return new Date().toISOString();
};

const resolvePrice = (payload: OrderRecordPayload): number | undefined => {
  const candidates = [payload.price, payload.limit_price, payload.stop_price];
  for (const entry of candidates) {
    if (entry === null || entry === undefined) {
      continue;
    }
    const number = toNumber(entry);
    if (number !== 0 || entry === 0 || entry === '0') {
      return number;
    }
  }
  return undefined;
};

const normalisePayload = (payload: OrderRecordPayload | OrderEventPayload | undefined): Record<string, unknown> => {
  if (!payload || typeof payload !== 'object') {
    return {};
  }
  return { ...payload };
};

const toRecordOrNull = (value: unknown): Record<string, unknown> | null => {
  if (!value) {
    return null;
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return null;
};

const mapOrderSideToPayload = (side: CreateOrderRequest['side']): 'BUY' | 'SELL' => {
  return side === 'sell' ? 'SELL' : 'BUY';
};

const mapOrderTypeToPayload = (type: CreateOrderRequest['type']): 'MKT' | 'LMT' | 'STP' => {
  switch (type) {
    case 'market':
      return 'MKT';
    case 'stop':
      return 'STP';
    case 'limit':
    default:
      return 'LMT';
  }
};

const normalizeSecTypeForOrder = (secType?: string | null): string => {
  const text = typeof secType === 'string' ? secType.trim().toUpperCase() : '';
  return text || 'STK';
};

export const mapOrderRecord = (payload: OrderRecordPayload): OrderItem => {
  const recordMap = payload as Record<string, unknown>;
  const quantity = toNumber(payload.quantity);
  const filled = toNumber(payload.filled_quantity ?? payload.filled ?? 0);
  const remaining =
    payload.remaining_quantity !== undefined && payload.remaining_quantity !== null
      ? toNumber(payload.remaining_quantity)
      : Math.max(quantity - filled, 0);
  const fillPriceCandidate =
    recordMap.avg_fill_price ?? recordMap.fill_price ?? recordMap.last_fill_price;
  const commissionCandidate = recordMap.commission;
  const pnlCandidate = recordMap.pnl ?? recordMap.realized_pnl;
  const realizedCandidate = recordMap.realized_pnl;
  const unrealizedCandidate = recordMap.unrealized_pnl;
  const rejectionCandidate = recordMap.rejection_reason;
  const exchangeCandidate = recordMap.exchange;
  const secTypeCandidate = recordMap.sec_type;
  const accountCandidate = recordMap.account ?? recordMap.account_id ?? recordMap.accountId;
  const notesCandidate = recordMap.notes;

  const createdAt = typeof payload.created_at === 'string' ? payload.created_at : null;
  const executedAt =
    typeof recordMap.executed_at === 'string' ? (recordMap.executed_at as string) : null;

  let notes: string | null = null;
  if (typeof notesCandidate === 'string') {
    const trimmed = notesCandidate.trim();
    if (trimmed.length) {
      notes = trimmed;
    }
  }

  const protection = toRecordOrNull(payload.manual_protection);

  return {
    ...(protection?.state==='pending_activation'?{manualProtection:{state:'pending_activation' as const}}:{}),
    id: payload.id !== undefined && payload.id !== null ? String(payload.id) : '—',
    adapterId: toNullableString(payload.adapter_id) ?? '',
    adapterOrderId: toNullableString(payload.adapter_order_id),
    adapterOrderRef: toNullableString(payload.adapter_order_ref),
    adapterMetadata: toRecordOrNull(payload.adapter_metadata),
    clientOrderId: toNullableString(payload.client_order_id),
    symbol: payload.symbol ?? '—',
    side: normalizeSide(payload.side),
    type: normalizeType(payload.order_type ?? payload.type ?? null),
    quantity,
    filled,
    remaining,
    price: resolvePrice(payload),
    limitPrice: toNullableNumber(payload.limit_price),
    stopPrice: toNullableNumber(payload.stop_price),
    fillPrice: toNullableNumber(fillPriceCandidate),
    status: normalizeStatus(payload.status, { quantity, filled, remaining }),
    rawStatus: extractRawStatus(payload.status),
    source: resolveSource(payload),
    updatedAt: resolveTimestamp(payload),
    createdAt,
    executedAt,
    positionOpenedAt: toNullableString(recordMap.position_opened_at ?? recordMap.positionOpenedAt),
    exchange: toNullableString(exchangeCandidate),
    secType: toNullableString(secTypeCandidate),
    account: toNullableString(accountCandidate),
    commission: (() => {
      const v = toNullableNumber(commissionCandidate);
      return v === null || v === undefined ? v : -Math.abs(v);
    })(),
    pnl: toNullableNumber(pnlCandidate),
    realizedPnl: toNullableNumber(realizedCandidate),
    unrealizedPnl: toNullableNumber(unrealizedCandidate),
    rejectionReason: toNullableString(rejectionCandidate),
    copilotAssessments: Array.isArray(recordMap.copilot_assessments) ? recordMap.copilot_assessments as Array<Record<string, unknown>> : undefined,
    copilotAssessmentsStatus: toNullableString(recordMap.copilot_assessments_status),
    strategy: toNullableString(payload.strategy),
    strategyName: toNullableString(payload.strategy_name),
    parentOrderId: toNullableString(payload.parent_order_id),
    ruleId: payload.rule_id ?? null,
    notes,
    orderSource: toNullableString(payload.order_source),
    positionEffect: toNullableString(recordMap.position_effect ?? recordMap.positionEffect),
    decisionTraceId: toNullableString(payload.decision_trace_id),
    simRunId: toNullableString(payload.sim_run_id),
    execPlanId: toNullableString(payload.exec_plan_id),
    packageId: toNullableNumber(recordMap.package_id),
    packageVersionId: toNullableNumber(recordMap.package_version_id),
    deploymentId: toNullableNumber(recordMap.deployment_id),
    positionGroupId: toNullableNumber(recordMap.position_group_id),
    orderSpecId: toNullableString(recordMap.order_spec_id),
    signalNodeId: toNullableString(recordMap.signal_node_id),
    eeRuleId: toNullableString(recordMap.ee_rule_id),
    intentType: toNullableString(recordMap.intent_type),
    correlationId: toNullableString(recordMap.correlation_id),
    pricingPolicy: toNullableString(recordMap.pricing_policy),
    pricingTraceJson: toRecordOrNull(payload.pricing_trace_json ?? recordMap.pricingTraceJson),
    executionKind: resolveExecutionKind(payload),
    exitReasonSemantic: toNullableString(recordMap.exit_reason_semantic ?? recordMap.exitReasonSemantic),
    intentId: toNullableString(payload.intent_id),
    exitId: toNullableString(payload.exit_id),
    pnlEstimated: resolvePnlEstimated(payload),
    pnlSource: toNullableString(recordMap.pnl_source),
    pnlQuality: toNullableString(recordMap.pnl_quality),
    commissionSource: toNullableString(recordMap.commission_source),
    brokerReportedPnl: toNullableNumber(recordMap.broker_reported_pnl),
    raw: normalisePayload(payload)
  };
};

const resolveIdentifier = (payload: OrderEventPayload): string | null => {
  const candidates = [payload.id, payload.order_id, payload.client_order_id, payload.adapter_order_id];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null) {
      continue;
    }
    const text = String(candidate).trim();
    if (text) {
      return text;
    }
  }
  return null;
};

export const mapOrderEventToChanges = (
  payload: OrderEventPayload
): { id: string; changes: Partial<OrderItem> } | null => {
  const identifier = resolveIdentifier(payload);
  if (!identifier) {
    return null;
  }

  const changes: Partial<OrderItem> = {};
  const recordMap = payload as Record<string, unknown>;
  const quantityValue =
    payload.quantity !== undefined && payload.quantity !== null ? toNumber(payload.quantity) : undefined;
  const filledValue =
    payload.filled_quantity !== undefined || payload.filled !== undefined
      ? toNumber(payload.filled_quantity ?? payload.filled ?? 0)
      : undefined;
  const remainingValue =
    payload.remaining_quantity !== undefined && payload.remaining_quantity !== null
      ? toNumber(payload.remaining_quantity)
      : undefined;

  if (payload.symbol !== undefined && payload.symbol !== null) {
    changes.symbol = String(payload.symbol);
  }
  if (payload.side !== undefined) {
    changes.side = normalizeSide(payload.side);
  }
  const typeSource = payload.order_type ?? payload.type ?? null;
  if (typeSource !== null && typeSource !== undefined) {
    changes.type = normalizeType(typeSource);
  }
  // order_id presence is handled by resolveIdentifier; no direct field mapping required
  if (payload.adapter_order_id !== undefined) {
    changes.adapterOrderId = toNullableString(payload.adapter_order_id);
  }
  if (payload.adapter_id !== undefined) {
    changes.adapterId = toNullableString(payload.adapter_id) ?? '';
  }
  if (payload.adapter_order_ref !== undefined) {
    changes.adapterOrderRef = toNullableString(payload.adapter_order_ref);
  }
  if (payload.adapter_metadata !== undefined) {
    changes.adapterMetadata = toRecordOrNull(payload.adapter_metadata);
  }
  if (payload.client_order_id !== undefined) {
    changes.clientOrderId = toNullableString(payload.client_order_id);
  }
  if (payload.order_source !== undefined) {
    changes.orderSource = toNullableString(payload.order_source);
  }
  if (payload.strategy_name !== undefined) {
    changes.strategyName = toNullableString(payload.strategy_name);
  }
  if (payload.strategy !== undefined) {
    changes.strategy = toNullableString(payload.strategy);
  }
  if (payload.rule_id !== undefined) {
    changes.ruleId = toNullableString(payload.rule_id);
  }
  if (payload.position_effect !== undefined || recordMap.positionEffect !== undefined) {
    changes.positionEffect = toNullableString(payload.position_effect ?? recordMap.positionEffect);
  }
  if (payload.decision_trace_id !== undefined) {
    changes.decisionTraceId = toNullableString(payload.decision_trace_id);
  }
  if (payload.sim_run_id !== undefined) {
    changes.simRunId = toNullableString(payload.sim_run_id);
  }
  if (payload.exec_plan_id !== undefined) {
    changes.execPlanId = toNullableString(payload.exec_plan_id);
  }
  if (payload.execution_kind !== undefined || recordMap.executionKind !== undefined || payload.raw_payload !== undefined) {
    changes.executionKind = resolveExecutionKind(payload);
  }
  if (recordMap.exit_reason_semantic !== undefined || recordMap.exitReasonSemantic !== undefined) {
    changes.exitReasonSemantic = toNullableString(recordMap.exit_reason_semantic ?? recordMap.exitReasonSemantic);
  }
  if (payload.intent_id !== undefined) {
    changes.intentId = toNullableString(payload.intent_id);
  }
  if (payload.exit_id !== undefined) {
    changes.exitId = toNullableString(payload.exit_id);
  }
  if (payload.quantity !== undefined && payload.quantity !== null) {
    changes.quantity = toNumber(payload.quantity);
  }
  if (payload.filled_quantity !== undefined || payload.filled !== undefined) {
    const filledValue = payload.filled_quantity ?? payload.filled ?? 0;
    changes.filled = toNumber(filledValue);
  }
  if (payload.remaining_quantity !== undefined && payload.remaining_quantity !== null) {
    changes.remaining = toNumber(payload.remaining_quantity);
  } else if (changes.quantity !== undefined && changes.filled !== undefined) {
    changes.remaining = Math.max(changes.quantity - changes.filled, 0);
  }
  if (payload.status !== undefined && payload.status !== null) {
    changes.status = normalizeStatus(payload.status, {
      quantity: quantityValue,
      filled: filledValue,
      remaining: remainingValue
    });
    changes.rawStatus = extractRawStatus(payload.status);
  }
  const price = resolvePrice(payload);
  if (price !== undefined) {
    changes.price = price;
  }
  if (payload.limit_price !== undefined) {
    changes.limitPrice = toNullableNumber(payload.limit_price);
  }
  if (payload.stop_price !== undefined) {
    changes.stopPrice = toNullableNumber(payload.stop_price);
  }
  if (
    recordMap.fill_price !== undefined ||
    recordMap.avg_fill_price !== undefined ||
    payload.last_fill_price !== undefined
  ) {
    const fillPriceCandidate =
      recordMap.avg_fill_price ?? recordMap.fill_price ?? payload.last_fill_price;
    changes.fillPrice = toNullableNumber(fillPriceCandidate);
  }
  if (
    payload.order_source !== undefined ||
    payload.source !== undefined ||
    payload.strategy_name !== undefined ||
    payload.strategy !== undefined ||
    payload.metadata !== undefined
  ) {
    changes.source = resolveSource(payload);
  }
  if (payload.order_source !== undefined) {
    changes.orderSource = toNullableString(payload.order_source);
  }
  if (payload.strategy !== undefined) {
    changes.strategy = toNullableString(payload.strategy);
  }
  if (payload.strategy_name !== undefined) {
    changes.strategyName = toNullableString(payload.strategy_name);
  }
  if (payload.parent_order_id !== undefined) {
    changes.parentOrderId = toNullableString(payload.parent_order_id);
  }
  if (recordMap.exchange !== undefined) {
    changes.exchange = toNullableString(recordMap.exchange);
  }
  if (recordMap.sec_type !== undefined) {
    changes.secType = toNullableString(recordMap.sec_type);
  }
  if (payload.rule_id !== undefined) {
    changes.ruleId = toNullableString(payload.rule_id);
  }
  if (recordMap.notes !== undefined) {
    if (typeof recordMap.notes === 'string') {
      const trimmed = recordMap.notes.trim();
      changes.notes = trimmed.length ? trimmed : null;
    } else {
      changes.notes = null;
    }
  }
  if (payload.timestamp || payload.updated_at || payload.created_at) {
    changes.updatedAt = resolveTimestamp(payload);
  }
  if (payload.created_at !== undefined) {
    changes.createdAt = typeof payload.created_at === 'string' ? payload.created_at : null;
  }
  if (recordMap.executed_at !== undefined) {
    changes.executedAt =
      typeof recordMap.executed_at === 'string' ? (recordMap.executed_at as string) : null;
  }
  if (payload.commission !== undefined) {
    const v = toNullableNumber(payload.commission);
    changes.commission = v === null || v === undefined ? v : -Math.abs(v);
  }
  if (payload.pnl !== undefined || recordMap.realized_pnl !== undefined) {
    const pnlCandidate = payload.pnl ?? recordMap.realized_pnl;
    changes.pnl = toNullableNumber(pnlCandidate);
  }
  if (recordMap.realized_pnl !== undefined) {
    changes.realizedPnl = toNullableNumber(recordMap.realized_pnl);
  }
  if (recordMap.unrealized_pnl !== undefined) {
    changes.unrealizedPnl = toNullableNumber(recordMap.unrealized_pnl);
  }
  if (recordMap.pnl_source !== undefined) changes.pnlSource = toNullableString(recordMap.pnl_source);
  if (recordMap.pnl_quality !== undefined) changes.pnlQuality = toNullableString(recordMap.pnl_quality);
  if (recordMap.commission_source !== undefined) changes.commissionSource = toNullableString(recordMap.commission_source);
  if (recordMap.broker_reported_pnl !== undefined) changes.brokerReportedPnl = toNullableNumber(recordMap.broker_reported_pnl);
  if (recordMap.pnl_estimated !== undefined) {
    changes.pnlEstimated = toNullableBoolean(recordMap.pnl_estimated);
  }
  if (recordMap.rejection_reason !== undefined) {
    changes.rejectionReason = toNullableString(recordMap.rejection_reason);
  }
  if (payload.fill_delta !== undefined) {
    // ensure filled value stays in sync when IB reports incremental fills only
    const delta = toNumber(payload.fill_delta);
    if (delta > 0 && changes.filled === undefined) {
      changes.filled = delta;
    }
  }
  if (Object.keys(recordMap).length) {
    changes.raw = normalisePayload(payload);
  }

  return { id: identifier, changes };
};

export const listOrders = async (
  token: string,
  params: OrderListParams = {}
): Promise<OrderListResult> => {
  const searchParams = new URLSearchParams({view: 'workspace'});
  if (params.scope) searchParams.set('scope', params.scope);
  if (params.page) {
    searchParams.set('page', params.page.toString());
  }
  if (params.pageSize) {
    searchParams.set('page_size', params.pageSize.toString());
  }
  if (params.symbol) {
    searchParams.set('symbol', params.symbol);
  }
  if (params.decisionTraceId) {
    searchParams.set('decision_trace_id', params.decisionTraceId);
  }
  if (params.simRunId) {
    searchParams.set('sim_run_id', params.simRunId);
  }
  if (params.execPlanId) {
    searchParams.set('exec_plan_id', params.execPlanId);
  }
  if (params.packageId != null) {
    searchParams.set('package_id', String(params.packageId));
  }
  if (params.packageVersionId != null) {
    searchParams.set('package_version_id', String(params.packageVersionId));
  }
  if (params.deploymentId != null) {
    searchParams.set('deployment_id', String(params.deploymentId));
  }
  if (params.positionGroupId != null) {
    searchParams.set('position_group_id', String(params.positionGroupId));
  }
  if (params.status && params.status.length) {
    for (const value of params.status) {
      for (const backendValue of mapStatusFilterToBackend(value)) {
        searchParams.append('status', backendValue);
      }
    }
  }
  if (params.strategy) {
    searchParams.set('strategy', params.strategy);
  }
  if (params.source) {
    searchParams.set('source', params.source);
  }
  if (params.start) {
    searchParams.set('start', params.start);
  }
  if (params.end) {
    searchParams.set('end', params.end);
  }
  if (params.includeDeleted) {
    searchParams.set('include_deleted', 'true');
  }
  if (params.ruleId) {
    searchParams.set('rule_id', params.ruleId);
  }

  const query = searchParams.toString();
  const endpoint = query ? `/orders?${query}` : '/orders';
  const payload = await requestJson<OrderListResponsePayload>(endpoint, token, {
    method: 'GET'
  });

  const items = Array.isArray(payload.items) ? payload.items.map(mapOrderRecord) : [];
  return {
    items,
    total: typeof payload.total === 'number' ? payload.total : items.length,
    page: typeof payload.page === 'number' ? payload.page : 1,
    pageSize: typeof payload.page_size === 'number' ? payload.page_size : items.length,
    hasNext: Boolean(payload.has_next)
  };
};

export const getOrder = async (token: string, orderId: string | number, view: 'full' | 'detail' | 'pricing' | 'raw' = 'detail'): Promise<OrderItem> => {
  const payload = await requestJson<OrderResponsePayload>(`/orders/${orderId}?view=${view}`, token, {
    method: 'GET'
  });
  if (!payload || typeof payload !== 'object' || !payload.order) {
    throw new OrdersApiError('订单服务返回的结构异常');
  }
  return mapOrderRecord(payload.order);
};

export const cancelOrder = async (
  token: string,
  orderId: string | number,
  options: { reason?: string; adapterId?: string | null; adapterOrderId?: string | null; clientOrderId?: string | null } = {}
): Promise<OrderItem> => {
  const isNumericId =
    typeof orderId === 'number' || (typeof orderId === 'string' && /^\d+$/.test(orderId));

  if (isNumericId) {
    const searchParams = new URLSearchParams();
    if (options.reason) {
      searchParams.set('reason', options.reason);
    }
    const query = searchParams.toString();
    const endpoint = query ? `/orders/${orderId}?${query}` : `/orders/${orderId}`;
    const payload = await requestJson<OrderResponsePayload>(endpoint, token, { method: 'DELETE' });
    if (!payload || typeof payload !== 'object' || !payload.order) {
      throw new OrdersApiError('订单服务返回的结构异常');
    }
    return mapOrderRecord(payload.order);
  }

  const body: Record<string, unknown> = {};
  if (options.adapterOrderId && options.adapterOrderId.trim()) {
    if (!options.adapterId?.trim()) {
      throw new OrdersApiError('缺少 adapter 标识，无法使用 adapter 订单号撤单');
    }
    body.adapter_id = options.adapterId.trim();
    body.adapter_order_id = options.adapterOrderId.trim();
  }
  if (options.clientOrderId && options.clientOrderId.trim()) {
    body.client_order_id = options.clientOrderId.trim();
  }
  if (options.reason) {
    body.reason = options.reason;
  }

  if (!('adapter_order_id' in body) && !('client_order_id' in body)) {
    throw new OrdersApiError('无效的订单标识，无法撤单');
  }

  const payload = await requestJson<OrderResponsePayload>('/orders/cancel', token, {
    method: 'POST',
    body: JSON.stringify(body)
  });
  if (!payload || typeof payload !== 'object' || !payload.order) {
    throw new OrdersApiError('订单服务返回的结构异常');
  }
  return mapOrderRecord(payload.order);
};

export const cancelAllOrders = async (
  token: string,
  options: { reason?: string } = {}
): Promise<CancelAllOrdersResponse> => {
  const init: RequestInit = { method: 'POST' };
  if (options.reason) {
    init.body = JSON.stringify({ reason: options.reason });
  }
  return requestJson<CancelAllOrdersResponse>('/orders/cancel_all', token, init);
};

export const syncOrders = async (token: string): Promise<SyncOrdersResult> => {
  const payload = await requestJson<SyncOrdersResponsePayload>(
    '/orders/sync',
    token,
    { method: 'POST' },
    { errorMessage: '同步订单状态失败' }
  );
  const accepted = payload.accepted !== false;
  const jobIdRaw = typeof payload.job_id === 'string' ? payload.job_id.trim() : '';
  const statusRaw = typeof payload.status === 'string' ? payload.status.trim() : '';
  const receivedAt =
    typeof payload.received_at === 'string' ? payload.received_at : new Date().toISOString();
  return {
    accepted,
    jobId: jobIdRaw || `orders-sync-${Date.now()}`,
    started: payload.started !== false,
    status: statusRaw || (payload.started === false ? 'already_running' : 'running'),
    receivedAt
  };
};

export const createOrder = async (
  token: string,
  payload: CreateOrderRequest
): Promise<OrderItem> => {
  const body: Record<string, unknown> = {
    symbol: payload.symbol,
    side: mapOrderSideToPayload(payload.side),
    quantity: payload.quantity
  };

  const orderType = mapOrderTypeToPayload(payload.type);
  body.type = orderType;
  body.order_type = orderType;

  body.sec_type = normalizeSecTypeForOrder(payload.secType);

  if (payload.price !== undefined && payload.price !== null && Number.isFinite(payload.price)) {
    body.price = payload.price;
    if (orderType === 'LMT') {
      body.limit_price = payload.price;
    }
  }
  if (payload.stopPrice !== undefined && payload.stopPrice !== null && Number.isFinite(payload.stopPrice)) {
    body.stop_price = payload.stopPrice;
  }
  if (payload.timeInForce) {
    body.time_in_force = payload.timeInForce;
  }
  if (payload.destination) {
    body.destination = payload.destination;
  }
  if (payload.transmit !== undefined) {
    body.transmit = payload.transmit;
  }
  if (payload.tag) {
    body.tag = payload.tag;
  }
  if (payload.comment) {
    body.comment = payload.comment;
  }

  if (payload.manualProtection) {
    const { stopLossPrice, takeProfitPrice } = payload.manualProtection;
    if (![stopLossPrice,takeProfitPrice].every(value=>typeof value==='number'&&Number.isFinite(value)&&value>0)) {
      throw new OrdersApiError(i18n.t('modals.order_entry.protection.positive_price'));
    }
    body.manualProtection = { stopLossPrice, takeProfitPrice };
  }

  return recoverableOrderCommand(token, body, async (commandId) => {
    const response = await requestJson<OrderResponsePayload>('/orders', token, {
      method: 'POST', headers: {'X-Request-ID': commandId}, body: JSON.stringify({...body, command_id: commandId})
    }, {errorMessage: '下单失败'});
    if (!response || typeof response !== 'object' || !response.order) throw new OrdersApiError('订单服务返回的结构异常');
    return mapOrderRecord(response.order);
  }, payload.manualProtection ? payload.manualProtectionConfirmationId : undefined);
};

const ensureOrderResponse = (response: OrderResponsePayload | null | undefined): OrderItem => {
  if (!response || typeof response !== 'object' || !response.order) {
    throw new OrdersApiError('订单服务返回的结构异常');
  }
  return mapOrderRecord(response.order);
};

const ensurePositionOrderAccepted = (response: OrderResponsePayload | null | undefined): OrderItem => {
  const order = ensureOrderResponse(response);
  if (['rejected', 'inactive', 'cancelled'].includes(order.status)) {
    throw new OrdersApiError(order.rejectionReason || order.rawStatus || order.status);
  }
  return order;
};

export interface PositionOrderSelector {
  symbol: string;
  contractId?: number | null;
  localSymbol?: string | null;
}

const buildPositionOrderPayload = (selector: PositionOrderSelector): Record<string, unknown> => {
  const payload: Record<string, unknown> = { symbol: selector.symbol };
  if (selector.contractId != null) {
    payload.contract_id = selector.contractId;
  }
  if (selector.localSymbol) {
    payload.local_symbol = selector.localSymbol;
  }
  return payload;
};

export const closePosition = async (
  token: string,
  selector: PositionOrderSelector
): Promise<OrderItem> => {
  const response = await requestJson<OrderResponsePayload>(
    '/orders/close_position',
    token,
    {
      method: 'POST',
      body: JSON.stringify(buildPositionOrderPayload(selector))
    },
    { errorMessage: '平仓失败' }
  );

  return ensurePositionOrderAccepted(response);
};

export const reversePosition = async (
  token: string,
  selector: PositionOrderSelector
): Promise<OrderItem> => {
  const response = await requestJson<OrderResponsePayload>(
    '/orders/reverse_position',
    token,
    {
      method: 'POST',
      body: JSON.stringify(buildPositionOrderPayload(selector))
    },
    { errorMessage: '反向下单失败' }
  );

  return ensurePositionOrderAccepted(response);
};

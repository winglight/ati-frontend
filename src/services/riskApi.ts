import type { RiskRuleItem } from '@features/dashboard/types';
import type {
  RiskEventItem,
  RiskRuleMetrics,
  RiskMetricsSummary
} from '@features/risk/types';
import {
  buildGetRequestCoalesceKey,
  coalesceGetJsonRequest,
  isCoalescableGetRequest,
  resolveRequestUrl
} from './config.js';

export interface RiskRuleAtrConfigPayload {
  lookback?: number | null;
  bar_minutes?: number | null;
  stream_interval?: number | null;
  update_throttle?: number | null;
  multiplier_sl?: number | null;
  multiplier_tp?: number | null;
  multiplier?: number | null;
  take_profit_multiplier?: number | null;
  delta_threshold?: number | null;
}

export interface RiskRuleTrailingPayload {
  price_distance?: number | null;
  percent?: number | null;
  atr_multiplier?: number | null;
}

export interface RiskRulePayload {
  id?: string;
  rule_id?: string;
  symbol?: string | null;
  db_id?: number | null;
  enabled: boolean;
  position_limit?: {
    max_net?: number | null;
    max_long?: number | null;
    max_short?: number | null;
  } | null;
  loss_limit?: {
    max_unrealized?: number | null;
    max_unrealized_pct?: number | null;
  } | null;
  stop_loss_offset?: number | null;
  take_profit_offset?: number | null;
  trailing_stop?: RiskRuleTrailingPayload | null;
  atr_params?: RiskRuleAtrConfigPayload | null;
  notes?: string | null;
  max_time_span?: number | string | null;
  rule_type?: string | null;
}

export interface RiskRuleResponsePayload {
  rule?: RiskRulePayload | null;
}

export interface RiskRuleListResponse {
  items: RiskRulePayload[];
}

export interface RiskEventPayload {
  id?: string;
  rule_id?: string;
  rule?: { id?: string | null } | null;
  symbol: string;
  message: string;
  level: string;
  created_at: string;
  metrics?: Record<string, number | string | null> | null;
  actions?: Array<{
    action: string;
    symbol: string;
    side?: string | null;
    quantity?: number | null;
    description?: string | null;
  }> | null;
}

export interface RiskEventsResponse {
  items: RiskEventPayload[];
}

export interface RiskOverviewResponse {
  rules: RiskRuleListResponse;
  metrics: RiskMetricsPayload;
  events: RiskEventsResponse;
}

export interface RiskRuleEventsResponse {
  items: RiskEventPayload[];
}

export interface AccountRiskIdentity {
  schemaVersion?: string | null;
  verified?: boolean | null;
  scopeHash?: string | null;
  legacyIdentityUnverified?: boolean | null;
  equityBaselineReady?: boolean | null;
  tradeLossStreakEvidence?: string | null;
}

export interface GlobalHaltMetrics {
  drawdown_ratio: number;
  daily_pnl: number | null;
  loss_streak_trades: number;
  loss_streak_days: number;
  daily_pnl_basis?: 'EQUITY_CHANGE' | 'BROKER_DAILY_PNL' | 'UNAVAILABLE';
  opening_equity?: number | null;
  latest_equity?: number | null;
  equity_change?: number | null;
  broker_daily_pnl?: number | null;
  daily_pnl_date?: string | null;
  daily_pnl_timezone?: string | null;
  daily_pnl_first_observed_at?: string | null;
  daily_pnl_last_observed_at?: string | null;
}

export interface GlobalHaltDiagnosticsResponse {
  haltRelease?: { active: boolean; until: string | null } | null;
  haltStateHash?: string | null;
  settings_status?: string | null;
  evaluation_status?: string | null;
  riskIdentity?: AccountRiskIdentity;
  settings_problem?: { reason: 'missing' | 'invalid' | 'unbound'; fields: string[] } | null;
  daily_halt: boolean;
  halt_active?: boolean | null;
  halt_scope?: string | null;
  halt_until: string | null;
  remaining_seconds?: number | null;
  remaining_duration?: string | null;
  halt_reason_summary?: string | null;
  active_reasons?: string[] | null;
  timestamp: string;
  thresholds: {
    max_drawdown_ratio: number | null;
    max_loss_streak_trades: number | null;
    consecutive_loss_days_threshold: number | null;
    daily_max_loss: number | null;
    single_trade_max_loss: number | null;
  };
  metrics: GlobalHaltMetrics;
  triggers: {
    drawdown: boolean | null;
    loss_streak_trades: boolean | null;
    daily_max_loss: boolean | null;
    loss_streak_days: boolean | null;
  };
  trigger_snapshot?: {
    captured_at?: string | null;
    scope?: string | null;
    halt_until?: string | null;
    halt_reason_summary?: string | null;
    active_reasons?: string[] | null;
    thresholds?: {
      max_drawdown_ratio: number;
      max_loss_streak_trades: number;
      consecutive_loss_days_threshold: number;
      daily_max_loss: number | null;
      single_trade_max_loss: number | null;
    } | null;
    metrics?: GlobalHaltMetrics | null;
    triggers?: {
      drawdown: boolean;
      loss_streak_trades: boolean;
      daily_max_loss: boolean | null;
      loss_streak_days: boolean;
    } | null;
  } | null;
}

export interface RiskRuleMetricsPayload {
  events: number;
  last_event_at?: string | null;
  levels?: Record<string, number>;
  actions?: Record<string, number>;
  metrics?: Record<string, number>;
}

export interface RiskMetricsPayload {
  total_events: number;
  events_by_level: Record<string, number>;
  actions: Record<string, number>;
  last_event_at?: string | null;
  tracked_metrics: Record<string, number>;
  rules: Record<string, RiskRuleMetricsPayload>;
}

export class RiskApiError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'RiskApiError';
  }
}

const extractErrorMessage = (bodyText: string, status: number): string | null => {
  if (!bodyText) {
    return null;
  }
  try {
    const payload = JSON.parse(bodyText) as unknown;
    if (typeof payload === 'string' && payload.trim()) {
      return payload;
    }
    if (payload && typeof payload === 'object') {
      const data = payload as { detail?: unknown; message?: unknown };
      if (typeof data.message === 'string' && data.message.trim()) {
        return data.message;
      }
      const detail = data.detail;
      if (typeof detail === 'string' && detail.trim()) {
        return detail;
      }
      if (Array.isArray(detail)) {
        const messages = detail
          .map((item) => {
            if (typeof item === 'string') {
              return item;
            }
            if (item && typeof item === 'object') {
              const record = item as { msg?: unknown; loc?: unknown };
              const location = Array.isArray(record.loc)
                ? record.loc.filter((part) => typeof part === 'string').join('.')
                : undefined;
              const message = typeof record.msg === 'string' ? record.msg : undefined;
              if (message && location) {
                return `${location}: ${message}`;
              }
              if (message) {
                return message;
              }
            }
            return null;
          })
          .filter((value): value is string => Boolean(value && value.trim()));
        if (messages.length > 0) {
          return messages.join('；');
        }
      }
    }
  } catch (error) {
    console.warn('Failed to parse risk API error payload:', error);
  }
  if (status === 422) {
    return '请求参数校验失败 (422)';
  }
  return null;
};

const fetchJson = async <T>(
  path: string,
  token: string,
  options: RequestInit = {}
): Promise<T> => {
  const url = resolveRequestUrl(path);
  const headers: HeadersInit = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
    ...(options.headers ?? {})
  };
  if (options.body && !(headers as Record<string, string>)['Content-Type']) {
    (headers as Record<string, string>)['Content-Type'] = 'application/json';
  }

  const execute = async (): Promise<T> => {
    const response = await fetch(url, {
      ...options,
      headers,
      credentials: 'include'
    });

    if (response.status === 401) {
      throw new RiskApiError('风控接口认证失败');
    }
    const text = await response.text();
    if (!response.ok) {
      const detailMessage = extractErrorMessage(text, response.status);
      throw new RiskApiError(detailMessage ?? `请求风控接口失败 (${response.status})`, response.status);
    }
    if (!text) {
      return JSON.parse('{}') as T;
    }

    try {
      return JSON.parse(text) as T;
    } catch (_error) {
      throw new RiskApiError('解析风控接口响应失败');
    }
  };

  if (options.cache !== 'no-store' && isCoalescableGetRequest(options)) {
    return coalesceGetJsonRequest<T>(buildGetRequestCoalesceKey(url, token), execute);
  }
  return execute();
};

const toRuleMetrics = (payload?: RiskRuleMetricsPayload): RiskRuleMetrics | null => {
  if (!payload) {
    return null;
  }
  return {
    events: payload.events ?? 0,
    lastEventAt: payload.last_event_at ?? null,
    levels: payload.levels ?? {},
    actions: payload.actions ?? {},
    metrics: payload.metrics ?? {}
  };
};

const toAtrConfig = (
  payload?: RiskRuleAtrConfigPayload | null
): RiskRuleItem['atrConfig'] => {
  if (!payload) {
    return null;
  }
  return {
    lookback: payload.lookback ?? null,
    barMinutes: payload.bar_minutes ?? null,
    streamInterval: payload.stream_interval ?? null,
    updateThrottle: payload.update_throttle ?? null,
    multiplierSl: payload.multiplier_sl ?? payload.multiplier ?? null,
    multiplierTp: payload.multiplier_tp ?? payload.take_profit_multiplier ?? null,
    deltaThreshold: payload.delta_threshold ?? null
  };
};

export const mapRiskRule = (
  payload: RiskRulePayload,
  metricsMap: Record<string, RiskRuleMetricsPayload> | undefined
): RiskRuleItem => {
  const trailing = payload.trailing_stop ?? null;
  const atrConfig = toAtrConfig(payload.atr_params ?? null);
  const dbId = payload.db_id ?? null;
  const ruleId =
    payload.id ??
    payload.rule_id ??
    payload.symbol ??
    (dbId != null ? String(dbId) : `rule-${Math.random().toString(36).slice(2, 10)}`);
  const metrics = toRuleMetrics(metricsMap?.[ruleId]);
  const maxTimeSpanRaw = payload.max_time_span ?? null;
  let maxTimeSpan: string | null = null;
  if (typeof maxTimeSpanRaw === 'number' && Number.isFinite(maxTimeSpanRaw)) {
    maxTimeSpan = String(Math.max(0, Math.floor(maxTimeSpanRaw)));
  } else if (typeof maxTimeSpanRaw === 'string') {
    maxTimeSpan = maxTimeSpanRaw;
  }
  const ruleType = (payload.rule_type ?? '').toLowerCase();
  let type: RiskRuleItem['type'];
  if (ruleType === 'atr_trailing') {
    type = 'atr_trailing';
  } else if (ruleType === 'trailing' || trailing) {
    type = 'trailing';
  } else {
    type = 'fixed';
  }
  const atrMultiplier = trailing?.atr_multiplier ?? atrConfig?.multiplierSl ?? null;
  return {
    id: ruleId,
    dbId,
    symbol: payload.symbol ?? null,
    type,
    enabled: payload.enabled,
    stopLossOffset: normalizeDirectionalOffset(payload.stop_loss_offset),
    takeProfitOffset: normalizeDirectionalOffset(payload.take_profit_offset),
    trailingDistance: trailing?.price_distance ?? null,
    trailingPercent: trailing?.percent ?? null,
    atrMultiplier,
    maxTimeSpan,
    positionLimit: payload.position_limit
      ? {
          maxNet: payload.position_limit.max_net ?? null,
          maxLong: payload.position_limit.max_long ?? null,
          maxShort: payload.position_limit.max_short ?? null
        }
      : null,
    lossLimit: payload.loss_limit
      ? {
          maxUnrealized: payload.loss_limit.max_unrealized ?? null,
          maxUnrealizedPct: payload.loss_limit.max_unrealized_pct ?? null
        }
      : null,
    notes: payload.notes ?? null,
    metrics,
    atrConfig
  };
};

export const fetchGlobalHaltDiagnostics = async (
  token: string,
  brokerAccountId: string,
  { fresh = false }: { fresh?: boolean } = {}
): Promise<GlobalHaltDiagnosticsResponse> => {
  return fetchJson<GlobalHaltDiagnosticsResponse>(
    `/risk/global-halt/diagnostics?broker_account_id=${encodeURIComponent(brokerAccountId)}`,
    token,
    fresh ? { cache: 'no-store' } : {}
  );
};

export interface GlobalHaltResetResponse {
  haltRelease?: { active: boolean; until: string | null } | null;
  cleared: boolean;
  currentAccountRiskStillApplies?: boolean;
  targetChanged?: boolean;
  resetScopeHash?: string;
  resetRequestId?: string;
  replayed?: boolean;
  haltStateHash?: string;
}

export const clearGlobalHalt = async (
  token: string,
  brokerAccountId: string,
  expectedScopeHash?: string,
  expectedHaltStateHash?: string
): Promise<GlobalHaltResetResponse> => {
  if (!token || !brokerAccountId) {
    throw new Error('Authentication and a selected broker account are required');
  }
  return fetchJson<GlobalHaltResetResponse>(
    `/risk/global-halt/clear?broker_account_id=${encodeURIComponent(brokerAccountId)}${expectedScopeHash ? `&expected_scope_hash=${encodeURIComponent(expectedScopeHash)}` : ''}${expectedHaltStateHash ? `&expected_halt_state_hash=${encodeURIComponent(expectedHaltStateHash)}` : ''}&reset_request_id=${encodeURIComponent(crypto.randomUUID())}`,
    token,
    { method: 'POST' }
  );
};

export const mapRiskRules = (
  items: RiskRulePayload[],
  metricsMap: Record<string, RiskRuleMetricsPayload> | undefined
): RiskRuleItem[] => {
  return items.map((item) => mapRiskRule(item, metricsMap));
};

const normalizeEvent = (payload: RiskEventPayload): RiskEventItem => {
  const ruleId = payload.rule_id ?? payload.rule?.id ?? payload.id ?? 'unknown';
  return {
    id: payload.id ?? `${ruleId}:${payload.created_at}`,
    ruleId,
    symbol: payload.symbol,
    level: payload.level,
    message: payload.message,
    createdAt: payload.created_at,
    metrics: payload.metrics ?? null,
    actions: Array.isArray(payload.actions)
      ? payload.actions.map((action) => ({
          action: action.action,
          symbol: action.symbol,
          side: action.side ?? null,
          quantity: action.quantity ?? null,
          description: action.description ?? null
        }))
      : []
  };
};

export const mapRiskEvents = (items: RiskEventPayload[]): RiskEventItem[] => {
  return items
    .map(normalizeEvent)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
};

export const mapRiskMetrics = (payload: RiskMetricsPayload): RiskMetricsSummary => {
  const rules: Record<string, RiskRuleMetrics> = {};
  for (const [ruleId, metrics] of Object.entries(payload.rules ?? {})) {
    rules[ruleId] = toRuleMetrics(metrics) ?? {
      events: 0,
      lastEventAt: null,
      levels: {},
      actions: {},
      metrics: {}
    };
  }
  return {
    totalEvents: payload.total_events ?? 0,
    eventsByLevel: payload.events_by_level ?? {},
    actions: payload.actions ?? {},
    lastEventAt: payload.last_event_at ?? null,
    trackedMetrics: payload.tracked_metrics ?? {},
    rules
  };
};

export interface RiskRuleAtrConfigInput {
  lookback?: number | null;
  barMinutes?: number | null;
  streamInterval?: number | null;
  updateThrottle?: number | null;
  multiplierSl?: number | null;
  multiplierTp?: number | null;
  deltaThreshold?: number | null;
}

export interface UpsertRiskRuleInput {
  ruleId?: string;
  dbId?: number | null;
  symbol?: string | null;
  enabled: boolean;
  type: 'fixed' | 'trailing' | 'atr_trailing';
  stopLossOffset?: number | null;
  takeProfitOffset?: number | null;
  trailingDistance?: number | null;
  trailingPercent?: number | null;
  maxTimeSpan?: string | null;
  positionLimit?: {
    maxNet?: number | null;
    maxLong?: number | null;
    maxShort?: number | null;
  } | null;
  lossLimit?: {
    maxUnrealized?: number | null;
    maxUnrealizedPct?: number | null;
  } | null;
  notes?: string | null;
  atrConfig?: RiskRuleAtrConfigInput | null;
}

const normalizeLimitPayload = <T extends Record<string, number | string | null | undefined>>(input: T | null | undefined) => {
  if (!input) {
    return null;
  }
  const entries = Object.entries(input).map(([key, value]) => [key, value ?? null]);
  if (entries.every(([, value]) => value == null)) {
    return null;
  }
  return Object.fromEntries(entries) as { [K in keyof T]: T[K] | null };
};

const parseTimeSpanToMinutes = (value: string | null | undefined): number | null => {
  if (value == null) {
    return null;
  }
  const text = value.trim();
  if (!text) {
    return null;
  }

  const plainNumber = Number(text);
  if (!Number.isNaN(plainNumber) && Number.isFinite(plainNumber)) {
    return Math.max(0, Math.floor(plainNumber));
  }

  const normalized = text.toLowerCase();
  const sanitized = normalized.replace(/\s+/g, '');
  const pattern = /(\d+(?:\.\d+)?)\s*(d(?:ays?)?|h(?:ours?)?|m(?:in(?:ute)?s?)?)/g;
  let match: RegExpExecArray | null;
  let total = 0;
  let matched = '';
  while ((match = pattern.exec(normalized)) !== null) {
    matched += match[0].replace(/\s+/g, '');
    const amount = Number(match[1]);
    if (Number.isNaN(amount) || !Number.isFinite(amount)) {
      return null;
    }
    const unit = match[2];
    if (!unit) {
      return null;
    }
    if (unit.startsWith('d')) {
      total += amount * 24 * 60;
    } else if (unit.startsWith('h')) {
      total += amount * 60;
    } else {
      total += amount;
    }
  }

  if (total === 0 || matched.length === 0 || matched.length !== sanitized.length) {
    return null;
  }

  return Math.max(0, Math.floor(total));
};

const hasPositiveFiniteValue = (value: number | null | undefined): boolean => {
  return value != null && Number.isFinite(value) && value > 0;
};

const normalizeDirectionalOffset = (
  value: number | string | null | undefined
): number | null => {
  if (value == null || value === '') {
    return null;
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return null;
  }
  if (numeric === 0) {
    return 0;
  }
  return numeric;
};

const serializeRiskRuleRequest = (input: UpsertRiskRuleInput): RiskRulePayload => {
  const positionLimit = normalizeLimitPayload({
    max_net: input.positionLimit?.maxNet,
    max_long: input.positionLimit?.maxLong,
    max_short: input.positionLimit?.maxShort
  });
  const lossLimit = normalizeLimitPayload({
    max_unrealized: input.lossLimit?.maxUnrealized,
    max_unrealized_pct: input.lossLimit?.maxUnrealizedPct
  });
  const hasTrailingLossLimit =
    hasPositiveFiniteValue(input.lossLimit?.maxUnrealized) ||
    hasPositiveFiniteValue(input.lossLimit?.maxUnrealizedPct);
  const atrParams = normalizeLimitPayload({
    lookback: input.atrConfig?.lookback,
    bar_minutes: input.atrConfig?.barMinutes,
    stream_interval: input.atrConfig?.streamInterval,
    update_throttle: input.atrConfig?.updateThrottle,
    multiplier: input.atrConfig?.multiplierSl,
    take_profit_multiplier: input.atrConfig?.multiplierTp,
    delta_threshold: input.atrConfig?.deltaThreshold
  }) as RiskRuleAtrConfigPayload | null;

  const trailing: RiskRuleTrailingPayload | null = (() => {
    if (input.type === 'fixed') {
      return null;
    }

    const payload: RiskRuleTrailingPayload = {
      price_distance: input.trailingDistance ?? null,
      percent: input.trailingPercent ?? null
    };

    if (input.type === 'atr_trailing') {
      payload.atr_multiplier = input.atrConfig?.multiplierSl ?? null;
    }

    if (
      payload.price_distance == null &&
      payload.percent == null &&
      (payload.atr_multiplier == null || input.type !== 'atr_trailing')
    ) {
      return null;
    }

    return payload;
  })();

  if (input.type === 'trailing' && !hasTrailingLossLimit) {
    throw new RiskApiError('跟踪规则必须设置正数的 loss_limit 以启用保护性止损。');
  }

  return {
    id: input.ruleId ?? undefined,
    symbol: input.symbol ?? null,
    db_id: input.dbId ?? null,
    enabled: input.enabled,
    position_limit: positionLimit,
    loss_limit: lossLimit,
    stop_loss_offset:
      input.type === 'fixed' ? normalizeDirectionalOffset(input.stopLossOffset) : null,
    take_profit_offset:
      input.type === 'fixed' ? normalizeDirectionalOffset(input.takeProfitOffset) : null,
    trailing_stop: trailing,
    atr_params: input.type === 'atr_trailing' ? atrParams : null,
    max_time_span: parseTimeSpanToMinutes(input.maxTimeSpan ?? null),
    notes: input.notes ?? null,
    rule_type: input.type
  };
};

export const createRiskRule = async (
  token: string,
  input: UpsertRiskRuleInput
): Promise<RiskRulePayload> => {
  const body = JSON.stringify(serializeRiskRuleRequest(input));
  const response = await fetchJson<RiskRuleResponsePayload>('/risk/rules', token, {
    method: 'POST',
    body
  });
  if (!response || typeof response !== 'object' || !response.rule) {
    throw new RiskApiError('创建风险规则后未收到有效响应');
  }
  return response.rule;
};

export const updateRiskRule = async (
  token: string,
  ruleId: string,
  input: UpsertRiskRuleInput
): Promise<RiskRulePayload> => {
  const body = JSON.stringify(serializeRiskRuleRequest({ ...input, ruleId }));
  const response = await fetchJson<RiskRuleResponsePayload>(`/risk/rules/${encodeURIComponent(ruleId)}`, token, {
    method: 'PUT',
    body
  });
  if (!response || typeof response !== 'object' || !response.rule) {
    throw new RiskApiError('更新风险规则后未收到有效响应');
  }
  return response.rule;
};

export const deleteRiskRuleById = async (token: string, ruleId: string): Promise<void> => {
  await fetchJson<Record<string, unknown>>(`/risk/rules/${encodeURIComponent(ruleId)}`, token, {
    method: 'DELETE'
  });
};

export const fetchRiskRules = async (token: string): Promise<RiskRuleListResponse> => {
  return fetchJson<RiskRuleListResponse>('/risk/rules', token, { method: 'GET' });
};

export const fetchRiskMetrics = async (token: string): Promise<RiskMetricsPayload> => {
  return fetchJson<RiskMetricsPayload>('/risk/metrics', token, { method: 'GET' });
};

export const fetchRiskEvents = async (
  token: string,
  { limit = 20 }: { limit?: number } = {}
): Promise<RiskEventsResponse> => {
  const searchParams = new URLSearchParams();
  if (limit) {
    searchParams.set('limit', limit.toString());
  }
  const query = searchParams.toString();
  const endpoint = query ? `/risk/events?${query}` : '/risk/events';
  return fetchJson<RiskEventsResponse>(endpoint, token, { method: 'GET' });
};

export const fetchRiskOverview = async (
  token: string,
  { limit = 30 }: { limit?: number } = {}
): Promise<RiskOverviewResponse> => {
  const searchParams = new URLSearchParams();
  if (limit) {
    searchParams.set('limit', limit.toString());
  }
  const query = searchParams.toString();
  const endpoint = query ? `/risk/overview?${query}` : '/risk/overview';
  return fetchJson<RiskOverviewResponse>(endpoint, token, { method: 'GET' });
};

export const fetchRiskRuleEvents = async (
  token: string,
  ruleId: string,
  {
    limit = 20,
    action = 'close_position'
  }: { limit?: number; action?: string } = {}
): Promise<RiskRuleEventsResponse> => {
  const searchParams = new URLSearchParams();
  if (limit) {
    searchParams.set('limit', limit.toString());
  }
  if (action) {
    searchParams.set('action', action);
  }
  const query = searchParams.toString();
  const endpoint = query
    ? `/risk/rules/${encodeURIComponent(ruleId)}/events?${query}`
    : `/risk/rules/${encodeURIComponent(ruleId)}/events`;
  return fetchJson<RiskRuleEventsResponse>(endpoint, token, { method: 'GET' });
};

export interface GlobalRiskSettingsPayload {
  stop_loss_execution?: 'broker_stp' | 'risk_market';
  max_drawdown_ratio: number;
  max_loss_streak_trades: number;
  consecutive_loss_days_threshold: number;
  halt_duration_days: number;
  single_trade_max_loss?: number | null;
  daily_max_loss?: number | null;
  weekend_force_close?: boolean;
}

export interface GlobalRiskSettingsResponse {
  settings: GlobalRiskSettingsPayload;
  defaults: GlobalRiskSettingsPayload;
  defaultsVersion: string;
}

export interface AccountRiskExecutionSettings {
  trailing_cooldown_seconds: number;
  exit_cooldown_seconds: number;
  default_reduce_fraction: number;
}

export interface AccountRiskExecutionSettingsResponse {
  broker_account_id: string;
  schema_version: 'account-risk-execution.v1';
  resource_version: number;
  source: 'LEGACY_ENV' | 'ACCOUNT';
  baseline_revision: string;
  binding_status: 'VERIFIED' | 'UNAVAILABLE';
  settings: AccountRiskExecutionSettings;
}

export const ACCOUNT_RISK_MAX_COOLDOWN_SECONDS = 86_400;

const validRiskExecutionSettings = (value: unknown): value is AccountRiskExecutionSettings => {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<AccountRiskExecutionSettings>;
  const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
  return finite(v.trailing_cooldown_seconds) && finite(v.exit_cooldown_seconds) && finite(v.default_reduce_fraction);
};

const editableRiskExecutionSettings = (settings: AccountRiskExecutionSettings) =>
  settings.trailing_cooldown_seconds>=0 && settings.trailing_cooldown_seconds<=ACCOUNT_RISK_MAX_COOLDOWN_SECONDS
  && settings.exit_cooldown_seconds>=0 && settings.exit_cooldown_seconds<=ACCOUNT_RISK_MAX_COOLDOWN_SECONDS
  && settings.default_reduce_fraction>0 && settings.default_reduce_fraction<=1;

const isBaselineRevision = (v: unknown): v is string => typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);

const accountRiskExecutionPath = (brokerAccountId: string) =>
  `/risk/account-execution-settings?broker_account_id=${encodeURIComponent(brokerAccountId)}`;

const verifyRiskExecutionSettings = (
  value: unknown, accountId: string, expectedVersion?: number, baselineRevision?: string
): AccountRiskExecutionSettingsResponse => {
  const result = value as Partial<AccountRiskExecutionSettingsResponse> | null;
  if (!result || result.broker_account_id !== accountId || result.schema_version !== 'account-risk-execution.v1'
      || !isBaselineRevision(result.baseline_revision)
      || (result.binding_status!=='VERIFIED'&&result.binding_status!=='UNAVAILABLE')
      || (expectedVersion===0&&result.baseline_revision!==baselineRevision)
      || typeof result.resource_version !== 'number' || !Number.isSafeInteger(result.resource_version)
      || (result.resource_version === 0 ? result.source !== 'LEGACY_ENV'
        : result.resource_version < 1 || result.source !== 'ACCOUNT')
      || (expectedVersion !== undefined && result.resource_version !== expectedVersion + 1)
      || !validRiskExecutionSettings(result.settings)) {
    throw new RiskApiError('ACCOUNT_RISK_EXECUTION_SETTINGS_UNVERIFIED');
  }
  if (result.source==='ACCOUNT' && !editableRiskExecutionSettings(result.settings)) {
    throw new RiskApiError('ACCOUNT_RISK_EXECUTION_SETTINGS_UNVERIFIED');
  }
  return result as AccountRiskExecutionSettingsResponse;
};

export async function fetchAccountRiskExecutionSettings(token: string, accountId: string, signal?: AbortSignal) {
  const result = await fetchJson<unknown>(accountRiskExecutionPath(accountId), token, {method:'GET', cache:'no-store', signal});
  return verifyRiskExecutionSettings(result, accountId);
}

export async function saveAccountRiskExecutionSettings(
  token: string, accountId: string, expectedVersion: number, settings: AccountRiskExecutionSettings, expectedBaselineRevision?: string
) {
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || expectedVersion>=Number.MAX_SAFE_INTEGER
      || (expectedVersion===0&&!isBaselineRevision(expectedBaselineRevision))
      || !validRiskExecutionSettings(settings) || !editableRiskExecutionSettings(settings)) {
    throw new RiskApiError('ACCOUNT_RISK_EXECUTION_SETTINGS_INVALID', 422);
  }
  const result = await fetchJson<unknown>(accountRiskExecutionPath(accountId), token, {
    method: 'PUT', cache: 'no-store',
    body: JSON.stringify({expected_version:expectedVersion, settings,
      ...(expectedVersion===0?{expected_baseline_revision:expectedBaselineRevision}:{}),
    }),
  });
  const confirmed=verifyRiskExecutionSettings(result, accountId, expectedVersion, expectedBaselineRevision);
  if ((Object.keys(settings) as Array<keyof AccountRiskExecutionSettings>).some(key=>settings[key]!==confirmed.settings[key])) {
    throw new RiskApiError('ACCOUNT_RISK_EXECUTION_SETTINGS_UNVERIFIED');
  }
  return confirmed;
}

export type PositionExitField = 'sl' | 'tp';

export const updatePositionExitLevel = (
  token: string, brokerAccountId: string,
  input: { symbol: string; contract_id: number; position_id: string; field: PositionExitField; price: number }
) => fetchJson<{ desired_price: number; confirmed_stop_price: number | null }>(
  `/risk/exit/position-level?broker_account_id=${encodeURIComponent(brokerAccountId)}`,
  token, { method: 'PUT', body: JSON.stringify(input) }
);

export interface GlobalRiskStatusResponse {
  adapter_id?: string | null;
  daily_halt: boolean;
  halt_until: string | null;
  loss_streak_trades: number;
  loss_streak_days: number;
  today_drawdown_ratio: number;
  day_date: string | null;
  daily_equity?: Record<string, unknown> | null;
  timestamp: string;
}

export interface RiskSpecRulePayload {
  ruleId: string;
  scope: string;
  symbol?: string | null;
  enabled: boolean;
  ruleType: string;
  config: Record<string, unknown>;
  notes?: string | null;
}

export interface RiskSpecSummaryResponse {
  specVersion: string;
  generatedAt: string;
  symbol?: string | null;
  strategyRules: RiskSpecRulePayload[];
  assetRules: RiskSpecRulePayload[];
  globalRules: RiskSpecRulePayload[];
  exitTemplates: RiskSpecRulePayload[];
  globalSettings: Record<string, unknown>;
  globalStatus: Record<string, unknown>;
  haltDiagnostics: Record<string, unknown>;
  guardrails?: Record<string, unknown> | null;
}

export interface RiskSpecCounts {
  spec_version: string;
  strategy_rules: number;
  asset_rules: number;
  global_rules: number;
  exit_templates: number;
  guardrails_loaded: boolean;
  generated_at?: string | null;
}

export const fetchGlobalRiskSettings = async (
  token: string,
  brokerAccountId: string
): Promise<GlobalRiskSettingsPayload> => {
  const endpoint = `/risk/global-settings?broker_account_id=${encodeURIComponent(brokerAccountId)}`;
  const result = await fetchJson<GlobalRiskSettingsResponse>(endpoint, token, { method: 'GET' });
  return result.settings;
};

export const fetchAccountRiskSettings = async (
  token: string,
  brokerAccountId: string
): Promise<GlobalRiskSettingsResponse> => {
  const endpoint = `/risk/global-settings?broker_account_id=${encodeURIComponent(brokerAccountId)}`;
  return fetchJson<GlobalRiskSettingsResponse>(endpoint, token, { method: 'GET' });
};

export const saveGlobalRiskSettings = async (
  token: string,
  brokerAccountId: string,
  input: GlobalRiskSettingsPayload
): Promise<GlobalRiskSettingsPayload> => {
  const body = JSON.stringify(input);
  const endpoint = `/risk/global-settings?broker_account_id=${encodeURIComponent(brokerAccountId)}`;
  const result = await fetchJson<GlobalRiskSettingsResponse>(endpoint, token, { method: 'POST', body });
  return result.settings;
};

export const fetchGlobalRiskStatus = async (
  token: string,
  brokerAccountId: string
): Promise<GlobalRiskStatusResponse> => {
  return fetchJson<GlobalRiskStatusResponse>(
    `/risk/global-status?broker_account_id=${encodeURIComponent(brokerAccountId)}`,
    token,
    { method: 'GET' }
  );
};

export const fetchRiskSpecSummary = async (
  token: string,
  { symbol }: { symbol?: string | null } = {}
): Promise<RiskSpecSummaryResponse> => {
  const searchParams = new URLSearchParams();
  if (symbol && symbol.trim()) {
    searchParams.set('symbol', symbol.trim().toUpperCase());
  }
  const query = searchParams.toString();
  const endpoint = query ? `/risk/spec-summary?${query}` : '/risk/spec-summary';
  return fetchJson<RiskSpecSummaryResponse>(endpoint, token, { method: 'GET' });
};

export const fetchRiskSpecCounts = async (token: string): Promise<RiskSpecCounts> =>
  fetchJson<RiskSpecCounts>('/risk/spec-counts', token, { method: 'GET' });

export interface ExitIntentItem {
  id: string;
  timestamp: string;
  symbol?: string | null;
  strategy_id?: string | number | null;
  correlation_id?: string | null;
  decision_trace_id?: string | null;
  exec_plan_id?: string | null;
  action: string;
  side?: string | null;
  quantity?: number | null;
  target_position?: number | null;
  reason?: string | null;
  metadata?: Record<string, unknown>;
  simulation?: Record<string, unknown> | null;
  order?: Record<string, unknown> | null;
}

export interface StrategyPositionExitSummary {
  position_id: string;
  owner_id: string;
  deployment_id: number | null;
  strategy_name: string;
  position_qty: number;
  avg_cost: number;
  position_opened_at: string;
  local_symbol?: string | null;
  contract_id?: number | null;
  atr_value: number | null;
  atr_timeframe?: string | null;
  entry_atr_value?: number | null;
  initial_stop_loss_price?: number | null;
  stop_loss_price: number | null;
  take_profit_price: number | null;
  price_editable?: boolean;
  stop_loss_execution?: 'broker_stp' | 'risk_market';
  confirmed_stop_price?: number | null;
  copilot_trail?: { enabled: boolean; revision: number };
}

export const updateCopilotTrail = (
  token: string,
  brokerAccountId: string,
  input: {
    symbol: string; contract_id: number; position_id: string;
    operation_id: string; enabled: boolean; expected_revision: number;
  }
) => fetchJson<{
  position_id: string; enabled: boolean; revision: number;
  stop_loss_price: number; take_profit_price: number;
}>(
  `/risk/exit/copilot-trail?broker_account_id=${encodeURIComponent(brokerAccountId)}`,
  token, { method: 'PUT', body: JSON.stringify(input) },
);

export interface ExitSymbolSummaryItem {
  symbol: string;
  settings: {
    rule_id?: string | null;
    active_rule_id?: string | null;
    enabled?: boolean;
    position_limit?: {
      max_net?: number | null;
      max_long?: number | null;
      max_short?: number | null;
    } | null;
    loss_limit?: {
      max_unrealized?: number | null;
      max_unrealized_pct?: number | null;
    } | null;
    max_time_span?: number | null;
    stop_loss_price?: number | null;
    take_profit_price?: number | null;
    stop_loss_offset?: number | null;
    take_profit_offset?: number | null;
    rule_type?: string | null;
    exit_mode?: string | null;
    atr_timeframe?: string | null;
    template_id?: string | null;
    stop_loss_mode?: string | null;
    take_profit_mode?: string | null;
    trailing_enabled?: boolean | null;
    trailing_offset?: number | null;
    break_even_enabled?: boolean | null;
    break_even_trigger_r?: number | null;
    partial_take_profits?: Array<{ r?: number | null; fraction?: number | null; mode?: string | null }> | null;
    exit_cooldown_seconds?: number | null;
    strategy_signal_exit_enabled?: boolean | null;
    dom_signal_exit_enabled?: boolean | null;
    candle_signal_exit_enabled?: boolean | null;
    reverse_signal_policy?: string | null;
    reverse_signal_min_hold_seconds?: number | null;
    reverse_signal_cooldown_seconds?: number | null;
    reverse_signal_confirm_ticks?: number | null;
    reverse_signal_max_triggers_per_window?: number | null;
    reverse_signal_window_seconds?: number | null;
    reverse_signal_min_favorable_pnl?: number | null;
    rules?: Array<{
      rule_id?: string | null;
      enabled?: boolean;
      position_limit?: {
        max_net?: number | null;
        max_long?: number | null;
        max_short?: number | null;
      } | null;
      loss_limit?: {
        max_unrealized?: number | null;
        max_unrealized_pct?: number | null;
      } | null;
      max_time_span?: number | null;
      stop_loss_price?: number | null;
      take_profit_price?: number | null;
      stop_loss_offset?: number | null;
      take_profit_offset?: number | null;
      rule_type?: string | null;
      exit_mode?: string | null;
      atr_timeframe?: string | null;
      template_id?: string | null;
      stop_loss_mode?: string | null;
      take_profit_mode?: string | null;
      trailing_enabled?: boolean | null;
      trailing_offset?: number | null;
      break_even_enabled?: boolean | null;
      break_even_trigger_r?: number | null;
      partial_take_profits?: Array<{ r?: number | null; fraction?: number | null; mode?: string | null }> | null;
      exit_cooldown_seconds?: number | null;
      strategy_signal_exit_enabled?: boolean | null;
      dom_signal_exit_enabled?: boolean | null;
      candle_signal_exit_enabled?: boolean | null;
      reverse_signal_policy?: string | null;
      reverse_signal_min_hold_seconds?: number | null;
      reverse_signal_cooldown_seconds?: number | null;
      reverse_signal_confirm_ticks?: number | null;
      reverse_signal_max_triggers_per_window?: number | null;
      reverse_signal_window_seconds?: number | null;
      reverse_signal_min_favorable_pnl?: number | null;
    }> | null;
  };
  runtime: {
    position_qty?: number | null;
    strategy_positions?: StrategyPositionExitSummary[];
    ownership_status?: string;
    aggregated_target_position?: number | null;
    target_gap?: number | null;
    avg_cost?: number | null;
    local_symbol?: string | null;
    contract_id?: number | null;
    market_price?: number | null;
    atr_value?: number | null;
    atr_timeframe?: string | null;
    stop_loss_price?: number | null;
    take_profit_price?: number | null;
    daily_atr?: number | null;
    session_progress?: number | null;
    updated_at?: string | null;
  };
  stats: {
    strategy_signals_processed?: number;
    exit_price_updates?: number;
    risk_events?: number;
    triggered_orders?: number;
    intercepted_orders?: number;
    blocked_orders?: number;
  };
}

export interface ExitEngineSummaryResponse {
  items: ExitSymbolSummaryItem[];
  logs: Array<{
    timestamp: string;
    symbol?: string | null;
    event: string;
    level: string;
    details?: Record<string, unknown>;
  }>;
  orders: Array<{
    timestamp: string;
    symbol?: string | null;
    rule_id?: string | null;
    action?: string | null;
    side?: string | null;
    quantity?: number | null;
    order_id?: number | string | null;
    status?: string | null;
    pnl?: number | null;
    commission?: number | null;
  }>;
  intents: ExitIntentItem[];
  timestamp?: string | null;
}

export interface ExitPageOverviewResponse {
  items: ExitSymbolSummaryItem[];
  metrics: {
    strategy_signals: number;
    exit_updates: number;
    triggered_orders: number;
    intercepted_orders: number;
    blocked_orders: number;
  };
  signal_sources: Record<string, { strategies: string[]; action?: string | null }>;
  spec: {
    spec_version: string;
    asset_rules: number;
    global_rules: number;
    exit_templates: number;
    guardrails_loaded: boolean;
  };
  timestamp?: string | null;
}

export interface ExitLogPage {
  items: ExitEngineSummaryResponse['logs'];
  total: number;
  page: number;
  page_size: number;
  has_next: boolean;
}

export interface ExitOrderPage {
  items: Array<ExitEngineSummaryResponse['orders'][number] & {
    strategy?: string | null;
    reason?: string | null;
    details?: Record<string, unknown> | null;
  }>;
  total: number;
  page: number;
  page_size: number;
  has_next: boolean;
}


const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export const normalizeExitEngineSummary = (payload: unknown): ExitEngineSummaryResponse => {
  const record = asRecord(payload);
  return {
    items: Array.isArray(record.items) ? (record.items as ExitSymbolSummaryItem[]) : [],
    logs: Array.isArray(record.logs) ? (record.logs as ExitEngineSummaryResponse['logs']) : [],
    orders: Array.isArray(record.orders) ? (record.orders as ExitEngineSummaryResponse['orders']) : [],
    intents: Array.isArray(record.intents) ? (record.intents as ExitEngineSummaryResponse['intents']) : [],
    timestamp: typeof record.timestamp === 'string' ? record.timestamp : null
  };
};

export interface ExitTemplateRecord {
  id: string;
  name: string;
  description?: string | null;
  enabled: boolean;
  settings: Record<string, unknown>;
}

export interface ExitTemplateInput {
  id?: string | null;
  name: string;
  description?: string | null;
  enabled?: boolean;
  exit_mode?: string;
  atr_timeframe?: string | null;
  stop_loss_mode?: string;
  take_profit_mode?: string;
  stop_loss_offset?: number | null;
  take_profit_offset?: number | null;
  stop_loss_price?: number | null;
  take_profit_price?: number | null;
  trailing_enabled?: boolean | null;
  trailing_offset?: number | null;
  break_even_enabled?: boolean | null;
  break_even_trigger_r?: number | null;
  partial_take_profits?: Array<{ r?: number | null; fraction?: number | null; mode?: string | null }> | null;
}

export interface ExitSettingsInput {
  rule_id?: string | null;
  symbol: string;
  enabled: boolean;
  position_limit?: {
    max_net?: number | null;
    max_long?: number | null;
    max_short?: number | null;
  } | null;
  loss_limit?: {
    max_unrealized?: number | null;
    max_unrealized_pct?: number | null;
  } | null;
  max_time_span?: number | null;
  template_id?: string | null;
  stop_loss_price?: number | null;
  take_profit_price?: number | null;
  stop_loss_offset?: number | null;
  take_profit_offset?: number | null;
  exit_mode?: string | null;
  atr_timeframe?: string | null;
  stop_loss_mode?: string | null;
  take_profit_mode?: string | null;
  trailing_enabled?: boolean | null;
  trailing_offset?: number | null;
  break_even_enabled?: boolean | null;
  break_even_trigger_r?: number | null;
  partial_take_profits?: Array<{ r?: number | null; fraction?: number | null; mode?: string | null }> | null;
  exit_cooldown_seconds?: number | null;
  strategy_signal_exit_enabled?: boolean | null;
  dom_signal_exit_enabled?: boolean | null;
  candle_signal_exit_enabled?: boolean | null;
  reverse_signal_policy?: string | null;
  reverse_signal_min_hold_seconds?: number | null;
  reverse_signal_cooldown_seconds?: number | null;
  reverse_signal_confirm_ticks?: number | null;
  reverse_signal_max_triggers_per_window?: number | null;
  reverse_signal_window_seconds?: number | null;
  reverse_signal_min_favorable_pnl?: number | null;
  rule_type?: string;
  notes?: string | null;
}

export const fetchExitEngineSummary = async (
  token: string,
  { symbol, limit = 100, includeDetails = false }: { symbol?: string; limit?: number; includeDetails?: boolean } = {}
): Promise<ExitEngineSummaryResponse> => {
  const searchParams = new URLSearchParams();
  if (symbol) {
    searchParams.set('symbol', symbol);
  }
  if (limit > 0) {
    searchParams.set('limit', String(limit));
  }
  if (includeDetails) {
    searchParams.set('include_details', 'true');
  }
  const query = searchParams.toString();
  const endpoint = query ? `/risk/exit/summary?${query}` : '/risk/exit/summary';
  const payload = await fetchJson<unknown>(endpoint, token, { method: 'GET' });
  return normalizeExitEngineSummary(payload);
};

const appendDateRange = (
  searchParams: URLSearchParams,
  range: { start?: string; end?: string }
): void => {
  if (range.start) searchParams.set('start', range.start);
  if (range.end) searchParams.set('end', range.end);
};

export const fetchExitPageOverview = async (
  token: string,
  range: { start?: string; end?: string } = {}
): Promise<ExitPageOverviewResponse> => {
  const searchParams = new URLSearchParams();
  appendDateRange(searchParams, range);
  const query = searchParams.toString();
  return fetchJson<ExitPageOverviewResponse>(
    query ? `/risk/exit/page-overview?${query}` : '/risk/exit/page-overview',
    token,
    { method: 'GET' }
  );
};

export const fetchExitLogsPage = async (
  token: string,
  { page = 1, pageSize = 10, ...range }: {
    page?: number;
    pageSize?: number;
    start?: string;
    end?: string;
  } = {}
): Promise<ExitLogPage> => {
  const searchParams = new URLSearchParams({
    page: String(page),
    page_size: String(pageSize)
  });
  appendDateRange(searchParams, range);
  return fetchJson<ExitLogPage>(`/risk/exit/logs?${searchParams}`, token, { method: 'GET' });
};

export const fetchExitOrdersPage = async (
  token: string,
  { page = 1, pageSize = 10, ...range }: {
    page?: number;
    pageSize?: number;
    start?: string;
    end?: string;
  } = {}
): Promise<ExitOrderPage> => {
  const searchParams = new URLSearchParams({
    page: String(page),
    page_size: String(pageSize)
  });
  appendDateRange(searchParams, range);
  return fetchJson<ExitOrderPage>(`/risk/exit/orders?${searchParams}`, token, { method: 'GET' });
};


export const saveExitSettings = async (
  token: string,
  input: ExitSettingsInput
): Promise<string | null> => {
  const payload = await fetchJson<{ rule?: { id?: string | number | null } | null }>(
    '/risk/exit/settings',
    token,
    {
      method: 'POST',
      body: JSON.stringify(input)
    }
  );
  const id = payload.rule?.id;
  if (id === null || id === undefined) {
    return null;
  }
  const normalized = String(id).trim();
  return normalized || null;
};

export const activateExitRule = async (
  token: string,
  ruleId: string
): Promise<Record<string, unknown>> => {
  const payload = await fetchJson<Record<string, unknown>>(
    `/risk/exit/rules/${encodeURIComponent(ruleId)}/activate`,
    token,
    {
      method: 'POST'
    }
  );
  return payload;
};

export const fetchExitTemplates = async (token: string): Promise<ExitTemplateRecord[]> => {
  const payload = await fetchJson<{ items?: ExitTemplateRecord[] }>('/risk/exit/templates', token, {
    method: 'GET'
  });
  if (!Array.isArray(payload.items)) {
    return [];
  }
  return payload.items
    .filter((item): item is ExitTemplateRecord => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      ...item,
      id: String((item as { id?: unknown }).id ?? '').trim()
    }))
    .filter((item) => item.id.length > 0);
};

export const saveExitTemplate = async (
  token: string,
  input: ExitTemplateInput
): Promise<ExitTemplateRecord | null> => {
  const payload = await fetchJson<{ item?: ExitTemplateRecord | null }>('/risk/exit/templates', token, {
    method: 'POST',
    body: JSON.stringify(input)
  });
  return payload.item ?? null;
};

export const deleteExitTemplate = async (token: string, templateId: string): Promise<void> => {
  await fetchJson<Record<string, unknown>>(`/risk/exit/templates/${encodeURIComponent(templateId)}`, token, {
    method: 'DELETE'
  });
};

export const publishExitIntent = async (
  token: string,
  input: {
    symbol: string;
    strategy_id?: string | number | null;
    action: string;
    side?: string | null;
    quantity?: number | null;
    target_position?: number | null;
    reason?: string | null;
    metadata?: Record<string, unknown>;
  }
): Promise<ExitIntentItem> => {
  return fetchJson<ExitIntentItem>('/risk/exit/intents', token, {
    method: 'POST',
    body: JSON.stringify(input)
  });
};


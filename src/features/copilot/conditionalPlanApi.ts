import {resolveRequestUrl} from '@services/config';
import {CopilotApiError} from './api';

export const conditionalStatuses = [
  'not_started', 'waiting_breakout', 'waiting_retest', 'qualified_shadow',
  'cancelled', 'expired', 'invalidated',
] as const;
export type ConditionalStatus = typeof conditionalStatuses[number];
export interface ConditionalPlan {
  schemaVersion: 'ati.copilot.conditional-plan.v1';
  symbol: string;
  timeframe: '5m';
  side: 'buy' | 'sell';
  trigger: 'close_break_retest';
  breakoutPrice: string;
  stopLossPrice: string;
  takeProfitPrice: string;
  minimumNetRewardRisk: string;
  maxRetestBars: number;
  session: {timezone: string; start: string; end: string};
  contract: {id: number | string; localSymbol: string};
  account: {mode: 'shadow'; brokerEnvironment?: 'PAPER' | 'LIVE'; label?: string};
  entryPriceBoundary?: string | null;
  priceEvidence: 'unavailable' | 'fresh';
  illustrativeGrossBoundary?: string | null;
}
export interface ConditionalReceipt {
  executionMode: 'conditional';
  dispatchMode: 'shadow';
  status: ConditionalStatus;
  brokerSubmitted: false;
  operationId?: string;
  conditionalPlan?: ConditionalPlan;
  barsWaited?: number;
  revision: number;
  setupConfirmed?: boolean;
  firstEligibleBarStart?: string;
  canArm?: boolean;
  previewBinding?: string;
  reason?: string;
  expiresAt?: number;
}
export interface ConditionalArm {
  quantity: number;
  expiresAt: number;
  targetIndex: number;
  previewBinding: string;
}
type ExpectedPlan = {symbol: string; side: 'buy' | 'sell'; timeframe: string};
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const label = (v: unknown): v is string => typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= 100;
const price = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{1,16}(?:\.\d{1,12})?$/.test(v) && Number(v) > 0;
const clock = (v: unknown): v is string => typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(v);
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const binding = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const safeCode = (v: unknown): v is string => typeof v === 'string' && /^[a-z][a-z0-9_]{0,99}$/i.test(v);

export function readConditionalPlan(raw: unknown, expected: ExpectedPlan): ConditionalPlan | undefined {
  if (!record(raw) || !label(expected.symbol) || raw.schemaVersion !== 'ati.copilot.conditional-plan.v1' ||
      raw.trigger !== 'close_break_retest' || raw.symbol !== expected.symbol ||
      raw.side !== expected.side || raw.timeframe !== '5m' || expected.timeframe !== '5m' ||
      !price(raw.breakoutPrice) || !price(raw.stopLossPrice) || !price(raw.takeProfitPrice) ||
      !price(raw.minimumNetRewardRisk) || !integer(raw.maxRetestBars) || raw.maxRetestBars < 1 ||
      !record(raw.session) || !label(raw.session.timezone) || !clock(raw.session.start) || !clock(raw.session.end) ||
      !record(raw.contract) || (!(integer(raw.contract.id) && raw.contract.id > 0) && !label(raw.contract.id)) ||
      !label(raw.contract.localSymbol) || !record(raw.account) || raw.account.mode !== 'shadow' ||
      ![undefined, 'PAPER', 'LIVE'].includes(raw.account.brokerEnvironment as 'PAPER' | 'LIVE' | undefined) ||
      (raw.account.label !== undefined && !label(raw.account.label)) ||
      (raw.entryPriceBoundary != null && !price(raw.entryPriceBoundary)) ||
      (raw.illustrativeGrossBoundary != null && !price(raw.illustrativeGrossBoundary)) ||
      (raw.priceEvidence !== 'unavailable' && raw.priceEvidence !== 'fresh')) return undefined;
  const level = Number(raw.breakoutPrice), stop = Number(raw.stopLossPrice), target = Number(raw.takeProfitPrice);
  if (raw.side === 'buy' ? !(stop < level && level < target) : !(target < level && level < stop)) return undefined;
  return raw as unknown as ConditionalPlan;
}

export function decodeConditionalReceipt(raw: unknown, expected: ExpectedPlan): ConditionalReceipt {
  if (!record(raw) || raw.executionMode !== 'conditional' || raw.dispatchMode !== 'shadow' ||
      raw.brokerSubmitted !== false || !conditionalStatuses.includes(raw.status as ConditionalStatus) ||
      raw.order != null || raw.orders != null || raw.orderId != null || raw.deploymentId != null ||
      !label(raw.operationId) ||
      (raw.barsWaited != null && (!integer(raw.barsWaited) || raw.barsWaited < 0)) ||
      (!integer(raw.revision) || (raw.status === 'not_started' ? raw.revision !== 0 : raw.revision < 1)) ||
      (raw.setupConfirmed != null && typeof raw.setupConfirmed !== 'boolean') ||
      (raw.canArm != null && typeof raw.canArm !== 'boolean') ||
      (raw.expiresAt != null && (typeof raw.expiresAt !== 'number' || !Number.isFinite(raw.expiresAt) || raw.expiresAt <= 0 || raw.expiresAt > 4102444800))) {
    throw new CopilotApiError('COPILOT_CONDITIONAL_OUTCOME_UNKNOWN', 0);
  }
  const plan = readConditionalPlan(raw.conditionalPlan, expected);
  if ((raw.conditionalPlan != null && !plan) ||
      (raw.previewBinding !== undefined && !binding(raw.previewBinding)) ||
      (raw.canArm === true && (raw.status !== 'not_started' || !plan || !binding(raw.previewBinding)))) {
    throw new CopilotApiError('COPILOT_CONDITIONAL_PREVIEW_UNVERIFIED', 0);
  }
  return {
    executionMode: 'conditional', dispatchMode: 'shadow', brokerSubmitted: false,
    status: raw.status as ConditionalStatus, operationId: label(raw.operationId) ? raw.operationId : undefined,
    conditionalPlan: plan, barsWaited: integer(raw.barsWaited) ? raw.barsWaited : undefined,
    revision: raw.revision,
    setupConfirmed: raw.setupConfirmed === true,
    firstEligibleBarStart: typeof raw.firstEligibleBarStart === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw.firstEligibleBarStart) &&
      Number.isFinite(Date.parse(raw.firstEligibleBarStart)) ? raw.firstEligibleBarStart : undefined,
    canArm: typeof raw.canArm === 'boolean' ? raw.canArm : undefined,
    previewBinding: binding(raw.previewBinding) ? raw.previewBinding : undefined,
    expiresAt: raw.expiresAt as number | undefined, reason: safeCode(raw.reason) ? raw.reason : undefined,
  };
}

export async function conditionalPlanRequest(
  turnId: string, planId: string, token: string, expected: ExpectedPlan,
  method: 'GET' | 'POST' | 'DELETE' = 'GET', body?: ConditionalArm, signal?: AbortSignal,
): Promise<ConditionalReceipt> {
  if (method === 'POST' && !binding(body?.previewBinding)) {
    throw new CopilotApiError('COPILOT_CONDITIONAL_PREVIEW_UNVERIFIED', 0);
  }
  const path = '/spec/copilot/plans/'+encodeURIComponent(turnId)+'/'+encodeURIComponent(planId)+'/conditional';
  const response = await fetch(resolveRequestUrl(path), {
    method, credentials: 'include', signal,
    headers: {Accept: 'application/json', Authorization: 'Bearer '+token, 'X-ATI-CSRF': '1',
      ...(method === 'POST' ? {'Content-Type': 'application/json'} : {})},
    ...(method === 'POST' ? {body: JSON.stringify(body)} : {}),
  });
  const value: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = record(value) && record(value.detail) ? value.detail.code : null;
    throw new CopilotApiError(safeCode(detail) ? detail
      : response.status === 401 ? 'COPILOT_PLAN_AUTH_REQUIRED'
      : response.status === 403 ? 'COPILOT_PLAN_ACCESS_DENIED'
      : response.status === 404 || response.status === 405 ? 'COPILOT_CONDITIONAL_UNAVAILABLE'
      : 'COPILOT_CONDITIONAL_OUTCOME_UNKNOWN', response.status);
  }
  return decodeConditionalReceipt(value, expected);
}

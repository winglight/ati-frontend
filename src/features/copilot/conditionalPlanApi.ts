import {resolveRequestUrl} from '@services/config';
import {CopilotApiError} from './api';

export const conditionalStatuses = [
  'not_started', 'waiting_breakout', 'waiting_retest', 'qualified_shadow',
  'cancelled', 'expired', 'invalidated',
] as const;
export type ConditionalStatus = typeof conditionalStatuses[number];
export type ConditionalTrigger = 'close_break' | 'close_break_retest';
export interface ReviewedProtection {
  entryPrice: string;
  stopLossPrice: string;
  takeProfitPrices: string[];
  firstTakeProfitQuantity: number | null;
  eeMode: 'fixed' | 'trail_stop';
  entryLimitEdited: boolean;
  quantity: number;
}

export interface ConditionalPlan {
  schemaVersion: 'ati.copilot.conditional-plan.v1';
  symbol: string;
  timeframe: '5m';
  side: 'buy' | 'sell';
  trigger: ConditionalTrigger;
  breakoutPrice: string;
  stopLossPrice: string;
  takeProfitPrice: string;
  takeProfitChoices: string[];
  targetIndex: number;
  protection?: ReviewedProtection;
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
  paperAvailable?: boolean;
  conditionalRolloutEnabled?: boolean;
  previewBinding?: string;
  reason?: string;
  expiresAt?: number;
}
export interface ConditionalPreview {
  quantity: number;
  targetIndex: number;
  entryPrice?: number;
  stopLossPrice?: number;
  takeProfitPrices?: number[];
  firstTakeProfitQuantity?: number;
  eeMode?: 'fixed' | 'trail_stop';
}
export interface ConditionalArm extends ConditionalPreview {
  expiresAt: number;
  previewBinding: string;
}
type ExpectedPlan = {symbol: string; side: 'buy' | 'sell'; timeframe: string; trigger: ConditionalTrigger};
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const label = (v: unknown): v is string => typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= 100;
const price = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{1,16}(?:\.\d{1,12})?$/.test(v) && Number(v) > 0;
const clock = (v: unknown): v is string => typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(v);
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const validTargetIndex = (v: unknown): v is number => integer(v) && v >= 0 && v <= 3;
const binding = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const positiveNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const quantity = (v: unknown): v is number => integer(v) && v >= 1 && v <= 100;

function validProtection(raw: unknown, plan: Record<string, unknown> & {takeProfitChoices: string[]; targetIndex: number}): raw is ReviewedProtection {
  if (!record(raw) || !price(raw.entryPrice) || !price(raw.stopLossPrice) || raw.stopLossPrice !== plan.stopLossPrice ||
      !Array.isArray(raw.takeProfitPrices) || raw.takeProfitPrices.length !== plan.takeProfitChoices.length ||
      raw.takeProfitPrices.some((p,index)=>p!==plan.takeProfitChoices[index]) ||
      (raw.eeMode!=='fixed'&&raw.eeMode!=='trail_stop') || typeof raw.entryLimitEdited!=='boolean' || !quantity(raw.quantity)) return false;
  const first=raw.firstTakeProfitQuantity;
  if (first!==null && (!positiveNumber(first) || first>=raw.quantity || raw.takeProfitPrices.length!==2)) return false;
  return raw.takeProfitPrices[first===null?plan.targetIndex:1]===plan.takeProfitPrice;
}

function matchesProtection(plan: ConditionalPlan | undefined, draft: ConditionalPreview) {
  if (!plan || plan.targetIndex!==draft.targetIndex) return false;
  const p=plan.protection;
  if (!p) return !draft.entryPrice && !draft.stopLossPrice && !draft.takeProfitPrices && !draft.firstTakeProfitQuantity && draft.eeMode!=='trail_stop';
  return p.quantity===draft.quantity && p.eeMode===(draft.eeMode??'fixed') &&
    p.entryLimitEdited===(draft.entryPrice!==undefined) &&
    (draft.entryPrice===undefined||Number(p.entryPrice)===draft.entryPrice) &&
    (draft.stopLossPrice===undefined||Number(p.stopLossPrice)===draft.stopLossPrice) &&
    (draft.takeProfitPrices===undefined||(draft.takeProfitPrices.length===p.takeProfitPrices.length &&
      draft.takeProfitPrices.every((v,i)=>v===Number(p.takeProfitPrices[i])))) &&
    p.firstTakeProfitQuantity===(draft.firstTakeProfitQuantity??null);
}

const safeCode = (v: unknown): v is string => typeof v === 'string' && /^[a-z][a-z0-9_]{0,99}$/i.test(v);

export function readConditionalPlan(raw: unknown, expected: ExpectedPlan): ConditionalPlan | undefined {
  if (!record(raw) || !label(expected.symbol) || raw.schemaVersion !== 'ati.copilot.conditional-plan.v1' ||
      (raw.trigger !== 'close_break' && raw.trigger !== 'close_break_retest') || raw.trigger !== expected.trigger || raw.symbol !== expected.symbol ||
      raw.side !== expected.side || raw.timeframe !== '5m' || expected.timeframe !== '5m' ||
      !price(raw.breakoutPrice) || !price(raw.stopLossPrice) || !price(raw.takeProfitPrice) ||
      !validTargetIndex(raw.targetIndex) || !Array.isArray(raw.takeProfitChoices) ||
      raw.takeProfitChoices.length < 1 || raw.takeProfitChoices.length > 4 || !raw.takeProfitChoices.every(price) ||
      !price(raw.minimumNetRewardRisk) || !integer(raw.maxRetestBars) ||
      (raw.trigger === 'close_break' ? raw.maxRetestBars !== 0 : raw.maxRetestBars < 1) ||
      !record(raw.session) || !label(raw.session.timezone) || !clock(raw.session.start) || !clock(raw.session.end) ||
      !record(raw.contract) || (!(integer(raw.contract.id) && raw.contract.id > 0) && !label(raw.contract.id)) ||
      !label(raw.contract.localSymbol) || !record(raw.account) || raw.account.mode !== 'shadow' ||
      ![undefined, 'PAPER', 'LIVE'].includes(raw.account.brokerEnvironment as 'PAPER' | 'LIVE' | undefined) ||
      (raw.account.label !== undefined && !label(raw.account.label)) ||
      (raw.entryPriceBoundary != null && !price(raw.entryPriceBoundary)) ||
      (raw.illustrativeGrossBoundary != null && !price(raw.illustrativeGrossBoundary)) ||
      (raw.priceEvidence !== 'unavailable' && raw.priceEvidence !== 'fresh')) return undefined;
  const targetIndex=raw.targetIndex, takeProfitChoices=raw.takeProfitChoices as string[];
  const protection=raw.protection;
  if (protection===undefined ? takeProfitChoices[targetIndex]!==raw.takeProfitPrice
      : !validProtection(protection,{...raw,targetIndex,takeProfitChoices})) return undefined;
  const level = Number(record(protection)?protection.entryPrice:raw.breakoutPrice), stop = Number(raw.stopLossPrice), target = Number(raw.takeProfitPrice);
  if (record(protection) && protection.firstTakeProfitQuantity!==null) {
    const first=Number(takeProfitChoices[0]);
    if (raw.side==='buy' ? !(level<first&&first<target) : !(target<first&&first<level)) return undefined;
  }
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
      (raw.paperAvailable !== undefined && typeof raw.paperAvailable !== 'boolean') ||
      (raw.conditionalRolloutEnabled !== undefined && typeof raw.conditionalRolloutEnabled !== 'boolean') ||
      (raw.expiresAt != null && (typeof raw.expiresAt !== 'number' || !Number.isFinite(raw.expiresAt) || raw.expiresAt <= 0 || raw.expiresAt > 4102444800))) {
    throw new CopilotApiError('COPILOT_CONDITIONAL_OUTCOME_UNKNOWN', 0);
  }
  const plan = readConditionalPlan(raw.conditionalPlan, expected);
  if (plan?.trigger === 'close_break' && raw.status === 'waiting_retest') {
    throw new CopilotApiError('COPILOT_CONDITIONAL_PREVIEW_UNVERIFIED', 0);
  }
  if ((raw.conditionalPlan != null && !plan) ||
      (raw.previewBinding !== undefined && !binding(raw.previewBinding)) ||
      (raw.canArm === true && (raw.status !== 'not_started' || raw.conditionalRolloutEnabled===false || !plan || !binding(raw.previewBinding)))) {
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
    paperAvailable: typeof raw.paperAvailable==='boolean'?raw.paperAvailable:undefined,
    conditionalRolloutEnabled: typeof raw.conditionalRolloutEnabled==='boolean'?raw.conditionalRolloutEnabled:undefined,
    previewBinding: binding(raw.previewBinding) ? raw.previewBinding : undefined,
    expiresAt: raw.expiresAt as number | undefined, reason: safeCode(raw.reason) ? raw.reason : undefined,
  };
}

async function requestConditional(
  turnId: string, planId: string, token: string, expected: ExpectedPlan,
  phase: 'GET' | 'POST' | 'DELETE' | 'PREVIEW', body?: ConditionalPreview | ConditionalArm,
  signal?: AbortSignal, targetIndex = 0,
): Promise<ConditionalReceipt> {
  const post=phase==='POST'||phase==='PREVIEW';
  if (!validTargetIndex(targetIndex) || (post&&(!quantity(body?.quantity)||!validTargetIndex(body?.targetIndex))) ||
      (phase==='POST' && (!body || !('previewBinding' in body) || !binding(body.previewBinding)))) {
    throw new CopilotApiError('COPILOT_CONDITIONAL_PREVIEW_UNVERIFIED', 0);
  }
  const path = '/spec/copilot/plans/'+encodeURIComponent(turnId)+'/'+encodeURIComponent(planId)+'/conditional';
  const suffix=phase==='PREVIEW'?'/preview':phase==='GET'&&targetIndex>0?'?targetIndex='+targetIndex:'';
  const response = await fetch(resolveRequestUrl(path+suffix), {
    method:post?'POST':phase, credentials: 'include', signal,
    headers: {Accept: 'application/json', Authorization: 'Bearer '+token, 'X-ATI-CSRF': '1',
      ...(post ? {'Content-Type': 'application/json'} : {})},
    ...(post ? {body: JSON.stringify(body)} : {}),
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
  const receipt=decodeConditionalReceipt(value, expected);
  if ((phase==='GET' && receipt.status==='not_started' && receipt.canArm===true && receipt.conditionalPlan?.targetIndex!==targetIndex) ||
      ((phase==='POST'||(phase==='PREVIEW'&&receipt.status==='not_started')) &&
       (!body||!matchesProtection(receipt.conditionalPlan,body)))) {
    throw new CopilotApiError('COPILOT_CONDITIONAL_PREVIEW_UNVERIFIED', 0);
  }
  return receipt;
}


export function conditionalPlanRequest(
  turnId: string, planId: string, token: string, expected: ExpectedPlan,
  method: 'GET' | 'POST' | 'DELETE' = 'GET', body?: ConditionalArm, signal?: AbortSignal, targetIndex = 0,
) {
  return requestConditional(turnId,planId,token,expected,method,body,signal,targetIndex);
}

export function previewConditionalProtection(
  turnId: string, planId: string, token: string, expected: ExpectedPlan, body: ConditionalPreview, signal?: AbortSignal,
) {
  return requestConditional(turnId,planId,token,expected,'PREVIEW',body,signal);
}

import {resolveRequestUrl} from '@services/config';
import {CopilotApiError} from './api';

export const conditionalStatuses = [
  'not_started', 'waiting_breakout', 'waiting_retest', 'waiting_entry', 'qualified_shadow',
  'cancelled', 'expired', 'invalidated', 'submitted', 'rejected', 'outcome_unknown',
] as const;
export type ConditionalStatus = typeof conditionalStatuses[number];
export type ConditionalDispatchMode = 'standard' | 'shadow';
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
  minimumNetRewardRisk?: string;
  minimumGrossRewardRisk?: string;
  entryRoomPoints?: string;
  maxRetestBars: number;
  contract: {id: number | string; localSymbol: string};
  entryPriceBoundary?: string | null;
  priceEvidence: 'finalized_trade_bar_close' | 'live_trade_after_close' | 'market_data_latest_price_after_close' | 'unavailable' | 'fresh';
  illustrativeGrossBoundary?: string | null;
}
export interface ConditionalReceipt {
  executionMode: 'conditional';
  dispatchMode: ConditionalDispatchMode;
  status: ConditionalStatus;
  brokerSubmitted: boolean;
  observedOrderId?: number;
  operationId?: string;
  conditionalPlan?: ConditionalPlan;
  barsWaited?: number;
  revision: number;
  setupConfirmed?: boolean;
  firstEligibleBarStart?: string;
  lastBarEnd?: string;
  lastBarClosePrice?: string;
  observedClosePrice?: string;
  observedTradePrice?: string;
  observedMarketPrice?: string;
  releasePriceSource?: 'finalized_trade_bar_close' | 'realtime_trade' | 'market_data_latest_price';
  canArm?: boolean;
  conditionalRolloutEnabled?: boolean;
  previewBinding?: string;
  reason?: string;
  expiresAt?: number;
  lastEligibleCloseAt?: number;
  monitoringPolicy?: {minMinutes: number; maxMinutes: number; stepMinutes: number; defaultMinutes: number};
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
export type ConditionalArm = ConditionalPreview & {previewBinding: string} &
  ({monitoringMinutes: number; expiresAt?: never} | {expiresAt: number; monitoringMinutes?: never});
type ExpectedPlan = {symbol: string; side: 'buy' | 'sell'; timeframe: string; trigger: ConditionalTrigger};
export const usesLatestPriceAfterClose = (source: unknown) =>
  source === 'market_data_latest_price_after_close' || source === 'live_trade_after_close';
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const label = (v: unknown): v is string => typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= 100;
const price = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{1,16}(?:\.\d{1,12})?$/.test(v) && Number(v) > 0;
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const validTargetIndex = (v: unknown): v is number => integer(v) && v >= 0 && v <= 3;
const binding = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const positiveNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const quantity = (v: unknown): v is number => integer(v) && v >= 1 && v <= 100;

function validMonitoringPolicy(value: unknown): value is NonNullable<ConditionalReceipt['monitoringPolicy']> {
  if(!record(value))return false;
  const {minMinutes:min,maxMinutes:max,stepMinutes:step,defaultMinutes:initial}=value;
  return integer(min)&&integer(max)&&integer(step)&&integer(initial)&&step>0&&min>=step&&max<=1440&&
    initial>=min&&initial<=max&&[min,max,initial].every(n=>n%step===0);
}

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

export function readConditionalPlan(raw: unknown, expected: ExpectedPlan, dispatchMode: ConditionalDispatchMode): ConditionalPlan | undefined {
  if (!record(raw) || !label(expected.symbol) || raw.schemaVersion !== 'ati.copilot.conditional-plan.v1' ||
      (raw.trigger !== 'close_break' && raw.trigger !== 'close_break_retest') || raw.trigger !== expected.trigger || raw.symbol !== expected.symbol ||
      raw.side !== expected.side || raw.timeframe !== '5m' || expected.timeframe !== '5m' ||
      !price(raw.breakoutPrice) || !price(raw.stopLossPrice) || !price(raw.takeProfitPrice) ||
      !validTargetIndex(raw.targetIndex) || !Array.isArray(raw.takeProfitChoices) ||
      raw.takeProfitChoices.length < 1 || raw.takeProfitChoices.length > 4 || !raw.takeProfitChoices.every(price) ||
      (raw.minimumNetRewardRisk!=null&&!price(raw.minimumNetRewardRisk)) ||
      (raw.entryRoomPoints!=null&&(dispatchMode!=='standard'||!price(raw.entryRoomPoints))) ||
      (raw.minimumGrossRewardRisk!=null&&(dispatchMode!=='standard'||!price(raw.minimumGrossRewardRisk))) || !integer(raw.maxRetestBars) ||
      (raw.trigger === 'close_break' ? raw.maxRetestBars !== 0 : raw.maxRetestBars < 1) ||
      !record(raw.contract) || (!(integer(raw.contract.id) && raw.contract.id > 0) && !label(raw.contract.id)) ||
      !label(raw.contract.localSymbol) ||
      (raw.entryPriceBoundary != null && !price(raw.entryPriceBoundary)) ||
      (raw.illustrativeGrossBoundary != null && !price(raw.illustrativeGrossBoundary)) ||
      (dispatchMode==='standard'
        ? (raw.priceEvidence!=='finalized_trade_bar_close'&&!usesLatestPriceAfterClose(raw.priceEvidence))||!price(raw.entryPriceBoundary)
        : raw.priceEvidence!=='unavailable'&&raw.priceEvidence!=='fresh')) return undefined;
  const targetIndex=raw.targetIndex, takeProfitChoices=raw.takeProfitChoices as string[];
  const protection=raw.protection;
  if (protection===undefined ? takeProfitChoices[targetIndex]!==raw.takeProfitPrice
      : !validProtection(protection,{...raw,targetIndex,takeProfitChoices})) return undefined;
  if (dispatchMode==='standard' && record(protection) && Number(protection.entryPrice)!==Number(raw.entryPriceBoundary)) return undefined;
  const level = Number(record(protection)?protection.entryPrice:raw.breakoutPrice), stop = Number(raw.stopLossPrice), target = Number(raw.takeProfitPrice);
  if (record(protection) && protection.firstTakeProfitQuantity!==null) {
    const first=Number(takeProfitChoices[0]);
    if (raw.side==='buy' ? !(level<first&&first<target) : !(target<first&&first<level)) return undefined;
  }
  if (raw.side === 'buy' ? !(stop < level && level < target) : !(target < level && level < stop)) return undefined;
  return raw as unknown as ConditionalPlan;
}

export function decodeConditionalReceipt(raw: unknown, expected: ExpectedPlan): ConditionalReceipt {
  if (!record(raw) || raw.executionMode !== 'conditional' ||
      (raw.dispatchMode!=='shadow'&&raw.dispatchMode!=='standard') || typeof raw.brokerSubmitted!=='boolean'
      || !conditionalStatuses.includes(raw.status as ConditionalStatus) ||
      raw.orderId != null || raw.deploymentId != null ||
      !label(raw.operationId) ||
      (raw.barsWaited != null && (!integer(raw.barsWaited) || raw.barsWaited < 0)) ||
      (!integer(raw.revision) || (raw.status === 'not_started' ? raw.revision !== 0 : raw.revision < 1)) ||
      (raw.setupConfirmed != null && typeof raw.setupConfirmed !== 'boolean') ||
      (raw.canArm != null && typeof raw.canArm !== 'boolean') ||
      (raw.conditionalRolloutEnabled !== undefined && typeof raw.conditionalRolloutEnabled !== 'boolean') ||
      (raw.expiresAt != null && (!positiveNumber(raw.expiresAt) || raw.expiresAt > 4102444800)) ||
      (raw.lastEligibleCloseAt !== undefined && (!positiveNumber(raw.lastEligibleCloseAt) || !positiveNumber(raw.expiresAt) || raw.lastEligibleCloseAt>=raw.expiresAt)) ||
      (raw.monitoringPolicy !== undefined && !validMonitoringPolicy(raw.monitoringPolicy))) {
    throw new CopilotApiError('COPILOT_CONDITIONAL_OUTCOME_UNKNOWN', 0);
  }
  const orderState=raw.status==='submitted'||raw.status==='rejected';
  const dispatchState=orderState||raw.status==='outcome_unknown';
  const hasBrokerAcknowledgement=raw.brokerSubmitted===true;
  const observedOrderId=orderState&&record(raw.order)&&integer(raw.order.id)&&raw.order.id>0?raw.order.id:undefined;
  if ((raw.dispatchMode==='shadow'&&(dispatchState||hasBrokerAcknowledgement)) ||
      (raw.status==='qualified_shadow'&&raw.dispatchMode!=='shadow') ||
      ((raw.order!=null||raw.orders!=null||raw.orderOutcome!=null)&&!orderState) ||
      (hasBrokerAcknowledgement&&(raw.status!=='submitted'||!observedOrderId))) {
    throw new CopilotApiError('COPILOT_CONDITIONAL_OUTCOME_UNKNOWN', 0);
  }
  const observed=raw.observedClosePrice!==undefined||raw.observedTradePrice!==undefined||
    raw.observedMarketPrice!==undefined||raw.releasePriceSource!==undefined;
  const observedClose=price(raw.observedClosePrice)&&raw.observedTradePrice===undefined&&raw.observedMarketPrice===undefined&&raw.releasePriceSource==='finalized_trade_bar_close';
  const observedTrade=price(raw.observedTradePrice)&&raw.observedClosePrice===undefined&&raw.observedMarketPrice===undefined&&raw.releasePriceSource==='realtime_trade';
  const observedLatest=price(raw.observedMarketPrice)&&raw.observedClosePrice===undefined&&
    raw.observedTradePrice===undefined&&raw.releasePriceSource==='market_data_latest_price';
  if(observed&&(raw.dispatchMode!=='standard'||(!observedClose&&!observedTrade&&!observedLatest))) {
    throw new CopilotApiError('COPILOT_CONDITIONAL_OUTCOME_UNKNOWN', 0);
  }
  const plan = readConditionalPlan(raw.conditionalPlan, expected, raw.dispatchMode);
  if (plan?.trigger === 'close_break' && raw.status === 'waiting_retest') {
    throw new CopilotApiError('COPILOT_CONDITIONAL_PREVIEW_UNVERIFIED', 0);
  }
  if((raw.status==='waiting_entry'||observedTrade||observedLatest)&&(!usesLatestPriceAfterClose(plan?.priceEvidence)||raw.setupConfirmed!==true)){
    throw new CopilotApiError('COPILOT_CONDITIONAL_PREVIEW_UNVERIFIED',0);
  }
  if ((raw.conditionalPlan != null && !plan) ||
      (raw.previewBinding !== undefined && !binding(raw.previewBinding)) ||
      (raw.canArm === true && (raw.status !== 'not_started' || raw.conditionalRolloutEnabled===false || !plan || !binding(raw.previewBinding)))) {
    throw new CopilotApiError('COPILOT_CONDITIONAL_PREVIEW_UNVERIFIED', 0);
  }
  const firstEligibleBarStart = readBarTimestamp(raw.firstEligibleBarStart);
  const lastBarEnd = readBarTimestamp(raw.lastBarEnd);
  return {
    executionMode: 'conditional', dispatchMode: raw.dispatchMode, brokerSubmitted: raw.brokerSubmitted, observedOrderId,
    status: raw.status as ConditionalStatus, operationId: label(raw.operationId) ? raw.operationId : undefined,
    conditionalPlan: plan, barsWaited: integer(raw.barsWaited) ? raw.barsWaited : undefined,
    revision: raw.revision,
    setupConfirmed: raw.setupConfirmed === true,
    ...(observedClose&&price(raw.observedClosePrice)?{observedClosePrice:raw.observedClosePrice,releasePriceSource:'finalized_trade_bar_close' as const}:{}),
    ...(observedTrade&&price(raw.observedTradePrice)?{observedTradePrice:raw.observedTradePrice,releasePriceSource:'realtime_trade' as const}:{}),
    ...(observedLatest&&price(raw.observedMarketPrice)?{observedMarketPrice:raw.observedMarketPrice,releasePriceSource:'market_data_latest_price' as const}:{}),
    firstEligibleBarStart, lastBarEnd,
    lastBarClosePrice: lastBarEnd && price(raw.lastBarClosePrice) ? raw.lastBarClosePrice : undefined,
    canArm: typeof raw.canArm === 'boolean' ? raw.canArm&&raw.dispatchMode==='standard' : undefined,
    conditionalRolloutEnabled: typeof raw.conditionalRolloutEnabled==='boolean'?raw.conditionalRolloutEnabled:undefined,
    previewBinding: binding(raw.previewBinding) ? raw.previewBinding : undefined,
    expiresAt: raw.expiresAt as number | undefined, lastEligibleCloseAt:raw.lastEligibleCloseAt as number | undefined,
    monitoringPolicy:validMonitoringPolicy(raw.monitoringPolicy)?raw.monitoringPolicy:undefined,
    reason: safeCode(raw.reason) ? raw.reason : undefined,
  };
}

function readBarTimestamp(value: unknown) {
  return typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value)) ? value : undefined;
}

async function requestConditional(
  turnId: string, planId: string, token: string, expected: ExpectedPlan,
  phase: 'GET' | 'POST' | 'DELETE' | 'PREVIEW' | 'ACTIVE', body?: ConditionalPreview | ConditionalArm,
  signal?: AbortSignal, targetIndex = 0,
): Promise<ConditionalReceipt> {
  const post=phase==='POST'||phase==='PREVIEW';
  if (!validTargetIndex(targetIndex) || (post&&(!quantity(body?.quantity)||!validTargetIndex(body?.targetIndex))) ||
      (phase==='POST' && (!body || !('previewBinding' in body) || !binding(body.previewBinding)))) {
    throw new CopilotApiError('COPILOT_CONDITIONAL_PREVIEW_UNVERIFIED', 0);
  }
  const path = '/spec/copilot/plans/'+encodeURIComponent(turnId)+'/'+encodeURIComponent(planId)+'/conditional';
  const suffix=phase==='PREVIEW'?'/preview':phase==='ACTIVE'?'?activeOnly=true':phase==='GET'&&targetIndex>0?'?targetIndex='+targetIndex:'';
  const response = await fetch(resolveRequestUrl(path+suffix), {
    method:post?'POST':phase==='ACTIVE'?'GET':phase, credentials: 'include', signal,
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
  if(phase==='POST'&&body&&'monitoringMinutes' in body&&body.monitoringMinutes!==undefined&&
    (!receipt.firstEligibleBarStart||receipt.lastEligibleCloseAt!==Date.parse(receipt.firstEligibleBarStart)/1000+body.monitoringMinutes*60)){
    throw new CopilotApiError('COPILOT_CONDITIONAL_PREVIEW_UNVERIFIED',0);
  }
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

function isWaiting(receipt:ConditionalReceipt):boolean {
  return receipt.status==='waiting_breakout'||receipt.status==='waiting_retest'||receipt.status==='waiting_entry';
}

export async function readActiveConditionalWatch(
  turnId:string,planId:string,token:string,expected:ExpectedPlan,signal?:AbortSignal,
):Promise<ConditionalReceipt|undefined> {
  try {
    const receipt=await requestConditional(turnId,planId,token,expected,'ACTIVE',undefined,signal);
    if(!isWaiting(receipt)||receipt.brokerSubmitted||!receipt.conditionalPlan||!receipt.expiresAt)
      throw new CopilotApiError('COPILOT_CONDITIONAL_OUTCOME_UNKNOWN',0);
    return receipt;
  } catch(failure) {
    if(failure instanceof CopilotApiError&&failure.status===404&&failure.code==='COPILOT_CONDITIONAL_NO_ACTIVE_WATCH')
      return undefined;
    throw failure;
  }
}

export async function cancelActiveConditionalWatch(
  turnId:string,planId:string,token:string,expected:ExpectedPlan,prior:ConditionalReceipt,signal?:AbortSignal,
):Promise<ConditionalReceipt> {
  if(!isWaiting(prior)||!prior.operationId)throw new CopilotApiError('COPILOT_CONDITIONAL_OUTCOME_UNKNOWN',0);
  const next=await conditionalPlanRequest(turnId,planId,token,expected,'DELETE',undefined,signal);
  if(next.operationId!==prior.operationId||next.revision<=prior.revision||next.status==='not_started'||isWaiting(next)
      ||next.status==='outcome_unknown')
    throw new CopilotApiError('COPILOT_CONDITIONAL_OUTCOME_UNKNOWN',0);
  return next;
}

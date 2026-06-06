import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { addToast } from '@store/slices/toastSlice';
import {
  activateExitRule,
  deleteExitTemplate,
  deleteRiskRuleById,
  fetchExitEngineMigrationStatus,
  fetchExitEngineSummary,
  fetchExitTemplates,
  fetchRiskSpecSummary,
  runExitEngineMigration,
  saveExitSettings,
  saveExitTemplate,
  type ExitEngineSummaryResponse,
  type RiskSpecSummaryResponse,
  type ExitSymbolSummaryItem,
  type ExitTemplateInput,
  type ExitTemplateRecord
} from '@services/riskApi';
import { listOrders } from '@services/ordersApi';
import {
  isAuthenticationFailureCloseEvent,
  subscribeWebSocket,
  type WebSocketSubscription
} from '@services/websocketHub';
import { useTopModalDismiss } from '@utils/modalDismiss';
import styles from './ExitEnginePage.module.css';

const DEFAULT_SUMMARY: ExitEngineSummaryResponse = {
  items: [],
  logs: [],
  orders: [],
  intents: [],
  timestamp: null
};

type AssetFormState = {
  ruleId: string;
  symbol: string;
  templateId: string;
  enabled: boolean;
  positionMaxNet: string;
  positionMaxLong: string;
  positionMaxShort: string;
  maxUnrealizedLoss: string;
  maxLossHoldMinutes: string;
  exitCooldownSeconds: string;
  strategySignalExitEnabled: boolean;
  reverseSignalPolicy: string;
  reverseSignalMinHoldSeconds: string;
  reverseSignalCooldownSeconds: string;
  reverseSignalConfirmTicks: string;
  reverseSignalMaxTriggersPerWindow: string;
  reverseSignalWindowSeconds: string;
  reverseSignalMinFavorablePnl: string;
  atrTimeframe: string;
  stopLossMode: string;
  takeProfitMode: string;
  stopLossOffset: string;
  takeProfitOffset: string;
  stopLossPrice: string;
  takeProfitPrice: string;
  trailingEnabled: boolean;
  trailingOffset: string;
  breakEvenEnabled: boolean;
  breakEvenTriggerR: string;
  partial1R: string;
  partial1Fraction: string;
  partial2R: string;
  partial2Fraction: string;
};

type AssetNumericField =
  | 'positionMaxNet'
  | 'positionMaxLong'
  | 'positionMaxShort'
  | 'maxUnrealizedLoss'
  | 'maxLossHoldMinutes'
  | 'exitCooldownSeconds'
  | 'reverseSignalMinHoldSeconds'
  | 'reverseSignalCooldownSeconds'
  | 'reverseSignalConfirmTicks'
  | 'reverseSignalMaxTriggersPerWindow'
  | 'reverseSignalWindowSeconds'
  | 'reverseSignalMinFavorablePnl'
  | 'stopLossOffset'
  | 'takeProfitOffset'
  | 'stopLossPrice'
  | 'takeProfitPrice'
  | 'trailingOffset'
  | 'breakEvenTriggerR'
  | 'partial1R'
  | 'partial1Fraction'
  | 'partial2R'
  | 'partial2Fraction';

type TemplateFormState = {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  exitMode: string;
  atrTimeframe: string;
  stopLossMode: string;
  takeProfitMode: string;
  stopLossPrice: string;
  takeProfitPrice: string;
  stopLossOffset: string;
  takeProfitOffset: string;
  trailingEnabled: boolean;
  trailingOffset: string;
  breakEvenEnabled: boolean;
  breakEvenTriggerR: string;
  partial1R: string;
  partial1Fraction: string;
  partial2R: string;
  partial2Fraction: string;
};

type ExitOrderRow = ExitEngineSummaryResponse['orders'][number];
type CloseOrderRow = ExitOrderRow & {
  strategy?: string | null;
  reason?: string | null;
  details?: Record<string, unknown> | null;
};

const HISTORICAL_EXIT_ORDER_PAGE_SIZE = 120;

const EMPTY_TEMPLATE_FORM: TemplateFormState = {
  id: '',
  name: '',
  description: '',
  enabled: true,
  exitMode: 'fixed_rr',
  atrTimeframe: '5m',
  stopLossMode: 'offset',
  takeProfitMode: 'rr',
  stopLossPrice: '',
  takeProfitPrice: '',
  stopLossOffset: '',
  takeProfitOffset: '',
  trailingEnabled: false,
  trailingOffset: '',
  breakEvenEnabled: false,
  breakEvenTriggerR: '',
  partial1R: '',
  partial1Fraction: '',
  partial2R: '',
  partial2Fraction: ''
};

const EMPTY_ASSET_FORM: AssetFormState = {
  ruleId: '',
  symbol: '',
  templateId: '',
  enabled: true,
  positionMaxNet: '',
  positionMaxLong: '',
  positionMaxShort: '',
  maxUnrealizedLoss: '',
  maxLossHoldMinutes: '',
  exitCooldownSeconds: '',
  strategySignalExitEnabled: true,
  reverseSignalPolicy: 'close_only',
  reverseSignalMinHoldSeconds: '',
  reverseSignalCooldownSeconds: '',
  reverseSignalConfirmTicks: '',
  reverseSignalMaxTriggersPerWindow: '',
  reverseSignalWindowSeconds: '',
  reverseSignalMinFavorablePnl: '',
  atrTimeframe: 'inherit',
  stopLossMode: 'inherit',
  takeProfitMode: 'inherit',
  stopLossOffset: '',
  takeProfitOffset: '',
  stopLossPrice: '',
  takeProfitPrice: '',
  trailingEnabled: false,
  trailingOffset: '',
  breakEvenEnabled: false,
  breakEvenTriggerR: '',
  partial1R: '',
  partial1Fraction: '',
  partial2R: '',
  partial2Fraction: ''
};

const EXIT_MODE_LABEL: Record<string, string> = {
  fixed_rr: '固定 RR',
  atr: 'ATR',
  trail_atr: '追踪 ATR',
  strategy_exit: '策略信号退出'
};

const STOP_MODE_LABEL: Record<string, string> = {
  fixed_price: '固定价格',
  offset: '偏移',
  atr: 'ATR',
  inherit: '继承模板'
};

const TP_MODE_LABEL: Record<string, string> = {
  fixed_price: '固定价格',
  offset: '偏移',
  rr: 'RR',
  partial: '分批',
  atr: 'ATR',
  inherit: '继承模板'
};

const ATR_TIMEFRAME_OPTIONS = ['1m', '3m', '5m', '15m', '30m', '1h', '4h', '1d'];

function toNumberOrNull(value: string): number | null {
  const text = value.trim();
  if (!text) {
    return null;
  }
  const numeric = Number(text);
  if (!Number.isFinite(numeric)) {
    return null;
  }
  return numeric;
}

function toNumericValue(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const numeric = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(numeric)) {
    return null;
  }
  return numeric;
}

function fractionRatioToPercentText(value: unknown): string {
  if (value === null || value === undefined || value === '') {
    return '';
  }
  const numeric = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(numeric)) {
    return '';
  }
  return String(numeric <= 1 ? numeric * 100 : numeric);
}

function percentTextToFractionRatio(value: string): number | null {
  const numeric = toNumberOrNull(value);
  if (numeric === null) {
    return null;
  }
  return numeric > 1 ? numeric / 100 : numeric;
}

function toText(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function toBool(value: unknown): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return value !== 0;
  }
  if (typeof value === 'string') {
    const lowered = value.trim().toLowerCase();
    return lowered === 'true' || lowered === '1' || lowered === 'yes';
  }
  return false;
}

function parseTemplateForm(form: TemplateFormState): ExitTemplateInput {
  return {
    id: form.id || undefined,
    name: form.name.trim(),
    description: form.description.trim() || null,
    enabled: form.enabled,
    exit_mode: form.exitMode,
    atr_timeframe: form.atrTimeframe || '5m',
    stop_loss_mode: form.stopLossMode,
    take_profit_mode: form.takeProfitMode,
    stop_loss_price: toNumberOrNull(form.stopLossPrice),
    take_profit_price: toNumberOrNull(form.takeProfitPrice),
    stop_loss_offset: toNumberOrNull(form.stopLossOffset),
    take_profit_offset: toNumberOrNull(form.takeProfitOffset),
    trailing_enabled: form.trailingEnabled,
    trailing_offset: toNumberOrNull(form.trailingOffset),
    break_even_enabled: form.breakEvenEnabled,
    break_even_trigger_r: toNumberOrNull(form.breakEvenTriggerR),
    partial_take_profits: [
      { mode: 'partial', r: toNumberOrNull(form.partial1R), fraction: percentTextToFractionRatio(form.partial1Fraction) },
      { mode: 'partial', r: toNumberOrNull(form.partial2R), fraction: percentTextToFractionRatio(form.partial2Fraction) }
    ].filter((item) => item.r !== null || item.fraction !== null)
  };
}

function formatAtrTimeframe(value: unknown): string {
  const text = toText(value).trim();
  return text || '5m';
}

function modeLabel(value: string | null | undefined, fallback = '-') {
  const key = (value ?? '').trim();
  if (!key) {
    return fallback;
  }
  return EXIT_MODE_LABEL[key] ?? key;
}

function stopModeLabel(value: string | null | undefined) {
  const key = (value ?? '').trim();
  if (!key) {
    return '-';
  }
  return STOP_MODE_LABEL[key] ?? key;
}

function tpModeLabel(value: string | null | undefined) {
  const key = (value ?? '').trim();
  if (!key) {
    return '-';
  }
  return TP_MODE_LABEL[key] ?? key;
}

function hasValue(value: unknown): boolean {
  if (value === null || value === undefined) {
    return false;
  }
  if (typeof value === 'string') {
    return value.trim() !== '';
  }
  return true;
}

function normalizeComparableValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  return String(value).trim();
}

function boolText(value: unknown): string {
  return toBool(value) ? '启用' : '禁用';
}

function formatPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '-';
  }
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function parseTimestamp(input: string | null | undefined): Date | null {
  const text = (input ?? '').trim();
  if (!text) {
    return null;
  }
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date;
}

function isTodayTimestamp(input: string | null | undefined): boolean {
  const date = parseTimestamp(input);
  if (!date) {
    return false;
  }
  const now = new Date();
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

function looksLikeExitOrder(order: {
  source?: string | null;
  notes?: string | null;
  ruleId?: string | null;
  raw?: Record<string, unknown>;
}): boolean {
  const raw = order.raw ?? {};
  const metadata = (raw.metadata ?? {}) as Record<string, unknown>;
  const actionToken = toText(raw.action ?? metadata.action).toLowerCase();
  const noteToken = toText(order.notes).toLowerCase();
  const sourceToken = toText(order.source).toLowerCase();
  const ruleToken = toText(order.ruleId).toLowerCase();

  if (toBool(raw.close_position) || toBool(raw.reduce_only) || toBool(metadata.close_position) || toBool(metadata.reduce_only)) {
    return true;
  }
  if (actionToken.includes('close') || actionToken.includes('flatten') || actionToken.includes('reduce') || actionToken.includes('exit')) {
    return true;
  }
  if (noteToken.includes('strategy_exit') || noteToken.includes('risk') || noteToken.includes('tp') || noteToken.includes('sl')) {
    return true;
  }
  if (sourceToken.includes('risk') || sourceToken.includes('exit')) {
    return true;
  }
  if (ruleToken.includes('strategy_exit') || ruleToken.includes('target:') || ruleToken.includes('intent:')) {
    return true;
  }
  return false;
}

function extractOrderStrategy(order: CloseOrderRow): string | null {
  const details = (order.details ?? {}) as Record<string, unknown>;
  const values = [
    order.strategy,
    details.strategy_name,
    details.strategy,
    details.strategy_id,
    details.owner_strategy,
  ];
  for (const value of values) {
    const text = toText(value).trim();
    if (text) {
      return text;
    }
  }
  return null;
}

function extractOrderReason(order: CloseOrderRow): string | null {
  const details = (order.details ?? {}) as Record<string, unknown>;
  const values = [
    order.reason,
    details.exit_reason,
    details.reason,
    details.trigger_reason,
    details.intent,
    details.action,
    order.action,
  ];
  for (const value of values) {
    const text = toText(value).trim();
    if (text) {
      return text;
    }
  }
  return null;
}

function toCloseOrderRow(item: ExitOrderRow): CloseOrderRow {
  return {
    ...item,
    strategy: null,
    reason: toText(item.action) || null,
    details: null
  };
}

function mergeOrders(primary: CloseOrderRow[], fallback: CloseOrderRow[]): CloseOrderRow[] {
  const merged = [...primary, ...fallback];
  const dedup = new Map<string, CloseOrderRow>();
  for (const item of merged) {
    const key = `${toText(item.order_id)}|${toText(item.symbol)}|${toText(item.timestamp)}|${toText(item.action)}`;
    if (!dedup.has(key)) {
      dedup.set(key, item);
    }
  }
  return Array.from(dedup.values()).sort((a, b) => toText(b.timestamp).localeCompare(toText(a.timestamp)));
}

function resolveTemplateSettings(template: ExitTemplateRecord | null | undefined): Record<string, unknown> {
  return (template?.settings ?? {}) as Record<string, unknown>;
}

function resolveStops(
  item: ExitSymbolSummaryItem,
  template: ExitTemplateRecord | null | undefined
): { stopLoss: number | null; takeProfit: number | null; stopMode: string; takeMode: string } {
  const runtime = item.runtime;
  const settings = item.settings;
  const templateSettings = resolveTemplateSettings(template);
  const rawStopMode = toText(settings.stop_loss_mode);
  const rawTakeMode = toText(settings.take_profit_mode);
  const stopMode =
    rawStopMode === 'inherit' || !rawStopMode
      ? toText(templateSettings.stop_loss_mode || 'offset')
      : rawStopMode;
  const takeMode =
    rawTakeMode === 'inherit' || !rawTakeMode
      ? toText(templateSettings.take_profit_mode || 'rr')
      : rawTakeMode;

  if (settings.enabled === false) {
    return { stopLoss: null, takeProfit: null, stopMode, takeMode };
  }

  const positionQty = Number(runtime.position_qty ?? 0) || 0;
  const direction = positionQty > 0 ? 1 : positionQty < 0 ? -1 : 1;
  const basePrice = Number(runtime.avg_cost ?? runtime.market_price ?? 0) || null;
  const atrValue = Number(runtime.atr_value ?? runtime.daily_atr ?? 0) || null;

  const stopOffsetSource =
    rawStopMode === 'inherit' || !rawStopMode ? templateSettings.stop_loss_offset : settings.stop_loss_offset;
  const takeOffsetSource =
    rawTakeMode === 'inherit' || !rawTakeMode ? templateSettings.take_profit_offset : settings.take_profit_offset;
  const stopOffset = Number(stopOffsetSource ?? NaN);
  const takeOffset = Number(takeOffsetSource ?? NaN);
  const stopDistance = Number.isFinite(stopOffset) ? Math.abs(stopOffset) : NaN;
  const takeDistance = Number.isFinite(takeOffset) ? Math.abs(takeOffset) : NaN;
  const exitMode = toText(settings.exit_mode || templateSettings.exit_mode || settings.rule_type || 'strategy_exit');
  const usesAtrForStop = stopMode === 'atr';
  const usesAtrForTake = takeMode === 'atr';
  const marketPrice = Number(runtime.market_price ?? runtime.avg_cost ?? 0) || null;

  const stopLossPriceSource =
    stopMode === 'fixed_price'
      ? rawStopMode === 'inherit' || !rawStopMode
        ? templateSettings.stop_loss_price
        : settings.stop_loss_price
      : null;
  let stopLoss: number | null = toNumericValue(stopLossPriceSource);
  if (stopLoss === null && basePrice !== null) {
    if (exitMode === 'trail_atr' && atrValue !== null && positionQty !== 0) {
      const multiplier = Number.isFinite(stopDistance) ? stopDistance : 1;
      const threshold = atrValue * multiplier;
      const anchorPrice =
        marketPrice !== null ? (direction > 0 ? Math.max(marketPrice, basePrice) : Math.min(marketPrice, basePrice)) : basePrice;
      const entryStop = basePrice - direction * threshold;
      const trailingStop = anchorPrice - direction * threshold;
      stopLoss = direction > 0 ? Math.max(entryStop, trailingStop) : Math.min(entryStop, trailingStop);
    } else if (usesAtrForStop && atrValue !== null) {
      const multiplier = Number.isFinite(stopDistance) ? stopDistance : 1;
      stopLoss = basePrice - direction * atrValue * multiplier;
    } else if (!usesAtrForStop && Number.isFinite(stopDistance)) {
      stopLoss = basePrice - direction * stopDistance;
    } else if ((exitMode === 'fixed_rr' || exitMode === 'atr' || exitMode === 'trail_atr') && atrValue !== null) {
      stopLoss = basePrice - direction * atrValue;
    } else if (positionQty !== 0) {
      const fallbackRisk = Math.max(Math.abs(basePrice) * 0.001, 0.25);
      stopLoss = basePrice - direction * fallbackRisk;
    }
  }

  const takeProfitPriceSource =
    takeMode === 'fixed_price'
      ? rawTakeMode === 'inherit' || !rawTakeMode
        ? templateSettings.take_profit_price
        : settings.take_profit_price
      : null;
  let takeProfit: number | null = toNumericValue(takeProfitPriceSource);
  if (takeProfit === null && basePrice !== null) {
    if (exitMode === 'trail_atr' && usesAtrForTake && atrValue !== null && positionQty !== 0) {
      const multiplier = Number.isFinite(takeDistance) ? takeDistance : 1;
      const threshold = atrValue * multiplier;
      const anchorPrice =
        marketPrice !== null ? (direction > 0 ? Math.max(marketPrice, basePrice) : Math.min(marketPrice, basePrice)) : basePrice;
      takeProfit = anchorPrice + direction * threshold;
    } else if (usesAtrForTake && atrValue !== null) {
      const multiplier = Number.isFinite(takeDistance) ? takeDistance : 1;
      takeProfit = basePrice + direction * atrValue * multiplier;
    } else if (!usesAtrForTake && takeMode === 'rr' && stopLoss !== null) {
      const riskUnit = Math.abs(basePrice - stopLoss);
      const rr = Number.isFinite(takeDistance) ? takeDistance : 2;
      takeProfit = basePrice + direction * riskUnit * rr;
    } else if (!usesAtrForTake && (takeMode === 'partial' || takeMode === 'rr') && stopLoss !== null) {
      const riskUnit = Math.abs(basePrice - stopLoss);
      takeProfit = basePrice + direction * riskUnit * 1.5;
    } else if (!usesAtrForTake && Number.isFinite(takeDistance)) {
      takeProfit = basePrice + direction * takeDistance;
    }
  }

  return { stopLoss, takeProfit, stopMode, takeMode };
}

type ExitRuleSnapshot = {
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
  exit_cooldown_seconds?: number | null;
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
};

type ActionIconType = 'edit' | 'settings' | 'apply' | 'delete';

type AssetFieldSpec = {
  label: string;
  defaultValue: string;
  range: string;
};

const ASSET_FIELD_SPECS: Record<string, AssetFieldSpec> = {
  positionMaxNet: {
    label: '最大净仓',
    defaultValue: '空(不限制)',
    range: '>= 0'
  },
  positionMaxLong: {
    label: '最大多仓',
    defaultValue: '空(不限制)',
    range: '>= 0'
  },
  positionMaxShort: {
    label: '最大空仓',
    defaultValue: '空(不限制)',
    range: '>= 0'
  },
  maxUnrealizedLoss: {
    label: '最大浮亏金额',
    defaultValue: '空(不限制)',
    range: '>= 0'
  },
  maxLossHoldMinutes: {
    label: '最大浮亏保持时间(分钟)',
    defaultValue: '空(不限制)',
    range: '>= 0'
  },
  exitCooldownSeconds: {
    label: '退出冷却秒数',
    defaultValue: '0',
    range: '0 ~ 86400'
  },
  reverseSignalMinHoldSeconds: {
    label: '最短持仓秒数',
    defaultValue: '180',
    range: '0 ~ 86400'
  },
  reverseSignalCooldownSeconds: {
    label: '反向冷却秒数',
    defaultValue: '180',
    range: '0 ~ 86400'
  },
  reverseSignalConfirmTicks: {
    label: '确认信号次数',
    defaultValue: '2',
    range: '1 ~ 20（整数）'
  },
  reverseSignalMaxTriggersPerWindow: {
    label: '窗口最大触发次数',
    defaultValue: '3',
    range: '1 ~ 100（整数）'
  },
  reverseSignalWindowSeconds: {
    label: '统计窗口秒数',
    defaultValue: '900',
    range: '1 ~ 86400'
  },
  reverseSignalMinFavorablePnl: {
    label: '最小正收益(货币)',
    defaultValue: '12',
    range: '0 ~ 1000000'
  },
  stopLossOffset: {
    label: 'SL 偏移/ATR倍数',
    defaultValue: '模板继承',
    range: '>= 0'
  },
  takeProfitOffset: {
    label: 'TP 偏移/RR/ATR倍数',
    defaultValue: '模板继承',
    range: '>= 0'
  },
  stopLossPrice: {
    label: 'SL 固定价格',
    defaultValue: '模板继承',
    range: '> 0'
  },
  takeProfitPrice: {
    label: 'TP 固定价格',
    defaultValue: '模板继承',
    range: '> 0'
  },
  trailingOffset: {
    label: 'Trailing Offset',
    defaultValue: '模板继承',
    range: '>= 0'
  },
  breakEvenTriggerR: {
    label: '保本触发 R',
    defaultValue: '模板继承',
    range: '>= 0'
  },
  partial1R: {
    label: '分批1: R',
    defaultValue: '空',
    range: '> 0'
  },
  partial1Fraction: {
    label: '分批1: 比例',
    defaultValue: '空',
    range: '0 ~ 100(%)'
  },
  partial2R: {
    label: '分批2: R',
    defaultValue: '空',
    range: '> 0'
  },
  partial2Fraction: {
    label: '分批2: 比例',
    defaultValue: '空',
    range: '0 ~ 100(%)'
  }
};

function withAssetFieldHint(
  field: keyof typeof ASSET_FIELD_SPECS,
  fallbackPlaceholder: string
): string {
  const spec = ASSET_FIELD_SPECS[field];
  if (!spec) {
    return fallbackPlaceholder;
  }
  return `${spec.label}（默认: ${spec.defaultValue}，范围: ${spec.range}）`;
}

function validateAssetForm(form: AssetFormState): string | null {
  const nonNegativeFields: AssetNumericField[] = [
    'positionMaxNet',
    'positionMaxLong',
    'positionMaxShort',
    'maxUnrealizedLoss',
    'maxLossHoldMinutes',
    'exitCooldownSeconds',
    'reverseSignalMinHoldSeconds',
    'reverseSignalCooldownSeconds',
    'reverseSignalMinFavorablePnl',
    'stopLossOffset',
    'takeProfitOffset',
    'trailingOffset',
    'breakEvenTriggerR'
  ];
  for (const key of nonNegativeFields) {
    const value = toNumberOrNull(form[key]);
    if (value !== null && value < 0) {
      return `${ASSET_FIELD_SPECS[key]?.label ?? key} 必须 >= 0`;
    }
  }

  const positiveFields: AssetNumericField[] = ['stopLossPrice', 'takeProfitPrice'];
  for (const key of positiveFields) {
    const value = toNumberOrNull(form[key]);
    if (value !== null && value <= 0) {
      return `${ASSET_FIELD_SPECS[key]?.label ?? key} 必须 > 0`;
    }
  }

  const confirmTicks = toNumberOrNull(form.reverseSignalConfirmTicks);
  if (
    confirmTicks !== null &&
    (!Number.isInteger(confirmTicks) || confirmTicks < 1 || confirmTicks > 20)
  ) {
    return '确认信号次数必须是 1~20 的整数';
  }

  const maxTriggers = toNumberOrNull(form.reverseSignalMaxTriggersPerWindow);
  if (
    maxTriggers !== null &&
    (!Number.isInteger(maxTriggers) || maxTriggers < 1 || maxTriggers > 100)
  ) {
    return '窗口最大触发次数必须是 1~100 的整数';
  }

  const windowSeconds = toNumberOrNull(form.reverseSignalWindowSeconds);
  if (windowSeconds !== null && (windowSeconds <= 0 || windowSeconds > 86400)) {
    return '统计窗口秒数必须在 1~86400 之间';
  }

  const partialFractions = [toNumberOrNull(form.partial1Fraction), toNumberOrNull(form.partial2Fraction)];
  for (const value of partialFractions) {
    if (value !== null && (value < 0 || value > 100)) {
      return '分批比例必须在 0~100 之间';
    }
  }

  const partialRs = [toNumberOrNull(form.partial1R), toNumberOrNull(form.partial2R)];
  for (const value of partialRs) {
    if (value !== null && value <= 0) {
      return '分批 R 必须 > 0';
    }
  }

  return null;
}

function ActionIcon({ type }: { type: ActionIconType }) {
  if (type === 'edit') {
    return (
      <svg viewBox="0 0 16 16" className={styles.iconGlyph} aria-hidden="true">
        <path d="M11.8 1.8a1.5 1.5 0 0 1 2.1 2.1L6.2 11.6l-3.2.8.8-3.2 7.9-7.4zM10.7 2.9l2.4 2.4" />
      </svg>
    );
  }
  if (type === 'settings') {
    return (
      <svg viewBox="0 0 16 16" className={styles.iconGlyph} aria-hidden="true">
        <path d="M8 2.3l1 .2.5 1 1.1.3.9-.6 1 .6-.1 1.1.7.9-.5 1 .5 1-.7.9.1 1.1-1 .6-.9-.6-1.1.3-.5 1-1 .2-1-.2-.5-1-1.1-.3-.9.6-1-.6.1-1.1-.7-.9.5-1-.5-1 .7-.9-.1-1.1 1-.6.9.6 1.1-.3.5-1 1-.2z" />
        <circle cx="8" cy="8" r="2.1" />
      </svg>
    );
  }
  if (type === 'apply') {
    return (
      <svg viewBox="0 0 16 16" className={styles.iconGlyph} aria-hidden="true">
        <path d="M3.2 8.4l3.1 3.1 6.5-6.6" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" className={styles.iconGlyph} aria-hidden="true">
      <path d="M2.5 4.5h11M6.2 4.5v-1a1 1 0 0 1 1-1h1.6a1 1 0 0 1 1 1v1M5.2 6.2v6.1M8 6.2v6.1M10.8 6.2v6.1M4.3 13.3h7.4a1 1 0 0 0 1-1V4.5H3.3v7.8a1 1 0 0 0 1 1z" />
    </svg>
  );
}

function ExitEnginePage() {
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token);
  const location = useLocation();
  const navigate = useNavigate();
  const [summary, setSummary] = useState<ExitEngineSummaryResponse>(DEFAULT_SUMMARY);
  const [templates, setTemplates] = useState<ExitTemplateRecord[]>([]);
  const [historicalExitOrders, setHistoricalExitOrders] = useState<CloseOrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [savingAsset, setSavingAsset] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [migrationCompleted, setMigrationCompleted] = useState(false);
  const [migrationCompletedAt, setMigrationCompletedAt] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [templateForm, setTemplateForm] = useState<TemplateFormState>(EMPTY_TEMPLATE_FORM);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [assetForm, setAssetForm] = useState<AssetFormState>(EMPTY_ASSET_FORM);
  const [assetEditingRuleId, setAssetEditingRuleId] = useState('');
  const [assetSettingsModalOpen, setAssetSettingsModalOpen] = useState(false);
  const [riskSpecSummary, setRiskSpecSummary] = useState<RiskSpecSummaryResponse | null>(null);
  const [assetSaveFeedback, setAssetSaveFeedback] = useState<{
    variant: 'success' | 'error';
    message: string;
  } | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<CloseOrderRow | null>(null);
  const templateModalDismiss = useTopModalDismiss(templateModalOpen, () => setTemplateModalOpen(false));
  const assetSettingsModalDismiss = useTopModalDismiss(assetSettingsModalOpen, () => setAssetSettingsModalOpen(false));
  const selectedOrderModalDismiss = useTopModalDismiss(Boolean(selectedOrder), () => setSelectedOrder(null));
  const assetTemplateSeedRef = useRef<string>('');
  const autoOpenSymbolRef = useRef<string | null>(null);

  const templateMap = useMemo(() => {
    const map = new Map<string, ExitTemplateRecord>();
    for (const item of templates) {
      map.set(String(item.id), item);
    }
    return map;
  }, [templates]);

  useEffect(() => {
    setTemplateForm((prev) => {
      let changed = false;
      const next = { ...prev };
      if (prev.exitMode === 'fixed_rr') {
        if (next.takeProfitMode !== 'rr') {
          next.takeProfitMode = 'rr';
          changed = true;
        }
        if (!['offset', 'fixed_price'].includes(next.stopLossMode)) {
          next.stopLossMode = 'offset';
          changed = true;
        }
      }
      if (prev.exitMode === 'atr' || prev.exitMode === 'trail_atr') {
        if (next.stopLossMode !== 'atr') {
          next.stopLossMode = 'atr';
          changed = true;
        }
        if (next.takeProfitMode !== 'atr') {
          next.takeProfitMode = 'atr';
          changed = true;
        }
      }
      if (prev.exitMode === 'trail_atr' && next.trailingEnabled !== true) {
        next.trailingEnabled = true;
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [templateForm.exitMode]);

  useEffect(() => {
    if (!token) {
      setRiskSpecSummary(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const summary = await fetchRiskSpecSummary(token);
        if (!cancelled) {
          setRiskSpecSummary(summary);
        }
      } catch {
        if (!cancelled) {
          setRiskSpecSummary(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const fetchHistoricalCloseOrders = useCallback(async (): Promise<CloseOrderRow[]> => {
    if (!token) {
      return [];
    }
    const ordersResult = await listOrders(token, { pageSize: HISTORICAL_EXIT_ORDER_PAGE_SIZE });
    const rows = ordersResult.items
      .filter((order) => looksLikeExitOrder(order))
      .map((order) => {
        const raw = order.raw ?? {};
        const metadata = (raw.metadata ?? {}) as Record<string, unknown>;
        const action = toText(raw.action || metadata.action || metadata.intent || 'close_position') || 'close_position';
        const reason = toText(
          metadata.exit_reason ||
            metadata.reason ||
            metadata.trigger_reason ||
            metadata.intent ||
            metadata.action ||
            order.notes ||
            action
        );
        const strategy = toText(
          order.strategyName ||
            order.strategy ||
            metadata.strategy_name ||
            metadata.strategy ||
            metadata.strategy_id
        );
        return {
          timestamp: order.executedAt ?? order.updatedAt ?? order.createdAt ?? '',
          symbol: order.symbol,
          rule_id: order.ruleId ?? null,
          action,
          quantity: order.quantity,
          order_id: order.id,
          status: order.status,
          pnl: order.pnl ?? order.realizedPnl ?? null,
          commission: order.commission ?? null,
          strategy: strategy || null,
          reason: reason || null,
          details: {
            ...raw,
            metadata,
            raw_status: order.rawStatus ?? null,
            source: order.source,
            notes: order.notes ?? null
          }
        } as CloseOrderRow;
      });
    return mergeOrders([], rows).slice(0, HISTORICAL_EXIT_ORDER_PAGE_SIZE);
  }, [token]);

  const refreshMigrationStatus = useCallback(async () => {
    if (!token) {
      return;
    }
    const migration = await fetchExitEngineMigrationStatus(token);
    setMigrationCompleted(Boolean(migration.completed));
    setMigrationCompletedAt(migration.completed_at ?? null);
  }, [token]);

  const refreshAll = useCallback(
    async ({ withLoading = true }: { withLoading?: boolean } = {}) => {
      if (!token) {
        return;
      }
      if (withLoading) {
        setLoading(true);
      }
      setError(null);
      try {
        const [summaryData, templateData, closeOrders] = await Promise.all([
          fetchExitEngineSummary(token, { limit: 200 }),
          fetchExitTemplates(token),
          fetchHistoricalCloseOrders()
        ]);

        setSummary(summaryData);
        setTemplates(templateData);
        setHistoricalExitOrders(closeOrders);
      } catch (err) {
        setError(err instanceof Error ? err.message : '加载 Exit Engine 数据失败');
      } finally {
        if (withLoading) {
          setLoading(false);
        }
      }
    },
    [token, fetchHistoricalCloseOrders]
  );

  useEffect(() => {
    void (async () => {
      try {
        await Promise.all([refreshAll({ withLoading: true }), refreshMigrationStatus()]);
      } catch (_error) {
        return;
      }
    })();
  }, [refreshAll, refreshMigrationStatus]);

  useEffect(() => {
    if (!token) {
      return;
    }
    let handle: WebSocketSubscription | null = null;
    handle = subscribeWebSocket({
      name: 'ws',
      tokenProvider: () => token,
      onOpen: () => {
        setWsConnected(true);
        handle?.send({ action: 'subscribe', topics: ['risk.exit.summary'] });
      },
      onMessage: (raw) => {
        try {
          const envelope = JSON.parse(raw) as { type?: string; event?: string; payload?: unknown };
          if (envelope.type === 'event' && envelope.event === 'risk.exit.summary' && envelope.payload) {
            const payload = envelope.payload as ExitEngineSummaryResponse;
            setSummary(payload);
            return;
          }
        } catch (_error) {
          return;
        }
      },
      onClose: (event) => {
        setWsConnected(false);
        if (isAuthenticationFailureCloseEvent(event)) {
          return;
        }
      },
      onError: () => {
        setWsConnected(false);
      }
    });
    return () => {
      handle?.dispose();
    };
  }, [refreshAll, token]);

  const summaryCloseOrders = useMemo(
    () => (summary.orders ?? []).map((item) => toCloseOrderRow(item)),
    [summary.orders]
  );
  const mergedOrders = useMemo(
    () => mergeOrders(summaryCloseOrders, historicalExitOrders),
    [summaryCloseOrders, historicalExitOrders]
  );
  const todayOrders = useMemo(
    () => mergedOrders.filter((item) => isTodayTimestamp(item.timestamp)),
    [mergedOrders]
  );
  const todayLogs = useMemo(
    () => summary.logs.filter((item) => isTodayTimestamp(item.timestamp)),
    [summary.logs]
  );
  const todayIntents = useMemo(
    () => summary.intents.filter((item) => isTodayTimestamp(item.timestamp)),
    [summary.intents]
  );

  const aggregate = useMemo(() => {
    const statsTotals = summary.items.reduce(
      (acc, item) => {
        acc.strategySignals += Number(item.stats.strategy_signals_processed ?? 0);
        acc.exitUpdates += Number(item.stats.exit_price_updates ?? 0);
        acc.triggered += Number(item.stats.triggered_orders ?? 0);
        acc.intercepted += Number(item.stats.intercepted_orders ?? 0);
        acc.blocked += Number(item.stats.blocked_orders ?? 0);
        return acc;
      },
      { strategySignals: 0, exitUpdates: 0, triggered: 0, intercepted: 0, blocked: 0 }
    );

    const fromIntents = todayIntents.length;
    const fromIntentLogs = todayLogs.filter((item) =>
      toText(item.event).toLowerCase().includes('strategy.intent')
    ).length;
    const fromExitUpdates = todayLogs.filter((item) => {
      const token = toText(item.event).toLowerCase();
      return token.includes('update') || token.includes('price') || token.includes('settings');
    }).length;
    const fromTriggered = todayOrders.length;
    const fromIntercepted = todayLogs.filter((item) =>
      toText(item.event).toLowerCase().includes('intercept')
    ).length;
    const fromBlocked = todayLogs.filter((item) => {
      const token = toText(item.event).toLowerCase();
      return token.includes('block') || token.includes('reject') || token.includes('ignored');
    }).length;
    const fromConfiguredLevels = summary.items.filter((item) => {
      const s = item.settings;
      return (
        s.stop_loss_price != null ||
        s.take_profit_price != null ||
        s.stop_loss_offset != null ||
        s.take_profit_offset != null
      );
    }).length;

    return {
      strategySignals: Math.max(
        fromIntents,
        fromIntentLogs,
        fromTriggered,
        statsTotals.strategySignals
      ),
      exitUpdates: Math.max(fromExitUpdates, fromConfiguredLevels, statsTotals.exitUpdates),
      triggeredOrders: Math.max(fromTriggered, statsTotals.triggered),
      interceptedOrders: Math.max(fromIntercepted, statsTotals.intercepted),
      blockedOrders: Math.max(fromBlocked, statsTotals.blocked)
    };
  }, [summary.items, todayIntents.length, todayLogs, todayOrders.length]);

  const intentsBySymbol = useMemo(() => {
    const map = new Map<string, { strategies: string[]; action: string | null }>();
    for (const intent of summary.intents ?? []) {
      const symbol = (intent.symbol ?? '').toUpperCase();
      if (!symbol) {
        continue;
      }
      const strategy = toText(intent.strategy_id);
      const current = map.get(symbol) ?? { strategies: [], action: null };
      if (strategy && !current.strategies.includes(strategy)) {
        current.strategies.push(strategy);
      }
      if (!current.action && intent.action) {
        current.action = intent.action;
      }
      map.set(symbol, current);
    }
    return map;
  }, [summary.intents]);

  const runtimeCards = useMemo(() => {
    return summary.items.map((item) => {
      const templateId = toText(item.settings.template_id);
      const template = templateMap.get(templateId);
      const resolved = resolveStops(item, template);
      const source = intentsBySymbol.get(item.symbol);
      return {
        symbol: item.symbol,
        templateId,
        templateName: template?.name ?? '-',
        exitMode: modeLabel(toText(item.settings.exit_mode || template?.settings.exit_mode || item.settings.rule_type || 'strategy_exit')),
        positionQty: item.runtime.position_qty ?? 0,
        marketPrice: item.runtime.market_price ?? null,
        atr: Number.isFinite(Number(item.runtime.atr_value ?? item.runtime.daily_atr))
          ? Number(item.runtime.atr_value ?? item.runtime.daily_atr)
          : null,
        atrTimeframe: formatAtrTimeframe(item.runtime.atr_timeframe ?? item.settings.atr_timeframe),
        stopLoss: item.runtime.stop_loss_price ?? resolved.stopLoss,
        takeProfit: item.runtime.take_profit_price ?? resolved.takeProfit,
        stopMode: stopModeLabel(resolved.stopMode),
        takeMode: tpModeLabel(resolved.takeMode),
        signalSource: source?.strategies.length ? source.strategies.join(', ') : '无'
      };
    });
  }, [summary.items, templateMap, intentsBySymbol]);

  const appliedRules = useMemo(() => {
    const rows: Array<{
      symbol: string;
      runtimeItem: ExitSymbolSummaryItem;
      rule: ExitRuleSnapshot;
    }> = [];
    for (const item of summary.items) {
      const rules = Array.isArray(item.settings.rules)
        ? (item.settings.rules as ExitRuleSnapshot[])
        : [];
      if (rules.length > 0) {
        for (const rule of rules) {
          rows.push({ symbol: item.symbol, runtimeItem: item, rule });
        }
        continue;
      }
      if (item.settings.rule_id) {
        rows.push({
          symbol: item.symbol,
          runtimeItem: item,
            rule: {
              rule_id: item.settings.rule_id,
              enabled: item.settings.enabled,
              position_limit: item.settings.position_limit,
              loss_limit: item.settings.loss_limit,
              max_time_span: item.settings.max_time_span,
              stop_loss_price: item.settings.stop_loss_price,
            take_profit_price: item.settings.take_profit_price,
            stop_loss_offset: item.settings.stop_loss_offset,
            take_profit_offset: item.settings.take_profit_offset,
            rule_type: item.settings.rule_type,
            exit_mode: item.settings.exit_mode,
            template_id: item.settings.template_id,
            stop_loss_mode: item.settings.stop_loss_mode,
            take_profit_mode: item.settings.take_profit_mode,
            trailing_enabled: item.settings.trailing_enabled,
            trailing_offset: item.settings.trailing_offset,
            break_even_enabled: item.settings.break_even_enabled,
            break_even_trigger_r: item.settings.break_even_trigger_r,
            partial_take_profits: item.settings.partial_take_profits
          }
        });
      }
    }
    rows.sort((a, b) => Number(Boolean(b.rule.enabled)) - Number(Boolean(a.rule.enabled)));
    return rows;
  }, [summary.items]);

  const formatRuleOverrides = useCallback(
    (rule: ExitRuleSnapshot, template: ExitTemplateRecord | null | undefined): string => {
      if (!template) {
        return '';
      }
      const templateSettings = resolveTemplateSettings(template);
      const ruleStopMode = toText(rule.stop_loss_mode).trim().toLowerCase();
      const ruleTakeMode = toText(rule.take_profit_mode).trim().toLowerCase();
      const stopModeInherited = !ruleStopMode || ruleStopMode === 'inherit';
      const takeModeInherited = !ruleTakeMode || ruleTakeMode === 'inherit';
      const chunks: string[] = [];
      const append = (
        label: string,
        ruleValue: unknown,
        templateValue: unknown,
        formatter?: (value: unknown) => string,
        options?: { skipInherit?: boolean }
      ) => {
        if (!hasValue(ruleValue)) {
          return;
        }
        if (
          options?.skipInherit &&
          typeof ruleValue === 'string' &&
          ruleValue.trim().toLowerCase() === 'inherit'
        ) {
          return;
        }
        if (normalizeComparableValue(ruleValue) === normalizeComparableValue(templateValue)) {
          return;
        }
        const valueText = formatter ? formatter(ruleValue) : toText(ruleValue);
        if (!valueText.trim()) {
          return;
        }
        chunks.push(`${label}: ${valueText}`);
      };
      append('退出模式', rule.exit_mode, templateSettings.exit_mode, (value) => modeLabel(toText(value)));

      append(
        'SL 模式',
        rule.stop_loss_mode,
        templateSettings.stop_loss_mode,
        (value) => stopModeLabel(toText(value)),
        { skipInherit: true }
      );
      append(
        'TP 模式',
        rule.take_profit_mode,
        templateSettings.take_profit_mode,
        (value) => tpModeLabel(toText(value)),
        { skipInherit: true }
      );
      if (!stopModeInherited) {
        append('SL 固定价', rule.stop_loss_price, templateSettings.stop_loss_price);
        append('SL 偏移', rule.stop_loss_offset, templateSettings.stop_loss_offset);
      }
      if (!takeModeInherited) {
        append('TP 固定价', rule.take_profit_price, templateSettings.take_profit_price);
        append('TP 偏移', rule.take_profit_offset, templateSettings.take_profit_offset);
      }

      append('追踪止损', rule.trailing_enabled, templateSettings.trailing_enabled, boolText);
      append('追踪偏移', rule.trailing_offset, templateSettings.trailing_offset);
      append('保本触发', rule.break_even_enabled, templateSettings.break_even_enabled, boolText);
      append('保本触发R', rule.break_even_trigger_r, templateSettings.break_even_trigger_r);

      const rulePartials = Array.isArray(rule.partial_take_profits) ? rule.partial_take_profits : [];
      const templatePartials = Array.isArray(templateSettings.partial_take_profits)
        ? (templateSettings.partial_take_profits as Array<{ r?: unknown; fraction?: unknown }>)
        : [];
      append('分批1 R', rulePartials[0]?.r, templatePartials[0]?.r);
      append(
        '分批1 比例',
        rulePartials[0]?.fraction,
        templatePartials[0]?.fraction,
        (value) => {
          const numeric = typeof value === 'number' ? value : Number(String(value).trim());
          if (!Number.isFinite(numeric)) {
            return toText(value);
          }
          return `${numeric <= 1 ? numeric * 100 : numeric}%`;
        }
      );
      append('分批2 R', rulePartials[1]?.r, templatePartials[1]?.r);
      append(
        '分批2 比例',
        rulePartials[1]?.fraction,
        templatePartials[1]?.fraction,
        (value) => {
          const numeric = typeof value === 'number' ? value : Number(String(value).trim());
          if (!Number.isFinite(numeric)) {
            return toText(value);
          }
          return `${numeric <= 1 ? numeric * 100 : numeric}%`;
        }
      );

      return chunks.join(', ');
    },
    []
  );

  const selectedRuntime = useMemo(
    () => summary.items.find((item) => item.symbol === assetForm.symbol) ?? null,
    [summary.items, assetForm.symbol]
  );

  const selectedTemplate = useMemo(
    () => templateMap.get(String(assetForm.templateId)) ?? null,
    [templateMap, assetForm.templateId]
  );
  const selectedTemplateSettings = useMemo(
    () => resolveTemplateSettings(selectedTemplate),
    [selectedTemplate]
  );
  const inheritedStopMode = toText(selectedTemplateSettings.stop_loss_mode || 'offset');
  const inheritedTakeMode = toText(selectedTemplateSettings.take_profit_mode || 'rr');
  const inheritedAtrTimeframe = formatAtrTimeframe(selectedTemplateSettings.atr_timeframe);
  const inheritedStopOffset = toText(selectedTemplateSettings.stop_loss_offset);
  const inheritedTakeOffset = toText(selectedTemplateSettings.take_profit_offset);
  const inheritedStopPrice = toText(selectedTemplateSettings.stop_loss_price);
  const inheritedTakePrice = toText(selectedTemplateSettings.take_profit_price);

  const applyTemplateDefaultsToAssetForm = useCallback(
    (form: AssetFormState, templateSettings: Record<string, unknown>): AssetFormState => {
      const templateTrailingEnabled = Boolean(templateSettings.trailing_enabled);
      const templateBreakEvenEnabled = Boolean(templateSettings.break_even_enabled);
      const templatePartials = Array.isArray(templateSettings.partial_take_profits)
        ? (templateSettings.partial_take_profits as Array<Record<string, unknown>>)
        : [];
      return {
        ...form,
        atrTimeframe: form.atrTimeframe === 'inherit' ? 'inherit' : (form.atrTimeframe.trim() || formatAtrTimeframe(templateSettings.atr_timeframe)),
        stopLossPrice: form.stopLossPrice.trim() || toText(templateSettings.stop_loss_price),
        takeProfitPrice: form.takeProfitPrice.trim() || toText(templateSettings.take_profit_price),
        stopLossOffset: form.stopLossOffset.trim() || toText(templateSettings.stop_loss_offset),
        takeProfitOffset: form.takeProfitOffset.trim() || toText(templateSettings.take_profit_offset),
        trailingEnabled: templateTrailingEnabled,
        trailingOffset: form.trailingOffset.trim() || toText(templateSettings.trailing_offset),
        breakEvenEnabled: templateBreakEvenEnabled,
        breakEvenTriggerR: form.breakEvenTriggerR.trim() || toText(templateSettings.break_even_trigger_r),
        partial1R: form.partial1R.trim() || toText(templatePartials[0]?.r),
        partial1Fraction: form.partial1Fraction.trim() || fractionRatioToPercentText(templatePartials[0]?.fraction),
        partial2R: form.partial2R.trim() || toText(templatePartials[1]?.r),
        partial2Fraction: form.partial2Fraction.trim() || fractionRatioToPercentText(templatePartials[1]?.fraction)
      };
    },
    []
  );

  const handleStopLossModeChange = useCallback(
    (mode: string) => {
      setAssetForm((prev) => {
        const next: AssetFormState = { ...prev, stopLossMode: mode };
        if (mode === 'inherit') {
          return next;
        }
        if (mode === 'fixed_price') {
          if (!next.stopLossPrice.trim() && inheritedStopMode === 'fixed_price' && inheritedStopPrice.trim()) {
            next.stopLossPrice = inheritedStopPrice;
          }
        } else if (!next.stopLossOffset.trim() && inheritedStopMode !== 'fixed_price' && inheritedStopOffset.trim()) {
          next.stopLossOffset = inheritedStopOffset;
        }
        return next;
      });
    },
    [inheritedStopMode, inheritedStopOffset, inheritedStopPrice]
  );

  const handleTakeProfitModeChange = useCallback(
    (mode: string) => {
      setAssetForm((prev) => {
        const next: AssetFormState = { ...prev, takeProfitMode: mode };
        if (mode === 'inherit') {
          return next;
        }
        if (mode === 'fixed_price') {
          if (!next.takeProfitPrice.trim() && inheritedTakeMode === 'fixed_price' && inheritedTakePrice.trim()) {
            next.takeProfitPrice = inheritedTakePrice;
          }
        } else if (!next.takeProfitOffset.trim() && inheritedTakeMode !== 'fixed_price' && inheritedTakeOffset.trim()) {
          next.takeProfitOffset = inheritedTakeOffset;
        }
        return next;
      });
    },
    [inheritedTakeMode, inheritedTakeOffset, inheritedTakePrice]
  );

  const preview = useMemo(() => {
    if (!selectedRuntime) {
      return { resolvedSl: null, resolvedTp: null, marketPrice: null, atr: null };
    }
    const template = selectedTemplate;
    const fallbackSettings = selectedTemplateSettings;

    const draft: ExitSymbolSummaryItem = {
      ...selectedRuntime,
      settings: {
        ...selectedRuntime.settings,
        template_id: assetForm.templateId || null,
        stop_loss_mode: assetForm.stopLossMode === 'inherit' ? toText(fallbackSettings.stop_loss_mode) : assetForm.stopLossMode,
        take_profit_mode: assetForm.takeProfitMode === 'inherit' ? toText(fallbackSettings.take_profit_mode) : assetForm.takeProfitMode,
        stop_loss_price: toNumberOrNull(assetForm.stopLossPrice),
        take_profit_price: toNumberOrNull(assetForm.takeProfitPrice),
        stop_loss_offset: toNumberOrNull(assetForm.stopLossOffset),
        take_profit_offset: toNumberOrNull(assetForm.takeProfitOffset)
      }
    };

    const resolved = resolveStops(draft, template);
    return {
      resolvedSl: resolved.stopLoss,
      resolvedTp: resolved.takeProfit,
      marketPrice: selectedRuntime.runtime.market_price ?? null,
      atr:
        Number.isFinite(Number(selectedRuntime.runtime.atr_value ?? selectedRuntime.runtime.daily_atr))
          ? Number(selectedRuntime.runtime.atr_value ?? selectedRuntime.runtime.daily_atr)
          : null
    };
  }, [assetForm, selectedRuntime, selectedTemplate, selectedTemplateSettings]);

  const templateIsAtrFamily =
    templateForm.exitMode === 'atr' || templateForm.exitMode === 'trail_atr';
  const templateForceTrailing = templateForm.exitMode === 'trail_atr';
  const templateStopByPrice = templateForm.stopLossMode === 'fixed_price';
  const templateTakeByPrice = templateForm.takeProfitMode === 'fixed_price';

  const loadTemplateForEdit = (item: ExitTemplateRecord) => {
    const settings = item.settings ?? {};
    const partials = Array.isArray(settings.partial_take_profits)
      ? (settings.partial_take_profits as Array<Record<string, unknown>>)
      : [];
    setTemplateForm({
      id: item.id,
      name: item.name,
      description: item.description ?? '',
      enabled: item.enabled,
      exitMode: toText(settings.exit_mode || 'fixed_rr'),
      atrTimeframe: formatAtrTimeframe(settings.atr_timeframe),
      stopLossMode: toText(settings.stop_loss_mode || 'offset'),
      takeProfitMode: toText(settings.take_profit_mode || 'rr'),
      stopLossPrice: toText(settings.stop_loss_price),
      takeProfitPrice: toText(settings.take_profit_price),
      stopLossOffset: toText(settings.stop_loss_offset),
      takeProfitOffset: toText(settings.take_profit_offset),
      trailingEnabled: Boolean(settings.trailing_enabled),
      trailingOffset: toText(settings.trailing_offset),
      breakEvenEnabled: Boolean(settings.break_even_enabled),
      breakEvenTriggerR: toText(settings.break_even_trigger_r),
      partial1R: toText(partials[0]?.r),
      partial1Fraction: fractionRatioToPercentText(partials[0]?.fraction),
      partial2R: toText(partials[1]?.r),
      partial2Fraction: fractionRatioToPercentText(partials[1]?.fraction)
    });
    setTemplateModalOpen(true);
  };

  const handleSaveTemplate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) {
      return;
    }
    if (!templateForm.name.trim()) {
      setError('模板名称不能为空');
      return;
    }
    setSavingTemplate(true);
    setError(null);
    try {
      await saveExitTemplate(token, parseTemplateForm(templateForm));
      setTemplateForm(EMPTY_TEMPLATE_FORM);
      setTemplateModalOpen(false);
      await refreshAll({ withLoading: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存模板失败');
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    if (!token) {
      return;
    }
    setError(null);
    try {
      await deleteExitTemplate(token, id);
      if (assetForm.templateId === id) {
        setAssetForm((prev) => ({ ...prev, templateId: '' }));
      }
      await refreshAll({ withLoading: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除模板失败');
    }
  };

  const applyAssetFormFromRuntime = useCallback(
    (item: ExitSymbolSummaryItem, ruleOverride?: ExitRuleSnapshot | null) => {
      const settings = ruleOverride ?? item.settings;
      const resolvedRuleId = toText(
        settings.rule_id ||
        settings.active_rule_id ||
        item.settings.rule_id ||
        item.settings.active_rule_id
      );
      const templateId = toText(settings.template_id);
      const templateSettings = resolveTemplateSettings(templateMap.get(String(templateId)));
      const positionLimit =
        settings.position_limit && typeof settings.position_limit === 'object'
          ? settings.position_limit
          : null;
      const lossLimit =
        settings.loss_limit && typeof settings.loss_limit === 'object'
          ? settings.loss_limit
          : null;
      const partials = Array.isArray(settings.partial_take_profits) && settings.partial_take_profits.length > 0
        ? settings.partial_take_profits
        : (Array.isArray(templateSettings.partial_take_profits)
          ? (templateSettings.partial_take_profits as Array<Record<string, unknown>>)
          : []);
      setAssetForm({
        ruleId: resolvedRuleId,
        symbol: item.symbol,
        templateId,
        enabled: Boolean(settings.enabled ?? true),
        positionMaxNet: toText(positionLimit?.max_net),
        positionMaxLong: toText(positionLimit?.max_long),
        positionMaxShort: toText(positionLimit?.max_short),
        maxUnrealizedLoss: toText(lossLimit?.max_unrealized),
        maxLossHoldMinutes: toText(settings.max_time_span),
        exitCooldownSeconds: toText(settings.exit_cooldown_seconds),
        strategySignalExitEnabled:
          settings.strategy_signal_exit_enabled === null || settings.strategy_signal_exit_enabled === undefined
            ? true
            : Boolean(settings.strategy_signal_exit_enabled),
        reverseSignalPolicy: toText(settings.reverse_signal_policy || 'close_only'),
        reverseSignalMinHoldSeconds: toText(settings.reverse_signal_min_hold_seconds),
        reverseSignalCooldownSeconds: toText(settings.reverse_signal_cooldown_seconds),
        reverseSignalConfirmTicks: toText(settings.reverse_signal_confirm_ticks),
        reverseSignalMaxTriggersPerWindow: toText(settings.reverse_signal_max_triggers_per_window),
        reverseSignalWindowSeconds: toText(settings.reverse_signal_window_seconds),
        reverseSignalMinFavorablePnl: toText(settings.reverse_signal_min_favorable_pnl),
        atrTimeframe: toText(settings.atr_timeframe) || 'inherit',
        stopLossMode: toText(settings.stop_loss_mode || 'inherit'),
        takeProfitMode: toText(settings.take_profit_mode || 'inherit'),
        stopLossOffset: toText(settings.stop_loss_offset ?? templateSettings.stop_loss_offset),
        takeProfitOffset: toText(settings.take_profit_offset ?? templateSettings.take_profit_offset),
        stopLossPrice: toText(settings.stop_loss_price ?? templateSettings.stop_loss_price),
        takeProfitPrice: toText(settings.take_profit_price ?? templateSettings.take_profit_price),
        trailingEnabled: settings.trailing_enabled == null
          ? Boolean(templateSettings.trailing_enabled)
          : Boolean(settings.trailing_enabled),
        trailingOffset: toText(settings.trailing_offset ?? templateSettings.trailing_offset),
        breakEvenEnabled: settings.break_even_enabled == null
          ? Boolean(templateSettings.break_even_enabled)
          : Boolean(settings.break_even_enabled),
        breakEvenTriggerR: toText(settings.break_even_trigger_r ?? templateSettings.break_even_trigger_r),
        partial1R: toText(partials[0]?.r),
        partial1Fraction: fractionRatioToPercentText(partials[0]?.fraction),
        partial2R: toText(partials[1]?.r),
        partial2Fraction: fractionRatioToPercentText(partials[1]?.fraction)
      });
      setAssetEditingRuleId(resolvedRuleId);
    },
    [templateMap]
  );

  useEffect(() => {
    const templateId = assetForm.templateId.trim();
    if (!templateId) {
      assetTemplateSeedRef.current = '';
      return;
    }
    const template = templateMap.get(String(templateId));
    if (!template) {
      return;
    }
    const templateSettings = resolveTemplateSettings(template);
    setAssetForm((prev) => {
      if (prev.templateId.trim() !== templateId) {
        return prev;
      }
      const shouldForceReload = assetTemplateSeedRef.current !== templateId;
      if (
        !shouldForceReload &&
        (
          prev.trailingOffset.trim() ||
          prev.breakEvenTriggerR.trim() ||
          prev.partial1R.trim() ||
          prev.partial1Fraction.trim() ||
          prev.partial2R.trim() ||
          prev.partial2Fraction.trim()
        )
      ) {
        return prev;
      }
      assetTemplateSeedRef.current = templateId;
      return applyTemplateDefaultsToAssetForm(prev, templateSettings);
    });
  }, [assetForm.templateId, templateMap, applyTemplateDefaultsToAssetForm]);

  const handleOpenAssetSettingsModal = useCallback(
    (item: ExitSymbolSummaryItem, ruleOverride?: ExitRuleSnapshot | null) => {
      applyAssetFormFromRuntime(item, ruleOverride);
      setAssetSaveFeedback(null);
      setAssetSettingsModalOpen(true);
    },
    [applyAssetFormFromRuntime]
  );

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const symbol = params.get('symbol');
    if (!symbol) {
      return;
    }
    autoOpenSymbolRef.current = symbol.trim().toUpperCase();
  }, [location.search]);

  useEffect(() => {
    const symbol = autoOpenSymbolRef.current;
    if (!symbol || loading) {
      return;
    }
    const item = summary.items.find((entry) => entry.symbol === symbol);
    if (!item) {
      return;
    }
    handleOpenAssetSettingsModal(item);
    autoOpenSymbolRef.current = null;
    if (location.search) {
      navigate('/exit-engine', { replace: true });
    }
  }, [handleOpenAssetSettingsModal, loading, location.search, navigate, summary.items]);

  const handleCreateAssetSettingsModal = () => {
    setAssetForm(EMPTY_ASSET_FORM);
    setAssetEditingRuleId('');
    setAssetSaveFeedback(null);
    setAssetSettingsModalOpen(true);
  };

  const handleSaveAssetSettings = async (): Promise<boolean> => {
    const fail = (message: string): false => {
      setError(message);
      setAssetSaveFeedback({ variant: 'error', message });
      dispatch(addToast({ message, variant: 'error', preventDuplicates: true }));
      return false;
    };

    if (!token) {
      return fail('登录状态已失效，请重新登录后再保存');
    }
    const symbol = assetForm.symbol.trim().toUpperCase();
    if (!symbol) {
      return fail('请选择资产');
    }
    if (!assetForm.templateId.trim()) {
      return fail('请选择退出模板后再保存资产应用');
    }
    if (!selectedTemplate) {
      return fail('模板不存在或已被删除，请重新选择模板');
    }
    const validationError = validateAssetForm(assetForm);
    if (validationError) {
      return fail(validationError);
    }
    setSavingAsset(true);
    setError(null);
    setAssetSaveFeedback(null);
    try {
      const ruleIdForSave = (assetForm.ruleId || assetEditingRuleId).trim();
      const selectedTemplateSettings = resolveTemplateSettings(selectedTemplate);
      const mergedForm = applyTemplateDefaultsToAssetForm(assetForm, selectedTemplateSettings);
      const savedRuleId = await saveExitSettings(token, {
        rule_id: ruleIdForSave || null,
        symbol,
        enabled: mergedForm.enabled,
        position_limit: {
          max_net: toNumberOrNull(mergedForm.positionMaxNet),
          max_long: toNumberOrNull(mergedForm.positionMaxLong),
          max_short: toNumberOrNull(mergedForm.positionMaxShort)
        },
        loss_limit: {
          max_unrealized: toNumberOrNull(mergedForm.maxUnrealizedLoss),
          max_unrealized_pct: null
        },
        max_time_span: toNumberOrNull(mergedForm.maxLossHoldMinutes),
        exit_cooldown_seconds: toNumberOrNull(mergedForm.exitCooldownSeconds),
        template_id: mergedForm.templateId || null,
        atr_timeframe:
          mergedForm.atrTimeframe === 'inherit'
            ? null
            : (mergedForm.atrTimeframe || inheritedAtrTimeframe || '5m'),
        stop_loss_mode: mergedForm.stopLossMode === 'inherit' ? null : mergedForm.stopLossMode,
        take_profit_mode: mergedForm.takeProfitMode === 'inherit' ? null : mergedForm.takeProfitMode,
        stop_loss_price: toNumberOrNull(mergedForm.stopLossPrice),
        take_profit_price: toNumberOrNull(mergedForm.takeProfitPrice),
        stop_loss_offset: toNumberOrNull(mergedForm.stopLossOffset),
        take_profit_offset: toNumberOrNull(mergedForm.takeProfitOffset),
        exit_mode: toText(selectedTemplateSettings.exit_mode || null),
        trailing_enabled: mergedForm.trailingEnabled,
        trailing_offset: toNumberOrNull(mergedForm.trailingOffset),
        break_even_enabled: mergedForm.breakEvenEnabled,
        break_even_trigger_r: toNumberOrNull(mergedForm.breakEvenTriggerR),
        strategy_signal_exit_enabled: mergedForm.strategySignalExitEnabled,
        reverse_signal_policy: mergedForm.reverseSignalPolicy || 'close_only',
        reverse_signal_min_hold_seconds: toNumberOrNull(mergedForm.reverseSignalMinHoldSeconds),
        reverse_signal_cooldown_seconds: toNumberOrNull(mergedForm.reverseSignalCooldownSeconds),
        reverse_signal_confirm_ticks: toNumberOrNull(mergedForm.reverseSignalConfirmTicks),
        reverse_signal_max_triggers_per_window: toNumberOrNull(mergedForm.reverseSignalMaxTriggersPerWindow),
        reverse_signal_window_seconds: toNumberOrNull(mergedForm.reverseSignalWindowSeconds),
        reverse_signal_min_favorable_pnl: toNumberOrNull(mergedForm.reverseSignalMinFavorablePnl),
        partial_take_profits: [
          {
            mode: 'partial',
            r: toNumberOrNull(mergedForm.partial1R),
            fraction: percentTextToFractionRatio(mergedForm.partial1Fraction)
          },
          {
            mode: 'partial',
            r: toNumberOrNull(mergedForm.partial2R),
            fraction: percentTextToFractionRatio(mergedForm.partial2Fraction)
          }
        ].filter((item) => item.r !== null || item.fraction !== null),
        rule_type: 'strategy_exit'
      });
      await refreshAll({ withLoading: false });
      const effectiveRuleId = (savedRuleId || ruleIdForSave).trim();
      const successMessage = `${ruleIdForSave ? '更新' : '创建'}资产 ${symbol} 应用成功`;
      setAssetSaveFeedback({ variant: 'success', message: successMessage });
      dispatch(addToast({ message: successMessage, variant: 'success', preventDuplicates: true }));
      setAssetEditingRuleId(effectiveRuleId);
      setAssetForm((prev) => ({ ...prev, ruleId: effectiveRuleId }));
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : '保存资产应用失败';
      setError(message);
      setAssetSaveFeedback({ variant: 'error', message });
      dispatch(addToast({ message, variant: 'error', preventDuplicates: true }));
      return false;
    } finally {
      setSavingAsset(false);
    }
  };

  const currentAssetRuleId = (assetForm.ruleId || assetEditingRuleId).trim();

  const handleDeleteAssetSettings = async (ruleId?: string | null) => {
    if (!token || !ruleId) {
      return;
    }
    try {
      await deleteRiskRuleById(token, String(ruleId));
      await refreshAll({ withLoading: false });
      if (assetForm.symbol && selectedRuntime?.settings.rule_id === ruleId) {
        setAssetForm(EMPTY_ASSET_FORM);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除资产退出设置失败');
    }
  };

  const handleActivateRule = async (
    symbol: string,
    ruleId?: string | null,
    currentlyEnabled?: boolean
  ) => {
    if (!token || !ruleId || currentlyEnabled) {
      return;
    }
    const confirmed = window.confirm(
      `将切换 ${symbol} 的生效规则为 ${ruleId}。系统会自动禁用该资产其他已启用规则，是否继续？`
    );
    if (!confirmed) {
      return;
    }
    try {
      await activateExitRule(token, ruleId);
      await refreshAll({ withLoading: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : '切换规则失败');
    }
  };

  const handleMigration = async () => {
    if (!token) {
      return;
    }
    setMigrating(true);
    setError(null);
    try {
      await runExitEngineMigration(token);
      await Promise.all([refreshAll({ withLoading: false }), refreshMigrationStatus()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : '执行迁移失败');
    } finally {
      setMigrating(false);
    }
  };

  if (!token) {
    return <RouteError status={401} message="缺少登录状态" />;
  }
  if (loading) {
    return <LoadingIndicator message="正在加载 Exit Engine 状态..." />;
  }
  if (error && summary.items.length === 0) {
    return <RouteError status={500} message={error} />;
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title="Exit Engine"
        description="模板定义退出规则；资产应用模板后由引擎结合持仓、行情和策略信号计算并执行退出。"
        actions={[
          {
            label: '刷新',
            variant: 'outline',
            onClick: () => {
              void refreshAll({ withLoading: true });
              void refreshMigrationStatus();
            }
          },
          {
            label: migrating ? '迁移中...' : migrationCompleted ? '已迁移' : '导入/迁移',
            variant: migrationCompleted ? 'outline' : 'primary',
            onClick: () => void handleMigration(),
            disabled: migrating
          }
        ]}
      />

      <div className={styles.syncStatus}>
        risk spec：{riskSpecSummary?.specVersion ?? 'risk-spec/v0'} · asset rules：
        {riskSpecSummary?.assetRules.length ?? 0} · global rules：
        {riskSpecSummary?.globalRules.length ?? 0} · exit templates：
        {riskSpecSummary?.exitTemplates.length ?? 0} · guardrails：
        {riskSpecSummary?.guardrails ? 'loaded' : '—'}
      </div>

      <div className={styles.syncStatus}>
        推送通道：{wsConnected ? 'WebSocket 在线' : 'WebSocket 离线'} · 迁移：{migrationCompleted ? '已完成' : '未完成'}
        {migrationCompletedAt ? `（${migrationCompletedAt}）` : ''} · 数据范围：仅当天
      </div>

      <div className={styles.cards}>
        <article className={styles.card}><h3>策略信号处理</h3><strong>{aggregate.strategySignals}</strong></article>
        <article className={styles.card}><h3>退出价格更新</h3><strong>{aggregate.exitUpdates}</strong></article>
        <article className={styles.card}><h3>触发订单</h3><strong>{aggregate.triggeredOrders}</strong></article>
        <article className={styles.card}><h3>拦截订单</h3><strong>{aggregate.interceptedOrders}</strong></article>
        <article className={styles.card}><h3>阻断订单</h3><strong>{aggregate.blockedOrders}</strong></article>
      </div>

      <section className={styles.panel}>
        <div className={styles.sectionHeader}>
          <h3>退出模板（规则层）</h3>
          <button
            type="button"
            className={styles.plusButton}
            onClick={() => {
              setTemplateForm(EMPTY_TEMPLATE_FORM);
              setTemplateModalOpen(true);
            }}
            aria-label="创建模板"
            title="创建模板"
          >
            +
          </button>
        </div>

        <table className={`${styles.table} ${styles.assetRulesTable}`}>
          <thead>
            <tr>
              <th>模板ID</th>
              <th>名称</th>
              <th>退出模式</th>
              <th>SL/TP</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {templates.map((item) => (
              <tr key={item.id}>
                <td>{item.id}</td>
                <td>{item.name}</td>
                <td>{modeLabel(toText(item.settings.exit_mode))}</td>
                <td>{stopModeLabel(toText(item.settings.stop_loss_mode))} / {tpModeLabel(toText(item.settings.take_profit_mode))}</td>
                <td>
                  <button
                    type="button"
                    onClick={() => loadTemplateForEdit(item)}
                    className={`${styles.linkButton} ${styles.iconButton}`}
                    aria-label="编辑模板"
                    title="编辑模板"
                  >
                    <ActionIcon type="edit" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteTemplate(item.id)}
                    className={`${styles.linkButton} ${styles.iconButton}`}
                    aria-label="删除模板"
                    title="删除模板"
                  >
                    <ActionIcon type="delete" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {templateModalOpen ? (
        <div className={styles.modalBackdrop} onClick={templateModalDismiss.handleBackdropClick}>
          <div className={styles.modal} onClick={(event) => event.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h4>{templateForm.id ? '编辑退出模板' : '创建退出模板'}</h4>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setTemplateModalOpen(false)}
              >
                关闭
              </button>
            </div>
            <form className={styles.wizard} onSubmit={handleSaveTemplate}>
              <div className={styles.group}>
                <h4>1. 基础</h4>
                <div className={styles.grid3}>
                  <input
                    placeholder="模板名称"
                    value={templateForm.name}
                    onChange={(event) => setTemplateForm((prev) => ({ ...prev, name: event.target.value }))}
                  />
                  <input
                    placeholder="模板描述"
                    value={templateForm.description}
                    onChange={(event) => setTemplateForm((prev) => ({ ...prev, description: event.target.value }))}
                  />
                  <select
                    value={templateForm.exitMode}
                    onChange={(event) => setTemplateForm((prev) => ({ ...prev, exitMode: event.target.value }))}
                  >
                    <option value="fixed_rr">固定 RR</option>
                    <option value="atr">ATR</option>
                    <option value="trail_atr">追踪 ATR</option>
                  </select>
                </div>
                <div className={styles.hint}>
                  当前模式：{modeLabel(templateForm.exitMode)}。
                  {templateForm.exitMode === 'fixed_rr'
                    ? ' TP 模式固定为 RR，SL 建议用偏移或固定价格。'
                    : templateForm.exitMode === 'atr'
                      ? ' SL/TP 模式自动使用 ATR。'
                      : ' SL/TP 自动使用 ATR，并强制启用追踪止损。'}
                </div>
              </div>

              <div className={styles.group}>
                <h4>2. SL/TP 规则</h4>
                <div className={styles.grid3}>
                  <select
                    value={templateForm.stopLossMode}
                    onChange={(event) => setTemplateForm((prev) => ({ ...prev, stopLossMode: event.target.value }))}
                    disabled={templateIsAtrFamily}
                  >
                    <option value="fixed_price">SL 固定价格</option>
                    <option value="offset">SL 偏移</option>
                    <option value="atr">SL ATR</option>
                  </select>
                  <select
                    value={templateForm.takeProfitMode}
                    onChange={(event) => setTemplateForm((prev) => ({ ...prev, takeProfitMode: event.target.value }))}
                    disabled={templateIsAtrFamily || templateForm.exitMode === 'fixed_rr'}
                  >
                    <option value="fixed_price">TP 固定价格</option>
                    <option value="offset">TP 偏移</option>
                    <option value="rr">TP RR 倍数</option>
                    <option value="partial">TP 分批</option>
                    <option value="atr">TP ATR</option>
                  </select>
                  <label className={styles.inlineCheckbox}>
                    <input
                      type="checkbox"
                      checked={templateForm.enabled}
                      onChange={(event) => setTemplateForm((prev) => ({ ...prev, enabled: event.target.checked }))}
                    />
                    启用模板
                  </label>
                </div>
                <div className={styles.grid3}>
                  <select
                    value={templateForm.atrTimeframe}
                    onChange={(event) => setTemplateForm((prev) => ({ ...prev, atrTimeframe: event.target.value }))}
                  >
                    {ATR_TIMEFRAME_OPTIONS.map((value) => (
                      <option key={value} value={value}>ATR 周期: {value}</option>
                    ))}
                  </select>
                </div>
                <div className={styles.grid4}>
                  {templateStopByPrice ? (
                    <input
                      placeholder="SL 固定价格"
                      value={templateForm.stopLossPrice}
                      onChange={(event) => setTemplateForm((prev) => ({ ...prev, stopLossPrice: event.target.value }))}
                    />
                  ) : (
                    <input
                      placeholder={templateForm.stopLossMode === 'atr' ? 'SL ATR 倍数' : 'SL 偏移'}
                      value={templateForm.stopLossOffset}
                      onChange={(event) => setTemplateForm((prev) => ({ ...prev, stopLossOffset: event.target.value }))}
                    />
                  )}
                  {templateTakeByPrice ? (
                    <input
                      placeholder="TP 固定价格"
                      value={templateForm.takeProfitPrice}
                      onChange={(event) => setTemplateForm((prev) => ({ ...prev, takeProfitPrice: event.target.value }))}
                    />
                  ) : (
                    <input
                      placeholder={templateForm.takeProfitMode === 'rr' ? 'TP RR 倍数' : templateForm.takeProfitMode === 'atr' ? 'TP ATR 倍数' : 'TP 偏移'}
                      value={templateForm.takeProfitOffset}
                      onChange={(event) => setTemplateForm((prev) => ({ ...prev, takeProfitOffset: event.target.value }))}
                    />
                  )}
                  <label className={styles.inlineCheckbox}>
                    <input
                      type="checkbox"
                      checked={templateForm.trailingEnabled}
                      onChange={(event) => setTemplateForm((prev) => ({ ...prev, trailingEnabled: event.target.checked }))}
                      disabled={templateForceTrailing}
                    />
                    {templateForceTrailing ? '追踪止损（已锁定）' : '追踪止损'}
                  </label>
                  <input
                    placeholder="Trailing Offset"
                    value={templateForm.trailingOffset}
                    onChange={(event) => setTemplateForm((prev) => ({ ...prev, trailingOffset: event.target.value }))}
                    disabled={!templateForm.trailingEnabled}
                  />
                </div>
              </div>

              <div className={styles.group}>
                <h4>3. 分批/保本</h4>
                <div className={styles.grid4}>
                  <label className={styles.inlineCheckbox}>
                    <input
                      type="checkbox"
                      checked={templateForm.breakEvenEnabled}
                      onChange={(event) => setTemplateForm((prev) => ({ ...prev, breakEvenEnabled: event.target.checked }))}
                    />
                    保本触发
                  </label>
                  <input
                    placeholder="保本触发 R"
                    value={templateForm.breakEvenTriggerR}
                    onChange={(event) => setTemplateForm((prev) => ({ ...prev, breakEvenTriggerR: event.target.value }))}
                  />
                  <input
                    placeholder="分批1: R"
                    value={templateForm.partial1R}
                    onChange={(event) => setTemplateForm((prev) => ({ ...prev, partial1R: event.target.value }))}
                  />
                  <input
                    placeholder="分批1: 比例"
                    value={templateForm.partial1Fraction}
                    onChange={(event) => setTemplateForm((prev) => ({ ...prev, partial1Fraction: event.target.value }))}
                  />
                  <input
                    placeholder="分批2: R"
                    value={templateForm.partial2R}
                    onChange={(event) => setTemplateForm((prev) => ({ ...prev, partial2R: event.target.value }))}
                  />
                  <input
                    placeholder="分批2: 比例"
                    value={templateForm.partial2Fraction}
                    onChange={(event) => setTemplateForm((prev) => ({ ...prev, partial2Fraction: event.target.value }))}
                  />
                </div>
              </div>

              <div className={styles.actionsRow}>
                <button type="submit" disabled={savingTemplate}>
                  {savingTemplate ? '保存中...' : templateForm.id ? '更新模板' : '创建模板'}
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => {
                    setTemplateForm(EMPTY_TEMPLATE_FORM);
                    setTemplateModalOpen(false);
                  }}
                >
                  取消
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <section className={styles.panel}>
        <div className={styles.sectionHeader}>
          <h3>资产应用（运行层）</h3>
          <div className={styles.actionsRow}>
            <span>将模板应用到资产，并生成实时 SL/TP 与退出行为</span>
            <button type="button" onClick={handleCreateAssetSettingsModal}>
              新建资产应用
            </button>
          </div>
        </div>

        <table className={`${styles.table} ${styles.runtimeStatusTable}`}>
          <thead>
            <tr>
              <th>Symbol</th>
              <th>规则ID</th>
              <th>状态</th>
              <th>模板</th>
              <th>退出模式</th>
              <th>SL</th>
              <th>TP</th>
              <th>触发策略</th>
              <th>覆盖项</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {appliedRules.map(({ symbol, runtimeItem, rule }) => {
              const effectiveItem: ExitSymbolSummaryItem = {
                ...runtimeItem,
                settings: {
                  ...runtimeItem.settings,
                  ...rule
                }
              };
              const template = templateMap.get(toText(rule.template_id));
              const stop = resolveStops(effectiveItem, template);
              const source = intentsBySymbol.get(symbol);
              const isEnabled = Boolean(rule.enabled);
              const overrideText = formatRuleOverrides(rule, template);
              return (
                <tr key={`${symbol}-${toText(rule.rule_id)}`}>
                  <td>{symbol}</td>
                  <td>{rule.rule_id ?? '-'}</td>
                  <td>{isEnabled ? '已生效（同资产其余规则自动禁用）' : '未生效（同资产已有生效规则）'}</td>
                  <td>{template?.name ?? '-'}</td>
                  <td>{modeLabel(toText(rule.exit_mode || template?.settings.exit_mode || rule.rule_type || 'strategy_exit'))}</td>
                  <td>{formatPrice(stop.stopLoss)}</td>
                  <td>{formatPrice(stop.takeProfit)}</td>
                  <td>{source?.strategies.length ? source.strategies.join(', ') : '-'}</td>
                  <td>{overrideText || '-'}</td>
                  <td>
                    <button
                      type="button"
                      className={`${styles.linkButton} ${styles.iconButton}`}
                      onClick={() => handleOpenAssetSettingsModal(runtimeItem, rule)}
                      aria-label="设置规则"
                      title="设置规则"
                    >
                      <ActionIcon type="settings" />
                    </button>
                    <button
                      type="button"
                      className={`${styles.linkButton} ${styles.iconButton}`}
                      onClick={() => handleOpenAssetSettingsModal(runtimeItem, rule)}
                      aria-label="编辑规则"
                      title="编辑规则"
                    >
                      <ActionIcon type="edit" />
                    </button>
                    {!isEnabled ? (
                      <button
                        type="button"
                        className={`${styles.linkButton} ${styles.iconButton}`}
                        onClick={() => void handleActivateRule(symbol, rule.rule_id, isEnabled)}
                        aria-label="应用规则"
                        title="应用规则"
                      >
                        <ActionIcon type="apply" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={`${styles.linkButton} ${styles.iconButton}`}
                      onClick={() => void handleDeleteAssetSettings(rule.rule_id)}
                      aria-label="删除规则"
                      title="删除规则"
                    >
                      <ActionIcon type="delete" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {assetSettingsModalOpen ? (
        <div className={styles.modalBackdrop} onClick={assetSettingsModalDismiss.handleBackdropClick}>
          <div className={styles.modal} onClick={(event) => event.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h4>资产应用设置</h4>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setAssetSettingsModalOpen(false)}
              >
                关闭
              </button>
            </div>

            <div className={styles.wizard}>
              <div className={styles.group}>
                <h4>1. 资产与模板</h4>
                <div className={styles.grid3}>
                  <input
                    list="exit-engine-asset-symbols"
                    placeholder="输入资产代码，例如 MNQ"
                    value={assetForm.symbol}
                    onChange={(event) =>
                      setAssetForm((prev) => {
                        const nextSymbol = event.target.value.trim().toUpperCase();
                        const shouldKeepRuleId = prev.ruleId && prev.symbol === nextSymbol;
                        return {
                          ...prev,
                          symbol: nextSymbol,
                          ruleId: shouldKeepRuleId ? prev.ruleId : ''
                        };
                      })
                    }
                    disabled={Boolean(currentAssetRuleId)}
                  />
                  <datalist id="exit-engine-asset-symbols">
                    {summary.items.map((item) => (
                      <option key={item.symbol} value={item.symbol} />
                    ))}
                  </datalist>
                  <select
                    value={assetForm.templateId}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, templateId: event.target.value }))
                    }
                  >
                    <option value="">选择模板</option>
                    {templates.map((item) => (
                      <option key={String(item.id)} value={String(item.id)}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                  <label className={styles.inlineCheckbox}>
                    <input
                      type="checkbox"
                      checked={assetForm.enabled}
                      onChange={(event) =>
                        setAssetForm((prev) => ({ ...prev, enabled: event.target.checked }))
                      }
                    />
                    启用资产退出
                  </label>
                </div>
                <div className={styles.hint}>
                  “启用资产退出”控制当前资产的运行层 `strategy_exit` 规则是否生效；模板只定义退出参数，不包含这个激活状态。
                </div>
                <div className={styles.grid3}>
                  <input
                    placeholder={withAssetFieldHint('positionMaxNet', '最大净仓')}
                    value={assetForm.positionMaxNet}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, positionMaxNet: event.target.value }))
                    }
                  />
                  <input
                    placeholder={withAssetFieldHint('positionMaxLong', '最大多仓')}
                    value={assetForm.positionMaxLong}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, positionMaxLong: event.target.value }))
                    }
                  />
                  <input
                    placeholder={withAssetFieldHint('positionMaxShort', '最大空仓')}
                    value={assetForm.positionMaxShort}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, positionMaxShort: event.target.value }))
                    }
                  />
                </div>
              </div>

              <div className={styles.group}>
                <h4>2. 资产级风控</h4>
                <div className={styles.grid4}>
                  <input
                    placeholder={withAssetFieldHint('maxUnrealizedLoss', '最大浮亏金额')}
                    value={assetForm.maxUnrealizedLoss}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, maxUnrealizedLoss: event.target.value }))
                    }
                  />
                  <input
                    placeholder={withAssetFieldHint('maxLossHoldMinutes', '最大浮亏保持时间(分钟)')}
                    value={assetForm.maxLossHoldMinutes}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, maxLossHoldMinutes: event.target.value }))
                    }
                  />
                </div>
              </div>

              <div className={styles.group}>
                <h4>3. 反向信号退出（资产级）</h4>
                <div className={styles.grid4}>
                  <label className={styles.inlineCheckbox}>
                    <input
                      type="checkbox"
                      checked={assetForm.strategySignalExitEnabled}
                      onChange={(event) =>
                        setAssetForm((prev) => ({ ...prev, strategySignalExitEnabled: event.target.checked }))
                      }
                    />
                    反向信号可触发退出
                  </label>
                  <input
                    placeholder={withAssetFieldHint('exitCooldownSeconds', '退出冷却秒数')}
                    value={assetForm.exitCooldownSeconds}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, exitCooldownSeconds: event.target.value }))
                    }
                  />
                  <select
                    value={assetForm.reverseSignalPolicy}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, reverseSignalPolicy: event.target.value }))
                    }
                  >
                    <option value="ignore">忽略反向信号</option>
                    <option value="reduce_only">仅减仓</option>
                    <option value="close_only">仅平仓</option>
                    <option value="reduce_then_close">先减后平</option>
                  </select>
                  <input
                    placeholder={withAssetFieldHint('reverseSignalMinHoldSeconds', '最短持仓秒数')}
                    value={assetForm.reverseSignalMinHoldSeconds}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, reverseSignalMinHoldSeconds: event.target.value }))
                    }
                  />
                  <input
                    placeholder={withAssetFieldHint('reverseSignalCooldownSeconds', '反向冷却秒数')}
                    value={assetForm.reverseSignalCooldownSeconds}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, reverseSignalCooldownSeconds: event.target.value }))
                    }
                  />
                  <input
                    placeholder={withAssetFieldHint('reverseSignalConfirmTicks', '确认信号次数')}
                    value={assetForm.reverseSignalConfirmTicks}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, reverseSignalConfirmTicks: event.target.value }))
                    }
                  />
                  <input
                    placeholder={withAssetFieldHint('reverseSignalMaxTriggersPerWindow', '窗口最大触发次数')}
                    value={assetForm.reverseSignalMaxTriggersPerWindow}
                    onChange={(event) =>
                      setAssetForm((prev) => ({
                        ...prev,
                        reverseSignalMaxTriggersPerWindow: event.target.value
                      }))
                    }
                  />
                  <input
                    placeholder={withAssetFieldHint('reverseSignalWindowSeconds', '统计窗口秒数')}
                    value={assetForm.reverseSignalWindowSeconds}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, reverseSignalWindowSeconds: event.target.value }))
                    }
                  />
                  <input
                    placeholder={withAssetFieldHint('reverseSignalMinFavorablePnl', '最小正收益(货币)')}
                    value={assetForm.reverseSignalMinFavorablePnl}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, reverseSignalMinFavorablePnl: event.target.value }))
                    }
                  />
                </div>
              </div>

              <div className={styles.group}>
                <h4>4. SL/TP 覆盖</h4>
                <div className={styles.grid4}>
                  <select
                    value={assetForm.atrTimeframe}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, atrTimeframe: event.target.value }))
                    }
                  >
                    <option value="inherit">ATR 周期继承模板 ({inheritedAtrTimeframe})</option>
                    {ATR_TIMEFRAME_OPTIONS.map((value) => (
                      <option key={value} value={value}>ATR 周期: {value}</option>
                    ))}
                  </select>
                  <select
                    value={assetForm.stopLossMode}
                    onChange={(event) => handleStopLossModeChange(event.target.value)}
                  >
                    <option value="inherit">SL 继承模板</option>
                    <option value="fixed_price">SL 固定价格</option>
                    <option value="offset">SL 偏移</option>
                    <option value="atr">SL ATR</option>
                  </select>
                  <select
                    value={assetForm.takeProfitMode}
                    onChange={(event) => handleTakeProfitModeChange(event.target.value)}
                  >
                    <option value="inherit">TP 继承模板</option>
                    <option value="fixed_price">TP 固定价格</option>
                    <option value="offset">TP 偏移</option>
                    <option value="rr">TP RR</option>
                    <option value="partial">TP 分批</option>
                    <option value="atr">TP ATR</option>
                  </select>
                  {assetForm.stopLossMode === 'inherit' ? (
                    <input
                      readOnly
                      value={
                        inheritedStopMode === 'fixed_price'
                          ? `模板SL: 固定价格 ${inheritedStopPrice || '-'}`
                          : `模板SL: ${stopModeLabel(inheritedStopMode)} ${inheritedStopOffset || '-'}`
                      }
                    />
                  ) : assetForm.stopLossMode === 'fixed_price' ? (
                    <input
                      placeholder={withAssetFieldHint('stopLossPrice', 'SL 固定价格')}
                      value={assetForm.stopLossPrice}
                      onChange={(event) =>
                        setAssetForm((prev) => ({ ...prev, stopLossPrice: event.target.value }))
                      }
                    />
                  ) : (
                    <input
                      placeholder={withAssetFieldHint('stopLossOffset', 'SL 偏移/ATR倍数')}
                      value={assetForm.stopLossOffset}
                      onChange={(event) =>
                        setAssetForm((prev) => ({ ...prev, stopLossOffset: event.target.value }))
                      }
                    />
                  )}
                  {assetForm.takeProfitMode === 'inherit' ? (
                    <input
                      readOnly
                      value={
                        inheritedTakeMode === 'fixed_price'
                          ? `模板TP: 固定价格 ${inheritedTakePrice || '-'}`
                          : `模板TP: ${tpModeLabel(inheritedTakeMode)} ${inheritedTakeOffset || '-'}`
                      }
                    />
                  ) : assetForm.takeProfitMode === 'fixed_price' ? (
                    <input
                      placeholder={withAssetFieldHint('takeProfitPrice', 'TP 固定价格')}
                      value={assetForm.takeProfitPrice}
                      onChange={(event) =>
                        setAssetForm((prev) => ({ ...prev, takeProfitPrice: event.target.value }))
                      }
                    />
                  ) : (
                    <input
                      placeholder={withAssetFieldHint('takeProfitOffset', 'TP 偏移/RR/ATR倍数')}
                      value={assetForm.takeProfitOffset}
                      onChange={(event) =>
                        setAssetForm((prev) => ({ ...prev, takeProfitOffset: event.target.value }))
                      }
                    />
                  )}
                </div>
              </div>

              <div className={styles.group}>
                <h4>5. 追踪 / 保本 / 分批</h4>
                <div className={styles.grid4}>
                  <label className={styles.inlineCheckbox}>
                    <input
                      type="checkbox"
                      checked={assetForm.trailingEnabled}
                      onChange={(event) =>
                        setAssetForm((prev) => ({ ...prev, trailingEnabled: event.target.checked }))
                      }
                    />
                    追踪止损
                  </label>
                  <input
                    placeholder={withAssetFieldHint('trailingOffset', 'Trailing Offset')}
                    value={assetForm.trailingOffset}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, trailingOffset: event.target.value }))
                    }
                  />
                  <label className={styles.inlineCheckbox}>
                    <input
                      type="checkbox"
                      checked={assetForm.breakEvenEnabled}
                      onChange={(event) =>
                        setAssetForm((prev) => ({ ...prev, breakEvenEnabled: event.target.checked }))
                      }
                    />
                    启用保本触发
                  </label>
                  <input
                    placeholder={withAssetFieldHint('breakEvenTriggerR', '保本触发 R')}
                    value={assetForm.breakEvenTriggerR}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, breakEvenTriggerR: event.target.value }))
                    }
                  />
                  <input
                    placeholder={withAssetFieldHint('partial1R', '分批1: R')}
                    value={assetForm.partial1R}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, partial1R: event.target.value }))
                    }
                  />
                  <input
                    placeholder={withAssetFieldHint('partial1Fraction', '分批1: 比例')}
                    value={assetForm.partial1Fraction}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, partial1Fraction: event.target.value }))
                    }
                  />
                  <input
                    placeholder={withAssetFieldHint('partial2R', '分批2: R')}
                    value={assetForm.partial2R}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, partial2R: event.target.value }))
                    }
                  />
                  <input
                    placeholder={withAssetFieldHint('partial2Fraction', '分批2: 比例')}
                    value={assetForm.partial2Fraction}
                    onChange={(event) =>
                      setAssetForm((prev) => ({ ...prev, partial2Fraction: event.target.value }))
                    }
                  />
                </div>
              </div>

              <div className={styles.previewPanel}>
                <div>资产：{assetForm.symbol || '-'}</div>
                <div>模板：{selectedTemplate?.name ?? '-'}</div>
                <div>预计市价：{formatPrice(preview.marketPrice)}</div>
                <div>预计 SL：{formatPrice(preview.resolvedSl)}</div>
                <div>预计 TP：{formatPrice(preview.resolvedTp)}</div>
              <div>当前 ATR ({assetForm.atrTimeframe === 'inherit' ? inheritedAtrTimeframe : assetForm.atrTimeframe})：{formatPrice(preview.atr)}</div>
              </div>
              {assetSaveFeedback ? (
                <div
                  className={`${styles.saveFeedback} ${
                    assetSaveFeedback.variant === 'success'
                      ? styles.saveFeedbackSuccess
                      : styles.saveFeedbackError
                  }`}
                >
                  {assetSaveFeedback.message}
                </div>
              ) : null}

              <div className={styles.actionsRow}>
                <button
                  type="button"
                  onClick={() => {
                    void (async () => {
                      await handleSaveAssetSettings();
                    })();
                  }}
                  disabled={savingAsset}
                >
                  {savingAsset ? '保存中...' : currentAssetRuleId ? '更新设置' : '保存设置'}
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => setAssetSettingsModalOpen(false)}
                >
                  取消
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <section className={styles.panel}>
        <h3>资产运行卡片</h3>
        <div className={styles.runtimeCards}>
          {runtimeCards.map((item) => (
            <article key={item.symbol} className={styles.runtimeCard}>
              <div className={styles.runtimeHeader}>
                <strong>{item.symbol}</strong>
                <span>{item.templateName}</span>
              </div>
              <div className={styles.runtimeGrid}>
                <span>退出模式：{item.exitMode}</span>
                <span>SL模式：{item.stopMode}</span>
                <span>TP模式：{item.takeMode}</span>
                <span>信号来源：{item.signalSource}</span>
                <span>持仓：{item.positionQty}</span>
                <span>市价：{formatPrice(item.marketPrice)}</span>
                <span>ATR ({item.atrTimeframe})：{formatPrice(item.atr)}</span>
                <span>SL：{item.stopLoss === null ? '待配置' : formatPrice(item.stopLoss)}</span>
                <span>TP：{item.takeProfit === null ? '待配置' : formatPrice(item.takeProfit)}</span>
              </div>
              <button
                type="button"
                className={styles.linkButton}
                onClick={() => {
                  const source = summary.items.find((entry) => entry.symbol === item.symbol);
                  if (source) {
                    const sourceRules = Array.isArray(source.settings.rules)
                      ? (source.settings.rules as ExitRuleSnapshot[])
                      : [];
                    const preferredRule = sourceRules.find((entry) => entry.enabled) ?? sourceRules[0] ?? null;
                    handleOpenAssetSettingsModal(source, preferredRule);
                  }
                }}
              >
                编辑资产应用
              </button>
            </article>
          ))}
        </div>
      </section>

      <section className={styles.panel}>
        <h3>资产运行状态</h3>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Symbol</th>
              <th>模板</th>
              <th>退出模式</th>
              <th>信号来源</th>
              <th>SL</th>
              <th>TP</th>
              <th>持仓</th>
              <th>最新价</th>
              <th>触发</th>
              <th>拦截</th>
            </tr>
          </thead>
          <tbody>
            {summary.items.map((item) => {
              const source = intentsBySymbol.get(item.symbol);
              const template = templateMap.get(toText(item.settings.template_id));
              const stop = resolveStops(item, template);
              const stopLoss = item.runtime.stop_loss_price ?? stop.stopLoss;
              const takeProfit = item.runtime.take_profit_price ?? stop.takeProfit;
              return (
                <tr key={item.symbol}>
                  <td>{item.symbol}</td>
                  <td>{template?.name ?? '-'}</td>
                  <td>{modeLabel(toText(item.settings.exit_mode || template?.settings.exit_mode || item.settings.rule_type || 'strategy_exit'))}</td>
                  <td>
                    {source?.strategies.length ? source.strategies.join(', ') : '-'}
                    {source?.action ? ` (${source.action})` : ''}
                  </td>
                  <td>{formatPrice(stopLoss)}</td>
                  <td>{formatPrice(takeProfit)}</td>
                  <td>{item.runtime.position_qty ?? 0}</td>
                  <td>{formatPrice(item.runtime.market_price ?? null)}</td>
                  <td>{item.stats.triggered_orders ?? 0}</td>
                  <td>{item.stats.intercepted_orders ?? 0}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className={styles.panel}>
        <h3>风控/退出日志</h3>
        <ul className={styles.logs}>
          {summary.logs.slice(0, 80).map((item, index) => (
            <li key={`${item.timestamp}-${index}`}>
              <span>{item.timestamp}</span>
              <span>{item.symbol ?? '-'}</span>
              <span>{item.event}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.panel}>
        <h3>平仓订单（真实订单源，仅当天）</h3>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>时间</th>
              <th>Symbol</th>
              <th>动作</th>
              <th>数量</th>
              <th>PnL</th>
              <th>Commission</th>
              <th>策略</th>
              <th>退出原因</th>
              <th>订单ID</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {todayOrders.slice(0, 120).map((item, index) => (
              <tr key={`${item.timestamp}-${item.order_id}-${index}`}>
                <td>{item.timestamp || '-'}</td>
                <td>{item.symbol ?? '-'}</td>
                <td>{item.action ?? '-'}</td>
                <td>{item.quantity ?? '-'}</td>
                <td>{formatPrice(toNumericValue(item.pnl))}</td>
                <td>{formatPrice(toNumericValue(item.commission))}</td>
                <td>{extractOrderStrategy(item) ?? '-'}</td>
                <td className={styles.reasonCell}>{extractOrderReason(item) ?? '-'}</td>
                <td>
                  <button
                    type="button"
                    className={styles.linkButton}
                    onClick={() => setSelectedOrder(item)}
                  >
                    {item.order_id ?? '-'}
                  </button>
                </td>
                <td>{item.status ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {selectedOrder ? (
        <div className={styles.modalBackdrop} onClick={selectedOrderModalDismiss.handleBackdropClick}>
          <div className={styles.modal} onClick={(event) => event.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h4>订单详情</h4>
              <button type="button" className={styles.secondaryButton} onClick={() => setSelectedOrder(null)}>
                关闭
              </button>
            </div>
            <div className={styles.modalGrid}>
              <span>订单ID：{selectedOrder.order_id ?? '-'}</span>
              <span>时间：{selectedOrder.timestamp ?? '-'}</span>
              <span>资产：{selectedOrder.symbol ?? '-'}</span>
              <span>动作：{selectedOrder.action ?? '-'}</span>
              <span>数量：{selectedOrder.quantity ?? '-'}</span>
              <span>状态：{selectedOrder.status ?? '-'}</span>
              <span>策略：{extractOrderStrategy(selectedOrder) ?? '-'}</span>
              <span>退出原因：{extractOrderReason(selectedOrder) ?? '-'}</span>
            </div>
            <pre className={styles.detailsPre}>
              {JSON.stringify(selectedOrder.details ?? {}, null, 2)}
            </pre>
          </div>
        </div>
      ) : null}

      {error ? <div className={styles.error}>{error}</div> : null}
    </div>
  );
}

export default ExitEnginePage;

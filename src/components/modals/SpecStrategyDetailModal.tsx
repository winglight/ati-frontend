import {strategyCardSymbol} from '@features/dashboard/strategyCardMetrics';
import StrategyIdentity from '@components/strategy/StrategyIdentity';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import {
  fetchSpecDeploymentView,
  fetchLocalLlmProvider,
  fetchSpecRuntimeLogGroups,
  fetchSpecRiskEESummary,
  mapSpecDeploymentSummary,
  mapSpecRuntimeLogGroups,
  setSpecDeploymentEntriesPaused,
  startSpecDeployment,
  stopSpecDeployment,
  updateSpecDeployment,
  type SpecDeploymentSummary,
  type LocalLlmProviderStatus,
  type SpecPerformanceDetailResponse,
  type SpecRiskEESummaryResponse,
  type SpecRuntimeLogGroupsResponse,
  type SpecRuntimeEventSummary
} from '@services/specApi';
import { useAppSelector } from '@store/hooks';
import { todayRealizedPnl, type StrategyDailyMetric } from '@utils/strategyDailyMetric';
import { currentStrategyPositions } from '@utils/specCurrentPositions';
import { describeExitSignalObservation } from '@utils/exitSignalObservation';
import { formatTimestamp } from '@utils/formatTimestamp';
import { resolveRuntimeOverrideDefaults } from '@utils/specRuntimeDefaults';
import { subscribeWebSocket } from '@services/websocketHub';
import styles from './SpecStrategyDetailModal.module.css';
import i18n, { useTranslation } from '@i18n';
import { instrumentDisplayLabel, resolveInstrumentTypeHint } from '@utils/instruments';
import { newestRuntimeEventFirst, resolveSpecStrategyAlert,
  runtimeDecisionKey, runtimeRiskOutcome, specSubscriptionHealth } from '@utils/specStrategyHealth';
import { SpecStrategyAlert } from './SpecStrategyAlert';
import SpecStrategyWorkingOrders from './SpecStrategyWorkingOrders';
import { CategoryScale, Chart as ChartJS, LinearScale, LineElement, PointElement, Tooltip } from 'chart.js';
import { Line } from 'react-chartjs-2';

ChartJS.register(CategoryScale, LinearScale, LineElement, PointElement, Tooltip);
import { buildGlobalHaltLocalizedContent } from '@utils/notificationLocalization';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

type SpecStrategySelection = {
  deployment: SpecDeploymentSummary;
  packageSummary: { name: string; packageKey: string } | null;
  displayName: string;
  symbol: string;
  orderKeys: string[];
};

interface SpecStrategyDetailModalProps {
  dailyMetric?: StrategyDailyMetric | null;
  initialTab?: DetailTab;
  open: boolean;
  strategy: SpecStrategySelection | null;
  onClose: () => void;
  dashboardLogGroups?: SpecRuntimeLogGroupsResponse | null;
  toggleBusy?: boolean;
  onToggle?: (deployment: SpecDeploymentSummary) => Promise<SpecDeploymentSummary | undefined>;
  onSave?: (deploymentId: number, changes: Parameters<typeof updateSpecDeployment>[2]) => Promise<SpecDeploymentSummary>;
  onRefresh: () => Promise<void>;
  onDeploymentUpdated: (deployment: SpecDeploymentSummary) => void;
}

type EditableField = 'symbol' | 'quantity';

const mergeRuntimeLogGroups = (current: RuntimeLogGroups, incoming: RuntimeLogGroups): RuntimeLogGroups => {
  const merge = (group: LogGroupKey) => {
    const byId = new Map(current[group].map((event) => [event.id, event]));
    for (const event of incoming[group]) {
      const previous = byId.get(event.id);
      byId.set(event.id, previous ? { ...previous, ...event, payload: { ...previous.payload, ...event.payload } } : event);
    }
    return [...byId.values()].sort(newestRuntimeEventFirst).slice(0, LOG_GROUP_LIMIT);
  };
  return { subscription: incoming.subscription, processing: merge('processing'), signal: merge('signal'),
    risk: merge('risk'), order: merge('order') };
};
type LogGroupKey = 'subscription' | 'processing' | 'signal' | 'risk' | 'order';

type RuntimeLogGroups = Record<LogGroupKey, SpecRuntimeEventSummary[]>;

type DetailLoadState = {
  selectionKey: string;
  status: 'loading' | 'loaded' | 'error';
  error?: string;
};

type EventDetailRow = {
  key: string;
  label: string;
  value: string;
};

const LOG_GROUP_LIMIT = 20;
const ORDER_ROW_LIMIT = 10;
const RANGE_OPTIONS = [
  { value: 'all', en: 'Strategy history', zh: '策略历史' },
  { value: 'run', en: 'Current / last run', zh: '本次运行' },
  { value: 'day', en: 'Today', zh: '今日' },
  { value: 'week', en: 'Last 7 days', zh: '近 7 天' },
  { value: 'month', en: 'Last 30 days', zh: '近 30 天' }
] as const;
type PerformanceRange = (typeof RANGE_OPTIONS)[number]['value'];

const DETAIL_TABS = [
  { id: 'overview', en: 'Overview', zh: '总览' },
  { id: 'trades', en: 'Positions & orders', zh: '持仓与订单' },
  { id: 'performance', en: 'Performance', zh: '绩效分析' },
  { id: 'events', en: 'Runtime events', zh: '运行事件' },
  { id: 'configuration', en: 'Configuration', zh: '运行配置' }
] as const;
type DetailTab = (typeof DETAIL_TABS)[number]['id'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const asArray = (value: unknown): Array<Record<string, unknown>> =>
  Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => isRecord(item)) : [];

const formatNumber = (value?: number | null, digits = 2): string => {
  if (value == null || Number.isNaN(value)) {
    return '—';
  }
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
};

const formatInteger = (value?: number | null): string => {
  if (value == null || Number.isNaN(value)) {
    return '—';
  }
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  });
};

const formatRatio = (value?: number | null): string => {
  if (value == null || Number.isNaN(value)) {
    return '—';
  }
  return `${(value * 100).toFixed(1)}%`;
};

const formatSignedNumber = (value?: number | null, digits = 2): string => {
  if (value == null || Number.isNaN(value)) {
    return '—';
  }
  return `${value > 0 ? '+' : ''}${formatNumber(value, digits)}`;
};

const resolveRangeBounds = (
  range: PerformanceRange, deployment?: Pick<SpecDeploymentSummary, 'startedAt' | 'stoppedAt' | 'status'> | null
): { startTime?: string; endTime?: string } => {
  if (range === 'run' && deployment?.startedAt) {
    return { startTime: deployment.startedAt, endTime: deployment.status !== 'running' ? deployment.stoppedAt ?? undefined : undefined };
  }
  if (range === 'all' || range === 'run') {
    return {};
  }
  const now = new Date();
  const start = new Date(now);
  if (range === 'day') {
    start.setHours(0, 0, 0, 0);
  } else if (range === 'week') {
    start.setDate(start.getDate() - 6);
    start.setHours(0, 0, 0, 0);
  } else {
    start.setDate(start.getDate() - 29);
    start.setHours(0, 0, 0, 0);
  }
  return { startTime: start.toISOString() };
};

const compactJson = (value: unknown): string => {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

const describePayloadValue = (value: unknown): string => {
  if (value == null) {
    return '';
  }
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return compactJson(value);
};

const collectReasonTexts = (value: unknown, result: string[]) => {
  if (value == null) {
    return;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed) {
      result.push(trimmed);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectReasonTexts(item, result));
    return;
  }
  if (!isRecord(value)) {
    return;
  }
  ['reason', 'message', 'detail', 'error', 'description', 'explanation'].forEach((key) => {
    collectReasonTexts(value[key], result);
  });
  ['reasons', 'events', 'checks', 'matchedRules', 'issues', 'diagnostics'].forEach((key) => {
    collectReasonTexts(value[key], result);
  });
  ['summary', 'decision', 'guardrails', 'preEntryRisk', 'trace', 'audit'].forEach((key) => {
    collectReasonTexts(value[key], result);
  });
};

const globalHaltMetrics = (
  event: SpecRuntimeEventSummary
): Record<string, number | string | null> | null => {
  if (event.eventType !== 'risk') {
    return null;
  }
  const payload = isRecord(event.payload) ? event.payload : {};
  const candidates = [payload, ...asArray(payload.events)];
  const globalHaltEvent = candidates.find((candidate) => {
    const metrics = isRecord(candidate.metrics) ? candidate.metrics : null;
    return metrics?.event === 'GLOBAL_TRADING_HALTED';
  });
  const source = globalHaltEvent && isRecord(globalHaltEvent.metrics)
    ? globalHaltEvent.metrics
    : null;
  if (!source) {
    return null;
  }
  const metrics: Record<string, number | string | null> = {};
  Object.entries(source).forEach(([key, value]) => {
    if (typeof value === 'number' || typeof value === 'string' || value === null) {
      metrics[key] = value;
    }
  });
  const ruleId =
    readString(payload.ruleId ?? payload.rule_id) ??
    readString(globalHaltEvent?.id);
  metrics.scope =
    readString(metrics.scope) ??
    readString(payload.scope) ??
    (ruleId?.split(':')[1] || null) ??
    readString(payload.symbol);
  metrics.until = readString(metrics.until) ?? readString(metrics.halt_until);
  return metrics;
};

const localizedGlobalHaltReason = (event: SpecRuntimeEventSummary): string | null => {
  const metrics = globalHaltMetrics(event);
  if (!metrics) {
    return null;
  }
  const locale = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en')
    ? 'en'
    : 'zh';
  return buildGlobalHaltLocalizedContent(
    String(metrics.symbol ?? ''),
    metrics
  )?.[locale]?.message?.trim() || null;
};

const extractEventReasons = (event: SpecRuntimeEventSummary): string[] => {
  const globalHaltReason = localizedGlobalHaltReason(event);
  if (globalHaltReason) {
    return [globalHaltReason];
  }
  const raw: string[] = [];
  collectReasonTexts(isRecord(event.payload) ? event.payload : {}, raw);
  const seen = new Set<string>();
  const reasons: string[] = [];
  raw.forEach((item) => {
    const text = item.replace(/\s+/g, ' ').trim();
    if (!text || seen.has(text)) {
      return;
    }
    seen.add(text);
    reasons.push(text);
  });
  return reasons;
};

const workflowValidationIssueRows = (event: SpecRuntimeEventSummary): EventDetailRow[] => {
  const payload = isRecord(event.payload) ? event.payload : {};
  const issues = Array.isArray(payload.validationIssues) ? payload.validationIssues : [];
  return issues.flatMap((rawIssue, index) => {
    if (!isRecord(rawIssue)) {
      return [];
    }
    const message = readString(rawIssue.message) ?? readString(rawIssue.detail) ?? l('Validation failed', '校验失败');
    const path = readString(rawIssue.path);
    const severity = readString(rawIssue.severity);
    return [
      {
        key: `validation-issue:${index}`,
        label: l(`Validation ${severity === 'warning' ? 'warning' : 'error'} ${index + 1}`, `校验${severity === 'warning' ? '警告' : '错误'} ${index + 1}`),
        value: path ? `${path}: ${message}` : message
      }
    ];
  });
};

const summarizeEventReasons = (event: SpecRuntimeEventSummary, limit = 3): string => {
  const reasons = extractEventReasons(event);
  if (!reasons.length) {
    return '';
  }
  const summary = reasons.slice(0, limit).join('；');
  return reasons.length > limit ? l(`${summary}; ${reasons.length - limit} more`, `${summary}；另 ${reasons.length - limit} 条`) : summary;
};

const isRiskEventSkipped = (
  event: SpecRuntimeEventSummary,
  payload: Record<string, unknown>
): boolean => {
  if (event.eventType !== 'risk') {
    return false;
  }
  const status = String(payload.status ?? payload.riskDecision ?? '').trim().toLowerCase();
  if (status === 'skipped' || event.eventName.toLowerCase().includes('skipped')) {
    return true;
  }
  const guardrails = isRecord(payload.guardrails) ? payload.guardrails : null;
  const preEntryRisk = isRecord(guardrails?.preEntryRisk) ? guardrails.preEntryRisk : null;
  const diagnostics = isRecord(preEntryRisk?.diagnostics)
    ? preEntryRisk.diagnostics
    : isRecord(payload.diagnostics)
      ? payload.diagnostics
      : null;
  if (diagnostics?.skipped === true || preEntryRisk?.skipped === true || payload.skipped === true) {
    return true;
  }
  return extractEventReasons(event).some((reason) => /\bskipp?ed\b/i.test(reason));
};

const readString = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

export { localizeSubscriptionReason } from '@utils/specStrategyHealth';

export const buildEventSummary = (event: SpecRuntimeEventSummary): string => {
  const observation = describeExitSignalObservation(event);
  if (observation) return `${observation.label} · ${observation.message}`;
  const payload = isRecord(event.payload) ? event.payload : {};
  const summary = isRecord(payload.summary) ? payload.summary : null;
  const decisionPayload = isRecord(payload.decision) ? payload.decision : null;
  const guardrails = isRecord(payload.guardrails) ? payload.guardrails : null;
  const preEntryRisk = isRecord(guardrails?.preEntryRisk) ? guardrails.preEntryRisk : null;
  if (event.eventType === 'subscription') {
    const symbol = describePayloadValue(payload.symbol) || '—';
    const stream = describePayloadValue(payload.stream) || 'unknown';
    const timeframe = describePayloadValue(payload.timeframe);
    const status = describePayloadValue(payload.status);
    return [symbol, stream, timeframe, status].filter(Boolean).join(' · ');
  }
  if (event.eventType === 'signal') {
    const symbol = describePayloadValue(payload.symbol ?? summary?.symbol ?? decisionPayload?.symbol) || '—';
    const action = describePayloadValue(
      payload.action ?? payload.side ?? payload.latestSignalAction ?? summary?.action ?? decisionPayload?.action
    );
    const timeframe = describePayloadValue(payload.timeframe ?? summary?.timeframe ?? decisionPayload?.timeframe);
    const reason = summarizeEventReasons(event);
    return [action || event.eventName, symbol, timeframe, reason].filter(Boolean).join(' · ');
  }
  if (event.eventType === 'risk') {
    const skipped = runtimeRiskOutcome(event) === 'waiting' || (runtimeRiskOutcome(event) === null && isRiskEventSkipped(event, payload));
    const preEntryDirection = readString(preEntryRisk?.direction)?.toLowerCase();
    const preEntryAction =
      preEntryDirection === 'long' ? 'BUY' : preEntryDirection === 'short' ? 'SELL' : null;
    const rawDecision =
      describePayloadValue(payload.riskDecision) ||
      describePayloadValue(payload.status) ||
      describePayloadValue(preEntryRisk?.decision) ||
      describePayloadValue(decisionPayload?.action) ||
      describePayloadValue(summary?.action) ||
      '—';
    const decision = skipped
      ? 'Skipped'
      : rawDecision.toLowerCase() === 'allow'
        ? 'Passed'
        : rawDecision.toLowerCase() === 'block'
          ? 'Blocked'
          : rawDecision;
    const symbol = describePayloadValue(payload.symbol ?? decisionPayload?.symbol ?? summary?.symbol);
    const side = describePayloadValue(
      payload.side ??
        decisionPayload?.blockedSide ??
        decisionPayload?.blockedAction ??
        decisionPayload?.intendedSide ??
        decisionPayload?.intendedAction ??
        decisionPayload?.side ??
        (decisionPayload?.action === 'HOLD' ? preEntryAction : decisionPayload?.action) ??
        summary?.action
    );
    const reason = summarizeEventReasons(event, 2);
    return [decision, symbol, side, reason].filter(Boolean).join(' · ');
  }
  if (event.eventType === 'order') {
    const symbol = describePayloadValue(payload.symbol);
    const side = describePayloadValue(payload.side);
    const status = describePayloadValue(payload.status ?? payload.orderStatus);
    const intentType = describePayloadValue(payload.intentType);
    const reason = describePayloadValue(payload.reason ?? payload.message);
    return [symbol, side, status, intentType, reason].filter(Boolean).join(' · ') || event.eventName;
  }
  const status = describePayloadValue(payload.status);
  const reason = describePayloadValue(payload.validationSummary ?? payload.reason);
  return [status, reason].filter(Boolean).join(' · ') || event.eventName;
};

const EVENT_DETAIL_LABELS: Record<string, string> = {
  action: l('Action', '动作'),
  confidence: l('Confidence', '置信度'),
  entryPrice: l('Entry Price', '入场价'),
  error: l('Error', '错误'),
  eventName: l('Event', '事件'),
  latestSignalAction: l('Latest Action', '最新动作'),
  nodeId: l('Node', '节点'),
  nodeType: l('Node Type', '节点类型'),
  preEntryDecision: l('Pre-entry Risk', '预入场风控'),
  reason: l('Reason', '原因'),
  reasons: l('Reasons', '原因'),
  activePositions: l('Active Positions', '有效持仓数'),
  rawPositions: l('Account Records', '账户记录数'),
  maxPositions: l('Max Positions', '最大持仓数'),
  score: l('Risk Score', '风控分数'),
  allow: 'allow',
  block: 'block',
  degrade: 'degrade',
  signalCount: l('Signals', '信号数'),
  signals: l('Signals', '信号数'),
  status: l('Status', '状态'),
  symbol: 'symbol',
  timeframe: 'interval',
  timestamp: l('Time', '时间'),
  workflowId: 'workflow',
  decisionMeta: 'decision Meta',
};

const EVENT_DETAIL_ORDER = [
  'status',
  'action',
  'reason',
  'error',
  'symbol',
  'timeframe',
  'confidence',
  'entryPrice',
  'signalCount',
  'signals',
  'workflowId',
  'nodeId',
  'nodeType',
  'timestamp',
  'decisionMeta',
  'latestSignalAction',
  'eventName',
] as const;

const EVENT_DETAIL_IGNORED_KEYS = new Set([
  'deploymentId',
  'packageId',
  'versionId',
  'runId',
  'traceId',
  'traceType',
  'orderId',
  'positionGroupId',
  'correlationId',
]);

const humanizeEventKey = (value: string): string =>
  value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[._-]+/g, ' ')
    .trim();

const buildEventTitle = (event: SpecRuntimeEventSummary): string => {
  const payload = isRecord(event.payload) ? event.payload : {};
  if (event.eventName === 'workflow.node_completed') {
    return readString(payload.nodeId) ?? readString(payload.nodeType) ?? event.eventName;
  }
  if (event.eventName === 'signal.not_generated') {
    return l('No trading signal generated', '未生成交易信号');
  }
  return event.eventName || humanizeEventKey(event.eventType || 'runtime');
};

const appendEventDetailRows = (
  rows: EventDetailRow[],
  source: Record<string, unknown> | null | undefined,
  seen: Set<string>,
  sourceKey: string
) => {
  if (!source) {
    return;
  }
  for (const [key, rawValue] of Object.entries(source)) {
    if (EVENT_DETAIL_IGNORED_KEYS.has(key)) {
      continue;
    }
    if (isRecord(rawValue) && Object.keys(rawValue).length === 0) {
      continue;
    }
    const value = describePayloadValue(rawValue);
    if (!value) {
      continue;
    }
    const label = EVENT_DETAIL_LABELS[key] ?? humanizeEventKey(key);
    const marker = `${label}:${value}`;
    if (seen.has(marker)) {
      continue;
    }
    seen.add(marker);
    rows.push({ key: `${sourceKey}:${key}`, label, value });
  }
};

const buildEventDetailRows = (event: SpecRuntimeEventSummary): EventDetailRow[] => {
  const payload = isRecord(event.payload) ? event.payload : {};
  const summary = isRecord(payload.summary) ? payload.summary : null;
  const decision = isRecord(payload.decision) ? payload.decision : null;
  const stats = isRecord(payload.stats) ? payload.stats : null;
  const guardrails = isRecord(payload.guardrails) ? payload.guardrails : null;
  const preEntryRisk = isRecord(guardrails?.preEntryRisk) ? guardrails.preEntryRisk : null;
  const trace = isRecord(payload.trace) ? payload.trace : null;
  const base: Record<string, unknown> = {};
  EVENT_DETAIL_ORDER.forEach((key) => {
    if (key in payload) {
      base[key] = payload[key];
      return;
    }
    if (summary && key in summary) {
      base[key] = summary[key];
      return;
    }
    if (decision && key in decision) {
      base[key] = decision[key];
    }
  });
  if (preEntryRisk) {
    base.preEntryDecision = preEntryRisk.decision;
  }

  const rows: EventDetailRow[] = [];
  const seen = new Set<string>();
  appendEventDetailRows(rows, base, seen, 'base');
  appendEventDetailRows(rows, summary, seen, 'summary');
  appendEventDetailRows(rows, decision, seen, 'decision');
  appendEventDetailRows(rows, preEntryRisk, seen, 'preEntryRisk');
  appendEventDetailRows(rows, stats, seen, 'stats');
  appendEventDetailRows(rows, trace, seen, 'trace');
  workflowValidationIssueRows(event).forEach((row) => {
    const marker = `${row.label}:${row.value}`;
    if (!seen.has(marker)) {
      seen.add(marker);
      rows.push(row);
    }
  });
  extractEventReasons(event).forEach((reason, index) => {
    const marker = `原因:${reason}`;
    if (seen.has(marker)) {
      return;
    }
    seen.add(marker);
    rows.push({
      key: `reason:${index}`,
      label: index === 0 ? l('Reason', '原因') : l(`Reason ${index + 1}`, `原因 ${index + 1}`),
      value: reason
    });
  });

  if (!rows.length) {
    const fallback = buildEventSummary(event);
    if (fallback) {
      rows.push({ key: 'fallback:summary', label: l('Summary', '摘要'), value: fallback });
    }
  }
  return rows.slice(0, 16);
};

const buildEventMeta = (event: SpecRuntimeEventSummary): string => {
  const parts = [];
  if (event.nodeId) {
    parts.push(`node ${event.nodeId}`);
  }
  if (event.orderId) {
    parts.push(`order ${event.orderId}`);
  }
  if (event.positionGroupId) {
    parts.push(`group ${event.positionGroupId}`);
  }
  return parts.join(' · ');
};

const buildEventExtra = (event: SpecRuntimeEventSummary): string | null => {
  const payload = isRecord(event.payload) ? event.payload : {};
  const candidates: string[] = [];
  if (event.eventType === 'signal') {
    const summary = isRecord(payload.summary) ? payload.summary : null;
    const rawSignal = isRecord(payload.rawSignal) ? payload.rawSignal : null;
    const result = describePayloadValue(rawSignal?.action ?? payload.action ?? payload.side);
    if (result) {
      candidates.push(`result ${result.toUpperCase()}`);
    }
    if (summary) {
      Object.entries(summary)
        .filter(([, value]) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
        .slice(0, 4)
        .forEach(([key, value]) => {
          candidates.push(`${key}: ${String(value)}`);
        });
    }
  }
  if (event.eventType === 'risk') {
    const decision = isRecord(payload.decision) ? payload.decision : null;
    const guardrails = isRecord(payload.guardrails) ? payload.guardrails : null;
    const preEntryRisk = isRecord(guardrails?.preEntryRisk) ? guardrails.preEntryRisk : null;
    const stats = isRecord(payload.stats) ? payload.stats : null;
    const reason = summarizeEventReasons(event, 3);
    if (reason) {
      candidates.push(`reason: ${reason}`);
    }
    const workflowDecision = describePayloadValue(
      payload.riskDecision ?? payload.status ?? preEntryRisk?.decision ?? decision?.action
    );
    if (workflowDecision) {
      candidates.push(`decision: ${workflowDecision}`);
    }
    const score = describePayloadValue(preEntryRisk?.score ?? stats?.score);
    if (score) {
      candidates.push(`score: ${score}`);
    }
    const positionParts = [
      stats?.activePositions != null ? `active ${String(stats.activePositions)}` : null,
      stats?.rawPositions != null ? `raw ${String(stats.rawPositions)}` : null,
      stats?.maxPositions != null ? `max ${String(stats.maxPositions)}` : null
    ].filter(Boolean);
    if (positionParts.length) {
      candidates.push(`positions ${positionParts.join(' / ')}`);
    }
    const checks = Array.isArray(payload.events) ? payload.events : [];
    checks.slice(0, 4).forEach((item) => {
      if (!isRecord(item)) {
        return;
      }
      const name = describePayloadValue(item.ruleName ?? item.name ?? item.type);
      const status = describeRiskCheckStatus(item);
      const reason = describePayloadValue(item.reason ?? item.message);
      candidates.push([name || 'check', status, reason].filter(Boolean).join(': '));
      const metrics = isRecord(item.metrics) ? item.metrics : null;
      if (metrics) {
        const inputMetrics = ['equity', 'riskDistance', 'pointValue', 'riskPct', 'riskBudget']
          .filter((key) => key in metrics)
          .map((key) => `${key}=${metrics[key] == null ? 'missing' : String(metrics[key])}`);
        if (inputMetrics.length) {
          candidates.push(`inputs ${inputMetrics.join(' / ')}`);
        }
      }
    });
    const matchedRules = Array.isArray(payload.matchedRules) ? payload.matchedRules : [];
    if (matchedRules.length) {
      candidates.push(
        `matched ${matchedRules
          .slice(0, 4)
          .map((item) => (isRecord(item) ? describePayloadValue(item.ruleId ?? item.type ?? item.result) : describePayloadValue(item)))
          .filter(Boolean)
          .join(', ')}`
      );
    }
    const fallbackUsed = payload.fallbackUsed ?? (isRecord(payload.audit) ? payload.audit.fallbackUsed : undefined);
    if (fallbackUsed === true) {
      candidates.push('fallback used');
    }
    const shadowedAssetRules = Array.isArray(payload.shadowedAssetRules)
      ? payload.shadowedAssetRules
      : isRecord(payload.audit) && Array.isArray(payload.audit.shadowedAssetRules)
        ? payload.audit.shadowedAssetRules
        : [];
    if (shadowedAssetRules.length) {
      candidates.push(`shadowed ${shadowedAssetRules.slice(0, 3).map(String).join(', ')}`);
    }
    const eeParts = [payload.eeLayer, payload.eeRuleId, payload.eePhase, payload.exitDecision]
      .map(describePayloadValue)
      .filter(Boolean);
    if (eeParts.length) {
      candidates.push(`EE ${eeParts.join(' / ')}`);
    }
  }
  if (event.eventType === 'order') {
    const status = describePayloadValue(payload.status);
    const reason = describePayloadValue(payload.reason);
    const pnl = describePayloadValue(payload.realizedPnl ?? payload.pnl);
    if (status) {
      candidates.push(`status: ${status}`);
    }
    if (reason) {
      candidates.push(`reason: ${reason}`);
    }
    if (pnl) {
      candidates.push(`PnL: ${pnl}`);
    }
  }
  const reason = summarizeEventReasons(event);
  if (reason && candidates.length === 0) {
    candidates.push(reason);
  }
  return candidates.length ? candidates.join(' · ') : null;
};

export const describeRiskCheckStatus = (item: Record<string, unknown>): string => {
  const explicit = describePayloadValue(item.status ?? item.result);
  if (explicit) {
    return explicit;
  }
  const actions = Array.isArray(item.actions) ? item.actions : [];
  const hasBlockingAction = actions.some((action) => {
    if (!isRecord(action)) {
      return false;
    }
    const token = String(action.action ?? action.type ?? '').trim().toLowerCase();
    return token === 'block_order' || token === 'block';
  });
  const level = String(item.level ?? item.severity ?? '').trim().toLowerCase();
  if (hasBlockingAction || level === 'critical' || level === 'error') {
    return 'Blocked';
  }
  if (level === 'warning' || level === 'warn') {
    return 'Degraded';
  }
  return 'Unknown';
};

export const buildEventBadge = (
  event: SpecRuntimeEventSummary
): { label: string; className: string } => {
  const observation = describeExitSignalObservation(event);
  if (observation) return {label: observation.label, className: styles.logBadgeNeutral};
  const payload = isRecord(event.payload) ? event.payload : {};
  if (event.eventType === 'risk') {
    const decisionPayload = isRecord(payload.decision) ? payload.decision : null;
    const guardrails = isRecord(payload.guardrails) ? payload.guardrails : null;
    const preEntryRisk = isRecord(guardrails?.preEntryRisk) ? guardrails.preEntryRisk : null;
    const decision = String(
      payload.riskDecision ?? payload.status ?? preEntryRisk?.decision ?? decisionPayload?.action ?? ''
    ).trim().toLowerCase();
    if (runtimeRiskOutcome(event) === 'waiting' || (runtimeRiskOutcome(event) === null && isRiskEventSkipped(event, payload))) {
      return { label: 'Skipped', className: styles.logBadgeNeutral };
    }
    if (decision === 'allow' || decision === 'passed' || decision === 'pass') {
      return { label: 'Passed', className: styles.logBadgeSuccess };
    }
    if (runtimeRiskOutcome(event) === 'blocked' || runtimeRiskOutcome(event) === 'error') {
      return { label: runtimeRiskOutcome(event) === 'error' ? 'Error' : 'Blocked', className: styles.logBadgeDanger };
    }
    if (decision === 'degrade' || decision === 'degraded') {
      return { label: 'Degraded', className: styles.logBadgeNeutral };
    }
  }
  if (event.eventType === 'order') {
    const status = String(payload.status ?? payload.orderStatus ?? '').trim().toLowerCase();
    if (event.severity === 'error' || event.eventName.includes('failed') || event.eventName.includes('blocked') || status.includes('reject')) {
      return { label: 'Failed', className: styles.logBadgeDanger };
    }
    if (event.eventName.endsWith('_skipped') || status === 'skipped') return { label: 'Skipped', className: styles.logBadgeNeutral };
    return { label: status || l('Order', '订单'), className: styles.logBadgeSuccess };
  }
  if (event.eventType === 'signal') {
    const summary = isRecord(payload.summary) ? payload.summary : {};
    const decision = isRecord(payload.decision) ? payload.decision : {};
    const action = String(payload.action ?? payload.latestSignalAction ?? payload.signalAction ?? decision.action ?? summary.action ?? payload.side ?? '').trim().toUpperCase();
    if (action) {
      return {
        label: action,
        className:
          /^(HOLD|SKIP|SKIPPED|NO_SIGNAL)$/.test(action) ? styles.logBadgeNeutral
            : action === 'SELL' ? styles.logBadgeDanger : styles.logBadgeSuccess
      };
    }
  }
  if (event.severity === 'error' || event.severity === 'critical') {
    return { label: event.severity, className: styles.logBadgeDanger };
  }
  if (event.severity === 'warning') return { label: event.severity, className: styles.logBadgeWarning };
  return { label: event.severity || 'info', className: styles.logBadgeNeutral };
};

const createEmptyRuntimeLogGroups = (): RuntimeLogGroups => ({
  subscription: [],
  processing: [],
  signal: [],
  risk: [],
  order: []
});

const fetchRuntimeLogGroups = async (
  token: string,
  deploymentId: number,
  limit: number
): Promise<RuntimeLogGroups> => fetchSpecRuntimeLogGroups(token, deploymentId, limit);

function SpecStrategyDetailModal({
  dailyMetric,
  initialTab = 'overview',
  open,
  strategy,
  onClose,
  toggleBusy,
  onToggle,
  onSave,
  onRefresh,
  onDeploymentUpdated
}: SpecStrategyDetailModalProps) {
  useTranslation();
  const token = useAppSelector((state) => state.auth.token);
  const isAdmin = useAppSelector((state) => state.auth.user?.roles?.includes('admin') ?? false);
  const [deploymentDetail, setDeploymentDetail] = useState<SpecDeploymentSummary | null>(null);
  const [detailLoadState, setDetailLoadState] = useState<DetailLoadState | null>(null);
  const [detailRetry, setDetailRetry] = useState(0);
  const [runtimeLogGroups, setRuntimeLogGroups] = useState<RuntimeLogGroups>(createEmptyRuntimeLogGroups);
  const [riskEESummary, setRiskEESummary] = useState<SpecRiskEESummaryResponse | null>(null);
  const [performance, setPerformance] = useState<{ selectionKey: string; data: SpecPerformanceDetailResponse } | null>(null);
  const [localLlmProvider, setLocalLlmProvider] = useState<LocalLlmProviderStatus | null>(null);
  const [editingField, setEditingField] = useState<EditableField | null>(null);
  const [symbolDraft, setSymbolDraft] = useState('');
  const [amountDraft, setAmountDraft] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedRange, setSelectedRange] = useState<PerformanceRange>('all');
  const [tab, setTab] = useState<DetailTab>(initialTab);
  const [eventTarget, setEventTarget] = useState<number | null>(null);
  const [performanceRevision, setPerformanceRevision] = useState(0);
  const [performanceRefreshing, setPerformanceRefreshing] = useState(false);
  const [performanceError, setPerformanceError] = useState<string | null>(null);
  const tabId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const mutationRef = useRef(false);
  const [ordersPage, setOrdersPage] = useState(1);
  const strategyDeploymentId = strategy?.deployment.deploymentId ?? null;
  const strategyVersionId = strategy?.deployment.versionId ?? null;
  const detailSelectionKey = `${strategyDeploymentId}:${strategyVersionId}`;
  const activeDeploymentDetail =
    deploymentDetail?.deploymentId === strategyDeploymentId && deploymentDetail?.versionId === strategyVersionId
      ? deploymentDetail
      : null;
  const currentDetailLoadState = detailLoadState?.selectionKey === detailSelectionKey ? detailLoadState : null;
  const detailLoaded = currentDetailLoadState?.status === 'loaded' && activeDeploymentDetail !== null;
  const deployment = activeDeploymentDetail ?? strategy?.deployment ?? null;
  const runtimeDeployment = strategy?.deployment ?? deployment;
  const deploymentId = strategyDeploymentId;
  const loadedDetailKeyRef = useRef<string | null>(null);
  const loadedPerformanceKeyRef = useRef<string | null>(null);
  const runtimeLogLimit = LOG_GROUP_LIMIT;
  const runStartedAt = selectedRange === 'run' ? runtimeDeployment?.startedAt : undefined;
  const runStoppedAt = selectedRange === 'run' && runtimeDeployment?.status !== 'running' ? runtimeDeployment?.stoppedAt : undefined;
  const performanceQuery = useMemo(() => resolveRangeBounds(selectedRange, {
    startedAt: runStartedAt, stoppedAt: runStoppedAt, status: runStoppedAt ? 'stopped' : 'running'
  }), [runStartedAt, runStoppedAt, selectedRange]);
  const performanceSelectionKey = `${detailSelectionKey}:${selectedRange}:${ordersPage}:${runStartedAt ?? ''}:${runStoppedAt ?? ''}`;
  const performanceKey = `${performanceSelectionKey}:${performanceRevision}`;
  const runtimePushRevision = useRef(0);

  useEffect(() => {
    if (!open) {
      return;
    }
    setDeploymentDetail(null);
    setDetailLoadState(null);
    setRuntimeLogGroups(createEmptyRuntimeLogGroups());
    setRiskEESummary(null);
    setPerformance(null);
    setLocalLlmProvider(null);
    setError(null);
    setEditingField(null);
    setEventTarget(null);
    setPerformanceRefreshing(false);
    setPerformanceError(null);
    loadedDetailKeyRef.current = null;
    loadedPerformanceKeyRef.current = null;
  }, [open, detailSelectionKey]);

  useEffect(() => {
    if (!open || !token || strategyDeploymentId == null || strategyVersionId == null) {
      return;
    }
    const detailKey = `${strategyDeploymentId}:${strategyVersionId}:${tab}:${detailRetry}:${performanceKey}`;
    if (loadedDetailKeyRef.current === detailKey) {
      return;
    }
    const pushRevisionAtStart = runtimePushRevision.current;
    let active = true;
    if (!activeDeploymentDetail) setDetailLoadState({ selectionKey: detailSelectionKey, status: 'loading' });
    void fetchSpecDeploymentView(token, strategyDeploymentId, tab, {
      ...performanceQuery,
      ordersPage,
    })
      .then((detailResponse) => {
        if (!active) {
          return;
        }
        const detail = detailResponse.deployment;
        if (detail.deploymentId !== strategyDeploymentId || detail.versionId !== strategyVersionId) {
          throw new Error(l(
            'The deployment or version changed while details were loading. Retry to load the selected deployment.',
            '详情加载期间 deployment 或版本发生变化，请重试加载当前选择的 deployment。'
          ));
        }
        const mergedRuntimeOverride = resolveRuntimeOverrideDefaults(
          detailResponse.bundle,
          detail.runtimeOverride ?? {}
        );
        setDeploymentDetail((current) => runtimePushRevision.current !== pushRevisionAtStart && current
          ? { ...detail, ...current, subscriptionBindings: current.subscriptionBindings.length ? current.subscriptionBindings : detail.subscriptionBindings }
          : detail);
        if (detailResponse.runtimeLogGroups) {
          const groups = detailResponse.runtimeLogGroups;
          setRuntimeLogGroups((current) => runtimePushRevision.current === pushRevisionAtStart ? groups : mergeRuntimeLogGroups(groups, current));
        }
        if (detailResponse.riskEESummary) setRiskEESummary(detailResponse.riskEESummary);
        if (detailResponse.performanceError) {
          setPerformance(null);
          const detail = detailResponse.performanceError.detail;
          const code = typeof detail === 'string' ? detail :
            detail && typeof detail === 'object' && 'code' in detail ? String(detail.code) : '';
          setPerformanceError(l('Performance and current positions are unavailable.', '绩效和当前持仓数据不可用。') +
            (code ? ` (${code})` : ''));
        } else if (detailResponse.performance) {
          setPerformance({ selectionKey: performanceSelectionKey, data: detailResponse.performance });
          setPerformanceError(null);
        }
        if (detail.deploymentValidation?.agentStrategy === true && isAdmin) {
          void fetchLocalLlmProvider(token)
            .then((provider) => {
              if (active) setLocalLlmProvider(provider);
            })
            .catch(() => {
              if (active) setLocalLlmProvider(null);
            });
        }
        setSymbolDraft(detail.symbolOverride ?? '');
        setAmountDraft(
          (() => {
            const runtimeOverride = mergedRuntimeOverride;
            const raw = runtimeOverride.quantity;
            return raw == null ? '' : String(raw);
          })()
        );
        loadedDetailKeyRef.current = detailKey;
        loadedPerformanceKeyRef.current = performanceKey;
        setDetailLoadState({ selectionKey: detailSelectionKey, status: 'loaded' });
      })
      .catch((nextError) => {
        if (!active) {
          return;
        }
        if (activeDeploymentDetail && (tab === 'performance' || tab === 'trades')) {
          setPerformance(null);
          setPerformanceError(nextError instanceof Error ? nextError.message :
            l('Performance is unavailable.', '绩效数据不可用。'));
          setDetailLoadState({ selectionKey: detailSelectionKey, status: 'loaded' });
          return;
        }
        setDetailLoadState({
          selectionKey: detailSelectionKey,
          status: 'error',
          error: nextError instanceof Error ? nextError.message : l('Failed to load SPEC details', '加载 SPEC 详情失败')
        });
      });
    return () => {
      active = false;
    };
  }, [activeDeploymentDetail, detailRetry, detailSelectionKey, isAdmin, open, ordersPage, performanceKey, performanceQuery, performanceSelectionKey, runtimeLogLimit, strategyDeploymentId, strategyVersionId, tab, token]);

  useEffect(() => {
    if (!open || !token || deploymentId == null) {
      return;
    }
    let active = true;
    const runtimeTopic = 'strategy_spec.runtime';
    const subscriptionStatusTopic = 'strategy_spec.subscription_status';
    const metricsTopic = 'strategy_spec.metrics';
    const topics = [runtimeTopic, subscriptionStatusTopic, metricsTopic];
    let opened = false;
    let subscribed = false;
    const subscription = subscribeWebSocket({
      name: `spec-runtime-${deploymentId}`,
      path: '/ws/events',
      tokenProvider: () => token,
      onOpen: () => {
        subscribed = false;
        if (subscription.send({ action: 'subscribe', topics })) {
          subscribed = true;
          if (opened) setDetailRetry((retry) => retry + 1);
          opened = true;
        }
      },
      onMessage: (raw) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return;
        }
        const envelope = parsed as Record<string, unknown>;
        if (
          envelope.type !== 'event' ||
          !topics.includes(String(envelope.event))
        ) {
          return;
        }
        const payload =
          envelope.payload && typeof envelope.payload === 'object' && !Array.isArray(envelope.payload)
            ? (envelope.payload as Record<string, unknown>)
            : null;
        const payloadDeploymentId = Number(
          payload?.deploymentId ?? payload?.deployment_id ??
            (payload?.deployment as Record<string, unknown> | undefined)?.deploymentId
        );
        if (!Number.isFinite(payloadDeploymentId) || payloadDeploymentId !== deploymentId) {
          return;
        }
        if (!active) {
          return;
        }
        if (envelope.event === metricsTopic) {
          setPerformanceRevision((revision) => revision + 1);
          return;
        }
        const updatedDeployment = mapSpecDeploymentSummary(payload?.deployment);
        if (updatedDeployment && updatedDeployment.versionId !== strategyVersionId) {
          return;
        }
        if (updatedDeployment || payload?.runtimeLogGroups) runtimePushRevision.current += 1;
        if (updatedDeployment) {
          setDeploymentDetail((current) => {
            if (!current || current.deploymentId !== updatedDeployment.deploymentId) {
              return updatedDeployment;
            }
            const reportedBindingCount = updatedDeployment.runtimeState.subscriptionBindingCount;
            const hasExplicitlyEmptyBindings =
              typeof reportedBindingCount === 'number' && reportedBindingCount === 0;
            return {
              ...current,
              ...updatedDeployment,
              subscriptionBindings:
                updatedDeployment.subscriptionBindings.length > 0 || hasExplicitlyEmptyBindings
                  ? updatedDeployment.subscriptionBindings
                  : current.subscriptionBindings
            };
          });
        }
        const updatedRuntimeLogGroups = mapSpecRuntimeLogGroups(payload?.runtimeLogGroups);
        if (updatedRuntimeLogGroups) {
          setRuntimeLogGroups((current) => mergeRuntimeLogGroups(current, updatedRuntimeLogGroups));
        }
      }
    });
    return () => {
      active = false;
      if (subscribed) {
        subscription.send({ action: 'unsubscribe', topics });
      }
      subscription.dispose();
    };
  }, [deploymentId, open, strategyVersionId, token]);

  useEffect(() => {
    setOrdersPage(1);
  }, [selectedRange, strategy?.deployment.deploymentId]);

  useEffect(() => {
    if (!open) {
      setEditingField(null);
      setDetailLoadState(null);
      setError(null);
      setRiskEESummary(null);
      loadedDetailKeyRef.current = null;
      loadedPerformanceKeyRef.current = null;
    }
  }, [open]);

  const refreshDeploymentViews = async (nextDeployment: SpecDeploymentSummary) => {
    if (!token) return;
    const pushRevisionAtStart = runtimePushRevision.current;
    const [events, runtimeRules] = await Promise.all([
      fetchRuntimeLogGroups(token, nextDeployment.deploymentId, runtimeLogLimit),
      fetchSpecRiskEESummary(token, nextDeployment.deploymentId)
    ]);
    setRuntimeLogGroups((current) => runtimePushRevision.current === pushRevisionAtStart
      ? mergeRuntimeLogGroups(current, events) : mergeRuntimeLogGroups(events, current));
    setRiskEESummary(runtimeRules);
    setPerformanceRevision((revision) => revision + 1);
  };

  const handleSaveField = async (field: EditableField) => {
    if (!token || !deployment || mutationRef.current || toggleBusy) return;
    mutationRef.current = true;
    setBusy('save');
    setError(null);
    try {
      const runtimeOverride = { ...deployment.runtimeOverride };
      if (field === 'quantity') {
        const quantity = Number(amountDraft);
        if (!Number.isFinite(quantity) || quantity <= 0) throw new Error(l('Enter a trade quantity greater than zero.', '请输入大于 0 的交易数量。'));
        runtimeOverride.quantity = quantity;
      }
      const changes = {
        symbolOverride: field === 'symbol' ? symbolDraft.trim() || null : deployment.symbolOverride ?? null,
        runtimeProfileKey: deployment.runtimeProfileKey,
        runtimeOverride
      };
      const updated = onSave ? await onSave(deployment.deploymentId, changes)
        : await updateSpecDeployment(token, deployment.deploymentId, changes);
      setDeploymentDetail(updated);
      if (!onSave) onDeploymentUpdated(updated);
      setEditingField(null);
      await Promise.all([refreshDeploymentViews(updated), onRefresh()]);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Failed to save settings.', '保存运行配置失败。'));
    } finally {
      mutationRef.current = false;
      setBusy(null);
    }
  };

  const handleToggle = async () => {
    if (!token || !deployment || mutationRef.current || toggleBusy) return;
    mutationRef.current = true;
    setBusy('toggle');
    setError(null);
    try {
      const current = deployment;
      const updated = onToggle ? await onToggle(current) : current.status === 'running'
        ? await stopSpecDeployment(token, current.deploymentId) : await startSpecDeployment(token, current.deploymentId);
      if (!updated) return;
      setDeploymentDetail(updated);
      if (!onToggle) onDeploymentUpdated(updated);
      await refreshDeploymentViews(updated);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Failed to update runtime status', '更新运行状态失败'));
    } finally {
      mutationRef.current = false;
      setBusy(null);
    }
  };

  const handleEntriesPause = async () => {
    if (!token || deployment?.status !== 'running' || mutationRef.current || toggleBusy) return;
    mutationRef.current = true;
    setBusy('entries');
    setError(null);
    try {
      const updated = await setSpecDeploymentEntriesPaused(token, deployment, !deployment.entriesPaused);
      setDeploymentDetail(updated);
      onDeploymentUpdated(updated);
      await refreshDeploymentViews(updated);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Unable to change entry status.', '无法更新开仓状态。'));
    } finally {
      mutationRef.current = false;
      setBusy(null);
    }
  };

  const runtimeMeta = useMemo(() => {
    const runtimeState = deployment?.runtimeState ?? {};
    const signalNodeIds = Array.isArray(runtimeState.signalNodeIds) ? runtimeState.signalNodeIds : [];
    return {
      signalNodeCount: signalNodeIds.length,
      stageNodeCount:
        typeof runtimeState.stageNodeCount === 'number' ? runtimeState.stageNodeCount : null,
      subscriptionBindingCount:
        typeof runtimeState.subscriptionBindingCount === 'number'
          ? runtimeState.subscriptionBindingCount
          : deployment?.subscriptionBindings?.length ?? 0,
      riskRuleCount:
        typeof runtimeState.riskRuleCount === 'number' ? runtimeState.riskRuleCount : null
    };
  }, [deployment]);

  const isAgentStrategy = deployment?.deploymentValidation?.agentStrategy === true;
  const agentRuntimeMetrics = useMemo(() => {
    if (!isAgentStrategy) return null;
    const decisions = runtimeLogGroups.signal;
    const allowed = new Set(['OPEN_LONG', 'OPEN_SHORT', 'CLOSE', 'HOLD', 'BUY', 'SELL']);
    const readAction = (event: SpecRuntimeEventSummary): string => {
      const payload = isRecord(event.payload) ? event.payload : {};
      const decision = isRecord(payload.decision) ? payload.decision : {};
      const data = isRecord(payload.data) ? payload.data : {};
      return String(payload.action ?? payload.signalAction ?? decision.action ?? data.action ?? '').trim().toUpperCase();
    };
    const durations = decisions.flatMap((event) => {
      const payload = isRecord(event.payload) ? event.payload : {};
      const raw = payload.durationMs ?? payload.duration_ms ?? payload.latencyMs ?? payload.latency_ms;
      const value = Number(raw);
      return Number.isFinite(value) && value >= 0 ? [value] : [];
    });
    const valid = decisions.filter((event) => allowed.has(readAction(event))).length;
    const latest = decisions[0] ?? null;
    return {
      calls: decisions.length,
      valid,
      invalid: Math.max(0, decisions.length - valid),
      averageLatency:
        durations.length > 0
          ? `${Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length)} ms`
          : '—',
      latestAction: latest ? readAction(latest) || 'NO_SIGNAL' : '—',
      latestAt: latest?.occurredAt ? formatTimestamp(latest.occurredAt) : '—'
    };
  }, [isAgentStrategy, runtimeLogGroups.signal]);

  const specConfigSections = useMemo(
    () => [
      {
        key: 'risk' as const,
        title: riskEESummary?.display?.risk?.title ?? 'Risk',
        meta: (
          <a href={deployment ? `/strategies?deploymentId=${deployment.deploymentId}&panel=risk-ee` : '/strategies'}>
            {l('Open strategy management', '在策略管理中配置')}
          </a>
        ),
        lines: riskEESummary?.display?.risk?.lines ?? []
      },
      {
        key: 'exitEngine' as const,
        title: riskEESummary?.display?.exitEngine?.title ?? 'Exit Engine',
        meta: <span>{riskEESummary?.display?.exitEngine?.status ?? 'missing'}</span>,
        lines: riskEESummary?.display?.exitEngine?.lines ?? []
      },
      {
        key: 'execution' as const,
        title: l('Execution', '执行方式'),
        meta: <span>{l('Inherited', '继承统一执行配置')}</span>,
        lines: [l('Uses local global settings and matching account / asset order settings.', '使用本地全局配置及匹配的账户、资产订单设置。'),
          l('Manage defaults in Configuration and Broker Accounts.', '默认值在 Configuration 和 Broker Accounts 中管理。')]
      }
    ],
    [deployment, riskEESummary]
  );

  const liveDeployment = deployment;
  const healthDeployment = liveDeployment && deployment && !liveDeployment.subscriptionBindings.length &&
      liveDeployment.runtimeState.subscriptionBindingCount !== 0
    ? { ...liveDeployment, subscriptionBindings: deployment.subscriptionBindings }
    : liveDeployment;
  const healthGroups = runtimeLogGroups;
  const subscriptions = healthDeployment ? specSubscriptionHealth(healthDeployment, healthGroups) : [];
  const currentAlert = healthDeployment ? resolveSpecStrategyAlert(healthDeployment, healthGroups) : null;
  const alertEvent = currentAlert?.eventId == null ? null : runtimeLogGroups.risk.find((event) => event.id === currentAlert.eventId);
  const alert = currentAlert && alertEvent ? { ...currentAlert, detail: buildEventSummary(alertEvent) } : currentAlert;
  const eventRows = useMemo(() => buildRuntimeRows(runtimeLogGroups), [runtimeLogGroups]);
  const status = liveDeployment?.status;
  const statusLabel = status === 'running' ? (liveDeployment?.entriesPaused
    ? l('Exits only', '仅退出') : l('Running', '运行中')) : status === 'starting'
    ? l('Starting', '启动中') : status === 'stopped' ? l('Stopped', '已停止') : status === 'error'
      ? l('Error', '异常') : status || '—';
  const latestSignal = [...runtimeLogGroups.signal].sort(newestRuntimeEventFirst).find((event) =>
    (!liveDeployment?.runId || !event.runId || event.runId === liveDeployment.runId) &&
    (!liveDeployment?.startedAt || Date.parse(event.occurredAt ?? '') >= Date.parse(liveDeployment.startedAt))
  );
  const decisionBadge = latestSignal ? buildEventBadge(latestSignal).label : '—';
  const realizedToday = todayRealizedPnl(dailyMetric, deploymentId);
  const visiblePerformance = performance?.selectionKey === performanceSelectionKey ? performance.data : null;
  const positionData = visiblePerformance;
  const currentPositions = currentStrategyPositions(positionData, deploymentId);
  const openPositions = currentPositions ?? [];
  const openCount = currentPositions === null ? null : currentPositions.length;
  const positionDirection = (position: typeof openPositions[number]) =>
    position.side === 'SHORT' ? l('Short', '空头') : l('Long', '多头');
  const unavailablePosition = l('Current positions unavailable', '当前持仓数据不可用');
  const currentPosition = openPositions.length === 1
    ? `${positionDirection(openPositions[0])} ${openPositions[0].quantity}`
    : openCount == null ? unavailablePosition : openCount === 0 ? l('Flat', '空仓') : l(`${openCount} positions`, `${openCount} 个持仓`);
  // The native lot projection has no reliable current valuation yet. Do not
  // borrow a historical group's unrealized PnL for the current inventory.
  const unrealized = null;
  const ordersTotalPages = Math.max(1, Math.ceil((visiblePerformance?.ordersTotal ?? 0) / ORDER_ROW_LIMIT));

  const openTab = (next: DetailTab, eventId?: number) => {
    setEventTarget(eventId ?? null);
    setTab(next);
    requestAnimationFrame(() => panelRef.current?.focus());
  };
  const rangeControl = (
    <label className={styles.headerSelectLabel}>
      {l('Reporting period', '统计范围')}
      <select className={styles.headerSelect} value={selectedRange} onChange={(event) => {
        setOrdersPage(1);
        setSelectedRange(event.target.value as PerformanceRange);
      }}>
        {RANGE_OPTIONS.map((option) => <option key={option.value} value={option.value}
          disabled={option.value === 'run' && !liveDeployment?.startedAt}>{l(option.en, option.zh)}</option>)}
      </select>
    </label>
  );
  const healthRows = (
    <ul className={styles.healthList}>
      {subscriptions.map(({ id, binding, label, status: health, updatedAt, reason, warning }) => (
        <li key={id}>
          <div>
            <strong>{label}</strong> <span>{String(binding.symbol ?? '')}</span>
            {tab === 'configuration' ? <small>{String(binding.subscriptionId ?? '—')}</small> : null}
          </div>
          <span>{formatTimestamp(updatedAt)}</span>
          <span className={styles.stateBadge} data-tone={warning ? 'warning' : health === 'active' ? 'success' : 'neutral'}>
            {health === 'active' ? l('Healthy', '正常') : health === 'stale' ? l('Delayed', '延迟')
              : health === 'idle' ? l('Idle', '空闲') : health === 'missing' ? l('Missing', '缺失')
                : health === 'off' ? l('Off', '已停止') : l('Unknown', '未知')}
          </span>
          {tab === 'configuration' && reason ? <small className={styles.healthReason}>{reason}</small> : null}
        </li>
      ))}
      {!subscriptions.length ? <li>{l('This deployment has no subscription bindings.', '当前策略没有数据订阅。')}</li> : null}
    </ul>
  );

  return (
      <Modal
        open={open}
        onClose={onClose}
        title={strategy?.displayName ?? l('Strategy details', '策略详情')}
        subtitle={liveDeployment ? <StrategyIdentity deployment={liveDeployment} symbol={strategyCardSymbol(liveDeployment) !== '—' ? strategyCardSymbol(liveDeployment) : strategy?.symbol}/> : undefined}
        size="lg"
        inlineHeader
        headerActions={liveDeployment ? (
          <div className={styles.headerActions}>
            <span className={styles.stateBadge} data-tone={status === 'running' ? 'success' : status === 'error' ? 'danger' : 'neutral'}>{statusLabel}</span>
            {status === 'running' && isAdmin ? (
              <button type="button" className={styles.headerButton} onClick={() => void handleEntriesPause()}
                disabled={Boolean(busy || toggleBusy)}
                title={liveDeployment.entriesPaused
                  ? l('Allow this running strategy to open new positions again.', '允许当前运行的策略重新开仓。')
                  : l('Block new strategy entries. Existing orders and position exits continue.', '阻止策略提交新的开仓单，已有订单和平仓继续运行。')}>
                {busy === 'entries' ? l('Processing…', '处理中…') : liveDeployment.entriesPaused
                  ? l('Resume entries', '恢复开仓') : l('Pause entries', '暂停开仓')}
              </button>
            ) : null}
            <button type="button" className={status === 'running' ? styles.headerButton : styles.headerButtonPrimary}
              onClick={() => void handleToggle()} disabled={Boolean(busy || toggleBusy || status === 'starting')}
              title={status === 'running' ? l('Stop this strategy run', '停止当前策略运行') : l('Start this deployment with its saved configuration', '使用已保存配置启动此策略')}>
              {busy === 'toggle' || toggleBusy ? l('Processing…', '处理中…') : status === 'starting' ? l('Starting…', '启动中…')
                : status === 'running' ? l('Stop', '停止') : l('Start', '启动')}
            </button>
          </div>
        ) : undefined}
      >
        {error && !editingField ? <div className={styles.errorBanner} role="alert">{error}</div> : null}
        {!detailLoaded ? (
          currentDetailLoadState?.status === 'error' ? (
            <div className={styles.errorBanner} role="alert">
              <p>{l('Unable to load deployment details. Subscription and runtime status are unavailable.', '无法加载策略详情，订阅与运行状态暂不可用。')}</p>
              <p>{currentDetailLoadState.error}</p>
              <button type="button" className={styles.headerButton} onClick={() => setDetailRetry((current) => current + 1)}>{l('Retry', '重试')}</button>
            </div>
          ) : (
            <div className={styles.empty} role="status">{l('Loading deployment details…', '正在加载策略详情…')}</div>
          )
        ) : (
          <div className={styles.detailLayout}>
            {alert ? <SpecStrategyAlert alert={alert}
              action={alert.target === 'events' ? l('View runtime event', '查看运行事件') : l('View data sources', '查看数据源')}
              onAction={() => openTab(alert.target, alert.eventId)} /> : null}
            <div className={styles.detailTabs} role="tablist" aria-label={l('Strategy details', '策略详情')}>
              {DETAIL_TABS.map((item, index) => <button key={item.id} type="button" role="tab"
                id={`${tabId}-${item.id}`} aria-controls={`${tabId}-panel`} aria-selected={tab === item.id}
                tabIndex={tab === item.id ? 0 : -1} onClick={() => { setEventTarget(null); setTab(item.id); }}
                onKeyDown={(event) => {
                  const next = event.key === 'ArrowRight' ? (index + 1) % DETAIL_TABS.length :
                    event.key === 'ArrowLeft' ? (index + DETAIL_TABS.length - 1) % DETAIL_TABS.length :
                      event.key === 'Home' ? 0 : event.key === 'End' ? DETAIL_TABS.length - 1 : null;
                  if (next === null) return;
                  event.preventDefault();
                  setEventTarget(null);
                  setTab(DETAIL_TABS[next].id);
                  document.getElementById(`${tabId}-${DETAIL_TABS[next].id}`)?.focus();
                }}>{l(item.en, item.zh)}</button>)}
            </div>
            <div role="tabpanel" id={`${tabId}-panel`} aria-labelledby={`${tabId}-${tab}`}
              tabIndex={0} ref={panelRef} className={styles.tabPanel}>
              {tab === 'overview' && (
                <>
                  {performanceError ? <div className={styles.errorBanner} role="alert">
                    {performanceError} <button type="button" className={styles.headerButton}
                      onClick={() => setDetailRetry((revision) => revision + 1)}>{l('Retry', '重试')}</button>
                  </div> : null}
                  <div className={styles.keyMetrics}>
                    <DetailMetric label={l('Today’s net realized PnL', '今日净已实现盈亏')} value={formatSignedNumber(realizedToday)}
                      hint={dailyMetric?.deploymentId === deploymentId ? dailyMetric.tradingDate ? `${dailyMetric.tradingDate} · ${l('New York market day · includes fees', '纽约市场日 · 含手续费')}` : undefined : undefined} />
                    <DetailMetric label={l('Current position', '当前持仓')} value={currentPosition}
                      hint={openPositions.length === 1 ? openPositions[0].symbol : undefined} />
                    <DetailMetric label={l('Unrealized PnL', '未实现盈亏')} value={formatSignedNumber(unrealized)}
                      hint={unrealized == null ? l('No reliable valuation', '暂无可靠估值') : undefined} />
                    <DetailMetric label={l('Latest decision', '最近决策')} value={decisionBadge}
                      hint={latestSignal ? formatTimestamp(latestSignal.occurredAt) : l('No decision recorded', '暂无决策记录')} />
                  </div>
                  <section className={styles.section}>
                    <div className={styles.sectionHeader}>
                      <h3>{l('Current trading state', '当前交易状态')}</h3>
                      <button type="button" className={styles.headerButton} onClick={() => openTab('events', alert?.eventId ?? latestSignal?.id)}>
                        {l('View execution', '查看执行过程')}
                      </button>
                    </div>
                    <p className={styles.tradingState}>{status !== 'running' ? statusLabel : alert?.title ??
                      (latestSignal ? buildEventSummary(latestSignal) : l('Waiting for the first recorded decision.', '等待首条决策记录。'))}</p>
                  </section>
                  <div className={styles.overviewGrid}>
                    <section className={styles.section}>
                      <div className={styles.sectionHeader}>
                        <h3>{l('Positions & orders', '持仓与订单')}</h3>
                        <button type="button" className={styles.headerButton} onClick={() => openTab('trades')}>{l('View details', '查看明细')}</button>
                      </div>
                      {openPositions.length > 0 ? openPositions.slice(0, 3).map((group) => (
                        <p key={group.positionId} className={styles.tradingState}>{group.symbol} · {positionDirection(group)} {group.quantity}</p>
                      )) : <p className={styles.tradingState}>{currentPosition}</p>}
                      {visiblePerformance?.recentOrders[0] ? <p className={styles.secondaryLine}>{l('Latest fill', '最近成交')} · {
                        [visiblePerformance.recentOrders[0].symbol, visiblePerformance.recentOrders[0].side, formatTimestamp(visiblePerformance.recentOrders[0].executedAt)].filter(Boolean).join(' · ')
                      }</p> : null}
                    </section>
                    <section className={styles.section}>
                      <div className={styles.sectionHeader}>
                        <h3>{l('Runtime health', '运行健康')}</h3>
                        <button type="button" className={styles.headerButton} onClick={() => openTab('configuration')}>{l('View data sources', '查看数据源')}</button>
                      </div>
                      {healthRows}
                    </section>
                  </div>
                  <section className={styles.section}>
                    <div className={styles.sectionHeader}>
                      <h3>{l('Recent key events', '最近关键事件')}</h3>
                      <button type="button" className={styles.headerButton} onClick={() => openTab('events')}>{l('All events', '查看全部事件')}</button>
                    </div>
                    <ul className={styles.eventList}>
                      {mergeWaitingRows(eventRows.filter((row) => row.keyEvent)).slice(0, 3).map((row) => (
                        <li key={row.event.id}><button type="button" className={styles.eventPreview}
                          onClick={() => openTab('events', row.event.id)}>
                          <RuntimeEventHeading row={row} />
                        </button></li>
                      ))}
                    </ul>
                    {!eventRows.some((row) => row.keyEvent) && <div className={styles.emptyCompact}>{l('No key events recorded.', '暂无关键事件。')}</div>}
                  </section>
                </>
              )}
              {tab === 'performance' && (
                <div className={styles.toolbar}>
                  {rangeControl}
                  {performanceRefreshing ? <span role="status">{l('Updating…', '正在更新…')}</span> : null}
                  {performanceError ? <div role="alert">{performanceError} <button type="button" className={styles.headerButton}
                    onClick={() => setPerformanceRevision((revision) => revision + 1)}>{l('Retry', '重试')}</button></div> : null}
                </div>
              )}
              {tab === 'performance' && <StrategyPerformance performance={visiblePerformance} />}
              {tab === 'trades' && (
                <>
                  <section className={styles.section}>
                    <div className={styles.sectionHeader}><h3>{l('Open positions', '当前持仓')}</h3></div>
                    {openPositions.length ? <div className={styles.tableWrapper}><table className={styles.table}>
                      <thead><tr><th>{l('Symbol', '标的')}</th><th>{l('Side', '方向')}</th><th>{l('Quantity', '数量')}</th>
                        <th>{l('Unrealized PnL', '未实现盈亏')}</th><th>{l('Opened at', '开仓时间')}</th></tr></thead>
                      <tbody>{openPositions.map((group) => <tr key={group.positionId}>
                        <td>{instrumentDisplayLabel(group.symbol, deployment?.instrumentType, i18n.language)}</td>
                        <td>{positionDirection(group)}</td><td>{group.quantity}</td><td>{'—'}</td>
                        <td>{formatTimestamp(group.openedAt)}</td>
                      </tr>)}</tbody>
                    </table></div> : <div className={styles.emptyCompact}>{currentPositions === null ? unavailablePosition : l('No open positions.', '当前无持仓。')}</div>}
                  </section>
                  {token && deploymentId !== null && <SpecStrategyWorkingOrders key={deploymentId} token={token} deploymentId={deploymentId} />}
                  <section className={styles.section}>
                    <div className={styles.sectionHeader}><h3>{l('Filled orders', '成交订单')}</h3>
                      {visiblePerformance ? <span>{ordersPage} / {ordersTotalPages}</span> : null}</div>
                    <div className={styles.toolbar}>
                      {rangeControl}
                      {performanceRefreshing ? <span role="status">{l('Updating…', '正在更新…')}</span> : null}
                      {performanceError ? <div role="alert">{performanceError} <button type="button" className={styles.headerButton}
                        onClick={() => setPerformanceRevision((revision) => revision + 1)}>{l('Retry', '重试')}</button></div> : null}
                    </div>
                    {visiblePerformance?.recentOrders.length ? <>
                      <div className={styles.tableWrapper}><table className={styles.table}>
                        <thead><tr>{[
                          l('Order ID', '订单 ID'), l('Symbol', '标的'), l('Side', '方向'), l('Filled quantity', '成交数量'),
                          l('Average fill', '成交均价'), l('Realized PnL', '已实现盈亏'), l('Fees', '手续费'), l('Executed at', '成交时间')
                        ].map((label) => <th key={label}>{label}</th>)}</tr></thead>
                        <tbody>{visiblePerformance.recentOrders.map((order) => <tr key={order.orderId}>
                          <td>{order.orderId}</td>
                          <td>{instrumentDisplayLabel(order.symbol, resolveInstrumentTypeHint(order, order.metadata, deployment), i18n.language)}</td>
                          <td>{order.side ?? '—'}</td><td>{order.filledQuantity ?? order.quantity ?? '—'}</td>
                          <td>{formatNumber(order.avgFillPrice)}</td><td>{formatSignedNumber(order.realizedPnl)}</td>
                          <td>{formatNumber(order.commission)}</td><td>{formatTimestamp(order.executedAt ?? order.updatedAt)}</td>
                        </tr>)}</tbody>
                      </table></div>
                      <div className={styles.paginationRow}>
                        <button type="button" className={styles.headerButton} onClick={() => setOrdersPage(ordersPage - 1)}
                          disabled={ordersPage <= 1}>{l('Previous page', '上一页')}</button>
                        <button type="button" className={styles.headerButton} onClick={() => setOrdersPage(ordersPage + 1)}
                          disabled={ordersPage >= ordersTotalPages}>{l('Next page', '下一页')}</button>
                      </div>
                    </> : <div className={styles.emptyCompact}>{visiblePerformance ? l('No filled orders in this period.', '该区间没有成交订单。') : '—'}</div>}
                  </section>
                </>
              )}
              {tab === 'events' && <RuntimeEvents key={eventTarget ?? 'all'} rows={eventRows} target={eventTarget} />}
              {tab === 'configuration' && (
                <>
                  <section className={styles.section}>
                    <div className={styles.sectionHeader}><h3>{l('Data subscriptions', '数据订阅')}</h3></div>
                    {healthRows}
                  </section>
                  <section className={styles.section}>
                    <div className={styles.sectionHeader}><h3>{l('Runtime configuration', '运行配置')}</h3></div>
                    <dl className={styles.configGrid}>
                      <div><dt>{l('Symbol', '标的')}</dt><dd>{deployment?.symbolOverride || strategy?.symbol || '—'}</dd>
                        <button type="button" className={styles.headerButton} aria-disabled={Boolean(busy || toggleBusy)}
                          onClick={() => { if (busy || toggleBusy) return; setError(null); setSymbolDraft(deployment?.symbolOverride ?? ''); setEditingField('symbol'); }}>{l('Edit symbol', '修改标的')}</button></div>
                      <div><dt>{l('Trade quantity', '交易数量')}</dt><dd>{String(deployment?.runtimeOverride?.quantity ?? amountDraft) || '—'}</dd>
                        <button type="button" className={styles.headerButton} aria-disabled={Boolean(busy || toggleBusy)}
                          onClick={() => { if (busy || toggleBusy) return; setError(null); setAmountDraft(String(deployment?.runtimeOverride?.quantity ?? amountDraft)); setEditingField('quantity'); }}>{l('Edit quantity', '修改数量')}</button></div>
                      <div><dt>{l('Runtime profile', '运行配置档')}</dt><dd>{deployment?.runtimeProfileKey || '—'}</dd></div>
                      <div><dt>{l('Run started', '启动时间')}</dt><dd>{formatTimestamp(liveDeployment?.startedAt)}</dd></div>
                    </dl>
                    <details className={styles.diagnostics}>
                      <summary>{l('Risk, exits and execution', '风控、退出与执行')}</summary>
                      <div className={styles.riskEeGrid}>{specConfigSections.map((section) => (
                        <article key={section.key} className={styles.riskEeCard}>
                          <div className={styles.riskEeHeader}><strong>{section.title}</strong>{section.meta}</div>
                          <div className={styles.riskEeList}>{section.lines.map((line) => <span key={line}>{line}</span>)}</div>
                        </article>
                      ))}</div>
                    </details>
                    <details className={styles.diagnostics}>
                      <summary>{l('Runtime diagnostics', '运行诊断')}</summary>
                      <p>{l('Deployment', '部署')} #{deploymentId} · {runtimeMeta.subscriptionBindingCount} {l('subscriptions', '个订阅')} ·
                        {' '}{runtimeMeta.stageNodeCount ?? '—'} {l('stages', '个阶段')} · {runtimeMeta.signalNodeCount} {l('signal nodes', '个信号节点')} ·
                        {' '}{runtimeMeta.riskRuleCount ?? '—'} {l('risk rules', '条风控规则')}</p>
                      {isAgentStrategy && agentRuntimeMetrics ? (
                        <section className={styles.agentPanel}>
                          <div className={styles.agentPanelHeader}>
                            <strong>{l('Agent Decision Health', 'Agent 决策健康')}</strong>
                            <span>{l('Typed LLM decisions only; Risk, Exit Engine, and Order remain deterministic.', '这里只展示结构化 LLM 决策；Risk、Exit Engine 和 Order 仍由确定性运行时处理。')}</span>
                          </div>
                          <div className={styles.agentMetricGrid}>
                            <div><span>{l('Provider / model', 'Provider / 模型')}</span><strong>{localLlmProvider?.configured ? `${localLlmProvider.name} / ${localLlmProvider.model}` : isAdmin ? '—' : l('Admin only', '仅管理员可见')}</strong></div>
                            <div><span>{l('Decision calls', '决策调用')}</span><strong>{agentRuntimeMetrics.calls}</strong></div>
                            <div><span>{l('Valid responses', '合法响应')}</span><strong>{agentRuntimeMetrics.valid}</strong></div>
                            <div><span>NO_SIGNAL</span><strong>{agentRuntimeMetrics.invalid}</strong></div>
                            <div><span>{l('Average latency', '平均延迟')}</span><strong>{agentRuntimeMetrics.averageLatency}</strong></div>
                            <div><span>{l('Latest decision', '最近决策')}</span><strong>{agentRuntimeMetrics.latestAction} · {agentRuntimeMetrics.latestAt}</strong></div>
                          </div>
                        </section>
                      ) : null}
                    </details>
                  </section>
                </>
              )}
            </div>
          </div>
        )}
        <Modal open={open && editingField !== null} onClose={() => setEditingField(null)} size="md"
          title={editingField === 'symbol' ? l('Edit symbol', '修改标的') : l('Edit quantity', '修改交易数量')}>
          {error ? <div className={styles.errorBanner} role="alert">{error}</div> : null}
          <form onSubmit={(event) => { event.preventDefault(); if (editingField) void handleSaveField(editingField); }}>
            <div className={styles.configGrid}>
              <label className={styles.configField}>
                {editingField === 'symbol' ? l('Symbol override', '覆盖标的') : l('Trade quantity', '交易数量')}
                {editingField === 'symbol' ? (
                  <input className={styles.headerSelect} value={symbolDraft} placeholder={strategy?.symbol}
                    aria-describedby={`${tabId}-field-help`} onChange={(event) => setSymbolDraft(event.target.value)} />
                ) : (
                  <input className={styles.headerSelect} type="number" required min="0" step="any" value={amountDraft}
                    aria-describedby={`${tabId}-field-help`} onChange={(event) => setAmountDraft(event.target.value)} />
                )}
              </label>
            </div>
            <p id={`${tabId}-field-help`} className={styles.secondaryLine}>{editingField === 'symbol'
              ? l('Leave blank to use the strategy default. Restart a running strategy to switch its market data source.',
                  '留空使用策略默认标的。运行中的策略需重启后切换行情来源。')
              : l('Enter the number of shares or contracts per entry. This changes the size of future orders.',
                  '填写每次入场的股数或合约数，影响后续订单的数量。')}</p>
            <button type="submit" className={styles.headerButtonPrimary} disabled={Boolean(busy || toggleBusy) ||
              (editingField === 'quantity' && !(Number(amountDraft) > 0))}>
              {busy ? l('Saving…', '正在保存…') : l('Save', '保存')}
            </button>
          </form>
        </Modal>
      </Modal>
  );
}

function DetailMetric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className={styles.keyMetric}><span>{label}</span><strong>{value}</strong>{hint ? <small>{hint}</small> : null}</div>;
}

const EVENT_CATEGORIES = [
  ['key', 'Key events', '关键事件'], ['trade', 'Trading', '交易'], ['decision', 'Decisions', '决策'],
  ['risk', 'Risk & issues', '风控与异常'], ['market', 'Market data', '行情'], ['system', 'System', '系统'],
  ['all', 'All', '全部']
] as const;
type EventFilter = (typeof EVENT_CATEGORIES)[number][0];
type EventStage = 'market' | 'decision' | 'risk' | 'trade' | 'system';
type RuntimeRow = {
  event: SpecRuntimeEventSummary;
  stages: Array<{ stage: EventStage; event: SpecRuntimeEventSummary }>;
  keyEvent: boolean;
  waiting: boolean;
  count: number;
};

function buildRuntimeRows(groups: RuntimeLogGroups): RuntimeRow[] {
  const sources = [
    ['market', groups.subscription], ['system', groups.processing], ['decision', groups.signal],
    ['risk', groups.risk], ['trade', groups.order]
  ] as const;
  const buckets = new Map<string, RuntimeRow['stages']>();
  for (const [stage, events] of sources) {
    for (const event of events) {
      const decision = stage === 'market' ? null : runtimeDecisionKey(event);
      const key = decision ? `${event.runId ?? ''}:${decision}` : `event:${stage}:${event.id}`;
      const bucket = buckets.get(key) ?? [];
      if (!bucket.some((item) => item.event.id === event.id)) bucket.push({ stage, event });
      buckets.set(key, bucket);
    }
  }
  return [...buckets.values()].map((stages) => {
    const events = stages.map(({ event }) => event).sort(newestRuntimeEventFirst);
    const blocked = events.find((event) => ['blocked', 'error'].includes(runtimeRiskOutcome(event) ?? ''));
    const order = stages.filter(({ stage }) => stage === 'trade').map(({ event }) => event).sort(newestRuntimeEventFirst)[0];
    const signal = stages.filter(({ stage }) => stage === 'decision').map(({ event }) => event).sort(newestRuntimeEventFirst)[0];
    const event = blocked ?? order ?? signal ?? events[0];
    const waiting = !blocked && (!order || buildEventBadge(order).className === styles.logBadgeNeutral) && events.some((item) => runtimeRiskOutcome(item) === 'waiting' ||
      (item.eventType === 'signal' && /^(HOLD|SKIP|SKIPPED|NO_SIGNAL)$/.test(buildEventBadge(item).label.toUpperCase()))) &&
      !events.some((item) => ['error', 'critical'].includes(item.severity));
    return { event, stages, waiting, count: 1, keyEvent: Boolean(blocked || order || signal ||
      events.some((item) => item.severity === 'warning' || item.severity === 'error' || item.severity === 'critical')) };
  }).sort((a, b) => newestRuntimeEventFirst(a.event, b.event));
}

function mergeWaitingRows(rows: RuntimeRow[], preserveId?: number | null): RuntimeRow[] {
  const signature = ({ event }: RuntimeRow) => [
    event.runId, event.eventName, event.nodeId, event.payload.symbol, buildEventBadge(event).label, buildEventSummary(event)
  ].join('|');
  const result: RuntimeRow[] = [];
  for (const row of rows) {
    const previous = result[result.length - 1];
    if (previous?.waiting && row.waiting && !row.stages.some(({ event }) => event.id === preserveId) &&
      signature(previous) === signature(row)) {
      result[result.length - 1] = { ...previous, count: previous.count + 1 };
    } else {
      result.push(row);
    }
  }
  return result;
}

function RuntimeEventHeading({ row }: { row: RuntimeRow }) {
  const badge = buildEventBadge(row.event);
  return <>
    <time className={styles.logTimestamp} dateTime={row.event.occurredAt ?? undefined}>{formatTimestamp(row.event.occurredAt)}</time>
    <span className={`${styles.logSeverity} ${badge.className}`}>{badge.label}</span>
    <span className={styles.eventHeadline} title={buildEventSummary(row.event)}>{buildEventSummary(row.event)}</span>
    {row.count > 1 ? <span className={styles.repeatBadge}>×{row.count}</span> : null}
  </>;
}

function RuntimeEvents({ rows, target }: { rows: RuntimeRow[]; target: number | null }) {
  const [filter, setFilter] = useState<EventFilter>(target === null ? 'key' : 'all');
  const [search, setSearch] = useState('');
  const [merge, setMerge] = useState(true);
  const needle = search.trim().toLowerCase();
  const matchesCategory = (row: RuntimeRow) => {
    if (filter === 'all') return true;
    if (filter === 'key') return row.keyEvent;
    if (filter === 'risk') return row.stages.some(({ stage, event }) => stage === 'risk' ||
      (stage !== 'market' && ['error', 'critical'].includes(event.severity)));
    return row.stages.some(({ stage }) => stage === filter);
  };
  const filtered = rows.filter((row) => matchesCategory(row) &&
    (!needle || row.stages.some(({ event }) => [event.eventName, event.payload.symbol, buildEventSummary(event)]
      .join(' ').toLowerCase().includes(needle))));
  // Merge only adjacent events in the original stream, before filtering can hide intervening decisions.
  const visible = merge ? mergeWaitingRows(rows, target).filter((row) =>
    filtered.some((item) => item.event.id === row.event.id)) : filtered;

  return <section className={styles.section}>
    <div className={styles.sectionHeader}>
      <h3>{l('Runtime events', '运行事件')}</h3>
      <span>{l('Most recent events', '最近运行事件')}</span>
    </div>
    <div className={styles.toolbar}>
      <label className={styles.headerSelectLabel}>{l('Search events', '搜索事件')}
        <input type="search" className={styles.headerSelect} value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      <label className={styles.headerSelectLabel}><input type="checkbox" checked={merge} onChange={(event) => setMerge(event.target.checked)} />
        {l('Merge repeated waits', '合并重复等待')}
      </label>
    </div>
    <div className={styles.eventFilters} role="group" aria-label={l('Event filters', '事件筛选')}>
      {EVENT_CATEGORIES.map(([id, en, zh]) => <button key={id} className={styles.headerButton}
        type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{l(en, zh)}</button>)}
    </div>
    {visible.length ? <div className={styles.eventList}>
      {visible.map((row) => <details key={row.event.id} className={styles.eventDetails}
        open={target !== null && row.stages.some(({ event }) => event.id === target) ? true : undefined}>
        <summary><RuntimeEventHeading row={row} /></summary>
        <div className={styles.eventBody}>
          <ol className={styles.executionSteps}>
            {([
              ['market', 'Market data', '行情更新'], ['decision', 'Conditions', '条件判断'], ['risk', 'Risk check', '风控判断'],
              ['trade', 'Order result', '订单结果'], ['system', 'System', '系统']
            ] as const).map(([stage, en, zh]) => {
              const events = row.stages.filter((entry) => entry.stage === stage).map((entry) => entry.event);
              return events.length ? <li key={stage}><strong>{l(en, zh)}</strong>{events.map((event) =>
                <p key={event.id}>{buildEventSummary(event)}</p>)}</li> : null;
            })}
          </ol>
          <details className={styles.diagnostics}>
            <summary>{l('Diagnostics', '工程诊断')}</summary>
            {row.stages.map(({ stage, event }) => <div key={`${stage}:${event.id}`} className={styles.eventDiagnostic}>
              <strong>{buildEventTitle(event)}</strong>
              <p>{buildEventMeta(event)}</p>
              <dl>{buildEventDetailRows(event).map(({ key, label, value }) => (
                <div key={key}><dt>{label}</dt><dd>{value}</dd></div>
              ))}</dl>
              {buildEventExtra(event) ? <p>{buildEventExtra(event)}</p> : null}
            </div>)}
          </details>
        </div>
      </details>)}
    </div> : <div className={styles.emptyCompact}>{l('No matching events.', '没有符合条件的事件。')}</div>}
  </section>;
}

function StrategyPerformance({ performance }: { performance: SpecPerformanceDetailResponse | null }) {
  const [chartMode, setChartMode] = useState<'daily' | 'cumulative'>('daily');
  const daily = useMemo(() => [...(performance?.byDay ?? [])].sort((a, b) => a.date.localeCompare(b.date)), [performance]);
  let runningPnl = 0;
  let complete = true;
  const chartValues = daily.map(({ netPnl }) => {
    if (chartMode === 'daily') return netPnl;
    if (netPnl == null) complete = false;
    if (!complete || netPnl == null) return null;
    runningPnl += netPnl;
    return runningPnl;
  });
  return <>
    <section className={styles.section}>
      <div className={styles.sectionHeader}><h3>{l('Net realized PnL', '净已实现盈亏')}</h3></div>
      <div className={styles.performanceValue}>{formatSignedNumber(performance?.netPnl)}</div>
      <p className={styles.secondaryLine}>{l('Realized', '已实现')} {formatNumber(performance?.realizedPnl)} − {l('Fees', '手续费')} {formatNumber(performance?.commission)}</p>
      {performance?.quality?.status === 'INCOMPLETE' && <p className={styles.secondaryLine}>
        {l('Some ledger data is incomplete.', '部分账本数据不完整。')}</p>}
      <div className={styles.eventFilters} role="group" aria-label={l('Chart view', '图表视图')}>
        <button type="button" className={styles.headerButton} aria-pressed={chartMode === 'daily'}
          onClick={() => setChartMode('daily')}>{l('Daily', '每日净盈亏')}</button>
        <button type="button" className={styles.headerButton} aria-pressed={chartMode === 'cumulative'}
          onClick={() => setChartMode('cumulative')}>{l('Cumulative', '累计净盈亏')}</button>
      </div>
      {chartValues.some((value) => value != null) ? <div className={styles.performanceChart}>
        <Line role="img" aria-label={chartMode === 'daily' ? l('Daily net PnL', '每日净盈亏') : l('Cumulative net PnL', '累计净盈亏')}
          data={{ labels: daily.map(({ date }) => date), datasets: [{
            label: l('Net PnL', '净盈亏'), data: chartValues, borderColor: '#0f766e', backgroundColor: '#0f766e',
            borderWidth: 2, pointRadius: 2
          }] }}
          options={{ responsive: true, maintainAspectRatio: false, animation: false,
            scales: { x: { ticks: { maxTicksLimit: 8 } }, y: { beginAtZero: true } } }} />
      </div> : <div className={styles.emptyCompact}>{performance ? l('No daily performance data.', '该区间暂无按日绩效。') : '—'}</div>}
    </section>
    <section className={styles.section}>
      <details className={styles.diagnostics}>
        <summary>{l('Detailed trade statistics', '详细交易统计')}</summary>
        <div className={styles.keyMetrics}>
          <DetailMetric label={l('Closed trades', '已平仓交易')} value={formatInteger(performance?.tradeCount)} />
          <DetailMetric label={l('Filled orders', '成交订单')} value={formatInteger(performance?.filledOrderCount)} />
          <DetailMetric label={l('Open position groups', '未平仓持仓组')} value={formatInteger(performance?.openPositionGroupCount)} />
          <DetailMetric label={l('Closed position groups', '已平仓持仓组')} value={formatInteger(performance?.closedPositionGroupCount)} />
          <DetailMetric label={l('Win rate', '胜率')} value={formatRatio(performance?.winRate)}
            hint={performance && performance.winRate == null ? l('Insufficient closed trades', '缺少可统计的平仓交易') : undefined} />
          <DetailMetric label={l('Profit factor', '盈亏比')} value={formatNumber(performance?.profitFactor)}
            hint={performance && performance.profitFactor == null ? l('Requires usable profit and loss records', '需要可用的盈利和亏损记录') : undefined} />
          <DetailMetric label="Sharpe" value={formatNumber(performance?.sharpe)}
            hint={performance && performance.sharpe == null ? l('No verified return series', '暂无可用的收益率序列') : undefined} />
          <DetailMetric label={l('Max drawdown', '最大回撤')} value={formatNumber(performance?.maxDrawdown)}
            hint={performance && performance.maxDrawdown == null ? l('Insufficient ledger history', '账本历史不足') : undefined} />
        </div>
      </details>
    </section>
    {daily.length > 0 && <section className={styles.section}>
      <div className={styles.sectionHeader}><h3>{l('Daily performance records', '按日绩效记录')}</h3>
        <span>{l('Latest 7 recorded days in this period', '所选区间内最近 7 个有记录的交易日')}</span></div>
      <div className={styles.tableWrapper}><table className={styles.table}>
        <thead><tr><th>{l('Date', '日期')}</th><th>{l('Closed trades', '已平仓交易')}</th><th>{l('Net PnL', '净盈亏')}</th></tr></thead>
        <tbody>{daily.slice(-7).reverse().map((day) => <tr key={day.date}>
          <td>{day.date}</td><td>{day.tradeCount}</td><td>{formatSignedNumber(day.netPnl)}</td>
        </tr>)}</tbody>
      </table></div>
    </section>}
  </>;
}

export default SpecStrategyDetailModal;


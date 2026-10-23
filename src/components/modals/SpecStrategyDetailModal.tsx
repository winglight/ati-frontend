import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import {
  fetchSpecDeploymentDetail,
  fetchSpecDeploymentPerformance,
  fetchLocalLlmProvider,
  fetchSpecRuntimeLogGroups,
  fetchSpecRiskEESummary,
  mapSpecDeploymentSummary,
  mapSpecRuntimeLogGroups,
  startSpecDeployment,
  stopSpecDeployment,
  updateSpecDeployment,
  type SpecDeploymentSummary,
  type LocalLlmProviderStatus,
  type SpecPerformanceDetailResponse,
  type SpecRiskEESummaryResponse,
  type SpecRuntimeEventSummary
} from '@services/specApi';
import { useAppSelector } from '@store/hooks';
import { describeExitSignalObservation } from '@utils/exitSignalObservation';
import { formatTimestamp } from '@utils/formatTimestamp';
import { resolveRuntimeOverrideDefaults } from '@utils/specRuntimeDefaults';
import { subscribeWebSocket } from '@services/websocketHub';
import styles from './SpecStrategyDetailModal.module.css';
import i18n, { useTranslation } from '@i18n';
import { instrumentDisplayLabel, resolveInstrumentTypeHint } from '@utils/instruments';
import { resolveSpecRuntimeBlockingError } from '@utils/specRuntimeError';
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
  open: boolean;
  strategy: SpecStrategySelection | null;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onDeploymentUpdated: (deployment: SpecDeploymentSummary) => void;
}

type EditableField = 'symbol' | 'runtimeProfile' | 'quantity' | 'takeProfit' | 'stopLoss';
type LogGroupKey = 'subscription' | 'processing' | 'signal' | 'risk' | 'order';

type LogGroup = {
  key: LogGroupKey;
  title: string;
  empty: string;
  events: SpecRuntimeEventSummary[];
};

type RuntimeLogGroups = Record<LogGroupKey, SpecRuntimeEventSummary[]>;

type DetailLoadState = {
  selectionKey: string;
  status: 'loading' | 'loaded' | 'error';
  error?: string;
};

type SpecSubscriptionStatusView = {
  subscribedAt: string | null;
  refreshedAt: string | null;
  processedAt: string | null;
  stalenessSeconds: number | null;
  processingLagSeconds: number | null;
  processedUpdateDue: boolean | null;
  historyUpdateDue: boolean | null;
  missingLabel: string | null;
  failureReason: string | null;
  status: string;
  eventScore: number;
};

type OverviewRow = {
  label: string;
  value: string;
  field?: EditableField;
};

type EventDetailRow = {
  key: string;
  label: string;
  value: string;
};

const LOG_GROUP_LIMIT = 4;
const ORDER_ROW_LIMIT = 10;
const RANGE_OPTIONS = [
  { value: 'day', label: l('Today', '今日') },
  { value: 'week', label: l('Last 7 Days', '近 7 天') },
  { value: 'month', label: l('Last 30 Days', '近 30 天') },
  { value: 'all', label: l('All', '全部') }
] as const;

type PerformanceRange = (typeof RANGE_OPTIONS)[number]['value'];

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
  range: PerformanceRange
): { startTime?: string; endTime?: string } => {
  if (range === 'all') {
    return {};
  }
  const now = new Date();
  const endTime = now.toISOString();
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
  return { startTime: start.toISOString(), endTime };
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

const readTimestampString = (value: unknown): string | null => {
  const text = readString(value);
  if (text) {
    return text;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const milliseconds = value > 1_000_000_000_000 ? value : value * 1000;
    return new Date(milliseconds).toISOString();
  }
  return null;
};

const pickLatestTimestamp = (...values: Array<string | null | undefined>): string | null => {
  let latest: string | null = null;
  let latestTime = Number.NEGATIVE_INFINITY;
  values.forEach((value) => {
    if (!value) {
      return;
    }
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) {
      return;
    }
    if (parsed > latestTime) {
      latest = value;
      latestTime = parsed;
    }
  });
  return latest;
};

const subscriptionSubscriberKeys = (stream: string): string[] => {
  if (stream === 'bars') {
    return ['barSubscribers', 'bar_subscribers', 'subscribers'];
  }
  if (stream === 'ticker') {
    return ['tickerSubscribers', 'ticker_subscribers', 'subscribers'];
  }
  if (stream === 'latest_price') {
    return ['latestPriceSubscribers', 'latest_price_subscribers', 'subscribers'];
  }
  if (stream === 'dom') {
    return ['domSubscribers', 'dom_subscribers', 'subscribers'];
  }
  return ['subscribers'];
};

const readSubscriberTimestamps = (
  payload: Record<string, unknown>,
  stream: string
): { subscribedAt: string | null; pushedAt: string | null } => {
  const subscribedValues: string[] = [];
  const pushedValues: string[] = [];
  subscriptionSubscriberKeys(stream).forEach((key) => {
    asArray(payload[key]).forEach((subscriber) => {
      const subscribedAt = readTimestampString(subscriber.subscribedAt ?? subscriber.subscribed_at);
      const pushedAt = readTimestampString(
        subscriber.pushedAt ?? subscriber.pushed_at ?? subscriber.lastPushedAt ?? subscriber.last_pushed_at
      );
      if (subscribedAt) {
        subscribedValues.push(subscribedAt);
      }
      if (pushedAt) {
        pushedValues.push(pushedAt);
      }
      asArray(subscriber.attachments).forEach((attachment) => {
        const attachmentSubscribedAt = readTimestampString(attachment.subscribedAt ?? attachment.subscribed_at);
        const attachmentPushedAt = readTimestampString(
          attachment.pushedAt ?? attachment.pushed_at ?? attachment.lastPushedAt ?? attachment.last_pushed_at
        );
        if (attachmentSubscribedAt) {
          subscribedValues.push(attachmentSubscribedAt);
        }
        if (attachmentPushedAt) {
          pushedValues.push(attachmentPushedAt);
        }
      });
    });
  });
  return {
    subscribedAt: pickLatestTimestamp(...subscribedValues),
    pushedAt: pickLatestTimestamp(...pushedValues)
  };
};

const calcStalenessSeconds = (value: string | null): number | null => {
  if (!value) {
    return null;
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return Math.max(0, Math.round((Date.now() - parsed) / 1000));
};

const timeframeSeconds = (value: string | null | undefined): number | null => {
  const token = String(value ?? '').trim().toLowerCase().replace(/^bar_/, '');
  const match = token.match(/^(\d+)([smhdw])$/);
  if (!match) {
    return null;
  }
  const amount = Number.parseInt(match[1], 10);
  const factor = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 }[match[2] as 's' | 'm' | 'h' | 'd' | 'w'];
  return Number.isFinite(amount) && amount > 0 ? amount * factor : null;
};

const isSubscriptionStale = (
  stream: string,
  timeframe: string,
  stalenessSeconds: number | null | undefined
): boolean => {
  if (typeof stalenessSeconds !== 'number' || !Number.isFinite(stalenessSeconds)) {
    return false;
  }
  if (stream === 'bars') {
    const expectedSeconds = timeframeSeconds(timeframe);
    return expectedSeconds != null ? stalenessSeconds > expectedSeconds : stalenessSeconds > 120;
  }
  return stalenessSeconds > 120;
};

const subscriptionStatusRank = (status: string | null | undefined): number => {
  switch (String(status ?? '').trim().toLowerCase()) {
    case 'active':
      return 4;
    case 'idle':
      return 3;
    case 'unknown':
      return 2;
    case 'stale':
      return 1;
    case 'missing':
      return 0;
    default:
      return 2;
  }
};

const timestampScore = (...values: Array<string | null | undefined>): number => {
  let score = 0;
  values.forEach((value) => {
    if (!value) {
      return;
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > score) {
      score = parsed;
    }
  });
  return score;
};

const formatStaleness = (value: number | null): string => {
  if (value == null) {
    return '—';
  }
  const seconds = Math.max(0, Math.round(value));
  if (seconds < 60) {
    return `${seconds}s`;
  }
  if (seconds < 3600) {
    return `${Math.round(seconds / 60)}m`;
  }
  if (seconds < 86400) {
    return `${Math.round(seconds / 3600)}h`;
  }
  return `${Math.round(seconds / 86400)}d`;
};

export const localizeSubscriptionReason = (payload: Record<string, unknown>): string | null => {
  const reasonCode = readString(payload.reasonCode ?? payload.reason_code)?.toLowerCase();
  const timeframe = readString(payload.timeframe) ?? 'bars';
  const subscriptionId = readString(
    payload.subscriptionId ?? payload.subscription_id
  ) ?? 'subscription';
  const recoveryStatus = readString(
    payload.recoveryStatus ?? payload.recovery_status
  ) ?? 'none';
  switch (reasonCode) {
    case 'live_push_unprocessed':
      return l(
        `${timeframe} received a real-time market-data push, but the deployment has not processed the latest closed bar yet. The runtime will be woken to catch up.`,
        `${timeframe} 已收到 market-data 实时 push，但 deployment 尚未处理到最新已闭合 bar；系统会唤醒运行循环补跑。`
      );
    case 'history_cache_stale':
      return l(
        `${timeframe} historical bars are stale. The runtime will request fresh bars from market-data; check the live bar stream if this persists.`,
        `${timeframe} 历史 K 线已过期；策略运行会向 market-data 请求新数据。若持续如此，请检查实时 K 线流。`
      );
    case 'history_unavailable_no_push':
      return l(
        `${timeframe} historical bars are unavailable and no real-time bar push has arrived. Recovery status: ${recoveryStatus}.`,
        `${timeframe} 未加载到历史 bars，且尚未收到实时 bar push。自动恢复状态：${recoveryStatus}。`
      );
    case 'history_loaded_no_push':
      return l(
        `${timeframe} historical bars are loaded, but no new real-time push has arrived.`,
        `${timeframe} 已加载历史 bars，但还没有新的实时 push。`
      );
    case 'snapshot_unavailable':
      return l(
        `The market-data subscription snapshot is temporarily unavailable. The system is rechecking ${subscriptionId}.`,
        `market-data 订阅快照暂时不可用，系统正在重新确认 ${subscriptionId}。`
      );
    case 'subscription_missing':
      return l(
        `${subscriptionId} is missing from market-data. Recovery status: ${recoveryStatus}.`,
        `market-data 中未找到当前订阅 ${subscriptionId}，自动恢复状态：${recoveryStatus}。`
      );
    case 'market_closed': {
      const nextOpen = readString(payload.nextMarketOpenAt ?? payload.next_market_open_at);
      return l(
        `${timeframe} market is closed, so subscription delay checks are paused${nextOpen ? ` until ${formatTimestamp(nextOpen)}` : ''}.`,
        `${timeframe} 市场当前关闭，订阅延迟检查已暂停${nextOpen ? `；将在 ${formatTimestamp(nextOpen)} 开市后恢复` : ''}。`
      );
    }
    default: {
      const rawReason = readString(payload.reason) ?? readString(payload.message);
      const english = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
      if (english && rawReason && /[\u3400-\u9fff]/u.test(rawReason)) {
        return 'The subscription requires attention. Refresh the runtime status for current recovery details.';
      }
      return rawReason;
    }
  }
};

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
    const skipped = isRiskEventSkipped(event, payload);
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
    const symbol = describePayloadValue(payload.symbol) || '—';
    const side = describePayloadValue(payload.side);
    const status = describePayloadValue(payload.status);
    const intentType = describePayloadValue(payload.intentType);
    return [symbol, side, status, intentType].filter(Boolean).join(' · ');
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
    if (isRiskEventSkipped(event, payload)) {
      return { label: 'Skipped', className: styles.logBadgeWarning };
    }
    if (decision === 'allow' || decision === 'passed' || decision === 'pass') {
      return { label: 'Passed', className: styles.logBadgeSuccess };
    }
    if (decision === 'block' || decision === 'blocked' || decision === 'fail') {
      return { label: 'Blocked', className: styles.logBadgeDanger };
    }
    if (decision === 'degrade' || decision === 'degraded') {
      return { label: 'Degraded', className: styles.logBadgeNeutral };
    }
    if (decision === 'hold') {
      return { label: 'HOLD', className: styles.logBadgeWarning };
    }
  }
  if (event.eventType === 'order') {
    const status = String(payload.status ?? '').trim().toLowerCase();
    if (event.eventName.includes('failed') || event.eventName.includes('blocked') || status.includes('reject')) {
      return { label: 'Failed', className: styles.logBadgeDanger };
    }
    return { label: 'Success', className: styles.logBadgeSuccess };
  }
  if (event.eventType === 'signal') {
    const action = String(payload.action ?? payload.side ?? '').trim().toUpperCase();
    if (action) {
      return {
        label: action,
        className:
          action === 'SELL'
            ? styles.logBadgeDanger
            : action === 'HOLD'
              ? styles.logBadgeWarning
              : styles.logBadgeSuccess
      };
    }
  }
  if (event.severity === 'error' || event.severity === 'warning') {
    return { label: event.severity, className: styles.logBadgeDanger };
  }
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
  open,
  strategy,
  onClose,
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
  const [performance, setPerformance] = useState<SpecPerformanceDetailResponse | null>(null);
  const [localLlmProvider, setLocalLlmProvider] = useState<LocalLlmProviderStatus | null>(null);
  const [byDayPerformance, setByDayPerformance] = useState<SpecPerformanceDetailResponse | null>(null);
  const [editingField, setEditingField] = useState<EditableField | null>(null);
  const [symbolDraft, setSymbolDraft] = useState('');
  const [runtimeProfileDraft, setRuntimeProfileDraft] = useState('');
  const [amountDraft, setAmountDraft] = useState('');
  const [takeProfitDraft, setTakeProfitDraft] = useState('');
  const [stopLossDraft, setStopLossDraft] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedRange, setSelectedRange] = useState<PerformanceRange>('day');
  const [ordersPage, setOrdersPage] = useState(1);
  const [specConfigsExpanded, setSpecConfigsExpanded] = useState(false);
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
  const deploymentId = strategyDeploymentId;
  const loadedDetailKeyRef = useRef<string | null>(null);
  const loadedPerformanceKeyRef = useRef<string | null>(null);
  const performanceQuery = useMemo(
    () => resolveRangeBounds(selectedRange),
    [selectedRange]
  );
  const byDayPerformanceQuery = useMemo(
    () => resolveRangeBounds('week'),
    []
  );
  const runtimeLogLimit = useMemo(
    () =>
      Math.min(
        20,
        Math.max(
          LOG_GROUP_LIMIT,
          strategy?.deployment.subscriptionBindings?.length ?? 0,
          activeDeploymentDetail?.subscriptionBindings?.length ?? 0
        )
      ),
    [activeDeploymentDetail?.subscriptionBindings?.length, strategy?.deployment.subscriptionBindings?.length]
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    setDeploymentDetail(null);
    setDetailLoadState(null);
    setRuntimeLogGroups(createEmptyRuntimeLogGroups());
    setRiskEESummary(null);
    setPerformance(null);
    setByDayPerformance(null);
    setLocalLlmProvider(null);
    setError(null);
    setSpecConfigsExpanded(false);
    loadedDetailKeyRef.current = null;
    loadedPerformanceKeyRef.current = null;
  }, [open, strategyDeploymentId]);

  useEffect(() => {
    if (!open || !token || strategyDeploymentId == null || strategyVersionId == null) {
      return;
    }
    const detailKey = `${strategyDeploymentId}:${strategyVersionId}:${runtimeLogLimit}`;
    if (loadedDetailKeyRef.current === detailKey) {
      return;
    }
    const performanceKey = `${strategyDeploymentId}:${selectedRange}:${ordersPage}`;
    let active = true;
    setDetailLoadState({ selectionKey: detailSelectionKey, status: 'loading' });
    void fetchSpecDeploymentDetail(token, strategyDeploymentId, {
      ...resolveRangeBounds(selectedRange),
      ordersPage,
      ordersPageSize: ORDER_ROW_LIMIT,
      runtimeLogLimit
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
        setDeploymentDetail(detail);
        setRuntimeLogGroups(detailResponse.runtimeLogGroups);
        setRiskEESummary(detailResponse.riskEESummary);
        setPerformance(detailResponse.performance);
        setByDayPerformance(detailResponse.byDayPerformance);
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
        setRuntimeProfileDraft(detail.runtimeProfileKey);
        setAmountDraft(
          (() => {
            const runtimeOverride = mergedRuntimeOverride;
            const raw = runtimeOverride.quantity;
            return raw == null ? '' : String(raw);
          })()
        );
        setTakeProfitDraft(
          (() => {
            const raw = mergedRuntimeOverride.takeProfit ?? mergedRuntimeOverride.take_profit ?? mergedRuntimeOverride.tp;
            return raw == null ? '' : String(raw);
          })()
        );
        setStopLossDraft(
          (() => {
            const raw = mergedRuntimeOverride.stopLoss ?? mergedRuntimeOverride.stop_loss ?? mergedRuntimeOverride.sl;
            return raw == null ? '' : String(raw);
          })()
        );
        loadedDetailKeyRef.current = detailKey;
        loadedPerformanceKeyRef.current = performanceKey;
        setDetailLoadState({ selectionKey: detailSelectionKey, status: 'loaded' });
        setError(null);
      })
      .catch((nextError) => {
        if (!active) {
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
  }, [detailRetry, detailSelectionKey, isAdmin, open, ordersPage, runtimeLogLimit, selectedRange, strategyDeploymentId, strategyVersionId, token]);

  useEffect(() => {
    if (!open || !token || deploymentId == null || !activeDeploymentDetail) {
      return;
    }
    const performanceKey = `${deploymentId}:${selectedRange}:${ordersPage}`;
    if (loadedPerformanceKeyRef.current === performanceKey) {
      return;
    }
    let active = true;
    void Promise.all([
      fetchSpecDeploymentPerformance(token, deploymentId, {
        ...performanceQuery,
        ordersPage,
        ordersPageSize: ORDER_ROW_LIMIT
      }),
      fetchSpecDeploymentPerformance(token, deploymentId, {
        ...byDayPerformanceQuery,
        ordersPage: 1,
        ordersPageSize: 1
      })
    ])
      .then(([nextPerformance, nextByDayPerformance]) => {
        if (!active) {
          return;
        }
        setPerformance(nextPerformance);
        setByDayPerformance(nextByDayPerformance);
        loadedPerformanceKeyRef.current = performanceKey;
      })
      .catch((nextError) => {
        if (!active) {
          return;
        }
        setError(nextError instanceof Error ? nextError.message : l('Failed to load SPEC performance', '加载 SPEC 绩效失败'));
      });
    return () => {
      active = false;
    };
  }, [activeDeploymentDetail, byDayPerformanceQuery, deploymentId, open, ordersPage, performanceQuery, selectedRange, token]);

  useEffect(() => {
    if (!open || !token || deploymentId == null) {
      return;
    }
    let active = true;
    const runtimeTopic = 'strategy_spec.runtime';
    const subscriptionStatusTopic = 'strategy_spec.subscription_status';
    const topics = [runtimeTopic, subscriptionStatusTopic];
    let subscribed = false;
    const subscription = subscribeWebSocket({
      name: `spec-runtime-${deploymentId}`,
      path: '/ws/events',
      tokenProvider: () => token,
      onOpen: () => {
        subscribed = false;
        if (subscription.send({ action: 'subscribe', topics })) {
          subscribed = true;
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
          (envelope.event !== runtimeTopic && envelope.event !== subscriptionStatusTopic)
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
        const updatedDeployment = mapSpecDeploymentSummary(payload?.deployment);
        if (updatedDeployment && updatedDeployment.versionId !== strategyVersionId) {
          return;
        }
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
          setRuntimeLogGroups(updatedRuntimeLogGroups);
        }
        setError(null);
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
      setBusy(null);
      setRiskEESummary(null);
      loadedDetailKeyRef.current = null;
      loadedPerformanceKeyRef.current = null;
    }
  }, [open]);

  const refreshDeploymentViews = async (nextDeployment: SpecDeploymentSummary) => {
    if (!token) {
      return;
    }
    const [events, perf, rawByDayPerformance, runtimeRules] = await Promise.all([
      fetchRuntimeLogGroups(token, nextDeployment.deploymentId, runtimeLogLimit),
      fetchSpecDeploymentPerformance(token, nextDeployment.deploymentId, {
        ...performanceQuery,
        ordersPage,
        ordersPageSize: ORDER_ROW_LIMIT
      }),
      fetchSpecDeploymentPerformance(token, nextDeployment.deploymentId, {
        ...byDayPerformanceQuery,
        ordersPage: 1,
        ordersPageSize: 1
      }),
      fetchSpecRiskEESummary(token, nextDeployment.deploymentId)
    ]);
    setRuntimeLogGroups(events);
    setPerformance(perf);
    setByDayPerformance(rawByDayPerformance);
    setRiskEESummary(runtimeRules);
  };

  const handleSaveField = async (
    field: EditableField,
    options: { promptRestart?: boolean } = {}
  ) => {
    if (!token || !deployment) {
      return;
    }
    setBusy(`save-${field}`);
    setError(null);
    try {
      const runtimeOverride = (() => {
        const nextRuntimeOverride = {
          ...((deployment.runtimeOverride ?? {}) as Record<string, unknown>)
        };
        const saveOptionalNumber = (
          draft: string,
          keys: { primary: string; aliases?: string[] },
          validator?: (value: number) => boolean,
          errorMessage?: string
        ) => {
          for (const alias of keys.aliases ?? []) {
            delete nextRuntimeOverride[alias];
          }
          const trimmed = draft.trim();
          if (!trimmed) {
            delete nextRuntimeOverride[keys.primary];
            return;
          }
          const parsed = Number(trimmed);
          if (!Number.isFinite(parsed) || (validator && !validator(parsed))) {
            throw new Error(errorMessage ?? l('Enter a valid number', '请输入合法数字'));
          }
          nextRuntimeOverride[keys.primary] = parsed;
        };
        if (field === 'quantity') {
          saveOptionalNumber(
            amountDraft,
            { primary: 'quantity' },
            (value) => value > 0,
            l('Trade quantity must be a number greater than 0', '交易数量必须是大于 0 的数字')
          );
        }
        if (field === 'takeProfit') {
          saveOptionalNumber(takeProfitDraft, { primary: 'takeProfit', aliases: ['take_profit', 'tp', 'tp1'] });
        }
        if (field === 'stopLoss') {
          saveOptionalNumber(stopLossDraft, { primary: 'stopLoss', aliases: ['stop_loss', 'sl'] });
        }
        return nextRuntimeOverride;
      })();
      const previousSymbol = (deployment.symbolOverride ?? strategy?.symbol ?? '').trim().toUpperCase();
      const nextSymbolDraft = symbolDraft.trim();
      const updated = await updateSpecDeployment(token, deployment.deploymentId, {
        symbolOverride: field === 'symbol' ? nextSymbolDraft || null : deployment.symbolOverride ?? null,
        runtimeProfileKey:
          field === 'runtimeProfile' ? runtimeProfileDraft.trim() : deployment.runtimeProfileKey,
        runtimeOverride
      });
      let effectiveDeployment = updated;
      const nextSymbol = (updated.symbolOverride ?? strategy?.symbol ?? '').trim().toUpperCase();
      const shouldPromptRestart =
        field === 'symbol' &&
        options.promptRestart === true &&
        previousSymbol !== nextSymbol &&
        updated.status === 'running';
      if (shouldPromptRestart) {
        const confirmed = window.confirm(
          l(`Symbol saved as ${nextSymbol || 'default symbol'}. Deployment #${updated.deploymentId} must restart to switch to the new market-data subscription. Restart now?`, `Symbol 已保存为 ${nextSymbol || '默认标的'}。为了切换到新的市场数据订阅，需要重启 deployment #${updated.deploymentId}。是否现在重启？`)
        );
        if (confirmed) {
          setBusy('restart-symbol');
          await stopSpecDeployment(token, updated.deploymentId);
          effectiveDeployment = await startSpecDeployment(token, updated.deploymentId);
        }
      }
      setDeploymentDetail(effectiveDeployment);
      setSymbolDraft(effectiveDeployment.symbolOverride ?? '');
      setRuntimeProfileDraft(effectiveDeployment.runtimeProfileKey);
      setAmountDraft(
          (() => {
            const raw = effectiveDeployment.runtimeOverride?.quantity;
            return raw == null ? '' : String(raw);
          })()
        );
      setTakeProfitDraft(
        (() => {
          const raw =
            effectiveDeployment.runtimeOverride?.takeProfit ??
            effectiveDeployment.runtimeOverride?.take_profit ??
            effectiveDeployment.runtimeOverride?.tp;
          return raw == null ? '' : String(raw);
        })()
      );
      setStopLossDraft(
        (() => {
          const raw =
            effectiveDeployment.runtimeOverride?.stopLoss ??
            effectiveDeployment.runtimeOverride?.stop_loss ??
            effectiveDeployment.runtimeOverride?.sl;
          return raw == null ? '' : String(raw);
        })()
      );
      setEditingField(null);
      onDeploymentUpdated(effectiveDeployment);
      await refreshDeploymentViews(effectiveDeployment);
      await onRefresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Failed to save SPEC settings', '保存 SPEC 设置失败'));
    } finally {
      setBusy(null);
    }
  };

  const handleFieldKeyDown = (
    event: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
    field: EditableField
  ) => {
    if (event.key === 'Enter' && !(event.currentTarget instanceof HTMLTextAreaElement)) {
      event.preventDefault();
      void handleSaveField(field, { promptRestart: field === 'symbol' });
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setEditingField(null);
    }
  };

  const handleToggle = async () => {
    if (!token || !deployment) {
      return;
    }
    setBusy('toggle');
    setError(null);
    try {
      const updated =
        deployment.status === 'running'
          ? await stopSpecDeployment(token, deployment.deploymentId)
          : await startSpecDeployment(token, deployment.deploymentId);
      setDeploymentDetail(updated);
      onDeploymentUpdated(updated);
      const [events, perf, rawByDayPerformance, runtimeRules] = await Promise.all([
        fetchRuntimeLogGroups(token, deployment.deploymentId, runtimeLogLimit),
        fetchSpecDeploymentPerformance(token, deployment.deploymentId, {
          ...performanceQuery,
          ordersPage,
          ordersPageSize: ORDER_ROW_LIMIT
        }),
        fetchSpecDeploymentPerformance(token, deployment.deploymentId, {
          ...byDayPerformanceQuery,
          ordersPage: 1,
          ordersPageSize: 1
        }),
        fetchSpecRiskEESummary(token, deployment.deploymentId)
      ]);
      setRuntimeLogGroups(events);
      setPerformance(perf);
      setByDayPerformance(rawByDayPerformance);
      setRiskEESummary(runtimeRules);
      await onRefresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : l('Failed to update runtime status', '更新运行状态失败'));
    } finally {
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

  const overviewRows = useMemo<OverviewRow[]>(
    () =>
      deployment
        ? [
            {
              label: l('Symbol', '标的'),
              field: 'symbol',
              value: deployment.symbolOverride?.trim() || strategy?.symbol || '—'
            },
            {
              label: l('Trade Quantity', '交易数量'),
              field: 'quantity',
              value: amountDraft.trim() || '—'
            },
            { label: l('Status', '状态'), value: deployment.status || '—' },
            { label: l('Started At', '启动时间'), value: formatTimestamp(deployment.startedAt) },
            { label: l('Latest Heartbeat', '最近心跳'), value: formatTimestamp(deployment.lastHeartbeatAt) }
          ]
        : [],
    [amountDraft, deployment, strategy?.symbol]
  );
  const runtimeBlockingError = useMemo(
    () => resolveSpecRuntimeBlockingError(deployment?.runtimeState),
    [deployment?.runtimeState]
  );

  const performanceStats = useMemo(
    () => [
      { label: l('Period PnL', '区间 PnL'), value: formatNumber(performance?.netPnl ?? null) },
      { label: l('Period Trades', '区间交易'), value: formatInteger(performance?.tradeCount ?? null) },
      { label: l('Net Realized PnL', '已实现净 PnL'), value: formatNumber(performance?.netPnl ?? null) },
      { label: 'Realized', value: formatNumber(performance?.realizedPnl ?? null) },
      { label: 'Unrealized', value: formatNumber(performance?.unrealizedPnl ?? null) },
      { label: 'Commission', value: formatNumber(performance?.commission ?? null) },
      { label: 'Trades', value: formatInteger(performance?.tradeCount ?? null) },
      { label: 'Filled', value: formatInteger(performance?.filledOrderCount ?? null) },
      { label: 'Win Rate', value: formatRatio(performance?.winRate) },
      { label: 'Sharpe', value: formatNumber(performance?.sharpe ?? null, 2) },
      {
        label: 'Profit Factor',
        value:
          performance?.profitFactor == null
            ? '—'
            : Number.isFinite(performance.profitFactor)
              ? formatNumber(performance.profitFactor, 2)
              : '∞'
      },
      { label: 'Max DD', value: formatNumber(performance?.maxDrawdown ?? null) },
      {
        label: l('Position Group', '仓位组'),
        value: performance
          ? `open ${performance.openPositionGroupCount} / closed ${performance.closedPositionGroupCount}`
          : '—'
      }
    ],
    [performance]
  );

  const subscriptionBindings = useMemo(
    () => (Array.isArray(deployment?.subscriptionBindings) ? deployment.subscriptionBindings : []),
    [deployment?.subscriptionBindings]
  );

  const subscriptionStatusMap = useMemo(() => {
    const statuses = new Map<string, SpecSubscriptionStatusView>();
    runtimeLogGroups.subscription.forEach((event) => {
      const traceType = readString(event.traceType)?.toLowerCase() ?? '';
      const eventName = readString(event.eventName)?.toLowerCase() ?? '';
      if (traceType !== 'subscription_state' && !eventName.startsWith('subscription.')) {
        return;
      }
      const payload = isRecord(event.payload) ? event.payload : {};
      const symbol = readString(payload.symbol)?.toUpperCase() ?? '';
      const stream = readString(payload.stream)?.toLowerCase() ?? '';
      const timeframe = readString(payload.timeframe) ?? '';
      const subscriptionId = readString(payload.subscriptionId);
      const requestedSubscriptionId = readString(payload.requestedSubscriptionId);
      const subscriberTimestamps = readSubscriberTimestamps(payload, stream);
      const subscribedAt = pickLatestTimestamp(
        readTimestampString(payload.subscribedAt ?? payload.subscribed_at),
        subscriberTimestamps.subscribedAt
      );
      const refreshedAt = pickLatestTimestamp(
        readTimestampString(
          payload.lastPushedAt ?? payload.last_pushed_at ?? payload.pushedAt ?? payload.pushed_at
        ),
        subscriberTimestamps.pushedAt
      );
      const processedAt = readTimestampString(
        payload.lastProcessedBarAt ?? payload.last_processed_bar_at
      );
      const stalenessValue = payload.stalenessSeconds ?? payload.staleness_seconds;
      const stalenessRaw = typeof stalenessValue === 'number' || typeof stalenessValue === 'string'
        ? Number(stalenessValue)
        : null;
      const stalenessSeconds = typeof stalenessRaw === 'number' && Number.isFinite(stalenessRaw)
        ? stalenessRaw
        : calcStalenessSeconds(processedAt ?? refreshedAt ?? subscribedAt);
      const processingLagValue = payload.processingLagSeconds ?? payload.processing_lag_seconds;
      const processingLagRaw = typeof processingLagValue === 'number' || typeof processingLagValue === 'string'
        ? Number(processingLagValue)
        : null;
      const processingLagSeconds = typeof processingLagRaw === 'number' && Number.isFinite(processingLagRaw)
        ? processingLagRaw
        : calcStalenessSeconds(processedAt);
      const status = readString(payload.status)?.toLowerCase() ?? '';
      const processedUpdateDueRaw = payload.processedUpdateDue ?? payload.processed_update_due;
      const historyUpdateDueRaw = payload.historyUpdateDue ?? payload.history_update_due;
      const explicitlyCurrent =
        status === 'active' ||
        (processedUpdateDueRaw === false && historyUpdateDueRaw === false);
      const displayStalenessSeconds = Math.max(
        stalenessSeconds ?? 0,
        processingLagSeconds ?? 0
      );
      const reason = localizeSubscriptionReason(payload);
      const keys = [
        subscriptionId ? `id:${subscriptionId}` : null,
        requestedSubscriptionId ? `id:${requestedSubscriptionId}` : null,
        symbol || stream || timeframe ? `target:${symbol}::${stream}::${timeframe}` : null
      ].filter((item): item is string => Boolean(item));
      if (!keys.length) {
        return;
      }
      const item: SpecSubscriptionStatusView = {
        subscribedAt,
        refreshedAt,
        processedAt,
        stalenessSeconds: explicitlyCurrent && displayStalenessSeconds === 0
          ? 0
          : displayStalenessSeconds,
        processingLagSeconds,
        processedUpdateDue: typeof processedUpdateDueRaw === 'boolean' ? processedUpdateDueRaw : null,
        historyUpdateDue: typeof historyUpdateDueRaw === 'boolean' ? historyUpdateDueRaw : null,
        missingLabel:
          status === 'active' || refreshedAt
            ? null
            : stream
              ? stream
              : null,
        failureReason:
          status === 'active' && refreshedAt
            ? null
            : reason,
        status,
        eventScore: timestampScore(refreshedAt, processedAt, subscribedAt, event.occurredAt),
      };
      keys.forEach((key) => {
        const existing = statuses.get(key);
        if (
          !existing ||
          item.eventScore > existing.eventScore ||
          (item.eventScore === existing.eventScore &&
            subscriptionStatusRank(item.status) > subscriptionStatusRank(existing.status)) ||
          (!existing.refreshedAt && Boolean(item.refreshedAt)) ||
          (!existing.subscribedAt && Boolean(item.subscribedAt))
        ) {
          statuses.set(key, item);
        }
      });
    });
    return statuses;
  }, [runtimeLogGroups.subscription]);

  const logGroups = useMemo<LogGroup[]>(() => {
    return [
      {
        key: 'subscription',
        title: l('Data Subscription Status', '数据订阅状态'),
        empty: l('No subscription logs', '暂无订阅日志'),
        events: runtimeLogGroups.subscription
      },
      {
        key: 'processing',
        title: l('Runtime Status / Data Processing', '运行状态 / 数据处理'),
        empty: l('No runtime status logs', '暂无运行状态日志'),
        events: runtimeLogGroups.processing
      },
      {
        key: 'signal',
        title: l('Trading Signals', '交易信号'),
        empty: l('No trading signals', '暂无交易信号'),
        events: runtimeLogGroups.signal
      },
      {
        key: 'risk',
        title: l('Risk Logs', '风控日志'),
        empty: l('No risk logs', '暂无风控日志'),
        events: runtimeLogGroups.risk
      },
      {
        key: 'order',
        title: l('Order Logs', '订单日志'),
        empty: l('No order logs', '暂无订单日志'),
        events: runtimeLogGroups.order
      }
    ];
  }, [runtimeLogGroups]);

  const specConfigSections = useMemo(
    () => [
      {
        key: 'risk' as const,
        title: riskEESummary?.display?.risk?.title ?? 'Risk',
        meta: (
          <a href={deployment ? `/spec-runtime?deploymentId=${deployment.deploymentId}&panel=risk-ee` : '/spec-runtime'}>
            Open in /spec-runtime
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

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={strategy ? `${strategy.displayName} - ${instrumentDisplayLabel(strategy.symbol, strategy.deployment.instrumentType, i18n.language)}` : l('SPEC Strategy Details', 'SPEC 策略详情')}
      subtitle={
        deployment
          ? `Deployment #${deployment.deploymentId} · ${deployment.versionLabel} · ${deployment.packageName ?? strategy?.displayName ?? 'SPEC'} · ${instrumentDisplayLabel(deployment.symbolOverride || strategy?.symbol || '—', deployment.instrumentType, i18n.language)} · ${deployment.status || '—'}`
          : l('SPEC Strategy Details', 'SPEC 策略详情')
      }
      size="xl"
      headerActions={
        <div className={styles.headerActions}>
          <label className={styles.headerSelectLabel}>
            {l('Date Range', '日期范围')}
            <select
              className={styles.headerSelect}
              value={selectedRange}
              onChange={(event) => setSelectedRange(event.target.value as PerformanceRange)}
            >
              {RANGE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={styles.headerButtonPrimary}
            onClick={() => void handleToggle()}
            disabled={!deployment || busy === 'toggle' || deployment.status === 'starting'}
          >
            {busy === 'toggle'
              ? l('Processing...', '处理中...')
              : deployment?.status === 'starting'
                ? l('Warming history…', '正在加载历史数据…')
                : deployment?.status === 'running'
                  ? l('Stop', '停止')
                  : l('Start', '启动')}
          </button>
        </div>
      }
    >
      {error ? <div className={styles.errorBanner}>{error}</div> : null}
      {!detailLoaded ? (
        currentDetailLoadState?.status === 'error' ? (
          <div className={styles.errorBanner} role="alert">
            <p>{l('Unable to load deployment details. Subscription and runtime status are unavailable.', '无法加载 deployment 详情，订阅与运行状态暂不可用。')}</p>
            <p>{currentDetailLoadState.error}</p>
            <button type="button" className={styles.headerButton} onClick={() => setDetailRetry((current) => current + 1)}>
              {l('Retry', '重试')}
            </button>
          </div>
        ) : (
          <div className={styles.empty} role="status" aria-live="polite">
            {l('Loading deployment details…', '正在加载 deployment 详情…')}
          </div>
        )
      ) : (
      <div className={styles.layout}>
        <section className={styles.primaryColumn}>
          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3>{l('Runtime Overview', '运行概览')}</h3>
              <span>{l('A compact table aligned with standard strategy details shows runtime status and performance statistics.', '对齐普通策略详情，使用紧凑信息表展示运行状态与绩效统计。')}</span>
            </div>
            {runtimeBlockingError ? (
              <div className={styles.runtimeBlockingError} role="alert">
                <strong>{l('Deployment runtime blocked', 'Deployment 运行已阻塞')}</strong>
                <span>{l(runtimeBlockingError.message, runtimeBlockingError.messageZh || runtimeBlockingError.message)}</span>
                {runtimeBlockingError.detail ? <span>{runtimeBlockingError.detail}</span> : null}
                <span>
                  {l(runtimeBlockingError.guidance, runtimeBlockingError.guidanceZh || runtimeBlockingError.guidance)}
                </span>
                <small>
                  {runtimeBlockingError.code}
                  {runtimeBlockingError.occurredAt ? ` · ${formatTimestamp(runtimeBlockingError.occurredAt)}` : ''}
                </small>
              </div>
            ) : null}
            <div className={styles.infoGrid}>
              <div className={styles.infoBlock}>
                <div className={styles.blockTitle}>{l('Basic Information', '基础信息')}</div>
                <div className={styles.infoTextGrid}>
                  {overviewRows.map((row) => (
                    <div key={row.label} className={styles.infoTextItem}>
                      <div className={styles.infoLabel}>{row.label}</div>
                      <div className={styles.infoValue}>
                        {row.field ? (
                          editingField === row.field ? (
                            row.field === 'quantity' ? (
                              <input
                                className={styles.inlineInput}
                                type="number"
                                min="0"
                                step="1"
                                value={amountDraft}
                                autoFocus
                                onChange={(event) => setAmountDraft(event.target.value)}
                                onBlur={() => void handleSaveField('quantity')}
                                onKeyDown={(event) => handleFieldKeyDown(event, 'quantity')}
                              />
                            ) : (
                              <input
                                className={styles.inlineInput}
                                value={symbolDraft}
                                autoFocus
                                onChange={(event) => setSymbolDraft(event.target.value)}
                                onBlur={() => void handleSaveField('symbol')}
                                onKeyDown={(event) => handleFieldKeyDown(event, 'symbol')}
                              />
                            )
                          ) : (
                            <button
                              type="button"
                              className={styles.inlineValueButton}
                              onDoubleClick={() => setEditingField(row.field ?? null)}
                            >
                              {row.value}
                            </button>
                          )
                        ) : (
                          row.value
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className={styles.infoBlock}>
                <div className={styles.blockTitle}>{l('Performance Statistics', '绩效统计')}</div>
                <div className={styles.metricStrip}>
                  {performanceStats.map((item) => (
                    <div key={item.label} className={styles.metricPill}>
                      <span>{item.label}</span>
                      <strong>{item.value}</strong>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {isAgentStrategy && agentRuntimeMetrics ? (
              <section className={styles.agentPanel}>
                <div className={styles.agentPanelHeader}>
                  <div>
                    <strong>{l('Agent Decision Health', 'Agent 决策健康')}</strong>
                    <span>{l('Typed LLM decisions only; Risk, Exit Engine, and Order remain deterministic.', '这里只展示结构化 LLM 决策；Risk、Exit Engine 和 Order 仍由确定性运行时处理。')}</span>
                  </div>
                  <span className={`${styles.agentStatusTag} ${localLlmProvider?.configured ? styles.agentStatusReady : styles.agentStatusMissing}`}>
                    {localLlmProvider?.configured ? l('PROVIDER READY', 'PROVIDER 可用') : l('PROVIDER CHECK', '检查 PROVIDER')}
                  </span>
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

            <div className={styles.metaStrip}>
              <span>{l('Subscription Bindings:', '订阅绑定：')}{runtimeMeta.subscriptionBindingCount}</span>
              <span>{l('Stage Nodes:', '阶段节点：')}{runtimeMeta.stageNodeCount ?? '—'}</span>
              <span>{l('Signal Nodes:', '信号节点：')}{runtimeMeta.signalNodeCount}</span>
              <span>{l('Risk Rules:', '风控规则：')}{runtimeMeta.riskRuleCount ?? '—'}</span>
            </div>
            <section className={styles.specConfigPanel}>
              <div className={styles.specConfigPanelHeader}>
                <div>
                  <strong>{l('Spec Configuration', 'Spec 配置')}</strong>
                  <span>Risk / Exit Engine / Order Spec / Simulation Spec</span>
                </div>
                <button
                  type="button"
                  className={styles.riskEeToggleButton}
                  aria-expanded={specConfigsExpanded}
                  aria-label={specConfigsExpanded ? l('Collapse Spec configuration', '折叠 Spec 配置') : l('Expand Spec configuration', '展开 Spec 配置')}
                  title={specConfigsExpanded ? l('Collapse', '折叠') : l('Expand', '展开')}
                  onClick={() => setSpecConfigsExpanded((current) => !current)}
                >
                  {specConfigsExpanded ? '⌄' : '^'}
                </button>
              </div>
              {specConfigsExpanded ? (
                <div className={styles.riskEeGrid}>
                  {specConfigSections.map((section) => (
                    <article key={section.key} className={styles.riskEeCard}>
                      <div className={styles.riskEeHeader}>
                        <strong>{section.title}</strong>
                        <div className={styles.riskEeHeaderActions}>{section.meta}</div>
                      </div>
                      <div className={`${styles.riskEeList} ${styles.riskEeContent}`}>
                        {section.lines.map((line) => (
                          <span key={line}>{line}</span>
                        ))}
                      </div>
                    </article>
                  ))}
                </div>
              ) : null}
            </section>
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3>{l('Data Subscriptions', '数据订阅')}</h3>
            </div>
            {subscriptionBindings.length > 0 ? (
              <div className={styles.tableWrapper}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Subscription</th>
                      <th>Symbol</th>
                      <th>Stream</th>
                      <th>Timeframe</th>
                      <th>Realtime</th>
                      <th>Topic</th>
                      <th>Subscribed</th>
                      <th>Refreshed</th>
                      <th>Staleness</th>
                      <th>Missing</th>
                      <th>Failure</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subscriptionBindings.map((binding, index) => {
                      const subscriptionId = String(binding.subscriptionId ?? '').trim();
                      const symbol = String(binding.symbol ?? '').trim().toUpperCase();
                      const stream = String(binding.stream ?? '').trim().toLowerCase();
                      const timeframe = String(binding.timeframe ?? '').trim();
                      const status =
                        subscriptionStatusMap.get(`id:${subscriptionId}`) ??
                        subscriptionStatusMap.get(`target:${symbol}::${stream}::${timeframe}`);
                      const stale = isSubscriptionStale(stream, timeframe, status?.stalenessSeconds);
                      return (
                        <tr key={`${String(binding.subscriptionId ?? index)}`}>
                          <td>{String(binding.subscriptionId ?? '—')}</td>
                          <td>{String(binding.symbol ?? '—')}</td>
                          <td>{String(binding.stream ?? '—')}</td>
                          <td>{String(binding.timeframe ?? '—')}</td>
                          <td>{binding.realtimeRequired === true ? l('Yes', '是') : binding.realtimeRequired === false ? l('No', '否') : '—'}</td>
                          <td className={styles.topicCell}>{String(binding.topic ?? '—')}</td>
                          <td>{formatTimestamp(status?.subscribedAt ?? null)}</td>
                          <td>{formatTimestamp(status?.refreshedAt ?? null)}</td>
                          <td className={stale ? styles.statusDanger : styles.statusHealthy}>
                            {formatStaleness(status?.stalenessSeconds ?? null)}
                          </td>
                          <td>{status?.missingLabel ?? '—'}</td>
                          <td>{status?.failureReason ?? '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className={styles.empty}>{l('This deployment has no subscription bindings.', '当前 deployment 暂无订阅绑定。')}</div>
            )}
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3>{l('Runtime Logs', 'Runtime 日志')}</h3>
            </div>
            <div className={styles.logGroupGrid}>
              {logGroups.slice(0, 3).map((group) => (
                <div key={group.key} className={styles.logGroupCard}>
                  <div className={styles.logGroupHeader}>
                    <strong>{group.title}</strong>
                    <span>{l(`Latest ${LOG_GROUP_LIMIT}`, `最新 ${LOG_GROUP_LIMIT} 条`)}</span>
                  </div>
                  {group.events.length > 0 ? (
                    <ul className={styles.logList}>
                      {group.events.map((item) => (
                        <li key={item.id} className={styles.logItem}>
                          <div className={styles.logTopRow}>
                            <span className={`${styles.logSeverity} ${buildEventBadge(item).className}`}>
                              {buildEventBadge(item).label}
                            </span>
                            <span className={styles.logTimestamp}>{formatTimestamp(item.occurredAt)}</span>
                          </div>
                          <div className={styles.logTitle}>{buildEventTitle(item)}</div>
                          <div className={styles.logFieldList}>
                            {buildEventDetailRows(item).map((row) => (
                              <div key={`${item.id}-${row.key}`} className={styles.logFieldRow}>
                                <span className={styles.logFieldLabel}>{row.label}</span>
                                <span className={styles.logFieldValue}>{row.value}</span>
                              </div>
                            ))}
                          </div>
                          {buildEventMeta(item) ? <div className={styles.logMeta}>{buildEventMeta(item)}</div> : null}
                          {buildEventExtra(item) ? <div className={styles.logExtra}>{buildEventExtra(item)}</div> : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className={styles.emptyCompact}>{group.empty}</div>
                  )}
                </div>
              ))}
            </div>
          </section>
        </section>

        <section className={styles.sideColumn}>
          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3>{l('Daily Performance', '按日绩效')}</h3>
              <span>{l('Showing the latest 7 days', '固定展示最近 7 天统计')}</span>
            </div>
            {byDayPerformance?.byDay.length ? (
              <div className={styles.tableWrapper}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Trades</th>
                      <th>Net PnL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byDayPerformance.byDay
                      .slice(-7)
                      .reverse()
                      .map((day) => (
                        <tr key={day.date}>
                          <td>{day.date}</td>
                          <td>{day.tradeCount}</td>
                          <td className={day.netPnl != null && day.netPnl >= 0 ? styles.valuePositive : styles.valueNegative}>
                            {formatSignedNumber(day.netPnl)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className={styles.empty}>{l('No daily performance data.', '暂无按日绩效。')}</div>
            )}
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3>{l('Risk Logs', '风控日志')}</h3>
              <span>{l('Green is Passed, yellow is Skipped, and red is Blocked. Only key decisions are retained.', '绿色 Passed，黄色 Skipped，红色 Blocked，仅保留关键判断。')}</span>
            </div>
            {logGroups.find((item) => item.key === 'risk')?.events.length ? (
              <ul className={styles.logList}>
                {logGroups
                  .find((item) => item.key === 'risk')
                  ?.events.map((item) => (
                    <li key={item.id} className={styles.logItem}>
                      <div className={styles.logTopRow}>
                        <span className={`${styles.logSeverity} ${buildEventBadge(item).className}`}>
                          {buildEventBadge(item).label}
                        </span>
                        <span className={styles.logTimestamp}>{formatTimestamp(item.occurredAt)}</span>
                      </div>
                      <div className={styles.logTitle}>{buildEventTitle(item)}</div>
                      <div className={styles.logSummary}>{buildEventSummary(item)}</div>
                      {buildEventMeta(item) ? <div className={styles.logMeta}>{buildEventMeta(item)}</div> : null}
                      {buildEventExtra(item) ? (
                        <div className={styles.logExtra}>{buildEventExtra(item)}</div>
                      ) : null}
                    </li>
                  ))}
              </ul>
            ) : (
              <div className={styles.empty}>{l('No risk logs.', '暂无风控日志。')}</div>
            )}
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3>{l('Orders', '订单列表')}</h3>
              <span>
                {l('Page', '第')} {performance?.ordersPage ?? ordersPage} {l('of', '页 / 共')}{' '}
                {Math.max(
                  1,
                  Math.ceil((performance?.ordersTotal ?? 0) / Math.max(1, performance?.ordersPageSize ?? ORDER_ROW_LIMIT))
                )} {l('pages', '页')}
              </span>
            </div>
            {performance && performance.recentOrders.length > 0 ? (
              <>
                <div className={styles.tableWrapper}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Symbol</th>
                        <th>Side</th>
                        <th>Status</th>
                        <th>Qty</th>
                        <th>Avg Px</th>
                        <th>PnL</th>
                        <th>Commission</th>
                        <th>Executed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {performance.recentOrders.map((order) => {
                        const orderPnl = order.realizedPnl ?? order.unrealizedPnl ?? null;
                        return (
                          <tr key={order.orderId}>
                            <td>{order.orderId}</td>
                            <td>
                              {instrumentDisplayLabel(
                                order.symbol,
                                resolveInstrumentTypeHint(order, order.metadata, deployment),
                                i18n.language
                              )}
                            </td>
                            <td>{order.side ?? '—'}</td>
                            <td>{order.status ?? '—'}</td>
                            <td>{formatInteger(order.filledQuantity ?? order.quantity ?? null)}</td>
                            <td>{formatNumber(order.avgFillPrice ?? null)}</td>
                            <td className={orderPnl != null && orderPnl >= 0 ? styles.valuePositive : styles.valueNegative}>
                              {formatSignedNumber(orderPnl)}
                            </td>
                            <td>{formatNumber(order.commission ?? null)}</td>
                            <td>{formatTimestamp(order.executedAt ?? order.updatedAt)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className={styles.paginationRow}>
                  <button
                    type="button"
                    className={styles.headerButton}
                    onClick={() => setOrdersPage((current) => Math.max(1, current - 1))}
                    disabled={ordersPage <= 1}
                  >
                    {l('Previous Page', '上一页')}
                  </button>
                  <button
                    type="button"
                    className={styles.headerButton}
                    onClick={() =>
                      setOrdersPage((current) => {
                        const totalPages = Math.max(
                          1,
                          Math.ceil((performance?.ordersTotal ?? 0) / Math.max(1, performance?.ordersPageSize ?? ORDER_ROW_LIMIT))
                        );
                        return Math.min(totalPages, current + 1);
                      })
                    }
                    disabled={
                      ordersPage >=
                      Math.max(
                        1,
                        Math.ceil((performance?.ordersTotal ?? 0) / Math.max(1, performance?.ordersPageSize ?? ORDER_ROW_LIMIT))
                      )
                    }
                  >
                    {l('Next Page', '下一页')}
                  </button>
                </div>
              </>
            ) : (
              <div className={styles.empty}>{l('This deployment has no associated orders.', '当前 deployment 还没有关联订单。')}</div>
            )}
          </section>
        </section>
      </div>
      )}
    </Modal>
  );
}

export default SpecStrategyDetailModal;

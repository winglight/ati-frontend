import i18n from '@i18n';
import type { SpecDeploymentSummary, SpecRuntimeEventSummary, SpecRuntimeLogGroupsResponse } from '@services/specApi';
import { formatTimestamp } from './formatTimestamp';
import { resolveSpecRuntimeBlockingError } from './specRuntimeError';

const l = (en: string, zh: string) => (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? en : zh;
const readString = (value: unknown) => typeof value === 'string' ? value.trim() || null : null;
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const time = (value?: string | null) => Date.parse(value ?? '') || 0;
const token = (value: unknown) => readString(value)?.toLowerCase() ?? '';

export const newestRuntimeEventFirst = (a: SpecRuntimeEventSummary, b: SpecRuntimeEventSummary) =>
  time(b.occurredAt) - time(a.occurredAt) || b.id - a.id;

export const runtimeDecisionKey = (event: SpecRuntimeEventSummary) =>
  event.correlationId || readString(event.payload.decisionTraceId ?? event.payload.correlationId);

export const runtimeRiskOutcome = (event: SpecRuntimeEventSummary) => {
  const p = event.payload;
  const preEntry = record(record(p.guardrails).preEntryRisk);
  const decision = token(p.riskDecision ?? p.status ?? preEntry.decision ?? record(p.decision).action);
  if (['block', 'blocked', 'fail', 'denied', 'reject', 'rejected'].includes(decision)) return 'blocked';
  if (decision === 'error' || event.eventName === 'risk.check_failed') return 'error';
  if (['skip', 'skipped', 'hold', 'no_signal'].includes(decision) || p.skipped === true || event.eventName.endsWith('.skipped')) return 'waiting';
  if (['allow', 'passed', 'pass', 'permit', 'permitted'].includes(decision)) return 'passed';
  return null;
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

export function specSubscriptionHealth(deployment: SpecDeploymentSummary, groups?: SpecRuntimeLogGroupsResponse | null) {
  const events = [...(groups?.subscription ?? [])]
    .filter((event) => event.traceType === 'subscription_state' ||
      (event.eventName.startsWith('subscription.') && typeof event.payload.status === 'string'))
    .filter((event) => (!event.versionId || event.versionId === deployment.versionId) &&
      (!event.runId || !deployment.runId || event.runId === deployment.runId))
    .sort((a, b) => Number(b.traceType === 'subscription_state') - Number(a.traceType === 'subscription_state') || newestRuntimeEventFirst(a, b));
  return deployment.subscriptionBindings.map((binding, index) => {
    const id = readString(binding.subscriptionId);
    const symbol = token(binding.symbol);
    const stream = token(binding.stream);
    const timeframe = token(binding.timeframe ?? binding.interval ?? binding.barTimeframe);
    const event = events.find(({ payload: p }) => {
      const ids = [p.subscriptionId ?? p.subscription_id, p.requestedSubscriptionId ?? p.requested_subscription_id];
      return (id && ids.includes(id)) || (stream && token(p.stream) === stream &&
        token(p.timeframe ?? p.interval) === timeframe && token(p.symbol) === symbol);
    });
    const payload = event?.payload ?? {};
    const status = deployment.status === 'running' ? token(payload.status) || 'unknown' : 'off';
    const age = [payload.stalenessSeconds ?? payload.staleness_seconds, payload.processingLagSeconds ?? payload.processing_lag_seconds]
      .filter((value) => value !== null && value !== undefined && value !== '')
      .map(Number).filter((value) => Number.isFinite(value) && value >= 0);
    const updatedAt = readString(payload.lastPushedAt ?? payload.last_pushed_at ?? payload.refreshedAt ??
      payload.lastProcessedBarAt ?? payload.last_processed_bar_at ?? payload.lastBarAt);
    return {
      binding, id: id ?? `${symbol}:${stream}:${timeframe}:${index}`,
      label: readString(binding.timeframe ?? binding.interval ?? binding.barTimeframe) ??
        readString(binding.stream) ?? l('Market data', '行情'),
      status, updatedAt, ageSeconds: age.length ? Math.max(...age) : null,
      reason: event ? localizeSubscriptionReason(payload) : deployment.status === 'running' ? l(
        'No subscription status is available for the current run. Refresh the runtime status to check market data.',
        '尚无当前运行的订阅状态，请刷新运行状态以确认行情。'
      ) : null,
      warning: deployment.status === 'running' && ['stale', 'missing', 'unknown'].includes(status)
    };
  });
}

export interface SpecStrategyAlert {
  title: string;
  detail: string;
  tone: 'warning' | 'danger';
  target: 'configuration' | 'events';
  eventId?: number;
}

export function resolveSpecStrategyAlert(
  deployment: SpecDeploymentSummary,
  groups?: SpecRuntimeLogGroupsResponse | null
): SpecStrategyAlert | null {
  const blockingError = resolveSpecRuntimeBlockingError(deployment.runtimeState);
  if (blockingError) {
    return {
      title: l('Strategy runtime blocked', '策略运行已阻塞'),
      detail: [l(blockingError.message, blockingError.messageZh || blockingError.message), blockingError.detail,
        l(blockingError.guidance, blockingError.guidanceZh || blockingError.guidance), blockingError.code].filter(Boolean).join(' · '),
      tone: 'danger', target: 'configuration'
    };
  }
  if (deployment.status !== 'running') return null;
  const unhealthy = specSubscriptionHealth(deployment, groups).filter((row) => row.warning);
  const source = unhealthy.find((row) => row.status !== 'stale') ?? unhealthy[0];
  if (source) {
    const label = [...new Set(unhealthy.map((row) => row.label))].join(' / ');
    return {
      title: source.status === 'stale'
        ? l(`${label} market data delayed · waiting for recovery`, `${label} 行情延迟，正在等待数据恢复`)
        : l(`${label} market data requires attention`, `${label} 行情订阅异常`),
      detail: unhealthy.map((row) => [
        row.updatedAt ? l(`Last update ${formatTimestamp(row.updatedAt)}`, `最近更新 ${formatTimestamp(row.updatedAt)}`) : null,
        row.reason
      ].filter(Boolean).join(' · ')).filter(Boolean).join(' / '),
      tone: 'warning', target: 'configuration'
    };
  }
  const latest = (events: SpecRuntimeEventSummary[] = []) => events.filter((event) =>
    (!event.runId || !deployment.runId || event.runId === deployment.runId) &&
    (!event.versionId || event.versionId === deployment.versionId) &&
    (!deployment.startedAt || time(event.occurredAt) >= time(deployment.startedAt))
  ).sort(newestRuntimeEventFirst)[0];
  const risk = latest(groups?.risk);
  const signal = latest(groups?.signal);
  const riskOutcome = risk ? runtimeRiskOutcome(risk) : null;
  if (risk && (riskOutcome === 'blocked' || riskOutcome === 'error') &&
      (!signal || newestRuntimeEventFirst(risk, signal) <= 0 ||
        (runtimeDecisionKey(risk) && runtimeDecisionKey(risk) === runtimeDecisionKey(signal)))) {
    return {
      title: riskOutcome === 'error' ? l('Latest risk check failed', '最近一次风控检查失败')
        : l('Latest entry blocked by risk controls', '最近一次入场被风控拦截'),
      detail: readString(risk.payload.reason ?? risk.payload.message) ??
        l('Open the runtime event for the risk decision.', '查看运行事件中的风控判断。'),
      tone: 'danger', target: 'events', eventId: risk.id
    };
  }
  return null;
}

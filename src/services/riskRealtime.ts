import type { AppDispatch } from '@store/index';
import i18n from '@i18n';
import { pushNotification } from '@store/slices/notificationsSlice';
import {
  pushRiskEvent,
  setRiskRealtimeError,
  setRiskMetrics
} from '@store/slices/riskSlice';
import { recoverStoredSessionOrLogout } from '@store/authRecovery';
import type { RiskEventItem } from '@features/risk/types';
import { mapRiskMetrics } from './riskApi';
import type { RiskMetricsPayload } from './riskApi';
import { buildGlobalHaltLocalizedContent } from '@utils/notificationLocalization';
import {
  isAuthenticationFailureCloseEvent,
  subscribeWebSocket,
  type WebSocketSubscription
} from './websocketHub';

interface RiskRealtimeClientOptions {
  dispatch: AppDispatch;
  tokenProvider: () => string | null;
}

interface WebSocketEnvelope {
  type?: string;
  event?: string;
  payload?: unknown;
  timestamp?: string;
  topics?: string[];
  action?: string;
}

interface RiskEventPayload {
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

const toRiskEvent = (payload: RiskEventPayload): RiskEventItem => {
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

const toNotificationSeverity = (level: string): 'info' | 'warning' | 'error' => {
  switch (level) {
    case 'critical':
    case 'error':
      return 'error';
    case 'warning':
      return 'warning';
    default:
      return 'info';
  }
};

export class RiskRealtimeClient {
  private readonly dispatch: AppDispatch;
  private readonly tokenProvider: () => string | null;
  private socketHandle: WebSocketSubscription | null = null;
  private hasReportedPushFailure = false;
  private lastPushFailureNotificationAt = 0;
  private pendingPushFailureTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingPushFailureMessage: string | null = null;
  private started = false;

  private static readonly pushFailureNotificationCooldownMs = 5 * 60 * 1000;
  // A normal service/image rollout briefly interrupts the shared gateway socket.
  // Wait long enough for watchdog restart + readiness before surfacing it to the
  // user; reconnecting itself is expected and needs no alert.
  private static readonly reconnectGraceMs = 90 * 1000;

  constructor(options: RiskRealtimeClientOptions) {
    this.dispatch = options.dispatch;
    this.tokenProvider = options.tokenProvider;
  }

  async connect() {
    if (this.started) {
      return;
    }
    this.started = true;
    this.openSocket();
  }

  async disconnect() {
    this.started = false;
    this.clearPendingPushFailure();
    this.socketHandle?.dispose();
    this.socketHandle = null;
  }

  private openSocket() {
    const token = this.tokenProvider();
    if (!token) {
      this.reportPushFailure('缺少风控访问令牌，无法建立实时推送连接。');
      return;
    }
    this.socketHandle?.dispose();
    this.socketHandle = subscribeWebSocket({
      name: 'ws',
      tokenProvider: this.tokenProvider,
      onOpen: () => {
        this.clearPendingPushFailure();
        this.hasReportedPushFailure = false;
        this.dispatch(setRiskRealtimeError(undefined));
        this.send({ action: 'subscribe', topics: ['risk.alert', 'risk.metric'] });
      },
      onMessage: (data) => {
        this.handleMessage(data);
      },
      onError: () => {
        this.deferPushFailure('风控实时推送连接异常，请检查主程序与网络状态。');
      },
      onClose: (event) => {
        if (isAuthenticationFailureCloseEvent(event)) {
          this.clearPendingPushFailure();
          recoverStoredSessionOrLogout(this.dispatch);
          return;
        }
        this.deferPushFailure('风控实时推送已断开，正在尝试自动重连。');
      }
    });
  }

  private handleMessage(raw: string) {
    try {
      const payload: WebSocketEnvelope = JSON.parse(raw);
      if (payload.type === 'event' && payload.event) {
        this.handleEvent(payload.event, payload.payload);
      }
    } catch (error) {
      console.warn('无法解析风控推送：', raw, error);
    }
  }

  private handleEvent(event: string, payload: unknown) {
    if (event === 'risk.alert') {
      this.handleAlert(payload as RiskEventPayload);
      return;
    }
    if (event === 'risk.metric') {
      this.handleMetric(payload);
    }
  }

  private handleAlert(payload: RiskEventPayload | undefined) {
    if (!payload) {
      return;
    }
    const localizedContent = buildGlobalHaltLocalizedContent(payload.symbol, payload.metrics);
    const locale = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en')
      ? 'en'
      : 'zh';
    const selectedContent = localizedContent?.[locale];
    const event = toRiskEvent({
      ...payload,
      message: selectedContent?.message?.trim() || payload.message
    });
    this.dispatch(pushRiskEvent(event));
    this.dispatch(
      pushNotification({
        id: event.id,
        severity: toNotificationSeverity(event.level),
        title: selectedContent?.title?.trim() || i18n.t('notifications.risk_alert.title', {
          symbol: event.symbol
        }),
        message: event.message,
        timestamp: event.createdAt,
        channel: 'risk.alert',
        event: typeof event.metrics?.event === 'string' ? event.metrics.event : null,
        localizedContent
      })
    );
  }

  private handleMetric(payload: unknown) {
    if (!payload) {
      return;
    }
    try {
      const summary = mapRiskMetrics(payload as RiskMetricsPayload);
      this.dispatch(setRiskMetrics(summary));
    } catch (error) {
      console.warn('解析风险指标推送失败：', error);
    }
  }

  private reportPushFailure(message: string) {
    this.dispatch(setRiskRealtimeError(message));
    const now = Date.now();
    const withinCooldown =
      this.lastPushFailureNotificationAt > 0 &&
      now - this.lastPushFailureNotificationAt < RiskRealtimeClient.pushFailureNotificationCooldownMs;
    if (this.hasReportedPushFailure || withinCooldown) {
      return;
    }
    this.hasReportedPushFailure = true;
    this.lastPushFailureNotificationAt = now;
    this.dispatch(
      pushNotification({
        id: `risk-realtime-error-${now}`,
        severity: 'warning',
        title: '风控实时推送异常',
        message,
        timestamp: new Date().toISOString(),
        channel: 'risk.realtime',
        event: 'risk.realtime.disconnected'
      })
    );
  }

  private deferPushFailure(message: string) {
    this.dispatch(setRiskRealtimeError(message));
    this.pendingPushFailureMessage = message;
    if (this.pendingPushFailureTimer !== null) {
      return;
    }
    this.pendingPushFailureTimer = setTimeout(() => {
      this.pendingPushFailureTimer = null;
      if (!this.started || this.socketHandle?.isOpen()) {
        this.pendingPushFailureMessage = null;
        return;
      }
      const pendingMessage = this.pendingPushFailureMessage ?? message;
      this.pendingPushFailureMessage = null;
      this.reportPushFailure(pendingMessage);
    }, RiskRealtimeClient.reconnectGraceMs);
  }

  private clearPendingPushFailure() {
    if (this.pendingPushFailureTimer !== null) {
      clearTimeout(this.pendingPushFailureTimer);
      this.pendingPushFailureTimer = null;
    }
    this.pendingPushFailureMessage = null;
  }

  private send(message: Record<string, unknown>) {
    this.socketHandle?.send(message);
  }
}

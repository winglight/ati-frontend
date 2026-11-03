import type { AppDispatch, RootState } from '@store/index';
import { setConnectionStatus, setHeartbeat } from '@store/slices/realtimeSlice';
import { recoverStoredSessionOrLogout } from '@store/authRecovery';
import { setOrdersSnapshot, upsertOrder, updateOrder } from '@store/slices/ordersSlice';
import {
  listOrders,
  mapOrderEventToChanges,
  mapOrderRecord,
  type OrderEventPayload
} from './ordersApi';
import { refreshAccountPositions, refreshAccountSummary } from '@store/thunks/account';
import {
  isAuthenticationFailureCloseEvent,
  subscribeWebSocket,
  type WebSocketSubscription
} from './websocketHub';
import { pushNotification } from '@store/slices/notificationsSlice';
import type { NotificationItem, OrderItem } from '@features/dashboard/types';

interface OrdersRealtimeClientOptions {
  dispatch: AppDispatch;
  tokenProvider: () => string | null;
  stateProvider?: () => RootState;
  refreshDebounceMs?: number;
}

interface WebSocketEnvelope {
  type?: string;
  event?: string;
  payload?: unknown;
  timestamp?: string;
  action?: string;
  topics?: string[];
}

interface OrdersSnapshotPayload {
  orders?: unknown;
  total?: unknown;
  page?: unknown;
  page_size?: unknown;
  pageSize?: unknown;
  has_next?: unknown;
  hasNext?: unknown;
  metadata?: {
    timestamp?: unknown;
    query?: { filters?: Record<string, unknown> };
  } | null;
}

const DEFAULT_REFRESH_DEBOUNCE = 1200;
const FAILURE_NOTIFICATION_DELAY_MS = 2500;

const ORDER_STATUS_EVENTS = new Set(['filled', 'cancelled', 'canceled', 'apicancelled', 'rejected', 'inactive']);

const resolveOrderIdentifier = (payload: OrderEventPayload): string | null => {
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

const FAILURE_NOTIFICATION_STATUSES = new Set(['inactive', 'cancelled', 'canceled', 'apicancelled']);

export class OrdersRealtimeClient {
  private socketHandle: WebSocketSubscription | null = null;
  private accountRefreshTimer: number | null = null;
  private started = false;
  private pnlRefreshTimer: number | null = null;
  private pnlRevision = 0;
  private snapshotAt = 0;
  private pnlNeedsRefresh = false;
  private pnlRefreshRunning = false;
  private recentOrderNotifications = new Map<string, number>();
  private pendingFailureNotifications = new Map<string, number>();
  private readonly orderNotificationDedupeWindowMs = 4000;

  private readonly dispatch: AppDispatch;
  private readonly tokenProvider: () => string | null;
  private readonly stateProvider?: () => RootState;
  private readonly refreshDebounceMs: number;

  constructor(options: OrdersRealtimeClientOptions) {
    this.dispatch = options.dispatch;
    this.tokenProvider = options.tokenProvider;
    this.stateProvider = options.stateProvider;
    this.refreshDebounceMs = options.refreshDebounceMs ?? DEFAULT_REFRESH_DEBOUNCE;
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
    this.pnlRevision += 1;
    if (this.pnlRefreshTimer !== null) window.clearTimeout(this.pnlRefreshTimer);
    this.pnlRefreshTimer = null;
    if (this.accountRefreshTimer) {
      window.clearTimeout(this.accountRefreshTimer);
      this.accountRefreshTimer = null;
    }
    this.clearPendingFailureNotifications();
    this.socketHandle?.dispose();
    this.socketHandle = null;
  }

  private openSocket() {
    const token = this.tokenProvider();
    if (!token) {
      this.dispatch(setConnectionStatus({ channel: 'orders', status: 'disconnected' }));
      return;
    }
    this.dispatch(setConnectionStatus({ channel: 'orders', status: 'connecting' }));
    this.socketHandle?.dispose();
    this.socketHandle = subscribeWebSocket({
      name: 'ws',
      tokenProvider: this.tokenProvider,
      onOpen: () => {
        this.dispatch(setConnectionStatus({ channel: 'orders', status: 'connected' }));
        this.send({
          action: 'subscribe',
          topics: ['orders.status', 'orders.fill', 'orders.sync', 'orders.snapshot']
        });
      },
      onMessage: (data) => {
        this.handleMessage(data);
      },
      onError: () => {
        this.dispatch(setConnectionStatus({ channel: 'orders', status: 'connecting' }));
      },
      onClose: (event) => {
        if (isAuthenticationFailureCloseEvent(event)) {
          recoverStoredSessionOrLogout(this.dispatch);
          return;
        }
        this.dispatch(setConnectionStatus({ channel: 'orders', status: 'disconnected' }));
      }
    });
  }

  private send(message: Record<string, unknown>) {
    this.socketHandle?.send(message);
  }

  private shouldUseAccountRefreshFallback() {
    if (!this.stateProvider) {
      return true;
    }
    const state = this.stateProvider();
    const accountConnectionStatus = state.realtime.connections.account?.status;
    return accountConnectionStatus !== 'connected';
  }

  private triggerAccountRefresh() {
    if (!this.shouldUseAccountRefreshFallback()) {
      return;
    }
    if (this.accountRefreshTimer) {
      return;
    }
    this.accountRefreshTimer = window.setTimeout(() => {
      this.accountRefreshTimer = null;
      void this.dispatch(refreshAccountPositions());
      void this.dispatch(refreshAccountSummary());
    }, this.refreshDebounceMs);
  }

  private emitOrderNotification(payload: OrderEventPayload, timestamp?: string) {
    const statusRaw = payload.status ? String(payload.status) : '';
    if (!statusRaw) {
      return;
    }
    const statusKey = statusRaw.replace(/\s+/g, '').toLowerCase();
    if (!ORDER_STATUS_EVENTS.has(statusKey)) {
      return;
    }

    const identifier = resolveOrderIdentifier(payload);
    const symbol = payload.symbol ? String(payload.symbol) : undefined;
    const filled = payload.filled_quantity ?? payload.filled;
    const formattedFilled =
      filled !== null && filled !== undefined && !Number.isNaN(Number(filled))
        ? Number(filled).toString()
        : null;
    if (this.shouldSuppressOrderNotification(payload, statusKey)) {
      return;
    }

    const descriptors: Record<string, { title: string; message: string; severity: NotificationItem['severity']; event: string }> = {
      filled: {
        title: '订单已成交',
        message: `${symbol ?? '订单'}${identifier ? ` (${identifier})` : ''} 已成交${formattedFilled ? `，成交量 ${formattedFilled}` : ''}`,
        severity: 'info',
        event: 'order_filled'
      },
      cancelled: {
        title: '订单已撤销',
        message: `${symbol ?? '订单'}${identifier ? ` (${identifier})` : ''} 已撤销`,
        severity: 'warning',
        event: 'order_cancelled'
      },
      canceled: {
        title: '订单已撤销',
        message: `${symbol ?? '订单'}${identifier ? ` (${identifier})` : ''} 已撤销`,
        severity: 'warning',
        event: 'order_cancelled'
      },
      apicancelled: {
        title: '订单已撤销',
        message: `${symbol ?? '订单'}${identifier ? ` (${identifier})` : ''} 已撤销`,
        severity: 'warning',
        event: 'order_cancelled'
      },
      rejected: {
        title: '订单被拒绝',
        message: `${symbol ?? '订单'}${identifier ? ` (${identifier})` : ''} 被交易所拒绝`,
        severity: 'error',
        event: 'order_rejected'
      },
      inactive: {
        title: '订单已失效',
        message: `${symbol ?? '订单'}${identifier ? ` (${identifier})` : ''} 已失效`,
        severity: 'warning',
        event: 'order_inactive'
      }
    };

    const descriptor = descriptors[statusKey];
    if (!descriptor) {
      return;
    }

    const failureNotificationKey = this.buildFailureNotificationKey(
      identifier ?? symbol ?? 'unknown'
    );
    if (statusKey === 'filled') {
      this.clearPendingFailureNotification(failureNotificationKey);
    }

    const dedupeKey = this.buildOrderNotificationKey(
      identifier ?? symbol ?? 'unknown',
      statusKey,
      formattedFilled
    );
    const payloadTimestamp =
      typeof payload.timestamp === 'string' && payload.timestamp.trim()
        ? payload.timestamp
        : undefined;
    const notification: NotificationItem = {
      id: `order-${identifier ?? symbol ?? 'unknown'}-${Date.now()}`,
      severity: descriptor.severity,
      title: descriptor.title,
      message: descriptor.message,
      timestamp: timestamp ?? new Date().toISOString(),
      channel: 'orders',
      status: statusRaw,
      event: descriptor.event
    };

    if (FAILURE_NOTIFICATION_STATUSES.has(statusKey)) {
      this.scheduleFailureNotification(failureNotificationKey, dedupeKey, notification);
      return;
    }

    if (!this.shouldEmitOrderNotification(dedupeKey, timestamp ?? payloadTimestamp)) {
      return;
    }

    this.dispatch(pushNotification(notification));
  }

  private findTrackedOrder(identifier: string | null): OrderItem | null {
    if (!identifier || !this.stateProvider) {
      return null;
    }
    const state = this.stateProvider();
    const items = state?.orders?.items;
    if (!Array.isArray(items)) {
      return null;
    }
    return (
      items.find(
        (item) =>
          item.id === identifier || item.adapterOrderId === identifier || item.clientOrderId === identifier
      ) ?? null
    );
  }

  private shouldSuppressOrderNotification(payload: OrderEventPayload, statusKey: string): boolean {
    if (!FAILURE_NOTIFICATION_STATUSES.has(statusKey)) {
      return false;
    }
    const identifier = resolveOrderIdentifier(payload);
    const tracked = this.findTrackedOrder(identifier);
    if (tracked?.status === 'filled') {
      return true;
    }
    const filledRaw = payload.filled_quantity ?? payload.filled;
    const filled = filledRaw !== null && filledRaw !== undefined ? Number(filledRaw) : null;
    const quantityRaw =
      payload.quantity !== null && payload.quantity !== undefined
        ? Number(payload.quantity)
        : tracked?.quantity ?? null;
    if (
      filled !== null &&
      Number.isFinite(filled) &&
      filled > 0 &&
      quantityRaw !== null &&
      Number.isFinite(quantityRaw) &&
      filled >= Math.max(quantityRaw - 1e-9, 0)
    ) {
      return true;
    }
    return false;
  }

  private buildOrderNotificationKey(identifier: string, statusKey: string, filled: string | null) {
    return `order:${identifier}:${statusKey}:${filled ?? ''}`;
  }

  private buildFailureNotificationKey(identifier: string) {
    return `order-failure:${identifier}`;
  }

  private scheduleFailureNotification(
    failureKey: string,
    dedupeKey: string,
    notification: NotificationItem
  ) {
    this.clearPendingFailureNotification(failureKey);
    const timer = window.setTimeout(() => {
      this.pendingFailureNotifications.delete(failureKey);
      if (!this.shouldEmitOrderNotification(dedupeKey, notification.timestamp)) {
        return;
      }
      this.dispatch(pushNotification(notification));
    }, FAILURE_NOTIFICATION_DELAY_MS);
    this.pendingFailureNotifications.set(failureKey, timer);
  }

  private clearPendingFailureNotification(failureKey: string) {
    const timer = this.pendingFailureNotifications.get(failureKey);
    if (timer === undefined) {
      return;
    }
    window.clearTimeout(timer);
    this.pendingFailureNotifications.delete(failureKey);
  }

  private clearPendingFailureNotifications() {
    for (const timer of this.pendingFailureNotifications.values()) {
      window.clearTimeout(timer);
    }
    this.pendingFailureNotifications.clear();
  }

  private shouldEmitOrderNotification(key: string, timestamp?: string): boolean {
    const now = this.resolveTimestampMs(timestamp);
    const last = this.recentOrderNotifications.get(key);
    if (last !== undefined && now - last < this.orderNotificationDedupeWindowMs) {
      return false;
    }
    this.recentOrderNotifications.set(key, now);
    if (this.recentOrderNotifications.size > 200) {
      this.cleanupOrderNotificationCache(now);
    }
    return true;
  }

  private cleanupOrderNotificationCache(now: number) {
    const cutoff = now - this.orderNotificationDedupeWindowMs;
    for (const [key, value] of this.recentOrderNotifications) {
      if (value < cutoff) {
        this.recentOrderNotifications.delete(key);
      }
    }
  }

  private resolveTimestampMs(timestamp?: string): number {
    if (!timestamp) {
      return Date.now();
    }
    const parsed = Date.parse(timestamp);
    return Number.isNaN(parsed) ? Date.now() : parsed;
  }

  private emitSyncNotification(payload: unknown, timestamp?: string) {
    if (!payload || typeof payload !== 'object') {
      return;
    }

    const record = payload as Record<string, unknown>;
    const statusRaw = typeof record.status === 'string' ? record.status.trim().toLowerCase() : '';
    if (!statusRaw) {
      return;
    }

    const updatedCountRaw = record.updated_count;
    const updatedCount =
      typeof updatedCountRaw === 'number'
        ? updatedCountRaw
        : Number.isFinite(Number(updatedCountRaw))
          ? Number(updatedCountRaw)
          : null;
    const jobId =
      typeof record.job_id === 'string' && record.job_id.trim()
        ? record.job_id.trim()
        : null;
    const errorText =
      typeof record.error === 'string' && record.error.trim()
        ? record.error.trim()
        : null;

    let notification: NotificationItem | null = null;
    if (statusRaw === 'succeeded') {
      const message =
        updatedCount !== null
          ? `后台订单同步完成，更新 ${updatedCount} 条订单`
          : '后台订单同步完成';
      notification = {
        id: `orders-sync-${jobId ?? 'completed'}-${Date.now()}`,
        severity: 'info',
        title: '订单同步完成',
        message,
        timestamp: timestamp ?? new Date().toISOString(),
        channel: 'orders',
        status: 'succeeded',
        event: 'orders_sync_completed'
      };
    } else if (statusRaw === 'failed') {
      notification = {
        id: `orders-sync-${jobId ?? 'failed'}-${Date.now()}`,
        severity: 'error',
        title: '订单同步失败',
        message: errorText ? `后台订单同步失败：${errorText}` : '后台订单同步失败',
        timestamp: timestamp ?? new Date().toISOString(),
        channel: 'orders',
        status: 'failed',
        event: 'orders_sync_failed'
      };
    } else if (statusRaw === 'cancelled') {
      notification = {
        id: `orders-sync-${jobId ?? 'cancelled'}-${Date.now()}`,
        severity: 'warning',
        title: '订单同步已取消',
        message: '后台订单同步任务已取消',
        timestamp: timestamp ?? new Date().toISOString(),
        channel: 'orders',
        status: 'cancelled',
        event: 'orders_sync_cancelled'
      };
    }

    if (notification) {
      this.dispatch(pushNotification(notification));
    }
  }

  private handleMessage(raw: string) {
    let envelope: WebSocketEnvelope;
    try {
      envelope = JSON.parse(raw) as WebSocketEnvelope;
    } catch (error) {
      console.warn('无法解析订单 WebSocket 消息：', raw, error);
      return;
    }

    switch (envelope.type) {
      case 'event':
        this.handleEvent(envelope);
        break;
      case 'pong':
        this.dispatch(
          setHeartbeat({
            channel: 'orders',
            timestamp: new Date().toISOString()
          })
        );
        break;
      default:
        break;
    }
  }

  private canonicalPending(payload: OrderEventPayload): OrderEventPayload {
    const raw = payload as Record<string, unknown>;
    if (raw.pnl_source === 'canonical_ledger') return payload;
    const existing = raw.pnl_invalidated === false
      ? this.stateProvider?.().orders.items.find((order) => order.id === resolveOrderIdentifier(payload))
      : undefined;
    if (existing?.pnlSource === 'canonical_ledger') {
      return { ...payload, pnl: existing.pnl, realized_pnl: existing.realizedPnl,
        unrealized_pnl: existing.unrealizedPnl, pnl_source: existing.pnlSource,
        pnl_quality: existing.pnlQuality, pnl_estimated: false,
        broker_reported_pnl: raw.pnl ?? raw.realized_pnl,
        ...(existing.commissionSource === 'option_fee_ledger'
          ? { commission: existing.commission, commission_source: existing.commissionSource }
          : { commission_source: 'broker_reported' })
      } as OrderEventPayload;
    }
    return {
      ...payload, broker_reported_pnl: raw.pnl ?? raw.realized_pnl,
      pnl: null, realized_pnl: null, unrealized_pnl: null, pnl_estimated: false,
      pnl_source: 'canonical_ledger', pnl_quality: 'UNAVAILABLE', commission_source: 'broker_reported'
    } as OrderEventPayload;
  }

  private invalidateCanonicalPnl() {
    this.pnlNeedsRefresh = true;
    this.pnlRevision += 1;
    this.scheduleCanonicalRefresh();
  }

  private scheduleCanonicalRefresh() {
    if (!this.started || !this.stateProvider || this.pnlRefreshTimer !== null || this.pnlRefreshRunning) return;
    this.pnlRefreshTimer = window.setTimeout(() => {
      this.pnlRefreshTimer = null;
      void this.refreshCanonicalPnl();
    }, this.refreshDebounceMs);
  }

  private hasQueryFilters(): boolean {
    const filters = this.stateProvider?.().orders.filters;
    return Boolean(filters && (filters.status.length || filters.symbol.trim() || filters.source.trim()
      || filters.strategy?.trim() || (filters.scope && filters.scope !== 'all')));
  }

  private async refreshCanonicalPnl() {
    const token = this.tokenProvider();
    const state = this.stateProvider?.();
    if (!this.started || !token || !state) return;
    const revision = this.pnlRevision;
    const selection = JSON.stringify([state.orders.page, state.orders.pageSize, state.orders.filters]);
    const { page, pageSize, filters } = state.orders;
    this.pnlRefreshRunning = true;
    try {
      const result = await listOrders(token, {
        page, pageSize, status: filters.status.length ? filters.status : undefined,
        symbol: filters.symbol.trim() || undefined, source: filters.source.trim() || undefined,
        includeDeleted: filters.includeDeleted, scope: filters.scope, strategy: filters.strategy || undefined
      });
      const current = this.stateProvider?.();
      if (!this.started || this.tokenProvider() !== token || revision !== this.pnlRevision || !current
        || selection !== JSON.stringify([current.orders.page, current.orders.pageSize, current.orders.filters])) return;
      this.pnlNeedsRefresh = false;
      if (this.hasQueryFilters()) {
        this.dispatch(setOrdersSnapshot({ ...result, page, pageSize,
          receivedAt: new Date().toISOString(), authoritativeQuery: true }));
        return;
      }
      const visible = new Set(current.orders.items.map((order) => order.id));
      for (const order of result.items) {
        if (!visible.has(order.id) || order.pnlSource !== 'canonical_ledger') continue;
        this.dispatch(updateOrder({ id: order.id, changes: {
          pnl: order.pnl, realizedPnl: order.realizedPnl, unrealizedPnl: order.unrealizedPnl,
          pnlEstimated: order.pnlEstimated, pnlSource: order.pnlSource, pnlQuality: order.pnlQuality,
          brokerReportedPnl: order.brokerReportedPnl, commission: order.commission, commissionSource: order.commissionSource
        } }));
      }
    } catch {
      // Retry on the next source event or page load, never poll or substitute broker PnL.
    } finally {
      this.pnlRefreshRunning = false;
      if (revision !== this.pnlRevision && this.pnlNeedsRefresh) this.scheduleCanonicalRefresh();
    }
  }

  private handleEvent(envelope: WebSocketEnvelope) {
    if (!envelope.event) {
      return;
    }

    const payload = envelope.payload as OrderEventPayload | undefined;
    const timestamp = envelope.timestamp;
    const heartbeatTimestamp = timestamp;

    switch (envelope.event) {
      case 'orders.snapshot':
        this.applyOrdersSnapshot(envelope.payload, envelope.timestamp);
        break;
      case 'orders.status':
        if (payload) {
          if (!this.hasQueryFilters()) this.dispatch(upsertOrder(mapOrderRecord(this.canonicalPending(payload))));
          if (this.hasQueryFilters() || (payload as Record<string, unknown>).pnl_invalidated !== false) this.invalidateCanonicalPnl();
          const statusText =
            typeof payload.status === 'string' ? payload.status.trim().toLowerCase() : '';
          const normalizedStatus = statusText.replace(/\s+/g, ' ');
          if (payload.status_changed !== false) {
            if (
              [
                'filled',
                'cancelled',
                'canceled',
                'api cancelled',
                'apicancelled',
                'rejected',
                'inactive'
              ].some((token) => normalizedStatus.includes(token))
            ) {
              this.triggerAccountRefresh();
            }
          }
          if (payload.status_changed !== false) {
            this.emitOrderNotification(payload, envelope.timestamp);
          }
        }
        break;
      case 'orders.fill':
        if (payload) {
          if (!this.hasQueryFilters()) this.dispatch(upsertOrder(mapOrderRecord(this.canonicalPending(payload))));
          this.invalidateCanonicalPnl();
          const update = mapOrderEventToChanges(this.canonicalPending(payload));
          if (update && !this.hasQueryFilters()) {
            this.dispatch(updateOrder(update));
          }
          this.triggerAccountRefresh();
        }
        break;
      case 'orders.sync':
        this.emitSyncNotification(envelope.payload, envelope.timestamp);
        break;
      default:
        break;
    }

    this.markHeartbeat(heartbeatTimestamp);
  }

  private applyOrdersSnapshot(payload: unknown, timestamp?: string) {
    if (!payload || typeof payload !== 'object') {
      return;
    }
    const snapshot = payload as OrdersSnapshotPayload;
    if (!Array.isArray(snapshot.orders)) {
      this.invalidateCanonicalPnl();
      return;
    }
    const orderRecords = snapshot.orders;
    let items = orderRecords
      .filter((item): item is OrderEventPayload => Boolean(item && typeof item === 'object'))
      .map((item) => mapOrderRecord(this.canonicalPending(item)));
    const total =
      typeof snapshot.total === 'number' && Number.isFinite(snapshot.total)
        ? snapshot.total
        : items.length;
    let page =
      typeof snapshot.page === 'number' && Number.isFinite(snapshot.page) && snapshot.page > 0
        ? snapshot.page
        : 1;
    const pageSizeCandidate =
      typeof snapshot.page_size === 'number' && Number.isFinite(snapshot.page_size)
        ? snapshot.page_size
        : typeof snapshot.pageSize === 'number' && Number.isFinite(snapshot.pageSize)
          ? snapshot.pageSize
          : items.length;
    let pageSize = pageSizeCandidate > 0 ? pageSizeCandidate : items.length;
    const hasNextRaw = snapshot.has_next ?? snapshot.hasNext;
    let hasNext = typeof hasNextRaw === 'boolean' ? hasNextRaw : total > page * pageSize;
    const metadataTimestamp =
      snapshot.metadata && typeof snapshot.metadata.timestamp === 'string'
        ? snapshot.metadata.timestamp
        : undefined;

    // The broadcaster sends a bounded, unfiltered first page, not necessarily
    // the page selected by this client. Never replace a different query with it.
    const state = this.stateProvider?.();
    const sourceAt = Date.parse(metadataTimestamp ?? '');
    if (Number.isFinite(sourceAt) && sourceAt < this.snapshotAt) return;
    if (state) {
      const filters = snapshot.metadata?.query?.filters;
      const selected = state.orders;
      const sameFilters = filters !== undefined && filters !== null && !Array.isArray(filters)
        && !selected.filters.status.length && !selected.filters.symbol.trim()
        && !selected.filters.source.trim()
        && !selected.filters.strategy?.trim()
        && (!selected.filters.scope || selected.filters.scope === 'all')
        && selected.filters.includeDeleted === Boolean(filters.include_deleted)
        && Object.entries(filters).every(([key, value]) =>
          key === 'include_deleted' || value === undefined || value === null || value === '');
      const first = (page - 1) * pageSize;
      const wanted = (selected.page - 1) * selected.pageSize;
      const end = Math.min(total, wanted + selected.pageSize);
      const covered = sameFilters && wanted >= first && end <= first + items.length;
      if (!covered) {
        // Missing page/filter coverage is a real recovery read, not polling.
        this.invalidateCanonicalPnl();
        return;
      }
      items = items.slice(wanted - first, end - first);
      page = selected.page;
      pageSize = selected.pageSize;
      hasNext = total > page * pageSize;
    }
    const canonical = orderRecords.every((item) => item && typeof item === 'object'
      && (item as Record<string, unknown>).pnl_source === 'canonical_ledger'
      && typeof (item as Record<string, unknown>).pnl_quality === 'string'
      && ['pnl', 'realized_pnl', 'unrealized_pnl', 'commission'].every((key) =>
        Object.prototype.hasOwnProperty.call(item, key)));
    if (canonical && Number.isFinite(sourceAt)) {
      this.snapshotAt = sourceAt;
      this.pnlRevision += 1; // reject older in-flight GET results
      // This authoritative list already contains ledger projections. Receiving
      // it is not itself an invalidation. Keep any real fill/status recovery:
      // snapshot time is NOT an atomic ledger revision/acknowledgement.
      // A credential renewal or failed read can leave a genuine fill/status
      // invalidation pending without a timer. A new source snapshot may retry
      // that work once; the snapshot itself never creates an invalidation.
      if (this.pnlNeedsRefresh) this.scheduleCanonicalRefresh();
    } else {
      this.invalidateCanonicalPnl();
    }

    this.dispatch(
      setOrdersSnapshot({
        items,
        total,
        page,
        pageSize,
        hasNext,
        receivedAt: timestamp ?? metadataTimestamp ?? new Date().toISOString()
      })
    );
  }

  private markHeartbeat(timestamp?: string) {
    let latency: number | undefined;
    if (timestamp) {
      const eventTime = Date.parse(timestamp);
      if (!Number.isNaN(eventTime)) {
        latency = Math.max(0, Date.now() - eventTime);
      }
    }

    this.dispatch(
      setHeartbeat({
        channel: 'orders',
        timestamp: new Date().toISOString(),
        latencyMs: latency
      })
    );
  }
}

export default OrdersRealtimeClient;


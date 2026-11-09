import type { AppDispatch } from '@store/index';
import { setConnectionStatus, setHeartbeat, setSubscriptions, setClientId } from '@store/slices/realtimeSlice';
import {
  setAccountServiceWarning,
  setAccountSummary,
  setAccountPositions,
  updatePositionPricingBatch
} from '@store/slices/accountSlice';
import { recoverStoredSessionOrLogout } from '@store/authRecovery';
import {
  mapAccountSummary,
  mapAccountPositions,
  type AccountPositionPricesPayload,
  type AccountSummaryPayload,
  type AccountPositionsPayload
} from './accountApi';
import {
  isAuthenticationFailureCloseEvent,
  subscribeWebSocket,
  type WebSocketSubscription
} from './websocketHub';

interface AccountRealtimeClientOptions {
  dispatch: AppDispatch;
  tokenProvider: () => string | null;
  summaryOnly?: boolean;
}

interface WebSocketEventPayload {
  type?: string;
  event?: string;
  payload?: unknown;
  topics?: string[];
  timestamp?: string;
  action?: string;
}

export interface AccountRealtimeDependencies {
  subscribeWebSocket: typeof subscribeWebSocket;
}

export const accountRealtimeDependencies: AccountRealtimeDependencies = {
  subscribeWebSocket
};

const ACCOUNT_TOPICS = ['account.snapshot', 'positions.update', 'positions.pricing'] as const;
const POSITION_PRICING_DISPATCH_INTERVAL_MS = 10000;
const HEARTBEAT_DISPATCH_INTERVAL_MS = 1000;

export class AccountRealtimeClient {
  private readonly dispatch: AppDispatch;
  private readonly tokenProvider: () => string | null;
  private readonly topics: readonly string[];
  private socketHandle: WebSocketSubscription | null = null;
  private started = false;
  private pendingPricingUpdates = new Map<
    string,
    {
      symbol: string;
      contractId?: number | null;
      localSymbol?: string | null;
      price?: number | null;
      pnl?: number | null;
      updatedAt?: string | null;
    }
  >();
  private pricingDispatchTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPricingDispatchedAt = 0;
  private lastHeartbeatDispatchedAt = 0;

  constructor(options: AccountRealtimeClientOptions) {
    this.dispatch = options.dispatch;
    this.tokenProvider = options.tokenProvider;
    this.topics = options.summaryOnly ? ['account.snapshot'] : ACCOUNT_TOPICS;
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
    this.clearPricingDispatchTimer();
    this.pendingPricingUpdates.clear();
    this.lastHeartbeatDispatchedAt = 0;
    this.socketHandle?.send({
      action: 'unsubscribe',
      topics: [...this.topics]
    });
    this.socketHandle?.dispose();
    this.socketHandle = null;
  }

  private openSocket() {
    const token = this.tokenProvider();
    if (!token) {
      this.dispatch(setConnectionStatus({ channel: 'account', status: 'disconnected' }));
      return;
    }
    this.dispatch(setConnectionStatus({ channel: 'account', status: 'connecting' }));
    this.socketHandle?.dispose();
    this.socketHandle = accountRealtimeDependencies.subscribeWebSocket({
      name: 'ws',
      tokenProvider: this.tokenProvider,
      onOpen: () => {
        this.dispatch(setConnectionStatus({ channel: 'account', status: 'connected' }));
        this.send({
          action: 'subscribe',
          topics: [...this.topics]
        });
      },
      onMessage: (data) => {
        this.handleMessage(data);
      },
      onError: () => {
        this.dispatch(setConnectionStatus({ channel: 'account', status: 'connecting' }));
      },
      onClose: (event) => {
        if (isAuthenticationFailureCloseEvent(event)) {
          recoverStoredSessionOrLogout(this.dispatch);
          return;
        }
        this.dispatch(setConnectionStatus({ channel: 'account', status: 'disconnected' }));
      }
    });
  }


  private handleMessage(raw: string) {
    try {
      const payload: WebSocketEventPayload = JSON.parse(raw);
      switch (payload.type) {
        case 'welcome':
          // Capture client identity from welcome payload if provided
          try {
            const clientId = (payload as unknown as { client_id?: string }).client_id;
            if (typeof clientId === 'string' && clientId.trim()) {
              this.dispatch(setClientId(clientId));
            }
          } catch {
            /* noop */
          }
          if (Array.isArray(payload.topics)) {
            this.dispatch(setSubscriptions(payload.topics));
          }
          break;
        case 'ack':
          if (payload.action === 'subscribe' && Array.isArray(payload.topics)) {
            this.dispatch(setSubscriptions(payload.topics));
          }
          break;
        case 'event':
          this.handleEvent(payload);
          break;
        case 'pong':
          this.markHeartbeat();
          break;
        default:
          break;
      }
    } catch (error) {
      console.warn('无法解析 WebSocket 消息：', raw, error);
    }
  }

  private handleEvent(payload: WebSocketEventPayload) {
    if (!payload.event || !this.topics.includes(payload.event)) {
      return;
    }

    if (payload.timestamp) {
      const eventTime = Date.parse(payload.timestamp);
      if (!Number.isNaN(eventTime)) {
        const latency = Math.max(0, Date.now() - eventTime);
        this.markHeartbeat(latency);
      }
    }

    switch (payload.event) {
      case 'account.snapshot':
        this.handleAccountSnapshot(payload.payload);
        break;
      case 'positions.update':
        this.handlePositionsUpdate(payload.payload);
        break;
      case 'positions.pricing':
        this.handlePositionPricingUpdate(payload.payload);
        break;
      default:
        break;
    }
  }

  private handleAccountSnapshot(data: unknown) {
    if (!data || typeof data !== 'object') {
      return;
    }
    try {
      const summary = mapAccountSummary(data as AccountSummaryPayload);
      this.dispatch(setAccountSummary(summary));
      this.dispatch(setAccountServiceWarning(null));
    } catch (error) {
      console.warn('处理账户快照失败：', error);
    }
  }

  private handlePositionsUpdate(data: unknown) {
    if (!data || typeof data !== 'object') {
      return;
    }
    try {
      const positions = mapAccountPositions(data as AccountPositionsPayload);
      const positionsByAccount = new Map<string, typeof positions>();
      for (const position of positions) {
        const accountId = position.accountId?.trim();
        if (!accountId) continue;
        positionsByAccount.set(accountId, [
          ...(positionsByAccount.get(accountId) ?? []),
          position
        ]);
      }
      if (positionsByAccount.size) {
        for (const [accountId, accountPositions] of positionsByAccount) {
          this.dispatch(setAccountPositions({ accountId, positions: accountPositions }));
        }
      } else {
        this.dispatch(setAccountPositions({
          accountId: (data as AccountPositionsPayload).account,
          positions: []
        }));
      }
      this.dispatch(setAccountServiceWarning(null));
    } catch (error) {
      console.warn('处理持仓更新失败：', error);
    }
  }

  private handlePositionPricingUpdate(data: unknown) {
    if (!data || typeof data !== 'object') {
      return;
    }
    try {
      const payload = data as AccountPositionPricesPayload;
      const updates = Array.isArray(payload.prices)
        ? payload.prices.map((entry) => ({
            symbol: entry.symbol,
            contractId: entry.contract_id ?? entry.contractId ?? null,
            localSymbol: entry.local_symbol ?? entry.localSymbol ?? null,
            price: entry.mark_price ?? entry.market_price ?? null,
            updatedAt: payload.updated_at,
            pnl:
              typeof entry.unrealized_pnl === 'number' && Number.isFinite(entry.unrealized_pnl)
                ? entry.unrealized_pnl
                : null
          }))
        : [];
      if (!updates.length) {
        return;
      }
      this.queuePositionPricingUpdates(updates);
      this.dispatch(setAccountServiceWarning(null));
    } catch (error) {
      console.warn('处理持仓价格更新失败：', error);
    }
  }

  private clearPricingDispatchTimer() {
    if (this.pricingDispatchTimer) {
      clearTimeout(this.pricingDispatchTimer);
      this.pricingDispatchTimer = null;
    }
  }

  private queuePositionPricingUpdates(
    updates: Array<{
      symbol: string;
      contractId?: number | null;
      localSymbol?: string | null;
      price?: number | null;
      pnl?: number | null;
      updatedAt?: string | null;
    }>
  ) {
    for (const update of updates) {
      if (!update.symbol) {
        continue;
      }
      const contractKey = update.contractId != null ? `contract:${update.contractId}` : '';
      const localSymbolKey = update.localSymbol ? `local:${update.localSymbol.trim().toUpperCase()}` : '';
      const symbolKey = update.symbol.trim().toUpperCase();
      this.pendingPricingUpdates.set(contractKey || localSymbolKey || symbolKey, update);
    }

    const now = Date.now();
    const elapsed = now - this.lastPricingDispatchedAt;
    if (elapsed >= POSITION_PRICING_DISPATCH_INTERVAL_MS) {
      this.flushPositionPricingUpdates();
      return;
    }

    if (!this.pricingDispatchTimer) {
      this.pricingDispatchTimer = setTimeout(() => {
        this.pricingDispatchTimer = null;
        this.flushPositionPricingUpdates();
      }, POSITION_PRICING_DISPATCH_INTERVAL_MS - elapsed);
    }
  }

  private flushPositionPricingUpdates() {
    if (!this.pendingPricingUpdates.size) {
      return;
    }
    const updates = Array.from(this.pendingPricingUpdates.values());
    this.pendingPricingUpdates.clear();
    this.lastPricingDispatchedAt = Date.now();
    this.dispatch(updatePositionPricingBatch(updates));
  }

  private markHeartbeat(latencyMs?: number) {
    const now = Date.now();
    if (now - this.lastHeartbeatDispatchedAt < HEARTBEAT_DISPATCH_INTERVAL_MS) {
      return;
    }
    this.lastHeartbeatDispatchedAt = now;
    this.dispatch(
      setHeartbeat({
        channel: 'account',
        timestamp: new Date(now).toISOString(),
        latencyMs
      })
    );
  }

  private send(message: Record<string, unknown>) {
    this.socketHandle?.send(message);
  }
}

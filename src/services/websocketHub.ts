import { browserSession } from './browserSession';
import { resolveWsUrl } from './config.js';
import { isJwtExpired } from '@utils/authToken';

export const MANAGED_WS_HEARTBEAT_INTERVAL_MS = 30000;
export const MANAGED_WS_HEARTBEAT_TIMEOUT_MS = 60000;
const CONNECTION_TIMEOUT_MS = 30000;
const DEBUG_LOGGING_ENABLED = import.meta.env?.VITE_DEBUG_WEBSOCKET === 'true';

const AUTH_FAILURE_CLOSE_CODES = new Set([4401]);
const AUTH_FAILURE_REASON_PATTERN = /token (?:expired|invalid)|authentication failed/i;

export const isAuthenticationFailureCloseEvent = (event: CloseEvent | null | undefined): boolean => {
  if (!event) {
    return false;
  }
  if (AUTH_FAILURE_CLOSE_CODES.has(event.code)) {
    return true;
  }
  if (event.code !== 1008 || !event.reason) {
    return false;
  }
  return AUTH_FAILURE_REASON_PATTERN.test(event.reason);
};

type MessageHandler = (data: string) => void;

type EventHandler = (event: Event) => void;

type CloseHandler = (event: CloseEvent) => void;

type TokenProvider = () => string | null;

interface SubscriberHandlers {
  tokenProvider: TokenProvider;
  onOpen?: (event: Event, latencyMs?: number) => void;
  onMessage?: MessageHandler;
  onError?: EventHandler;
  onClose?: CloseHandler;
  onReconnectScheduled?: (delayMs: number) => void;
}

interface SubscribeOptions extends Omit<SubscriberHandlers, 'tokenProvider'> {
  name: string;
  path?: string;
  tokenProvider: TokenProvider;
}

export interface WebSocketSubscription {
  send: (message: unknown) => boolean;
  isOpen: () => boolean;
  dispose: () => void;
}

interface ManagedSubscriber extends SubscriberHandlers {
  id: number;
  topics: Set<string>;
  topicWires: Map<string, string>;
  openedSocket?: WebSocket;
}

interface WebSocketEnvelope {
  type?: string;
  event?: string;
  topic?: string;
  channel?: string;
  payload?: unknown;
  data?: unknown;
}

class ManagedWebSocket {
  private readonly name: string;

  private readonly path: string;

  private socket: WebSocket | null = null;

  private subscribers = new Map<number, ManagedSubscriber>();

  private nextSubscriberId = 1;

  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly baseReconnectDelay = 5000;

  private reconnectDelayMs = this.baseReconnectDelay;

  private readonly maxReconnectDelay = 60000;

  private readonly failureCooldownMs = 60000;

  private consecutiveFailures = 0;

  private hadSuccessfulOpen = false;

  private connectionStartedAt = 0;

  private failureCooldownTimer: number | null = null;

  private lastResolvedToken: string | null = null;

  private inFailureCooldown = false;

  private heartbeatTimer: number | null = null;
  private pongTimer: number | null = null;
  private connectionTimer: number | null = null;

  private readonly heartbeatInterval = MANAGED_WS_HEARTBEAT_INTERVAL_MS;

  private shouldReconnect = true;

  private recovering = false;
  private recoveryRequired = false;
  private recoveryAttempts = 0;
  private authPaused = false;
  private lifecycle = 0;

  constructor(name: string, path: string) {
    this.name = name;
    this.path = path;
    this.log('constructed with path', path);
  }

  subscribe(handlers: SubscriberHandlers): WebSocketSubscription {
    this.log('registering subscriber', this.nextSubscriberId);
    const id = this.nextSubscriberId++;
    const managed: ManagedSubscriber = { id, ...handlers, topics: new Set<string>(), topicWires: new Map() };
    this.subscribers.set(id, managed);
    this.ensureConnection();
    if (this.isOpen()) {
      const socket = this.socket!;
      const invoke = () => {
        const subscriber = this.subscribers.get(id);
        if (subscriber) this.notifyOpen(subscriber, socket, new Event('open'));
      };
      if (typeof queueMicrotask === 'function') {
        queueMicrotask(invoke);
      } else {
        globalThis.setTimeout(invoke, 0);
      }
    }
    return {
      send: (message: unknown) => this.send(message, id),
      isOpen: () => this.isOpen(),
      dispose: () => {
        this.removeSubscriber(id);
      }
    };
  }

  private notifyOpen(subscriber: ManagedSubscriber, socket: WebSocket, event: Event, latencyMs?: number) {
    if (this.socket !== socket || !this.isOpen() || subscriber.openedSocket === socket) return;
    // Registration inside another open callback is also visited by Map.forEach.
    // Claim this delivery before calling user code so its queued notification
    // cannot be mistaken for a second connection and trigger snapshot rereads.
    subscriber.openedSocket = socket;
    subscriber.onOpen?.(event, latencyMs);
  }

  private ensureConnection() {
    this.log('ensureConnection invoked with socket state', this.socket?.readyState);
    if (this.reconnectTimer !== null || this.recovering) {
      return;
    }
    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      this.log('socket already open or connecting, skipping new connection');
      return;
    }
    this.log('opening socket');
    this.open();
  }

  private open() {
    if (this.authPaused || !this.subscribers.size) return;
    if (this.recoveryRequired) {
      this.recoverSession();
      return;
    }
    if (this.socket) {
      this.log('open called but socket already exists, aborting');
      return;
    }

    this.log('resolving token for connection');
    const token = this.resolveToken();
    if (!token) {
      this.log('no token available, scheduling reconnect');
      if (browserSession.getToken()) this.recoverSession();
      else this.scheduleReconnect();
      return;
    }

    if (this.lastResolvedToken !== token) {
      this.resetFailureState();
      this.lastResolvedToken = token;
    }

    if (!this.shouldReconnect || this.inFailureCooldown) {
      this.log('skipping open due to reconnect guard', {
        shouldReconnect: this.shouldReconnect,
        inFailureCooldown: this.inFailureCooldown
      });
      this.scheduleReconnect();
      return;
    }

    const resolved = this.resolveSocketUrl();
    this.log('attempting to open websocket', {
      url: this.redactTokenFromUrl(resolved)
    });
    let socket: WebSocket;
    try {
      this.connectionStartedAt = Date.now();
      socket = new WebSocket(resolved);
    } catch (error) {
      this.log('failed to synchronously construct WebSocket', error);
      this.socket = null;
      this.handleEarlyFailure();
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    this.log('WebSocket instance created');
    this.hadSuccessfulOpen = false;
    socket.addEventListener('open', this.handleOpen);
    socket.addEventListener('message', this.handleMessage);
    socket.addEventListener('error', this.handleError);
    socket.addEventListener('close', this.handleClose);
    this.connectionTimer = window.setTimeout(() => {
      this.restartTransport('connection timeout');
    }, CONNECTION_TIMEOUT_MS);
  }

  private handleOpen = (event: Event) => {
    this.log('received open event');
    const token = this.lastResolvedToken;
    if (!token || !this.socket || this.hadSuccessfulOpen) return;
    const socket = this.socket;
    this.clearConnectionTimer();
    this.socket.send(JSON.stringify({ type: 'auth', token }));
    this.hadSuccessfulOpen = true;
    this.consecutiveFailures = 0;
    this.reconnectDelayMs = this.baseReconnectDelay;
    this.clearFailureCooldown();
    const latencyMs = Date.now() - this.connectionStartedAt;
    this.subscribers.forEach((subscriber) => {
      this.notifyOpen(subscriber, socket, event, latencyMs);
    });
    this.startHeartbeat();
  };

  private handleMessage = (event: MessageEvent<string>) => {
    this.log('received message event');
    const data = typeof event.data === 'string' ? event.data : String(event.data ?? '');
    try {
      const envelope = JSON.parse(data) as WebSocketEnvelope;
      // The backend sends welcome only after access/session/EULA validation.
      // A TCP upgrade alone must not forgive repeated authentication rejection.
      if (envelope?.type === 'welcome') this.recoveryAttempts = 0;
      if (envelope?.type === 'pong') {
        this.clearPongTimer();
      }
    } catch {
      // Malformed frames are left to subscribers; they cannot satisfy a ping.
    }
    const route = this.resolveMessageRoute(data);
    this.subscribers.forEach((subscriber) => {
      if (this.shouldDeliverToSubscriber(route, subscriber)) {
        subscriber.onMessage?.(data);
      }
    });
  };

  private handleError = (event: Event) => {
    this.log('received error event', event);
    this.subscribers.forEach((subscriber) => {
      subscriber.onError?.(event);
    });
  };

  private handleClose = (event: CloseEvent) => {
    this.log('received close event', { code: event.code, reason: event.reason, wasClean: event.wasClean });
    if (this.socket) this.detachSocket(this.socket);
    this.socket = null;
    this.clearConnectionTimer();
    this.stopHeartbeat();
    if (event.code === 4403 && event.reason === 'eula_acceptance_required') {
      this.shouldReconnect = false;
      window.dispatchEvent(new Event('ati:eula-required'));
    }
    const fatal = isAuthenticationFailureCloseEvent(event);
    const closedBeforeOpen = !this.hadSuccessfulOpen;
    this.hadSuccessfulOpen = false;
    if (fatal) {
      this.recoveryRequired = true;
      this.shouldReconnect = false;
      if (this.reconnectTimer !== null) {
        window.clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      this.clearFailureCooldown();
      this.consecutiveFailures = 0;
      this.reconnectDelayMs = this.baseReconnectDelay;
    }
    this.subscribers.forEach((subscriber) => {
      subscriber.onClose?.(event);
    });
    if (fatal && this.subscribers.size) this.recoverSession();
    if (this.subscribers.size && !fatal) {
      if (closedBeforeOpen) {
        this.handleEarlyFailure();
      } else {
        this.consecutiveFailures = 0;
        this.reconnectDelayMs = this.baseReconnectDelay;
      }
      this.scheduleReconnect();
    }
  };

  private scheduleReconnect() {
    this.log('scheduleReconnect called', {
      shouldReconnect: this.shouldReconnect,
      inFailureCooldown: this.inFailureCooldown,
      reconnectTimer: this.reconnectTimer,
      delay: this.reconnectDelayMs
    });
    if (!this.shouldReconnect || this.inFailureCooldown) {
      return;
    }
    if (this.reconnectTimer !== null) {
      this.log('reconnect already scheduled, skipping');
      return;
    }
    const delay = this.reconnectDelayMs;
    this.reconnectTimer = globalThis.setTimeout(() => {
      this.log('reconnect timer fired');
      this.reconnectTimer = null;
      if (this.subscribers.size && !this.socket) {
        this.log('attempting reconnect after timer');
        this.open();
      }
    }, delay);
    this.notifyReconnectScheduled(delay);
  }

  private resolveToken(): string | null {
    this.log('resolving token from subscribers');
    for (const subscriber of this.subscribers.values()) {
      const token = browserSession.getToken() ?? subscriber.tokenProvider();
      if (token && !isJwtExpired(token)) {
        this.log('resolved token for connection');
        return token;
      }
    }
    this.log('no subscribers provided a token');
    return null;
  }

  private recoverSession() {
    if (this.recovering || this.authPaused || !this.subscribers.size) return;
    this.recoveryRequired = true;
    if (this.recoveryAttempts >= 3) {
      this.authPaused = true;
      this.shouldReconnect = false;
      browserSession.requireRecovery('实时连接认证暂时无法恢复。自动重试已暂停，请重试恢复会话。');
      return;
    }
    const lifecycle = this.lifecycle;
    this.recoveryAttempts += 1;
    this.recovering = true;
    void browserSession.recover(this.lastResolvedToken).then(() => {
      if (lifecycle !== this.lifecycle) return;
      this.recoveryRequired = false;
      this.shouldReconnect = true;
    }).catch(() => {
      if (lifecycle !== this.lifecycle) return;
      // Do not reconnect using the rejected token after a transient refresh error.
      // Only the refresh endpoint's definitive 401 ends the session.
      this.shouldReconnect = Boolean(browserSession.getToken());
    }).finally(() => {
      if (lifecycle !== this.lifecycle) return;
      this.recovering = false;
      this.reconnectDelayMs = Math.min(this.baseReconnectDelay * 2 ** (this.recoveryAttempts - 1), this.maxReconnectDelay);
      if (this.subscribers.size) this.scheduleReconnect();
    });
  }

  resumeRecoveredSession() {
    if (!this.authPaused) return;
    this.authPaused = false;
    this.recoveryAttempts = 0;
    this.recoveryRequired = false;
    this.shouldReconnect = true;
    this.reconnectDelayMs = this.baseReconnectDelay;
    if (this.subscribers.size) this.scheduleReconnect();
  }

  private resolveSocketUrl(): string {
    // Access credentials are sent in the first frame, never in proxy-visible URLs.
    return resolveWsUrl(this.path);
  }

  private redactTokenFromUrl(url: string): string {
    try {
      const parsed = new URL(url);
      if (parsed.searchParams.has('token')) {
        parsed.searchParams.set('token', 'REDACTED');
        return parsed.toString();
      }
      return url;
    } catch {
      if (/(^|[?&#])token=/i.test(url)) {
        return url.replace(/(token=)[^&#]*/i, '$1REDACTED');
      }
      return url;
    }
  }

  private teardown() {
    this.log('teardown called');
    this.lifecycle += 1;
    this.recovering = false;
    this.recoveryRequired = false;
    this.recoveryAttempts = 0;
    this.authPaused = false;
    this.stopHeartbeat();
    this.clearConnectionTimer();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.clearFailureCooldown();
    this.shouldReconnect = true;
    this.consecutiveFailures = 0;
    this.reconnectDelayMs = this.baseReconnectDelay;
    if (this.socket) {
      const socket = this.socket;
      const { readyState } = socket;

      this.detachSocket(socket);

      if (
        readyState === WebSocket.CONNECTING ||
        readyState === WebSocket.OPEN ||
        readyState === WebSocket.CLOSING
      ) {
        socket.close();
      }

      this.socket = null;
    }
  }

  private removeSubscriber(id: number) {
    this.log('removing subscriber', id);
    const removed = this.subscribers.get(id);
    this.subscribers.delete(id);
    if (!this.subscribers.size) {
      this.teardown();
    } else if (removed) {
      // Release unused domain topics and offscreen quote symbols while
      // preserving topics the other views still need.
      const unused = [...removed.topicWires].filter(([topic]) =>
        (!topic.startsWith('market.') || topic.startsWith('market.price.latest-')) &&
        !this.hasTopicOwner(topic)
      ).map(([, wireTopic]) => wireTopic);
      if (unused.length) {
        this.send({ action: 'unsubscribe', topics: unused });
      }
    }
  }

  private hasTopicOwner(topic: string, exceptId?: number): boolean {
    for (const subscriber of this.subscribers.values()) {
      if (subscriber.id !== exceptId && subscriber.topics.has(topic)) return true;
    }
    return false;
  }

  private send(message: unknown, subscriberId?: number): boolean {
    if (subscriberId != null && !this.subscribers.has(subscriberId)) return false;
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      this.log('send attempted while socket not open');
      return false;
    }
    try {
      const payload = this.coerceRecord(message);
      let wireMessage = message;
      if (subscriberId != null && this.normalizeString(payload?.action) === 'unsubscribe' &&
          Array.isArray(payload?.topics) && payload.topics.length) {
        const topics = payload.topics.filter((rawTopic) => {
          if (typeof rawTopic !== 'string') return true;
          const topic = this.normalizeTopic(rawTopic);
          // Native market subscriptions have their own symbol and timeframe selectors.
          return !topic || topic.startsWith('market.') || !this.hasTopicOwner(topic, subscriberId);
        });
        if (!topics.length) {
          this.applySubscriptionIntent(message, subscriberId);
          return true;
        }
        if (topics.length !== payload.topics.length) wireMessage = { ...payload, topics };
      }
      this.socket.send(typeof wireMessage === 'string' ? wireMessage : JSON.stringify(wireMessage));
      this.applySubscriptionIntent(message, subscriberId);
      return true;
    } catch (error) {
      this.log('failed to send websocket message', error);
      return false;
    }
  }

  private applySubscriptionIntent(message: unknown, subscriberId?: number) {
    if (subscriberId == null) {
      return;
    }
    const subscriber = this.subscribers.get(subscriberId);
    if (!subscriber) {
      return;
    }
    const payload = this.coerceRecord(message);
    const action = this.normalizeString(payload?.action);
    const symbol = this.normalizeString(payload?.symbol)?.toUpperCase();
    const topics = Array.isArray(payload?.topics) ? payload.topics.filter(
      (topic): topic is string => typeof topic === 'string' && Boolean(topic.trim())
    ) : [];
    if (!action || !topics.length) {
      return;
    }
    for (const rawTopic of topics) {
      let wireTopic = rawTopic.trim();
      if (symbol && /^market\.(price\.latest|ticker|bar|indicators|dom|depth)$/.test(wireTopic)) {
        wireTopic = `${wireTopic}-${symbol}`;
      }
      const topic = this.normalizeTopic(wireTopic);
      if (!topic) continue;
      if (action === 'subscribe') {
        subscriber.topics.add(topic);
        subscriber.topicWires.set(topic, wireTopic);
      } else if (action === 'unsubscribe') {
        subscriber.topics.delete(topic);
        subscriber.topicWires.delete(topic);
      }
    }
  }

  private resolveMessageRoute(raw: string): { isEvent: boolean; eventName: string | null; payloadTopic: string | null } | null {
    let envelope: WebSocketEnvelope;
    try {
      envelope = JSON.parse(raw) as WebSocketEnvelope;
    } catch {
      return null;
    }
    if (envelope.type !== 'event') {
      return { isEvent: false, eventName: null, payloadTopic: null };
    }

    const payloadRecord = this.coerceRecord(envelope.payload) ?? this.coerceRecord(envelope.data);
    const eventName =
      this.normalizeString(envelope.event) ??
      this.normalizeString(envelope.topic) ??
      this.normalizeString(envelope.channel);
    const payloadTopic =
      this.normalizeString(payloadRecord?.topic) ??
      this.normalizeString(payloadRecord?.event) ??
      this.normalizeString(payloadRecord?.channel);
    return { isEvent: true, eventName, payloadTopic };
  }

  private shouldDeliverToSubscriber(
    route: { isEvent: boolean; eventName: string | null; payloadTopic: string | null } | null,
    subscriber: ManagedSubscriber
  ): boolean {
    if (!subscriber.topics.size) {
      return true;
    }
    if (!route || !route.isEvent) {
      return true;
    }
    return this.routeMatchesSubscribedTopics(route.eventName, subscriber.topics) ||
      this.routeMatchesSubscribedTopics(route.payloadTopic, subscriber.topics);
  }

  private routeMatchesSubscribedTopics(routeTopic: string | null, subscribedTopics: Set<string>): boolean {
    if (!routeTopic) {
      return false;
    }
    const normalizedRoute = this.normalizeTopic(routeTopic);
    if (!normalizedRoute) {
      return false;
    }
    for (const subscribedTopic of subscribedTopics) {
      if (subscribedTopic === normalizedRoute) {
        return true;
      }
      if (subscribedTopic.startsWith(`${normalizedRoute}-`)) {
        return true;
      }
      if (normalizedRoute.startsWith(`${subscribedTopic}-`)) {
        return true;
      }
    }
    return false;
  }

  private coerceRecord(value: unknown): Record<string, unknown> | null {
    if (typeof value === 'string') {
      try {
        return this.coerceRecord(JSON.parse(value));
      } catch {
        return null;
      }
    }
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }

  private normalizeString(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  }

  private normalizeTopic(value: string): string | null {
    const normalized = value.trim().toLowerCase();
    return normalized || null;
  }

  private isOpen(): boolean {
    return Boolean(this.socket && this.socket.readyState === WebSocket.OPEN);
  }

  hasSubscribers(): boolean {
    return this.subscribers.size > 0;
  }

  disposeAll(): void {
    this.subscribers.clear();
    this.teardown();
  }

  private startHeartbeat() {
    this.log('starting heartbeat');
    this.stopHeartbeat();
    const sendPing = () => {
      if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
        this.log('heartbeat ping skipped due to socket state', this.socket?.readyState);
        return;
      }
      // Check protocol replies, never business-data activity: a closed market
      // can stay silent indefinitely while a half-open socket must recover.
      if (this.pongTimer === null) {
        this.pongTimer = window.setTimeout(() => {
          this.restartTransport('heartbeat pong timeout');
        }, MANAGED_WS_HEARTBEAT_TIMEOUT_MS);
        try {
          this.socket.send(JSON.stringify({ action: 'ping' }));
        } catch (error) {
          this.log('failed to send websocket heartbeat', error);
          this.restartTransport('heartbeat send failed');
          return;
        }
      }
      this.log('heartbeat ping sent');
      this.heartbeatTimer = window.setTimeout(sendPing, this.heartbeatInterval);
    };
    sendPing();
  }

  private stopHeartbeat() {
    this.log('stopping heartbeat');
    if (this.heartbeatTimer !== null) {
      window.clearTimeout(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.clearPongTimer();
  }

  private clearPongTimer() {
    if (this.pongTimer !== null) {
      window.clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
  }

  private clearConnectionTimer() {
    if (this.connectionTimer !== null) {
      window.clearTimeout(this.connectionTimer);
      this.connectionTimer = null;
    }
  }

  private detachSocket(socket: WebSocket) {
    socket.removeEventListener('open', this.handleOpen);
    socket.removeEventListener('message', this.handleMessage);
    socket.removeEventListener('error', this.handleError);
    socket.removeEventListener('close', this.handleClose);
  }

  private restartTransport(reason: string) {
    const socket = this.socket;
    if (!socket) return;
    this.log('restarting unresponsive transport', reason);
    this.detachSocket(socket);
    // Do not wait for a native close event: a blackholed connection may never
    // deliver one. Detaching also prevents its late close from killing a retry.
    try {
      socket.close(4000, reason);
    } catch (error) {
      this.log('failed to close unresponsive transport', error);
    } finally {
      this.handleClose({ code: 4000, reason, wasClean: false } as CloseEvent);
    }
  }

  private handleEarlyFailure() {
    this.log('handling early failure', { consecutiveFailures: this.consecutiveFailures });
    this.consecutiveFailures += 1;
    this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 2, this.maxReconnectDelay);
    if (this.consecutiveFailures >= 3) {
      this.beginFailureCooldown();
    }
  }

  private beginFailureCooldown() {
    this.log('entering failure cooldown');
    if (this.inFailureCooldown) {
      return;
    }
    this.inFailureCooldown = true;
    this.shouldReconnect = false;
    console.warn(
      `WebSocket "${this.name}" failed to establish a connection multiple times. Waiting before retrying the connection.`
    );
    this.failureCooldownTimer = window.setTimeout(() => {
      this.failureCooldownTimer = null;
      this.inFailureCooldown = false;
      this.shouldReconnect = true;
      this.consecutiveFailures = 0;
      this.reconnectDelayMs = this.baseReconnectDelay;
      if (this.subscribers.size && !this.socket) {
        this.ensureConnection();
      }
    }, this.failureCooldownMs);
    this.notifyReconnectScheduled(this.failureCooldownMs);
  }

  private notifyReconnectScheduled(delayMs: number) {
    this.subscribers.forEach((subscriber) => subscriber.onReconnectScheduled?.(delayMs));
  }

  private clearFailureCooldown() {
    this.log('clearing failure cooldown');
    if (this.failureCooldownTimer !== null) {
      window.clearTimeout(this.failureCooldownTimer);
      this.failureCooldownTimer = null;
    }
    this.inFailureCooldown = false;
  }

  private resetFailureState() {
    this.log('resetting failure state');
    this.clearFailureCooldown();
    this.consecutiveFailures = 0;
    this.reconnectDelayMs = this.baseReconnectDelay;
    this.hadSuccessfulOpen = false;
    this.shouldReconnect = true;
  }

  private log(message: string, ...args: unknown[]) {
    if (!DEBUG_LOGGING_ENABLED) {
      return;
    }
    if (typeof console !== 'undefined' && console.info) {
      console.info(`[WebSocket:${this.name}] ${message}`, ...args);
    }
  }
}

class WebSocketHub {
  private readonly connections = new Map<string, ManagedWebSocket>();

  subscribe(options: SubscribeOptions): WebSocketSubscription {
    if (DEBUG_LOGGING_ENABLED) {
      console.info('[WebSocketHub] subscribe called', options.name, options.path);
    }
    const path = options.path ?? '/ws/events';
    const name = options.name || 'ws';
    const key = path;
    let connection = this.connections.get(key);
    if (!connection) {
      if (DEBUG_LOGGING_ENABLED) {
        console.info('[WebSocketHub] creating ManagedWebSocket for', name, 'with path', path);
      }
      connection = new ManagedWebSocket(name, path);
      this.connections.set(key, connection);
    }
    const subscription = connection.subscribe({
      tokenProvider: options.tokenProvider,
      onOpen: options.onOpen,
      onMessage: options.onMessage,
      onError: options.onError,
      onReconnectScheduled: options.onReconnectScheduled,
      onClose: (event) => {
        if (DEBUG_LOGGING_ENABLED) {
          console.info('[WebSocketHub] received close callback for', name, event);
        }
        options.onClose?.(event);
        if (!connection?.hasSubscribers()) {
          if (DEBUG_LOGGING_ENABLED) {
            console.info('[WebSocketHub] deleting ManagedWebSocket for', name, 'after close');
          }
          this.connections.delete(key);
        }
      }
    });
    return {
      send: subscription.send,
      isOpen: subscription.isOpen,
      dispose: () => {
        if (DEBUG_LOGGING_ENABLED) {
          console.info('[WebSocketHub] disposing subscription for', name);
        }
        subscription.dispose();
        if (!connection?.hasSubscribers()) {
          if (DEBUG_LOGGING_ENABLED) {
            console.info('[WebSocketHub] deleting ManagedWebSocket for', name, 'after dispose');
          }
          this.connections.delete(key);
        }
      }
    };
  }

  resumeRecoveredSession(): void {
    for (const connection of this.connections.values()) connection.resumeRecoveredSession();
  }

  disposeAll(): void {
    for (const connection of this.connections.values()) {
      connection.disposeAll();
    }
    this.connections.clear();
  }
}

const hub = new WebSocketHub();
browserSession.subscribe((event) => {
  if (event.type === 'ended') hub.disposeAll();
  else if (event.type === 'session' && event.explicitRecovery) hub.resumeRecoveredSession();
});

export const subscribeWebSocket = (options: SubscribeOptions): WebSocketSubscription => hub.subscribe(options);

const disposeManagedWebSockets = () => {
  hub.disposeAll();
};

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', disposeManagedWebSockets);
  window.addEventListener('beforeunload', disposeManagedWebSockets);
}
